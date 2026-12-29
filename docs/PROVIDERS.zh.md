# 服务商说明

`dsh-voxi` 只在 DSH 宿主进程里访问语音服务商；浏览器拿不到 API Key。本文件列出内置预设及每个适配器实现的协议。路由使用 `/voxi` 前缀，旧的 `/cloud-voice` 仍作为兼容别名保留。

## 内置预设

| 预设 | 协议 | STT 模型 | TTS 模型 | 说明 |
|---|---|---|---|---|
| OpenAI | `openai` | `gpt-4o-mini-transcribe` | `gpt-4o-mini-tts`（音色 `alloy`） | OpenAI 已公告 `gpt-4o-mini-tts` 等 Speech API 模型将于 2027-01-06 停用，新接入建议改用 Realtime API；届时请更换模型或其他服务商。 |
| SiliconFlow 硅基流动 | `openai` | `FunAudioLLM/SenseVoiceSmall` | `FunAudioLLM/CosyVoice2-0.5B`（音色 `FunAudioLLM/CosyVoice2-0.5B:alex`） | 硅基流动的 STT 不接受 `language` 字段；预设把 `languageField` 设为空，插件便不发送该字段。 |
| Groq | `openai` | `whisper-large-v3-turbo` | `canopylabs/orpheus-v1-english`（音色 `autumn`） | Groq TTS 目前仅文档化英语/阿拉伯语、仅 WAV、单次输入 ≤ 200 字符。 |
| OpenRouter | `openai` | `elevenlabs/scribe-v3` | `elevenlabs/eleven-v4`（音色 `george`） | 一把 Key 路由多家模型；模型目录见 `GET /api/v1/audio/speech/models` 与 `/audio/transcriptions/models`。 |
| Fish Audio | `openai` | `fish-audio/transcribe-2-pro` | `fish-audio/s3-pro`（模型默认音色） | 使用 `https://api.fish.audio/compat/v1` 的 OpenAI **兼容层**；预设发送空 `voice` 走模型默认音色，并显式要求 mp3。 |
| 小米 MiMo | `xiaomi-chat-audio` | `mimo-v2.5-asr` | `mimo-v2.5-tts`（音色 `Chloe`） | 音频通过 `/chat/completions` 传递（ASR 用 `input_audio`，TTS 输出 `audio`），不是 `/audio/*`；鉴权头为 `api-key`。 |
| MiniMax | `minimax` | `asr-1.0` | `speech-2.8-hd`（音色 `Chinese (Mandarin)_Lyrical_Voice`） | `/v1/speech_to_text`（语言放在 HTTP 头）+ `/v1/t2a_v2`（hex 编码音频）。预设使用国际站 `api.minimax.io`；国内站把 Base URL 改成 `https://api.minimax.cn`。 |
| ElevenLabs | `elevenlabs` | `scribe_v3` | `eleven_v4`（Voice ID `JBFqnCBsd6RMkjVDRZzb`） | 鉴权头为 `xi-api-key`；TTS 的 **voice** 字段是 Voice ID，会替换进 `/v1/text-to-speech/{voice_id}/stream`。 |

所有预设都只是模板：Base URL、路径、模型、音色、返回格式、Key 请求头/前缀都可在设置页或 `~/.dsh/voxi/settings.json` 中修改。

## 协议

### `openai` — 兼容 OpenAI Audio API

**STT** `POST {baseUrl}{path}`（`path` 默认 `/audio/transcriptions`），`multipart/form-data`：

| 字段 | 来源 |
|---|---|
| `file` | 该句的 16 kHz 单声道 16-bit WAV，文件名 `speech.wav` |
| `model` | STT 模型 |
| `language`（或自定义 `languageField`） | 对话行为里的语言（`auto` 时不发）；`languageField` 为空则完全不发 |
| `prompt` | 可选提示词 |
| STT `extraBody` 中的字段 | 追加为表单字段（对象会序列化为 JSON 字符串） |

响应：JSON 中的 `text`（也接受 `data.text`、`result.text` 或纯文本内容）。

**TTS** `POST {baseUrl}{path}`（`path` 默认 `/audio/speech`），JSON：

```json
{
  "model": "...",
  "input": "句子文本",
  "voice": "可选",
  "response_format": "mp3 | wav | opus | aac | flac",
  "speed": 1.0,
  "instructions": "可选"
}
```

`extraBody` 会先合并，因此可放服务商特有参数（如 `stream`）。响应：音频字节（`audio/*`）。

### `xiaomi-chat-audio` — 小米 MiMo 音频扩展

**STT** `POST {baseUrl}{path}`（`/chat/completions`），JSON：

```json
{
  "model": "mimo-v2.5-asr",
  "messages": [{ "role": "user", "content": [{ "type": "input_audio", "input_audio": { "data": "data:audio/wav;base64,..." } }] }],
  "asr_options": { "language": "zh" },
  "stream": false
}
```

