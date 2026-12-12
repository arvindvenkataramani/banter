import { homedir } from "os";
import { appendEvent } from "./events";
import { addTailscaleServe, removeTailscaleServe, queryPortServed } from "./tailscale";
import { submit, isPending } from "./executor";
import type { RunFn, PollHealthFn, SpawnFn, ProbeFn, RetryOpts } from "./tailscale";
import type { Service, ServiceRunner } from "../../../shared/types";

export type { RunFn, PollHealthFn, SpawnFn, ProbeFn };

const defaultProbeFn: ProbeFn = async (url, timeoutMs) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  return { ok: response.ok };
};

const DEFAULT_SERVE_RETRY_ATTEMPTS = 3;
const DEFAULT_SERVE_RETRY_DELAY = 250;

function serveRetryOpts(svc: Service): RetryOpts {
  return {
    attempts: svc.lifecycle?.serveRetryAttempts ?? DEFAULT_SERVE_RETRY_ATTEMPTS,
    delayMs: svc.lifecycle?.serveRetryDelay ?? DEFAULT_SERVE_RETRY_DELAY,
  };
}

// ── Lifecycle locking ────────────────────────────────────────────────────────

const locks = new Set<string>();

export function acquireLock(svcId: string): void {
  locks.add(svcId);
}

export function releaseLock(svcId: string): void {
  locks.delete(svcId);
}

export function isLocked(svcId: string): boolean {
  return locks.has(svcId);
}

export function clearLocks(): void {
  locks.clear();
}

// ── Process child registry ──────────────────────────────────────────────────
// Tracks spawned process-runner children so stopService can kill them.

type SpawnedChild = { kill: () => void; exited?: Promise<number> };

const children = new Map<string, SpawnedChild>();

// Consecutive crash restarts per service, reset once a start succeeds. In
// memory, like the health checker's failure counts: a platform restart is
// itself a recovery, so the count should not survive one.
const restartCounts = new Map<string, number>();

export function getChild(svcId: string): SpawnedChild | undefined {
  return children.get(svcId);
}

/** Test seam: drop all crash-restart bookkeeping. */
export function clearRestartCounts(): void {
  restartCounts.clear();
}

export function clearChildren(): void {
  children.clear();
}

// ── Command derivation ───────────────────────────────────────────────────────

function getRunner(svc: Service): ServiceRunner {
  return svc.runner ?? { type: "external" };
}

export function deriveStartCmd(svc: Service, opts?: { registryPath?: string }): string[] | null {
  const r = getRunner(svc);
  switch (r.type) {
    case "process": return r.main.split(" ").map(arg => arg.replaceAll("{port}", String(svc.network.port)).replaceAll("{registry}", opts?.registryPath ?? "{registry}"));
    case "systemd": return ["systemctl", "--user", "start", `${r.unit}.service`];
    case "launchd": return ["launchctl", "bootstrap", `gui/${process.getuid?.() ?? 501}`, `${process.env.HOME}/Library/LaunchAgents/${r.label}.plist`];
    case "external": return null;
    case "managed": return r.startCmd;
  }
}

export function deriveStopCmd(svc: Service): string[] | null {
  const r = getRunner(svc);
  switch (r.type) {
    case "process": return null; // process runner kills the child reference directly
    case "systemd": return ["systemctl", "--user", "stop", `${r.unit}.service`];
    case "launchd": return ["launchctl", "bootout", `gui/${process.getuid?.() ?? 501}`, `${process.env.HOME}/Library/LaunchAgents/${r.label}.plist`];
    case "external": return null;
    case "managed": return r.stopCmd;
  }
}

export function deriveRestartCmd(svc: Service): string[] | null {
  const r = getRunner(svc);
  switch (r.type) {
    case "process": return null; // process runner: stop then start
    case "systemd": return ["systemctl", "--user", "restart", `${r.unit}.service`];
    case "launchd": return null; // launchd: bootout + bootstrap
    case "external": return null;
    case "managed": return null; // managed: stop then start, like process
  }
}

