import type { ProviderConfig, SttConfig, TtsConfig } from './settings.ts'

export class ProviderRequestError extends Error {
  status?: number
  code?: string
  constructor(message: string, status?: number, code?: string) {
    super(message)
    this.name = 'ProviderRequestError'
    this.status = status
    this.code = code
  }
}

export interface SttCallOptions {
  language?: string
  mime?: string
  filename?: string
  prompt?: string
}

export interface TtsCallOptions {
  voice?: string
  responseFormat?: TtsConfig['responseFormat']
  speed?: number
  signal?: AbortSignal
}

export interface TtsResult {
  audio: Buffer
  mime: string
}

function isRecord(v: unknown): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function joinEndpoint(baseUrl: string, path: string | undefined, fallback: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  const suffix = path || fallback
  return `${base}${suffix.startsWith('/') ? suffix : `/${suffix}`}`
}

function authHeaders(cfg: { apiKey?: string; apiKeyHeader?: string; apiKeyPrefix?: string }): Record<string, string> {
  const out: Record<string, string> = {}
  if (cfg.apiKey) {
    const header = cfg.apiKeyHeader || 'Authorization'
    const prefix = cfg.apiKeyPrefix ?? 'Bearer '
    out[header] = `${prefix}${cfg.apiKey}`
  }
  return out
}

/** Remove likely secrets from an upstream error before it is logged or returned. */
export function sanitizeProviderError(input: unknown, max = 400, secret?: string): string {
  let text = typeof input === 'string' ? input : input instanceof Error ? input.message : String(input ?? 'unknown error')
  if (typeof secret === 'string' && secret.length >= 4) text = text.split(secret).join('***')
  text = text.replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer ***')
  text = text.replace(/\b(xi-api-key|api-key|x-api-key|authorization|x-authorization)\b(\s*[:=]\s*|\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1$2***')
  text = text.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function timeoutMs(cfg: { timeoutMs?: number }, fallback: number): number {
  return typeof cfg.timeoutMs === 'number' && cfg.timeoutMs >= 1000 ? cfg.timeoutMs : fallback
}

function classifyFetchError(e: unknown): ProviderRequestError {
  if (e instanceof ProviderRequestError) return e
  const name = (e as { name?: string })?.name
  if (name === 'TimeoutError' || name === 'AbortError') return new ProviderRequestError('请求语音服务超时，请检查网络或稍后重试', undefined, 'timeout')
  return new ProviderRequestError(`无法连接语音服务：${sanitizeProviderError(e, 200)}`, undefined, 'network')
}

async function readErrorBody(res: Response, secret?: string): Promise<string> {
  let raw = ''
  try { raw = (await res.text()).slice(0, 2000) } catch { return '' }
  try {
    const msg = extractUpstreamMessage(JSON.parse(raw) as unknown)
    if (msg) return sanitizeProviderError(msg, 400, secret)
  } catch { /* not JSON */ }
  return sanitizeProviderError(raw, 400, secret)
}

export function extractUpstreamMessage(parsed: unknown): string | undefined {
  if (typeof parsed === 'string') return parsed || undefined
  if (!parsed || typeof parsed !== 'object') return undefined
  const r = parsed as Record<string, unknown>
  const err = r.error
  if (typeof err === 'string' && err) return err
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>
    if (typeof e.message === 'string') return e.message
    if (typeof e.code === 'string') return e.code
  }
  if (typeof r.message === 'string' && r.message) return r.message
  if (typeof r.msg === 'string' && r.msg) return r.msg
  const base = r.base_resp
  if (isRecord(base) && typeof base.status_msg === 'string' && base.status_msg) return base.status_msg
  return undefined
}

function upstreamHttpError(status: number, detail: string): ProviderRequestError {
  const suffix = detail ? `：${detail}` : ''
  if (status === 401 || status === 403) return new ProviderRequestError(`语音服务认证失败，请检查 API Key 与权限${suffix}`, status, 'auth')
  if (status === 404) return new ProviderRequestError(`语音服务接口不存在，请检查 Base URL 与模型${suffix}`, status, 'not_found')
  if (status === 429) return new ProviderRequestError(`语音服务限流或余额不足，请稍后重试${suffix}`, status, 'rate_limited')
  return new ProviderRequestError(`语音服务返回 HTTP ${status}${suffix}`, status, 'upstream')
}

async function fetchChecked(url: string, init: RequestInit, cfg: { timeoutMs?: number }, fallbackTimeout = 90000, signal?: AbortSignal): Promise<Response> {
  let res: Response
  const timeout = AbortSignal.timeout(timeoutMs(cfg, fallbackTimeout))
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout
  try {
    res = await fetch(url, { ...init, signal: combined })
  } catch (e) {
    if (signal?.aborted) throw new ProviderRequestError('请求已取消', undefined, 'aborted')
    throw classifyFetchError(e)
  }
  if (!res.ok) throw upstreamHttpError(res.status, await readErrorBody(res, (cfg as { apiKey?: string }).apiKey))
  return res
}

function audioFromExtra(extra: Record<string, unknown> | undefined, key: string): unknown {
  return extra ? extra[key] : undefined
}

async function readJson(res: Response): Promise<any> {
  const raw = await res.text()
  try { return JSON.parse(raw) as unknown } catch { throw new ProviderRequestError('语音服务返回了非 JSON 响应', res.status, 'bad_response') }
}

function extractSttText(parsed: unknown): string {
  if (typeof parsed === 'string') return parsed.trim()
  if (!isRecord(parsed)) return ''
  if (typeof parsed.text === 'string') return parsed.text.trim()
  if (isRecord(parsed.data) && typeof parsed.data.text === 'string') return parsed.data.text.trim()
  if (isRecord(parsed.result) && typeof parsed.result.text === 'string') return parsed.result.text.trim()
  const choices = parsed.choices
  if (Array.isArray(choices)) {
    const msg = choices[0]?.message
    if (isRecord(msg)) {
      if (typeof msg.content === 'string') return msg.content.trim()
      if (Array.isArray(msg.content)) return msg.content.map((p: any) => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : ''))).join('').trim()
    }
  }
  if (Array.isArray(parsed.segments)) return parsed.segments.map((s: any) => (typeof s?.text === 'string' ? s.text : '')).join('').trim()
  return ''
}

