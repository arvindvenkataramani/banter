# Banter

A conversational voice interface for agent harnesses, using fully private & self-hosted transcription and speech services of your choice.

It can tell when you've finished speaking, removes filler words, starts speaking before the agent has finished writing its reply, and lets you interrupt. Speech models can start when a conversation needs them and unload when idle, on as many machines as you like.

Built against [OpenClaw](https://docs.openclaw.ai/), and adaptable to other agent harnesses. A [plugin for DeepSeek Harness](docs/guide/plugins/dsh-voice/README.md) is available.

![Banter's chat interface, desktop and mobile](docs/images/screenshot.jpg)

## What it does

**Banter is designed to have fast, natural-feeling conversations, with zero effort. Speech quality depends on the models you run, and they can all be private and self-hosted.**

### Features

**Thoughtful turn-taking.** Most voice interfaces wait a fixed number of milliseconds for silence, so pausing to think cuts you off. Banter runs two ONNX models in the browser: Silero VAD decides when you are speaking, and pipecat's smart-turn decides whether you have finished a thought or merely paused. "I was thinking that…" and "I was thinking that." get different treatment. Banter starts speaking the reply while the agent is still writing it, and if you talk over it, it stops speaking and listens. You can tune all of this in `config.json`.

**Simultaneous text chat.** Message history, streaming responses, tool calls as expandable cards, and a session list for switching between conversations. Turn voice off and it works as a plain text chat. It doesn't replace a full text client: there's no steering, response queue or file upload. The UI is tuned to be a voice-first interface. Unlike the Discord integrations, you can talk and type in the same conversation.

**Full control over your speech and text data.** You run the speech-to-text and text-to-speech servers yourself, so your audio only goes to machines you control. The voice-activity and turn-detection models download once, are checked against pinned hashes, and then run in your browser.

**Services can start when needed and unload when idle.** Services can be set to start on first use and stop after a period of inactivity, so one machine can host more models than it can hold in memory at once. The services page shows each service's health, and lets you start and stop them by hand.

**Services can live anywhere.** To Banter, a service is just an address and a health-check URL. It can run on the same machine, on another one, or under a tool you manage yourself. Banter can start a service directly, through systemd or launchd, or with the service's own start and stop commands. It can also just monitor a service you run yourself. It was built for speech models, but any HTTP service can be registered too.

**Nothing to install on client devices.** Banter ships a web manifest, so it can be saved to a phone's home screen and run standalone. An unattended mode enables a screen lock for hands-free use on phones.

## Requirements and constraints

- Each speech server's registry entry declares which APIs it serves, and Banter calls it through those. Banter has adapters for OpenAI's speech and transcription APIs, and for live transcription over Deepgram's streaming API, OpenAI Realtime and the fluid servers' own protocol; see [the speech server API](docs/reference/speech-server-api.md). Speech servers must also allow CORS from Banter's origin; see [docs/guide/speech-servers.md](docs/guide/speech-servers.md).
- The install scripts target Linux with systemd. On macOS or Linux without systemd, run the control plane under a supervisor you provide; native Windows is not supported. See [docs/guide/install.md](docs/guide/install.md#install-as-a-service).
- There is no tool-use or action-approval UX, deliberately: a hastily built gate in a voice interface would be insecure. If your harness needs approvals, see [docs/guide/adapting.md](docs/guide/adapting.md#no-tool-approvals).

## Quick start

Needs [Bun](https://bun.sh), `jq`, `lsof` and an [OpenClaw](https://github.com/openclaw/openclaw) gateway; [docs/guide/install.md](docs/guide/install.md) has the full list.

```bash
git clone https://github.com/arvindvenkataramani/banter.git
cd banter
ops/install.sh
```

The script installs the Banter server, which you open in a browser. It asks for your gateway URL and token, sets the server up to run as a service, and prints its address (`http://localhost:4200` by default). Text chat works right away.

Two optional extras:

- **Speech servers.** Voice needs them; text chat works without. Banter doesn't install any. Each has its own README with install steps ([`services/README.md`](services/README.md) lists them), then see [docs/guide/speech-servers.md](docs/guide/speech-servers.md) for CORS and for adding your own.
- **The dsh plugin.** To use voice inside DeepSeek Harness, follow [docs/guide/plugins/dsh-voice/setup.md](docs/guide/plugins/dsh-voice/setup.md) to build and install it. You'll need the address the script printed.

An LLM or agent can follow [docs/guide/install.md](docs/guide/install.md) for you.

> **Voice needs https, or localhost.** Browsers only give the microphone to a secure page. On the machine running the Banter server, `http://localhost:4200` works. On a phone or another computer, a plain `http://<lan-address>` page supports text chat but not voice. Serve Banter over https for that: [docs/guide/remote-access.md](docs/guide/remote-access.md) shows how with Tailscale. The settings dialog warns when the page can't use the microphone.

## Documentation

Start with [install](docs/guide/install.md), then [speech servers](docs/guide/speech-servers.md) and [which models to run](docs/guide/models.md).  
Running it: [operations](docs/guide/operations.md) · [remote access](docs/guide/remote-access.md).

Plugins: [OpenClaw](docs/guide/plugins/openclaw.md) · [DeepSeek Harness](docs/guide/plugins/dsh-voice/README.md).

Reference: [configuration](docs/reference/configuration.md) · [architecture](docs/reference/architecture.md) · [adapting to another harness](docs/guide/adapting.md).

Everything else is in the [documentation index](docs/README.md).

## Architecture

Banter is one server. It runs the **control plane** (the registry of services and machines, health checks, and starting speech services on demand) and serves the **web app** (the chat UI and the services page). Around it:

- **Voice engine** (`voice-engine/`): the voice loop (microphone, speech detection, turn-taking, playback). It runs in the browser, and is used by the web app and by the dsh plugin.
- **Speech services** (`services/`): separate servers that serve speech models over APIs Banter has adapters for, such as OpenAI's or Deepgram's. Pick the ones you want and add them to the registry; see [docs/guide/models.md](docs/guide/models.md) and [services/README.md](services/README.md), including the [faster-whisper](services/stt/faster-whisper/README.md), [Kokoro](services/tts/kokoro/README.md) and [fluid](services/fluid/README.md) adapters.
- **Shard** (optional): another Banter server on a second machine, for services that need different hardware. It has no web app; the main server polls its API. See [docs/guide/shard.md](docs/guide/shard.md).
- **Plugins**: [OpenClaw voice-mode](docs/guide/plugins/openclaw.md) tells the agent it is being spoken to, and [dsh voice](docs/guide/plugins/dsh-voice/README.md) brings voice into DeepSeek Harness. The OpenClaw plugin is optional and only affects the OpenClaw agent you set it for, whichever client opens the session; the dsh plugin is required for voice there and needs the Banter server running.

The machines only need to reach each other; for voice from another device, see [remote access](docs/guide/remote-access.md). [docs/reference/architecture.md](docs/reference/architecture.md) has the full picture.

## Hardening

The defaults assume one machine or a trusted network. Before you expose Banter beyond that:

- **Unauthenticated gateway on a bare deploy.** If `integrations.openclaw.gateway.token` is left as `"${OPENCLAW_GATEWAY_TOKEN}"` and the deployed service has no env file loading that variable, the placeholder resolves to nothing and the gateway connection goes unauthenticated (see [Configure it](docs/guide/install.md#configure-it)). Paste the real token for any deployed run, or confirm your env file is actually loaded.
- **CORS on STT/TTS services.** The browser calls your speech servers cross-origin from Banter's own origin, so each one needs its CORS origins set to match — see the "CORS" section in [docs/reference/configuration.md](docs/reference/configuration.md#cors) and [docs/guide/speech-servers.md](docs/guide/speech-servers.md#cors). Leaving these wide open lets any page in a user's browser call your speech servers.
- **Plain http.** Banter defaults to `http`, which suits one machine or a trusted home network. Beyond that, use `https`: see [Why https](docs/guide/remote-access.md#why-https).
- **Remote dev access.** The dev server (`dashboard/vite.config.ts`) only accepts `localhost` by default — reaching it from another device (e.g. over Tailscale, for testing on a phone) needs a hostname added to Vite's `allowedHosts`. Add it locally, e.g.:
  ```ts
  server: {
    host: '127.0.0.1',
    allowedHosts: ['your-host.your-tailnet.ts.net'],
    proxy: { '/api': process.env.VITE_PROXY_TARGET ?? 'http://localhost:4200' },
  },
  ```
  If you share your fork, don't commit your real hostname.

## Forking and customising

Published as-is and only occasionally maintained (roughly every six months), with no support implied. Issues and PRs are welcome, and forking is fine if a response is slow. To run it from source, run the tests, or change a plugin, see the [developer guide](docs/reference/README.md). Swapping the agent backend is the most likely large change; [protocols](docs/reference/protocols/) is where to start.

## Status and license

**Apache-2.0** — see `LICENSE` for the terms and `NOTICE` for attribution. In short, for the code in this repository:

- **Use it** for anything, including commercially, privately, or as part of a product you sell. No fee, no permission needed, no obligation to publish what you build.
- **Change it and redistribute it**, under this license or another, provided you ship a copy of the license, keep the existing copyright and attribution notices, mark the files you modified as changed, and carry the `NOTICE` file forward — in the source, the documentation, or a display the software generates.
- **Patents**: contributors grant you a patent license for their contributions, which terminates if you sue someone alleging this software infringes a patent.
- **No warranty and no liability.** It is provided as-is; if it breaks something, that is yours to deal with.
- **No trademark rights** — the license covers the code, not the name.

That covers this repository's own code. It does **not** cover what you run underneath it — the models and some third-party service adapters are governed by their own publishers' terms, separate from this repository's.

This summary is for orientation, not legal advice; `LICENSE` is what governs.