文本从 `choices[0].message.content` 读取。**TTS** 同样走 `/chat/completions`，`messages` 中 `assistant` 放朗读文本、可选 `user` 放 **instructions** 的风格指令；`audio: { format, voice }` 指定格式与音色，音频从 `choices[0].message.audio.data`（base64）解码。

### `elevenlabs` — ElevenLabs

**STT** `POST {baseUrl}/v1/speech-to-text`，multipart 字段 `file`、`model_id`、`language_code`（可用 `languageField` 改字段名）；鉴权头 `xi-api-key`；响应 JSON 的 `text`。

**TTS** `POST {baseUrl}/v1/text-to-speech/{voice_id}/stream?output_format=mp3_44100_128`，JSON 包含 `text` 与 `model_id`（可选 `voice_settings.speed`）。`voice` 字段必须填 ElevenLabs Voice ID；可用 `extraBody.output_format` 覆盖输出格式（`mp3_44100_128`、`wav_44100`、`opus_44100` 等）。

### `minimax` — MiniMax

**STT** `POST {baseUrl}/v1/speech_to_text`，multipart 字段 `file`、`model`、`response_format=json`；语言通过 HTTP 头 `language` 传递（预设 `languageField: "language"`）；响应 JSON 的 `text`。

**TTS** `POST {baseUrl}/v1/t2a_v2`，JSON 含 `model`、`text`、`stream: false`、`output_format: "hex"`、`voice_setting`（音色、语速）与 `audio_setting`（格式）。适配器把 `data.audio` 从 hex 解码为字节；可在 `extraBody` 里配置 `language_boost` 等 MiniMax 参数。

## 暂未内置的原生协议
## 本地协议

### `local-paraformer` — 内置轻量离线语音识别

在同类子进程中运行 Paraformer-zh-small int8 ONNX，是**轻量 STT 选项**：`model.int8.onnx`（81,828,675 字节）+ `tokens.txt`（75,352 字节），合计约 **78 MB**，固定到 `csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09`，缓存在 `$DSH_HOME/voxi/models/paraformer/`。以中文为主，返回文本不额外添加标点；模型准备由 `POST /voxi/models/prepare`（`{ "engine": "paraformer" }`）触发。只有用户请求下载时才会联网获取，不会自动下载。

### `local-sensevoice` — 内置离线语音识别

通过 `sherpa-onnx-node` 在独立子进程中运行 SenseVoiceSmall int8 ONNX（CPU，无需 Python）。宿主从固定修订版本 `csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17` 下载 `model.int8.onnx` 与 `tokens.txt` 到 `$DSH_HOME/voxi/models/sensevoice/` 并做 SHA-256 校验。语言自动识别（中文、英文、日文、韩文、粤语），不会把服务商条目的 `language` 字段传给模型。`POST /voxi/stt` 把录制的 16 kHz 单声道 WAV 交给子进程，返回 `{ text }`。模型准备由 `POST /voxi/models/prepare`（`{ "engine": "sensevoice" }`）触发；进度通过 SSE 的 `model` 事件广播，也可用 `GET /voxi/models` 查询。

### `local-vits` — 内置离线中文语音合成

### `local-melo` — 内置轻量中英双语语音合成

在同一个 VITS 子进程中运行 MeloTTS `vits-melo-tts-zh_en` int8 ONNX（单女声，44.1 kHz）。固定文件：`model.int8.onnx`（53,517,430 字节）、`lexicon.txt`、`tokens.txt`、`date.fst`、`phone.fst`、`number.fst`，合计约 **61 MB**，来自 `csukuangfj/vits-melo-tts-zh_en`。上游 MeloTTS 使用 MIT 许可（Copyright © 2024 MyShell.ai）；再分发前请核对转换模型的模型卡。准备：`POST /voxi/models/prepare`（`{ "engine": "melo" }`）。语速限制在 0.5–2.0。

### `local-vits` — 内置离线中文语音合成（多音色）

在同类子进程中运行 VITS `sherpa-onnx-vits-zh-ll`。模型文件（`model.onnx`、`lexicon.txt`、`tokens.txt`、`G_multisperaker_latest.json`、`date.fst`、`phone.fst`、`number.fst`）固定到 `csukuangfj/sherpa-onnx-vits-zh-ll` 的修订版本，下载后校验 SHA-256，缓存在 `$DSH_HOME/voxi/models/vits/`。TTS 的 `voice` 字段接受说话人编号（`0`–`4`）、英文名（`suyingxue`、`gunian`、`fushiyu`、`bingjiao`、`bazong`）或中文名（`素映雪`、`顾念`、`傅斯遇`、`冰娇`、`霸总`）；`speed` 限制在 0.5–2.0。合成返回 24 kHz 16-bit 单声道 WAV，和其他 TTS 音频一样流式发给浏览器。准备模型：`POST /voxi/models/prepare`（`{ "engine": "vits" }`）。

