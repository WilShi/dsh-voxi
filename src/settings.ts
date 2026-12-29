import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Supported wire protocols. `openai` = POST {baseUrl}/audio/transcriptions and /audio/speech. */
export const SUPPORTED_PROTOCOLS = ['openai', 'xiaomi-chat-audio', 'elevenlabs', 'minimax', 'local-sensevoice', 'local-paraformer', 'local-vits', 'local-melo'] as const
export type Protocol = (typeof SUPPORTED_PROTOCOLS)[number]

export function isLocalProtocol(protocol: string): boolean {
  return protocol === 'local-sensevoice' || protocol === 'local-paraformer' || protocol === 'local-vits' || protocol === 'local-melo'
}

export interface SttConfig {
  baseUrl: string
  path?: string
  model: string
  modelDir?: string
  apiKey?: string
  apiKeyHeader?: string
  apiKeyPrefix?: string
  language?: string
  languageField?: string
  prompt?: string
  extraForm?: Record<string, string>
  extraBody?: Record<string, unknown>
  timeoutMs?: number
}

export type TtsResponseFormat = 'mp3' | 'wav' | 'opus' | 'aac' | 'flac'

export interface TtsConfig {
  baseUrl: string
  path?: string
  model: string
  modelDir?: string
  apiKey?: string
  apiKeyHeader?: string
  apiKeyPrefix?: string
  voice?: string
  responseFormat?: TtsResponseFormat
  speed?: number
  instructions?: string
  extraBody?: Record<string, unknown>
  timeoutMs?: number
}

export interface ProviderConfig {
  id: string
  name: string
  protocol: Protocol
  stt?: SttConfig | null
  tts?: TtsConfig | null
}

export type InterruptMode = 'steer' | 'cancel' | 'queue'
export type BargeInMode = 'auto' | 'manual' | 'off'
export type ReadAloudMode = 'voice' | 'off'
export type VadSensitivity = 'low' | 'normal' | 'high'
export type InteractionMode = 'continuous'

export interface Behavior {
  mode: InteractionMode
  autoSend: boolean
  silenceMs: number
  minSpeechMs: number
  maxUtteranceMs: number
  partialPreview: boolean
  vadSensitivity: VadSensitivity
  interruptMode: InterruptMode
  bargeInMode: BargeInMode
  readAloud: ReadAloudMode
  wakeWord: string
  voiceCommands: boolean
  language: string
}

export interface Settings {
  version: 1
  providers: ProviderConfig[]
  sttProviderId: string
  ttsProviderId: string
  behavior: Behavior
}

export class SettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettingsError'
  }
}

const MAX_PROVIDERS = 20
const MAX_STR = 500
const MAX_KEY = 8192
const MAX_EXTRA_BODY_BYTES = 4096

export function defaultBehavior(): Behavior {
  return {
    mode: 'continuous',
    autoSend: true,
    silenceMs: 1000,
    minSpeechMs: 450,
    maxUtteranceMs: 30000,
    partialPreview: false,
    vadSensitivity: 'normal',
    interruptMode: 'steer',
    bargeInMode: 'auto',
    readAloud: 'voice',
    wakeWord: '',
    voiceCommands: true,
    language: 'zh',
  }
}

export function defaultSettings(): Settings {
  return { version: 1, providers: [], sttProviderId: '', ttsProviderId: '', behavior: defaultBehavior() }
}

export function settingsFilePath(home: string = process.env.DSH_HOME || join(homedir(), '.dsh')): string {
  const primary = join(home, 'voxi', 'settings.json')
  const legacy = join(home, 'cloud-voice', 'settings.json')
  // Keep settings from a pre-rename install when the new location does not exist yet.
  return !existsSync(primary) && existsSync(legacy) ? legacy : primary
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function optString(v: unknown, max = MAX_STR): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') throw new SettingsError('expected a string')
  const s = v.trim()
  if (s.length > max) throw new SettingsError(`string exceeds ${max} characters`)
  return s
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    throw new SettingsError(`${field} must be one of: ${allowed.join(', ')}`)
  }
  return v as T
}

