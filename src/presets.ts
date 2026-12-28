import type { Protocol, TtsResponseFormat } from './settings.ts'

export interface PresetEndpoint {
  baseUrl: string
  path?: string
  model: string
  language?: string
  languageField?: string
  apiKeyHeader?: string
  apiKeyPrefix?: string
  extraBody?: Record<string, unknown>
}

export interface PresetTtsEndpoint extends PresetEndpoint {
  voice?: string
  responseFormat?: TtsResponseFormat
  speed?: number
  extraBody?: Record<string, unknown>
}

export interface ProviderPreset {
  id: string
  name: string
  protocol: Protocol
  description: string
  docsUrl?: string
  stt?: PresetEndpoint
  tts?: PresetTtsEndpoint
}

const bearer = { apiKeyHeader: 'Authorization', apiKeyPrefix: 'Bearer ' }

/** Built-in provider templates. Non-secret fields only; API keys stay in host-side settings. */
export const PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai',
    description: 'OpenAI Audio API. Note: OpenAI announced the gpt-4o-mini-tts speech model will be retired on 2027-01-06; change the model or use another provider when that happens.',
    docsUrl: 'https://platform.openai.com/docs/guides/speech-to-text',
    stt: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', language: 'zh', ...bearer },
    tts: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'alloy', responseFormat: 'mp3', ...bearer },
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow 硅基流动',
    protocol: 'openai',
    description: '硅基流动：SenseVoice 语音识别 + CosyVoice2 语音合成。',
    docsUrl: 'https://docs.siliconflow.cn/',
    stt: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall', language: '', languageField: '', ...bearer },
    tts: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/CosyVoice2-0.5B', voice: 'FunAudioLLM/CosyVoice2-0.5B:alex', responseFormat: 'mp3', ...bearer },
  },
  {
    id: 'groq',
    name: 'Groq',
    protocol: 'openai',
    description: 'Groq：Whisper 语音识别 + Orpheus 语音合成（TTS 目前仅英语/阿拉伯语，仅 WAV，单次输入 ≤ 200 字符）。',
    docsUrl: 'https://console.groq.com/docs/speech-to-text',
    stt: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo', language: 'zh', ...bearer },
    tts: { baseUrl: 'https://api.groq.com/openai/v1', model: 'canopylabs/orpheus-v1-english', voice: 'autumn', responseFormat: 'wav', ...bearer },
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai',
    description: 'OpenRouter：同一 Key 可路由多家 STT 与 TTS 模型（示例：ElevenLabs Scribe / Eleven v4）。',
    docsUrl: 'https://openrouter.ai/docs/guides/overview/multimodal/tts',
    stt: { baseUrl: 'https://openrouter.ai/api/v1', model: 'elevenlabs/scribe-v3', language: 'zh', ...bearer },
    tts: { baseUrl: 'https://openrouter.ai/api/v1', model: 'elevenlabs/eleven-v4', voice: 'george', responseFormat: 'mp3', ...bearer },
  },
  {
    id: 'fish-audio',
    name: 'Fish Audio',
    protocol: 'openai',
    description: 'Fish Audio 的 OpenAI 兼容层（/compat/v1）。TTS 默认音色需把 voice 留空；本预设显式请求 mp3。',
    docsUrl: 'https://docs.fish.audio/developer-guide/compat/migrate-from-openai',
    stt: { baseUrl: 'https://api.fish.audio/compat/v1', model: 'fish-audio/transcribe-2-pro', language: 'zh', ...bearer },
    tts: { baseUrl: 'https://api.fish.audio/compat/v1', model: 'fish-audio/s3-pro', voice: '', responseFormat: 'mp3', extraBody: { voice: '' }, ...bearer },
  },
  {
    id: 'xiaomi-mimo',
    name: '小米 MiMo',
    protocol: 'xiaomi-chat-audio',
    description: '小米 MiMo 语音：ASR 模型 mimo-v2.5-asr，TTS 模型 mimo-v2.5-tts（走 /chat/completions 音频扩展协议）。',
    docsUrl: 'https://mimo.mi.com/docs/en-US/api/audio/tts-post.md',
    stt: { baseUrl: 'https://api.xiaomimimo.com/v1', path: '/chat/completions', model: 'mimo-v2.5-asr', language: 'zh', apiKeyHeader: 'api-key', apiKeyPrefix: '' },
    tts: { baseUrl: 'https://api.xiaomimimo.com/v1', path: '/chat/completions', model: 'mimo-v2.5-tts', voice: 'Chloe', responseFormat: 'wav', apiKeyHeader: 'api-key', apiKeyPrefix: '' },
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    protocol: 'minimax',
    description: 'MiniMax 语音：/v1/speech_to_text 识别 + /v1/t2a_v2 合成（输出 hex 编码音频）。国际站默认 api.minimax.io，国内站可把 Base URL 改为 https://api.minimax.cn。',
    docsUrl: 'https://platform.minimax.io/docs/api-reference/speech-to-text',
    stt: { baseUrl: 'https://api.minimax.io', path: '/v1/speech_to_text', model: 'asr-1.0', language: 'zh', languageField: 'language', ...bearer },
    tts: { baseUrl: 'https://api.minimax.io', path: '/v1/t2a_v2', model: 'speech-2.8-hd', voice: 'Chinese (Mandarin)_Lyrical_Voice', responseFormat: 'mp3', ...bearer, extraBody: { language_boost: 'Chinese' } },
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    protocol: 'elevenlabs',
    description: 'ElevenLabs：Scribe 语音识别 + Eleven 语音合成；TTS 的 voice 填 Voice ID。',
    docsUrl: 'https://elevenlabs.io/docs/api-reference/text-to-speech/convert',
    stt: { baseUrl: 'https://api.elevenlabs.io', path: '/v1/speech-to-text', model: 'scribe_v3', language: 'zh', languageField: 'language_code', apiKeyHeader: 'xi-api-key', apiKeyPrefix: '' },
    tts: { baseUrl: 'https://api.elevenlabs.io', path: '/v1/text-to-speech/{voice_id}/stream', model: 'eleven_v4', voice: 'JBFqnCBsd6RMkjVDRZzb', responseFormat: 'mp3', apiKeyHeader: 'xi-api-key', apiKeyPrefix: '' },
  },
  {
    id: 'local-paraformer',
    name: '本地 Paraformer 轻量识别（内置）',
    protocol: 'local-paraformer',
    description: '插件内置轻量中文识别：Paraformer-zh-small int8（约 78 MB），体积小、启动快。首次使用需在设置页点击下载；也可填写自己的模型目录或改用云端/本地服务。',
    stt: { baseUrl: '', model: 'paraformer-zh-small', language: 'zh' },
  },
  {
    id: 'local-sensevoice',
    name: '本地 SenseVoice 高精度识别（内置）',
    protocol: 'local-sensevoice',
    description: '插件内置高精度识别：SenseVoiceSmall int8（约 239 MB，支持中/英/日/韩/粤语并自动添加标点）。首次使用需点击下载；追求更小体积可选 Paraformer 轻量识别。',
    stt: { baseUrl: '', model: 'sensevoice-small', language: 'zh' },
  },
  {
    id: 'local-melo',
    name: '本地 MeloTTS 中英朗读（轻量）',
    protocol: 'local-melo',
    description: '插件内置轻量合成：MeloTTS 中英双语 int8（约 61 MB，默认女声，MIT 许可）。首次使用需点击下载；也可以填写自己的模型目录或连接本地 TTS 服务。',
    tts: { baseUrl: '', model: 'melo-tts-zh_en', voice: 'default', responseFormat: 'wav', speed: 1 },
  },
  {
    id: 'local-vits',
    name: '本地 VITS 中文朗读（多音色）',
    protocol: 'local-vits',
    description: '插件内置本地合成：VITS 中文模型 vits-zh-ll（约 116 MB，含 5 个说话人）。首次使用需点击下载；也可以填写自己的 VITS 模型目录或连接本地 TTS 服务。',
    tts: { baseUrl: '', model: 'vits-zh-ll', voice: 'suyingxue', responseFormat: 'wav', speed: 1 },
  },
  {
    id: 'local-whisper-server',
    name: '本地 Whisper 服务（OpenAI 兼容）',
    protocol: 'openai',
    description: '连接本机运行的 OpenAI 兼容语音识别服务，例如 whisper.cpp、faster-whisper 或 LocalAI。把 Base URL 改成你的本地服务地址即可。',
    stt: { baseUrl: 'http://127.0.0.1:8000/v1', model: 'whisper-1', language: 'zh' },
  },
  {
    id: 'local-kokoro-server',
    name: '本地 Kokoro 服务（OpenAI 兼容）',
    protocol: 'openai',
    description: '连接本机运行的 OpenAI 兼容语音合成服务，例如 Kokoro-FastAPI 或 LocalAI（默认 http://127.0.0.1:8880/v1）。插件不代管该服务，请先自行启动。',
    tts: { baseUrl: 'http://127.0.0.1:8880/v1', model: 'kokoro', voice: 'zf_xiaobei', responseFormat: 'mp3' },
  },
]
