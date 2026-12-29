# dsh-voxi

**Voxi** 把你的云端语音服务商或本地语音模型接上 DeepSeek Harness（DSH），实现免手对话：点一下麦克风开始说，停顿自动发送，回复逐句朗读；助手思考、执行或朗读时，你可以直接开口打断或插话。

[English](README.md) · [更新记录](CHANGELOG.md) · [MIT 许可证](LICENSE)

> **自 v0.3.0 起由 `dsh-cloud-voice` 更名为 Voxi。** 功能不变，npm 包名为 `dsh-voxi`，仓库为 `WilShi/dsh-voxi`。升级时移除旧插件包并安装 `dsh-voxi`。当 `$DSH_HOME/voxi/` 不存在时，会自动沿用 `$DSH_HOME/cloud-voice/` 中的设置与模型；`/cloud-voice/*` 路由与 `DSH_CLOUD_VOICE_*` 环境变量仍作为兼容别名接受。旧 npm 包已标记弃用。
>
> 独立原创社区插件：独立代码库，不基于任何现有语音插件，与 DeepSeek 官方无关，也未获其背书。面向 DSH `0.4.0-rc.1`，已在 macOS（Apple Silicon）的 DSH 0.4.0-rc.1 上完成安装与加载（宿主路由、API 级测试以及真实本地 VITS → SenseVoice 往返已在 macOS arm64 验证；构建环境未能做界面截图验证）。

## 为什么用它

- **云端与本地模型都支持**：STT/TTS 既可以调用你配置的云服务商（OpenAI 兼容接口，以及小米 MiMo / MiniMax / ElevenLabs 专用适配），也可以直接运行**插件内置的离线模型**——轻量的 Paraformer-small 或高精度的 SenseVoice 语音识别，以及轻量的中英双语的 MeloTTS 或多音色的 VITS 中文朗读，无需 Python、无需额外启动服务。**本地模型下载始终是可选的**：你完全可以不下载，直接使用云端服务、填写自己的模型目录，或连接本机部署的服务。
- **免手连续对话**：常开麦克风 + 能量 VAD 断句，停顿后自动发送，可选唤醒词。
- **抗噪聆听**：浏览器回声消除与降噪、约 100 Hz 低频杂音过滤、开始语音对话时约 0.5 秒环境噪声校准、带滞回的自适应门限，以及持续发声确认，减少键盘声、风扇声和短促背景音被当成语音发给 STT。设置里可选择**输入灵敏度**「低 / 标准 / 高」。
- **可被打断的朗读**：宿主只旁路观察当前语音会话的最终回复文本流，按句切分并调用你的 TTS，音频经 SSE 流到浏览器按句播放；朗读时开口会立刻停止播放，转写完成后按“执行中插话方式”送达（`cancel` 取消当前任务、`steer` 插话、`queue` 排队）。
- **执行中也能插话**：助手忙时说出新指令，可按设置以 `steer`（注入当前回合）、`cancel`（取消任务再发送）或 `queue`（等当前回合结束）方式送达。
- **密钥只留在宿主**：API Key 存在 `~/.dsh/voxi/settings.json`（仅当前用户可读写），不会回传浏览器；所有 `/voxi` 路由使用 DSH WebServer 默认的登录鉴权。

## 环境要求

