# Provider notes

`dsh-cloud-voice` talks to speech providers only from the DSH host process; the browser never receives API keys. This file lists the built-in presets and the wire contracts each adapter implements.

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

All presets are templates: every Base URL, path, model, voice, format, key header and key prefix can be edited in the settings UI (or in `~/.dsh/cloud-voice/settings.json`).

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