function checkBaseUrl(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new SettingsError('baseUrl is required')
  const s = v.trim().replace(/\/+$/, '')
  if (s.length > MAX_STR) throw new SettingsError('baseUrl is too long')
  let u: URL
  try { u = new URL(s) } catch { throw new SettingsError('baseUrl must be a valid http(s) URL') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new SettingsError('baseUrl must use http or https')
  if (u.username || u.password) throw new SettingsError('baseUrl must not contain credentials')
  return s
}

function checkPath(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string') throw new SettingsError('path must be a string')
  const s = v.trim()
  if (!s.startsWith('/') || s.startsWith('//') || s.length > 200 || /[\s\\]/.test(s)) {
    throw new SettingsError('path must start with a single / and contain no whitespace')
  }
  return s
}

function checkKey(v: unknown, field: string): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') throw new SettingsError(`${field} must be a string`)
  const s = v.trim()
  if (!s) return undefined
  if (s.length > MAX_KEY) throw new SettingsError(`${field} exceeds ${MAX_KEY} characters`)
  if (/[\r\n]/.test(s)) throw new SettingsError(`${field} must not contain newlines`)
  return s
}

function checkHeaderName(v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback
  if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(v)) throw new SettingsError('apiKeyHeader is invalid')
  return v
}

function checkStringMap(v: unknown, field: string, maxEntries: number, maxVal: number): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined
  if (!isRecord(v)) throw new SettingsError(`${field} must be an object of strings`)
  const entries = Object.entries(v)
  if (entries.length > maxEntries) throw new SettingsError(`${field} has too many entries`)
  const out: Record<string, string> = {}
  for (const [k, val] of entries) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(k)) throw new SettingsError(`${field} has an invalid key: ${k.slice(0, 40)}`)
    if (typeof val !== 'string' || val.length > maxVal) throw new SettingsError(`${field}.${k} must be a string up to ${maxVal} characters`)
    out[k] = val
  }
  return out
}

function checkTimeout(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  if (!Number.isFinite(n) || n < 1000 || n > 300000) throw new SettingsError('timeoutMs must be between 1000 and 300000')
  return Math.round(n)
}

function checkExtraBody(raw: unknown, path: string): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!isRecord(raw)) throw new SettingsError(`${path}.extraBody must be a JSON object`)
  const json = JSON.stringify(raw)
  if (Buffer.byteLength(json) > MAX_EXTRA_BODY_BYTES) throw new SettingsError(`${path}.extraBody is too large`)
  return JSON.parse(json) as Record<string, unknown>
}

function parseStt(raw: unknown, path: string, prev?: SttConfig | null, clear = false, local = false): SttConfig {
  if (!isRecord(raw)) throw new SettingsError(`${path} must be an object`)
  const baseUrl = local ? (typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '') : checkBaseUrl(raw.baseUrl)
  const model = optString(raw.model, 200) || (local ? 'local' : '')
  if (!model) throw new SettingsError(`${path}.model is required`)
  let apiKey = checkKey(raw.apiKey, `${path}.apiKey`)
  if (apiKey === undefined) {
    if (clear) apiKey = undefined
    else if (prev?.apiKey) apiKey = prev.apiKey
  }
  const out: SttConfig = {
    baseUrl,
    model,
    modelDir: raw.modelDir === undefined ? prev?.modelDir : (optString(raw.modelDir, 500) || undefined),
    path: checkPath(raw.path),
    apiKey,
    apiKeyHeader: checkHeaderName(raw.apiKeyHeader, 'Authorization'),
    apiKeyPrefix: typeof raw.apiKeyPrefix === 'string' ? raw.apiKeyPrefix.slice(0, 40) : 'Bearer ',
    language: optString(raw.language, 32) || undefined,
    languageField: raw.languageField === '' ? '' : (optString(raw.languageField, 32) ?? prev?.languageField),
    prompt: optString(raw.prompt, 1000) || undefined,
    extraForm: checkStringMap(raw.extraForm, `${path}.extraForm`, 20, 2000),
    extraBody: checkExtraBody(raw.extraBody, path) ?? prev?.extraBody,
    timeoutMs: checkTimeout(raw.timeoutMs),
  }
  return stripUndefined(out)
}

