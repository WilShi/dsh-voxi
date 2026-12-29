/**
 * dsh-voxi host half.
 *
 * - authenticated HTTP routes under /voxi for settings, cloud/local STT/TTS proxying, model setup and SSE
 *   (/cloud-voice/* is also registered as a compatibility alias for pre-rename clients)
 * - lossless llm/stream tap for the active voice session: sentence-split -> cloud or local TTS -> SSE audio
 * - API keys never leave the host process (browser receives only hasKey flags)
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  SettingsError,
  loadSettings,
  mergeSettings,
  publicSettings,
  resolveProvider,
  saveSettings,
  settingsFilePath,
  type ProviderKind,
  type Settings,
} from './settings.ts'
import { ProviderRequestError, callStt, callTts, describeProviderError, sanitizeProviderError } from './providers.ts'
import { SentenceSegmenter } from './segmenter.ts'
import { PRESETS } from './presets.ts'
import { LOCAL_MODEL_SPECS, LocalSpeech, VITS_VOICES } from './local.ts'

export const name = 'dsh-voxi'
export const inject = ['webServer'] as const

// Exported for tests and tooling; the DSH plugin entry itself only needs name/inject/apply.
export { LOCAL_MODEL_SPECS, LocalSpeech, VITS_VOICES, localModelsRoot, vitsSpeakerSid } from './local.ts'

const BASE = '/voxi'
const LEGACY_BASE = '/cloud-voice'
const MAX_JSON_BYTES = 256 * 1024
const MAX_STT_BODY_BYTES = 16 * 1024 * 1024
const MAX_TTS_PREVIEW_CHARS = 2000

interface HostRoute { kind: 'exact' | 'prefix'; path: string; handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => unknown }
export interface HostContext {
  webServer: { register(route: HostRoute): () => void }
  effect(fn: () => (() => void) | void, label?: string): void
  on(event: string, listener: (...args: any[]) => any, options?: { global?: boolean; prepend?: boolean }): () => void
}

class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  if (res.headersSent) { try { res.end() } catch { /* ignore */ } return }
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function sendAudio(res: ServerResponse, audio: Buffer, mime: string): void {
  res.writeHead(200, {
    'content-type': mime || 'audio/mpeg',
    'content-length': String(audio.length),
    'cache-control': 'no-store',
  })
  res.end(audio)
}

function sendError(res: ServerResponse, e: unknown): void {
  if (res.headersSent) { try { res.end() } catch { /* ignore */ } return }
  if (e instanceof HttpError) return sendJson(res, e.status, { ok: false, code: e.code, error: e.message })
  if (e instanceof SettingsError) return sendJson(res, 400, { ok: false, code: 'invalid_settings', error: e.message })
  if (e instanceof ProviderRequestError) return sendJson(res, (e.code === 'model_not_prepared' || e.code === 'invalid_model_dir') ? 400 : 502, { ok: false, code: e.code || 'provider_error', error: describeProviderError(e) })
  console.warn('[dsh-voxi] request failed:', sanitizeProviderError(e))
  sendJson(res, 500, { ok: false, code: 'internal', error: 'internal error' })
}

function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    const u = new URL(origin)
    return u.host === req.headers.host
  } catch {
    return false
  }
}

function assertSameOrigin(req: IncomingMessage): void {
  if (sameOrigin(req)) return
  throw new HttpError(403, 'cross_origin', 'cross-origin request denied')
}

function assertPost(req: IncomingMessage): void {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'POST required')
  assertSameOrigin(req)
}

async function readJson(req: IncomingMessage, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  const declared = Number(req.headers['content-length'] || 0)
  if (Number.isFinite(declared) && declared > maxBytes) throw new HttpError(413, 'too_large', 'request body is too large')
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) throw new HttpError(413, 'too_large', 'request body is too large')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new HttpError(400, 'bad_json', 'invalid JSON body')
  }
}

function requireRecord(v: unknown, what = 'JSON body'): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new HttpError(400, 'bad_request', `${what} must be a JSON object`)
  return v as Record<string, unknown>
}

function cleanSessionId(v: unknown): string {
  if (typeof v !== 'string') throw new HttpError(400, 'bad_session', 'sessionId must be a string')
  const s = v.trim()
  if (!s || s.length > 200 || /[\u0000-\u001f\u007f]/.test(s)) throw new HttpError(400, 'bad_session', 'sessionId is invalid')
  return s
}

