# Provider notes

`dsh-voxi` talks to speech providers only from the DSH host process; the browser never receives API keys. This file lists the built-in presets and the wire contracts each adapter implements. Routes use the `/voxi` prefix; `/cloud-voice` remains available as a legacy alias.

## Built-in presets

| Preset | Protocol | STT model | TTS model | Notes |
|---|---|---|---|---|
| OpenAI | `openai` | `gpt-4o-mini-transcribe` | `gpt-4o-mini-tts` (voice `alloy`) | OpenAI has announced that `gpt-4o-mini-tts` and other Speech API models retire on 2027-01-06 and recommends the Realtime API for new integrations; edit the model or switch providers when that happens. |
| SiliconFlow 硅基流动 | `openai` | `FunAudioLLM/SenseVoiceSmall` | `FunAudioLLM/CosyVoice2-0.5B` (voice `FunAudioLLM/CosyVoice2-0.5B:alex`) | SiliconFlow's STT does not accept a `language` field; the preset sets `languageField` to empty so the plugin omits it. |
| Groq | `openai` | `whisper-large-v3-turbo` | `canopylabs/orpheus-v1-english` (voice `autumn`) | Groq TTS currently documents English/Arabic voices only, WAV only, and a 200-character input limit. |
| OpenRouter | `openai` | `elevenlabs/scribe-v3` | `elevenlabs/eleven-v4` (voice `george`) | One key, many routed models; model catalog: `GET /api/v1/audio/speech/models` and `/audio/transcriptions/models`. |
| Fish Audio | `openai` | `fish-audio/transcribe-2-pro` | `fish-audio/s3-pro` (model default voice) | Uses the OpenAI **compatibility layer** at `https://api.fish.audio/compat/v1`. The preset sends an empty `voice` so Fish uses the model default and explicitly requests mp3. |
| Xiaomi MiMo 小米 MiMo | `xiaomi-chat-audio` | `mimo-v2.5-asr` | `mimo-v2.5-tts` (voice `Chloe`) | Audio is carried through `/chat/completions` (`input_audio` for ASR, `audio` output for TTS), not `/audio/*`. Auth uses the `api-key` header. |
| MiniMax | `minimax` | `asr-1.0` | `speech-2.8-hd` (voice `Chinese (Mandarin)_Lyrical_Voice`) | `/v1/speech_to_text` (language is an HTTP header) + `/v1/t2a_v2` (hex-encoded audio). The preset uses the international host `api.minimax.io`; for the China site change Base URL to `https://api.minimax.cn`. |
| ElevenLabs | `elevenlabs` | `scribe_v3` | `eleven_v4` (voice ID `JBFqnCBsd6RMkjVDRZzb`) | Auth uses `xi-api-key`. For TTS, the **voice** field is a Voice ID and is substituted into `/v1/text-to-speech/{voice_id}/stream`. |

All presets are templates: every Base URL, path, model, voice, format, key header and key prefix can be edited in the settings UI (or in `~/.dsh/voxi/settings.json`).

## Protocols

### `openai` — OpenAI Audio API compatible

**STT** `POST {baseUrl}{path}` (`path` default `/audio/transcriptions`), `multipart/form-data`:

| Field | Source |
|---|---|
| `file` | 16 kHz mono 16-bit WAV of the utterance, filename `speech.wav` |
| `model` | STT model |
| `language` (or custom `languageField`) | behavior language unless `auto`; omitted when `languageField` is empty |
| `prompt` | optional prompt |
| anything in STT `extraBody` | appended as form fields (objects become JSON strings) |

Response: JSON with `text` (also accepts `data.text`, `result.text`, or a plain-text body).

**TTS** `POST {baseUrl}{path}` (`path` default `/audio/speech`), JSON body:

```json
{
  "model": "...",
  "input": "sentence text",
  "voice": "optional",
  "response_format": "mp3 | wav | opus | aac | flac",
  "speed": 1.0,
  "instructions": "optional"
}
```

`extraBody` is merged first, so it can carry provider-specific flags (e.g. `stream`). Response: audio bytes (`audio/*`).

### `xiaomi-chat-audio` — Xiaomi MiMo audio chat extension

**STT** `POST {baseUrl}{path}` (`/chat/completions`), JSON:

```json
{
  "model": "mimo-v2.5-asr",
  "messages": [{ "role": "user", "content": [{ "type": "input_audio", "input_audio": { "data": "data:audio/wav;base64,..." } }] }],
  "asr_options": { "language": "zh" },
  "stream": false
}
```