- DeepSeek Harness `0.4.0-rc.1` 及以上（0.4.x 系列；已在 macOS 桌面端验证，其他平台尚未验证）。
- DSH 宿主上的 Node.js 22+。在 DSH 桌面端使用内置本地朗读（TTS）时，子进程需要由系统里的普通 Node.js 22+ 启动（自动从 PATH 查找 `node`，也可用 `DSH_VOXI_NODE` 指向 node 可执行文件）；DSH 桌面端 0.4.0-rc.1 自带的 Electron 运行时目前会拒绝原生 sherpa-onnx 的 TTS 输出（`External buffers are not allowed`）。本地识别（STT）不受此限制。
- 麦克风，以及支持 Web Audio / `getUserMedia` / `EventSource` 的 Chromium 浏览器环境（DSH 桌面端与 Web UI 均可）。
- 云端语音：至少一个 **OpenAI 兼容**（或内置 MiMo / MiniMax / ElevenLabs）服务商用于 STT 和/或 TTS。
- 内置本地语音：**不会自动下载任何模型**。可选下载包括 Paraformer-small 约 78 MB（轻量识别）、SenseVoiceSmall 约 239 MB（高精度识别）、MeloTTS 约 61 MB（轻量中英朗读）、VITS 约 116 MB（多音色中文朗读）；轻量组合（Paraformer + MeloTTS）约 139 MB。另需少量空闲 CPU 核心；`sherpa-onnx-node` 会自动安装对应平台的原生运行时（macOS arm64/x64、Linux x64/arm64、Windows x64/arm64）。不需要 Python 或编译器。也可以完全不下载，改用云端服务、自己的模型目录或本机服务。目前仅 macOS arm64 做过端到端验证。

## 安装

### 从 npm 安装（推荐）

在 DSH 打开 **插件 → 添加插件**，输入 `dsh-voxi`，安装并启用。或使用命令行：

```sh
dsh plugin --profile desktop add dsh-voxi@latest
```

`desktop` 换成你实际使用的 profile 名（`dsh web` 用 `web`），然后重启 DSH。

### 从 GitHub 安装

在 **插件 → 添加插件** 中粘贴仓库地址：

```text
https://github.com/WilShi/dsh-voxi
```

### 从本地目录安装

```sh
git clone https://github.com/WilShi/dsh-voxi.git
cd dsh-voxi && npm install && npm run build
dsh plugin --profile desktop add "$(pwd)"
```

## 配置

1. 打开 **设置 → Voxi 语音**。预设分为 **本地模型** 与 **云服务商** 两组。
2. 添加预设：内置本地语音选择 **本地 Paraformer 轻量识别**（约 78 MB）或 **本地 SenseVoice 高精度识别**（约 239 MB）和/或 **本地 MeloTTS 中英朗读（轻量）**（约 61 MB）或 **本地 VITS 中文朗读（多音色）**（约 116 MB）；云端选择 OpenAI / 硅基流动 / Groq 等，或 **自定义服务商**；本机已运行的 Whisper / Kokoro 服务可选择对应的“本地服务”预设。
3. 云服务商填写 Base URL、模型、音色与 API Key；已保存 Key 时再次保存请留空，勾选 **清除已保存的 API Key** 可删除。内置本地模型有两种用法：① 在 **自定义模型目录** 填入你自己准备的 sherpa-onnx 模型文件目录，完全不需要下载；② 留空并点击 **下载并准备本地模型（可选）**，等进度条完成（文件会做 SHA-256 校验）。只有点击后才会联网下载。
4. 选择默认的 **STT** 与 **TTS** 服务商，点击 **保存设置**。可点 **试听已保存的 TTS** 验证当前保存的合成配置。
5. 打开任意会话，输入框右侧会出现麦克风按钮。点击并允许麦克风权限后直接说话；再次点击（或按 `Esc`）结束语音模式。

服务商修改在下一次请求生效；对话行为（断句时长、插话方式、打断方式、唤醒词）在进入语音模式时读取，修改后请重新进入语音模式。

## 服务商

### 本地模型

插件内置四个由宿主管理的离线模型（无需 Python、无需外部服务）。**所有下载都是可选的**，只有你点击下载按钮时才会联网获取：

