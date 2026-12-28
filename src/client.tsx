import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { TtsPlayer, VoiceRecorder, bytesToBase64 } from './client/audio.ts'
import { stripWakeWord } from './segmenter.ts'

const BASE = '/cloud-voice'

type Lang = 'zh' | 'en'
let localeService: any = null
function currentLang(): Lang {
  try {
    const active = localeService?.getSnapshot?.()?.active ?? localeService?.getLocale?.()?.active
    if (typeof active === 'string' && active) return active.toLowerCase().startsWith('zh') ? 'zh' : 'en'
  } catch { /* ignore */ }
  try {
    const docLang = typeof document !== 'undefined' ? document.documentElement.lang : ''
    const nav = typeof navigator !== 'undefined' ? navigator.language : ''
    return String(docLang || nav || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en'
  } catch { return 'en' }
}
function T(zh: string, en: string, lang?: Lang): string { return (lang ?? currentLang()) === 'zh' ? zh : en }
function useLang(): Lang {
  const [lang, setLang] = useState<Lang>(() => currentLang())
  useEffect(() => {
    const loc = localeService
    if (!loc || typeof loc.subscribe !== 'function') return
    const off = loc.subscribe(() => setLang(currentLang()))
    return typeof off === 'function' ? off : undefined
  }, [])
  return lang
}

async function fetchJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, { credentials: 'same-origin', ...init, headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.headers || {}) } })
  const ct = res.headers.get('content-type') || ''
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : await res.text().catch(() => '')
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && (data.error || data.code)) ? String(data.error || data.code) : (typeof data === 'string' && data ? data.slice(0, 200) : `HTTP ${res.status}`)
    throw new Error(msg)
  }
  return data
}
function postJson(path: string, body: unknown): Promise<any> {
  return fetchJson(`${BASE}${path}`, { method: 'POST', body: JSON.stringify(body) })
}

interface InputActionsLike {
  setDraft?: (text: string) => void
  submit?: () => void
  captureInsertion?: () => any
  insertText?: (text: string, span: any) => boolean
}

type Phase = 'idle' | 'listening' | 'hearing' | 'transcribing' | 'thinking' | 'speaking' | 'error'
interface VoiceUi {
  active: boolean
  activeSessionId: string | null
  phase: Phase
  partial: string
  caption: string
  userText: string
  error: string
  notice: string
  playing: boolean
  running: boolean
  capturing: boolean
  transcribing: boolean
  sseDown: boolean
  serverActive: string | null
}

interface VoiceControls {
  stopVoice: () => void
  stopReading: () => void
  cancelTask: () => void
}

class VoiceBus {
  ui: VoiceUi = {
    active: false, activeSessionId: null, phase: 'idle', partial: '', caption: '', userText: '',
    error: '', notice: '', playing: false, running: false, capturing: false, transcribing: false,
    sseDown: false, serverActive: null,
  }
  player: TtsPlayer
  controls: VoiceControls | null = null
  private listeners = new Set<() => void>()
  private sse: EventSource | null = null
  private ownerLost: (() => void) | null = null
  private audioChain: Promise<void> = Promise.resolve()
  constructor() {
    this.player = new TtsPlayer({
      onPlayingChange: (playing) => { this.setUi({ playing }) },
      onCaption: (text) => { this.setUi({ caption: text }) },
      onError: (message) => { this.setUi({ error: message }) },
    })
  }
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getSnapshot = (): VoiceUi => this.ui
  setOwnerLostHandler(fn: (() => void) | null): void { this.ownerLost = fn }
  setUi = (patch: Partial<VoiceUi>): void => { this.ui = { ...this.ui, ...patch }; for (const fn of this.listeners) fn() }
  ensureSse(): void {
    if (this.sse || typeof EventSource === 'undefined') return
    const es = new EventSource(`${BASE}/stream`)
    this.sse = es
    es.onopen = (): void => { this.setUi({ sseDown: false }) }
    es.onerror = (): void => { this.setUi({ sseDown: true }) }
    es.addEventListener('mode', (ev) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        const active = typeof d.active === 'string' ? d.active : null
        this.setUi({ serverActive: active })
        const mine = this.ui.activeSessionId
        if (this.ui.active && mine && active !== mine) {
          // Another tab claimed voice mode, or the host ended it: release this tab's microphone.
          try { this.ownerLost?.() } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    })
    es.addEventListener('audio', (ev) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        const ui = this.ui
        if (!ui.active || !ui.activeSessionId || d.sessionId !== ui.activeSessionId) return
        if (typeof d.audio === 'string' && d.audio) {
          const audio = d.audio
          const text = typeof d.text === 'string' ? d.text : ''
          this.audioChain = this.audioChain.then(() => this.player.enqueueBase64(audio, text)).catch(() => {})
        }
      } catch { /* ignore */ }
    })
    es.addEventListener('stopped', (ev) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (this.ui.activeSessionId && d.sessionId === this.ui.activeSessionId) {
          this.player.stop()
          this.setUi({ caption: '', notice: T('已停止朗读', 'Playback stopped') })
        }
      } catch { /* ignore */ }
    })
    es.addEventListener('tts-error', (ev) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (!this.ui.activeSessionId || d.sessionId === this.ui.activeSessionId) this.setUi({ error: String(d.message || T('语音合成失败', 'Speech synthesis failed')) })
      } catch { /* ignore */ }
    })
    es.addEventListener('settings', () => { /* settings are refetched when needed */ })
  }
  closeSse(): void {
    try { this.sse?.close() } catch { /* ignore */ }
    this.sse = null
  }
  dispose(): void { this.closeSse(); this.player.stop() }
}
const bus = new VoiceBus()

function useVoiceUi(): VoiceUi { return useSyncExternalStore(bus.subscribe, bus.getSnapshot) }