Text is read from `choices[0].message.content`. **TTS** uses `/chat/completions` with `messages` (`assistant` = text, optional `user` = style instructions from the **instructions** field) and `audio: { format, voice }`; audio is read from `choices[0].message.audio.data` (base64).

### `elevenlabs` — ElevenLabs

**STT** `POST {baseUrl}/v1/speech-to-text`, multipart with `file`, `model_id`, and `language_code` (configurable via `languageField`). Auth: `xi-api-key`. Response JSON contains `text`.

**TTS** `POST {baseUrl}/v1/text-to-speech/{voice_id}/stream?output_format=mp3_44100_128`, JSON with `text` and `model_id` (plus optional `voice_settings.speed`). The `voice` field must be an ElevenLabs Voice ID. Set `extraBody.output_format` to override the output format (`mp3_44100_128`, `wav_44100`, `opus_44100`, …).

### `minimax` — MiniMax

**STT** `POST {baseUrl}/v1/speech_to_text`, multipart with `file`, `model`, `response_format=json`; the language goes in the `language` HTTP header (the preset sets `languageField: "language"`). Response JSON contains `text`.

**TTS** `POST {baseUrl}/v1/t2a_v2`, JSON with `model`, `text`, `stream: false`, `output_format: "hex"`, `voice_setting` (voice id, speed) and `audio_setting` (format). The adapter decodes `data.audio` from hex into bytes. Use `extraBody` for `language_boost` or other MiniMax options.

## Not built in yet (native protocols)
## Local protocols

### `local-paraformer` — built-in lightweight offline STT

Runs Paraformer-zh-small int8 ONNX in the same kind of forked worker. This is the **lightweight STT option**: `model.int8.onnx` (81,828,675 bytes) plus `tokens.txt` (75,352 bytes), about **78 MB total**, pinned to `csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09` and cached under `$DSH_HOME/voxi/models/paraformer/`. It is Chinese-focused and returns text without added punctuation; preparation uses `POST /voxi/models/prepare` with `{ "engine": "paraformer" }`. Downloads happen only when requested — nothing is fetched automatically.

### `local-sensevoice` — built-in offline STT

Runs SenseVoiceSmall int8 ONNX in a forked worker through `sherpa-onnx-node` (CPU, no Python). The host downloads and SHA-256 verifies the pinned model files (`model.int8.onnx`, `tokens.txt`) from `csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17` into `$DSH_HOME/voxi/models/sensevoice/`. Supported languages are auto-detected (Chinese, English, Japanese, Korean, Cantonese); the per-provider `language` field is not sent to the model. `POST /voxi/stt` passes the recorded 16 kHz mono WAV to the worker and receives `{ text }`. Model preparations are triggered by `POST /voxi/models/prepare` with `{ "engine": "sensevoice" }`; progress is published on the SSE `model` event and readable via `GET /voxi/models`.

### `local-vits` — built-in offline Chinese TTS

### `local-melo` — built-in lightweight Chinese + English TTS

Runs MeloTTS `vits-melo-tts-zh_en` int8 ONNX (single female voice, 44.1 kHz) in the same VITS worker. Pinned files: `model.int8.onnx` (53,517,430 bytes), `lexicon.txt`, `tokens.txt`, `date.fst`, `phone.fst`, `number.fst` — about **61 MB total**, from `csukuangfj/vits-melo-tts-zh_en`. Upstream MeloTTS is MIT licensed (Copyright © 2024 MyShell.ai); check the converted model card before redistribution. Preparation: `POST /voxi/models/prepare` with `{ "engine": "melo" }`. Speed is clamped to 0.5–2.0.

### `local-vits` — built-in offline Chinese TTS (multi-voice)

Runs VITS `sherpa-onnx-vits-zh-ll` in the same kind of forked worker. Files (`model.onnx`, `lexicon.txt`, `tokens.txt`, `G_multisperaker_latest.json`, `date.fst`, `phone.fst`, `number.fst`) are pinned to `csukuangfj/sherpa-onnx-vits-zh-ll`, SHA-256 verified, and cached under `$DSH_HOME/voxi/models/vits/`. The TTS `voice` field accepts a speaker id (`0`–`4`), a name (`suyingxue`, `gunian`, `fushiyu`, `bingjiao`, `bazong`) or the Chinese label (`素映雪`, `顾念`, `傅斯遇`, `冰娇`, `霸总`); `speed` is clamped to 0.5–2.0. Synthesis returns a 24 kHz 16-bit mono WAV that is streamed to the browser like any other TTS audio. Preparation: `POST /voxi/models/prepare` with `{ "engine": "vits" }`.

