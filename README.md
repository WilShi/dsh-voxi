# dsh-voxi

**Voxi** lets you bring your own cloud speech providers **or run local models** with DeepSeek Harness (DSH) and talk to your agent hands-free: click the microphone once, speak naturally, let your words send automatically, hear replies sentence by sentence, and interrupt by speaking while the assistant is thinking, working or reading.

[中文](README.zh.md) · [Changelog](CHANGELOG.md) · [MIT License](LICENSE)

> **Renamed from `dsh-cloud-voice` in v0.3.0.** The npm package is now `dsh-voxi` and the repository is `WilShi/dsh-voxi`; existing features are unchanged. To upgrade, remove the old bundle and install `dsh-voxi`. Settings and models in `$DSH_HOME/cloud-voice/` are picked up automatically while `$DSH_HOME/voxi/` does not exist, and `/cloud-voice/*` routes plus `DSH_CLOUD_VOICE_*` variables remain accepted as legacy aliases. The old npm package is deprecated.
>
> Original standalone community plugin: independent codebase, not a fork of any existing voice plugin, and not affiliated with or endorsed by DeepSeek. Built for DSH `0.4.0-rc.1`; installed and loaded on macOS (Apple Silicon) with DSH 0.4.0-rc.1 (host routes, API-level tests and a real local VITS → SenseVoice round trip verified on macOS arm64; live UI rendering was not screenshot-verified in the build environment).

## Why this plugin

- **Cloud or local, both sides are yours.** Speech recognition (STT) and speech synthesis (TTS) can call the cloud providers you configure (OpenAI-compatible plus dedicated MiMo / MiniMax / ElevenLabs adapters), or run **built-in offline models** — lightweight Paraformer-small or high-accuracy SenseVoice for recognition, and lightweight MeloTTS (Chinese + English) or multi-voice VITS Chinese for speech — with no Python and no server to manage. **Local downloads are always optional**: you can also point the plugin at your own model directory or a self-hosted server.
- **Hands-free turn taking.** Continuous listening with energy VAD, automatic send after a pause, and optional wake-word prefix.
- **Noise-resistant listening.** Echo cancellation and noise suppression from the browser, a ~100 Hz rumble filter, ~0.5 s room-noise calibration, adaptive noise-floor thresholds with hysteresis, and a sustained-speech requirement keep clicks, fans, and short background sounds out of STT. **Input sensitivity** can be set to Low, Standard, or High.
- **Spoken replies that can be interrupted.** The host taps only the active voice session's final-answer text stream, splits it into sentences, synthesizes each sentence with your TTS provider, and streams audio to the browser. Speaking while it plays stops playback immediately; once transcribed, the instruction is delivered according to your interrupt mode (`cancel` cancels the running task, `steer` injects into it, `queue` waits).
- **Interrupt while the agent is busy.** With a running turn, a new spoken instruction can be delivered as `steer` (inject into the running turn), `cancel` (cancel the task, then send), or `queue` (wait for the turn to finish).
- **Keys stay on the host.** API keys are stored only in `~/.dsh/voxi/settings.json` (owner-only permissions), never returned to the browser. All HTTP/SSE routes use DSH's authenticated WebServer routes (default `required` policy).

## Requirements

- DeepSeek Harness `0.4.0-rc.1` or later in the `0.4.x` line (Web UI or Desktop on macOS; other platforms not yet verified).
- Node.js 22+ on the DSH host. For built-in local **TTS** in DSH Desktop (Electron), the worker must run on a plain system Node.js 22+ executable (`node` on PATH, or set `DSH_VOXI_NODE` to its absolute path); the Electron runtime bundled with DSH Desktop 0.4.0-rc.1 currently rejects the native sherpa-onnx TTS output (`External buffers are not allowed`). Local STT does not need this.
- A microphone and a Chromium-based browser context with Web Audio / `getUserMedia` / `EventSource` (the shipped DSH Desktop and Web UI qualify).
- For cloud speech: at least one **OpenAI-compatible** (or built-in MiMo / MiniMax / ElevenLabs) provider for STT and/or TTS.
- For built-in local speech: **nothing is downloaded automatically**. Optional downloads are Paraformer-small ~78 MB (lightweight STT), SenseVoiceSmall ~239 MB (high-accuracy STT), MeloTTS ~61 MB (lightweight Chinese + English TTS) and VITS ~116 MB (multi-voice Chinese TTS); the lightweight STT+TTS pair (Paraformer + MeloTTS) is ~139 MB. You also need a few free CPU cores and the platform binary that `sherpa-onnx-node` installs automatically (macOS arm64/x64, Linux x64/arm64, Windows x64/arm64). No Python or compiler is required. You can skip all downloads and use cloud providers, your own model directory, or a self-hosted server instead. Only macOS arm64 has been tested end to end.

## Install

