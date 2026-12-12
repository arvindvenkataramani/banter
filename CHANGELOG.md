# Changelog

What changed in each release, for someone updating from the one before. What goes here is in [CONTRIBUTING.md](CONTRIBUTING.md#changelog).

## Unreleased

## 0.2.2

### New

- [The install guide](docs/guide/install.md) goes step by step from installing Banter, to choosing a speech-to-text and a text-to-speech server for your OS, to a first voice chat.
- `ops/install.sh` lets you skip the OpenClaw gateway: press Enter at the URL prompt, or leave `OPENCLAW_GATEWAY_URL` unset when running without prompts. Use this if you only want voice in DeepSeek Harness; Banter's own chat stays unconnected until you add a gateway to `config.json`.

### Changed

- A service's `ops.env.workingDirectory` may start with `~/`, which Banter and the install scripts resolve to your home folder. Registry snippets in the guides use `~/` again.
- `ops/control-runner.sh` prints Tailscale's error when it can't serve Banter over https, and says when Tailscale isn't installed. Banter still starts on http either way.

### Fixed

- A shard deployed to a folder other than `~/services/banter` (`BANTER_SHARD_PROD`) runs from that folder. Its launchd agent had always run the shard from `~/services/banter`.
- The example registries mark Kokoro as fast enough for conversation (`realtime: true`), so voice settings list its model and voices.

## 0.2.1

### Changed

- Error messages stay on screen until you dismiss them, and each has a Copy button that copies the whole message.

### Fixed

- The chat's history lists every conversation the gateway holds for the selected agent, wherever it was started, so one conversation can move between Banter and OpenClaw's own web and native apps and back. Only the agent's main conversation and ones started in Banter had been listed. Background sessions such as heartbeats stay out of the list; [`sessions.hiddenPatterns`](docs/reference/configuration.md#top-level) sets which.
- New chat starts a separate conversation and leaves the one you were in intact; it had been resetting the current conversation. The new chat keeps the previous chat's model if you changed it from the agent's default and used it within the last hour ([`sessions.modelCarryOverMinutes`](docs/reference/configuration.md#top-level)).

## 0.2.0

### Action needed

- Each speech service in the registry declares the APIs Banter calls it through, in its [`provides`](docs/reference/components/registry.md#provides) list. A service you registered by hand needs one; a roster provider whose service has no API Banter can call it through stops the registry from loading.
- Install the dsh plugin from this release. The plugin and the server share the shape of `GET /api/voice`, which changed, so a 0.1 plugin cannot use a 0.2 server.

### New

- The fluid servers serve the standard speech APIs: OpenAI transcription, speech and Realtime, Deepgram's listen and speak routes, and the model repository routes for loading models. [The speech server API](docs/reference/speech-server-api.md) lists what each provides.
- A voice selection that Banter cannot call is shown beside its picker in the voice settings and on the dsh plugin's settings page, and the STT picker lists a service with no API to transcribe through as disabled. A selection save naming such a service is refused. See [the selection check](docs/reference/design/service-apis.md#selections).
- [Test environment](docs/reference/test-environment.md): running a branch's control plane and fluid servers beside an installation.

### Changed

- The fluid servers load models through `POST /v2/repository/models/{name}/load`; `POST /v1/models/load` is gone.
- The example config streams transcription by default (`voice.stt.preferStreaming: true`).

### Fixed

- The dsh plugin releases everything it holds when it is turned off.
- `POST /v2/repository/index` on the fluid servers answers without a request body.