function parseTts(raw: unknown, path: string, prev?: TtsConfig | null, clear = false, local = false): TtsConfig {
  if (!isRecord(raw)) throw new SettingsError(`${path} must be an object`)
  const baseUrl = local ? (typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '') : checkBaseUrl(raw.baseUrl)
  const model = optString(raw.model, 200) || (local ? 'local' : '')
  if (!model) throw new SettingsError(`${path}.model is required`)
  let apiKey = checkKey(raw.apiKey, `${path}.apiKey`)
  if (apiKey === undefined) {
    if (clear) apiKey = undefined
    else if (prev?.apiKey) apiKey = prev.apiKey
  }
  let responseFormat: TtsResponseFormat | undefined
  if (raw.responseFormat !== undefined && raw.responseFormat !== null && raw.responseFormat !== '') {
    responseFormat = oneOf(raw.responseFormat, ['mp3', 'wav', 'opus', 'aac', 'flac'] as const, `${path}.responseFormat`)
  }
  let speed: number | undefined
  if (raw.speed !== undefined && raw.speed !== null && raw.speed !== '') {
    const n = Number(raw.speed)
    if (!Number.isFinite(n) || n < 0.25 || n > 4) throw new SettingsError(`${path}.speed must be between 0.25 and 4`)
    speed = n
  }
  const extraBody = checkExtraBody(raw.extraBody, path)
  const out: TtsConfig = {
    baseUrl,
    model,
    modelDir: raw.modelDir === undefined ? prev?.modelDir : (optString(raw.modelDir, 500) || undefined),
    path: checkPath(raw.path),
    apiKey,
    apiKeyHeader: checkHeaderName(raw.apiKeyHeader, 'Authorization'),
    apiKeyPrefix: typeof raw.apiKeyPrefix === 'string' ? raw.apiKeyPrefix.slice(0, 40) : 'Bearer ',
    voice: optString(raw.voice, 200) || undefined,
    responseFormat,
    speed,
    instructions: optString(raw.instructions, 1000) || undefined,
    extraBody,
    timeoutMs: checkTimeout(raw.timeoutMs),
  }
  return stripUndefined(out)
}

function stripUndefined<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v
  return out as T
}

function parseProvider(raw: unknown, idx: number, prev?: ProviderConfig, clear: Set<string> = new Set()): ProviderConfig {
  const path = `providers[${idx}]`
  if (!isRecord(raw)) throw new SettingsError(`${path} must be an object`)
  const id = optString(raw.id, 40)
  if (!id || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) throw new SettingsError(`${path}.id must be lowercase letters, digits, - or _ (max 32)`)
  const name = optString(raw.name, 80) || id
  const protocol = oneOf(raw.protocol, SUPPORTED_PROTOCOLS, `${path}.protocol`)
  const local = isLocalProtocol(protocol)
  const stt = raw.stt === null || raw.stt === undefined ? null : parseStt(raw.stt, `${path}.stt`, prev?.stt, clear.has(`${id}:stt`), local)
  const tts = raw.tts === null || raw.tts === undefined ? null : parseTts(raw.tts, `${path}.tts`, prev?.tts, clear.has(`${id}:tts`), local)
  if (!stt && !tts) throw new SettingsError(`${path} needs at least one of stt or tts`)
  return { id, name, protocol, stt, tts }
}