### From npm (recommended)

In DSH open **Plugins → Add plugin**, enter `dsh-voxi`, install and enable it. Or use the CLI:

```sh
dsh plugin --profile desktop add dsh-voxi@latest
```

Replace `desktop` with your profile name (`web` for `dsh web`), then restart DSH.

### From GitHub

Add the repository in **Plugins → Add plugin**:

```text
https://github.com/WilShi/dsh-voxi
```

### From a local checkout

```sh
git clone https://github.com/WilShi/dsh-voxi.git
cd dsh-voxi && npm install && npm run build
dsh plugin --profile desktop add "$(pwd)"
```

## Setup

1. Open **Settings → Voxi 语音 (Voxi)**. Presets are grouped into **Local models** and **Cloud providers**.
2. Add a preset. For built-in local speech choose **本地 Paraformer 轻量识别** (lightweight, ~78 MB) or **本地 SenseVoice 高精度识别** (~239 MB) and/or **本地 MeloTTS 中英朗读（轻量）** (~61 MB) or **本地 VITS 中文朗读（多音色）** (~116 MB); for cloud choose OpenAI / SiliconFlow / Groq / etc., or **Custom provider**. For local Whisper/Kokoro servers choose the matching local-server preset.
3. For cloud providers fill in the endpoint, model, voice and API key. Leave the key blank when saving again to keep the stored key; tick **Clear saved API key** to remove it. For built-in local models you have two choices: (a) fill **Custom model directory** with your own sherpa-onnx model files and skip downloading entirely, or (b) leave it blank, click **Download and prepare local model (optional)** and wait for the progress bar (files are SHA-256 verified). Nothing is downloaded unless you click.
4. Pick the default **STT** and **TTS** providers and click **Save settings**. Use **Preview saved TTS** to check the saved TTS configuration.
5. Open any conversation. A microphone button appears to the right of the composer. Click it, allow microphone access, and talk. Click it again (or press `Esc`) to leave voice mode.

Provider changes apply to the next request. Conversation-behavior changes (VAD timings, interrupt mode, barge-in mode, wake word) are read when you enter voice mode, so re-enter voice mode after changing them.

## Providers

### Local models

Four models are built in and managed by the plugin (no Python, no external server). **All downloads are opt-in** and happen only when you click the download button:

| Preset | Protocol | Engine | Download | Notes |
|---|---|---|---|---|
| 本地 Paraformer 轻量识别（内置） | `local-paraformer` | Paraformer-zh-small int8 ONNX via `sherpa-onnx-node` | ~78 MB, 2 files | **Lightweight default for Chinese** offline STT; small download and quick startup; returns text without punctuation |
| 本地 SenseVoice 高精度识别（内置） | `local-sensevoice` | SenseVoiceSmall int8 ONNX via `sherpa-onnx-node` | ~239 MB, 2 files | Higher-accuracy offline STT for Chinese / English / Japanese / Korean / Cantonese with punctuation; auto language detection |
| 本地 MeloTTS 中英朗读（轻量） | `local-melo` | MeloTTS `vits-melo-tts-zh_en` int8 ONNX | ~61 MB, 6 files | **Lightweight default TTS**; offline Chinese + English with one female voice (44.1 kHz); upstream MIT licence |
| 本地 VITS 中文朗读（多音色） | `local-vits` | VITS `sherpa-onnx-vits-zh-ll` | ~116 MB, 7 files | Multi-voice offline Chinese TTS; speakers `suyingxue` (素映雪), `gunian` (顾念), `fushiyu` (傅斯遇), `bingjiao` (冰娇), `bazong` (霸总); speed 0.5–2.0 |

A lightweight local pair (**Paraformer + MeloTTS**) is about **139 MB**; Paraformer was chosen over SenseVoice as the light STT option because it is roughly one third of the size while keeping good Chinese accuracy for everyday commands, and MeloTTS int8 is roughly half the size of VITS with Chinese + English support under an MIT licence. Pick SenseVoice for punctuation and multilingual STT, and VITS zh-ll when you want multiple Chinese voices. None of them is downloaded unless you ask.

Models are downloaded on demand from pinned Hugging Face revisions (with `hf-mirror.com` as fallback), SHA-256 verified, and cached under `$DSH_HOME/voxi/models/` (`$DSH_VOXI_MODELS` overrides the root; `$DSH_VOXI_MODEL_MIRROR` overrides the download origin; the legacy `DSH_CLOUD_VOICE_MODELS` and `DSH_CLOUD_VOICE_MODEL_MIRROR` names are still honored when the new ones are unset). Inference runs in a forked worker process so the DSH host stays responsive, and local audio/text never leaves the machine. Re-enter voice mode after preparing a model so the next request picks it up.