| 预设 | 协议 | 引擎 | 下载 | 说明 |
|---|---|---|---|---|
| 本地 Paraformer 轻量识别（内置） | `local-paraformer` | 基于 `sherpa-onnx-node` 的 Paraformer-zh-small int8 ONNX | 约 78 MB，2 个文件 | **轻量默认之选**：中文离线识别，体积小、启动快；输出不带标点 |
| 本地 SenseVoice 高精度识别（内置） | `local-sensevoice` | 基于 `sherpa-onnx-node` 的 SenseVoiceSmall int8 ONNX | 约 239 MB，2 个文件 | 高精度离线识别：中文 / 英文 / 日文 / 韩文 / 粤语，自动判断语言并补标点 |
| 本地 MeloTTS 中英朗读（轻量） | `local-melo` | MeloTTS `vits-melo-tts-zh_en` int8 ONNX | 约 61 MB，6 个文件 | **轻量默认之选**：中英双语离线朗读，默认女声（44.1 kHz）；上游 MIT 许可 |
| 本地 VITS 中文朗读（多音色） | `local-vits` | VITS `sherpa-onnx-vits-zh-ll` | 约 116 MB，7 个文件 | 多音色离线中文朗读；说话人 `suyingxue`（素映雪）、`gunian`（顾念）、`fushiyu`（傅斯遇）、`bingjiao`（冰娇）、`bazong`（霸总）；语速 0.5–2.0 |

轻量组合（**Paraformer + MeloTTS**）约 **139 MB**；选择 Paraformer 作为轻量 STT 是因为它体积只有 SenseVoice 的约三分之一，而日常中文指令的识别效果仍然不错；MeloTTS int8 的体积约为 VITS 的一半，支持中英双语且采用 MIT 许可。需要标点和多语言识别时选 SenseVoice；需要多个中文音色时选 VITS zh-ll。不点击下载就不会拉取任何模型。

模型按需从固定的 Hugging Face 修订版本下载（`hf-mirror.com` 作为备用源），下载后校验 SHA-256，缓存在 `$DSH_HOME/voxi/models/`（可用 `$DSH_VOXI_MODELS` 自定义根目录，用 `$DSH_VOXI_MODEL_MIRROR` 指定下载源；未设置新变量时仍会兼容旧的 `DSH_CLOUD_VOICE_MODELS` 与 `DSH_CLOUD_VOICE_MODEL_MIRROR`）。推理在独立子进程中运行，不阻塞 DSH 宿主，本地音频与文本不会离开本机。模型准备好后请重新进入语音模式，让下一次请求生效。

**使用你自己准备的模型文件**：每个内置本地服务商都有 **自定义模型目录** 字段（`modelDir`）。填写后插件直接使用该目录里的模型，不会下载或校验自己的副本。STT 目录需包含 `model.int8.onnx`（或 `model.onnx`）与 `tokens.txt`（SenseVoice 或 Paraformer 格式）；MeloTTS / VITS 目录需包含 `model.onnx`（或 `model.int8.onnx`）、`lexicon.txt`、`tokens.txt`，可选 `date.fst`、`phone.fst`、`number.fst`。模型权重由各自上游项目发布，再分发或商用前请核对其许可证。

也可以通过 OpenAI 兼容适配器连接**本地服务**：**本地 Whisper 服务**（whisper.cpp / faster-whisper / LocalAI，例如 `http://127.0.0.1:8000/v1`）和 **本地 Kokoro 服务**（Kokoro-FastAPI / LocalAI，例如 `http://127.0.0.1:8880/v1`）。插件不代管这些服务，请按你的实际地址修改 Base URL、模型与音色。

### 云端预设

内置云端适配器遵循 OpenAI Audio API 约定（MiMo、MiniMax、ElevenLabs 另有专用适配器）。每个服务商可配置 Base URL、可选路径、模型、音色、API Key 请求头/前缀，以及 TTS 返回格式（`mp3`、`wav`、`opus`、`aac`、`flac`）。内置预设会自动填好非机密字段：

| 预设 | 协议 | STT | TTS |
|---|---|---|---|
| OpenAI | `openai` | `gpt-4o-mini-transcribe` | `gpt-4o-mini-tts`（OpenAI 已公告 2027-01-06 停用） |
| SiliconFlow 硅基流动 | `openai` | `FunAudioLLM/SenseVoiceSmall` | `FunAudioLLM/CosyVoice2-0.5B` |
| Groq | `openai` | `whisper-large-v3-turbo` | `canopylabs/orpheus-v1-english`（仅英语/阿语、仅 WAV、≤200 字符） |
| OpenRouter | `openai` | `elevenlabs/scribe-v3` | `elevenlabs/eleven-v4` |
| Fish Audio | `openai`（兼容层） | `fish-audio/transcribe-2-pro` | `fish-audio/s3-pro` |
| 小米 MiMo | `xiaomi-chat-audio` | `mimo-v2.5-asr` | `mimo-v2.5-tts` |
| MiniMax | `minimax` | `asr-1.0` | `speech-2.8-hd` |
| ElevenLabs | `elevenlabs` | `scribe_v3` | `eleven_v4` |