export function deriveEnableCmd(svc: Service): string[] | null {
  const r = getRunner(svc);
  switch (r.type) {
    case "process": return null;
    case "systemd": return ["systemctl", "--user", "enable", "--now", `${r.unit}.service`];
    case "launchd": return ["launchctl", "bootstrap", `gui/${process.getuid?.() ?? 501}`, `${process.env.HOME}/Library/LaunchAgents/${r.label}.plist`];
    case "external": return null;
    case "managed": return null; // no enable/disable concept for a self-managed daemon
  }
}

export function deriveDisableCmd(svc: Service): string[] | null {
  const r = getRunner(svc);
  switch (r.type) {
    case "process": return null;
    case "systemd": return ["systemctl", "--user", "disable", "--now", `${r.unit}.service`];
    case "launchd": return ["launchctl", "bootout", `gui/${process.getuid?.() ?? 501}`, `${process.env.HOME}/Library/LaunchAgents/${r.label}.plist`];
    case "external": return null;
    case "managed": return null;
  }
}

// ── Per-service lifecycle ────────────────────────────────────────────────────

const DEFAULT_STARTUP_TIME = 30000;
const ALREADY_RUNNING_PROBE_MS = 3000;
// Grace period for healthCmd to report unhealthy after a managed runner's stop
// command exits successfully — the daemon may take a moment to actually exit.
// Confirmed live against Paseo: a graceful stop reports unhealthy within ~1s.
const MANAGED_STOP_CONFIRM_MS = 5000;

// Headroom above startupTime for the command steps bracketing the health
// poll — the stop command, stale-Serve teardown, and registration with its
// retries. A stop has no health poll to bound; its deadline is flat.
const START_DEADLINE_HEADROOM_MS = 60000;
const STOP_DEADLINE_MS = 60000;

export function startDeadlineMs(svc: Service): number {
  return (svc.lifecycle?.startupTime ?? DEFAULT_STARTUP_TIME) + START_DEADLINE_HEADROOM_MS;
}

export function stopDeadlineMs(): number {
  return STOP_DEADLINE_MS;
}

export function restartDeadlineMs(svc: Service): number {
  return startDeadlineMs(svc) + stopDeadlineMs();
}

export type StartResult = {
  ok: boolean;
  error?: string;
  stage?: "process" | "serve";
  processStarted?: boolean;
};