const CSS = `
.dshcv-mic{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#8b949e);cursor:pointer;flex:0 0 auto;transition:background .15s,color .15s}
.dshcv-mic:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(139,148,158,.14))}
.dshcv-mic:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#58a6ff);outline-offset:-2px}
.dshcv-mic[data-active='true']{color:var(--dsw-alias-state-success-primary,#2ea043);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 13%,transparent)}
.dshcv-mic[data-speaking='true']{color:var(--dsw-alias-state-business-primary,#58a6ff);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 13%,transparent);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 10%,transparent)}
.dshcv-mic[data-active='true']:hover{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 20%,transparent)}
.dshcv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:8px 12px;margin:0 0 6px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:10px;background:var(--dsw-alias-bg-layer-2,#161b22);color:var(--dsw-alias-label-secondary,#8b949e);font-size:12px;line-height:1.5}
.dshcv-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#2ea043);flex:0 0 auto;animation:dshcv-pulse 1.4s ease-in-out infinite}
.dshcv-dot[data-phase='speaking'],.dshcv-dot[data-phase='thinking']{background:var(--dsw-alias-state-business-primary,#58a6ff)}
.dshcv-dot[data-phase='error']{background:var(--dsw-alias-state-error-primary,#f85149)}
@keyframes dshcv-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.dshcv-phase{font-weight:600;color:var(--dsw-alias-label-primary,#e6edf3);white-space:nowrap}
.dshcv-caption{flex:1 1 180px;min-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-msg{flex:1 1 100%;word-break:break-word;color:var(--dsw-alias-label-secondary,#8b949e)}
.dshcv-err{color:var(--dsw-alias-state-error-primary,#f85149)}
.dshcv-warn{color:var(--dsw-alias-state-warn-primary,#d29922)}
.dshcv-btn{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,#e6edf3);font-size:12px;cursor:pointer;white-space:nowrap}
.dshcv-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(139,148,158,.14))}
.dshcv-btn:disabled{opacity:.45;cursor:not-allowed}
.dshcv-btn-primary{border-color:var(--dsw-alias-state-business-primary,#58a6ff);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 16%,transparent);color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-card{border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:10px;padding:12px;margin:10px 0;background:var(--dsw-alias-bg-layer-2,#161b22)}
.dshcv-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end}
.dshcv-field{display:flex;flex-direction:column;gap:4px;flex:1 1 180px;min-width:140px}
.dshcv-field label{font-size:12px;color:var(--dsw-alias-label-secondary,#8b949e)}
.dshcv-input,.dshcv-select{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:7px;background:var(--dsw-alias-bg-layer-3,#21262d);color:var(--dsw-alias-label-primary,#e6edf3);font-size:12px;font-family:inherit}
.dshcv-input:focus,.dshcv-select:focus{outline:1px solid var(--dsw-alias-state-business-primary,#58a6ff);outline-offset:-1px}
.dshcv-section-title{font-size:14px;font-weight:600;margin:14px 0 4px;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-hint{font-size:12px;color:var(--dsw-alias-label-tertiary,#8b949e);margin:2px 0 6px}
.dshcv-checks{display:flex;flex-wrap:wrap;gap:12px 18px;align-items:center}
.dshcv-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-primary,#e6edf3);cursor:pointer}
.dshcv-tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:11px;border:1px solid var(--dsw-alias-border-l2,#30363d);color:var(--dsw-alias-label-secondary,#8b949e)}
.dshcv-adv{font-size:12px;color:var(--dsw-alias-label-secondary,#8b949e);margin-top:6px}
.dshcv-adv summary{cursor:pointer}
.dshcv-model-box{margin-top:8px;padding:10px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:8px;background:var(--dsw-alias-bg-layer-3,#21262d)}
.dshcv-model-line{font-size:12px;color:var(--dsw-alias-label-secondary,#8b949e);margin-bottom:6px;display:flex;gap:6px;flex-wrap:wrap}
.dshcv-progress{height:6px;border-radius:99px;background:var(--dsw-alias-border-l2,#30363d);overflow:hidden}
.dshcv-progress-fill{height:100%;border-radius:99px;background:var(--dsw-alias-state-business-primary,#58a6ff);transition:width .2s linear}
.dshcv-savebar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;position:sticky;bottom:0;padding:10px 0 2px;background:var(--dsw-alias-bg-layer-1,transparent)}
`

function MicIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
    </svg>
  )
}

interface VoiceSlotProps {
  sessionId?: string
  useSession?: <T>(sel: (s: any) => T) => T
  useInput?: <T>(sel: (s: any) => T) => T
  inputActions?: InputActionsLike
}