接口细节与其他云厂商的接入方式见 [服务商说明](docs/PROVIDERS.zh.md)。

### OpenAI 兼容接口约定

**STT** — `POST {baseUrl}{path}`（默认路径 `/audio/transcriptions`），`multipart/form-data`：

- `file`（16 kHz 单声道 16-bit WAV 录音）、`model`，可选 `language`、`prompt`；
- 默认请求头 `Authorization: Bearer <apiKey>`（可在 **高级选项** 修改）；
- 返回 JSON 中的 `text`（也接受纯文本响应）。

**TTS** — `POST {baseUrl}{path}`（默认路径 `/audio/speech`），JSON 包含 `model`、`input`，可选 `voice`、`response_format`、`speed`、`instructions`；可通过设置文件里的 `extraBody` 追加 JSON 字段。返回 `audio/*` 音频字节。

## 对话行为

| 设置 | 默认 | 含义 |
|---|---|---|
| 说完自动发送 | 开 | 定稿后自动发送；关闭时把转写写入输入框供编辑。 |
| 朗读回复 | 开 | 用 TTS 朗读当前语音会话的回复；关闭后语音模式只做听写。 |
| 静音断句 | 1000 ms | 末尾静音多久结束一句。 |
| 最短语音 / 单句最长 | 450 ms / 30000 ms | 过滤短噪声；超长语音在达到上限时截断。 |
| 执行中插话方式 | `steer` | `steer` 注入当前回合；`cancel` 取消当前回合再发送；`queue` 等回合结束后发送。 |
| 朗读时打断方式 | `auto` | `auto`：朗读时开口即打断（依赖浏览器回声消除，建议耳机）；`manual`：用 **停止朗读** 按钮或 `Esc`；`off`：朗读时忽略麦克风。 |
| 语音停止指令 | 开 | 说 `停止朗读` / `stop reading` 停止播放；说 `停止任务` / `停止` / `stop` / `cancel` 取消运行中的回合。 |
| 边说边出字 | 关 | 说话期间周期性把当前录音发给 STT，在语音状态栏显示识别中的文本；每次中间识别都会额外调用一次 STT（云端按量计费，本地模型会增加 CPU 占用）。 |
| 输入灵敏度 | 标准 | 语音活动检测档位：**低**（抗噪优先）、**标准**、**高**（安静环境，轻声更容易触发）。进入语音模式后会先用约 0.5 秒测量环境噪声。 |
| 唤醒词 | 空 | 设置后仅处理以唤醒词开头的转写。这是云端转写后的前缀匹配，不是本地唤醒引擎；待机时的音频仍会发给 STT。 |
| 识别语言 | `zh` | 作为 STT 的 `language` 字段发送（`auto` 除外）。服务商条目里单独配置的识别语言优先于此默认值；不接受语言字段的服务商（如硅基流动）会完全省略该字段。 |

## 使用语音模式

- **说话**：点击输入框右侧麦克风。状态条会显示 *正在聆听… / 正在听你说… / 正在识别… / 正在思考 / 执行… / 正在朗读…*。停顿后整句自动发送。
- **朗读时开口打断**：`auto` 模式下开口会立即停止播放；你说的那句话会继续被转写，并按 **执行中插话方式** 送达（`cancel` 先取消当前回合再发送，`steer` 注入当前回合，`queue` 等待回合结束）。只想停音频可点 **停止朗读** / 按 `Esc` / 说“停止朗读”，不会取消任务。外放环境请改用 `manual` 模式。
- **执行中插话**：助手思考或调用工具时说出新指令，按 **执行中插话方式** 处理；`steer` 在下一个步骤边界注入，不会中止已经开始的工具调用。注意自动打断同样遵循该模式：选择 `steer`/`queue` 时，开口打断播放不会自动取消仍在运行的任务。
- **停止**：再次点击麦克风、点 **结束语音**，或不在朗读时按 `Esc`。**停止任务** 会取消当前回合；**停止朗读** 只停止音频。
- **唤醒词**：设置唤醒词后，把唤醒词和指令一起说（例如“小沃，打开计算器”），前缀会在发送前去掉。