export async function startService(
  runFn: RunFn,
  pollHealthFn: PollHealthFn,
  svc: Service,
  eventsPath: string,
  spawnFn?: SpawnFn,
  probeFn: ProbeFn = defaultProbeFn,
  registryPath?: string
): Promise<StartResult> {
  const runner = getRunner(svc);
  if (runner.type === "external") {
    return { ok: false, error: "external services cannot be started by the platform" };
  }

  // Records that the service is meant to run, before anything can fail: the
  // health loop checks a demand-loaded service only while this is its latest
  // run intent, and a start that fails should still read as down, not off.
  await appendEvent(eventsPath, {
    type: "service.started",
    subjectType: "service",
    subjectId: svc.id,
    data: {},
    actor: "system",
  });

  // Fast path (process runner only): if the service is already healthy, skip the
  // start (or repair-only when Tailscale Serve is missing — see below).
  // systemd/launchd start commands are already idempotent — no need to probe first.
  // Uses probeFn (not pollHealthFn) so a single miss can't be mistaken for the
  // startup-grace-period retries pollHealthFn does — defaults to a real fetch,
  // injectable so test mocks don't depend on real port/network state.
  if (runner.type === "process") {
    try {
      const probeUrl = `http://localhost:${svc.network.port}${svc.network.healthPath}`;
      const acceptsAnyResponse = svc.network.healthExpect === "reachable";
      const probeResult = await probeFn(probeUrl, ALREADY_RUNNING_PROBE_MS);
      const probe = { ok: probeResult.ok || acceptsAnyResponse };
      // "Healthy locally" alone isn't proof the service is fully up: a process can
      // end up running without going through startService (killed and manually
      // restarted outside the platform), leaving its Serve registration stale or
      // missing. Repair that here instead of trusting the fast path blindly.
      //
      // Only "not-served" justifies a repair. A failed status query ("unknown" —
      // tailscaled down, unparseable output) is not evidence the entry is missing:
      // treating it as missing would turn a transient blip into a failed start for
      // a service that is running fine.
      const port = svc.network.port;
      const serveState = probe.ok && svc.network.tailscaleServe && port != null
        ? await queryPortServed(runFn, port)
        : "served";
      const needsServe = serveState === "not-served";

      // If Serve needs repair and we hold a child reference, fall through to the
      // full sequence below — it cleanly stops and restarts with Serve torn down
      // and re-registered in the correct order.
      if (probe.ok && (!needsServe || !children.has(svc.id))) {
        if (needsServe) {
          // No child reference means there's no safe way to restart a process
          // runner (stopping one means killing its tracked child) — re-spawning
          // here would collide on the port with the still-running process.
          // Just repair the Serve registration and adopt the existing process.
          // port is non-null here: needsServe is only ever true when the
          // port != null check above passed. Narrowed explicitly so this reads
          // without a non-null assertion.
          if (port == null) return { ok: false, error: "tailscaleServe is set but network.port is missing" };
          const addResult = await addTailscaleServe(runFn, port, serveRetryOpts(svc));
          if (!addResult.ok) {
            await appendEvent(eventsPath, {
              type: "tailscale.serve_failed",
              subjectType: "service",
              subjectId: svc.id,
              data: { action: "add", port, error: addResult.error },
              actor: "system",
            });
            // The process was healthy before the platform touched it — a
            // failed repair leaves it running and reachable over loopback,
            // the same degraded condition a failed full-sequence
            // registration reports.
            await appendEvent(eventsPath, {
              type: "service.degraded",
              subjectType: "service",
              subjectId: svc.id,
              data: { error: addResult.error },
              actor: "system",
            });
            restartCounts.delete(svc.id);
            return { ok: true, stage: "serve", processStarted: true, error: addResult.error };
          }
        }
        // serveRepaired distinguishes "adopted a healthy already-running service"
        // from "found its Serve entry missing and silently fixed it" — without it
        // a recurring registration failure leaves no trace in the event log.
        await appendEvent(eventsPath, {
          type: "service.up",
          subjectType: "service",
          subjectId: svc.id,
          data: needsServe ? { alreadyRunning: true, serveRepaired: true } : { alreadyRunning: true },
          actor: "system",
        });
        return { ok: true };
      }
    } catch {
      // Not healthy — proceed with full start sequence
    }
  }

  // Step 0: Kill any existing child we hold, and run stop command (idempotent)
  const existingChild = children.get(svc.id);
  if (existingChild) {
    existingChild.kill();
    children.delete(svc.id);
  }
  await runStopCmd(runFn, svc);

  // Step 1: Remove any stale Tailscale Serve entry
  if (svc.network.tailscaleServe && svc.network.port) {
    await removeTailscaleServe(runFn, svc.network.port, serveRetryOpts(svc));
  }

  // Step 2: Start the process
  const startCmd = deriveStartCmd(svc, { registryPath });
  if (!startCmd) {
    return { ok: false, error: `no start command for runner type '${runner.type}'` };
  }

  if (runner.type === "process" && spawnFn) {
    // Process runner: spawn and detach — the server runs indefinitely
    const spawnOpts: { cwd?: string; env?: Record<string, string>; logDir?: string } = {};
    if (svc.ops?.env?.workingDirectory) {
      const workingDirectory = expandHome(svc.ops.env.workingDirectory);
      spawnOpts.cwd = workingDirectory;
      spawnOpts.logDir = `${workingDirectory}/logs`;
    }
    spawnOpts.env = { ...svc.ops?.env?.variables, PORT: String(svc.network.port) };
    const child = spawnFn(startCmd, spawnOpts);
    children.set(svc.id, child);
    watchForExit(runFn, svc, eventsPath, child, pollHealthFn, spawnFn, registryPath);
  } else {
    // systemd/launchd: runFn completes quickly (systemctl start returns immediately)
    const startResult = await runFn(startCmd);
    if (startResult.exitCode !== 0) {
      return { ok: false, error: startResult.stderr || `start failed with exit code ${startResult.exitCode}` };
    }
  }

  // Step 3: Poll health using startupTime as the grace period.
  // Managed runners have no HTTP surface — health comes from healthCmd's exit code, not a URL.
  const startupTime = svc.lifecycle?.startupTime ?? DEFAULT_STARTUP_TIME;
  const healthy = runner.type === "managed"
    ? await pollManagedHealth(runFn, runner.healthCmd, startupTime)
    : await pollHealthFn(
        `http://localhost:${svc.network.port}${svc.network.healthPath}`,
        startupTime,
        { acceptsAnyResponse: svc.network.healthExpect === "reachable" }
      );
  if (!healthy) {
    // Kill the child if we spawned one
    const child = children.get(svc.id);
    if (child) {
      child.kill();
      children.delete(svc.id);
    }
    await runStopCmd(runFn, svc);
    return { ok: false, error: `startup health poll timed out after ${startupTime}ms`, stage: "process", processStarted: false };
  }

  // Step 4: Register with Tailscale Serve. The process is healthy at this
  // point, so a registration failure here is a Serve problem, not a process
  // problem — the process stays running and the service reports degraded
  // rather than being torn down over a config-write race.
  if (svc.network.tailscaleServe && svc.network.port) {
    const addResult = await addTailscaleServe(runFn, svc.network.port, serveRetryOpts(svc));
    if (!addResult.ok) {
      await appendEvent(eventsPath, {
        type: "tailscale.serve_failed",
        subjectType: "service",
        subjectId: svc.id,
        data: { action: "add", port: svc.network.port, error: addResult.error },
        actor: "system",
      });
      await appendEvent(eventsPath, {
        type: "service.degraded",
        subjectType: "service",
        subjectId: svc.id,
        data: { error: addResult.error },
        actor: "system",
      });
      restartCounts.delete(svc.id);
      return { ok: true, stage: "serve", processStarted: true, error: addResult.error };
    }
  }

  // Step 5: Emit service.up
  await appendEvent(eventsPath, {
    type: "service.up",
    subjectType: "service",
    subjectId: svc.id,
    data: {},
    actor: "system",
  });

  // Healthy again: the restart budget counts consecutive failed recoveries,
  // so a service that comes back up starts over.
  restartCounts.delete(svc.id);

  return { ok: true };
}