**Bring your own local model files:** each built-in local provider has a **Custom model directory** field (`modelDir`). When set, the plugin uses those files directly and does not download or hash-check its own copy. For STT the directory must contain `model.int8.onnx` (or `model.onnx`) and `tokens.txt` for SenseVoice or Paraformer; for MeloTTS / VITS it must contain `model.onnx` (or `model.int8.onnx`), `lexicon.txt`, `tokens.txt` and optionally `date.fst`, `phone.fst`, `number.fst`. Model weights are published by their upstream projects; check their licences before redistribution or commercial use.

Local **servers** are supported too via the OpenAI-compatible adapter: **本地 Whisper 服务** (e.g. whisper.cpp / faster-whisper / LocalAI at `http://127.0.0.1:8000/v1`) and **本地 Kokoro 服务** (Kokoro-FastAPI / LocalAI at `http://127.0.0.1:8880/v1`). The plugin does not manage those servers; edit Base URL, model and voice to match yours.

### Cloud presets

The built-in cloud adapter speaks the OpenAI Audio API contract (with dedicated adapters for MiMo, MiniMax and ElevenLabs). Every provider is configured with a Base URL, optional path, model, optional voice, optional API key header/prefix, and an optional TTS response format (`mp3`, `wav`, `opus`, `aac`, `flac`). Built-in presets fill in the non-secret fields for you:

| Preset | Protocol | STT | TTS |
|---|---|---|---|
| OpenAI | `openai` | `gpt-4o-mini-transcribe` | `gpt-4o-mini-tts` (retires 2027-01-06 per OpenAI's announcement) |
| SiliconFlow 硅基流动 | `openai` | `FunAudioLLM/SenseVoiceSmall` | `FunAudioLLM/CosyVoice2-0.5B` |
| Groq | `openai` | `whisper-large-v3-turbo` | `canopylabs/orpheus-v1-english` (English/Arabic, WAV, ≤200 chars) |
| OpenRouter | `openai` | `elevenlabs/scribe-v3` | `elevenlabs/eleven-v4` |
| Fish Audio | `openai` (compat layer) | `fish-audio/transcribe-2-pro` | `fish-audio/s3-pro` |
| Xiaomi MiMo 小米 MiMo | `xiaomi-chat-audio` | `mimo-v2.5-asr` | `mimo-v2.5-tts` |
| MiniMax | `minimax` | `asr-1.0` | `speech-2.8-hd` |
| ElevenLabs | `elevenlabs` | `scribe_v3` | `eleven_v4` |

See [provider notes](docs/PROVIDERS.md) for exact request/response shapes and how to use other cloud vendors.

### OpenAI-compatible contract

**STT** — `POST {baseUrl}{path}` (default path `/audio/transcriptions`), `multipart/form-data` with:

- `file` (16 kHz mono 16-bit WAV recording), `model`, optional `language`, optional `prompt`;
- header `Authorization: Bearer <apiKey>` by default (configurable via **Advanced**).
- Response: JSON with `text` (a plain-text body is also accepted).

**TTS** — `POST {baseUrl}{path}` (default path `/audio/speech`), JSON with `model`, `input`, optional `voice`, `response_format`, `speed`, `instructions`; optional extra JSON fields can be added via the settings file (`extraBody`). Response: audio bytes with an `audio/*` content type.

## Conversation behavior

| Setting | Default | Meaning |
|---|---|---|
| Auto-send after speech | on | Send the finalized transcript automatically. When off, the transcript is inserted into the composer for editing. |
| Read replies aloud | on | Read the active voice session's reply with TTS. When off, voice mode is dictation only. |
| Silence cutoff | 1000 ms | Trailing silence that ends an utterance. |
| Min speech / Max utterance | 450 ms / 30000 ms | Short noise is dropped; a very long utterance is cut at the limit. |
| Interrupt mode while busy | `steer` | `steer`: inject into the running turn; `cancel`: cancel the turn then send; `queue`: wait for the turn to end. |
| Barge-in mode | `auto` | `auto`: speaking during playback interrupts (uses browser echo cancellation; headphones recommended); `manual`: use the **Stop speaking** button or `Esc`; `off`: ignore the microphone during playback. |
| Spoken stop commands | on | Saying `停止朗读` / `stop reading` stops playback; `停止任务` / `停止` / `stop` / `cancel` cancels the running turn. |
| Live captions | off | While you speak, periodically send the growing recording to STT to show partial text in the voice status bar. Each partial is an extra STT request (billed on cloud providers; extra CPU work with local models). |
| Input sensitivity | standard | Voice-activity profile: **Low** (noise-resistant), **Standard**, or **High** (quiet rooms; soft speech triggers more easily). The recorder measures the room for ~0.5 s when voice mode starts. |
| Wake word | empty | If set, only transcripts starting with the wake phrase are processed. This is text-prefix matching after cloud transcription, not a local wake-word engine; idle audio is still sent to your STT provider. |
| Recognition language | `zh` | Sent as the STT `language` field when not `auto`. A provider's own language field overrides this default; providers that do not accept a language field (e.g. SiliconFlow) omit it entirely. |

## Using voice mode

- **Talk:** click the microphone button to the right of the composer. The status bar shows *Listening… / Hearing you… / Transcribing… / Thinking… / Speaking…*. Speak; a pause ends the utterance; the transcript is sent automatically.
- **Interrupt by voice:** while the assistant is reading, start speaking (`auto` barge-in) to stop playback immediately. The sentence you spoke is then transcribed and delivered using **Interrupt mode while busy** (`cancel` cancels the running turn before sending, `steer` injects into the running turn, `queue` waits). Say `停止朗读` / `stop reading` to stop audio without cancelling the task. With speakers, use `manual` mode and the **Stop speaking** button or `Esc`.
- **Interrupt while working:** while the assistant is thinking or running tools, speak a new instruction. It is handled according to **Interrupt mode while busy**; `steer` is injected at the next step and does not abort an in-flight tool call. Note that auto barge-in follows the same mode: choosing `steer`/`queue` does not cancel a running task just because playback is interrupted.
- **Stop:** click the microphone again, click **End voice**, or press `Esc` when not speaking. **Stop task** cancels the active turn; **Stop speaking** only stops audio.
- **Wake word:** with a wake word configured, say it together with your command (e.g. “小沃，打开计算器”). The prefix is stripped before sending.

## Privacy and security

- Microphone audio is captured in the browser and sent to the DSH host, which forwards it only to the configured STT provider. Reply text of the active voice session is sent only to the configured TTS provider. When you choose the built-in local models, audio and text are processed on the host and are never sent to a cloud speech provider.
- Local model files live under `$DSH_HOME/voxi/models/`; model downloads happen only when you click **Download and prepare local model** (or call `POST /voxi/models/prepare`). If you set a custom model directory, no download is performed at all.
- API keys are stored in `$DSH_HOME/voxi/settings.json` with `0600` permissions on the host. `GET /voxi/config` and `/settings` return only `hasKey` flags, never keys.
- Routes registered under `/voxi` (the legacy `/cloud-voice` prefix also stays available as an alias) use the DSH WebServer's default authenticated route policy; POST routes also reject cross-origin `Origin` headers. The plugin adds no telemetry.
- Audio is held in memory; the plugin does not write recordings or transcripts to disk. Live captions are optional and off by default.

## Known limitations

- Cloud STT is endpoint-based (one request per utterance); only the optional live-caption mode issues repeated partial requests. First-audio latency depends on your provider.
- Built-in local models run on CPU in a worker process: the first request loads the model (a few seconds), and generation speed depends on your machine. MeloTTS reads Chinese + English with one female voice; VITS zh-ll offers five Chinese voices; SenseVoice auto-detects its supported languages while Paraformer is Chinese-focused and does not add punctuation. For lower latency or other languages use a cloud provider or a local OpenAI-compatible server.
- Local model downloads happen only when you request them (Paraformer ~78 MB, SenseVoice ~239 MB, MeloTTS ~61 MB, VITS ~116 MB) and require network access to Hugging Face or hf-mirror.com. Offline installs can pre-populate `$DSH_HOME/voxi/models/` or use custom model directories.
- Auto barge-in relies on the browser's echo cancellation and an energy threshold. External speakers can self-trigger or fail to interrupt; use headphones or manual mode for reliable behavior.
- `cancel` sends a cancel request and then a new queued prompt; timing depends on how fast the host settles the cancelled turn. `steer` never forcibly stops an in-flight tool call.
- Wake-word matching happens after cloud transcription, so idle audio is uploaded to STT (and billed) while voice mode is active.
- The built-in VAD is a calibrated energy detector. Very loud or nearby conversations can still trigger it; choose **Low** input sensitivity, use a headset, or switch barge-in to Manual in noisy environments.
- Alibaba Cloud Model Studio (DashScope Qwen-Audio) and Volcengine Speech use their own native audio protocols; dedicated adapters for them are not included yet. Use an OpenAI-compatible gateway or another preset for now (see [provider notes](docs/PROVIDERS.md)).
- Only the active voice session is read aloud. Other sessions, subagents and internal title/compaction streams are untouched.
- Visual rendering in the live DSH UI was checked against the 0.4 API sources but not with an interactive browser session in this environment; see the verification notes in the repository history. Other platforms (Windows/Linux) and older DSH versions are untested.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build
npm run test:local   # real local-model round trip; requires prepared models
```

`lib/index.js` (host), `lib/client.js` (browser module) and `lib/local-worker.cjs` (sherpa-onnx worker) are committed build artifacts and are what npm packages. Do not edit them by hand.

## License

MIT © 2026 WilShi