function parseBehavior(current: Behavior, patch: unknown): Behavior {
  if (!isRecord(patch)) throw new SettingsError('behavior must be an object')
  const next: Behavior = { ...current }
  const allowed = new Set(Object.keys(current))
  for (const k of Object.keys(patch)) if (!allowed.has(k)) throw new SettingsError(`unknown behavior setting: ${k}`)
  if ('mode' in patch) next.mode = oneOf(patch.mode, ['continuous'] as const, 'behavior.mode')
  for (const k of ['autoSend', 'partialPreview', 'voiceCommands'] as const) {
    if (k in patch) {
      if (typeof patch[k] !== 'boolean') throw new SettingsError(`behavior.${k} must be a boolean`)
      next[k] = patch[k] as boolean
    }
  }
  const intRange = (k: 'silenceMs' | 'minSpeechMs' | 'maxUtteranceMs', min: number, max: number) => {
    if (!(k in patch)) return
    const n = Number(patch[k])
    if (!Number.isFinite(n) || n < min || n > max) throw new SettingsError(`behavior.${k} must be between ${min} and ${max}`)
    next[k] = Math.round(n)
  }
  intRange('silenceMs', 300, 5000)
  intRange('minSpeechMs', 80, 2000)
  intRange('maxUtteranceMs', 5000, 120000)
  if ('vadSensitivity' in patch) next.vadSensitivity = oneOf(patch.vadSensitivity, ['low', 'normal', 'high'] as const, 'behavior.vadSensitivity')
  if ('interruptMode' in patch) next.interruptMode = oneOf(patch.interruptMode, ['steer', 'cancel', 'queue'] as const, 'behavior.interruptMode')
  if ('bargeInMode' in patch) next.bargeInMode = oneOf(patch.bargeInMode, ['auto', 'manual', 'off'] as const, 'behavior.bargeInMode')
  if ('readAloud' in patch) next.readAloud = oneOf(patch.readAloud, ['voice', 'off'] as const, 'behavior.readAloud')
  if ('wakeWord' in patch) {
    const w = optString(patch.wakeWord, 40) ?? ''
    next.wakeWord = w
  }
  if ('language' in patch) {
    const lang = optString(patch.language, 20) || 'zh'
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang) && lang !== 'auto') throw new SettingsError('behavior.language is invalid')
    next.language = lang
  }
  return next
}

/** Apply a settings patch, preserving stored secrets unless explicitly replaced or cleared. */
export function mergeSettings(current: Settings, patch: unknown): Settings {
  if (!isRecord(patch)) throw new SettingsError('body must be a JSON object')
  const allowed = new Set(['providers', 'sttProviderId', 'ttsProviderId', 'behavior', 'clearKeys'])
  for (const k of Object.keys(patch)) if (!allowed.has(k)) throw new SettingsError(`unknown setting: ${k}`)
  const clear = new Set<string>()
  if (patch.clearKeys !== undefined) {
    if (!Array.isArray(patch.clearKeys) || patch.clearKeys.length > 40) throw new SettingsError('clearKeys must be an array')
    for (const item of patch.clearKeys) {
      if (!isRecord(item) || typeof item.providerId !== 'string' || (item.kind !== 'stt' && item.kind !== 'tts')) {
        throw new SettingsError('clearKeys entries need providerId and kind (stt|tts)')
      }
      clear.add(`${item.providerId}:${item.kind}`)
    }
  }
  let providers = current.providers
  if (patch.providers !== undefined) {
    if (!Array.isArray(patch.providers)) throw new SettingsError('providers must be an array')
    if (patch.providers.length > MAX_PROVIDERS) throw new SettingsError(`at most ${MAX_PROVIDERS} providers are allowed`)
    const seen = new Set<string>()
    const prevById = new Map(current.providers.map((p) => [p.id, p]))
    providers = patch.providers.map((raw, i) => {
      const rawId = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : ''
      const parsed = parseProvider(raw, i, prevById.get(rawId), clear)
      if (seen.has(parsed.id)) throw new SettingsError(`duplicate provider id: ${parsed.id}`)
      seen.add(parsed.id)
      return parsed
    })
  }
  if (clear.size > 0) {
    providers = providers.map((p) => {
      let sttCfg = p.stt
      let ttsCfg = p.tts
      if (sttCfg && clear.has(`${p.id}:stt`)) { const { apiKey: _drop, ...rest } = sttCfg; sttCfg = rest }
      if (ttsCfg && clear.has(`${p.id}:tts`)) { const { apiKey: _drop, ...rest } = ttsCfg; ttsCfg = rest }
      return { ...p, stt: sttCfg, tts: ttsCfg }
    })
  }
  const byId = new Map(providers.map((p) => [p.id, p]))
  let sttProviderId = current.sttProviderId
  if (patch.sttProviderId !== undefined) {
    if (typeof patch.sttProviderId !== 'string') throw new SettingsError('sttProviderId must be a string')
    sttProviderId = patch.sttProviderId.trim()
  }
  if (sttProviderId && !byId.get(sttProviderId)?.stt) {
    if (patch.sttProviderId !== undefined || patch.providers !== undefined) {
      throw new SettingsError('sttProviderId must reference a provider with STT configured')
    }
    sttProviderId = ''
  }
  let ttsProviderId = current.ttsProviderId
  if (patch.ttsProviderId !== undefined) {
    if (typeof patch.ttsProviderId !== 'string') throw new SettingsError('ttsProviderId must be a string')
    ttsProviderId = patch.ttsProviderId.trim()
  }
  if (ttsProviderId && !byId.get(ttsProviderId)?.tts) {
    if (patch.ttsProviderId !== undefined || patch.providers !== undefined) {
      throw new SettingsError('ttsProviderId must reference a provider with TTS configured')
    }
    ttsProviderId = ''
  }
  const behavior = patch.behavior === undefined ? current.behavior : parseBehavior(current.behavior, patch.behavior)
  return { version: 1, providers, sttProviderId, ttsProviderId, behavior }
}