function errorMessage(e: unknown): string {
  const name = (e as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return T('没有麦克风权限（或页面不是安全来源）。请在浏览器地址栏允许麦克风后重试。', 'Microphone permission denied (or the page is not a secure context). Allow microphone access and try again.')
  if (name === 'NotFoundError' || name === 'NotReadableError') return T('找不到可用的麦克风，或麦克风被其他应用占用。', 'No usable microphone found, or it is busy in another app.')
  if (e instanceof Error && e.message) return e.message
  const s = String(e ?? '')
  return s || T('操作失败', 'Operation failed')
}

const noopSelect = (sel: (s: any) => any): any => sel(undefined)
let clientCtx: any = null

export function MicButton(props: VoiceSlotProps): React.ReactElement {
  const lang = useLang()
  const ui = useVoiceUi()
  const { sessionId, useSession, useInput, inputActions } = props
  const useSessionHook = useSession ?? noopSelect
  const useInputHook = useInput ?? noopSelect
  const running = useSessionHook((s: any) => s?.running === true) === true
  const draft = useInputHook((s: any) => (typeof s?.draft === 'string' ? s.draft : '')) as string
  const inputPhase = useInputHook((s: any) => s?.phase) as string | undefined
  const [capturing, setCapturing] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)

  const activeRef = useRef(false)
  const startingRef = useRef(false)
  const sessionIdRef = useRef<string | undefined>(sessionId)
  const runningRef = useRef(false)
  const draftRef = useRef('')
  const phaseRef = useRef<string | undefined>(undefined)
  const inputActionsRef = useRef<InputActionsLike | undefined>(undefined)
  const behaviorRef = useRef<any>({})
  const recorderRef = useRef<VoiceRecorder | null>(null)
  const utteranceChainRef = useRef<Promise<void>>(Promise.resolve())
  const stopReadingRef = useRef<() => void>(() => {})
  const cancelTaskRef = useRef<() => Promise<void>>(async () => {})
  const stopVoiceRef = useRef<() => Promise<void>>(async () => {})
  const partialRef = useRef<(wav: Uint8Array) => Promise<void>>(async () => {})
  const bargeRef = useRef<() => void>(() => {})
  const queueUtteranceRef = useRef<(wav: Uint8Array) => void>(() => {})
  const deliverRef = useRef<(text: string) => Promise<void>>(async () => {})

  sessionIdRef.current = sessionId
  runningRef.current = running
  draftRef.current = draft
  phaseRef.current = inputPhase
  inputActionsRef.current = inputActions

  const transcribing = pendingCount > 0
  const phase: Phase = !ui.active
    ? 'idle'
    : ui.playing
      ? 'speaking'
      : transcribing
        ? 'transcribing'
        : running
          ? 'thinking'
          : capturing
            ? 'hearing'
            : 'listening'

  const activeHere = ui.active && (!ui.activeSessionId || ui.activeSessionId === sessionId)
  useEffect(() => {
    // Multiple session views can be mounted at once; only the instance owning the active
    // voice session (or any instance while voice mode is off) updates the shared status.
    if (!ui.active || ui.activeSessionId === sessionId) bus.setUi({ running, capturing, transcribing, phase })
  }, [running, capturing, transcribing, phase, ui.active, ui.activeSessionId, sessionId])

  const stopReading = (): void => {
    bus.player.stop()
    const sid = sessionIdRef.current
    if (sid) void postJson('/cancel', { sessionId: sid, reason: 'stop-reading' }).catch(() => {})
  }
  stopReadingRef.current = stopReading

  const cancelTask = async (): Promise<void> => {
    const sid = sessionIdRef.current
    stopReading()
    const session = sid ? clientCtx?.sessions?.binding?.(sid)?.session : null
    if (runningRef.current && session?.cancel) {
      try { await session.cancel() } catch { /* ignore */ }
    }
  }
  cancelTaskRef.current = cancelTask

  const stopVoice = async (): Promise<void> => {
    const wasActive = activeRef.current
    activeRef.current = false
    const sid = sessionIdRef.current
    try { recorderRef.current?.stop() } catch { /* ignore */ }
    recorderRef.current = null
    bus.player.stop()
    setCapturing(false)
    setPendingCount(0)
    if (wasActive && sid) {
      try { await postJson('/toggle', { sessionId: sid, on: false }) } catch { /* ignore */ }
    }
    bus.setUi({ active: false, activeSessionId: null, phase: 'idle', partial: '', caption: '', userText: '', error: '', notice: '', playing: false, capturing: false, transcribing: false })
  }
  stopVoiceRef.current = stopVoice

  const partial = async (wav: Uint8Array): Promise<void> => {
    if (!activeRef.current) return
    try {
      const res = await postJson('/stt', { audioBase64: bytesToBase64(wav), mime: 'audio/wav' })
      const text = typeof res?.text === 'string' ? res.text.trim() : ''
      if (activeRef.current && text) bus.setUi({ partial: text })
    } catch { /* partial preview failures are non-fatal */ }
  }
  partialRef.current = partial

  const handleBargeIn = (): void => {
    // Barge-in stops playback immediately. The turn is steered/cancelled later, only after the
    // spoken instruction has been transcribed and matched (so "停止朗读" never cancels a task).
    bus.player.stop()
    const sid = sessionIdRef.current
    if (sid) void postJson('/cancel', { sessionId: sid, reason: 'barge-in' }).catch(() => {})
    bus.setUi({ notice: T('已停止朗读，请继续说…', 'Playback stopped — keep talking…'), caption: '' })
  }
  bargeRef.current = handleBargeIn

  const deliver = async (textRaw: string): Promise<void> => {
    let text = textRaw.trim()
    if (!text) return
    const behavior = behaviorRef.current || {}
    const wake = typeof behavior.wakeWord === 'string' ? behavior.wakeWord.trim() : ''
    if (wake) {
      const w = stripWakeWord(text, wake)
      if (!w.matched) { bus.setUi({ notice: T(`未听到唤醒词「${wake}」`, `Wake word "${wake}" not heard`) }); return }
      text = w.rest
      if (!text) { bus.setUi({ notice: T('我在，请说…', 'Listening…') }); return }
    }
    if (behavior.voiceCommands !== false) {
      const norm = text.toLowerCase().replace(/[\s,，。.!！?？、]/g, '')
      const stopSpeech = ['停止朗读', '别读了', '别说了', 'stopreading', 'stopspeaking', 'shutup']
      const stopTask = ['停止任务', '取消任务', '停止操作', '停下', '停止', '取消', 'stoptask', 'stop', 'cancel']
      if (stopSpeech.includes(norm)) { stopReadingRef.current(); return }
      if (stopTask.includes(norm)) { void cancelTaskRef.current(); return }
    }
    bus.setUi({ caption: '', error: '', partial: '', userText: text })
    const actions = inputActionsRef.current
    if (behavior.autoSend === false) {
      const cur = (draftRef.current || '').trim()
      try {
        actions?.setDraft?.(cur ? `${cur} ${text}` : text)
        bus.setUi({ notice: T('已写入输入框，请按回车发送', 'Inserted into the composer — press Enter to send') })
      } catch (e) { bus.setUi({ error: errorMessage(e) }) }
      return
    }
    const sid = sessionIdRef.current
    if (!sid) { bus.setUi({ error: T('未找到当前会话', 'No active session') }); return }
    const session = clientCtx?.sessions?.binding?.(sid)?.session
    const interruptMode = behavior.interruptMode === 'cancel' || behavior.interruptMode === 'queue' ? behavior.interruptMode : 'steer'
    const wasRunning = runningRef.current
    let mode: 'steer' | 'queue' = 'queue'
    if (wasRunning) {
      if (interruptMode === 'steer') mode = 'steer'
      else if (interruptMode === 'cancel') {
        try { await session?.cancel?.() } catch { /* ignore */ }
        mode = 'queue'
      }
    }
    try {
      if (session && typeof session.prompt === 'function') {
        let res = await session.prompt([{ type: 'text', text }], mode)
        if ((!res || res.ok !== true) && mode === 'steer') {
          // Only retry when the host explicitly says the running turn no longer accepts steering;
          // a transport/timeout failure could have been accepted already, so do not risk duplicate sends.
          const code = String(res?.error?.code || '')
          if (/steer[-_]unavailable|not[-_]running|no[-_]running|not[-_]steerable/i.test(code)) {
            res = await session.prompt([{ type: 'text', text }], 'queue')
          }
        }
        if (res && res.ok === true) {
          bus.setUi({ notice: mode === 'steer' ? T('已插话，正在调整…', 'Steered the running turn') : '' })
          return
        }
        throw new Error(res?.error?.message || res?.error?.code || T('发送失败', 'Send failed'))
      }
      if (!actions?.setDraft || !actions?.submit) throw new Error(T('当前界面无法发送消息', 'Composer unavailable'))
      actions.setDraft(text)
      await new Promise<void>((r) => setTimeout(r, 40))
      actions.submit()
    } catch (e) {
      bus.setUi({ error: errorMessage(e) })
      try { actions?.setDraft?.(text) } catch { /* ignore */ }
    }
  }
  deliverRef.current = deliver

  const queueUtterance = (wav: Uint8Array): void => {
    const run = async (): Promise<void> => {
      if (!activeRef.current) return
      setPendingCount((n) => n + 1)
      try {
        const res = await postJson('/stt', { audioBase64: bytesToBase64(wav), mime: 'audio/wav' })
        if (!activeRef.current) return
        bus.setUi({ partial: '' })
        const text = typeof res?.text === 'string' ? res.text.trim() : ''
        if (text) await deliverRef.current(text)
      } catch (e) {
        if (activeRef.current) bus.setUi({ error: errorMessage(e) })
      } finally {
        setPendingCount((n) => Math.max(0, n - 1))
      }
    }
    utteranceChainRef.current = utteranceChainRef.current.then(run, run)
  }
  queueUtteranceRef.current = queueUtterance

  const startVoice = async (): Promise<void> => {
    if (startingRef.current || activeRef.current) return
    const sid = sessionIdRef.current
    if (!sid) { bus.setUi({ error: T('请先打开一个会话', 'Open a session first') }); return }
    startingRef.current = true
    try {
      bus.setUi({ error: '', notice: '' })
      const cfg = await fetchJson(`${BASE}/config`)
      const st = cfg?.settings || {}
      const behavior = st.behavior || {}
      if (!st.sttProviderId) throw new Error(T('请先在 设置 → 云语音 中配置 STT 服务商', 'Configure an STT provider in Settings → Cloud Voice first'))
      behaviorRef.current = behavior
      const recorder = new VoiceRecorder({
        silenceMs: Number(behavior.silenceMs) || 1000,
        minSpeechMs: Number(behavior.minSpeechMs) || 260,
        maxUtteranceMs: Number(behavior.maxUtteranceMs) || 30000,
        bargeInMode: behavior.bargeInMode === 'manual' || behavior.bargeInMode === 'off' ? behavior.bargeInMode : 'auto',
        partialPreview: behavior.partialPreview === true,
        isPlaying: () => bus.player.isPlaying(),
      }, {
        onCapturing: (c) => { setCapturing(c) },
        onUtterance: (wav) => { queueUtteranceRef.current(wav) },
        onPartial: (wav) => partialRef.current(wav),
        onBargeIn: () => bargeRef.current(),
        onError: (m) => bus.setUi({ error: m }),
        onTrackEnded: () => {
          void stopVoiceRef.current().then(() => bus.setUi({ error: T('麦克风连接已断开，请检查设备后重试。', 'Microphone disconnected. Check the device and try again.') }))
        },
      })
      await recorder.start()
      recorderRef.current = recorder
      try {
        bus.ensureSse()
        bus.player.warm()
        await postJson('/toggle', { sessionId: sid, on: true })
      } catch (e) {
        recorder.stop()
        recorderRef.current = null
        throw e
      }
      activeRef.current = true
      bus.setUi({
        active: true,
        activeSessionId: sid,
        error: '',
        notice: st.ttsProviderId ? '' : T('尚未配置 TTS 服务商：只能语音输入，不会朗读回复', 'No TTS provider configured: voice input only'),
        caption: '', partial: '', userText: '', playing: false,
      })
    } catch (e) {
      bus.setUi({ error: errorMessage(e) })
      setCapturing(false)
    } finally {
      startingRef.current = false
    }
  }

  useEffect(() => {
    bus.controls = {
      stopVoice: () => { void stopVoiceRef.current() },
      stopReading: () => stopReadingRef.current(),
      cancelTask: () => { void cancelTaskRef.current() },
    }
    bus.setOwnerLostHandler(() => { if (activeRef.current) void stopVoiceRef.current() })
    return () => {
      if (bus.controls) bus.controls = null
      bus.setOwnerLostHandler(null)
    }
  }, [])

  useEffect(() => {
    return () => { void stopVoiceRef.current() }
  }, [])

  useEffect(() => {
    if (activeRef.current && sessionIdRef.current !== sessionId) void stopVoiceRef.current()
  }, [sessionId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !activeRef.current) return
      if (bus.player.isPlaying()) stopReadingRef.current()
      else void stopVoiceRef.current()
    }
    window.addEventListener('keydown', onKey)
    const onGesture = (): void => {
      bus.player.warm()
      recorderRef.current?.resume()
    }
    document.addEventListener('pointerdown', onGesture, { passive: true })
    document.addEventListener('keydown', onGesture, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onGesture)
      document.removeEventListener('keydown', onGesture)
    }
  }, [])

  const label = activeHere
    ? T('云语音对话进行中，点击结束', 'Cloud voice is active — click to end')
    : ui.active
      ? T('云语音正在另一个会话中进行，点击结束它', 'Cloud voice is active in another session — click to end it')
      : T('开始云语音对话', 'Start cloud voice chat')
  return (
    <>
      <style>{CSS}</style>
      <button
        type="button"
        className="dshcv-mic"
        data-active={activeHere ? 'true' : 'false'}
        data-speaking={activeHere && ui.playing ? 'true' : 'false'}
        aria-pressed={activeHere}
        aria-label={label}
        title={label}
        onClick={() => {
          if (activeHere) void stopVoiceRef.current()
          else if (ui.active) bus.controls?.stopVoice()
          else void startVoice()
        }}
      >
        <MicIcon />
      </button>
    </>
  )
}