function mimeForFormat(format: string | undefined): string {
  switch (format) {
    case 'wav': return 'audio/wav'
    case 'opus': return 'audio/ogg'
    case 'aac': return 'audio/aac'
    case 'flac': return 'audio/flac'
    default: return 'audio/mpeg'
  }
}

function audioResultFromResponse(res: Response, format: string | undefined, secret?: string): Promise<TtsResult> | TtsResult {
  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  if (contentType.includes('application/json') || contentType.includes('text/html')) {
    return (async () => {
      const raw = await res.text()
      let detail = raw.slice(0, 300)
      try { const msg = extractUpstreamMessage(JSON.parse(raw)); if (msg) detail = msg } catch { /* ignore */ }
      throw new ProviderRequestError(`语音合成服务未返回音频：${sanitizeProviderError(detail, 240, secret)}`, res.status, 'bad_response')
    })()
  }
  return (async () => {
    const audio = Buffer.from(await res.arrayBuffer())
    if (!audio.length) throw new ProviderRequestError('语音合成服务返回了空音频', undefined, 'empty_result')
    const mime = contentType.includes('audio/') ? contentType.split(';')[0].trim() : mimeForFormat(format)
    return { audio, mime }
  })()
}

// ---------- OpenAI-compatible protocol ----------

async function openAiStt(cfg: SttConfig, audio: Buffer, opts: SttCallOptions): Promise<string> {
  const url = joinEndpoint(cfg.baseUrl, cfg.path, '/audio/transcriptions')
  const form = new FormData()
  const mime = opts.mime || 'audio/wav'
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), opts.filename || 'speech.wav')
  form.append('model', cfg.model)
  const language = opts.language || cfg.language || ''
  const languageField = cfg.languageField === undefined ? 'language' : cfg.languageField
  if (languageField && language && language !== 'auto') form.append(languageField, language)
  const prompt = opts.prompt || cfg.prompt || ''
  if (prompt) form.append('prompt', prompt)
  for (const [k, v] of Object.entries(cfg.extraForm || {})) form.append(k, v)
  for (const [k, v] of Object.entries(cfg.extraBody || {})) {
    if (v === undefined || v === null) continue
    form.append(k, typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v))
  }
  const res = await fetchChecked(url, { method: 'POST', headers: authHeaders(cfg), body: form }, cfg, 90000)
  const raw = await res.text()
  let parsed: unknown = raw
  try { parsed = JSON.parse(raw) as unknown } catch { /* plain text */ }
  const text = extractSttText(parsed)
  if (!text) throw new ProviderRequestError('语音识别服务返回了空结果', undefined, 'empty_result')
  return text
}