/** Browser-safe view: API keys are never returned, only hasKey flags. */
export function publicSettings(settings: Settings): Record<string, unknown> {
  return {
    version: settings.version,
    providers: settings.providers.map((p) => ({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      stt: p.stt ? { ...stripKeys(p.stt), hasKey: Boolean(p.stt.apiKey) } : null,
      tts: p.tts ? { ...stripKeys(p.tts), hasKey: Boolean(p.tts.apiKey) } : null,
    })),
    sttProviderId: settings.sttProviderId,
    ttsProviderId: settings.ttsProviderId,
    behavior: settings.behavior,
  }
}

function stripKeys<T extends { apiKey?: string }>(cfg: T): Omit<T, 'apiKey'> {
  const { apiKey: _apiKey, ...rest } = cfg
  return rest
}

/** Load settings from disk; invalid file content falls back to defaults without throwing. */
export function loadSettings(path: string = settingsFilePath()): { settings: Settings; warning?: string } {
  if (!existsSync(path)) return { settings: defaultSettings() }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { settings: defaultSettings(), warning: 'settings.json is not valid JSON; using defaults' }
  }
  if (!isRecord(parsed)) return { settings: defaultSettings(), warning: 'settings.json must contain an object; using defaults' }
  try {
    const merged = mergeSettings(defaultSettings(), { providers: parsed.providers, sttProviderId: parsed.sttProviderId, ttsProviderId: parsed.ttsProviderId, behavior: parsed.behavior })
    // Preserve stored secrets from disk for providers that only sent non-secret fields.
    const withSecrets = mergeSecretsFromDisk(merged, parsed)
    return { settings: withSecrets }
  } catch (e) {
    return { settings: defaultSettings(), warning: `settings.json is invalid: ${(e as Error).message}` }
  }
}

function mergeSecretsFromDisk(next: Settings, raw: Record<string, unknown>): Settings {
  const rawProviders = Array.isArray(raw.providers) ? raw.providers : []
  const byId = new Map<string, Record<string, unknown>>()
  for (const rp of rawProviders) if (isRecord(rp) && typeof rp.id === 'string') byId.set(rp.id, rp)
  for (const p of next.providers) {
    const rp = byId.get(p.id)
    if (!rp) continue
    if (p.stt && isRecord(rp.stt) && typeof rp.stt.apiKey === 'string' && rp.stt.apiKey.trim()) p.stt.apiKey = rp.stt.apiKey.trim()
    if (p.tts && isRecord(rp.tts) && typeof rp.tts.apiKey === 'string' && rp.tts.apiKey.trim()) p.tts.apiKey = rp.tts.apiKey.trim()
  }
  return next
}

/** Persist settings atomically with owner-only permissions. */
export function saveSettings(settings: Settings, path: string = settingsFilePath()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, path)
  chmodSync(path, 0o600)
}

export function resolveProvider(settings: Settings, kind: ProviderKind, providerId?: string): ProviderConfig | null {
  const id = providerId || (kind === 'stt' ? settings.sttProviderId : settings.ttsProviderId)
  if (!id) return null
  const p = settings.providers.find((x) => x.id === id)
  if (!p) return null
  if (kind === 'stt' && !p.stt) return null
  if (kind === 'tts' && !p.tts) return null
  return p
}

export type ProviderKind = 'stt' | 'tts'
