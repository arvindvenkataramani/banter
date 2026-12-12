# STT setup

Install steps and registry and config snippets for each speech-to-text server in [models.md](models.md#speech-to-text-models).

Before you copy a snippet:

- Edit the registry and config in your installed folder, not the repo; see [Which files to edit](install.md#which-files-to-edit). The `voice` snippets show only the fields to set inside your existing `voice` block.
- Replace `<your-host-id>` with a host id from your registry's `hosts`.
- Set the `*_CORS_ORIGINS` value to every address you open Banter from; see [CORS](speech-servers.md#cors).
- After editing, reload; see [Applying an edit](voices-and-models.md#applying-an-edit).

An STT server needs no roster entry unless you set `voice.stt.model`; [voices-and-models.md](voices-and-models.md) covers the roster. [configuration.md](../reference/configuration.md) explains each registry field.

---

## faster-whisper

This repo's adapter, [`services/stt/faster-whisper`](../../services/stt/faster-whisper/README.md), runs [faster-whisper](https://github.com/SYSTRAN/faster-whisper) on the CPU or an NVIDIA GPU. faster-whisper runs on Linux, macOS and Windows; Banter itself is untested on Windows (see [Windows](install.md#windows)). It has no Metal backend, so on a Mac it runs on the CPU.

Install it by following [its README](../../services/stt/faster-whisper/README.md#install): copy `server.py` and `requirements.txt` into the service's folder, create the `logs/` folder Banter writes the server's output to, and build the virtual environment there. An NVIDIA GPU also needs CUDA libraries that `pip` doesn't install; the README covers them.

The example registry already has this entry. If you kept it, you only need to install the server.

```json
{
  "id": "stt-faster-whisper",
  "name": "Faster-Whisper STT",
  "capabilityId": "stt",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": ".venv/bin/uvicorn server:app --host 127.0.0.1 --port {port}"
  },
  "ops": {
    "env": {
      "workingDirectory": "~/services/stt/faster-whisper",
      "variables": {
        "FASTER_WHISPER_MODEL": "turbo",
        "FASTER_WHISPER_DEVICE": "auto",
        "FASTER_WHISPER_CORS_ORIGINS": "http://localhost:4200,http://localhost:5173"
      }
    }
  },
  "network": { "port": 8766, "healthPath": "/healthz" },
  "lifecycle": { "loadStrategy": "demand", "autoStart": false, "shutdown": true, "idleUnload": true, "idleTimeout": 1800000, "startupTime": 180000, "restartOnCrash": true, "maxRestarts": 3 },
  "provides": [
    {
      "api": "openai.audio.transcriptions",
      "omits": [
        "parameter:languages", "parameter:keywords", "parameter:prompt", "parameter:temperature", "parameter:include",
        "parameter:timestamp_granularities", "parameter:stream", "parameter:chunking_strategy",
        "parameter:known_speaker_names", "parameter:known_speaker_references"
      ],
      "restricts": { "response_format": ["json", "text"] }
    }
  ],
  "models": { "loading": "none" }
}
```

Set these under `ops.env.variables`:

| Variable | Default | |
|---|---|---|
| `FASTER_WHISPER_MODEL` | `turbo` | A model name faster-whisper downloads (`turbo`, `large-v3`, `distil-large-v3`, `small`, and so on), or a path to a converted model |
| `FASTER_WHISPER_DEVICE` | `auto` | `cpu`, `cuda` or `auto` |
| `FASTER_WHISPER_COMPUTE_TYPE` | `int8` on `cpu`, otherwise `auto` | `int8`, `float16`, `int8_float16`, and the other CTranslate2 types |
| `FASTER_WHISPER_CORS_ORIGINS` | none | Comma-separated addresses allowed to call the server. If unset, the browser refuses every call |

The server transcribes each utterance in one piece when you pause; it can't stream. It uses the model it started with and ignores any model named in a request. Leave `voice.stt.model` unset:

```json
"voice": {
  "stt": { "serviceId": "stt-faster-whisper" }
}
```

The first start downloads the model into `~/.cache/huggingface`. For `turbo` that is over a gigabyte, and the server isn't ready until the model has loaded, so a first start can take longer than Banter waits (`startupTime`, 180000 ms). Download the model once by hand first, with the command in [its README](../../services/stt/faster-whisper/README.md#install).

---

## Whisper (MLX)

This repo's server around `mlx-whisper`, [`services/stt/whisper`](../../services/stt/whisper/server.py). Apple Silicon only. It has no README; install it here.

Install:

```bash
mkdir -p ~/services/stt/whisper/logs
cp <banter>/services/stt/whisper/{server.py,requirements.txt} ~/services/stt/whisper/
cd ~/services/stt/whisper
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

Replace `<banter>` with the folder you cloned Banter into.

Add this entry to `registry.json`'s `services`:

```json
{
  "id": "stt-whisper",
  "name": "Whisper",
  "capabilityId": "stt",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": ".venv/bin/python server.py --model mlx-community/whisper-large-v3-turbo --port {port}"
  },
  "ops": {
    "env": {
      "workingDirectory": "~/services/stt/whisper",
      "variables": { "WHISPER_CORS_ORIGINS": "http://localhost:4200,http://localhost:5173" }
    }
  },
  "network": { "port": 8768, "healthPath": "/healthz" },
  "lifecycle": { "loadStrategy": "demand", "idleUnload": true, "idleTimeout": 1800000, "startupTime": 180000 },
  "provides": [
    {
      "api": "openai.audio.transcriptions",
      "omits": [
        "parameter:languages", "parameter:keywords", "parameter:prompt", "parameter:temperature", "parameter:include",
        "parameter:timestamp_granularities", "parameter:stream", "parameter:chunking_strategy",
        "parameter:known_speaker_names", "parameter:known_speaker_references"
      ],
      "restricts": { "response_format": ["json", "text"] }
    }
  ],
  "models": { "loading": "none" }
}
```

Then set `voice.stt` in `config.json`:

```json
"voice": {
  "stt": { "serviceId": "stt-whisper" }
}
```

For a smaller, faster model that uses less memory but is less accurate, change `--model` to a smaller Whisper checkpoint.

The server downloads and loads its model before it answers, so the first start is slow. `startupTime` gives it three minutes; raise it if the first start still times out.

---

## fluid-stt

An Apple Silicon option (macOS 15 or later): Parakeet and Nemotron on CoreML, from [`services/fluid`](../../services/fluid/README.md). Unlike the servers above it can stream, so with a streaming model you see your words as you speak. Build and install it as in [Fluid, an Apple Silicon option](speech-servers.md#fluid-an-apple-silicon-option).

Add its entry by merging `services/fluid/registry.fluid.example.json` into your registry with the command in [Registering them](../../services/fluid/README.md#registering-them), not by copying the entry below. The command sets `hostId` and the full `workingDirectory` for you, and adds the roster entries `fluid-stt` needs. After merging, edit `FLUID_CORS_ORIGINS` in the merged entry.

The merged entry looks like this, without the Deepgram and Realtime APIs the file also declares (`deepgram.listen.prerecorded`, `deepgram.listen.live` and `openai.realtime`), which let clients written for those APIs use the server; see [speech-server-api.md](../reference/speech-server-api.md#what-the-fluid-servers-provide):

```json
{
  "id": "fluid-stt",
  "name": "Fluid STT",
  "capabilityId": "stt",
  "hostId": "this-machine",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": "fluid-stt.app/Contents/MacOS/fluid-stt --port {port} --registry {registry} --provider fluid-stt"
  },
  "ops": {
    "env": {
      "workingDirectory": "~/services/fluid/fluid-stt",
      "variables": {
        "PATH": "/opt/homebrew/bin:$PATH",
        "FLUID_CORS_ORIGINS": "http://localhost:4200,http://localhost:5173"
      }
    },
    "install": {
      "artifacts": [{ "from": "services/fluid/.build/release/fluid-stt.app", "to": "fluid-stt.app" }]
    }
  },
  "network": { "port": 8767, "healthPath": "/healthz" },
  "lifecycle": { "loadStrategy": "demand", "autoStart": false, "shutdown": true, "idleUnload": true, "idleTimeout": 1800000, "restartOnCrash": true, "maxRestarts": 3 },
  "provides": [
    { "api": "fluid.stt.stream" },
    {
      "api": "openai.audio.transcriptions",
      "omits": [
        "value:timestamp_granularities=segment", "parameter:language", "parameter:languages", "parameter:keywords", "parameter:prompt",
        "parameter:temperature", "parameter:include", "parameter:chunking_strategy", "parameter:known_speaker_names", "parameter:known_speaker_references"
      ],
      "restricts": { "response_format": ["json", "text", "verbose_json"] }
    },
    { "api": "triton.model-repository", "omits": ["field:index.version"], "extends": ["resident-slot"] }
  ],
  "models": { "loading": "required", "autoLoad": "always", "resident": "one" }
}
```

`fluid-stt` holds one model at a time, and a request naming another model replaces it.

It reads which models it can load from the `fluid-stt` provider in the registry's `roster`, which is why `--registry` and `--provider` are required. The merged roster offers:

- `parakeet-tdt-v3`: transcribes when you pause
- `parakeet-unified-0.6b`: either, as you choose
- `nemotron-streaming-en-0.6b`: streams, at three chunk sizes

In the same provider block, `defaultModel` is what the server loads when a request names no model, and `idleUnloadMs` is how long a model stays loaded without work (30 minutes if absent). To add or change a model, see [voices-and-models.md](voices-and-models.md).

Set `voice.stt` in `config.json` to the service and model:

```json
"voice": {
  "stt": { "serviceId": "fluid-stt", "model": "parakeet-unified-0.6b", "preferStreaming": true }
}
```

`preferStreaming` matters only for a model that can do both: `true` shows your words as you speak, `false` transcribes when you pause.

---

## Parakeet on MLX (third-party)

Two third-party servers run [Parakeet](https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3) on Apple Silicon through MLX. Neither has been tested with this version of Banter.

**[parakeet-mlx-fastapi](https://github.com/yashhere/parakeet-mlx-fastapi)** wraps [parakeet-mlx](https://github.com/senstella/parakeet-mlx) in an HTTP server. It isn't on PyPI; install it from GitHub:

```bash
mkdir -p ~/services/stt/parakeet/logs && cd ~/services/stt/parakeet
python3 -m venv .venv && .venv/bin/pip install git+https://github.com/yashhere/parakeet-mlx-fastapi.git
```

Banter starts it with `.venv/bin/parakeet-server --model mlx-community/parakeet-tdt-0.6b-v3 --host 127.0.0.1 --port {port}`. It serves `POST /audio/transcriptions`, with no `/v1` prefix, and a health check at `/healthz`. It sends no CORS headers, so the browser refuses it as installed; it needs something in front of it that adds Banter's origin (see [CORS](speech-servers.md#cors)). Register it as in [Another server](#another-server).

**[mlx-audio](https://github.com/Blaizzy/mlx-audio)**'s server (`mlx_audio.server`) serves `/v1/audio/transcriptions` and loads the model a request names. Its README lists Parakeet among its speech-to-text models but shows the server only with Whisper. [Pocket TTS in tts.md](tts.md#pocket-tts) shows how to install and register mlx-audio, including its CORS option (`--allowed-origins`).

## Other Whisper servers

These aren't this repo's code, and none has been tested with Banter:

- [whisper.cpp](https://github.com/ggml-org/whisper.cpp)'s `whisper-server`. It answers at `/inference` by default, not the OpenAI path; its `--inference-path` option changes that. Its docs mention no CORS setting.
- Projects that wrap faster-whisper in an OpenAI-compatible server:
  - [speaches-ai/speaches](https://github.com/speaches-ai/speaches)
  - [hwdsl2/docker-whisper](https://github.com/hwdsl2/docker-whisper): Docker, CUDA, multi-arch
  - [hwdsl2/whisper-install](https://github.com/hwdsl2/whisper-install): installer for the Debian, Ubuntu and RHEL families

Register one with the entry in [Another server](#another-server). Check that it allows Banter's address in its CORS settings: the browser calls the server directly, so a server that answers `curl` can still fail from the page.

---

## Another server

A template for a server with no section above. A registry entry's `provides` list names the APIs the server serves, and Banter calls it only through those. For speech-to-text, Banter has adapters for:

- **Transcribing each utterance when you pause:** OpenAI's transcription API, `openai.audio.transcriptions` (`POST /v1/audio/transcriptions`).
- **Live transcription, which shows your words as you speak:** Deepgram's live API, `deepgram.listen.live` (a WebSocket at `/v1/listen`), or OpenAI Realtime, `openai.realtime` (a WebSocket at `/v1/realtime`).

[The speech server API](../reference/speech-server-api.md) has what Banter sends and expects for each. What any server needs, and the other steps, are in [Adding another server](speech-servers.md#adding-another-server).

The entry below is for a server that serves OpenAI's transcription API. [Adding live transcription](#adding-live-transcription) shows what to add for one that streams.

Add this to `registry.json`'s `services`:

```json
{
  "id": "stt-yourservice",
  "name": "Your Service",
  "capabilityId": "stt",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": "<the command that starts your server, with {port} where the port goes>"
  },
  "ops": { "env": { "workingDirectory": "~/services/stt/yourservice" } },
  "network": { "port": 8770, "healthPath": "/health" },
  "lifecycle": { "loadStrategy": "demand", "idleUnload": true, "idleTimeout": 1800000 },
  "provides": [{ "api": "openai.audio.transcriptions" }],
  "models": { "loading": "none" }
}
```

Fill in:

- `network.port`: any free port. Write the number only here. Banter puts it where `{port}` appears in `runner.main` and also passes it to the server as the `PORT` environment variable. A registry with `--port 8770` written in `runner.main` doesn't load.
- `network.healthPath`: a path the server answers with a 2xx once it's ready.
- `workingDirectory`: where the server's files are. Create a `logs/` folder in it; Banter writes the server's output there and can't start the server without it.
- `provides`: as shown, it claims the server implements the whole OpenAI transcription API. List under `omits` any request field it ignores, as the entries above do. Banter asks for `json` or `verbose_json`, so the server must answer one of them.

If you start the server yourself, use `"runner": { "type": "external" }` and leave out `ops`.

Then set `voice.stt` in `config.json`:

```json
"voice": {
  "stt": { "serviceId": "stt-yourservice" }
}
```

### Adding live transcription

If the server also serves Deepgram's live API, add it to `provides`:

```json
"provides": [
  { "api": "openai.audio.transcriptions" },
  { "api": "deepgram.listen.live", "extends": ["endpointing-off"] }
]
```

`endpointing-off` says the server honours `endpointing=false`, so Banter, not the server, decides where each utterance ends. Banter won't stream through a Deepgram entry without it. For OpenAI Realtime, add `{ "api": "openai.realtime" }` instead. A server that only streams can leave out `openai.audio.transcriptions`.

Banter streams only for a model declared as streaming, so add the model to the `roster` in `registry.json`, with the server's own name for it as the `key`:

```json
"roster": {
  "sttModels": [{ "id": "your-model", "name": "Your Model", "kind": "both" }],
  "providers": {
    "stt-yourservice": {
      "serves": [{ "model": "your-model", "key": "your-model" }]
    }
  }
}
```

`kind` is `"streaming"` for a model that only streams, `"batch"` for one that only transcribes whole utterances, and `"both"` for one that does either. Then name the model in `config.json`:

```json
"voice": {
  "stt": { "serviceId": "stt-yourservice", "model": "your-model", "preferStreaming": true }
}
```

With `"kind": "both"`, `preferStreaming: true` makes Banter stream when the server offers both; without it, Banter transcribes each utterance whole.