async function openAiTts(cfg: TtsConfig, input: string, opts: TtsCallOptions): Promise<TtsResult> {
  const url = joinEndpoint(cfg.baseUrl, cfg.path, '/audio/speech')
  const format = opts.responseFormat || cfg.responseFormat || 'mp3'
  const voice = opts.voice ?? cfg.voice
  const speed = opts.speed ?? cfg.speed
  const body: Record<string, unknown> = { ...(cfg.extraBody || {}) }
  body.model = cfg.model
  body.input = input
  if (voice) body.voice = voice
  body.response_format = format
  if (typeof speed === 'number' && Number.isFinite(speed)) body.speed = speed
  if (cfg.instructions) body.instructions = cfg.instructions
  const res = await fetchChecked(url, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 90000, opts.signal)
  return audioResultFromResponse(res, format, cfg.apiKey)
}

// ---------- Xiaomi MiMo chat-completions audio protocol ----------

async function xiaomiStt(cfg: SttConfig, audio: Buffer, opts: SttCallOptions): Promise<string> {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || '/chat/completions', '/chat/completions')
  const mime = opts.mime || 'audio/wav'
  const body: Record<string, unknown> = {
    ...(cfg.extraBody || {}),
    model: cfg.model,
    messages: [{
      role: 'user',
      content: [{ type: 'input_audio', input_audio: { data: `data:${mime};base64,${audio.toString('base64')}` } }],
    }],
    stream: false,
  }
  const language = opts.language || cfg.language || ''
  if (!body.asr_options && language && language !== 'auto') body.asr_options = { language }
  const res = await fetchChecked(url, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 90000)
  const parsed = await readJson(res)
  const text = extractSttText(parsed)
  if (!text) throw new ProviderRequestError('语音识别服务返回了空结果', undefined, 'empty_result')
  return text
}

async function xiaomiTts(cfg: TtsConfig, input: string, opts: TtsCallOptions): Promise<TtsResult> {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || '/chat/completions', '/chat/completions')
  const format = (opts.responseFormat || cfg.responseFormat || 'wav') === 'mp3' ? 'mp3' : 'wav'
  const voice = opts.voice || cfg.voice || 'mimo_default'
  const messages: Array<Record<string, unknown>> = []
  if (cfg.instructions) messages.push({ role: 'user', content: cfg.instructions })
  messages.push({ role: 'assistant', content: input })
  const extra = cfg.extraBody || {}
  const body: Record<string, unknown> = {
    ...extra,
    model: cfg.model,
    messages,
    stream: false,
    audio: { ...(isRecord(extra.audio) ? extra.audio : {}), format, voice },
  }
  const res = await fetchChecked(url, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 90000, opts.signal)
  const parsed = await readJson(res)
  const data = parsed?.choices?.[0]?.message?.audio?.data
  if (typeof data !== 'string' || !data) throw new ProviderRequestError('语音合成服务未返回音频', res.status, 'bad_response')
  const audio = Buffer.from(data, 'base64')
  if (!audio.length) throw new ProviderRequestError('语音合成服务返回了空音频', undefined, 'empty_result')
  return { audio, mime: mimeForFormat(format) }
}

// ---------- ElevenLabs protocol ----------