export type StopOpts = { termGraceMs?: number; killConfirmMs?: number; pollMs?: number };

export async function stopService(
  runFn: RunFn,
  svc: Service,
  eventsPath: string,
  opts: StopOpts = {}
): Promise<{ ok: boolean; error?: string }> {
  const runner = getRunner(svc);
  if (runner.type === "external") {
    return { ok: false, error: "external services cannot be stopped by the platform" };
  }

  // Step 1: Remove Tailscale Serve entry (best effort)
  if (svc.network.tailscaleServe && svc.network.port) {
    const removeResult = await removeTailscaleServe(runFn, svc.network.port, serveRetryOpts(svc));
    if (!removeResult.ok) {
      await appendEvent(eventsPath, {
        type: "tailscale.serve_remove_failed",
        subjectType: "service",
        subjectId: svc.id,
        data: { error: removeResult.error },
        actor: "system",
      });
    }
  }

  // Step 2: Kill held child (process runner), then run stop command
  const child = children.get(svc.id);
  if (child) {
    child.kill();
    children.delete(svc.id);
  }

  // Managed runners delegate to their own stop command — unlike systemd/launchd
  // (best-effort via runStopCmd), a failure here must be reported, since there is
  // no other mechanism to confirm the daemon actually stopped. The stop command
  // exiting 0 only means the command succeeded, not that the daemon is actually
  // down — confirm via healthCmd, since a tool's own stop command isn't
  // necessarily trustworthy on its own (the reason healthCmd exists as a
  // separate concept in the first place).
  if (runner.type === "managed") {
    const stopResult = await runFn(runner.stopCmd);
    if (stopResult.exitCode !== 0) {
      return { ok: false, error: stopResult.stderr || `stop failed with exit code ${stopResult.exitCode}` };
    }
    const confirmedDown = await pollManagedUnhealthy(runFn, runner.healthCmd, MANAGED_STOP_CONFIRM_MS);
    if (!confirmedDown) {
      return { ok: false, error: "stop command succeeded but healthCmd still reports healthy" };
    }
  } else {
    await runStopCmd(runFn, svc);
  }

  // A process runner's service may have been spawned by an earlier run of
  // this node, or by hand, so no held child is the normal case after a node
  // restart. Whatever listens on its port is the service.
  if (runner.type === "process" && svc.network.port) {
    const freed = await stopPortListeners(runFn, svc.network.port, opts);
    if (!freed) {
      return { ok: false, error: `A process is still listening on port ${svc.network.port}` };
    }
  }

  // Step 3: Emit service.stopped
  await appendEvent(eventsPath, {
    type: "service.stopped",
    subjectType: "service",
    subjectId: svc.id,
    data: {},
    actor: "system",
  });

  return { ok: true };
}

