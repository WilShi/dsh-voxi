# Changelog

## 0.3.1 — 2026-12-29

- **Settings page redesign** — clearer hierarchy and copy: add-provider chips grouped into built-in local models / local servers / cloud providers, reorganized provider cards, a separate defaults & TTS preview card with play/stop, conversation behavior grouped into switches, barge-in, recognition & wake word, and collapsible timing details. A sticky save bar now shows unsaved/saved/error state and disables Save when nothing changed; Undo replaces Reload. English preset names and descriptions are now localized. Added label associations, progress semantics, focus-visible styles, reduced-motion support, and narrow-layout tuning.
- **Noise-resistant voice input** — voice mode now spends ~0.5 s calibrating the room noise floor after the microphone starts, high-pass filters rumble (~100 Hz), adapts its noise threshold with hysteresis, and requires sustained speech before capturing (short clicks/bursts are dropped). Barge-in requires louder, longer speech. `minSpeechMs` default raised from 260 ms to 450 ms. New **Input sensitivity** setting: Low (noise-resistant) / Standard / High (quiet-room soft speech). When Live captions is enabled, partial text now appears in the voice status bar without showing the previous utterance.
- **Local TTS fixed on DSH Desktop** — the native sherpa-onnx TTS generator failed inside DSH Desktop's Electron/Node runtime with `External buffers are not allowed`, so replies were never spoken. Local workers now automatically run on a plain system Node.js 22+ executable when the host is Electron (override with `DSH_VOXI_NODE`), use JSON/base64 IPC so mixed Node versions interoperate, and are disposed when the plugin unloads. If no usable system Node is available, synthesis returns an actionable error instead of the raw native message. Local STT already worked and is unchanged in behavior.
- **Docs** — documented the system Node.js requirement for local TTS, `DSH_VOXI_NODE`, input sensitivity, noise handling, and the 450 ms default; removed third-party voice-assistant comparisons from the READMEs.
- **Tests** — 44 Node tests (added VAD profile/high-pass filter coverage and sensitivity validation). Verified local TTS+STT through the Electron parent/runtime path and with real local models; settings interaction checks run in an isolated headless-Chrome harness.
## 0.3.0 — 2026-12-28

- **Renamed to Voxi** — npm package `dsh-voxi`, GitHub repository `WilShi/dsh-voxi`, bundle row id `voxi`, client slot ids `voxi` / `voxi-status`, and **Settings → Voxi 语音 (Voxi)**. The old npm package `dsh-cloud-voice` is deprecated in favor of `dsh-voxi`.
- Canonical host routes moved to `/voxi/*`; `/cloud-voice/*` stays registered as a compatibility alias. New settings and model directory is `$DSH_HOME/voxi/`; if it does not exist, existing settings and models in `$DSH_HOME/cloud-voice/` are used automatically (no re-download). New environment variables are `DSH_VOXI_MODELS` / `DSH_VOXI_MODEL_MIRROR`; legacy `DSH_CLOUD_VOICE_*` names still work when the new ones are unset.
- Functionality is unchanged from 0.2.0: cloud providers plus optional local STT/TTS models, custom model directories, local server presets, auto-send, spoken replies, and voice barge-in. Upgrade by removing the old `dsh-cloud-voice` bundle and installing `dsh-voxi`.
- Tests: 41 Node tests, including coverage for the legacy `/cloud-voice` route alias and automatic reuse of pre-rename settings/model storage. Real local models verified from `$DSH_HOME/voxi/models/`.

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
