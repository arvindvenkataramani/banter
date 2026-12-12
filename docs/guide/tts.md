# TTS setup

Install steps and registry and config snippets for each text-to-speech server in [models.md](models.md#text-to-speech-models).

Before you copy a snippet:

- Edit the registry and config in your installed folder, not the repo; see [Which files to edit](install.md#which-files-to-edit). The `voice` snippets show only the fields to set inside your existing `voice` block.
- Replace `<your-host-id>` with a host id from your registry's `hosts`.
- Set the `*_CORS_ORIGINS` value, or the server's own CORS option, to every address you open Banter from; see [CORS](speech-servers.md#cors).
- After editing, reload; see [Applying an edit](voices-and-models.md#applying-an-edit).

A TTS server needs three things in the registry: its `services` entry, and in the `roster`, a provider and at least one voice for its model. Each `roster` snippet below adds to what is already there: a new key in `providers`, new items in `ttsModels` and `voices`. Don't replace the existing entries. [voices-and-models.md](voices-and-models.md) explains providers, models and voices and how `voice.tts.selection` refers to them; [configuration.md](../reference/configuration.md) explains each registry field.

---

## Kokoro

This repo's adapter, [`services/tts/kokoro`](../../services/tts/kokoro/README.md), runs Kokoro with PyTorch behind an OpenAI-compatible server, on the CPU or a GPU, on Linux and macOS. Banter is untested on Windows; see [Windows](install.md#windows).

Install it by following [its README](../../services/tts/kokoro/README.md#install): copy `server.py` and `requirements.txt` into the service's folder, create the `logs/` folder Banter writes the server's output to, and build the virtual environment there. Kokoro also needs `espeak-ng` for some words; install it with your system's package manager.

The example registry already has this entry and its roster. If you kept it, you only need to install the server.

```json
{
  "id": "tts-kokoro",
  "name": "Kokoro TTS",
  "capabilityId": "tts",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": ".venv/bin/uvicorn server:app --host 127.0.0.1 --port {port}"
  },
  "ops": {
    "env": {
      "workingDirectory": "~/services/tts/kokoro",
      "variables": { "KOKORO_CORS_ORIGINS": "http://localhost:4200,http://localhost:5173" }
    }
  },
  "network": { "port": 8002, "healthPath": "/health" },
  "lifecycle": { "loadStrategy": "demand", "autoStart": false, "shutdown": true, "idleUnload": true, "idleTimeout": 1800000, "startupTime": 90000, "restartOnCrash": true, "maxRestarts": 3 },
  "provides": [
    {
      "api": "openai.audio.speech",
      "omits": ["parameter:instructions", "parameter:stream_format"],
      "restricts": { "response_format": ["wav"] }
    }
  ],
  "models": {
    "loading": "required",
    "autoLoad": "always",
    "resident": "one",
    "load": { "method": "POST", "path": "/v1/models", "query": { "model_name": "{model}" } },
    "unload": { "method": "DELETE", "path": "/v1/models", "query": { "model_name": "{model}" } }
  }
}
```

`KOKORO_CORS_ORIGINS` is a comma-separated list; if it's unset, the browser refuses every call. `startupTime` gives the server 90 seconds, since it loads PyTorch before it answers.

The server always answers in WAV, so the entry restricts `response_format` to `wav`. It doesn't implement `instructions` or `stream_format`, so the entry omits them. The `models` block tells Banter how to load and unload the model.

The adapter speaks American English only, so its voices are the `af_` (female) and `am_` (male) presets. The roster declares the model once, the provider that serves it, and each voice. This is the example registry's, trimmed to one voice:

```json
"roster": {
  "ttsModels": [{ "id": "kokoro-82m", "name": "Kokoro 82M" }],
  "providers": {
    "tts-kokoro": {
      "resolvesVoices": false,
      "serves": [{ "model": "kokoro-82m", "key": "kokoro-82m" }]
    }
  },
  "voices": [
    {
      "id": "heart",
      "name": "Heart",
      "renderings": [{ "model": "kokoro-82m", "method": "preset", "key": "af_heart" }]
    }
  ]
}
```

`resolvesVoices` is `false` because the adapter doesn't read the registry; Banter sends it the preset name, `af_heart`.

Set `voice.tts.selection` in `config.json`:

```json
"voice": {
  "tts": {
    "selection": { "serviceId": "tts-kokoro", "model": "kokoro-82m", "voice": "heart" }
  }
}
```

The first time the server loads the model, it downloads the weights into `~/.cache/huggingface`. To add more voices, see [voices-and-models.md](voices-and-models.md).

---

## NeuTTS Air

This repo's adapter, [`services/tts/neutts-air`](../../services/tts/neutts-air/README.md). It runs on the CPU and suits short replies; long ones lose quality. Each voice comes from a short recording of a speaker and its transcript.

Install it by following [its README](../../services/tts/neutts-air/README.md#install): copy `server.py`, `requirements.txt` and `voices.example.yaml` into the service's folder, create `logs/` and a virtual environment, and install NeuTTS from a patched copy of its source (the published package doesn't work with this adapter).

Then set up a voice. Copy `voices.example.yaml` to `voices.yaml` in the same folder. It declares one voice, `example`, read from `voices/example.wav` (a recording) and `voices/example.txt` (what is said in it). Create the `voices/` folder and put those two files in it, or edit `voices.yaml` to name your own. The server won't start until every voice in `voices.yaml` has its files.

Add this entry to `registry.json`'s `services`:

```json
{
  "id": "tts-neutts-air",
  "name": "NeuTTS Air",
  "capabilityId": "tts",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": ".venv/bin/uvicorn server:app --host 127.0.0.1 --port {port}"
  },
  "ops": {
    "env": {
      "workingDirectory": "~/services/tts/neutts-air",
      "variables": { "NEUTTS_CORS_ORIGINS": "http://localhost:4200,http://localhost:5173" }
    }
  },
  "network": { "port": 8004, "healthPath": "/health" },
  "lifecycle": { "loadStrategy": "demand", "idleUnload": true, "idleTimeout": 1800000, "startupTime": 120000 },
  "provides": [
    {
      "api": "openai.audio.speech",
      "omits": ["parameter:instructions", "parameter:stream_format"],
      "restricts": { "response_format": ["wav", "mp3"] }
    }
  ],
  "models": { "loading": "none" }
}
```

`NEUTTS_CORS_ORIGINS` is a comma-separated list; if it's unset, the browser refuses every call. The server loads its model and encodes every voice before it answers, so `startupTime` gives it two minutes.

Banter asks for `wav`, the first format in `restricts`. The entry doesn't declare `stream-flag`, because the server's streaming mode always answers in MP3 whatever format was asked for. It declares no loading, because the server loads its one model at start.

Then add its model, provider and voice to the `roster` in `registry.json`:

```json
"roster": {
  "ttsModels": [{ "id": "neuphonic/neutts-air", "name": "NeuTTS Air" }],
  "providers": {
    "tts-neutts-air": {
      "resolvesVoices": false,
      "serves": [{ "model": "neuphonic/neutts-air", "key": "neuphonic/neutts-air" }]
    }
  },
  "voices": [
    {
      "id": "example",
      "name": "Example",
      "renderings": [{ "model": "neuphonic/neutts-air", "method": "preset", "key": "example" }]
    }
  ]
}
```

The rendering's `key` is the voice's name in `voices.yaml`. For each voice you add there, add a matching voice here.

Set `voice.tts.selection` in `config.json`:

```json
"voice": {
  "tts": {
    "selection": { "serviceId": "tts-neutts-air", "model": "neuphonic/neutts-air", "voice": "example" }
  }
}
```

---

## Pocket TTS

Apple Silicon only. There's no adapter in this repo: Pocket TTS runs on `mlx-audio`, a server that can run several models from one registry entry.

Install:

```bash
mkdir -p ~/services/tts/mlx-audio/logs && cd ~/services/tts/mlx-audio
python3 -m venv .venv && .venv/bin/pip install mlx-audio
```

Add this entry to `registry.json`'s `services`:

```json
{
  "id": "tts-mlx-audio",
  "name": "mlx-audio",
  "capabilityId": "tts",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": ".venv/bin/mlx_audio.server --host 127.0.0.1 --port {port} --allowed-origins http://localhost:4200 http://localhost:5173"
  },
  "ops": { "env": { "workingDirectory": "~/services/tts/mlx-audio" } },
  "network": { "port": 8001, "healthPath": "/v1/models" },
  "lifecycle": { "loadStrategy": "demand", "idleUnload": true, "idleTimeout": 1800000 },
  "provides": [
    {
      "api": "openai.audio.speech",
      "omits": ["parameter:stream_format"],
      "extends": ["stream-flag", "cloning-reference"]
    }
  ],
  "models": {
    "loading": "required",
    "autoLoad": "always",
    "resident": "many",
    "load": { "method": "POST", "path": "/v1/models", "query": { "model_name": "{model}" } },
    "unload": { "method": "DELETE", "path": "/v1/models", "query": { "model_name": "{model}" } }
  }
}
```

`--allowed-origins` is mlx-audio's CORS option. List every address you open Banter from, separated by spaces. mlx-audio has no health endpoint, so the entry uses `GET /v1/models`, which answers once the server is ready.

What the provision tells Banter:

- It restricts no `response_format`, so Banter asks for `mp3`. To get WAV instead, add `"restricts": { "response_format": ["wav"] }`.
- `stream-flag`: Banter can ask for audio as it's produced, instead of waiting for all of it.
- `cloning-reference`: a voice made from a recording can be used.
- `resident: "many"` with an `unload` call: mlx-audio keeps every model it has loaded, so when you switch models, Banter unloads the one you left.

Then add its model, provider and voices to the `roster` in `registry.json`. The model id, `pocket-tts`, is Banter's name; mlx-audio's name for it, `mlx-community/pocket-tts`, is the `key`. Pocket TTS has eight preset voices (`alba`, `marius`, `javert`, `jean`, `fantine`, `cosette`, `eponine`, `azelma`); two are shown, and the others follow the same pattern:

```json
"roster": {
  "ttsModels": [{ "id": "pocket-tts", "name": "Pocket-TTS" }],
  "providers": {
    "tts-mlx-audio": {
      "resolvesVoices": false,
      "serves": [{ "model": "pocket-tts", "key": "mlx-community/pocket-tts" }]
    }
  },
  "voices": [
    { "id": "alba", "name": "Alba", "renderings": [{ "model": "pocket-tts", "method": "preset", "key": "alba" }] },
    { "id": "marius", "name": "Marius", "renderings": [{ "model": "pocket-tts", "method": "preset", "key": "marius" }] }
  ]
}
```

If you merged the fluid servers, `pocket-tts` and its voices are already declared. Don't declare them again: add only the `tts-mlx-audio` provider. A voice already declared for `pocket-tts` works on mlx-audio without any edit.

To run another model on mlx-audio, declare it in `ttsModels` and add it to the same provider's `serves`. You don't need another registry entry.

Set `voice.tts.selection` in `config.json` to the voice you want:

```json
"voice": {
  "tts": {
    "selection": { "serviceId": "tts-mlx-audio", "model": "pocket-tts", "voice": "alba" }
  }
}
```

---

## fluid-tts

An Apple Silicon option (macOS 15 or later): Pocket TTS, Kokoro and LuxTTS on CoreML, from [`services/fluid`](../../services/fluid/README.md). It streams Pocket TTS audio as it's produced, and can use voices made from a recording. Its entry and roster are in `services/fluid/registry.fluid.example.json`; merge it into your registry and build the server as in [Fluid, an Apple Silicon option](speech-servers.md#fluid-an-apple-silicon-option). There's nothing to copy from this page.

---

## Another server

A template for a server with no section above. A registry entry's `provides` list names the APIs the server serves, and Banter calls it only through those. For speech, Banter has an adapter for OpenAI's speech API, `openai.audio.speech` (`POST /v1/audio/speech`), so a TTS server must serve that. [The speech server API](../reference/speech-server-api.md) has what Banter sends and expects. What any server needs, and the other steps, are in [Adding another server](speech-servers.md#adding-another-server).

Add this to `registry.json`'s `services`:

```json
{
  "id": "tts-yourservice",
  "name": "Your Service",
  "capabilityId": "tts",
  "hostId": "<your-host-id>",
  "permissions": { "enabled": true, "protected": false },
  "runner": {
    "type": "process",
    "main": "<the command that starts your server, with {port} where the port goes>"
  },
  "ops": { "env": { "workingDirectory": "~/services/tts/yourservice" } },
  "network": { "port": 8010, "healthPath": "/health" },
  "lifecycle": { "loadStrategy": "demand", "idleUnload": true, "idleTimeout": 1800000 },
  "provides": [{ "api": "openai.audio.speech", "restricts": { "response_format": ["wav"] } }],
  "models": { "loading": "none" }
}
```

Fill in:

- `network.port`: any free port. Write the number only here. Banter puts it where `{port}` appears in `runner.main` and also passes it to the server as the `PORT` environment variable. A registry with `--port 8010` written in `runner.main` doesn't load.
- `network.healthPath`: a path the server answers with a 2xx once it's ready.
- `workingDirectory`: where the server's files are. Create a `logs/` folder in it; Banter writes the server's output there and can't start the server without it.
- `restricts.response_format`: the formats the server can answer in, from `mp3`, `aac` and `wav`, most preferred first. Banter asks for the first of these and expects audio in that format back. With no restriction it asks for `mp3`. A restriction with none of the three is refused before any request.
- `omits`: add any request field the server ignores, as the entries above do.

If you start the server yourself, use `"runner": { "type": "external" }` and leave out `ops`.

Then add its model, provider and a voice to the `roster` in `registry.json`. Put the server's own names for the model and voice in the `key` fields:

```json
"roster": {
  "ttsModels": [{ "id": "vendor/model-name", "name": "Model Name" }],
  "providers": {
    "tts-yourservice": {
      "resolvesVoices": false,
      "serves": [{ "model": "vendor/model-name", "key": "vendor/model-name" }]
    }
  },
  "voices": [
    {
      "id": "voice-id",
      "name": "Voice Name",
      "renderings": [{ "model": "vendor/model-name", "method": "preset", "key": "voice-id" }]
    }
  ]
}
```

Banter doesn't check these names against the server; a wrong one fails when Banter first speaks. Voices made from a recording are in [voices-and-models.md](voices-and-models.md#adding-a-voice-with-reference-audio).

Set `voice.tts.selection` in `config.json`:

```json
"voice": {
  "tts": {
    "selection": { "serviceId": "tts-yourservice", "model": "vendor/model-name", "voice": "voice-id" }
  }
}
```
