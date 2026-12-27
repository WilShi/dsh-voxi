# Changelog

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