export async function restartService(
  runFn: RunFn,
  pollHealthFn: PollHealthFn,
  svc: Service,
  eventsPath: string,
  spawnFn?: SpawnFn,
  registryPath?: string,
  stopOpts?: StopOpts
): Promise<StartResult> {
  const runner = getRunner(svc);
  if (runner.type === "external") {
    return { ok: false, error: "external services cannot be restarted by the platform" };
  }

  const restartCmd = deriveRestartCmd(svc);
  if (restartCmd) {
    // systemd/launchd: use native restart command
    const result = await runFn(restartCmd);
    if (result.exitCode !== 0) {
      return { ok: false, error: result.stderr || `restart failed` };
    }
    await appendEvent(eventsPath, {
      type: "service.restarted",
      subjectType: "service",
      subjectId: svc.id,
      data: {},
      actor: "system",
    });
    return { ok: true };
  }

  // process runner: stop then start. A start after a failed stop would adopt
  // the old process and report a restart that never happened.
  const stopped = await stopService(runFn, svc, eventsPath, stopOpts);
  if (!stopped.ok) return { ok: false, error: stopped.error };
  return startService(runFn, pollHealthFn, svc, eventsPath, spawnFn, undefined, registryPath);
}

export async function enableService(
  runFn: RunFn,
  svc: Service,
  eventsPath: string
): Promise<{ ok: boolean; error?: string }> {
  const cmd = deriveEnableCmd(svc);
  if (!cmd) {
    return { ok: false, error: `no enable command for runner type '${getRunner(svc).type}'` };
  }
  const result = await runFn(cmd);
  if (result.exitCode !== 0) {
    return { ok: false, error: result.stderr || `enable failed` };
  }
  await appendEvent(eventsPath, {
    type: "service.enabled",
    subjectType: "service",
    subjectId: svc.id,
    data: {},
    actor: "system",
  });
  return { ok: true };
}

export async function disableService(
  runFn: RunFn,
  svc: Service,
  eventsPath: string
): Promise<{ ok: boolean; error?: string }> {
  const cmd = deriveDisableCmd(svc);
  if (!cmd) {
    return { ok: false, error: `no disable command for runner type '${getRunner(svc).type}'` };
  }
  const result = await runFn(cmd);
  if (result.exitCode !== 0) {
    return { ok: false, error: result.stderr || `disable failed` };
  }
  await appendEvent(eventsPath, {
    type: "service.disabled",
    subjectType: "service",
    subjectId: svc.id,
    data: {},
    actor: "system",
  });
  return { ok: true };
}

// ── Crash recovery ───────────────────────────────────────────────────────────

interface HandleExitOpts {
  restartCount: number;
  pollHealthFn: PollHealthFn;
  spawnFn?: SpawnFn;
  registryPath?: string;
}

