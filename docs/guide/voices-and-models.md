# Voices and models

How Banter knows which models and voices your speech servers offer, and how to change them. This page covers changing the default voice, adding or removing a voice, adding a voice cloned from a recording, and adding a model or a speech server.

For what every field means, see [Roster](../reference/components/registry.md#roster) in the registry reference. This page is about editing it.

Make every edit below in your installed `registry.json` and `config.json` (in `~/services/banter`, or your `BANTER_PROD` folder), not in the repo's `.example.json` files; see [Which files to edit](install.md#which-files-to-edit). A speech server on a [shard](shard.md), a second machine, has its roster entries in that machine's own `registry.json`.

---

## The pieces

Each machine's `registry.json` has a `roster` section. It declares three kinds of thing, each once:

- **A model** is one set of weights, listed in `ttsModels` or `sttModels` with an `id` and a display `name`. A TTS model that can clone a voice from a recording has a `cloning` block saying what recording it needs; a model without one can't clone. Kokoro is one model, `kokoro-82m`, whichever server runs it.
- **A provider** is a speech server, keyed by its service id in the registry. Its `serves` list names each model it runs, with `key`, the server's own name for that model, which can differ from the model id. A TTS provider also sets `resolvesVoices` (below). How Banter calls the server, and the audio format it returns, are set in the server's `services` entry, under `provides`, not here.
- **A voice** has a name and exists apart from any model. Its `renderings` say which models can speak it and how. A `preset` rendering carries the model's own name for the voice (`af_heart`). A `clone` rendering has no key: the model copies the voice from one of the voice's `recordings`. A rendering names a model, never a server. A server can speak a voice when the voice has a rendering on a model that server serves.

The example registry (`control/control-plane/data/registry.example.json`) is the worked example on this page. Its TTS provider, `tts-kokoro`, serves one model, `kokoro-82m`, and it has 20 voices (`alloy`, `heart`, `sarah` and so on), each with a preset rendering on that model. Its STT provider, `stt-faster-whisper`, serves one model, `faster-whisper`. The TTS side, trimmed:

```json
"roster": {
  "ttsModels": [
    { "id": "kokoro-82m", "name": "Kokoro 82M" }
  ],
  "providers": {
    "tts-kokoro": {
      "resolvesVoices": false,
      "serves": [
        { "model": "kokoro-82m", "key": "kokoro-82m", "realtime": false, "streaming": false }
      ]
    }
  },
  "voices": [
    {
      "id": "heart",
      "name": "Heart",
      "renderings": [
        { "model": "kokoro-82m", "method": "preset", "key": "af_heart" }
      ]
    }
  ]
}
```

`resolvesVoices: true` means the server reads the registry itself and works out the voice on its own; the fluid servers do this. `false` means Banter works out what to send it. Set `false` for any server that isn't part of Banter.

In `serves`, `streaming: true` means the server can stream that model's audio, and `realtime: true` means it's fast enough for conversation. Leaving either out means `false`. Voice settings in Banter list only the models a server serves with `realtime: true`.

`config.json` names roster ids only: `voice.tts.selection` names a service, a model and a voice, and `voice.stt` names a service:

```json
"tts": {
  "selection": { "serviceId": "tts-kokoro", "model": "kokoro-82m", "voice": "heart", "speed": 1 }
}
```

A voice that isn't declared in the roster doesn't exist, and Banter refuses a selection that names one.

**When you edit `config.json` by hand, Banter doesn't check your selection against the roster.** A mistyped voice id, or a voice with no rendering on the selected model, shows up only afterwards: `GET /api/voice` then reports a `resolutionError` or `selectionError` under `tts.selection` saying what's wrong.

---

## Changing the default voice

In `config.json`, set `voice.tts.selection.voice` to another voice id. The voice needs a rendering on the selected `model`, and the selected `serviceId` has to serve that model:

```json
"selection": { "serviceId": "tts-kokoro", "model": "kokoro-82m", "voice": "sarah", "speed": 1 }
```

Then reload; see [Applying an edit](#applying-an-edit). This changes only `config.json`, so no server needs restarting.

You can also choose the voice in Banter's voice settings, but only for a model served with `realtime: true`. The example registry's `tts-kokoro` isn't, so with it, edit `config.json`.

---

## Adding or removing a voice on an existing model

To add a voice to a model, add an entry to `roster.voices` in `registry.json`:

```json
{
  "id": "nova",
  "name": "Nova",
  "renderings": [
    { "model": "kokoro-82m", "method": "preset", "key": "af_nova" }
  ]
}
```

The example registry already has `nova`, and every other American English Kokoro preset, so use this shape for a voice you've removed or for another model's presets. Voice ids must be unique.

`key` is the model's own name for the voice, the one its server expects. Banter can't check it, so a wrong key fails only when Banter tries to speak with that voice. Give the voice a readable id of your own (`nova`), not the model's key.

One voice can have a preset rendering on one model and a clone rendering on another: the same voice, made differently depending on which model speaks it. If a voice has more than one rendering on the same model, Banter uses the first.

To remove a voice, delete its entry from `roster.voices`, and change any `voice.tts.selection` that names it.

After a voice edit, reload. A server that reads the registry itself (`resolvesVoices: true`) also needs restarting; see [Applying an edit](#applying-an-edit).

---

## Adding a voice with reference audio

Only a model with a `cloning` block can clone. The voice gets a `clone` rendering on that model, with no key, and one or more `recordings` for the model to copy her from:

```json
{
  "id": "custom-voice",
  "name": "Custom Voice",
  "recordings": [
    {
      "audio": "/home/alex/refs/custom-voice.wav",
      "text": "/home/alex/refs/custom-voice.txt",
      "durationS": 4.6,
      "sampleRate": 24000
    }
  ],
  "renderings": [
    { "model": "<model id>", "method": "clone" }
  ]
}
```

- `audio` and `text` are absolute paths, on the machine whose registry declares the voice, to the recording and to a file holding its transcript. Every recording needs both, even for a model that isn't sent the transcript.
- `durationS` and `sampleRate` describe the recording. Banter doesn't read them from the file, so get them right: if they're wrong, Banter trusts the wrong numbers.

The model's `cloning` block says what a recording must have: a transcript (`requiresText`), a length between `minDurationS` and `maxDurationS` (both inclusive), and a `sampleRate`. Banter checks each recording against it. If none of the voice's recordings fits, the registry fails to load, and the error names the voice and the model. If several fit, Banter uses the first.

A recording on its own does nothing: add a clone rendering for each model that should use it.

The example registry has no model that clones. [`services/fluid`](../../services/fluid/README.md#voices-from-reference-audio) has a worked example with two that do.

---

## Adding another model or another speech server

**Another model on a server you already have:** declare the model once, in `ttsModels` or `sttModels`, then add it to that provider's `serves`:

- A TTS model needs `id` and `name`, plus a `cloning` block if it can clone.
- An STT model needs `id`, `name` and `kind`: `"batch"` (transcribes each utterance when you pause), `"streaming"`, or `"both"`.
- The `serves` entry is `{ "model": "<model id>", "key": "<the server's name for it>" }`.

Model ids must be unique across `ttsModels` and `sttModels` together. If another provider on the same machine already serves the model, add only the `serves` entry. A TTS model has no voices of its own: it can speak only the voices that have a rendering on it, so add renderings to existing voices, or add new voices, before you can select it.

**Another speech server:** first check it meets [What any server needs](models.md#what-any-server-needs). Then:

1. Add its `services` entry, with `provides` naming the API it serves. [Adding another server](speech-servers.md#adding-another-server) covers the entry, and [tts.md](tts.md#anything-else-openai-compatible) and [stt.md](stt.md#anything-else-openai-compatible) have full ones to copy.
2. Add a `roster.providers` entry keyed by the service's id, serving at least one declared model.
3. For a TTS server, give at least one voice a rendering on that model. An STT server needs no roster entry unless you set `voice.stt.model`.

For a TTS server you run yourself:

```json
"services": [
  {
    "id": "my-tts-server",
    "name": "My TTS Server",
    "capabilityId": "tts",
    "hostId": "<your-host-id>",
    "permissions": { "enabled": true, "protected": false },
    "runner": { "type": "external" },
    "network": { "port": 9000, "healthPath": "/health" },
    "provides": [{ "api": "openai.audio.speech" }]
  }
],
"roster": {
  "ttsModels": [
    { "id": "my-model", "name": "My Model" }
  ],
  "providers": {
    "my-tts-server": {
      "resolvesVoices": false,
      "serves": [
        { "model": "my-model", "key": "my-model" }
      ]
    }
  },
  "voices": [
    {
      "id": "voice-a",
      "name": "Voice A",
      "renderings": [
        { "model": "my-model", "method": "preset", "key": "voice-a" }
      ]
    }
  ]
}
```

Add these to the `services` and `roster` you already have, don't replace them. `hostId` must be a host in your registry's `hosts` (the example's is `this-machine`). `"runner": { "type": "external" }` means you start the server yourself and Banter only monitors it.

The registry fails to load if:

- a provider names a service that isn't in `services` (add the service entry first);
- a service a provider names has no `provides` for what it's used for;
- a `serves` entry names a model that isn't declared;
- a TTS provider has no `resolvesVoices`.

A model that no voice has a rendering on loads, but nothing can select it. Add `"realtime": true` to its `serves` entry if the server is fast enough for conversation and you want it in voice settings.

If the voice you want is already declared because another model speaks her, add a rendering to that voice instead of declaring her again. She's then available on the new model too.

Banter doesn't check the roster against a server that isn't part of Banter. A wrong `key`, in `serves` or in a rendering, fails when Banter calls the server, not when the registry loads.

---

## Applying an edit

1. **Reload.** In Banter, open the settings menu (the gear) and choose **Reload config**, or run:

   ```bash
   curl -X POST http://localhost:4200/api/config/reload   # your Banter port
   ```

   This re-reads `config.json` and `registry.json`, and on a setup with shards, each shard's registry too.

2. **Restart a server if the reload asks you to.** A `provider-changed` warning names a server that needs restarting before it sees your edit. Banter shows each warning after **Reload config**; from `curl`, they're in the response's `warnings`. Restart the server:

   ```bash
   curl -X POST http://localhost:4200/api/services/<id>/restart
   ```

   If Banter's API isn't available, use `ops/service-control.sh restart <service>` instead.

The reload warns when a provider's roster entry changes. For a server that reads the registry itself, such as the fluid servers, it also warns when a model it serves or (for TTS) a voice changes, because that server reads them only when it starts. A voice edit for a server with `resolvesVoices: false` takes effect on the reload alone.

---

## Two nodes, one model id

Within one registry, a repeated model id or voice id stops the registry loading. Across machines, a control plane and a shard that both declare the same model id or voice id don't stop anything loading, but Banter drops that id from both machines and reports the clash. A dropped voice is offered on no model; a dropped model is offered by no server.

This matters when you move a speech server onto a shard. The two example registries declare the same speech services, model ids and voice ids (`tts-kokoro` with `kokoro-82m`, `stt-faster-whisper` with `faster-whisper`, and the same 20 voices). If you keep both copies, every one of those ids clashes and disappears from both machines. Keep each service, its `roster.providers` entry, the models it serves and the voices only it speaks in the registry of the one machine that runs it, and remove them from the other.
