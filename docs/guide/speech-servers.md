# Speech servers

This page covers speech servers once you've chosen and installed them: getting the browser allowed to call them (CORS), adding a server of your own, the fluid servers on Apple Silicon, and servers that run on Linux.

To choose and install a speech server for your machine, start with [Set up speech](install.md#step-2-set-up-speech). The install steps and registry snippet for each server are in [stt.md](stt.md) and [tts.md](tts.md), and [models.md](models.md) compares the models.

Edit the registry and config in your *installed* folder, not in the repo you cloned; see [Which files to edit](install.md#which-files-to-edit).

## CORS

Your browser calls each speech server directly, from Banter's address (its *origin*, such as `http://localhost:4200`). Browsers block a page from calling a server at a different address unless that server says the page's origin is allowed. This check is called CORS (cross-origin resource sharing). So each speech server needs Banter's origin in its CORS allowlist.

A missing origin is the usual reason a server that looks healthy still fails when you talk: it answers `curl`, and the browser refuses it. The browser doesn't say why.

### Which setting each server reads

Every adapter in this repo reads a comma-separated list of origins from an environment variable. Set it under the service's `ops.env.variables` in your registry. If it's unset, the server sends no CORS headers and the browser refuses every call.

| Server | Variable |
|---|---|
| `stt/faster-whisper` | `FASTER_WHISPER_CORS_ORIGINS` |
| `stt/whisper` | `WHISPER_CORS_ORIGINS` |
| `tts/kokoro` | `KOKORO_CORS_ORIGINS` |
| `tts/neutts-air` | `NEUTTS_CORS_ORIGINS` |
| `fluid-stt`, `fluid-tts` | `FLUID_CORS_ORIGINS` |

Other servers vary; check their own docs.

### What the install script sets

When `ops/install.sh` creates your registry, it sets every `*_CORS_ORIGINS` variable in it to four origins: `http://localhost` and `http://127.0.0.1`, each on Banter's port and on `5173` (the dev server's port). It only does this when it creates the registry. Anything you add afterwards, including entries copied from an example file, keeps whatever origins that file had until you edit them.

Add an origin to every speech server's allowlist when you:

- open Banter from another address, such as a LAN address (`http://192.168.1.20:4200`) or an `https` hostname;
- change the port Banter runs on.

Tailscale Serve doesn't add CORS headers, so a server you reach over your tailnet still needs its own allowlist. A shard's example registry has placeholder `https` tailnet origins; replace them with the origins you use.

The OpenClaw gateway has its own allowlist, separate from the speech servers': add every origin you open Banter from to `gateway.controlUi.allowedOrigins` too. See [Allow Banter's address in your gateway](install.md#allow-banters-address-in-your-gateway).

### Check a server

```bash
curl -si -X OPTIONS http://YOUR-SERVER/v1/audio/speech \
  -H 'Origin: http://localhost:4200' \
  -H 'Access-Control-Request-Method: POST' | grep -i allow-origin
```

Use the origin you open Banter from in place of `http://localhost:4200`, and for an STT server use `/v1/audio/transcriptions` in place of `/v1/audio/speech`.

If an `access-control-allow-origin` line comes back, the origin is allowed. If nothing comes back, the browser will refuse the server even though `curl` reaches it.

## Adding another server

Any server that serves the APIs in [speech-server-api.md](../reference/speech-server-api.md), and declares them in its registry entry, can be used: `openai.audio.transcriptions` for STT, `openai.audio.speech` for TTS, a way to load a model if it needs one, a health path, and CORS. The streaming APIs are optional: leave `voice.stt.model` unset and Banter transcribes each utterance in one piece when you pause.

1. Add a `services` entry to your registry: `capabilityId` `"stt"` or `"tts"`, its host, port and health path, and a [`provides`](../reference/components/registry.md#provides) list naming the APIs it serves. If you run the server yourself and Banter should only watch it, use `"runner": { "type": "external" }`. If Banter starts it with a command (`"type": "process"`), write the port only in `network.port`, and put `{port}` where the port goes in `runner.main`. [stt.md](stt.md#another-server) and [tts.md](tts.md#another-server) have a full entry to copy, and stt.md shows how to add live transcription.
2. For a TTS server, declare its model in the roster's `ttsModels`, add a `roster.providers` entry keyed by the service's id, and give at least one voice a rendering on the model. An STT server needs no roster entry unless you set `voice.stt.model`; then declare that model in `sttModels` and serve it from a provider. [voices-and-models.md](voices-and-models.md#adding-another-model-or-another-speech-server) has the exact shape.
3. Point `config.json` at it: `voice.stt.serviceId` for STT, `voice.tts.selection` for TTS.
4. Reload the config, and restart the server if the reload asks you to; see [Applying an edit](voices-and-models.md#applying-an-edit):

   ```bash
   curl -X POST http://localhost:4200/api/config/reload   # your Banter port
   ```

A server set to start on first use (`"loadStrategy": "demand"` in its `lifecycle`) shows as **off** on the services page until a conversation starts it. If it shows unhealthy once started, or voice fails while it shows **online**, check [CORS](#cors) first.

Banter sends no API key, so a hosted API that needs one can't be used.

## Fluid, an Apple Silicon option

[`services/fluid`](../../services/fluid/README.md) holds `fluid-stt` and `fluid-tts`, speech servers for Macs with Apple Silicon on macOS 15 or later. They run on CoreML and, unlike the Python adapters, stream both transcription and audio: with a streaming STT model, you see your words as you speak. You build them from source.

1. Merge their entries into your registry with the command in [Registering them](../../services/fluid/README.md#registering-them). Replace `this-machine` in it with your host's id. Run it once: a second run adds the services again.
2. Set `FLUID_CORS_ORIGINS` on both entries to the origins you open Banter from ([CORS](#cors)). The merged entries have only `http://localhost:4200` and `http://localhost:5173`.
3. Build and install:

   ```bash
   scripts/fluid-build.sh
   ops/control-install-services.sh   # or ops/shard-install-services.sh on a shard
   ```

   `fluid-build.sh` first checks for what it needs (Apple Silicon, macOS 15, a Swift 6 toolchain, `libopus`) and tells you what's missing and how to install it. The install script copies the built servers into your installed folder.
4. Point `config.json`'s `voice.stt` and `voice.tts.selection` at the fluid services, and reload ([Applying an edit](voices-and-models.md#applying-an-edit)).

The merge keeps any model or voice you already have. `fluid-tts` serves Kokoro too, so the Kokoro voices you have work on it without an edit.

After a pull that changes the fluid sources, run both commands in step 3 again. `ops/control-deploy.sh` also installs the built servers when it deploys your working tree, but not when it deploys `main`.

The fluid servers don't build on Linux or Intel Macs.

## Linux

On Linux, use this repo's Python adapters or another server; the fluid servers are Mac-only.

### This repo's adapters

These three run on Linux the same way as on macOS:

- **[faster-whisper](../../services/stt/faster-whisper/README.md)** (STT), on CPU or an NVIDIA GPU. A GPU also needs the CUDA 12 cuBLAS and cuDNN 9 libraries, which `pip` doesn't install; its README covers this. Setup: [stt.md](stt.md#faster-whisper).
- **[Kokoro](../../services/tts/kokoro/README.md)** (TTS), on CPU or a GPU. Setup: [tts.md](tts.md#kokoro).
- **[NeuTTS Air](../../services/tts/neutts-air/README.md)** (TTS). It wraps [neuphonic/neutts](https://github.com/neuphonic/neutts), whose own docs cover CPU builds with OpenBLAS on Linux and point to GPU builds for CUDA and ROCm. Setup: [tts.md](tts.md#neutts-air).

### Other servers

Before registering one of these, check it against [Adding another server](#adding-another-server), and check that it lets you set CORS origins.

- **Other Whisper servers (STT):** [stt.md](stt.md#other-whisper-servers) lists servers that wrap faster-whisper, and whisper.cpp. whisper.cpp's `whisper-server` answers at `/inference` by default; its `--inference-path` option changes the path, and its docs mention no CORS setting.
- **[Speaches](https://github.com/speaches-ai/speaches) (STT and TTS):** an OpenAI-compatible server for transcription (faster-whisper) and speech (Kokoro or Piper), run with Docker on CPU or GPU. It loads a model when a request names it and unloads it after a period of inactivity; its registry entry must declare how its models load.
- **[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (STT and TTS):** a lightweight speech toolkit on ONNX Runtime, with no PyTorch. It runs on Linux, macOS and Windows, on x64 and ARM down to a Raspberry Pi, on CPU by default. It isn't an HTTP server Banter can call: it ships WebSocket servers and language bindings, so using it means writing or finding an adapter that serves the APIs above. This repo has none. Its models are prebuilt packages on its [`asr-models`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) and [`tts-models`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models) release pages:
  - STT: Parakeet TDT (`sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`, multilingual, and `-v2-int8`, English); Parakeet Unified, in one piece or streaming at 240, 560 or 1120 ms chunks (streaming added in [#3575](https://github.com/k2-fsa/sherpa-onnx/pull/3575)); and Nemotron, streaming at chunk sizes from 80 to 1120 ms (`sherpa-onnx-nemotron-speech-streaming-en-0.6b-*`, `sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-*`).
  - TTS: Kokoro (`kokoro-en-v0_19` for English; `kokoro-multi-lang-v1_0` and `-v1_1` for Chinese and English, with int8 builds), Piper/VITS voices, Matcha, KittenTTS, Pocket TTS and ZipVoice. For Kokoro on a Linux CPU, it's lighter than this repo's PyTorch adapter.
- **[achetronic/parakeet](https://github.com/achetronic/parakeet) (STT):** Parakeet TDT on ONNX Runtime, written in Go with no Python. It says it serves `/v1/audio/transcriptions`, including streaming. Check that it takes the audio in a multipart `file` field and has a health path, as well as CORS.