async function elevenStt(cfg: SttConfig, audio: Buffer, opts: SttCallOptions): Promise<string> {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || '/v1/speech-to-text', '/v1/speech-to-text')
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(audio)], { type: opts.mime || 'audio/wav' }), opts.filename || 'speech.wav')
  form.append('model_id', cfg.model)
  const language = opts.language || cfg.language || ''
  const languageField = cfg.languageField === undefined ? 'language_code' : cfg.languageField
  if (languageField && language && language !== 'auto') form.append(languageField, language)
  for (const [k, v] of Object.entries(cfg.extraForm || {})) form.append(k, v)
  const res = await fetchChecked(url, { method: 'POST', headers: authHeaders(cfg), body: form }, cfg, 90000)
  const parsed = await readJson(res)
  const text = extractSttText(parsed)
  if (!text) throw new ProviderRequestError('语音识别服务返回了空结果', undefined, 'empty_result')
  return text
}

async function elevenTts(cfg: TtsConfig, input: string, opts: TtsCallOptions): Promise<TtsResult> {
  const voice = opts.voice || cfg.voice
  if (!voice) throw new ProviderRequestError('未配置 ElevenLabs Voice ID（填在 TTS 的 voice 字段）', undefined, 'not_configured')
  const rawPath = cfg.path || '/v1/text-to-speech/{voice_id}/stream'
  const path = rawPath.includes('{voice_id}')
    ? rawPath.split('{voice_id}').join(encodeURIComponent(voice))
    : `${rawPath.replace(/\/+$/, '')}/${encodeURIComponent(voice)}`
  const format = opts.responseFormat || cfg.responseFormat || 'mp3'
  const extra = { ...(cfg.extraBody || {}) }
  const outputFormat = typeof extra.output_format === 'string' && extra.output_format
    ? extra.output_format
    : format === 'wav' ? 'wav_44100' : format === 'opus' ? 'opus_44100' : format === 'flac' ? 'flac' : 'mp3_44100_128'
  delete extra.output_format
  const u = new URL(joinEndpoint(cfg.baseUrl, path, path))
  u.searchParams.set('output_format', outputFormat)
  const body: Record<string, unknown> = { ...extra, text: input, model_id: cfg.model }
  if (typeof cfg.speed === 'number' && Number.isFinite(cfg.speed)) {
    body.voice_settings = { ...(isRecord(extra.voice_settings) ? extra.voice_settings : {}), speed: cfg.speed }
  }
  const res = await fetchChecked(u.toString(), { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 90000, opts.signal)
  const mimeFormat = outputFormat.startsWith('wav') ? 'wav' : outputFormat.startsWith('opus') ? 'opus' : outputFormat.startsWith('flac') ? 'flac' : 'mp3'
  return audioResultFromResponse(res, mimeFormat, cfg.apiKey)
}

// ---------- MiniMax protocol ----------

async function minimaxStt(cfg: SttConfig, audio: Buffer, opts: SttCallOptions): Promise<string> {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || '/v1/speech_to_text', '/v1/speech_to_text')
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(audio)], { type: opts.mime || 'audio/wav' }), opts.filename || 'speech.wav')
  form.append('model', cfg.model)
  form.append('response_format', 'json')
  for (const [k, v] of Object.entries(cfg.extraForm || {})) form.append(k, v)
  const headers: Record<string, string> = { ...authHeaders(cfg) }
  const language = opts.language || cfg.language || ''
  const languageField = cfg.languageField === undefined ? 'language' : cfg.languageField
  if (languageField && language && language !== 'auto') headers[languageField] = language
  const res = await fetchChecked(url, { method: 'POST', headers, body: form }, cfg, 90000)
  const parsed = await readJson(res)
  const text = extractSttText(parsed)
  if (!text) throw new ProviderRequestError('语音识别服务返回了空结果', undefined, 'empty_result')
  return text
}