## 隐私与安全

- 麦克风音频在浏览器采集后发给 DSH 宿主，再由宿主只转发给已配置的 STT 服务商；当前语音会话的回复文本只发给已配置的 TTS 服务商。选择内置本地模型时，音频与文本只在宿主本机处理，不会发送给任何云端语音服务商。
- 本地模型文件位于 `$DSH_HOME/voxi/models/`；只有在你点击 **下载并准备本地模型**（或调用 `POST /voxi/models/prepare`）时才会联网下载模型。填写自定义模型目录时不会发生任何下载。
- API Key 存在宿主的 `$DSH_HOME/voxi/settings.json`（权限 `0600`）。`GET /voxi/config` 与 `/settings` 只返回 `hasKey` 标志，绝不返回密钥。
- `/voxi` 路由（旧的 `/cloud-voice` 前缀也作为兼容别名保留）使用 DSH WebServer 默认的登录鉴权；POST 路由额外拒绝跨站 `Origin`。插件不包含遥测。
- 音频只在内存中处理，不把录音或转写写入磁盘；边说边出字默认为关闭。

## 已知限制

- 云端 STT 按句调用（每句一次请求）；只有开启可选的“边说边出字”才会发送多次中间请求。首包延迟取决于所选服务商。
- 内置本地模型在独立子进程中用 CPU 推理：启动后的首次请求需要加载模型（数秒），之后生成速度取决于本机性能。MeloTTS 中英双语、默认女声；VITS zh-ll 提供 5 个中文音色；SenseVoice 自动识别其支持的语言，Paraformer 以中文为主且不加标点。需要更低延迟或其他语言时，可使用云服务商或本地 OpenAI 兼容服务。
- 本地模型只有在你点击下载时才会联网从 Hugging Face 或 hf-mirror.com 获取（Paraformer 约 78 MB、SenseVoice 约 239 MB、MeloTTS 约 61 MB、VITS 约 116 MB）；离线环境可提前把模型放入 `$DSH_HOME/voxi/models/` 或填写自定义模型目录。
- 自动开口打断依赖浏览器回声消除与能量阈值；外放时可能自触发或打不断，建议耳机或手动模式。
- `cancel` 先请求取消再排队发送新指令，时序取决于宿主多快收敛；`steer` 不会强制停止正在进行的工具调用。
- 唤醒词匹配发生在转写之后，所以语音模式开启期间待机音频也会送入 STT（云服务商可能按量计费；本地模型仅在本机处理）。
- 内置 VAD 是带环境校准的能量检测器；很大声或很近的旁人说话仍可能触发。嘈杂环境下建议选 **低** 输入灵敏度、使用耳机，或把朗读时打断方式改为手动。
- 阿里云百炼（DashScope Qwen-Audio）与火山引擎语音使用各自的原生语音协议，本版尚未包含专用适配器；可先用 OpenAI 兼容网关或其他预设（见 [服务商说明](docs/PROVIDERS.zh.md)）。
- 只朗读当前语音会话的回复；其他会话、子代理、标题与压缩等内部流不会被朗读。
- 界面渲染已按 DSH 0.4 的 API 源码核对，但本环境无法做交互式浏览器截图验证；Windows/Linux 及旧版 DSH 尚未测试。

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build
npm run test:local   # 真实本地模型往返验证；需先准备好模型
```

`lib/index.js`（宿主）、`lib/client.js`（浏览器模块）与 `lib/local-worker.cjs`（sherpa-onnx 本地推理子进程）是已提交的构建产物，npm 包发布的就是这些文件；不要手动修改。

## 许可证

MIT © 2026 WilShi