export function VoiceStatusBar({ sessionId }: { sessionId?: string }): React.ReactElement | null {
  const lang = useLang()
  const ui = useVoiceUi()
  if (!ui.active && !ui.error && !ui.notice) return null
  if (ui.active && ui.activeSessionId && sessionId && ui.activeSessionId !== sessionId) return null
  const phaseLabel = ({
    idle: '',
    listening: T('正在聆听…', 'Listening…', lang),
    hearing: T('正在听你说…', 'Hearing you…', lang),
    transcribing: T('正在识别…', 'Transcribing…', lang),
    thinking: T('正在思考 / 执行…', 'Thinking / working…', lang),
    speaking: T('正在朗读…', 'Speaking…', lang),
    error: T('出错了', 'Error', lang),
  } as Record<Phase, string>)[ui.phase]
  return (
    <>
      <style>{CSS}</style>
      <div className="dshcv-bar" role="status" aria-live="polite">
        {ui.active && <span className="dshcv-dot" data-phase={ui.phase} />}
        <span className="dshcv-phase">{ui.active ? phaseLabel : T('云语音', 'Cloud voice', lang)}</span>
        {ui.active && ui.playing && <span className="dshcv-hint" style={{ margin: 0 }}>{T('可直接开口打断', 'Speak to interrupt', lang)}</span>}
        {ui.active && ui.caption && <span className="dshcv-caption" title={ui.caption}>🔊 {ui.caption}</span>}
        {ui.active && ui.partial && <span className="dshcv-caption">{ui.partial}</span>}
        {ui.active && ui.userText && <span className="dshcv-caption" title={ui.userText}>{T('你：', 'You: ', lang)}{ui.userText}</span>}
        <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px', marginLeft: 'auto' }}>
          {ui.active && ui.playing && <button type="button" className="dshcv-btn" onClick={() => bus.controls?.stopReading()}>{T('停止朗读', 'Stop speaking', lang)}</button>}
          {ui.active && ui.running && <button type="button" className="dshcv-btn" onClick={() => bus.controls?.cancelTask()}>{T('停止任务', 'Stop task', lang)}</button>}
          {ui.active && <button type="button" className="dshcv-btn" onClick={() => bus.controls?.stopVoice()}>{T('结束语音', 'End voice', lang)}</button>}
          {!ui.active && <button type="button" className="dshcv-btn" onClick={() => bus.setUi({ error: '', notice: '' })}>{T('关闭提示', 'Dismiss', lang)}</button>}
        </span>
        {ui.notice && <span className="dshcv-msg">{ui.notice}</span>}
        {ui.error && <span className="dshcv-msg dshcv-err" role="alert">{ui.error}</span>}
        {ui.sseDown && <span className="dshcv-msg dshcv-warn">{T('与宿主的实时连接已断开，正在重连…', 'Live connection lost — reconnecting…', lang)}</span>}
      </div>
    </>
  )
}

function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)) as T }

interface ProviderPresetLike {
  id: string; name: string; protocol: string; description?: string; docsUrl?: string
  stt?: Record<string, any>; tts?: Record<string, any>
}