async function minimaxTts(cfg: TtsConfig, input: string, opts: TtsCallOptions): Promise<TtsResult> {
  const voice = opts.voice || cfg.voice
  if (!voice) throw new ProviderRequestError('未配置 MiniMax 音色（voice）', undefined, 'not_configured')
  const url = joinEndpoint(cfg.baseUrl, cfg.path || '/v1/t2a_v2', '/v1/t2a_v2')
  const format = opts.responseFormat || cfg.responseFormat || 'mp3'
  const extra = { ...(cfg.extraBody || {}) }
  const audioSetting: Record<string, unknown> = { format, sample_rate: 32000, bitrate: 128000, channel: 1, ...(isRecord(extra.audio_setting) ? extra.audio_setting : {}) }
  audioSetting.format = format
  const voiceSetting: Record<string, unknown> = { ...(isRecord(extra.voice_setting) ? extra.voice_setting : {}), voice_id: voice }
  if (typeof cfg.speed === 'number' && Number.isFinite(cfg.speed)) voiceSetting.speed = cfg.speed
  delete extra.audio_setting; delete extra.voice_setting
  const body: Record<string, unknown> = {
    ...extra,
    model: cfg.model,
    text: input,
    stream: false,
    output_format: 'hex',
    voice_setting: voiceSetting,
    audio_setting: audioSetting,
  }
  const res = await fetchChecked(url, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 90000, opts.signal)
  const parsed = await readJson(res)
  const hex = parsed?.data?.audio
  if (typeof hex !== 'string' || !hex.trim()) {
    const msg = extractUpstreamMessage(parsed)
    throw new ProviderRequestError(`语音合成服务未返回音频${msg ? `：${sanitizeProviderError(msg, 200, cfg.apiKey)}` : ''}`, res.status, 'bad_response')
  }
  const clean = hex.replace(/\s+/g, '')
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) throw new ProviderRequestError('语音合成服务返回了无法解码的音频', res.status, 'bad_response')
  const audio = Buffer.from(clean, 'hex')
  if (!audio.length) throw new ProviderRequestError('语音合成服务返回了空音频', undefined, 'empty_result')
  return { audio, mime: mimeForFormat(format) }
}

// ---------- dispatch ----------

function sttConfig(provider: ProviderConfig): SttConfig {
  const cfg = provider.stt
  if (!cfg) throw new ProviderRequestError(`服务商 ${provider.id} 未配置 STT`, undefined, 'not_configured')
  return cfg
}

function ttsConfig(provider: ProviderConfig): TtsConfig {
  const cfg = provider.tts
  if (!cfg) throw new ProviderRequestError(`服务商 ${provider.id} 未配置 TTS`, undefined, 'not_configured')
  return cfg
}

/** Speech-to-text dispatch by provider protocol. */
export async function callStt(provider: ProviderConfig, audio: Buffer, opts: SttCallOptions = {}): Promise<string> {
  const cfg = sttConfig(provider)
  if (!audio.length) throw new ProviderRequestError('音频为空', undefined, 'bad_audio')
  switch (provider.protocol) {
    case 'openai': return openAiStt(cfg, audio, opts)
    case 'xiaomi-chat-audio': return xiaomiStt(cfg, audio, opts)
    case 'elevenlabs': return elevenStt(cfg, audio, opts)
    case 'minimax': return minimaxStt(cfg, audio, opts)
    default: throw new ProviderRequestError(`暂不支持服务商协议：${String(provider.protocol)}`, undefined, 'unsupported_protocol')
  }
}

/** Text-to-speech dispatch by provider protocol. */
export async function callTts(provider: ProviderConfig, input: string, opts: TtsCallOptions = {}): Promise<TtsResult> {
  const cfg = ttsConfig(provider)
  const text = String(input ?? '').trim()
  if (!text) throw new ProviderRequestError('朗读文本为空', undefined, 'empty_text')
  switch (provider.protocol) {
    case 'openai': return openAiTts(cfg, text, opts)
    case 'xiaomi-chat-audio': return xiaomiTts(cfg, text, opts)
    case 'elevenlabs': return elevenTts(cfg, text, opts)
    case 'minimax': return minimaxTts(cfg, text, opts)
    default: throw new ProviderRequestError(`暂不支持服务商协议：${String(provider.protocol)}`, undefined, 'unsupported_protocol')
  }
}

export function describeProviderError(e: unknown): string {
  if (e instanceof ProviderRequestError) return sanitizeProviderError(e.message, 300)
  return sanitizeProviderError(e, 300)
}