Environment overrides: `DSH_VOXI_MODELS` changes the model root; `DSH_VOXI_MODEL_MIRROR` sets a comma-separated list of download origins (default probes `huggingface.co` then `hf-mirror.com`). The legacy `DSH_CLOUD_VOICE_MODELS` / `DSH_CLOUD_VOICE_MODEL_MIRROR` names are still accepted when the new variables are unset. `DSH_VOXI_NODE` points local workers at a plain Node.js 22+ executable when DSH Desktop's bundled Electron runtime cannot run local TTS (the plugin auto-detects a system `node` first). If a worker crashes or a request times out/is cancelled, the worker is killed and respawned on the next request.

**Custom model files (`modelDir`).** Local STT providers and both local TTS providers (`local-vits`, `local-melo`) accept an optional `modelDir` (also editable as **Custom model directory** in the settings card). When set, that directory is used directly and the plugin never downloads or hash-checks its own copy. STT directories need `model.int8.onnx` (or `model.onnx`) and `tokens.txt` for the matching SenseVoice / Paraformer format; MeloTTS / VITS directories need `model.onnx` (or `model.int8.onnx`), `lexicon.txt`, `tokens.txt` and optionally `date.fst`, `phone.fst`, `number.fst`. A missing required file produces `invalid_model_dir` before any worker starts.

### OpenAI-compatible local servers

The `openai` protocol works against loopback servers too. The presets `local-whisper-server` (`http://127.0.0.1:8000/v1`, model `whisper-1`) and `local-kokoro-server` (`http://127.0.0.1:8880/v1`, model `kokoro`, voice `zf_xiaobei`) are starting points for whisper.cpp / faster-whisper / LocalAI and Kokoro-FastAPI / LocalAI. The plugin does not start or manage these servers, and an API key can be left empty.

## Not built in yet (native protocols)

These vendors do not expose OpenAI `/audio/transcriptions` and `/audio/speech` endpoints. The plugin does not currently implement their native audio protocols:

- **Alibaba Cloud Model Studio / DashScope (Qwen-Audio-ASR / Qwen-TTS)** — native `multimodal-generation` / `SpeechSynthesizer` services. A dedicated `dashscope` adapter is planned; until then use an OpenAI-compatible gateway in front of DashScope or another preset.
- **Volcengine / Doubao Speech** — realtime WebSocket ASR (`openspeech.bytedance.com`) and chunked-http TTS (`/api/v3/tts/unidirectional` or TTS 3.0). A dedicated `doubao` adapter is planned.

Other OpenAI-compatible cloud gateways work with the **Custom provider** option: set Base URL, path, model, voice and key header/prefix as needed. If a provider follows a different JSON shape, adding an adapter only requires a new `protocol` branch in `src/providers.ts` plus a preset in `src/presets.ts`.

## References

- OpenAI: <https://platform.openai.com/docs/guides/speech-to-text> · <https://platform.openai.com/docs/guides/text-to-speech>
- SiliconFlow: <https://docs.siliconflow.cn/>
- Groq: <https://console.groq.com/docs/speech-to-text> · <https://console.groq.com/docs/text-to-speech>
- OpenRouter: <https://openrouter.ai/docs/guides/overview/multimodal/tts>
- Fish Audio compatibility: <https://docs.fish.audio/developer-guide/compat/migrate-from-openai>
- Xiaomi MiMo: <https://mimo.mi.com/docs/en-US/api/audio/tts-post.md> · <https://mimo.mi.com/docs/en-US/api/audio/Speech-Recognition-post.md>
- MiniMax: <https://platform.minimax.io/docs/api-reference/speech-to-text> · <https://platform.minimax.io/docs/api-reference/speech-t2a-http>
- ElevenLabs: <https://elevenlabs.io/docs/api-reference/text-to-speech/convert> · <https://elevenlabs.io/docs/api-reference/speech-to-text/convert>

- sherpa-onnx runtime: <https://github.com/k2-fsa/sherpa-onnx>
- Paraformer-zh-small model: <https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09>
- SenseVoiceSmall model: <https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17>
- MeloTTS zh_en model: <https://huggingface.co/csukuangfj/vits-melo-tts-zh_en>
- VITS zh-ll model: <https://huggingface.co/csukuangfj/sherpa-onnx-vits-zh-ll>