export function VoiceSettingsView(): React.ReactElement {
  const lang = useLang()
  const [config, setConfig] = useState<any>(null)
  const [draft, setDraft] = useState<any>(null)
  const [presets, setPresets] = useState<ProviderPresetLike[]>([])
  const [newKeys, setNewKeys] = useState<Record<string, string>>({})
  const [clearKeys, setClearKeys] = useState<Set<string>>(new Set())
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testText, setTestText] = useState('你好，我是你的云语音助手。')
  const [modelInfo, setModelInfo] = useState<{ models: any[]; voices: any[] }>({ models: [], voices: [] })

  const load = useCallback(async (): Promise<void> => {
    try {
      const cfg = await fetchJson(`${BASE}/config`)
      setConfig(cfg)
      setPresets(Array.isArray(cfg?.presets) ? cfg.presets : [])
      setDraft(clone(cfg?.settings || { version: 1, providers: [], sttProviderId: '', ttsProviderId: '', behavior: {} }))
      setNewKeys({})
      setClearKeys(new Set())
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) })
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const loadModels = useCallback(async (): Promise<void> => {
    try {
      const info = await fetchJson(`${BASE}/models`)
      setModelInfo({ models: Array.isArray(info?.models) ? info.models : [], voices: Array.isArray(info?.voices) ? info.voices : [] })
    } catch { /* host without local model support */ }
  }, [])
  useEffect(() => { void loadModels() }, [loadModels])
  const modelsBusy = modelInfo.models.some((m: any) => m.phase === 'checking' || m.phase === 'downloading' || m.phase === 'verifying')
  useEffect(() => {
    if (!modelsBusy) return
    const timer = setInterval(() => { void loadModels() }, 1000)
    return () => clearInterval(timer)
  }, [modelsBusy, loadModels])

  const providers: any[] = Array.isArray(draft?.providers) ? draft.providers : []
  const updateDraft = (fn: (prev: any) => any): void => setDraft((prev: any) => (prev ? fn(prev) : prev))
  const patchBehavior = (key: string, value: unknown): void => updateDraft((prev) => ({ ...prev, behavior: { ...prev.behavior, [key]: value } }))
  const updateEndpoint = (id: string, kind: 'stt' | 'tts', key: string, value: unknown): void => updateDraft((prev) => ({
    ...prev,
    providers: prev.providers.map((p: any) => p.id === id && p[kind] ? { ...p, [kind]: { ...p[kind], [key]: value } } : p),
  }))
  const updateProviderName = (id: string, name: string): void => updateDraft((prev) => ({
    ...prev, providers: prev.providers.map((p: any) => (p.id === id ? { ...p, name } : p)),
  }))

  const makeProvider = (preset: ProviderPresetLike): any => ({
    id: preset.id,
    name: preset.name,
    protocol: preset.protocol || 'openai',
    stt: preset.stt ? { ...preset.stt, apiKeyHeader: preset.stt.apiKeyHeader || 'Authorization', apiKeyPrefix: preset.stt.apiKeyPrefix ?? 'Bearer ', hasKey: false } : null,
    tts: preset.tts ? { ...preset.tts, apiKeyHeader: preset.tts.apiKeyHeader || 'Authorization', apiKeyPrefix: preset.tts.apiKeyPrefix ?? 'Bearer ', responseFormat: preset.tts.responseFormat || 'mp3', hasKey: false } : null,
  })

  const addProvider = (preset: ProviderPresetLike): void => {
    updateDraft((prev) => {
      if (prev.providers.some((p: any) => p.id === preset.id)) return prev
      const provider = makeProvider(preset)
      return {
        ...prev,
        providers: [...prev.providers, provider],
        sttProviderId: prev.sttProviderId || (provider.stt ? provider.id : ''),
        ttsProviderId: prev.ttsProviderId || (provider.tts ? provider.id : ''),
      }
    })
    setStatus({ kind: 'info', text: T(`已加入 ${preset.name}：填写 API Key 后点击保存`, `Added ${preset.name}: fill in the API key and save`, lang) })
  }

  const addCustom = (): void => {
    let n = 1
    while (providers.some((p: any) => p.id === `custom-${n}`)) n += 1
    const id = `custom-${n}`
    updateDraft((prev) => ({
      ...prev,
      providers: [...prev.providers, {
        id, name: T('自定义服务商', 'Custom provider', lang), protocol: 'openai',
        stt: { baseUrl: '', path: '/audio/transcriptions', model: '', language: 'zh', apiKeyHeader: 'Authorization', apiKeyPrefix: 'Bearer ', hasKey: false },
        tts: { baseUrl: '', path: '/audio/speech', model: '', voice: '', responseFormat: 'mp3', apiKeyHeader: 'Authorization', apiKeyPrefix: 'Bearer ', hasKey: false },
      }],
    }))
  }

  const removeProvider = (id: string): void => {
    updateDraft((prev) => ({
      ...prev,
      providers: prev.providers.filter((p: any) => p.id !== id),
      sttProviderId: prev.sttProviderId === id ? '' : prev.sttProviderId,
      ttsProviderId: prev.ttsProviderId === id ? '' : prev.ttsProviderId,
    }))
    setNewKeys((prev) => { const next = { ...prev }; delete next[`${id}:stt`]; delete next[`${id}:tts`]; return next })
    setClearKeys((prev) => { const next = new Set(prev); next.delete(`${id}:stt`); next.delete(`${id}:tts`); return next })
  }

  const toggleClear = (key: string, on: boolean): void => setClearKeys((prev) => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next })

  const save = async (): Promise<void> => {
    if (!draft) return
    setSaving(true)
    setStatus(null)
    try {
      const payloadProviders = providers.map((p) => {
        const cleanEndpoint = (ep: any, kind: 'stt' | 'tts'): any => {
          if (!ep) return null
          const { hasKey: _hasKey, apiKey: _oldKey, ...rest } = ep
          const typed = newKeys[`${p.id}:${kind}`]
          if (typeof typed === 'string' && typed.trim()) rest.apiKey = typed.trim()
          return rest
        }
        return { id: p.id, name: p.name, protocol: p.protocol, stt: cleanEndpoint(p.stt, 'stt'), tts: cleanEndpoint(p.tts, 'tts') }
      })
      const payload: any = {
        providers: payloadProviders,
        sttProviderId: draft.sttProviderId || '',
        ttsProviderId: draft.ttsProviderId || '',
        behavior: draft.behavior || {},
      }
      if (clearKeys.size > 0) {
        payload.clearKeys = Array.from(clearKeys).map((s) => {
          const i = s.lastIndexOf(':')
          return { providerId: s.slice(0, i), kind: s.slice(i + 1) }
        })
      }
      const res = await postJson('/settings', payload)
      const next = res?.settings || draft
      setConfig((c: any) => (c ? { ...c, settings: next } : c))
      setDraft(clone(next))
      setNewKeys({})
      setClearKeys(new Set())
      setStatus({ kind: 'ok', text: T('已保存', 'Saved', lang) })
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) })
    } finally {
      setSaving(false)
    }
  }

  const testTts = async (): Promise<void> => {
    setTesting(true)
    setStatus(null)
    try {
      const res = await fetch(`${BASE}/tts`, {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: testText.trim() || '你好，这是一段语音测试。' }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error || `HTTP ${res.status}`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      const revoke = (): void => { try { URL.revokeObjectURL(url) } catch { /* ignore */ } }
      audio.onended = revoke
      audio.onerror = revoke
      await audio.play()
      setStatus({ kind: 'ok', text: T('正在试听（使用已保存的 TTS 配置）', 'Playing preview (saved TTS settings)', lang) })
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) })
    } finally {
      setTesting(false)
    }
  }

  const prepareModel = async (engine: string): Promise<void> => {
    try {
      const res = await postJson('/models/prepare', { engine })
      if (res?.model) setModelInfo((prev) => ({ ...prev, models: prev.models.map((m: any) => (m.engine === engine ? res.model : m)) }))
      const label = engine === 'sensevoice' ? T('SenseVoice 高精度识别', 'SenseVoice (high accuracy)', lang) : engine === 'paraformer' ? T('Paraformer 轻量识别', 'Paraformer (lightweight)', lang) : engine === 'melo' ? T('MeloTTS 轻量中英朗读', 'MeloTTS (lightweight zh/en)', lang) : T('VITS 多音色中文朗读', 'VITS Chinese TTS', lang)
      setStatus({ kind: 'info', text: T(`开始下载本地模型（${label}）…`, `Downloading local model (${label})…`, lang) })
      void loadModels()
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) })
    }
  }

  const renderEndpoint = (p: any, kind: 'stt' | 'tts'): React.ReactNode => {
    const ep = p[kind]
    if (!ep) return null
    const localEngine = p.protocol === 'local-sensevoice' ? 'sensevoice' : p.protocol === 'local-paraformer' ? 'paraformer' : p.protocol === 'local-vits' ? 'vits' : p.protocol === 'local-melo' ? 'melo' : null
    if (localEngine) {
      const model = modelInfo.models.find((m: any) => m.engine === localEngine)
      const installed = Boolean(model?.installed)
      const customDir = typeof ep.modelDir === 'string' ? ep.modelDir.trim() : ''
      const phase = String(model?.phase || 'idle')
      const totalBytes = Number(model?.totalBytes || 0)
      const pct = totalBytes > 0 ? Math.min(100, Math.round((Number(model?.completedBytes || 0) / totalBytes) * 100)) : 0
      const busy = phase === 'checking' || phase === 'downloading' || phase === 'verifying'
      const totalMB = Math.round(totalBytes / 1024 / 1024)
      return (
        <div key={kind} style={{ marginTop: 12 }}>
          <div className="dshcv-section-title" style={{ marginTop: 4 }}>
            {kind === 'stt'
              ? (p.protocol === 'local-paraformer' ? T('内置本地语音识别（Paraformer 轻量）', 'Built-in local STT (Paraformer, lightweight)', lang) : T('内置本地语音识别（SenseVoice 高精度）', 'Built-in local STT (SenseVoice, high accuracy)', lang))
              : (p.protocol === 'local-melo' ? T('内置本地语音合成（MeloTTS 轻量中英）', 'Built-in local TTS (MeloTTS, lightweight zh/en)', lang) : T('内置本地语音合成（VITS 多音色）', 'Built-in local TTS (VITS, multiple voices)', lang))}
            {' '}<span className="dshcv-tag">{customDir ? T('使用自定义模型目录', 'Custom model directory', lang) : installed ? T('模型已就绪', 'Model ready', lang) : T('需要下载模型（可选）', 'Download optional', lang)}</span>
          </div>
          <div className="dshcv-hint">{model?.description || T('本地模型首次使用前需要下载。', 'The local model must be downloaded before first use.', lang)}</div>
          <div className="dshcv-row">
            <div className="dshcv-field">
              <label>{T('模型', 'Model', lang)}</label>
              <input className="dshcv-input" value={ep.model || ''} disabled />
            </div>
            {kind === 'stt' ? (
              <div className="dshcv-field">
                <label>{T('识别语言', 'Language', lang)}</label>
                <input className="dshcv-input" value={p.protocol === 'local-paraformer' ? T('中文为主（轻量模型）', 'Chinese (lightweight model)', lang) : 'auto (zh / en / ja / ko / yue)'} disabled />
              </div>
            ) : (
              <>
                {p.protocol === 'local-melo' ? (
                  <div className="dshcv-field">
                    <label>{T('声音', 'Voice', lang)}</label>
                    <input className="dshcv-input" value={T('默认女声（中英双语）', 'Default female voice (Chinese + English)', lang)} disabled />
                  </div>
                ) : (
                  <div className="dshcv-field">
                    <label>{T('说话人', 'Speaker', lang)}</label>
                    <select className="dshcv-select" value={ep.voice || 'suyingxue'} onChange={(e) => updateEndpoint(p.id, kind, 'voice', e.target.value)}>
                      {(modelInfo.voices.length ? modelInfo.voices : [{ id: 'suyingxue', label: '素映雪' }]).map((v: any) => <option key={v.id} value={v.id}>{v.label} ({v.id})</option>)}
                    </select>
                  </div>
                )}
                <div className="dshcv-field" style={{ flex: '0 1 110px' }}>
                  <label>{T('语速', 'Speed', lang)}</label>
                  <input className="dshcv-input" type="number" step="0.05" min="0.5" max="2" value={ep.speed ?? 1} onChange={(e) => updateEndpoint(p.id, kind, 'speed', Number(e.target.value) || 1)} />
                </div>
              </>
            )}
          </div>
          <div className="dshcv-row" style={{ marginTop: 8 }}>
            <div className="dshcv-field" style={{ flex: '1 1 340px' }}>
              <label>{T('自定义模型目录（可选；留空则使用插件下载的内置模型）', 'Custom model directory (optional; blank = plugin-managed model)', lang)}</label>
              <input className="dshcv-input" value={ep.modelDir || ''} spellCheck={false} placeholder={kind === 'stt' ? '~/models/sensevoice' : (p.protocol === 'local-melo' ? '~/models/melo-tts' : '~/models/vits-zh-ll')} onChange={(e) => updateEndpoint(p.id, kind, 'modelDir', e.target.value)} />
            </div>
          </div>
          {customDir ? (
            <div className="dshcv-model-box">
              <div className="dshcv-model-line">{T('使用你自己的模型目录，不会下载或校验插件内置模型；请确认目录内为 sherpa-onnx 对应格式的模型文件。', 'Using your own model directory: no plugin download or hash check; make sure it contains the matching sherpa-onnx model files.', lang)}</div>
              <div className="dshcv-model-line">{customDir}</div>
            </div>
          ) : (
          <div className="dshcv-model-box">
            {busy ? (
              <>
                <div className="dshcv-model-line">
                  {T(`正在准备模型（${phase === 'downloading' ? '下载' : phase === 'verifying' ? '校验' : '检查'}）`, `Preparing model (${phase})`, lang)} {model?.file ? `· ${model.file}` : ''} <span>{pct}%</span>
                </div>
                <div className="dshcv-progress"><div className="dshcv-progress-fill" style={{ width: `${pct}%` }} /></div>
              </>
            ) : installed ? (
              <div className="dshcv-model-line">✓ {T(`模型已就绪（约 ${totalMB} MB），离线可用`, `Model ready (~${totalMB} MB), available offline`, lang)}</div>
            ) : (
              <>
                <div className="dshcv-model-line">{T(`尚未下载本地模型（约 ${totalMB} MB，可选）。只有点击下面按钮才会联网下载并校验；也可以改用云端服务、本机服务或上面的自定义模型目录。`, `Local model not downloaded (~${totalMB} MB, optional). Nothing is downloaded until you click below; you can also use a cloud provider, a local server, or a custom model directory above.`, lang)}</div>
                {model?.error && <div className="dshcv-model-line dshcv-err">{model.error}</div>}
                <button type="button" className="dshcv-btn dshcv-btn-primary" onClick={() => { void prepareModel(localEngine) }}>{T('下载并准备本地模型（可选）', 'Download and prepare local model (optional)', lang)}</button>
              </>
            )}
          </div>
          )}
          {!customDir && installed && !busy && (
            <button type="button" className="dshcv-btn" style={{ marginTop: 8 }} disabled={saving} onClick={() => { void prepareModel(localEngine) }}>{T('重新校验模型', 'Verify model again', lang)}</button>
          )}
        </div>
      )
    }
    const keyName = `${p.id}:${kind}`
    const cleared = clearKeys.has(keyName)
    const hasKey = Boolean(ep.hasKey)
    return (
      <div key={kind} style={{ marginTop: 12 }}>
        <div className="dshcv-section-title" style={{ marginTop: 4 }}>
          {kind === 'stt' ? T('语音识别（STT）', 'Speech recognition (STT)', lang) : T('语音合成（TTS）', 'Speech synthesis (TTS)', lang)}
          {' '}<span className="dshcv-tag">{hasKey && !cleared ? T('Key 已保存', 'Key saved', lang) : T('未保存 Key', 'No key', lang)}</span>
        </div>
        <div className="dshcv-row">
          <div className="dshcv-field" style={{ flex: '2 1 260px' }}>
            <label>Base URL</label>
            <input className="dshcv-input" value={ep.baseUrl || ''} placeholder="https://api.openai.com/v1" spellCheck={false} onChange={(e) => updateEndpoint(p.id, kind, 'baseUrl', e.target.value)} />
          </div>
          <div className="dshcv-field">
            <label>{T('模型', 'Model', lang)}</label>
            <input className="dshcv-input" value={ep.model || ''} spellCheck={false} onChange={(e) => updateEndpoint(p.id, kind, 'model', e.target.value)} />
          </div>
        </div>
        <div className="dshcv-row" style={{ marginTop: 8 }}>
          {kind === 'stt' ? (
            <div className="dshcv-field">
              <label>{T('识别语言（留空用默认值，auto = 自动）', 'Language (blank = default, auto = detect)', lang)}</label>
              <input className="dshcv-input" value={ep.language || ''} placeholder="zh" onChange={(e) => updateEndpoint(p.id, kind, 'language', e.target.value)} />
            </div>
          ) : (
            <>
              <div className="dshcv-field">
                <label>{T('音色（voice）', 'Voice', lang)}</label>
                <input className="dshcv-input" value={ep.voice || ''} placeholder="alloy" onChange={(e) => updateEndpoint(p.id, kind, 'voice', e.target.value)} />
              </div>
              <div className="dshcv-field" style={{ flex: '0 1 120px' }}>
                <label>{T('返回格式', 'Format', lang)}</label>
                <select className="dshcv-select" value={ep.responseFormat || 'mp3'} onChange={(e) => updateEndpoint(p.id, kind, 'responseFormat', e.target.value)}>
                  {['mp3', 'wav', 'opus', 'aac', 'flac'].map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div className="dshcv-field" style={{ flex: '0 1 110px' }}>
                <label>{T('语速', 'Speed', lang)}</label>
                <input className="dshcv-input" type="number" step="0.05" min="0.25" max="4" value={ep.speed ?? ''} onChange={(e) => updateEndpoint(p.id, kind, 'speed', e.target.value === '' ? undefined : Number(e.target.value))} />
              </div>
            </>
          )}
          <div className="dshcv-field">
            <label>API Key{hasKey ? T('（已保存）', ' (saved)', lang) : ''}</label>
            <input
              className="dshcv-input" type="password" autoComplete="off" spellCheck={false}
              value={newKeys[keyName] || ''}
              placeholder={hasKey ? T('留空保持不变', 'Leave blank to keep', lang) : 'sk-...'}
              onChange={(e) => setNewKeys((prev) => ({ ...prev, [keyName]: e.target.value }))}
            />
          </div>
        </div>
        {hasKey && (
          <label className="dshcv-check" style={{ marginTop: 6 }}>
            <input type="checkbox" checked={cleared} onChange={(e) => toggleClear(keyName, e.target.checked)} />
            {T('清除已保存的 API Key', 'Clear saved API key', lang)}
          </label>
        )}
        <details className="dshcv-adv">
          <summary>{T('高级选项（接口路径与鉴权头）', 'Advanced (path and auth header)', lang)}</summary>
          <div className="dshcv-row" style={{ marginTop: 6 }}>
            <div className="dshcv-field">
              <label>{T('接口路径', 'Path', lang)}</label>
              <input className="dshcv-input" value={ep.path || ''} placeholder={kind === 'stt' ? '/audio/transcriptions' : '/audio/speech'} onChange={(e) => updateEndpoint(p.id, kind, 'path', e.target.value)} />
            </div>
            <div className="dshcv-field">
              <label>{T('API Key 请求头', 'API key header', lang)}</label>
              <input className="dshcv-input" value={ep.apiKeyHeader || ''} placeholder="Authorization" onChange={(e) => updateEndpoint(p.id, kind, 'apiKeyHeader', e.target.value)} />
            </div>
            <div className="dshcv-field">
              <label>{T('前缀', 'Prefix', lang)}</label>
              <input className="dshcv-input" value={ep.apiKeyPrefix || ''} placeholder="Bearer " onChange={(e) => updateEndpoint(p.id, kind, 'apiKeyPrefix', e.target.value)} />
            </div>
            {kind === 'stt' ? (
              <div className="dshcv-field">
                <label>{T('提示词（prompt）', 'Prompt', lang)}</label>
                <input className="dshcv-input" value={ep.prompt || ''} onChange={(e) => updateEndpoint(p.id, kind, 'prompt', e.target.value)} />
              </div>
            ) : (
              <div className="dshcv-field">
                <label>{T('风格指令（instructions）', 'Instructions', lang)}</label>
                <input className="dshcv-input" value={ep.instructions || ''} onChange={(e) => updateEndpoint(p.id, kind, 'instructions', e.target.value)} />
              </div>
            )}
          </div>
        </details>
      </div>
    )
  }

  const behavior = draft?.behavior || {}
  return (
    <div className="dshcv-settings">
      <style>{CSS}</style>
      <div className="dshcv-hint">
        {T('云语音：支持云端与本地 STT/TTS 模型进行免手语音对话；在会话输入框右侧点击麦克风开始。API Key 只保存在 DSH 宿主机，不会回传浏览器；本地模型与音频不会离开本机。', 'Cloud Voice: hands-free voice chat with cloud or local STT/TTS models. Click the microphone to the right of the composer to start. API keys stay on the DSH host and are never returned to the browser; local models and audio stay on this machine.', lang)}
      </div>
      {!draft && <div className="dshcv-hint">{T('正在加载设置…', 'Loading settings…', lang)}</div>}
      {draft && (
        <>
          <div className="dshcv-section-title">{T('本地模型', 'Local models', lang)}</div>
          <div className="dshcv-hint">{T('本地模型全部为可选：不下载也能直接使用云端或自建服务。内置轻量识别 Paraformer（约 78 MB）、高精度识别 SenseVoice（约 239 MB）、轻量中英朗读 MeloTTS（约 61 MB）与多音色朗读 VITS（约 116 MB）；轻量组合约 139 MB。只有点击下载时才会联网获取；也可以填写自己的模型目录，或连接本机 Whisper / Kokoro 服务。', 'All local models are optional: you can use cloud or self-hosted services without downloading anything. Built-in options are lightweight Paraformer STT (~78 MB), high-accuracy SenseVoice STT (~239 MB), lightweight MeloTTS zh/en (~61 MB) and multi-voice VITS (~116 MB); the lightweight pair is ~139 MB. Nothing is downloaded until you click. You can also point to your own model directory or connect local Whisper / Kokoro servers.', lang)}</div>
          <div className="dshcv-row">
            {presets.filter((pr) => pr.id.startsWith('local-')).map((pr) => {
              const exists = providers.some((p: any) => p.id === pr.id)
              return (
                <button key={pr.id} type="button" className="dshcv-btn" disabled={exists} title={pr.description || ''} onClick={() => addProvider(pr)}>
                  {exists ? `✓ ${pr.name}` : `+ ${pr.name}`}
                </button>
              )
            })}
          </div>
          <div className="dshcv-section-title" style={{ marginTop: 10 }}>{T('云服务商', 'Cloud providers', lang)}</div>
          <div className="dshcv-hint">{T('选择一个云端预设，或添加自定义的 OpenAI 兼容服务商。STT 使用 /audio/transcriptions，TTS 使用 /audio/speech。', 'Add a cloud preset, or a custom OpenAI-compatible provider. STT uses /audio/transcriptions and TTS uses /audio/speech.', lang)}</div>
          <div className="dshcv-row">
            {presets.filter((pr) => !pr.id.startsWith('local-')).map((pr) => {
              const exists = providers.some((p: any) => p.id === pr.id)
              return (
                <button key={pr.id} type="button" className="dshcv-btn" disabled={exists} title={pr.description || ''} onClick={() => addProvider(pr)}>
                  {exists ? `✓ ${pr.name}` : `+ ${pr.name}`}
                </button>
              )
            })}
            <button type="button" className="dshcv-btn" onClick={addCustom}>+ {T('自定义服务商', 'Custom provider', lang)}</button>
          </div>
          {providers.length === 0 && (
            <div className="dshcv-hint" style={{ marginTop: 8 }}>{T('还没有服务商。先添加一个，再填写 Base URL、模型和 API Key。', 'No providers yet. Add one, then fill in the Base URL, model and API key.', lang)}</div>
          )}
          {providers.map((p: any) => (
            <div key={p.id} className="dshcv-card">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <strong style={{ flex: 1, color: 'var(--dsw-alias-label-primary, #e6edf3)' }}>{p.name || p.id}</strong>
                <span className="dshcv-tag">{p.id}</span>
                <span className="dshcv-tag">{p.protocol}</span>
                <button type="button" className="dshcv-btn" onClick={() => removeProvider(p.id)}>{T('移除', 'Remove', lang)}</button>
              </div>
              <div className="dshcv-row" style={{ marginTop: 8 }}>
                <div className="dshcv-field">
                  <label>{T('显示名称', 'Display name', lang)}</label>
                  <input className="dshcv-input" value={p.name || ''} onChange={(e) => updateProviderName(p.id, e.target.value)} />
                </div>
                <div className="dshcv-field" style={{ flex: '0 1 180px' }}>
                  <label>{T('协议', 'Protocol', lang)}</label>
                  <input className="dshcv-input" value={({ openai: 'OpenAI 兼容', 'xiaomi-chat-audio': '小米 MiMo 音频', elevenlabs: 'ElevenLabs', minimax: 'MiniMax', 'local-paraformer': '内置本地识别（轻量）', 'local-sensevoice': '内置本地识别（高精度）', 'local-vits': '内置本地合成（多音色）', 'local-melo': '内置本地合成（轻量中英）' } as Record<string, string>)[p.protocol] || p.protocol} disabled />
                </div>
              </div>
              {renderEndpoint(p, 'stt')}
              {renderEndpoint(p, 'tts')}
            </div>
          ))}
          <div className="dshcv-row" style={{ marginTop: 12 }}>
            <div className="dshcv-field">
              <label>{T('默认语音识别（STT）', 'Default STT provider', lang)}</label>
              <select className="dshcv-select" value={draft.sttProviderId || ''} onChange={(e) => updateDraft((prev) => ({ ...prev, sttProviderId: e.target.value }))}>
                <option value="">{T('未选择', 'None', lang)}</option>
                {providers.filter((p: any) => p.stt).map((p: any) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
              </select>
            </div>
            <div className="dshcv-field">
              <label>{T('默认语音合成（TTS）', 'Default TTS provider', lang)}</label>
              <select className="dshcv-select" value={draft.ttsProviderId || ''} onChange={(e) => updateDraft((prev) => ({ ...prev, ttsProviderId: e.target.value }))}>
                <option value="">{T('未选择（只语音输入，不朗读）', 'None (voice input only)', lang)}</option>
                {providers.filter((p: any) => p.tts).map((p: any) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
              </select>
            </div>
          </div>

          <div className="dshcv-section-title">{T('对话行为', 'Conversation behavior', lang)}</div>
          <div className="dshcv-hint">{T('服务商配置修改后下一次请求即生效；对话行为（断句时长、插话/打断方式、唤醒词）会在重新进入语音模式时读取。', 'Provider changes apply to the next request; conversation behavior (VAD timing, interrupt/barge-in mode, wake word) is read when you next enter voice mode.', lang)}</div>
          <div className="dshcv-checks">
            <label className="dshcv-check">
              <input type="checkbox" checked={behavior.autoSend !== false} onChange={(e) => patchBehavior('autoSend', e.target.checked)} />
              {T('说完自动发送', 'Auto-send after speech', lang)}
            </label>
            <label className="dshcv-check">
              <input type="checkbox" checked={behavior.readAloud !== 'off'} onChange={(e) => patchBehavior('readAloud', e.target.checked ? 'voice' : 'off')} />
              {T('朗读回复', 'Read replies aloud', lang)}
            </label>
            <label className="dshcv-check">
              <input type="checkbox" checked={behavior.voiceCommands !== false} onChange={(e) => patchBehavior('voiceCommands', e.target.checked)} />
              {T('语音停止指令（“停止朗读”“停止任务”）', 'Spoken stop commands', lang)}
            </label>
            <label className="dshcv-check">
              <input type="checkbox" checked={behavior.partialPreview === true} onChange={(e) => patchBehavior('partialPreview', e.target.checked)} />
              {T('边说边出字（多次调用云 STT，按量计费）', 'Live captions (extra cloud STT calls, billed per request)', lang)}
            </label>
          </div>
          <div className="dshcv-row" style={{ marginTop: 10 }}>
            <div className="dshcv-field">
              <label>{T('执行中插话方式', 'Interrupt mode while busy', lang)}</label>
              <select className="dshcv-select" value={behavior.interruptMode || 'steer'} onChange={(e) => patchBehavior('interruptMode', e.target.value)}>
                <option value="steer">{T('插话（steer，注入当前回合继续执行）', 'Steer (inject into the running turn)', lang)}</option>
                <option value="cancel">{T('取消当前任务，再发送新指令', 'Cancel the running task, then send', lang)}</option>
                <option value="queue">{T('排队，等当前回合结束后发送', 'Queue after the current turn', lang)}</option>
              </select>
            </div>
            <div className="dshcv-field">
              <label>{T('朗读时打断方式', 'Barge-in mode while speaking', lang)}</label>
              <select className="dshcv-select" value={behavior.bargeInMode || 'auto'} onChange={(e) => patchBehavior('bargeInMode', e.target.value)}>
                <option value="auto">{T('自动：开口即打断（建议耳机）', 'Auto: speak to interrupt (headphones recommended)', lang)}</option>
                <option value="manual">{T('手动：点“停止朗读”按钮（外放推荐）', 'Manual: use Stop speaking button (speakers)', lang)}</option>
                <option value="off">{T('关闭：朗读时忽略麦克风', 'Off: ignore the mic while speaking', lang)}</option>
              </select>
            </div>
            <div className="dshcv-field" style={{ flex: '0 1 140px' }}>
              <label>{T('静音断句（毫秒）', 'Silence cutoff (ms)', lang)}</label>
              <input className="dshcv-input" type="number" min="300" max="5000" step="50" value={behavior.silenceMs ?? 1000} onChange={(e) => patchBehavior('silenceMs', Number(e.target.value))} />
            </div>
            <div className="dshcv-field" style={{ flex: '0 1 140px' }}>
              <label>{T('最短语音（毫秒）', 'Min speech (ms)', lang)}</label>
              <input className="dshcv-input" type="number" min="80" max="2000" step="20" value={behavior.minSpeechMs ?? 260} onChange={(e) => patchBehavior('minSpeechMs', Number(e.target.value))} />
            </div>
            <div className="dshcv-field" style={{ flex: '0 1 150px' }}>
              <label>{T('单句最长（毫秒）', 'Max utterance (ms)', lang)}</label>
              <input className="dshcv-input" type="number" min="5000" max="120000" step="1000" value={behavior.maxUtteranceMs ?? 30000} onChange={(e) => patchBehavior('maxUtteranceMs', Number(e.target.value))} />
            </div>
            <div className="dshcv-field" style={{ flex: '0 1 140px' }}>
              <label>{T('默认识别语言', 'Default recognition language', lang)}</label>
              <input className="dshcv-input" value={behavior.language || 'zh'} placeholder="zh" onChange={(e) => patchBehavior('language', e.target.value)} />
            </div>
            <div className="dshcv-field" style={{ flex: '0 1 160px' }}>
              <label>{T('唤醒词（留空 = 免唤醒）', 'Wake word (blank = always listen)', lang)}</label>
              <input className="dshcv-input" value={behavior.wakeWord || ''} placeholder={T('例如：小云', 'e.g. Hey D')} onChange={(e) => patchBehavior('wakeWord', e.target.value)} />
            </div>
          </div>
          <div className="dshcv-hint" style={{ marginTop: 8 }}>
            {T('提示：朗读时开口会先停止播放并把你说的话转写出来，再按“执行中插话方式”送达（取消当前任务 / 插话 / 排队）；只想停止音频可以直接点“停止朗读”或说“停止朗读”。自动打断依赖麦克风回声消除，外放环境建议耳机或改为手动。', 'Tip: speaking during playback stops the audio immediately and transcribes what you said; the instruction is then delivered according to Interrupt mode (cancel the task / steer / queue). To stop audio only, use Stop speaking or say “stop reading”. Auto barge-in relies on microphone echo cancellation; use headphones or Manual with speakers.', lang)}
          </div>
          <div className="dshcv-savebar">
            <button type="button" className="dshcv-btn dshcv-btn-primary" disabled={saving} onClick={() => { void save() }}>{saving ? T('保存中…', 'Saving…', lang) : T('保存设置', 'Save settings', lang)}</button>
            <button type="button" className="dshcv-btn" disabled={saving} onClick={() => { void load() }}>{T('重新加载', 'Reload', lang)}</button>
            <input className="dshcv-input" style={{ flex: '1 1 220px' }} value={testText} onChange={(e) => setTestText(e.target.value)} aria-label={T('试听文本', 'Preview text', lang)} />
            <button type="button" className="dshcv-btn" disabled={testing || !draft.ttsProviderId} onClick={() => { void testTts() }}>{testing ? T('合成中…', 'Synthesizing…', lang) : T('试听已保存的 TTS', 'Preview saved TTS', lang)}</button>
            {status && <span className={`dshcv-msg ${status.kind === 'err' ? 'dshcv-err' : ''}`} style={{ flexBasis: '100%' }} role={status.kind === 'err' ? 'alert' : 'status'}>{status.text}</span>}
            {config?.warning && <span className="dshcv-msg dshcv-warn" style={{ flexBasis: '100%' }}>{config.warning}</span>}
          </div>
        </>
      )}
    </div>
  )
}

export const inject = ['slots', 'sessions']

export function apply(ctx: any): void {
  clientCtx = ctx
  localeService = ctx.get?.('locale') ?? null
  ctx.effect(() => () => { bus.dispose() })
  const injectSlot = (key: string, setup: () => void | (() => void)): void => {
    const slots = ctx?.slots
    if (!slots?.inject) return
    try {
      slots.inject(key, () => {
        try { return setup() } catch (error) {
          console.warn(`[dsh-cloud-voice] slot ${key} registration failed`, error)
          return undefined
        }
      })
    } catch (error) {
      console.warn(`[dsh-cloud-voice] slot ${key} inject failed`, error)
    }
  }
  injectSlot('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right', id: 'cloud-voice', order: 80,
  }, MicButton))
  injectSlot('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'cloud-voice-status', order: 10,
  }, VoiceStatusBar))
  injectSlot('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'cloud-voice', order: 110, label: () => T('云语音', 'Cloud voice'),
  }, VoiceSettingsView))
}
