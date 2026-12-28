# Changelog

## 0.2.0 — 2026-12-28

- Local models alongside cloud providers — **all downloads are optional and user-triggered**:
  - **Lightweight local STT**: Paraformer-zh-small int8 ONNX (~78 MB) via `sherpa-onnx-node`, Chinese-focused and quick to start; new `local-paraformer` protocol and preset.
  - **High-accuracy local STT (optional)**: SenseVoiceSmall int8 ONNX (~239 MB), Chinese/English/Japanese/Korean/Cantonese with punctuation; `local-sensevoice` protocol and preset.
  - **Lightweight local TTS**: MeloTTS `vits-melo-tts-zh_en` int8 (~61 MB, one female voice, Chinese + English, upstream MIT), `local-melo` protocol and preset.
  - **Multi-voice local TTS (optional)**: VITS `sherpa-onnx-vits-zh-ll` (~116 MB, 5 Chinese speakers), `local-vits` protocol and preset.
  - A lightweight local pair (Paraformer + MeloTTS) is ~139 MB. Nothing is downloaded until the user clicks **Download and prepare local model** (or calls `POST /cloud-voice/models/prepare`); models are SHA-256 verified and cached under `$DSH_HOME/cloud-voice/models/`.
  - **Bring your own models**: every built-in local provider accepts a `modelDir` / **Custom model directory**; files are used directly without any plugin download or hash check. Local OpenAI-compatible Whisper (whisper.cpp / faster-whisper / LocalAI) and Kokoro (Kokoro-FastAPI / LocalAI) server presets are also included.
  - Local inference runs in a forked worker so the DSH host stays responsive; workers are killed/respawned after crashes, timeouts or aborts.
  - New Host routes `GET /cloud-voice/models` and `POST /cloud-voice/models/prepare`; settings page shows optional download/verify buttons, live progress, voice/speed selection and a custom model directory field.
- All 8 cloud presets and 4 protocols from 0.1.0 remain unchanged.
- Tests: 39 Node tests; real local round-trips verified separately via `npm run test:local` (MeloTTS/VITS synthesis → Paraformer/SenseVoice transcription; custom model directory included).

## 0.1.0 — 2026-12-27

- Initial release of `dsh-cloud-voice`.
- Configurable cloud STT/TTS providers: 4 wire protocols (`openai`, `xiaomi-chat-audio`, `elevenlabs`, `minimax`) and 8 presets (OpenAI, SiliconFlow, Groq, OpenRouter, Fish Audio, Xiaomi MiMo, MiniMax, ElevenLabs), plus custom OpenAI-compatible endpoints.
- Host-side API key storage (`$DSH_HOME/cloud-voice/settings.json`, 0600); keys are never returned to the browser.
- Hands-free voice mode: click-to-talk continuous listening with energy VAD, pre-roll, auto-send after silence, optional wake word and live captions.
- Spoken replies: lossless `llm/stream` tap for the active voice session only, sentence segmentation with markdown/code-block filtering, per-sentence TTS over SSE and queued Web Audio playback.
- Voice barge-in while reading (auto with echo cancellation, manual, or off); busy-turn interrupt modes `steer` / `cancel` / `queue`; spoken stop commands; Stop speaking / Stop task / End voice buttons.
- Authenticated `/cloud-voice/*` host routes, same-origin checks for writes, queue abort on cancel, orphan voice sessions released after the last SSE tab disconnects.
- Settings page under Settings → Cloud voice with provider presets, custom providers, write-only API keys, TTS preview and bilingual (English/Chinese) UI.
- Test suite: 34 Node tests covering VAD/WAV helpers, TTS queue gating, sentence segmentation, settings validation/persistence, provider protocol adapters (mock HTTP servers) and host routes/SSE/barge-in integration.