环境变量：`DSH_VOXI_MODELS` 可修改模型根目录；`DSH_VOXI_MODEL_MIRROR` 可设置逗号分隔的下载源（默认先探测 `huggingface.co`，再探测 `hf-mirror.com`）。未设置新变量时仍兼容旧的 `DSH_CLOUD_VOICE_MODELS` / `DSH_CLOUD_VOICE_MODEL_MIRROR`。当 DSH 桌面端自带的 Electron 运行时无法执行本地 TTS 时，可用 `DSH_VOXI_NODE` 指向普通的 Node.js 22+ 可执行文件（插件会优先自动探测系统的 `node`）。子进程崩溃、请求超时或被取消时会被结束，并在下一次请求时重新拉起。

**使用自定义模型文件（`modelDir`）**：本地 STT 协议与两个本地 TTS 协议（`local-vits`、`local-melo`）都支持可选的 `modelDir`（设置卡片中的 **自定义模型目录**）。填写后插件直接使用该目录，不会下载或校验自己的模型副本。STT 目录需要对应 SenseVoice / Paraformer 格式的 `model.int8.onnx`（或 `model.onnx`）与 `tokens.txt`；MeloTTS / VITS 目录需要 `model.onnx`（或 `model.int8.onnx`）、`lexicon.txt`、`tokens.txt`，可选 `date.fst`、`phone.fst`、`number.fst`。缺少必需文件时会在启动子进程前返回 `invalid_model_dir`。

### OpenAI 兼容的本地服务

`openai` 协议同样适用于本机回环服务。预设 `local-whisper-server`（`http://127.0.0.1:8000/v1`，模型 `whisper-1`）与 `local-kokoro-server`（`http://127.0.0.1:8880/v1`，模型 `kokoro`，音色 `zf_xiaobei`）分别作为 whisper.cpp / faster-whisper / LocalAI 与 Kokoro-FastAPI / LocalAI 的起点。插件不会启动或管理这些服务；API Key 可以留空。

## 暂未内置的原生协议

以下厂商没有 OpenAI `/audio/transcriptions`、`/audio/speech` 端点，插件目前尚未实现它们的原生语音协议：

- **阿里云百炼 DashScope（Qwen-Audio-ASR / Qwen-TTS）** — 原生 `multimodal-generation` / `SpeechSynthesizer` 接口。计划加入专用 `dashscope` 适配器；在此之前可经由 OpenAI 兼容网关接入，或使用其他预设。
- **火山引擎豆包语音** — 实时 WebSocket 识别（`openspeech.bytedance.com`）与 chunked-http 合成（`/api/v3/tts/unidirectional` 或 TTS 3.0）。计划加入专用 `doubao` 适配器。

其他 OpenAI 兼容的云网关可直接用 **自定义服务商**：填好 Base URL、路径、模型、音色以及 Key 请求头/前缀即可。若服务商的 JSON 形状不同，新增适配器只需在 `src/providers.ts` 增加一个 `protocol` 分支并在 `src/presets.ts` 添加预设。

## 参考

- OpenAI：<https://platform.openai.com/docs/guides/speech-to-text> · <https://platform.openai.com/docs/guides/text-to-speech>
- 硅基流动：<https://docs.siliconflow.cn/>
- Groq：<https://console.groq.com/docs/speech-to-text> · <https://console.groq.com/docs/text-to-speech>
- OpenRouter：<https://openrouter.ai/docs/guides/overview/multimodal/tts>
- Fish Audio 兼容层：<https://docs.fish.audio/developer-guide/compat/migrate-from-openai>
- 小米 MiMo：<https://mimo.mi.com/docs/en-US/api/audio/tts-post.md> · <https://mimo.mi.com/docs/en-US/api/audio/Speech-Recognition-post.md>
- MiniMax：<https://platform.minimax.io/docs/api-reference/speech-to-text> · <https://platform.minimax.io/docs/api-reference/speech-t2a-http>
- ElevenLabs：<https://elevenlabs.io/docs/api-reference/text-to-speech/convert> · <https://elevenlabs.io/docs/api-reference/speech-to-text/convert>

- sherpa-onnx 运行时：<https://github.com/k2-fsa/sherpa-onnx>
- Paraformer-zh-small 模型：<https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09>
- SenseVoiceSmall 模型：<https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17>
- MeloTTS zh_en 模型：<https://huggingface.co/csukuangfj/vits-melo-tts-zh_en>
- VITS zh-ll 模型：<https://huggingface.co/csukuangfj/sherpa-onnx-vits-zh-ll>