/** Observe a spawned child's exit and route a crash into recovery.
 *
 *  Wired here at the spawn site rather than in the entry points, so that a
 *  child started by the restart path is watched too — that path comes back
 *  through startService.
 *
 *  The identity check is what separates a crash from everything else. Every
 *  deliberate path (stop, the start path's pre-kill, the health-timeout kill)
 *  removes its entry from `children` before or as it kills, and a restart
 *  replaces the entry. So if the map no longer holds *this* child, the exit
 *  was expected and there is nothing to recover. Exit codes are not consulted
 *  for that decision: a killed process resolves `exited` with a signal-derived
 *  code that is indistinguishable from a crash.
 */
function watchForExit(
  runFn: RunFn,
  svc: Service,
  eventsPath: string,
  child: SpawnedChild,
  pollHealthFn: PollHealthFn,
  spawnFn?: SpawnFn,
  registryPath?: string
): void {
  if (!child.exited) return;

  void child.exited.then(async (exitCode) => {
    if (children.get(svc.id) !== child) return;
    children.delete(svc.id);

    if (exitCode === 0) return;

    // A lifecycle operation is already in flight for this service — the user
    // is stopping or restarting it. Record the crash, but don't race them.
    if (isPending(svc.id)) {
      await appendEvent(eventsPath, {
        type: "service.crashed",
        subjectType: "service",
        subjectId: svc.id,
        data: { exitCode, recovery: "skipped: lifecycle operation in progress" },
        actor: "system",
      });
      return;
    }

    const restartCount = restartCounts.get(svc.id) ?? 0;
    restartCounts.set(svc.id, restartCount + 1);

    await handleProcessExit(runFn, svc, eventsPath, exitCode, {
      restartCount,
      pollHealthFn,
      spawnFn,
      registryPath,
    });
  }).catch(() => {
    // A rejected `exited` tells us nothing actionable about the service.
    children.delete(svc.id);
  });
}

export async function handleProcessExit(
  runFn: RunFn,
  svc: Service,
  eventsPath: string,
  exitCode: number,
  opts?: HandleExitOpts
): Promise<void> {
  // Clean exit — no recovery needed
  if (exitCode === 0) return;

  // Teardown Tailscale Serve since the process is gone
  if (svc.network.tailscaleServe && svc.network.port) {
    await removeTailscaleServe(runFn, svc.network.port, serveRetryOpts(svc));
  }

  // Emit crash event
  await appendEvent(eventsPath, {
    type: "service.crashed",
    subjectType: "service",
    subjectId: svc.id,
    data: { exitCode },
    actor: "system",
  });

  const restartOnCrash = svc.lifecycle?.restartOnCrash ?? false;
  if (!restartOnCrash || !opts) {
    await appendEvent(eventsPath, {
      type: "service.down",
      subjectType: "service",
      subjectId: svc.id,
      data: { reason: "crashed", exitCode },
      actor: "system",
    });
    return;
  }

  const maxRestarts = svc.lifecycle?.maxRestarts ?? 3;
  const restartBackoff = svc.lifecycle?.restartBackoff ?? 5000;

  if (opts.restartCount >= maxRestarts) {
    await appendEvent(eventsPath, {
      type: "service.down",
      subjectType: "service",
      subjectId: svc.id,
      data: { reason: "max_restarts_exceeded", restartCount: opts.restartCount },
      actor: "system",
    });
    return;
  }

  // Wait backoff then attempt restart
  await new Promise(r => setTimeout(r, restartBackoff));
  await submit(svc.id, "start", () => startService(runFn, opts.pollHealthFn, svc, eventsPath, opts.spawnFn, undefined, opts.registryPath), { deadlineMs: startDeadlineMs(svc) });
}

// ── WithLock variants ────────────────────────────────────────────────────────

export async function startServiceWithLock(
  runFn: RunFn,
  pollHealthFn: PollHealthFn,
  svc: Service,
  eventsPath: string,
  spawnFn?: SpawnFn
): Promise<{ ok: boolean; error?: string }> {
  if (isLocked(svc.id)) {
    return { ok: false, error: "lifecycle operation in progress" };
  }
  acquireLock(svc.id);
  try {
    return await startService(runFn, pollHealthFn, svc, eventsPath, spawnFn);
  } finally {
    releaseLock(svc.id);
  }
}

