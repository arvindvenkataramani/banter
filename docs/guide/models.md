# Choosing speech models

This page compares speech-to-text (STT) and text-to-speech (TTS) models: what each is good at, what hardware it needs, and which server runs it.

- To pick a server for your machine and install it, start with [Set up speech](install.md#step-2-set-up-speech). Its table lists the options for each OS.
- For each server's install steps and registry snippet, see [stt.md](stt.md) and [tts.md](tts.md).
- To change a voice or add a model, see [voices-and-models.md](voices-and-models.md).

## Where each server runs

- **Linux and macOS:** this repo's [faster-whisper](../../services/stt/faster-whisper/README.md) (STT), [Kokoro](../../services/tts/kokoro/README.md) (TTS) and [NeuTTS Air](../../services/tts/neutts-air/README.md) (TTS) adapters. On a Mac, faster-whisper runs on the CPU only. faster-whisper also documents Windows; Banter itself is untested on Windows (see [Windows](install.md#windows)).
- **Apple Silicon only:** the [fluid servers](../../services/fluid/README.md) (`fluid-stt` and `fluid-tts`, macOS 15 or later), this repo's `stt/whisper` adapter, and anything built on MLX, Apple's machine-learning framework for its own chips, such as `mlx-audio`.

For more choices on Linux, see [Speech servers on Linux](speech-servers.md#linux).

## What any server needs

Banter doesn't care which model or framework a server uses. It can use any server that:

1. serves an API Banter has an adapter for and declares it in its registry entry: for STT, OpenAI's transcription API, or Deepgram's or OpenAI's live transcription API; for TTS, OpenAI's speech API ([speech-server-api.md](../reference/speech-server-api.md) lists them);
2. answers a health check once it's ready; and
3. allows Banter's address in its [CORS](speech-servers.md#cors) settings, because your browser calls it directly.

Banter sends no API key, so a hosted API that needs one can't be used yet. To register a server, see [Adding another server](speech-servers.md#adding-another-server).

## Models, runtimes and servers

Three different things:

- **Model:** the weights.
- **Runtime:** a library that loads a model and runs it. It has no HTTP interface.
- **Server:** the HTTP process Banter registers and calls.

A model may come with a runtime, a server, both, or neither. If there's a runtime but no server, something has to add an HTTP layer before Banter can use it.

The **Served via** columns below name what plays the server role for each model: this repo's own adapters (see [`services/README.md`](../../services/README.md)), a general-purpose runtime server, or a third-party package. Any of them can be swapped for another server that meets the requirements above.

General-purpose runtime servers worth knowing about:

| Runtime | Platform | Get it |
|---|---|---|
| mlx-audio | Apple Silicon (MLX) | [Blaizzy/mlx-audio](https://github.com/Blaizzy/mlx-audio) |
| oMLX | Apple Silicon (MLX) | [jundot/omlx](https://github.com/jundot/omlx) |
| vLLM-Omni | Linux/Windows (CUDA/ROCm/XPU) | [vllm-project/vllm-omni](https://github.com/vllm-project/vllm-omni) |
| LocalAI | Linux/Windows/macOS (CPU, CUDA, ROCm, Vulkan, and more) | [mudler/LocalAI](https://github.com/mudler/LocalAI) |

Where a server can run depends on what it's built on, not on the model it serves.

## Text-to-speech models

Each row links to the model's card or source. For quality and speed comparisons across TTS models, see [5uck1ess/tts-bench](https://github.com/5uck1ess/tts-bench), a third-party benchmark. To set one up, see [tts.md](tts.md).

These models are listed because they can be fast enough for a conversation. Some models sound better but are too slow to talk to.

| Model | Platform | Served via | Notes |
|---|---|---|---|
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) | `tts/kokoro`: Linux and macOS, CPU or GPU. `fluid-tts`: Apple Silicon | this repo's [`tts/kokoro`](../../services/tts/kokoro/README.md) adapter, or `fluid-tts` ([`services/fluid`](../../services/fluid/README.md)) | 82M parameters, small by current standards. Preset voices only, no cloning. |
| [NeuTTS Air](https://huggingface.co/neuphonic/neutts-air) | Linux and macOS. Runs on CPU; see the upstream project for GPU builds | this repo's [`tts/neutts-air`](../../services/tts/neutts-air/README.md) adapter | 0.7B parameters. Clones a voice from a few seconds of reference audio. Quality drops on long passages, so it suits short replies. |
| [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) | `fluid-tts` and `mlx-audio`: Apple Silicon. See the model's own docs for other runtimes | `fluid-tts` ([`services/fluid`](../../services/fluid/README.md)), `mlx-audio`, or a third-party OpenAI-compatible wrapper | 100M parameters. Clones a voice from a few seconds of reference audio, and has preset voices. `fluid-tts` streams it. |
| LuxTTS | Apple Silicon | `fluid-tts` ([`services/fluid`](../../services/fluid/README.md)) | Cloned voices only, from a recording of at most 5 seconds with a transcript. Ships with no voice. |
| [Voxtral](https://huggingface.co/mistralai/Voxtral-4B-TTS-2603) | Apple Silicon (MLX) | `mlx-audio` | 4B parameters. 20 preset voices across 9 languages. Ships in several quantizations, 4-bit through bf16. |
| [OmniVoice](https://huggingface.co/k2-fsa/OmniVoice) | PyTorch; an experimental MLX build exists | needs a server; none in this repo | Voice cloning, and voice design (describe a voice by gender, age, accent and so on), across 600+ languages. |
| Any other server | whatever the server runs on | any server | Any server that provides the OpenAI speech API and a health check, whatever model it runs. |

**Kokoro.** [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), built on StyleTTS 2. This repo's `tts/kokoro` adapter speaks American English only, so its voices are the `af_` and `am_` presets. `fluid-tts` runs Kokoro on the Apple Neural Engine and also has British English voices. Upstream's `kokoro` package documents a Windows install; Banter's adapter is untested there. Setup: [tts.md](tts.md#kokoro).

**NeuTTS Air.** [neuphonic/neutts](https://github.com/neuphonic/neutts) installs from a patched checkout, not from PyPI; the adapter's [README](../../services/tts/neutts-air/README.md) has the steps. You set up its voices from your own reference clips in the adapter's `voices.yaml`. The same text can come out at different lengths from one run to the next. Setup: [tts.md](tts.md#neutts-air).

**Pocket TTS.** From [kyutai-labs](https://github.com/kyutai-labs/pocket-tts). It runs on a CPU and doesn't need a GPU build of PyTorch. Its own `serve` command gives a web page, not an API Banter can call, so it needs a server in front: `fluid-tts`, `mlx-audio`, a third-party OpenAI-compatible wrapper mentioned in its README, or one you write. Its model card gives about 200 ms to the first audio. `fluid-tts` ships eight of its preset voices. Setup: [tts.md](tts.md#pocket-tts).

**LuxTTS.** Only `fluid-tts` serves it. Add a voice with a recording, as in [Voices from reference audio](../../services/fluid/README.md#voices-from-reference-audio).

**Voxtral.** Not set up in this repo. `mlx-audio` can serve its MLX builds (`mlx-community/Voxtral-4B-TTS-2603-mlx-6bit` and others) if you want to try it. The full bf16 build is too slow for conversation; the lower-bit builds are faster.

**OmniVoice.** From [k2-fsa](https://github.com/k2-fsa/OmniVoice), on PyTorch. It ships no server, and this repo has no adapter for it. An experimental MLX conversion and runtime exist ([mlx-community/OmniVoice](https://huggingface.co/mlx-community/OmniVoice), [ailuntx/OmniVoice-MLX](https://github.com/ailuntx/OmniVoice-MLX)), but that runtime has no HTTP server either. Either way, someone has to write a server before Banter can use it. Its reference usage returns the whole clip at once rather than streaming it.

**Any other server.** See [What any server needs](#what-any-server-needs) above, and [tts.md](tts.md#another-server) for a registry entry to copy.

---

## Speech-to-text models

Each model below has more than one server option. To set one up, see [stt.md](stt.md).

| Model | Platform | Served via | Notes |
|---|---|---|---|
| [Parakeet](https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3) | `fluid-stt`: Apple Silicon, macOS 15 or later. Other servers: see [Speech servers on Linux](speech-servers.md#linux) | this repo's `fluid-stt` ([`services/fluid`](../../services/fluid/README.md)), or a third-party MLX server ([Parakeet on MLX](stt.md#parakeet-on-mlx-third-party)) | 0.6B parameters. 25 European languages. |
| [Whisper](https://huggingface.co/openai/whisper-large-v3-turbo) | `stt/faster-whisper`: Linux, macOS (CPU only) and Windows, on CPU or an NVIDIA GPU. `stt/whisper`: Apple Silicon (MLX). whisper.cpp: Mac, Linux, Windows and more | this repo's [`stt/faster-whisper`](../../services/stt/faster-whisper/README.md) and [`stt/whisper`](../../services/stt/whisper) adapters, or a third-party server | 809M parameters (large-v3-turbo). 99 languages. A pruned large-v3 with fewer decoder layers: faster, slightly less accurate. |
| Any other server | whatever the server runs on | any server | Any server that provides the OpenAI transcription API, or Deepgram's or OpenAI's live transcription API, and a health check, whatever model it runs. |

**Parakeet.** `fluid-stt` runs [FluidInference's CoreML build](https://github.com/FluidInference/FluidAudio) on the Apple Neural Engine. With it you also get Parakeet Unified, which transcribes in one piece or streams, and Nemotron, which streams English. A streaming model shows your words as you speak. See [`services/fluid`](../../services/fluid/README.md#what-they-can-do). Two third-party servers run it through MLX instead; see [Parakeet on MLX](stt.md#parakeet-on-mlx-third-party). For Linux, see [Speech servers on Linux](speech-servers.md#linux).

**Whisper.** Both of this repo's adapters default to [whisper-large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo), each in its own build:

- **`stt/faster-whisper`** uses [faster-whisper](https://github.com/SYSTRAN/faster-whisper). It transcribes each utterance in one piece when you pause; it doesn't stream. Choose another model with `FASTER_WHISPER_MODEL`. Setup: [stt.md](stt.md#faster-whisper).
- **`stt/whisper`** uses `mlx-whisper`, on Apple Silicon only. Choose another model with `--model` to trade accuracy for speed and memory. Setup: [stt.md](stt.md#whisper-mlx).

Other servers for Whisper, none of them tested with Banter, are listed in [Other Whisper servers](stt.md#other-whisper-servers). Two to know about:

- [Speaches](https://github.com/speaches-ai/speaches) wraps faster-whisper in an OpenAI-compatible server.
- [whisper.cpp](https://github.com/ggml-org/whisper.cpp) is a C/C++ port that runs on Mac, Linux, Windows and more, with Metal, CUDA, ROCm or Vulkan acceleration depending on the platform. Its [`whisper-server`](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server) answers at `/inference` by default, not at the OpenAI path, and its docs mention no CORS setting.

**Any other server.** See [What any server needs](#what-any-server-needs) above, and [stt.md](stt.md#another-server) for a registry entry to copy, including live transcription over Deepgram's or OpenAI's streaming APIs.

---

## Getting the models

Most servers download their model the first time they load it, so the first start is slow and needs a network connection. Later starts are neither.

- This repo's Python adapters (`stt/faster-whisper`, `stt/whisper`, `tts/kokoro`, `tts/neutts-air`) and `mlx-audio` download from Hugging Face into `~/.cache/huggingface`. That cache is shared with everything else on the machine that uses Hugging Face, so a model may already be there.
- The fluid servers download each model on its first load, into `~/Library/Application Support/FluidAudio/Models/`.

When Banter starts a server on first use, a download of a gigabyte or more can take longer than Banter waits for the server, and the start fails. Download the model once by hand first:

- **faster-whisper:** run the command in [its README](../../services/stt/faster-whisper/README.md#install).
- **Other servers:** start the server once from a shell, in its working directory, with a port number in place of `{port}` in its registry's `runner.main`. Send it one request so it loads the model, and wait for the download to finish.
