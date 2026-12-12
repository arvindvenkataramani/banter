# Operations

Running Banter day to day: starting and stopping it, updating it, reading its logs, and running the dev server.

The main server runs on Linux as a systemd user service (systemd is Linux's service manager; a user service runs under your account, not as root). A second machine running speech services, a [shard](shard.md), runs on macOS as a launchd agent (macOS's equivalent). A machine runs one or the other, never both: they use the same install folder.

On macOS, or Linux without systemd, the main server's start and stop scripts below don't apply; see [install.md](install.md#macos-or-linux-without-systemd).

You need Bun, `jq` and `lsof`, as listed in [install.md](install.md#before-you-start). Banter uses `lsof` to stop the speech services it started.

## Main server

### Start and stop

Start and stop Banter as a whole with these scripts. Start and stop single speech services from Banter's services page; Banter starts services set to load on demand when they're first used, and they show **off** until then.

```bash
ops/control-start.sh      # start Banter, or restart it if it's running
ops/control-stop.sh       # stop Banter
```

`control-start.sh` needs a previous deploy. If Tailscale is installed, starting Banter also serves it over https on your tailnet, and stopping it removes that address. `systemctl --user start banter` and `systemctl --user stop banter` do the same.

systemd restarts Banter if it exits. For it to keep running after you log out, turn on lingering once per machine: `loginctl enable-linger $USER`. `ops/install.sh` does this for you.

### Update

Pull the changes, then deploy:

```bash
git pull
ops/control-deploy.sh     # or: bun run control-deploy
```

If your checkout isn't on the main branch, the deploy asks whether to deploy from your local `main`, from what's checked out, or to stop. Give `main` or `dev` to skip the question: `ops/control-deploy.sh main` deploys your local `main` branch, and `ops/control-deploy.sh dev` deploys what's checked out, uncommitted changes included. Without a terminal to ask in, it deploys `main`.

The deploy builds the web app, merges any new settings from the repo into your config files, copies the code into the install folder (`~/services/banter` by default) and restarts Banter. It ends by printing `control plane: active` and `Done.` It's safe to run while Banter is running. If it fails after stopping Banter, it starts the old version again.

Your own settings survive a deploy. It stops before changing anything only if you and the repo both changed the same field; it names the fields, and you edit one side so they agree and run it again. [Deployment](../reference/configuration.md#deployment) has the full merge rules.

The deploy also refuses to start if the install folder holds something Banter didn't put there, or if a systemd unit with the same name runs something outside that folder. It prints why. If you're sure, run it again with `BANTER_DEPLOY_FORCE=1`.

### Logs

Banter's output goes to the system journal:

```bash
journalctl _SYSTEMD_USER_UNIT=banter.service --no-pager -n 50   # recent
journalctl _SYSTEMD_USER_UNIT=banter.service -b                 # since boot
journalctl _SYSTEMD_USER_UNIT=banter.service -f                 # follow live
```

`journalctl --user -u banter.service` may show nothing; use the `_SYSTEMD_USER_UNIT=` form instead.

What happened to each service (started, stopped, healthy, down) is in the [event log](#event-log).

### Uninstall

See [Uninstalling](install.md#uninstalling).

## Second machine (shard)

[shard.md](shard.md) sets one up. Run these on the second machine:

```bash
ops/shard-deploy.sh      # deploy or update; or: bun run shard-deploy
ops/shard-start.sh       # start the shard if it isn't running
ops/shard-stop.sh        # stop it, and remove its Tailscale https address
ops/shard-uninstall.sh   # stop it, remove its launchd agent, and delete ~/services/banter
```

`shard-deploy.sh` asks the same branch question as the main server's deploy, merges your registry the same way, and also takes `main` or `dev`. The shard has no web app; the main server shows its services.

The launchd agent starts the shard when you log in and restarts it if it crashes. `shard-stop.sh` also keeps it from starting at your next login, until you run `shard-start.sh`. `shard-uninstall.sh` deletes the shard's `registry.json` with everything else, so copy it out first to keep it.

Logs are in `~/Library/Logs/control-shard.out.log` and `~/Library/Logs/control-shard.err.log`, and the [event log](#event-log) is at the same path as on the main server.

### Installing a compiled service

Most speech servers you install yourself, by their own instructions. The fluid servers (Apple Silicon only) are built from this repo, and installed by a separate script after you build them:

```bash
scripts/fluid-build.sh && ops/shard-install-services.sh
```

On a main server, use `ops/control-install-services.sh` instead. A deploy installs builds only when it deploys what's checked out; `main` skips them.

`fluid-build.sh` first checks for Apple Silicon, macOS 15 or later, a Swift 6 toolchain, Homebrew and libopus, and stops with the install command for whatever is missing.

The install script installs a service only if its build changed, and skips one that hasn't been built, saying so. A changed service that's running is stopped, swapped for the new build, and started again. Each install is recorded in the event log as `service.installed`, with the commit it was built from. [service-install.md](../reference/design/service-install.md) has the details.

To test a fresh `fluid-stt` build without touching the one you're running, run `scripts/fluid-smoke.sh`. It installs a throwaway copy under `/var/tmp`, runs it on port 18767 (`FLUID_SMOKE_PORT` changes it), transcribes a sentence spoken with macOS's `say`, and removes the copy when it's done (`--keep` leaves it). It never downloads a model. It exits 0 on a pass, 1 on a failure, and 3 when it skipped because the model or `say` is missing.

## Dev server

For working on Banter's code. Run from the repo root.

```bash
bun run control-dev       # main server and web app
bun run shard-dev         # shard only
```

**`control-dev`** runs the main server on port 4201 and the web app's dev server (Vite, which reloads the page as you edit) on 5173. Open `http://localhost:5173`. `BANTER_DEV_CONTROL_PORT` and `VITE_PORT` change the ports. It runs alongside an installed Banter on 4200 without clashing.

- It needs a deployed install: it uses the installed `config.json` and `registry.json`, and stops with a message if they're missing. Settings you change in dev change the installed files.
- It loads secrets from `~/services/banter/.env.secrets` if that file exists.
- It writes its own event log, `control/control-plane/data/events.dev.jsonl` in the checkout, so dev doesn't change what the installed Banter reports.
- On startup it kills anything still listening on its two ports (only if `lsof` is installed).
- If Tailscale is installed, it serves the dev web app over https on port 5173 of your tailnet address. A phone reaching it that way also needs your hostname in Vite's `allowedHosts`; see [Hardening](../../README.md#hardening).

Stop it with Ctrl+C.

**`shard-dev`** runs the shard on the same port as the installed one, 4200 unless you set `BANTER_SHARD_PORT`, and reloads when you edit its code. It needs a deployed shard registry. It stops the installed shard while it runs and starts it again when you stop dev with Ctrl+C. If the terminal is killed instead, the installed shard may stay stopped; run `ops/shard-start.sh` to bring it back.

## Where Banter installs

Banter installs to `~/services/banter`. To change that, copy `ops/deploy.conf.example` to `ops/deploy.conf` and uncomment what you need; [Installing somewhere else](install.md#installing-somewhere-else) walks through it. Every install, deploy, start, stop and dev script reads the file, and a deploy copies it into the install so the running service reads it too.

A variable set in your shell wins over `deploy.conf`, which wins over the default. The file can set:

| Variable | Default |
|---|---|
| `BANTER_PROD` | `~/services/banter`, the main server's install folder |
| `BANTER_UNIT` | `banter`, its systemd unit name |
| `BANTER_LIVE_DIR` | `$BANTER_PROD`, the folder holding `config.json`, `registry.json`, `shipped/` and `state/` |
| `BANTER_REGISTRY_PATH` | `$BANTER_LIVE_DIR/registry.json` |
| `BANTER_CONFIG_PATH` | `$BANTER_LIVE_DIR/config.json` |
| `BANTER_EVENTS_PATH` | `$BANTER_PROD/logs/events.jsonl` |
| `BANTER_STAGE_DIR` | `/var/tmp/banter-deploy-<your uid>`, where a deploy from `main` unpacks the code |
| `BANTER_SHARD_PROD` | `~/services/banter`, the shard's install folder |
| `BANTER_SHARD_LIVE_DIR` | `$BANTER_SHARD_PROD` |
| `BANTER_SHARD_REGISTRY_PATH` | `$BANTER_SHARD_LIVE_DIR/registry.json` |
| `BANTER_SHARD_EVENTS_PATH` | `$BANTER_SHARD_PROD/logs/events.jsonl` |

Defaults follow what you set: setting only `BANTER_LIVE_DIR` moves the registry and config paths with it.

Set `BANTER_PROD` and `BANTER_UNIT` together. Every script refuses to run, naming both values, if `BANTER_PROD` is changed and `BANTER_UNIT` is still `banter`, because `systemctl --user restart banter` would act on the original install.

On a shard, leave `BANTER_SHARD_PROD` at its default: the launchd agent always runs the shard from `~/services/banter`.

`ops/service-control.sh` starts and stops services by hand when Banter's API isn't available. It works out whether the machine is a main server or a shard from the `type` in its registry.

## Ports

| Port | What uses it |
|---|---|
| 4200 | Banter (the main server and web app), or the shard on a second machine |
| 4201 | Main server in dev |
| 5173 | Web app dev server |

The main server's port is the `control` service's `network.port` in its registry; `BANTER_CONTROL_PORT` overrides it. The shard listens on `BANTER_SHARD_PORT` (default 4200), and its registry's `control-shard` port must match. Every other service uses its own `network.port`.

## Troubleshooting

### Banter is unreachable from another machine

Banter listens only on its own machine by default. To reach it from elsewhere, either put Tailscale Serve in front of it ([remote-access.md](remote-access.md)), or make it listen on the network: set `runtime.host` in `config.json` to `0.0.0.0` (see [Runtime settings](../reference/configuration.md#runtime-settings)) and restart.

If Banter loads locally but not over Tailscale:

```bash
tailscale serve status    # is port 4200 listed?
ops/control-start.sh      # if not, restart Banter; it sets the address up again
```

Tailscale addresses can drop, for example when Tailscale restarts. `ops/serve-watchdog.sh` puts back any that are missing; see [Keeping it working](remote-access.md#keeping-it-working).

Voice on a phone also needs https, or `localhost`. Over plain `http://<lan-ip>`, a phone can chat by text but the browser won't give it the microphone. See [Why https](remote-access.md#why-https).

### Voice fails but the service shows healthy

Almost always CORS: your browser calls speech servers directly, so each one must list the address you open Banter from. See [CORS](speech-servers.md#cors). The OpenClaw gateway has its own list of allowed addresses; see [Allow Banter's address in your gateway](install.md#allow-banters-address-in-your-gateway).

### Banter won't stop, or a deploy hangs at "Stopping"

If `systemctl --user stop banter` hangs, force it, then start Banter again:

```bash
systemctl --user kill -s SIGKILL banter
ops/control-start.sh
```

## The registry

Each machine's services, with their ports, addresses, start commands and health-check paths, are in its `registry.json`. To change a service's port, change it there.

| File | Machine | Holds |
|---|---|---|
| `~/services/banter/registry.json` | Main server | Its services and hosts, and the list of shards |
| `~/services/banter/registry.json` | Second machine | The services the shard manages |

Use your `BANTER_REGISTRY_PATH` or `BANTER_SHARD_REGISTRY_PATH` instead if you set one. The repo's `control/*/data/registry.example.json` files are what a deploy merges in. See [registry.md](../reference/components/registry.md).

### Adding a service

1. Install the service on the machine that will run it.
2. Add an entry to that machine's `registry.json`. [Adding a service](../reference/configuration.md#adding-a-service) lists the fields.
3. For a service Banter starts as a process, write its start command in `runner.main` so it runs in the foreground (not in the background), with `{port}` where the port goes.
4. To reach it over Tailscale https, set `network.tailscaleServe`; otherwise Banter uses its plain address.
5. If it's built from this repo, list its built files under `ops.install.artifacts`; see [Installing a compiled service](#installing-a-compiled-service).
6. Choose **Reload config** in Banter's settings. For a voice or model change, also restart the speech server; see [Applying an edit](voices-and-models.md#applying-an-edit).

## Event log

Banter records what happens to each service (started, stopped, healthy, down, installed) in an event log, and works out each service's current state from it. It's at `~/services/banter/logs/events.jsonl`.

```bash
# Follow live
tail -f ~/services/banter/logs/events.jsonl | jq .

# Latest event per service
jq -s 'group_by(.subjectId) | map(sort_by(.timestamp) | last)' \
  ~/services/banter/logs/events.jsonl
```

See [event-log.md](../reference/components/event-log.md).