export async function stopServiceWithLock(
  runFn: RunFn,
  svc: Service,
  eventsPath: string
): Promise<{ ok: boolean; error?: string }> {
  if (isLocked(svc.id)) {
    return { ok: false, error: "lifecycle operation in progress" };
  }
  acquireLock(svc.id);
  try {
    return await stopService(runFn, svc, eventsPath);
  } finally {
    releaseLock(svc.id);
  }
}

// ── Internal helpers ─────────────────────────────────────────────────────────

async function runStopCmd(runFn: RunFn, svc: Service): Promise<void> {
  const cmd = deriveStopCmd(svc);
  if (cmd) {
    await runFn(cmd);
  }
  // process runner: no command — caller holds the child reference and kills it directly
}

// A server shutting down cleanly may flush state or drain requests, so SIGTERM
// gets a generous grace period. SIGKILL cannot be caught; its wait only covers
// the kernel releasing the socket.
const STOP_TERM_GRACE_MS = 15000;
const STOP_KILL_CONFIRM_MS = 5000;
const STOP_POLL_MS = 250;

async function portListeners(runFn: RunFn, port: number): Promise<string[]> {
  const result = await runFn(["lsof", "-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]);
  const self = String(process.pid);
  return result.stdout.split("\n").map(s => s.trim()).filter(pid => pid && pid !== self);
}

async function portInUse(runFn: RunFn, port: number): Promise<boolean> {
  const result = await runFn(["lsof", "-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]);
  return result.stdout.trim().length > 0;
}

async function waitForPortFree(runFn: RunFn, port: number, timeoutMs: number, pollMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (!(await portInUse(runFn, port))) return true;
    if (Date.now() >= deadline) return false;
    await new Promise(r => setTimeout(r, pollMs));
  }
}

// SIGTERM whatever listens on the port, then SIGKILL what outlasts the grace
// period. True once nothing listens. The node's own process is never
// signalled, and still counts as listening.
async function stopPortListeners(runFn: RunFn, port: number, opts: StopOpts): Promise<boolean> {
  const pollMs = opts.pollMs ?? STOP_POLL_MS;
  const steps: [string, number][] = [
    ["-TERM", opts.termGraceMs ?? STOP_TERM_GRACE_MS],
    ["-KILL", opts.killConfirmMs ?? STOP_KILL_CONFIRM_MS],
  ];
  for (const [signal, waitMs] of steps) {
    const pids = await portListeners(runFn, port);
    if (pids.length === 0) return !(await portInUse(runFn, port));
    await runFn(["kill", signal, ...pids]);
    if (await waitForPortFree(runFn, port, waitMs, pollMs)) return true;
  }
  return false;
}

// Managed runners have no HTTP health surface — poll healthCmd's exit code instead,
// on the same deadline/retry cadence the HTTP pollHealthFn implementations use.
async function pollManagedHealth(runFn: RunFn, healthCmd: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await runFn(["sh", "-c", healthCmd]);
    if (result.exitCode === 0) return true;
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

// Post-stop confirmation: poll healthCmd until it reports UNHEALTHY (inverse of
// pollManagedHealth). Returns true once confirmed down, false if it never goes
// unhealthy within timeoutMs — i.e. the stop command lied about succeeding.
// intervalMs is a parameter (not a hardcoded 1000ms like pollManagedHealth) so
// tests can exhaust the "never goes unhealthy" case quickly.
async function pollManagedUnhealthy(runFn: RunFn, healthCmd: string, timeoutMs: number, intervalMs = 1000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await runFn(["sh", "-c", healthCmd]);
    if (result.exitCode !== 0) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
}

// ── Legacy aliases (used by shard until fully migrated) ─────────────────────

export const loadService = startService;
export const unloadService = stopService;

/** A path with a leading `~` or `~/` resolved against the home directory, as a shell would; any other path unchanged. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === "~") return home;
  if (path.startsWith("~/")) return `${home}${path.slice(1)}`;
  return path;
}
