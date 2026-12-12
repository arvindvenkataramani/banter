# Adding a second machine (shard)

Optional. Skip this page if Banter and its speech servers all run on one machine.

A shard is a second Banter server on another machine. It starts, stops and checks the services on that machine, and the main server polls it and shows its services alongside its own. You need one because the main server can only start programs on the machine it runs on.

Use a shard when a speech server runs better somewhere else: a machine with a GPU, an Apple Silicon Mac, or a machine that's only on some of the time, while the main server stays on something small and always on. Any service with an HTTP address and a health-check path works the same way; it doesn't have to be speech.

You can add as many shards as you like. This page adds one; repeat it for each machine.

## What you need

- **macOS on the second machine.** The shard's install script, `ops/shard-deploy.sh`, sets it up as a launchd agent (macOS's background-service manager) and builds a small Swift program that keeps it running, so it runs on macOS only. On Linux there is no install script: the shard's own code isn't tied to macOS, but you'd need to write a systemd unit (Linux's equivalent of a launchd agent) that does what the Swift program does. That's untested. Windows is untested too.
- **Xcode Command Line Tools**, for the Swift compiler: `xcode-select --install`. The deploy stops with a message if it can't find `swiftc`.
- **[Bun](https://bun.sh)**, installed with its official installer, which puts it at `~/.bun/bin/bun`. That's where the shard's supervisor looks for it.
- **`jq`**: `brew install jq`.
- **A clone of the Banter repo** on the second machine. Run every command on this page from its root.
- **A network path** from both your browser and the main server to the second machine. The example registry assumes Tailscale; see [Networking](#networking) for a plain LAN.

## Step 1: install the speech servers

Install the speech servers you want to run on the second machine. [install.md, step 2](install.md#step-2-set-up-speech) helps you choose; [`services/README.md`](../../services/README.md) lists the servers this repo ships and links each one's install steps.

## Step 2: create the shard's registry

The registry lists the services the shard manages. Create it from the shard's example:

```bash
mkdir -p ~/services/banter
jq --arg home "$HOME" \
  '(.services[] | select((.ops.env.workingDirectory? // "") | startswith("~/")) | .ops.env.workingDirectory) |= ($home + .[1:])' \
  control/control-shard/data/registry.example.json > ~/services/banter/registry.json
```

Use this rather than `cp`. It replaces the `~/` at the start of each service's working directory with your home folder, as `ops/install.sh` does on the main server. Nothing else expands `~`, so a plain copy leaves services that can't start.

Then edit `~/services/banter/registry.json`:

- **`type`** stays `"shard"`.
- **`hosts`**: set this machine's `hostname` to the name the main server and your browser reach it by.
- **`services`**: keep, change or remove the example's faster-whisper and Kokoro entries to match what you installed in step 1.
- **CORS origins**: each speech server's `*_CORS_ORIGINS` variable must list every address you open Banter from. The example holds placeholder tailnet addresses; replace them. [speech-servers.md](speech-servers.md#cors) explains CORS and which variable each server reads.
- **The `control-shard` entry's port** must match the port the shard listens on, `4200` unless you set `BANTER_SHARD_PORT`.

If you skip this step, the deploy creates the registry from the example, with `~/` left unexpanded.

## Step 3: deploy

```bash
ops/shard-deploy.sh
```

If your checkout isn't on the main branch, the script asks whether to deploy from `main`, from what's checked out, or to stop. `ops/shard-deploy.sh main` or `ops/shard-deploy.sh dev` (what's checked out) skips the question.

The script builds the Swift supervisor, copies the shard into `~/services/banter`, installs the launchd agent and starts it. It ends by printing `control shard: active` and `Done.` From then on the shard starts when you log in, and restarts if it crashes.

If both you and the repo's example changed the same registry field, the deploy stops before changing anything and names the fields. Edit one side so they agree and run it again. [Deployment](../reference/configuration.md#deployment) has the merge rules.

Run the deploy again whenever you pull an update.

## Step 4: tell the main server about it

On the main server, add the second machine to `hosts` and add a `shards` entry in its `registry.json` (`~/services/banter/registry.json`):

```json
"hosts": [
  { "id": "box", "name": "box", "hostname": "box.your-tailnet.ts.net", "role": "control" },
  { "id": "gpu", "name": "gpu", "hostname": "gpu.your-tailnet.ts.net", "role": "worker" }
],
"shards": [
  { "hostId": "gpu", "port": 4200, "scheme": "https" }
]
```

Keep your existing `box` host as it is. Banter reaches the shard at `scheme://hostname:port`. `scheme` defaults to `http`; set `"https"` when the shard is behind Tailscale or another https proxy. [Adding a shard](../reference/configuration.md#adding-a-shard) lists the fields.

Don't add the second machine's services to the main server's registry. The shard reports them; listing them in both places gives two answers that will disagree.

Restart the main server so it reads the new `shards` list. **Reload config** doesn't pick it up.

```bash
ops/control-start.sh
```

That's for a main server running under systemd. On a main server without systemd, stop and start `control-runner.sh` as you set it up ([install.md](install.md#macos-or-linux-without-systemd)).

## Step 5: check it works

On the second machine:

```bash
launchctl list | grep com.banter.control-shard   # the agent is loaded
curl http://localhost:4200/api/health            # the shard answers
```

From the main server, check it can reach the shard at the address you gave it:

```bash
curl https://gpu.your-tailnet.ts.net:4200/api/health
```

Then open Banter. The services page shows the second machine's services with the main server's. The main server polls the shard when it starts and then every 15 minutes (`intervals.shardPollMs` in its registry), so changes on the shard can take that long to show.

Finally, choose a speech server from the second machine in Banter's settings and talk. If voice fails while the service shows healthy, check its CORS origins (step 2).

The shard's own logs are in `~/Library/Logs/control-shard.out.log` and `~/Library/Logs/control-shard.err.log`.

## Networking

The main server calls the shard, and your **browser** calls the second machine's speech servers directly, so both must be able to reach it.

**With Tailscale**, which the example registry is set up for: the shard serves its port over https on your tailnet, and each speech server marked `tailscaleServe` gets an https address when it starts. Use the machine's tailnet name as its `hostname`, and `"scheme": "https"` in the main server's `shards` entry. The shard's supervisor runs Tailscale from `/usr/local/bin/tailscale`; check that `ls /usr/local/bin/tailscale` finds it. [remote-access.md](remote-access.md) covers Tailscale.

**On a plain LAN**, without Tailscale (untested; these are the changes the code implies):

- In the shard's registry, set `defaults.network.scheme` to `"http"` and remove `tailscaleServe` from each service.
- Make each speech server listen on the network, not just its own machine: change `--host 127.0.0.1` in its `runner.main` to `--host 0.0.0.0`.
- The shard itself listens only on its own machine unless `BANTER_SHARD_HOST` is set, for example to `0.0.0.0`. The launchd agent doesn't pass this variable through; see the note under [Settings](#settings).
- Leave `scheme` out of the main server's `shards` entry.

Over plain http, a phone or another computer can chat by text, but the browser won't give it the microphone. Voice needs https, or `localhost` on the machine running Banter. See [Why https](remote-access.md#why-https). A Banter page served over https also can't call speech servers over plain http.

Open the shard's port only on a network you trust: the shard has no login. See [Hardening](../../README.md#hardening).

## Starting, stopping and removing it

Run these on the second machine:

```bash
ops/shard-start.sh      # start the agent if it isn't running
ops/shard-stop.sh       # stop it, and remove its Tailscale https address
ops/shard-uninstall.sh  # stop it, remove the agent, and delete ~/services/banter
```

`shard-stop.sh` also stops the agent starting at your next login; `shard-start.sh` turns that back on. `shard-uninstall.sh` deletes the registry with everything else, so copy it out first to keep it. More in [operations.md](operations.md#second-machine-shard).

## Settings

All optional; the shard runs without any of them.

| Variable | Default | What it sets |
|---|---|---|
| `BANTER_SHARD_PORT` | `4200` | The port the shard listens on. The `control-shard` entry's port in its registry must match. |
| `BANTER_SHARD_HOST` | `localhost` | The address it listens on. Set it, for example to `0.0.0.0`, only when the main server reaches it over a LAN without Tailscale. |
| `BANTER_HEALTH_INTERVAL_MS` | `intervals.healthMs` in the registry, else `900000` (15 minutes) | How often it checks its services' health |
| `BANTER_IDLE_INTERVAL_MS` | `60000` | How often it checks for idle services to stop |
| `BANTER_SHARD_LIVE_DIR` | `~/services/banter` | Folder holding `registry.json`, `shipped/` and `state/` |
| `BANTER_SHARD_REGISTRY_PATH` | `registry.json` in that folder | The registry file |
| `BANTER_SHARD_EVENTS_PATH` | `~/services/banter/logs/events.jsonl` | The event log |
| `BANTER_SHARD_PROD` | `~/services/banter` | Where `shard-deploy.sh` installs the shard. Leave it at the default: the launchd agent always runs the shard from `~/services/banter`. |

The port and the two intervals must be whole numbers above zero. Any other value stops the shard at startup with a message naming the setting.

The launchd agent sets only `BANTER_SHARD_REGISTRY_PATH`, so under the agent the others take their defaults. The agent is rebuilt from `ops/launchd/com.banter.control-shard.plist.template` on every deploy, so a variable added there survives redeploys; one added to the installed copy in `~/Library/LaunchAgents/` doesn't.

## Known limits

- The main server polls the shard; the shard can't report anything between polls. A service that fails on the second machine shows up at the next poll.
- The shard doesn't check free memory before starting a service. Stopping idle services is the only thing that frees memory.
- How long a speech model takes to start varies by model and machine, so treat the example's startup and idle timeouts as starting points to tune.

How the shard works inside: [control-shard.md](../reference/components/control-shard.md).
