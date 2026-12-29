import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { TtsPlayer, VoiceRecorder, bytesToBase64 } from './client/audio.ts'
import { stripWakeWord } from './segmenter.ts'

const BASE = '/voxi'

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

type Phase = 'idle' | 'calibrating' | 'listening' | 'hearing' | 'transcribing' | 'thinking' | 'speaking' | 'error'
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
.dshcv-dot[data-phase='calibrating']{background:var(--dsw-alias-state-warn-primary,#d29922)}
@keyframes dshcv-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.dshcv-phase{font-weight:600;color:var(--dsw-alias-label-primary,#e6edf3);white-space:nowrap}
.dshcv-caption{flex:1 1 180px;min-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-msg{flex:1 1 100%;word-break:break-word;color:var(--dsw-alias-label-secondary,#8b949e)}
.dshcv-err{color:var(--dsw-alias-state-error-primary,#f85149)}
.dshcv-warn{color:var(--dsw-alias-state-warn-primary,#d29922)}
.dshcv-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,#e6edf3);font-size:12px;line-height:1.4;font-family:inherit;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,color .15s,opacity .15s}
.dshcv-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(139,148,158,.14))}
.dshcv-btn:focus-visible,.dshcv-chip:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#58a6ff);outline-offset:2px}
.dshcv-btn:disabled{opacity:.45;cursor:not-allowed}
.dshcv-btn-primary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 62%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 18%,transparent);color:var(--dsw-alias-label-primary,#e6edf3);font-weight:600}
.dshcv-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 27%,transparent)}
.dshcv-btn-accent{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 40%,var(--dsw-alias-border-l2,#30363d));background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 10%,transparent);color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-btn-accent:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 18%,transparent)}
.dshcv-btn-danger{color:var(--dsw-alias-state-error-primary,#f85149);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f85149) 35%,var(--dsw-alias-border-l2,#30363d))}
.dshcv-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f85149) 10%,transparent)}
.dshcv-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:16px;line-height:1;cursor:pointer;flex:0 0 auto}
.dshcv-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(139,148,158,.14));color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#58a6ff);outline-offset:1px}
.dshcv-settings{display:flex;flex-direction:column;gap:14px;max-width:980px;min-width:0;box-sizing:border-box}
.dshcv-settings input,.dshcv-settings select,.dshcv-settings button,.dshcv-settings summary{scroll-margin-bottom:72px}
.dshcv-hero{display:flex;align-items:flex-start;gap:12px;padding:14px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:14px;background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 11%,var(--dsw-alias-bg-layer-2,#161b22)) 0%,var(--dsw-alias-bg-layer-2,#161b22) 68%)}
.dshcv-hero-icon{display:flex;align-items:center;justify-content:center;width:36px;height:36px;flex:0 0 36px;border-radius:10px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 13%,transparent);color:var(--dsw-alias-state-business-primary,#58a6ff)}
.dshcv-hero-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px}
.dshcv-hero-text{margin:0;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-hero-chips{display:flex;flex-wrap:wrap;gap:6px}
.dshcv-pill{display:inline-flex;align-items:center;padding:2px 8px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:999px;background:var(--dsw-alias-bg-layer-3,#21262d);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#8b949e);white-space:nowrap}
.dshcv-alert{display:flex;align-items:flex-start;gap:8px;padding:9px 11px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:10px;background:var(--dsw-alias-bg-layer-3,#21262d);font-size:12px;line-height:1.55;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-alert[data-kind='ok']{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 38%,var(--dsw-alias-border-l2,#30363d));background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 8%,var(--dsw-alias-bg-layer-3,#21262d))}
.dshcv-alert[data-kind='info']{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 38%,var(--dsw-alias-border-l2,#30363d));background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 8%,var(--dsw-alias-bg-layer-3,#21262d))}
.dshcv-alert[data-kind='warn']{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 40%,var(--dsw-alias-border-l2,#30363d));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 8%,var(--dsw-alias-bg-layer-3,#21262d))}
.dshcv-alert[data-kind='err']{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f85149) 42%,var(--dsw-alias-border-l2,#30363d));background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f85149) 8%,var(--dsw-alias-bg-layer-3,#21262d))}
.dshcv-alert-icon{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;flex:0 0 18px;border-radius:50%;background:color-mix(in srgb,currentColor 14%,transparent);font-size:11px;font-weight:700;line-height:1;margin-top:1px}
.dshcv-alert[data-kind='ok'] .dshcv-alert-icon{color:var(--dsw-alias-state-success-primary,#2ea043)}
.dshcv-alert[data-kind='info'] .dshcv-alert-icon{color:var(--dsw-alias-state-business-primary,#58a6ff)}
.dshcv-alert[data-kind='warn'] .dshcv-alert-icon{color:var(--dsw-alias-state-warn-primary,#d29922)}
.dshcv-alert[data-kind='err'] .dshcv-alert-icon{color:var(--dsw-alias-state-error-primary,#f85149)}
.dshcv-alert-body{flex:1;min-width:0;word-break:break-word}
.dshcv-alert .dshcv-btn{flex:0 0 auto}
.dshcv-card{display:flex;flex-direction:column;gap:10px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:14px;padding:14px;background:var(--dsw-alias-bg-layer-2,#161b22);min-width:0}
.dshcv-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dshcv-section-title{font-size:14px;font-weight:600;line-height:1.4;margin:0;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-section-desc{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#8b949e);margin:0}
.dshcv-hint{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#8b949e);margin:0}
.dshcv-add-group{display:flex;flex-direction:column;gap:6px;min-width:0}
.dshcv-add-label{font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary,#8b949e)}
.dshcv-chips{display:flex;flex-wrap:wrap;gap:6px}
.dshcv-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border:1px dashed color-mix(in srgb,var(--dsw-alias-border-l2,#30363d) 78%,var(--dsw-alias-label-tertiary,#8b949e));border-radius:999px;background:transparent;color:var(--dsw-alias-label-primary,#e6edf3);font-size:12px;line-height:1.45;font-family:inherit;cursor:pointer;transition:background .15s,border-color .15s,color .15s}
.dshcv-chip:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 55%,transparent);background:var(--dsw-alias-interactive-bg-hover,rgba(139,148,158,.14))}
.dshcv-chip:disabled{border-style:solid;border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 28%,var(--dsw-alias-border-l2,#30363d));background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 6%,transparent);color:var(--dsw-alias-label-secondary,#8b949e);cursor:default}
.dshcv-empty{padding:18px 14px;border:1px dashed var(--dsw-alias-border-l2,#30363d);border-radius:12px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#8b949e);text-align:center}
.dshcv-provider-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.dshcv-name-input{flex:1 1 200px;min-width:140px;margin-left:-6px;padding:4px 6px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,#e6edf3);font-family:inherit;font-size:14px;font-weight:600;line-height:1.4}
.dshcv-name-input:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(139,148,158,.1))}
.dshcv-name-input:focus{outline:none;border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 55%,transparent);background:var(--dsw-alias-bg-layer-3,#21262d);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 18%,transparent)}
.dshcv-name-input::placeholder{color:var(--dsw-alias-label-tertiary,#8b949e);font-weight:400}
.dshcv-tags{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px}
.dshcv-tag{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,#30363d);font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#8b949e);white-space:nowrap}
.dshcv-tag-ok{color:var(--dsw-alias-state-success-primary,#2ea043);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 36%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 7%,transparent)}
.dshcv-tag-info{color:var(--dsw-alias-state-business-primary,#58a6ff);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 36%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 7%,transparent)}
.dshcv-tag-warn{color:var(--dsw-alias-state-warn-primary,#d29922);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 7%,transparent)}
.dshcv-endpoint{padding-top:12px;margin-top:12px;border-top:1px solid var(--dsw-alias-border-l2,#30363d)}
.dshcv-endpoint-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px}
.dshcv-endpoint-title{margin:0;font-size:12px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px;align-items:end}
.dshcv-grid-wide{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;align-items:end}
.dshcv-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.dshcv-field label{font-size:12px;font-weight:500;line-height:1.4;color:var(--dsw-alias-label-secondary,#8b949e);word-break:break-word}
.dshcv-grid .dshcv-field-narrow{max-width:180px}
.dshcv-input,.dshcv-select{width:100%;box-sizing:border-box;min-height:32px;padding:6px 9px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:8px;background:var(--dsw-alias-bg-layer-3,#21262d);color:var(--dsw-alias-label-primary,#e6edf3);font-size:12px;line-height:1.45;font-family:inherit;transition:border-color .15s,box-shadow .15s}
.dshcv-input::placeholder{color:var(--dsw-alias-label-tertiary,#8b949e)}
.dshcv-input:hover:not(:disabled),.dshcv-select:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-border-l2,#30363d) 50%,var(--dsw-alias-label-tertiary,#8b949e))}
.dshcv-input:focus,.dshcv-select:focus{outline:none;border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 65%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 18%,transparent)}
.dshcv-input:disabled,.dshcv-select:disabled{opacity:.62;cursor:not-allowed}
.dshcv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px}
.dshcv-check-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 18px}
.dshcv-check{display:flex;align-items:flex-start;gap:7px;padding:4px 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary,#e6edf3);cursor:pointer}
.dshcv-check input{margin:2px 0 0;flex:0 0 auto;accent-color:var(--dsw-alias-state-business-primary,#58a6ff)}
.dshcv-check input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#58a6ff);outline-offset:2px}
.dshcv-divider{height:1px;background:var(--dsw-alias-border-l2,#30363d);margin:2px 0}
.dshcv-subhead{font-size:12px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-secondary,#8b949e);margin:0}
.dshcv-adv{font-size:12px;color:var(--dsw-alias-label-secondary,#8b949e);margin:0}
.dshcv-adv summary{display:flex;align-items:center;gap:6px;width:fit-content;cursor:pointer;list-style:none;padding:2px 0;border-radius:6px;color:var(--dsw-alias-label-secondary,#8b949e);user-select:none}
.dshcv-adv summary::-webkit-details-marker{display:none}
.dshcv-adv summary::before{content:'';display:inline-block;flex:0 0 auto;width:6px;height:6px;margin:0 3px 0 2px;border-right:1.5px solid var(--dsw-alias-label-tertiary,#8b949e);border-bottom:1.5px solid var(--dsw-alias-label-tertiary,#8b949e);transform:rotate(-45deg);transition:transform .15s}
.dshcv-adv[open] summary::before{transform:rotate(45deg)}
.dshcv-adv summary:hover{color:var(--dsw-alias-label-primary,#e6edf3)}
.dshcv-adv summary:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#58a6ff);outline-offset:2px}
.dshcv-adv-body{padding-top:8px}
.dshcv-model-box{margin-top:2px;padding:10px 11px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:10px;background:var(--dsw-alias-bg-layer-3,#21262d)}
.dshcv-model-box-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:4px}
.dshcv-model-box-head:last-child{margin-bottom:0}
.dshcv-model-line{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#8b949e);margin:0 0 7px}
.dshcv-model-line:last-child{margin-bottom:0}
.dshcv-model-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px}
.dshcv-progress{height:7px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-border-l2,#30363d) 75%,transparent);overflow:hidden}
.dshcv-progress-fill{height:100%;border-radius:999px;background:var(--dsw-alias-state-business-primary,#58a6ff);transition:width .2s linear}
.dshcv-ok-line{display:flex;align-items:center;gap:6px;font-size:12px;line-height:1.55;color:var(--dsw-alias-state-success-primary,#2ea043)}
.dshcv-inline-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#8b949e);margin:0}
.dshcv-preview-row{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px}
.dshcv-preview-row .dshcv-field{flex:1 1 280px}
.dshcv-preview-row .dshcv-btn{min-height:32px}
.dshcv-loading{display:flex;align-items:center;gap:8px;padding:18px 2px;font-size:12px;color:var(--dsw-alias-label-secondary,#8b949e)}
.dshcv-spinner{width:14px;height:14px;flex:0 0 14px;border:2px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#58a6ff) 25%,transparent);border-top-color:var(--dsw-alias-state-business-primary,#58a6ff);border-radius:50%;animation:dshcv-spin .8s linear infinite}
@keyframes dshcv-spin{to{transform:rotate(360deg)}}
.dshcv-savebar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;position:sticky;bottom:8px;z-index:5;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2,#161b22) 94%,transparent);backdrop-filter:blur(8px);box-shadow:0 6px 20px color-mix(in srgb,#000 16%,transparent)}
.dshcv-save-msg{flex:1 1 200px;min-width:0;display:flex;align-items:center;gap:6px;font-size:12px;line-height:1.5}
.dshcv-save-msg .dshcv-msg{flex:0 1 auto}
.dshcv-save-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-left:auto}
@media (max-width:460px){.dshcv-check-grid{grid-template-columns:1fr}}
@media (max-width:640px){.dshcv-hero{padding:12px}.dshcv-card{padding:12px}.dshcv-save-actions{width:100%;justify-content:flex-end}.dshcv-savebar{bottom:4px}}
@media (prefers-reduced-motion:reduce){.dshcv-dot{animation:none}.dshcv-progress-fill,.dshcv-adv summary::before{transition:none}.dshcv-spinner{animation:none}}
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
  const [calibrating, setCalibrating] = useState(false)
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
          : calibrating
            ? 'calibrating'
            : capturing
              ? 'hearing'
              : 'listening'

  const activeHere = ui.active && (!ui.activeSessionId || ui.activeSessionId === sessionId)
  useEffect(() => {
    // Multiple session views can be mounted at once; only the instance owning the active
    // voice session (or any instance while voice mode is off) updates the shared status.
    if (!ui.active || ui.activeSessionId === sessionId) bus.setUi({ running, capturing, transcribing, phase })
  }, [running, capturing, transcribing, calibrating, phase, ui.active, ui.activeSessionId, sessionId])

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
    setCalibrating(false)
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
      if (!st.sttProviderId) throw new Error(T('请先在 设置 → Voxi 语音 中配置 STT 服务商', 'Configure an STT provider in Settings → Voxi first'))
      behaviorRef.current = behavior
      const recorder = new VoiceRecorder({
        silenceMs: Number(behavior.silenceMs) || 1000,
        minSpeechMs: Number(behavior.minSpeechMs) || 450,
        maxUtteranceMs: Number(behavior.maxUtteranceMs) || 30000,
        bargeInMode: behavior.bargeInMode === 'manual' || behavior.bargeInMode === 'off' ? behavior.bargeInMode : 'auto',
        partialPreview: behavior.partialPreview === true,
        vadSensitivity: behavior.vadSensitivity === 'low' || behavior.vadSensitivity === 'high' ? behavior.vadSensitivity : 'normal',
        isPlaying: () => bus.player.isPlaying(),
      }, {
        onCapturing: (c) => { setCapturing(c) },
        onCalibrating: (c) => { setCalibrating(c) },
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
      setCalibrating(false)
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
    ? T('Voxi 语音对话进行中，点击结束', 'Voxi voice chat is active — click to end')
    : ui.active
      ? T('Voxi 语音正在另一个会话中进行，点击结束它', 'Voxi voice is active in another session — click to end it')
      : T('开始 Voxi 语音对话', 'Start Voxi voice chat')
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
    calibrating: T('正在适应环境噪声…', 'Calibrating noise floor…', lang),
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
        <span className="dshcv-phase">{ui.active ? phaseLabel : T('Voxi 语音', 'Voxi', lang)}</span>
        {ui.active && ui.playing && <span className="dshcv-hint" style={{ margin: 0 }}>{T('可直接开口打断', 'Speak to interrupt', lang)}</span>}
        {ui.active && ui.caption && <span className="dshcv-caption" title={ui.caption}>🔊 {ui.caption}</span>}
        {ui.active && ui.partial && <span className="dshcv-caption" title={ui.partial}>{T('你：', 'You: ', lang)}{ui.partial}</span>}
        {ui.active && !ui.partial && ui.userText && <span className="dshcv-caption" title={ui.userText}>{T('你：', 'You: ', lang)}{ui.userText}</span>}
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

const LOCAL_PRESET_ORDER = ['local-paraformer', 'local-melo', 'local-sensevoice', 'local-vits', 'local-whisper-server', 'local-kokoro-server']

interface PresetCopy { name: string; description: string }
const PRESET_COPY: Record<string, { zh: PresetCopy; en: PresetCopy }> = {
  openai: {
    zh: { name: 'OpenAI', description: 'OpenAI Audio API：语音识别与语音合成。' },
    en: { name: 'OpenAI', description: 'OpenAI Audio API: speech recognition and synthesis.' },
  },
  siliconflow: {
    zh: { name: '硅基流动', description: 'SenseVoice 识别 + CosyVoice2 合成。' },
    en: { name: 'SiliconFlow', description: 'SenseVoice STT + CosyVoice2 TTS.' },
  },
  groq: {
    zh: { name: 'Groq', description: 'Whisper 识别 + Orpheus 合成（TTS 目前主要支持英语）。' },
    en: { name: 'Groq', description: 'Whisper STT + Orpheus TTS (TTS is currently mainly English).' },
  },
  openrouter: {
    zh: { name: 'OpenRouter', description: '一个 Key 路由多家 STT / TTS 模型。' },
    en: { name: 'OpenRouter', description: 'One key for multiple STT / TTS models.' },
  },
  'fish-audio': {
    zh: { name: 'Fish Audio', description: 'OpenAI 兼容层；默认音色可把 voice 留空。' },
    en: { name: 'Fish Audio', description: 'OpenAI-compatible layer; leave voice blank for the default voice.' },
  },
  'xiaomi-mimo': {
    zh: { name: '小米 MiMo', description: 'MiMo ASR / TTS，走音频扩展协议。' },
    en: { name: 'Xiaomi MiMo', description: 'MiMo ASR / TTS over the chat-audio protocol.' },
  },
  minimax: {
    zh: { name: 'MiniMax', description: 'MiniMax 识别与合成；Base URL 可改为国内站。' },
    en: { name: 'MiniMax', description: 'MiniMax STT and TTS; Base URL is editable for regional endpoints.' },
  },
  elevenlabs: {
    zh: { name: 'ElevenLabs', description: 'Scribe 识别 + Eleven 合成；TTS 的 voice 填 Voice ID。' },
    en: { name: 'ElevenLabs', description: 'Scribe STT + Eleven TTS; use a Voice ID for the TTS voice.' },
  },
  'local-paraformer': {
    zh: { name: 'Paraformer 轻量识别', description: '中文离线识别，约 78 MB，体积小、启动快、不添加标点。' },
    en: { name: 'Paraformer · lightweight STT', description: 'Offline Chinese STT, ~78 MB, small and fast to start, no punctuation.' },
  },
  'local-sensevoice': {
    zh: { name: 'SenseVoice 高精度识别', description: '中 / 英 / 日 / 韩 / 粤离线识别，约 239 MB，自动补标点。' },
    en: { name: 'SenseVoice · high-accuracy STT', description: 'Offline zh / en / ja / ko / yue STT, ~239 MB, automatic punctuation.' },
  },
  'local-melo': {
    zh: { name: 'MeloTTS 轻量中英朗读', description: '中英双语离线朗读，约 61 MB，默认女声，MIT 许可。' },
    en: { name: 'MeloTTS · lightweight zh/en TTS', description: 'Offline Chinese + English TTS, ~61 MB, default female voice, MIT license.' },
  },
  'local-vits': {
    zh: { name: 'VITS 多音色中文朗读', description: '中文离线朗读，约 116 MB，含 5 个说话人。' },
    en: { name: 'VITS · multi-voice Chinese TTS', description: 'Offline Chinese TTS, ~116 MB, with 5 speakers.' },
  },
  'local-whisper-server': {
    zh: { name: '本机 Whisper 服务', description: '连接本机 OpenAI 兼容识别服务，如 whisper.cpp、faster-whisper 或 LocalAI。' },
    en: { name: 'Local Whisper server', description: 'Connect a local OpenAI-compatible STT server such as whisper.cpp, faster-whisper, or LocalAI.' },
  },
  'local-kokoro-server': {
    zh: { name: '本机 Kokoro 服务', description: '连接本机 OpenAI 兼容朗读服务，如 Kokoro-FastAPI 或 LocalAI（需自行启动）。' },
    en: { name: 'Local Kokoro server', description: 'Connect a local OpenAI-compatible TTS server such as Kokoro-FastAPI or LocalAI (run it yourself).' },
  },
}

function presetCopy(preset: ProviderPresetLike, lang: Lang): PresetCopy {
  const hit = PRESET_COPY[preset.id]
  if (hit) return hit[lang]
  return { name: preset.name || preset.id, description: preset.description || '' }
}

function protocolLabel(protocol: string, lang: Lang): string {
  const labels: Record<string, [string, string]> = {
    openai: ['OpenAI 兼容', 'OpenAI-compatible'],
    'xiaomi-chat-audio': ['小米 MiMo 音频', 'Xiaomi MiMo audio'],
    elevenlabs: ['ElevenLabs', 'ElevenLabs'],
    minimax: ['MiniMax', 'MiniMax'],
    'local-paraformer': ['Paraformer（内置）', 'Paraformer (built-in)'],
    'local-sensevoice': ['SenseVoice（内置）', 'SenseVoice (built-in)'],
    'local-vits': ['VITS（内置）', 'VITS (built-in)'],
    'local-melo': ['MeloTTS（内置）', 'MeloTTS (built-in)'],
  }
  const pair = labels[protocol]
  return pair ? (lang === 'zh' ? pair[0] : pair[1]) : protocol
}

const LOCAL_ENGINE: Record<string, string> = {
  'local-paraformer': 'paraformer', 'local-sensevoice': 'sensevoice', 'local-melo': 'melo', 'local-vits': 'vits',
}
const LOCAL_FALLBACK_MB: Record<string, number> = { sensevoice: 239, paraformer: 78, vits: 116, melo: 61 }
const LOCAL_TITLES: Record<string, [string, string]> = {
  'local-paraformer': ['内置本地语音识别', 'Built-in local STT'],
  'local-sensevoice': ['内置本地语音识别', 'Built-in local STT'],
  'local-melo': ['内置本地语音合成', 'Built-in local TTS'],
  'local-vits': ['内置本地语音合成', 'Built-in local TTS'],
}
const LOCAL_META: Record<string, [string, string]> = {
  'local-paraformer': ['Model paraformer-zh-small · 中文为主 · 不添加标点', 'Model paraformer-zh-small · Chinese-focused · no punctuation'],
  'local-sensevoice': ['Model sensevoice-small · 中 / 英 / 日 / 韩 / 粤 · 自动标点', 'Model sensevoice-small · zh / en / ja / ko / yue · punctuation'],
  'local-melo': ['Model melo-tts-zh_en · 中英双语 · 默认女声', 'Model melo-tts-zh_en · Chinese + English · default female voice'],
  'local-vits': ['Model vits-zh-ll · 中文 · 5 个说话人', 'Model vits-zh-ll · Chinese · 5 speakers'],
}

function fieldDomId(providerId: string, kind: string, key: string): string {
  return 'dshcv-' + providerId.replace(/[^A-Za-z0-9_-]/g, '-') + '-' + kind + '-' + key
}

function settingsStateSignature(settings: any, newKeys: Record<string, string>, clearKeys: Set<string>): string {
  return JSON.stringify({
    settings,
    newKeys: Object.entries(newKeys).filter(([, value]) => typeof value === 'string' && value.trim()).sort(([a], [b]) => a.localeCompare(b)),
    clearKeys: Array.from(clearKeys).sort(),
  })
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
  const [saveError, setSaveError] = useState('')
  const [lastSaved, setLastSaved] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [previewStatus, setPreviewStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [testText, setTestText] = useState(() => T('你好，我是 Voxi，你的语音助手。', 'Hello, this is Voxi, your voice assistant.'))
  const [modelInfo, setModelInfo] = useState<{ models: any[]; voices: any[] }>({ models: [], voices: [] })
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)
  const previewUrlRef = useRef<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const cfg = await fetchJson(BASE + '/config')
      setConfig(cfg)
      setPresets(Array.isArray(cfg?.presets) ? cfg.presets : [])
      setDraft(clone(cfg?.settings || { version: 1, providers: [], sttProviderId: '', ttsProviderId: '', behavior: {} }))
      setNewKeys({})
      setClearKeys(new Set())
      setSaveError('')
      setLastSaved(false)
      setStatus(null)
    } catch (e) {
      setStatus({ kind: 'err', text: T('无法加载设置：', 'Could not load settings: ') + errorMessage(e) })
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const loadModels = useCallback(async (): Promise<void> => {
    try {
      const info = await fetchJson(BASE + '/models')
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

  const dirty = Boolean(draft && config && settingsStateSignature(draft, newKeys, clearKeys) !== settingsStateSignature(config.settings, {}, new Set<string>()))
  const editState = JSON.stringify([draft, newKeys, Array.from(clearKeys).sort()])

  useEffect(() => {
    if (!saving) setSaveError('')
  }, [editState])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent): void => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => () => {
    const audio = previewAudioRef.current
    if (audio) { try { audio.pause() } catch { /* ignore */ } }
    const url = previewUrlRef.current
    if (url) { try { URL.revokeObjectURL(url) } catch { /* ignore */ } }
  }, [])

  const stopPreview = (): void => {
    const audio = previewAudioRef.current
    if (audio) {
      audio.onended = null
      audio.onerror = null
      try { audio.pause() } catch { /* ignore */ }
    }
    previewAudioRef.current = null
    const url = previewUrlRef.current
    if (url) { try { URL.revokeObjectURL(url) } catch { /* ignore */ } }
    previewUrlRef.current = null
    setPreviewing(false)
  }

  const makeProvider = (preset: ProviderPresetLike, name?: string): any => ({
    id: preset.id,
    name: name || preset.name,
    protocol: preset.protocol || 'openai',
    stt: preset.stt ? { ...preset.stt, apiKeyHeader: preset.stt.apiKeyHeader || 'Authorization', apiKeyPrefix: preset.stt.apiKeyPrefix ?? 'Bearer ', hasKey: false } : null,
    tts: preset.tts ? { ...preset.tts, apiKeyHeader: preset.tts.apiKeyHeader || 'Authorization', apiKeyPrefix: preset.tts.apiKeyPrefix ?? 'Bearer ', responseFormat: preset.tts.responseFormat || 'mp3', hasKey: false } : null,
  })

  const addProvider = (preset: ProviderPresetLike): void => {
    const copy = presetCopy(preset, lang)
    updateDraft((prev) => {
      if (prev.providers.some((p: any) => p.id === preset.id)) return prev
      const provider = makeProvider(preset, copy.name)
      return {
        ...prev,
        providers: [...prev.providers, provider],
        sttProviderId: prev.sttProviderId || (provider.stt ? provider.id : ''),
        ttsProviderId: prev.ttsProviderId || (provider.tts ? provider.id : ''),
      }
    })
    let text: string
    if (preset.protocol.startsWith('local-')) text = T('已加入「' + copy.name + '」：需要时下载模型或填写自定义模型目录，然后点击保存。', 'Added "' + copy.name + '": download the model or set a custom model directory when needed, then save.', lang)
    else if (preset.id.startsWith('local-')) text = T('已加入「' + copy.name + '」：确认本机服务地址后点击保存。', 'Added "' + copy.name + '": check the local server URL, then save.', lang)
    else text = T('已加入「' + copy.name + '」：填写 API Key 后点击保存。', 'Added "' + copy.name + '": enter the API key, then save.', lang)
    setStatus({ kind: 'info', text })
  }

  const addCustom = (): void => {
    let n = 1
    while (providers.some((p: any) => p.id === 'custom-' + n)) n += 1
    const id = 'custom-' + n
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
    updateDraft((prev) => {
      const remaining = prev.providers.filter((p: any) => p.id !== id)
      return {
        ...prev,
        providers: remaining,
        sttProviderId: prev.sttProviderId === id ? (remaining.find((p: any) => p.stt)?.id || '') : prev.sttProviderId,
        ttsProviderId: prev.ttsProviderId === id ? (remaining.find((p: any) => p.tts)?.id || '') : prev.ttsProviderId,
      }
    })
    setNewKeys((prev) => { const next = { ...prev }; delete next[id + ':stt']; delete next[id + ':tts']; return next })
    setClearKeys((prev) => { const next = new Set(prev); next.delete(id + ':stt'); next.delete(id + ':tts'); return next })
  }

  const toggleClear = (key: string, on: boolean): void => setClearKeys((prev) => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next })

  const save = async (): Promise<void> => {
    if (!draft) return
    setSaving(true)
    setSaveError('')
    setStatus(null)
    try {
      const payloadProviders = providers.map((p) => {
        const cleanEndpoint = (ep: any, kind: 'stt' | 'tts'): any => {
          if (!ep) return null
          const { hasKey: _hasKey, apiKey: _oldKey, ...rest } = ep
          const typed = newKeys[p.id + ':' + kind]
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
      setLastSaved(true)
      setSaveError('')
    } catch (e) {
      setSaveError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const testTts = async (): Promise<void> => {
    if (previewing) {
      stopPreview()
      setPreviewStatus(null)
      return
    }
    setPreviewLoading(true)
    setPreviewStatus(null)
    try {
      const res = await fetch(BASE + '/tts', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: testText.trim() || T('你好，这是一段语音测试。', 'Hello, this is a voice preview.') }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error || 'HTTP ' + res.status)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      previewUrlRef.current = url
      const audio = new Audio(url)
      previewAudioRef.current = audio
      let finished = false
      const finish = (result?: { kind: 'ok' | 'err'; text: string } | null): void => {
        if (finished) return
        finished = true
        if (previewAudioRef.current === audio) previewAudioRef.current = null
        if (previewUrlRef.current === url) previewUrlRef.current = null
        try { URL.revokeObjectURL(url) } catch { /* ignore */ }
        setPreviewing(false)
        if (result !== undefined) setPreviewStatus(result)
      }
      audio.onended = () => finish(null)
      audio.onerror = () => finish({ kind: 'err', text: T('无法播放试听音频', 'Could not play preview audio', lang) })
      setPreviewing(true)
      setPreviewStatus({ kind: 'ok', text: T('正在试听（使用已保存的 TTS 配置）', 'Playing preview (saved TTS settings)', lang) })
      void audio.play().catch((e) => finish({ kind: 'err', text: errorMessage(e) }))
    } catch (e) {
      setPreviewStatus({ kind: 'err', text: errorMessage(e) })
    } finally {
      setPreviewLoading(false)
    }
  }

  const prepareModel = async (engine: string, verifyOnly = false): Promise<void> => {
    try {
      const res = await postJson('/models/prepare', { engine })
      if (res?.model) setModelInfo((prev) => ({ ...prev, models: prev.models.map((m: any) => (m.engine === engine ? res.model : m)) }))
      const label = engine === 'sensevoice' ? T('SenseVoice 高精度识别', 'SenseVoice (high accuracy)', lang) : engine === 'paraformer' ? T('Paraformer 轻量识别', 'Paraformer (lightweight)', lang) : engine === 'melo' ? T('MeloTTS 轻量中英朗读', 'MeloTTS (lightweight zh/en)', lang) : T('VITS 多音色中文朗读', 'VITS Chinese TTS', lang)
      setStatus({ kind: 'info', text: verifyOnly ? T('开始校验本地模型（' + label + '）…', 'Verifying local model (' + label + ')…', lang) : T('开始准备本地模型（' + label + '）…', 'Preparing local model (' + label + ')…', lang) })
      void loadModels()
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) })
    }
  }

  const renderEndpoint = (p: any, kind: 'stt' | 'tts'): React.ReactNode => {
    const ep = p[kind]
    if (!ep) return null
    const localEngine = LOCAL_ENGINE[p.protocol] || null
    if (localEngine) {
      const model = modelInfo.models.find((m: any) => m.engine === localEngine)
      const installed = Boolean(model?.installed)
      const customDir = typeof ep.modelDir === 'string' ? ep.modelDir.trim() : ''
      const phase = String(model?.phase || 'idle')
      const totalBytes = Number(model?.totalBytes || 0)
      const pct = totalBytes > 0 ? Math.min(100, Math.max(0, Math.round((Number(model?.completedBytes || 0) / totalBytes) * 100))) : 0
      const busy = phase === 'checking' || phase === 'downloading' || phase === 'verifying'
      const totalMB = totalBytes > 0 ? Math.round(totalBytes / 1024 / 1024) : (LOCAL_FALLBACK_MB[localEngine] || 0)
      const title = LOCAL_TITLES[p.protocol] ? (lang === 'zh' ? LOCAL_TITLES[p.protocol][0] : LOCAL_TITLES[p.protocol][1]) : p.protocol
      const meta = LOCAL_META[p.protocol] ? (lang === 'zh' ? LOCAL_META[p.protocol][0] : LOCAL_META[p.protocol][1]) : ''
      const statusText = customDir ? T('使用自定义模型目录', 'Custom model directory', lang) : installed ? T('模型已就绪', 'Model ready', lang) : busy ? T('准备中…', 'Preparing…', lang) : phase === 'error' ? T('准备失败', 'Preparation failed', lang) : T('可按需下载', 'Optional download', lang)
      const statusClass = customDir ? 'dshcv-tag dshcv-tag-info' : installed ? 'dshcv-tag dshcv-tag-ok' : busy ? 'dshcv-tag dshcv-tag-info' : phase === 'error' ? 'dshcv-tag dshcv-tag-warn' : 'dshcv-tag'
      const modelDirId = fieldDomId(p.id, kind, 'modelDir')
      const voiceId = fieldDomId(p.id, kind, 'voice')
      const speedId = fieldDomId(p.id, kind, 'speed')
      const phaseLabel = phase === 'downloading' ? T('下载', 'downloading', lang) : phase === 'verifying' ? T('校验', 'verifying', lang) : T('检查', 'checking', lang)
      return (
        <div key={kind} className="dshcv-endpoint">
          <div className="dshcv-endpoint-head">
            <h4 className="dshcv-endpoint-title">{title}</h4>
            <span className={statusClass}>{statusText}</span>
          </div>
          {meta && <div className="dshcv-model-line" style={{ marginBottom: 8 }}>{meta}</div>}
          {(p.protocol === 'local-vits' || p.protocol === 'local-melo') && (
            <div className="dshcv-grid" style={{ marginBottom: 10 }}>
              {p.protocol === 'local-vits' && (
                <div className="dshcv-field">
                  <label htmlFor={voiceId}>{T('说话人', 'Speaker', lang)}</label>
                  <select id={voiceId} className="dshcv-select" value={ep.voice || 'suyingxue'} onChange={(e) => updateEndpoint(p.id, kind, 'voice', e.target.value)}>
                    {(modelInfo.voices.length ? modelInfo.voices : [{ id: 'suyingxue', label: '素映雪' }]).map((v: any) => <option key={v.id} value={v.id}>{v.label + ' (' + v.id + ')'}</option>)}
                  </select>
                </div>
              )}
              <div className="dshcv-field dshcv-field-narrow">
                <label htmlFor={speedId}>{T('语速（0.5–2.0）', 'Speed (0.5–2.0)', lang)}</label>
                <input id={speedId} className="dshcv-input" type="number" step="0.05" min="0.5" max="2" value={ep.speed ?? 1} onChange={(e) => updateEndpoint(p.id, kind, 'speed', e.target.value === '' ? 1 : Number(e.target.value) || 1)} />
              </div>
            </div>
          )}
          <div className="dshcv-field">
            <label htmlFor={modelDirId}>{T('自定义模型目录（可选；留空则使用插件下载的内置模型）', 'Custom model directory (optional; blank = plugin-managed model)', lang)}</label>
            <input id={modelDirId} className="dshcv-input dshcv-mono" value={ep.modelDir || ''} spellCheck={false} placeholder={kind === 'stt' ? (p.protocol === 'local-paraformer' ? '~/models/paraformer' : '~/models/sensevoice') : (p.protocol === 'local-melo' ? '~/models/melo-tts' : '~/models/vits-zh-ll')} onChange={(e) => updateEndpoint(p.id, kind, 'modelDir', e.target.value)} />
          </div>
          {customDir ? (
            <div className="dshcv-model-box" style={{ marginTop: 10 }}>
              <div className="dshcv-model-line">{T('使用你自己的 sherpa-onnx 模型目录：不会下载或校验插件内置模型，请确认目录内包含对应格式的模型文件。', 'Using your own sherpa-onnx model directory: no plugin download or hash check; make sure it contains the matching model files.', lang)}</div>
            </div>
          ) : (
            <div className="dshcv-model-box" style={{ marginTop: 10 }}>
              {busy ? (
                <>
                  <div className="dshcv-model-line">
                    {T('正在准备模型', 'Preparing model', lang)}（{phaseLabel}）{model?.file ? ' · ' + model.file : ''}
                    <span style={{ float: 'right', marginLeft: 8 }}>{pct}%</span>
                  </div>
                  <div className="dshcv-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={T('准备本地模型', 'Preparing local model', lang)}>
                    <div className="dshcv-progress-fill" style={{ width: pct + '%' }} />
                  </div>
                </>
              ) : installed ? (
                <div className="dshcv-model-box-head">
                  <div className="dshcv-ok-line">✓ {T('模型已就绪（约 ' + totalMB + ' MB），离线可用', 'Model ready (~' + totalMB + ' MB), available offline', lang)}</div>
                  <button type="button" className="dshcv-btn" disabled={saving} onClick={() => { void prepareModel(localEngine, true) }}>{T('重新校验', 'Verify again', lang)}</button>
                </div>
              ) : (
                <>
                  <div className="dshcv-model-line">{T('尚未下载（约 ' + totalMB + ' MB，可选）。只有点击下方按钮才会联网下载并校验；也可以改用云端服务、本机服务或上面的自定义模型目录。', 'Not downloaded (~' + totalMB + ' MB, optional). Nothing is fetched until you click below; you can also use a cloud provider, a local server, or the custom model directory above.', lang)}</div>
                  {model?.error && <div className="dshcv-model-line dshcv-err">{model.error}</div>}
                  <div className="dshcv-model-actions">
                    <button type="button" className="dshcv-btn dshcv-btn-accent" disabled={saving} onClick={() => { void prepareModel(localEngine) }}>{T('下载并准备本地模型（可选）', 'Download and prepare local model (optional)', lang)}</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )
    }

    const keyName = p.id + ':' + kind
    const cleared = clearKeys.has(keyName)
    const hasKey = Boolean(ep.hasKey)
    const baseUrlId = fieldDomId(p.id, kind, 'baseUrl')
    const modelId = fieldDomId(p.id, kind, 'model')
    const apiKeyId = fieldDomId(p.id, kind, 'apiKey')
    const languageId = fieldDomId(p.id, kind, 'language')
    const voiceId = fieldDomId(p.id, kind, 'voice')
    const formatId = fieldDomId(p.id, kind, 'responseFormat')
    const speedId = fieldDomId(p.id, kind, 'speed')
    const pathId = fieldDomId(p.id, kind, 'path')
    const headerId = fieldDomId(p.id, kind, 'apiKeyHeader')
    const prefixId = fieldDomId(p.id, kind, 'apiKeyPrefix')
    const extraId = fieldDomId(p.id, kind, kind === 'stt' ? 'prompt' : 'instructions')
    const statusTag = cleared
      ? <span className="dshcv-tag dshcv-tag-warn">{T('保存后将清除已保存的 Key', 'Saved key will be cleared on save', lang)}</span>
      : hasKey ? <span className="dshcv-tag dshcv-tag-ok">{T('Key 已保存', 'Key saved', lang)}</span> : <span className="dshcv-tag">{T('未保存 Key', 'No key', lang)}</span>
    return (
      <div key={kind} className="dshcv-endpoint">
        <div className="dshcv-endpoint-head">
          <h4 className="dshcv-endpoint-title">{kind === 'stt' ? T('语音识别（STT）', 'Speech recognition (STT)', lang) : T('语音合成（TTS）', 'Speech synthesis (TTS)', lang)}</h4>
          {statusTag}
        </div>
        <div className="dshcv-grid">
          <div className="dshcv-field">
            <label htmlFor={baseUrlId}>Base URL</label>
            <input id={baseUrlId} className="dshcv-input" value={ep.baseUrl || ''} placeholder="https://api.openai.com/v1" spellCheck={false} onChange={(e) => updateEndpoint(p.id, kind, 'baseUrl', e.target.value)} />
          </div>
          <div className="dshcv-field">
            <label htmlFor={modelId}>{T('模型', 'Model', lang)}</label>
            <input id={modelId} className="dshcv-input" value={ep.model || ''} spellCheck={false} onChange={(e) => updateEndpoint(p.id, kind, 'model', e.target.value)} />
          </div>
          <div className="dshcv-field">
            <label htmlFor={apiKeyId}>API Key</label>
            <input id={apiKeyId} className="dshcv-input" type="password" autoComplete="off" spellCheck={false} disabled={cleared} value={cleared ? '' : (newKeys[keyName] || '')} placeholder={cleared ? T('保存后将清除', 'Will be cleared on save', lang) : hasKey ? T('留空保持不变', 'Leave blank to keep', lang) : 'sk-...'} onChange={(e) => setNewKeys((prev) => ({ ...prev, [keyName]: e.target.value }))} />
          </div>
        </div>
        <div className="dshcv-grid" style={{ marginTop: 10 }}>
          {kind === 'stt' ? (
            <div className="dshcv-field">
              <label htmlFor={languageId}>{T('识别语言（留空用默认值，auto = 自动）', 'Language (blank = default, auto = detect)', lang)}</label>
              <input id={languageId} className="dshcv-input" value={ep.language || ''} placeholder="zh" onChange={(e) => updateEndpoint(p.id, kind, 'language', e.target.value)} />
            </div>
          ) : (
            <>
              <div className="dshcv-field">
                <label htmlFor={voiceId}>{T('音色（voice）', 'Voice', lang)}</label>
                <input id={voiceId} className="dshcv-input" value={ep.voice || ''} placeholder="alloy" onChange={(e) => updateEndpoint(p.id, kind, 'voice', e.target.value)} />
              </div>
              <div className="dshcv-field">
                <label htmlFor={formatId}>{T('返回格式', 'Format', lang)}</label>
                <select id={formatId} className="dshcv-select" value={ep.responseFormat || 'mp3'} onChange={(e) => updateEndpoint(p.id, kind, 'responseFormat', e.target.value)}>
                  {['mp3', 'wav', 'opus', 'aac', 'flac'].map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div className="dshcv-field">
                <label htmlFor={speedId}>{T('语速', 'Speed', lang)}</label>
                <input id={speedId} className="dshcv-input" type="number" step="0.05" min="0.25" max="4" value={ep.speed ?? ''} onChange={(e) => updateEndpoint(p.id, kind, 'speed', e.target.value === '' ? undefined : Number(e.target.value))} />
              </div>
            </>
          )}
        </div>
        {hasKey && (
          <label className="dshcv-check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={cleared} onChange={(e) => {
              const on = e.target.checked
              toggleClear(keyName, on)
              if (on) setNewKeys((prev) => { const next = { ...prev }; delete next[keyName]; return next })
            }} />
            <span>{T('清除已保存的 API Key', 'Clear saved API key', lang)}</span>
          </label>
        )}
        <details className="dshcv-adv" style={{ marginTop: 10 }}>
          <summary>{T('高级选项（接口路径、鉴权头等）', 'Advanced (path, auth header, and more)', lang)}</summary>
          <div className="dshcv-adv-body">
            <div className="dshcv-grid">
              <div className="dshcv-field">
                <label htmlFor={pathId}>{T('接口路径', 'Path', lang)}</label>
                <input id={pathId} className="dshcv-input dshcv-mono" value={ep.path || ''} placeholder={kind === 'stt' ? '/audio/transcriptions' : '/audio/speech'} onChange={(e) => updateEndpoint(p.id, kind, 'path', e.target.value)} />
              </div>
              <div className="dshcv-field">
                <label htmlFor={headerId}>{T('API Key 请求头', 'API key header', lang)}</label>
                <input id={headerId} className="dshcv-input dshcv-mono" value={ep.apiKeyHeader || ''} placeholder="Authorization" onChange={(e) => updateEndpoint(p.id, kind, 'apiKeyHeader', e.target.value)} />
              </div>
              <div className="dshcv-field">
                <label htmlFor={prefixId}>{T('前缀', 'Prefix', lang)}</label>
                <input id={prefixId} className="dshcv-input dshcv-mono" value={ep.apiKeyPrefix || ''} placeholder="Bearer " onChange={(e) => updateEndpoint(p.id, kind, 'apiKeyPrefix', e.target.value)} />
              </div>
              <div className="dshcv-field">
                <label htmlFor={extraId}>{kind === 'stt' ? T('提示词（prompt）', 'Prompt', lang) : T('风格指令（instructions）', 'Instructions', lang)}</label>
                <input id={extraId} className="dshcv-input" value={(kind === 'stt' ? ep.prompt : ep.instructions) || ''} onChange={(e) => updateEndpoint(p.id, kind, kind === 'stt' ? 'prompt' : 'instructions', e.target.value)} />
              </div>
            </div>
          </div>
        </details>
      </div>
    )
  }

  const behavior = draft?.behavior || {}
  const presetOrder = (pr: ProviderPresetLike): number => { const i = LOCAL_PRESET_ORDER.indexOf(pr.id); return i === -1 ? 99 : i }
  const builtinLocal = presets.filter((pr) => pr.protocol.startsWith('local-')).sort((a, b) => presetOrder(a) - presetOrder(b))
  const localServers = presets.filter((pr) => pr.id.startsWith('local-') && !pr.protocol.startsWith('local-')).sort((a, b) => presetOrder(a) - presetOrder(b))
  const cloudPresets = presets.filter((pr) => !pr.id.startsWith('local-'))
  const renderPresetChips = (list: ProviderPresetLike[]): React.ReactNode => list.map((pr) => {
    const exists = providers.some((p: any) => p.id === pr.id)
    const copy = presetCopy(pr, lang)
    return (
      <button key={pr.id} type="button" className="dshcv-chip" disabled={exists} title={copy.description} aria-label={exists ? T('已添加：' + copy.name, 'Added: ' + copy.name, lang) : T('添加：' + copy.name, 'Add: ' + copy.name, lang)} onClick={() => addProvider(pr)}>
        <span aria-hidden="true">{exists ? '✓' : '+'}</span>{copy.name}
      </button>
    )
  })

  return (
    <div className="dshcv-settings">
      <style>{CSS}</style>
      <div className="dshcv-hero">
        <span className="dshcv-hero-icon" aria-hidden="true"><MicIcon size={20} /></span>
        <div className="dshcv-hero-body">
          <p className="dshcv-hero-text">{T('在会话输入框右侧点击麦克风即可开始；回复会逐句朗读，开口即可打断。', 'Click the microphone beside the composer to start; replies are spoken sentence by sentence and you can interrupt by speaking.', lang)}</p>
          <div className="dshcv-hero-chips">
            <span className="dshcv-pill">{T('云端 / 本地模型均可', 'Cloud or local models', lang)}</span>
            <span className="dshcv-pill">{T('API Key 仅保存在宿主', 'API keys stay on the host', lang)}</span>
            <span className="dshcv-pill">{T('本地模型与音频不出本机', 'Local models and audio stay on this machine', lang)}</span>
          </div>
        </div>
      </div>
      {status && (
        <div className="dshcv-alert" data-kind={status.kind} role={status.kind === 'err' ? 'alert' : 'status'}>
          <span className="dshcv-alert-icon" aria-hidden="true">{status.kind === 'ok' ? '✓' : status.kind === 'err' ? '!' : 'i'}</span>
          <div className="dshcv-alert-body">{status.text}</div>
          {!draft && status.kind === 'err' && <button type="button" className="dshcv-btn" onClick={() => { setStatus(null); void load() }}>{T('重试', 'Retry', lang)}</button>}
          <button type="button" className="dshcv-iconbtn" aria-label={T('关闭提示', 'Dismiss', lang)} onClick={() => setStatus(null)}><span aria-hidden="true">×</span></button>
        </div>
      )}
      {config?.warning && (
        <div className="dshcv-alert" data-kind="warn" role="status">
          <span className="dshcv-alert-icon" aria-hidden="true">!</span>
          <div className="dshcv-alert-body">{config.warning}</div>
        </div>
      )}
      {!draft && !status && (
        <div className="dshcv-loading" role="status"><span className="dshcv-spinner" aria-hidden="true" /><span>{T('正在加载设置…', 'Loading settings…', lang)}</span></div>
      )}
      {!draft && status?.kind === 'err' && (
        <div className="dshcv-empty">{T('无法读取设置。请确认 DSH 宿主正在运行，然后点击上面的「重试」。', 'Settings could not be loaded. Make sure the DSH host is running, then click Retry above.', lang)}</div>
      )}
      {draft && (
        <>
          <div className="dshcv-card">
            <div className="dshcv-section-head">
              <h3 className="dshcv-section-title">{T('添加服务商', 'Add a provider', lang)}</h3>
              <span className="dshcv-tag">{T('已添加 ' + providers.length + ' 个', providers.length + ' added', lang)}</span>
            </div>
            <p className="dshcv-section-desc">{T('本地模型完全按需、不会自动下载；云端服务商只需填好 API Key。先选一个预设开始。', 'Local models are strictly opt-in and never downloaded automatically; cloud providers just need an API key. Start from a preset.', lang)}</p>
            <div className="dshcv-add-group">
              <div className="dshcv-add-label">{T('内置本地模型（可选下载）', 'Built-in local models (optional download)', lang)}</div>
              <div className="dshcv-chips">{renderPresetChips(builtinLocal)}</div>
            </div>
            {localServers.length > 0 && (
              <div className="dshcv-add-group">
                <div className="dshcv-add-label">{T('本机运行的服务（不下载模型）', 'Local servers (no model download)', lang)}</div>
                <div className="dshcv-chips">{renderPresetChips(localServers)}</div>
              </div>
            )}
            <div className="dshcv-add-group">
              <div className="dshcv-add-label">{T('云端服务商', 'Cloud providers', lang)}</div>
              <div className="dshcv-chips">
                {renderPresetChips(cloudPresets)}
                <button type="button" className="dshcv-chip" onClick={addCustom}><span aria-hidden="true">+</span>{T('自定义服务商', 'Custom provider', lang)}</button>
              </div>
            </div>
            {builtinLocal.length > 0 && (
              <p className="dshcv-inline-note">{T('轻量组合（Paraformer + MeloTTS）约 139 MB；SenseVoice 与 VITS 是高质量可选档。', 'Lightweight pair (Paraformer + MeloTTS) is ~139 MB; SenseVoice and VITS are higher-quality options.', lang)}</p>
            )}
          </div>
          {providers.length === 0 ? (
            <div className="dshcv-empty">{T('还没有服务商。从上面的预设里添加一个，或添加自定义服务商；添加后在这里填写配置。', 'No providers yet. Add a preset above or a custom provider, then configure it here.', lang)}</div>
          ) : (
            <>
              <div className="dshcv-section-head" style={{ marginTop: 2 }}>
                <h3 className="dshcv-section-title">{T('已添加的服务商', 'Added providers', lang)}</h3>
                <span className="dshcv-section-desc">{T('修改后点击底部「保存设置」生效', 'Click “Save settings” at the bottom to apply changes', lang)}</span>
              </div>
              {providers.map((p: any) => (
                <div key={p.id} className="dshcv-card">
                  <div className="dshcv-provider-head">
                    <input className="dshcv-name-input" value={p.name || ''} placeholder={T('服务商名称', 'Provider name', lang)} aria-label={T('显示名称', 'Display name', lang)} title={T('点击修改显示名称', 'Click to rename', lang)} onChange={(e) => updateProviderName(p.id, e.target.value)} />
                    <span className="dshcv-tags"><span className="dshcv-tag">{protocolLabel(p.protocol, lang)}</span></span>
                    <button type="button" className="dshcv-btn dshcv-btn-danger" aria-label={T('移除 ' + (p.name || p.id), 'Remove ' + (p.name || p.id), lang)} onClick={() => removeProvider(p.id)}>{T('移除', 'Remove', lang)}</button>
                  </div>
                  {renderEndpoint(p, 'stt')}
                  {renderEndpoint(p, 'tts')}
                </div>
              ))}
            </>
          )}
          {providers.length > 0 && (
            <div className="dshcv-card">
              <div className="dshcv-section-head">
                <h3 className="dshcv-section-title">{T('默认服务与试听', 'Defaults & preview', lang)}</h3>
              </div>
              <div className="dshcv-grid-wide">
                <div className="dshcv-field">
                  <label htmlFor="dshcv-default-stt">{T('默认语音识别（STT）', 'Default STT provider', lang)}</label>
                  <select id="dshcv-default-stt" className="dshcv-select" value={draft.sttProviderId || ''} onChange={(e) => updateDraft((prev) => ({ ...prev, sttProviderId: e.target.value }))}>
                    <option value="">{T('未选择', 'None', lang)}</option>
                    {providers.filter((p: any) => p.stt).map((p: any) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
                  </select>
                </div>
                <div className="dshcv-field">
                  <label htmlFor="dshcv-default-tts">{T('默认语音合成（TTS）', 'Default TTS provider', lang)}</label>
                  <select id="dshcv-default-tts" className="dshcv-select" value={draft.ttsProviderId || ''} onChange={(e) => updateDraft((prev) => ({ ...prev, ttsProviderId: e.target.value }))}>
                    <option value="">{T('未选择（只语音输入，不朗读）', 'None (voice input only)', lang)}</option>
                    {providers.filter((p: any) => p.tts).map((p: any) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
                  </select>
                </div>
              </div>
              <div className="dshcv-divider" />
              <div className="dshcv-subhead">{T('试听 TTS', 'Preview TTS', lang)}</div>
              <div className="dshcv-preview-row">
                <div className="dshcv-field">
                  <label htmlFor="dshcv-preview-text">{T('试听文本', 'Preview text', lang)}</label>
                  <input id="dshcv-preview-text" className="dshcv-input" value={testText} onChange={(e) => setTestText(e.target.value)} />
                </div>
                <button type="button" className="dshcv-btn" disabled={previewLoading || (!previewing && !draft.ttsProviderId)} onClick={() => { void testTts() }}>{previewLoading ? T('合成中…', 'Synthesizing…', lang) : previewing ? T('停止试听', 'Stop preview', lang) : T('试听已保存的 TTS', 'Preview saved TTS', lang)}</button>
              </div>
              <p className="dshcv-inline-note">
                {!draft.ttsProviderId
                  ? T('尚未选择默认 TTS；请先在上面选择，保存后再试听。', 'No default TTS selected yet; choose one above and save before previewing.', lang)
                  : dirty
                    ? T('当前有未保存的修改；试听使用已保存的 TTS 配置。', 'You have unsaved changes; preview uses the saved TTS configuration.', lang)
                    : T('使用已保存的 TTS 配置；修改后请先保存再试听。', 'Uses the saved TTS configuration; save changes before previewing.', lang)}
              </p>
              {previewStatus && (
                <div className="dshcv-alert" data-kind={previewStatus.kind} role={previewStatus.kind === 'err' ? 'alert' : 'status'}>
                  <span className="dshcv-alert-icon" aria-hidden="true">{previewStatus.kind === 'ok' ? '✓' : '!'}</span>
                  <div className="dshcv-alert-body">{previewStatus.text}</div>
                </div>
              )}
            </div>
          )}
          <div className="dshcv-card">
            <div className="dshcv-section-head">
              <h3 className="dshcv-section-title">{T('对话行为', 'Conversation behavior', lang)}</h3>
            </div>
            <p className="dshcv-section-desc">{T('服务商修改会在下一次请求生效；对话行为在重新进入语音模式时读取。', 'Provider changes apply to the next request; behavior settings are read when you next enter voice mode.', lang)}</p>
            <div className="dshcv-check-grid">
              <label className="dshcv-check"><input type="checkbox" checked={behavior.autoSend !== false} onChange={(e) => patchBehavior('autoSend', e.target.checked)} /><span>{T('说完自动发送', 'Auto-send after speech', lang)}</span></label>
              <label className="dshcv-check"><input type="checkbox" checked={behavior.readAloud !== 'off'} onChange={(e) => patchBehavior('readAloud', e.target.checked ? 'voice' : 'off')} /><span>{T('朗读回复', 'Read replies aloud', lang)}</span></label>
              <label className="dshcv-check"><input type="checkbox" checked={behavior.voiceCommands !== false} onChange={(e) => patchBehavior('voiceCommands', e.target.checked)} /><span>{T('语音停止指令（“停止朗读”“停止任务”）', 'Spoken stop commands', lang)}</span></label>
              <label className="dshcv-check"><input type="checkbox" checked={behavior.partialPreview === true} onChange={(e) => patchBehavior('partialPreview', e.target.checked)} /><span>{T('边说边出字（多次调用 STT；本地模型会增加 CPU 占用）', 'Live captions (repeated STT calls; local models use more CPU)', lang)}</span></label>
            </div>
            <div className="dshcv-divider" />
            <div className="dshcv-subhead">{T('打断方式', 'Barge-in', lang)}</div>
            <div className="dshcv-grid-wide">
              <div className="dshcv-field">
                <label htmlFor="dshcv-interrupt-mode">{T('执行中插话方式', 'Interrupt mode while busy', lang)}</label>
                <select id="dshcv-interrupt-mode" className="dshcv-select" value={behavior.interruptMode || 'steer'} onChange={(e) => patchBehavior('interruptMode', e.target.value)}>
                  <option value="steer">{T('插话（steer，注入当前回合继续执行）', 'Steer (inject into the running turn)', lang)}</option>
                  <option value="cancel">{T('取消当前任务，再发送新指令', 'Cancel the running task, then send', lang)}</option>
                  <option value="queue">{T('排队，等当前回合结束后发送', 'Queue after the current turn', lang)}</option>
                </select>
              </div>
              <div className="dshcv-field">
                <label htmlFor="dshcv-bargein-mode">{T('朗读时打断方式', 'Barge-in mode while speaking', lang)}</label>
                <select id="dshcv-bargein-mode" className="dshcv-select" value={behavior.bargeInMode || 'auto'} onChange={(e) => patchBehavior('bargeInMode', e.target.value)}>
                  <option value="auto">{T('自动：开口即打断（建议耳机）', 'Auto: speak to interrupt (headphones recommended)', lang)}</option>
                  <option value="manual">{T('手动：点“停止朗读”按钮（外放推荐）', 'Manual: use Stop speaking button (speakers)', lang)}</option>
                  <option value="off">{T('关闭：朗读时忽略麦克风', 'Off: ignore the mic while speaking', lang)}</option>
                </select>
              </div>
            </div>
            <p className="dshcv-section-desc">{T('朗读时开口会先停止播放并转写，再按“执行中插话方式”送达；外放环境建议耳机或使用手动打断。', 'Speaking during playback stops audio first and transcribes your instruction, then delivers it using the interrupt mode; use headphones or manual barge-in with speakers.', lang)}</p>
            <div className="dshcv-divider" />
            <div className="dshcv-subhead">{T('识别与唤醒', 'Recognition & wake word', lang)}</div>
            <div className="dshcv-grid-wide">
              <div className="dshcv-field">
                <label htmlFor="dshcv-behavior-vad">{T('输入灵敏度', 'Input sensitivity', lang)}</label>
                <select id="dshcv-behavior-vad" className="dshcv-select" value={behavior.vadSensitivity || 'normal'} onChange={(e) => patchBehavior('vadSensitivity', e.target.value)}>
                  <option value="low">{T('低（抗噪优先，适合嘈杂环境）', 'Low (noise-resistant, for noisy rooms)', lang)}</option>
                  <option value="normal">{T('标准（默认）', 'Standard (default)', lang)}</option>
                  <option value="high">{T('高（安静环境，轻声也触发）', 'High (quiet rooms, soft speech also triggers)', lang)}</option>
                </select>
              </div>
              <div className="dshcv-field">
                <label htmlFor="dshcv-behavior-language">{T('默认识别语言', 'Default recognition language', lang)}</label>
                <input id="dshcv-behavior-language" className="dshcv-input" value={behavior.language || 'zh'} placeholder="zh" onChange={(e) => patchBehavior('language', e.target.value)} />
              </div>
              <div className="dshcv-field">
                <label htmlFor="dshcv-behavior-wakeword">{T('唤醒词（留空 = 免唤醒）', 'Wake word (blank = always listen)', lang)}</label>
                <input id="dshcv-behavior-wakeword" className="dshcv-input" value={behavior.wakeWord || ''} placeholder={T('例如：小沃', 'e.g. Hey Voxi', lang)} onChange={(e) => patchBehavior('wakeWord', e.target.value)} />
              </div>
            </div>
            <p className="dshcv-inline-note">{T('开始语音对话后会先用约 0.5 秒适应环境噪声。误触发多时把输入灵敏度调到「低」；安静环境轻声说话可调到「高」。', 'Voice mode spends ~0.5 s measuring the room before listening. Choose Low when background noise triggers too often, or High for quiet rooms and soft speech.', lang)}</p>
            <details className="dshcv-adv">
              <summary>{T('断句计时细节（毫秒）', 'Timing details (ms)', lang)}</summary>
              <div className="dshcv-adv-body">
                <div className="dshcv-grid">
                  <div className="dshcv-field">
                    <label htmlFor="dshcv-behavior-silence">{T('静音断句', 'Silence cutoff', lang)}</label>
                    <input id="dshcv-behavior-silence" className="dshcv-input" type="number" min="300" max="5000" step="50" value={behavior.silenceMs ?? 1000} onChange={(e) => patchBehavior('silenceMs', Number(e.target.value))} />
                  </div>
                  <div className="dshcv-field">
                    <label htmlFor="dshcv-behavior-minspeech">{T('最短语音', 'Min speech', lang)}</label>
                    <input id="dshcv-behavior-minspeech" className="dshcv-input" type="number" min="80" max="2000" step="20" value={behavior.minSpeechMs ?? 450} onChange={(e) => patchBehavior('minSpeechMs', Number(e.target.value))} />
                  </div>
                  <div className="dshcv-field">
                    <label htmlFor="dshcv-behavior-maxutterance">{T('单句最长', 'Max utterance', lang)}</label>
                    <input id="dshcv-behavior-maxutterance" className="dshcv-input" type="number" min="5000" max="120000" step="1000" value={behavior.maxUtteranceMs ?? 30000} onChange={(e) => patchBehavior('maxUtteranceMs', Number(e.target.value))} />
                  </div>
                </div>
              </div>
            </details>
          </div>
          <div className="dshcv-savebar">
            <div className="dshcv-save-msg" aria-live="polite">
              {saveError
                ? <span className="dshcv-msg dshcv-err" role="alert">{saveError}</span>
                : saving
                  ? null
                  : dirty
                    ? <span className="dshcv-tag dshcv-tag-warn">{T('有未保存的修改', 'Unsaved changes', lang)}</span>
                    : lastSaved
                      ? <span className="dshcv-tag dshcv-tag-ok">✓ {T('已保存', 'Saved', lang)}</span>
                      : <span className="dshcv-hint">{T('修改设置后请点击保存', 'Change settings, then save', lang)}</span>}
            </div>
            <div className="dshcv-save-actions">
              <button type="button" className="dshcv-btn" disabled={saving || !dirty} onClick={() => { stopPreview(); setStatus(null); setPreviewStatus(null); void load() }}>{T('撤销更改', 'Undo changes', lang)}</button>
              <button type="button" className="dshcv-btn dshcv-btn-primary" disabled={saving || !dirty} aria-busy={saving} onClick={() => { void save() }}>{saving ? T('保存中…', 'Saving…', lang) : T('保存设置', 'Save settings', lang)}</button>
            </div>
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
          console.warn(`[dsh-voxi] slot ${key} registration failed`, error)
          return undefined
        }
      })
    } catch (error) {
      console.warn(`[dsh-voxi] slot ${key} inject failed`, error)
    }
  }
  injectSlot('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right', id: 'voxi', order: 80,
  }, MicButton))
  injectSlot('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'voxi-status', order: 10,
  }, VoiceStatusBar))
  injectSlot('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'voxi', order: 110, label: () => T('Voxi 语音', 'Voxi'),
  }, VoiceSettingsView))
}
