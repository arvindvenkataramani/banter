# Install

This page takes you from a fresh clone to a voice chat that runs entirely on your own machines, in three steps:

1. **[Install Banter](#step-1-install-banter)**, the server you open in a browser. Text chat works once this is done.
2. **[Set up speech](#step-2-set-up-speech)**: one speech-to-text (STT) server and one text-to-speech (TTS) server. Choose one of each for your OS and install it, or connect servers you already run.
3. **[Open Banter and talk](#step-3-talk).** To talk from a phone or another computer, you also need https.

An LLM or agent can follow this page for you: point it here and ask it to run the steps.

> **Voice needs https, or localhost.** Browsers only give the microphone to a secure page. On the machine running Banter, `http://localhost:4200` works. From a phone or another computer, a plain `http://<lan-address>` page can chat by text, but voice can't start. If you'll talk to Banter from anywhere but that machine, plan to serve it over https; [remote-access.md](remote-access.md) shows how with Tailscale. The settings dialog warns when the page can't use the microphone.

## Before you start

- **[Bun](https://bun.sh)**, which runs Banter. Banter is developed against 1.3.x.
- **`jq`**. The install script and Banter's start script both use it.
- **`lsof`**. Banter uses it to stop services and free ports. Minimal distros (Debian netinst, Alpine, most containers) don't include it.
- **An [OpenClaw](https://github.com/openclaw/openclaw) gateway**, and its URL and token.
- **Linux with systemd, or macOS.** On macOS the script starts Banter but doesn't keep it running after a restart; see [macOS, or Linux without systemd](#macos-or-linux-without-systemd). For Linux without systemd, follow [Manual setup](#manual-setup). Native Windows isn't supported; see [Windows](#windows).

The speech servers in step 2 need Python. Each one's README lists the version.

## Step 1: install Banter

```bash
git clone https://github.com/arvindvenkataramani/banter.git
cd banter
ops/install.sh
```

Run the script from the repo root. It asks for your OpenClaw gateway URL (for example `wss://your-gateway.example.com`) and token. To run it without prompts, set `OPENCLAW_GATEWAY_URL` and `OPENCLAW_GATEWAY_TOKEN` first. If you only want voice in DeepSeek Harness, press Enter at the URL prompt to skip the gateway; Banter's own chat won't connect until you add one to `config.json`.

It asks only when it creates your config files. If `config.json` or `registry.json` already exists in the install folder (`~/services/banter` by default), the script leaves both as they are and doesn't ask.

When it finishes, it prints the address to open Banter at: `http://localhost:4200` unless you changed the port.

- **On Linux**, Banter runs as a systemd user service. It starts when the machine boots and keeps running when you're not logged in.
- **On macOS**, Banter runs in the background until you log out or restart. To keep it running, see [macOS, or Linux without systemd](#macos-or-linux-without-systemd).

The script writes your gateway details into `config.json`, and creates `registry.json` with faster-whisper and Kokoro already registered. It doesn't install any speech server, and it doesn't choose one for your OS: it prints the same pointers on every machine. Step 2 covers choosing.

### Allow Banter's address in your gateway

Your OpenClaw gateway refuses browser connections from addresses it doesn't list, so Banter can't reach it until you add Banter's address.

In the gateway's config (`openclaw.json`), add `http://localhost:4200` to `gateway.controlUi.allowedOrigins`. Add every other address you'll open Banter from too, such as an `https://…ts.net` name or a LAN address. Then restart the gateway.

Text chat now works: open `http://localhost:4200` on this machine.

To go further: [the minimum config](../reference/configuration.md#the-minimum), [every config field](../reference/configuration.md#field-reference), and [how both allowlists work](../reference/configuration.md#cors).

## Step 2: set up speech

Voice needs one speech-to-text (STT) server and one text-to-speech (TTS) server. Banter doesn't install them: choose one of each for your machine, install it, and register it. Text chat works without them.

| Your machine | STT | TTS |
|---|---|---|
| Linux | [faster-whisper](stt.md#faster-whisper) (CPU or NVIDIA GPU) | [Kokoro](tts.md#kokoro) or [NeuTTS Air](tts.md#neutts-air) |
| Mac, Apple Silicon | [fluid-stt](stt.md#fluid-stt) (macOS 15+), [Whisper (MLX)](stt.md#whisper-mlx), or faster-whisper (CPU only on a Mac) | [fluid-tts](tts.md#fluid-tts) (macOS 15+) or Kokoro |
| Mac, Intel | faster-whisper | Kokoro |
| Windows | Untested; see [Windows](#windows) for our best guess. | |

Each link goes to that server's install steps and the registry and config snippet that turns it on. [models.md](models.md) compares the models in more detail.

**faster-whisper and Kokoro are already registered and selected.** If you choose them, install each into the folder its README uses (`~/services/stt/faster-whisper` and `~/services/tts/kokoro`) and there is nothing to configure. Download faster-whisper's model once by hand first, with the command in [its README](../../services/stt/faster-whisper/README.md#install): it's over a gigabyte, and a first start that has to download it can take longer than Banter waits for the server. Banter starts each of these servers the first time a conversation needs it, and stops it after 30 minutes without use.

Any other choice needs its registry entry added and `config.json` pointed at it, as its section shows.

**A speech server you already run** works if it serves an API Banter has an adapter for: OpenAI's speech or transcription API, or for live transcription, Deepgram's streaming API or OpenAI Realtime ([the speech server API](../reference/speech-server-api.md) lists them). To use it, register it as in [Adding another server](speech-servers.md#adding-another-server). Your browser calls it directly, so it must allow Banter's address in its [CORS](speech-servers.md#cors) settings. Banter sends no API key, so a hosted API that needs one, such as OpenAI's or Deepgram's, can't be used yet.

**Speech on another machine:** see [shard.md](shard.md).

To change the voice, see [voices-and-models.md](voices-and-models.md#changing-the-default-voice).

## Step 3: talk

Open `http://localhost:4200` on the machine running Banter. Press the voice button in the message box ("Turn voice on") and allow the microphone when the browser asks.

The first time, Banter has to start both speech servers, so voice can take a minute or more to come up. After that, it listens, tells when you've finished speaking, and starts speaking before the agent has finished writing its reply. Talk over it and it stops speaking and listens.

If a speech server shows healthy on the services page but voice fails, check [CORS](speech-servers.md#cors) first.

### From a phone or another computer

Browsers only allow the microphone on a secure page. `http://localhost` counts, but only on the machine running Banter. From any other device, a plain `http://<lan-address>` page works for text chat, but voice can't start.

To talk from another device, serve Banter over https. [remote-access.md](remote-access.md) shows how with Tailscale. Every new address you open Banter from also needs adding to:

- the gateway's `gateway.controlUi.allowedOrigins` ([above](#allow-banters-address-in-your-gateway)), and
- every speech server's CORS allowlist ([speech-servers.md](speech-servers.md#cors)).

On iPhone and iPad, see [ios.md](ios.md).

---

The rest of this page is for when the install script doesn't fit your setup, or something goes wrong.

## Manual setup

The script's steps, by hand. Run these on the machine that will run Banter.

```bash
bun install
```

The browser's speech-detection and turn-detection models are committed to the repo, so there is nothing to download. `cd dashboard && bun run setup` checks them against their pinned hashes.

### Configure it

Create the two config files in the install folder (`~/services/banter` by default):

```bash
mkdir -p ~/services/banter
cp control/control-plane/data/registry.example.json ~/services/banter/registry.json
cp control/control-plane/data/config.example.json    ~/services/banter/config.json
```

In `config.json`, set `integrations.openclaw.gateway.url` and `token` to your gateway's. The example `registry.json` is enough to start Banter; step 2 above covers speech. [configuration.md](../reference/configuration.md) has the minimum and every field.

**Paste the token itself.** `config.json` accepts `"${OPENCLAW_GATEWAY_TOKEN}"` in place of the token, read from the environment. But the installed service loads no environment file, so the placeholder resolves to nothing and Banter connects to the gateway without a token. Only the dev server (`bun run control-dev`) reads an environment file, `$BANTER_PROD/.env.secrets`, outside the repo.

The script also sets every `*_CORS_ORIGINS` variable in the example registry to the addresses you open Banter from. Do the same in `~/services/banter/registry.json`, or run the `jq` command from `ops/install.sh`. The script uses `http://localhost` and `http://127.0.0.1`, each on Banter's port and on `5173` (the dev server's port). See [speech-servers.md](speech-servers.md#cors).

Then install Banter as a service, below.

## Install as a service

This is the only step that differs by OS.

### Linux with systemd

```bash
loginctl enable-linger $USER   # once per machine: keeps Banter running when you're not logged in
ops/control-deploy.sh
```

`control-deploy.sh` builds the web app, installs a systemd user unit, and starts it. After that, `ops/control-start.sh` and `ops/control-stop.sh` start and stop it. Run `control-deploy.sh` again to pick up code changes.

### macOS, or Linux without systemd

This path is untested; the steps below follow from the scripts.

Run the deploy. It fails at its systemd step. That's expected: everything else is in place. Then start Banter in the foreground to check it serves:

```bash
ops/control-deploy.sh || true             # expected to fail at the systemd step
~/services/banter/ops/control-runner.sh   # foreground; Ctrl+C stops it
```

On macOS, `ops/install.sh` does the same, then leaves `control-runner.sh` running in the background with its output in `~/services/banter/install-run.log`. That process stops when you log out or restart.

To keep Banter running, set up a supervisor to run `~/services/banter/ops/control-runner.sh`: a launchd agent on macOS, or whatever you use elsewhere. Banter ships no launchd agent for this. `ops/systemd/banter.service.template` shows what the systemd unit does, as a reference for writing one. If you installed to a custom folder, the script reads it from `deploy.conf`, so the supervisor needs no extra environment.

If Tailscale is installed, `control-runner.sh` also serves Banter over https on your tailnet; without Tailscale it skips that.

### Windows

Banter hasn't been tested on Windows. This is our best guess at what it needs.

Banter's scripts need Linux or macOS, so on Windows, run Banter inside WSL2 (Windows Subsystem for Linux, a Linux system that runs inside Windows; install it with `wsl --install`). Turn on systemd there by adding `systemd=true` under `[boot]` in `/etc/wsl.conf`, then follow this page's Linux steps inside WSL2.

For speech, either run the servers inside WSL2 too, using the Linux row in [step 2](#step-2-set-up-speech), or run them directly on Windows. faster-whisper's README says it runs on Windows, the `kokoro` package documents a Windows install, and [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI) runs on Windows and serves the OpenAI speech API. A server running on Windows itself is registered as an `external` service ([Choosing a runner](../reference/configuration.md#choosing-a-runner)), and Banter inside WSL2 must be able to reach it, which depends on WSL2's network settings.

You can open Banter from a browser on any OS, whatever machine runs it.

## Installing somewhere else

Banter installs to `~/services/banter`. That folder is a **copy**: the repo is the source, and the folder is what runs. To install somewhere else, create a config file:

```bash
cp ops/deploy.conf.example ops/deploy.conf
```

Uncomment `BANTER_PROD` (the folder) and `BANTER_UNIT` (the systemd unit name) and set both. Every script reads them: install, deploy, start, stop and uninstall. `deploy.conf` is untracked, so the setting stays on this machine.

Set both together. Two installs on one machine need different folders *and* different unit names, or `systemctl --user restart banter` acts on whichever install holds the name. The scripts refuse a custom folder with the default unit name `banter`. A custom unit name with the default folder is allowed.

## Which files to edit

Edit the config files in the *installed* folder, not the repo you cloned:

```
~/services/banter/registry.json
~/services/banter/config.json
```

Use your `BANTER_PROD` path instead if you set one. Editing the repo's `*.example.json` files changes nothing until you deploy. A deploy then merges them into your files field by field: it keeps what you or Banter changed, and stops, naming the fields, if both sides changed the same one. See [Deployment](../reference/configuration.md#deployment).

A speech server on another machine has its entry in that machine's own `registry.json`; see [shard.md](shard.md).

[ops/README.md](../../ops/README.md) lists the other install and run scripts, including `service-control.sh` for starting and stopping services by hand when Banter's API isn't available.

## Troubleshooting the install

- **"model asset verification failed"**: one of the browser's speech-detection or turn-detection model files is missing or damaged, and voice may not work. The install carries on. Run `cd dashboard && bun run setup` to see which file failed.
- **"control plane did not come up"**: on Linux, check `systemctl --user status banter` and `journalctl --user -u banter`. On macOS, check `~/services/banter/install-run.log`.
- **"systemd (systemctl) not found"**: you're on Linux without systemd. Follow [Manual setup](#manual-setup).
- **The script didn't ask for your gateway details**: a `config.json` or `registry.json` already exists in the install folder, so it left both alone. Edit `config.json` yourself; see [Configure it](#configure-it).

## Uninstalling

```bash
ops/control-uninstall.sh
```

This stops Banter, removes its systemd unit, removes its Tailscale https address, and deletes the install folder, including `config.json`, `registry.json` and `state/`. Copy them out first to keep them. Without systemd, it stops the running `control-runner.sh` instead. `ops/shard-uninstall.sh` does the same on a shard machine. To reinstall, run `ops/control-deploy.sh` again.

## Next

- [operations.md](operations.md): running and updating Banter.
- [plugins/openclaw.md](plugins/openclaw.md): the OpenClaw voice-mode plugin.
- [configuration.md](../reference/configuration.md): every config field.