interface TtsJob {
  sessionId: string
  streamId: number
  turn: number | undefined
  epoch: number
  text: string
  seq: number
}

export function apply(ctx: HostContext): void {
  let loaded = loadSettings(settingsFilePath())
  let settings: Settings = loaded.settings
  const settingsWarning = loaded.warning ?? null
  let activeVoiceSession: string | null = null
  let speakEpoch = 0
  let streamSeq = 0
  let audioSeq = 0
  let ttsPumping = false
  const ttsQueue: TtsJob[] = []
  const ttsControllers = new Set<AbortController>()
  const sseClients = new Set<ServerResponse>()
  let sseEmptyTimer: ReturnType<typeof setTimeout> | null = null
  const turnBySession = new Map<string, number>()
  const mutedTurn = new Map<string, number | null>()
  const mutedStream = new Map<string, number>()
  const currentStreamBySession = new Map<string, number>()
  let lastTtsError = { key: '', at: 0 }

  const broadcast = (event: string, payload: unknown): void => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of sseClients) {
      try { res.write(frame) } catch { sseClients.delete(res) }
    }
  }

  const localSpeech = new LocalSpeech({ broadcast })
  ctx.effect(() => () => { localSpeech.dispose() }, 'voxi local speech')

  const persist = (next: Settings): void => {
    saveSettings(next, settingsFilePath())
    settings = next
  }

  const clearMute = (sessionId?: string): void => {
    if (sessionId) {
      mutedTurn.delete(sessionId)
      mutedStream.delete(sessionId)
    } else {
      mutedTurn.clear()
      mutedStream.clear()
    }
  }

  const isSuppressed = (sessionId: string, streamId: number, turn: number | undefined): boolean => {
    if (!mutedTurn.has(sessionId) && !mutedStream.has(sessionId)) return false
    if (mutedTurn.has(sessionId)) {
      const mt = mutedTurn.get(sessionId)
      if (mt !== null && mt !== undefined && turn !== undefined) {
        if (turn !== mt) {
          mutedTurn.delete(sessionId)
          mutedStream.delete(sessionId)
          return false
        }
        return true
      }
      if (mt !== null && mt !== undefined) {
        // Turn is currently unknown; only a stream-level suppression can apply below.
        return false
      }
    }
    const ms = mutedStream.get(sessionId)
    if (ms === undefined) return false
    if (streamId !== ms) {
      // A new stream begins: lift stream-only suppression. A turn-level mute set with a known
      // turn number is kept (handled in the first branch on subsequent calls).
      mutedStream.delete(sessionId)
      if (mutedTurn.get(sessionId) === null) mutedTurn.delete(sessionId)
      return false
    }
    return true
  }

  const suppressCurrent = (sessionId: string): void => {
    const turn = turnBySession.get(sessionId)
    if (turn !== undefined) {
      mutedTurn.set(sessionId, turn)
      mutedStream.delete(sessionId)
    } else {
      mutedTurn.set(sessionId, null)
      mutedStream.set(sessionId, currentStreamBySession.get(sessionId) ?? -1)
    }
  }

  const abortTtsRequests = (): void => {
    for (const c of ttsControllers) { try { c.abort() } catch { /* ignore */ } }
    ttsControllers.clear()
  }

  const deactivate = (): void => {
    activeVoiceSession = null
    speakEpoch += 1
    ttsQueue.length = 0
    abortTtsRequests()
    clearMute()
    broadcast('mode', { active: null })
  }

  const enqueueSpeech = (sessionId: string, streamId: number, text: string): void => {
    if (settings.behavior.readAloud === 'off') return
    const turn = turnBySession.get(sessionId)
    if (isSuppressed(sessionId, streamId, turn)) return
    if (!/[\p{L}\p{N}]/u.test(text)) return
    if (ttsQueue.length >= 60) {
      if (ttsQueue.length === 60) broadcast('tts-error', { sessionId, code: 'queue_overflow', message: '朗读队列过长，已跳过部分句子' })
      return
    }
    ttsQueue.push({ sessionId, streamId, turn, epoch: speakEpoch, text, seq: ++audioSeq })
    void pumpTtsQueue()
  }

  const pumpTtsQueue = async (): Promise<void> => {
    if (ttsPumping) return
    ttsPumping = true
    try {
      while (ttsQueue.length > 0) {
        const job = ttsQueue.shift() as TtsJob
        if (job.sessionId !== activeVoiceSession) continue
        if (job.epoch !== speakEpoch) continue
        if (isSuppressed(job.sessionId, job.streamId, job.turn)) continue
        const provider = resolveProvider(settings, 'tts')
        if (!provider || !provider.tts) {
          broadcast('tts-error', { sessionId: job.sessionId, code: 'tts_not_configured', message: '尚未配置 TTS 服务商，请在 设置 → Voxi 语音 中配置' })
          continue
        }
        const controller = new AbortController()
        ttsControllers.add(controller)
        try {
          const localTtsEngine = provider.protocol === 'local-vits' ? 'vits' : provider.protocol === 'local-melo' ? 'melo' : null
          const result = localTtsEngine
            ? await localSpeech.synthesize(job.text, { engine: localTtsEngine, voice: provider.tts.voice, speed: provider.tts.speed, modelDir: provider.tts.modelDir, signal: controller.signal })
            : await callTts(provider, job.text, { signal: controller.signal })
          if (job.sessionId !== activeVoiceSession || job.epoch !== speakEpoch) continue
          if (isSuppressed(job.sessionId, job.streamId, job.turn)) continue
          broadcast('audio', {
            sessionId: job.sessionId,
            streamId: job.streamId,
            turn: job.turn,
            seq: job.seq,
            text: job.text,
            mime: result.mime,
            audio: result.audio.toString('base64'),
            final: true,
          })
          lastTtsError = { key: '', at: 0 }
        } catch (e) {
          // Cancelled requests (barge-in/stop/toggle) and stale epochs are expected; stay quiet.
          if (controller.signal.aborted || job.sessionId !== activeVoiceSession || job.epoch !== speakEpoch) continue
          const message = describeProviderError(e)
          const key = `${job.sessionId}:${message}`
          const now = Date.now()
          if (lastTtsError.key !== key || now - lastTtsError.at > 8000) {
            lastTtsError = { key, at: now }
            broadcast('tts-error', { sessionId: job.sessionId, code: e instanceof ProviderRequestError ? (e.code || 'provider_error') : 'tts_error', message })
          }
        } finally {
          ttsControllers.delete(controller)
        }
      }
    } finally {
      ttsPumping = false
      if (ttsQueue.length > 0) void pumpTtsQueue()
    }
  }

  const tapStream = async function* (sessionId: string, inner: AsyncIterable<any>): AsyncIterable<any> {
    const streamId = ++streamSeq
    currentStreamBySession.set(sessionId, streamId)
    const segmenter = new SentenceSegmenter()
    let finishReason: unknown = null
    let failed = false
    const emit = (sentence: string): void => {
      if (!sentence.trim()) return
      enqueueSpeech(sessionId, streamId, sentence)
    }
    try {
      for await (const chunk of inner) {
        if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          for (const sentence of segmenter.feed(chunk.text)) emit(sentence)
        }
        if (chunk && chunk.type === 'finish') finishReason = chunk.reason
        yield chunk
      }
    } catch (e) {
      failed = true
      throw e
    } finally {
      const aborted = Boolean(finishReason && typeof finishReason === 'object' && (finishReason as { kind?: unknown }).kind === 'aborted')
      if (!aborted && !failed) for (const sentence of segmenter.flush()) emit(sentence)
      if (currentStreamBySession.get(sessionId) === streamId) currentStreamBySession.delete(sessionId)
    }
  }

  const route = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => unknown): void => {
    for (const base of [BASE, LEGACY_BASE]) {
      ctx.effect(() => {
        try {
          return ctx.webServer.register({
            kind: 'exact',
            path: `${base}${path}`,
            handler: (req, res) => {
              Promise.resolve()
                .then(() => handler(req, res))
                .catch((e) => sendError(res, e))
            },
          })
        } catch (e) {
          // If the pre-rename plugin is still loaded it already owns /cloud-voice; keep /voxi working.
          if (base === BASE) throw e
          console.warn(`[dsh-voxi] legacy route ${base}${path} was not registered:`, e instanceof Error ? e.message : e)
          return () => {}
        }
      })
    }
  }

  // Health information.
  route('', (req, res) => {
    sendJson(res, 200, { ok: true, name: name, version: __PKG_VERSION__, active: activeVoiceSession })
  })

  route('/config', (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'GET required')
    sendJson(res, 200, {
      ok: true,
      version: __PKG_VERSION__,
      active: activeVoiceSession,
      settings: publicSettings(settings),
      presets: PRESETS,
      warning: settingsWarning,
    })
  })

  route('/presets', (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'GET required')
    sendJson(res, 200, { ok: true, presets: PRESETS })
  })

  route('/settings', async (req, res) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      sendJson(res, 200, { ok: true, settings: publicSettings(settings) })
      return
    }
    assertPost(req)
    const body = requireRecord(await readJson(req))
    const next = mergeSettings(settings, body)
    persist(next)
    broadcast('settings', { updatedAt: Date.now() })
    sendJson(res, 200, { ok: true, settings: publicSettings(next) })
  })

  route('/toggle', async (req, res) => {
    assertPost(req)
    const body = requireRecord(await readJson(req))
    const sessionId = cleanSessionId(body.sessionId)
    const on = body.on !== false
    if (on) {
      if (activeVoiceSession !== sessionId) {
        activeVoiceSession = sessionId
        speakEpoch += 1
        ttsQueue.length = 0
        abortTtsRequests()
        clearMute(sessionId)
        broadcast('mode', { active: sessionId })
      }
    } else if (activeVoiceSession === sessionId) {
      deactivate()
    }
    sendJson(res, 200, { ok: true, active: activeVoiceSession })
  })

  route('/cancel', async (req, res) => {
    assertPost(req)
    const body = requireRecord(await readJson(req))
    const sessionId = cleanSessionId(body.sessionId)
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 40) : 'stop'
    if (activeVoiceSession !== sessionId) {
      sendJson(res, 200, { ok: true, active: activeVoiceSession, ignored: true })
      return
    }
    speakEpoch += 1
    ttsQueue.length = 0
    abortTtsRequests()
    if (reason === 'barge-in') {
      // Speaking over playback only suppresses the rest of the current text stream. If the user's
      // instruction is steered into the same turn, the next stream (new step) is spoken again.
      const current = currentStreamBySession.get(sessionId)
      mutedTurn.delete(sessionId)
      if (current !== undefined) mutedStream.set(sessionId, current)
      else mutedStream.delete(sessionId)
    } else {
      suppressCurrent(sessionId)
    }
    broadcast('stopped', { sessionId, reason })
    sendJson(res, 200, { ok: true, active: activeVoiceSession })
  })

  route('/stream', (req, res) => {
    if (req.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'GET required')
    if (sseEmptyTimer) { clearTimeout(sseEmptyTimer); sseEmptyTimer = null }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    res.write('retry: 2000\n\n')
    res.write(`event: mode\ndata: ${JSON.stringify({ active: activeVoiceSession, version: __PKG_VERSION__ })}\n\n`)
    sseClients.add(res)
    const cleanup = (): void => {
      sseClients.delete(res)
      // If the last UI tab goes away (window closed, reload), end voice mode after a grace
      // period so the host stops synthesizing replies that nobody can hear.
      if (sseClients.size === 0 && activeVoiceSession !== null && !sseEmptyTimer) {
        sseEmptyTimer = setTimeout(() => {
          sseEmptyTimer = null
          if (sseClients.size === 0 && activeVoiceSession !== null) deactivate()
        }, 15000)
        sseEmptyTimer.unref?.()
      }
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
  })

  route('/stt', async (req, res) => {
    assertPost(req)
    const body = requireRecord(await readJson(req, MAX_STT_BODY_BYTES))
    const providerId = body.providerId === undefined || body.providerId === null ? undefined : String(body.providerId)
    const provider = resolveProvider(settings, 'stt', providerId)
    if (!provider || !provider.stt) throw new HttpError(400, 'stt_not_configured', '尚未配置 STT 服务商，请在 设置 → Voxi 语音 中配置')
    if (typeof body.audioBase64 !== 'string' || !body.audioBase64) throw new HttpError(400, 'bad_audio', 'audioBase64 is required')
    let audio: Buffer
    try { audio = Buffer.from(body.audioBase64, 'base64') } catch { throw new HttpError(400, 'bad_audio', 'audioBase64 is invalid') }
    if (audio.length < 44 || audio.length > 12 * 1024 * 1024) throw new HttpError(413, 'bad_audio', 'audio must be a non-empty recording under 12 MiB')
    const mime = typeof body.mime === 'string' ? body.mime.slice(0, 60) : 'audio/wav'
    const requestedLanguage = typeof body.language === 'string' ? body.language.slice(0, 20) : ''
    const language = requestedLanguage || provider.stt.language || settings.behavior.language
    const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 1000) : undefined
    const localEngine = provider.protocol === 'local-sensevoice' ? 'sensevoice' : provider.protocol === 'local-paraformer' ? 'paraformer' : null
    const text = localEngine
      ? await localSpeech.transcribe(audio, { engine: localEngine, modelDir: provider.stt.modelDir })
      : await callStt(provider, audio, { language, mime, prompt })
    sendJson(res, 200, { ok: true, text })
  })

  route('/tts', async (req, res) => {
    assertPost(req)
    const body = requireRecord(await readJson(req, MAX_JSON_BYTES))
    const kind = 'tts' as ProviderKind
    const providerId = typeof body.providerId === 'string' && body.providerId.trim() ? body.providerId.trim() : undefined
    const provider = resolveProvider(settings, kind, providerId)
    if (!provider || !provider.tts) throw new HttpError(400, 'tts_not_configured', '尚未配置 TTS 服务商，请在 设置 → Voxi 语音 中配置')
    if (typeof body.text !== 'string' || !body.text.trim()) throw new HttpError(400, 'empty_text', 'text is required')
    const text = body.text.trim()
    if (text.length > MAX_TTS_PREVIEW_CHARS) throw new HttpError(400, 'text_too_long', `text must be <= ${MAX_TTS_PREVIEW_CHARS} characters`)
    const voice = typeof body.voice === 'string' && body.voice.trim() ? body.voice.trim().slice(0, 200) : undefined
    const localTtsEngine = provider.protocol === 'local-vits' ? 'vits' : provider.protocol === 'local-melo' ? 'melo' : null
    const result = localTtsEngine
      ? await localSpeech.synthesize(text, { engine: localTtsEngine, voice: voice || provider.tts.voice || undefined, speed: provider.tts.speed, modelDir: provider.tts.modelDir })
      : await callTts(provider, text, { voice })
    sendAudio(res, result.audio, result.mime)
  })

  route('/models', (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'GET required')
    sendJson(res, 200, {
      ok: true,
      models: localSpeech.modelStatuses(),
      voices: VITS_VOICES,
      root: localSpeech.root,
      sizes: { sensevoice: LOCAL_MODEL_SPECS.sensevoice.bytes, vits: LOCAL_MODEL_SPECS.vits.bytes },
    })
  })

  route('/models/prepare', async (req, res) => {
    assertPost(req)
    const body = requireRecord(await readJson(req))
    const engine = body.engine
    if (engine !== 'sensevoice' && engine !== 'paraformer' && engine !== 'vits' && engine !== 'melo') throw new HttpError(400, 'bad_engine', 'engine must be sensevoice, paraformer, vits or melo')
    void localSpeech.prepare(engine).catch(() => {})
    sendJson(res, 200, { ok: true, model: localSpeech.modelStatus(engine) })
  })

  // Keep the session turn number for the active turn so stop-reading/cancel can mute the rest of that turn.
  ctx.on('agent/pre-step', (payload: any, next: any) => {
    const sid = payload?.agent?.id
    if (typeof sid === 'string' && typeof payload?.turn === 'number') turnBySession.set(sid, payload.turn)
    return next()
  }, { global: true, prepend: true })

  // Lossless stream tap: only the active voice session is observed; all other streams pass straight through.
  ctx.on('llm/stream', (options: any, next: () => AsyncIterable<any>) => {
    const sid = typeof options?.sessionId === 'string' ? options.sessionId : ''
    if (!sid || sid !== activeVoiceSession || options?.purpose !== undefined || settings.behavior.readAloud === 'off') return next()
    return tapStream(sid, next())
  }, { global: true, prepend: true })

  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try { res.write(': ping\n\n') } catch { sseClients.delete(res) }
    }
  }, 15000)
  heartbeat.unref?.()
  ctx.effect(() => () => {
    clearInterval(heartbeat)
    if (sseEmptyTimer) { clearTimeout(sseEmptyTimer); sseEmptyTimer = null }
    for (const res of sseClients) { try { res.end() } catch { /* ignore */ } }
    sseClients.clear()
    ttsQueue.length = 0
    abortTtsRequests()
    localSpeech.dispose()
    activeVoiceSession = null
  })
}
