window.__ModuleLoader__.load({ id: "dsh-cloud-voice", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  MicButton: () => MicButton,
  VoiceSettingsView: () => VoiceSettingsView,
  VoiceStatusBar: () => VoiceStatusBar,
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);
var import_react = require("react");

// src/client/audio.ts
var TARGET_RATE = 16e3;
function concatFloat(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
function resampleLinear(input, fromRate, toRate = TARGET_RATE) {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}
function encodeWav(samples, sampleRate = TARGET_RATE) {
  const dataLen = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const writeStr = (off2, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off2 + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataLen, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, Math.max(-32768, Math.min(32767, Math.round(s < 0 ? s * 32768 : s * 32767))), true);
    off += 2;
  }
  return new Uint8Array(buf);
}
function bytesToBase64(bytes) {
  let binary = "";
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)));
  }
  return btoa(binary);
}
function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
var VoiceRecorder = class {
  opts;
  cb;
  active = false;
  ending = false;
  stream = null;
  ctx = null;
  source = null;
  proc = null;
  silentGain = null;
  noiseFloor = 8e-3;
  state = "idle";
  preRoll = [];
  preRollSamples = 0;
  speechChunks = [];
  speechSamples = 0;
  voicedSamples = 0;
  silenceSamples = 0;
  bargeWindow = [];
  bargeWindowSamples = 0;
  bargeStreak = 0;
  barged = false;
  lastPartialAt = 0;
  partialInFlight = false;
  constructor(opts, cb) {
    this.opts = opts;
    this.cb = cb;
  }
  isActive() {
    return this.active;
  }
  async start() {
    if (this.active) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("microphone API unavailable");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    this.ending = false;
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", () => {
        if (this.active && !this.ending) this.cb.onTrackEnded?.();
      });
    }
    let ctx;
    try {
      ctx = new AudioContext({ sampleRate: TARGET_RATE });
    } catch {
      ctx = new AudioContext();
    }
    try {
      await ctx.resume();
    } catch {
    }
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(1024, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    source.connect(proc);
    proc.connect(silentGain);
    silentGain.connect(ctx.destination);
    proc.onaudioprocess = (ev) => {
      if (!this.active) return;
      const input = ev.inputBuffer.getChannelData(0);
      const frame = resampleLinear(new Float32Array(input), ctx.sampleRate, TARGET_RATE);
      this.handleFrame(frame);
    };
    this.stream = stream;
    this.ctx = ctx;
    this.source = source;
    this.proc = proc;
    this.silentGain = silentGain;
    this.active = true;
    this.resetUtterance();
  }
  /** Resume a suspended AudioContext (browsers may suspend it before the first decoded frame). */
  resume() {
    try {
      if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
    }
  }
  stop() {
    this.active = false;
    this.ending = true;
    try {
      if (this.proc) this.proc.onaudioprocess = null;
    } catch {
    }
    try {
      this.source?.disconnect();
    } catch {
    }
    try {
      this.proc?.disconnect();
    } catch {
    }
    try {
      this.silentGain?.disconnect();
    } catch {
    }
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
    } catch {
    }
    try {
      void this.ctx?.close();
    } catch {
    }
    this.stream = null;
    this.ctx = null;
    this.source = null;
    this.proc = null;
    this.silentGain = null;
    this.cb.onCapturing(false);
  }
  resetUtterance() {
    this.state = "idle";
    this.preRoll = [];
    this.preRollSamples = 0;
    this.speechChunks = [];
    this.speechSamples = 0;
    this.voicedSamples = 0;
    this.silenceSamples = 0;
    this.bargeWindow = [];
    this.bargeWindowSamples = 0;
    this.bargeStreak = 0;
    this.barged = false;
    this.lastPartialAt = 0;
    this.partialInFlight = false;
    this.cb.onCapturing(false);
  }
  handleFrame(frame) {
    if (!frame.length) return;
    const len = frame.length;
    const playing = this.opts.isPlaying();
    let sum = 0;
    for (let i = 0; i < len; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / len);
    if (playing && !this.barged) {
      if (this.opts.bargeInMode !== "auto") {
        this.bargeStreak = 0;
        return;
      }
      this.pushBarge(frame);
      const bargeThresh = Math.max(0.028, this.noiseFloor * 2.8 + 0.012);
      if (rms >= bargeThresh) this.bargeStreak += 1;
      else this.bargeStreak = 0;
      if (this.bargeStreak >= 3) {
        this.barged = true;
        this.state = "speech";
        this.speechChunks = [...this.bargeWindow];
        this.speechSamples = this.bargeWindowSamples;
        this.voicedSamples = this.bargeWindowSamples;
        this.silenceSamples = 0;
        this.bargeWindow = [];
        this.bargeWindowSamples = 0;
        this.bargeStreak = 0;
        this.lastPartialAt = Date.now();
        this.cb.onCapturing(true);
        this.cb.onBargeIn();
      }
      return;
    }
    const onsetThresh = Math.max(0.014, this.noiseFloor * 2.2 + 8e-3);
    if (this.state === "idle") {
      if (rms < Math.max(0.02, this.noiseFloor * 2)) {
        this.noiseFloor = Math.max(3e-3, Math.min(0.03, this.noiseFloor * 0.97 + Math.min(rms, 0.05) * 0.03));
      }
      this.pushPreRoll(frame);
      if (rms >= onsetThresh) {
        this.state = "speech";
        this.speechChunks = [...this.preRoll];
        this.speechSamples = this.preRollSamples;
        this.voicedSamples = len;
        this.silenceSamples = 0;
        this.preRoll = [];
        this.preRollSamples = 0;
        this.lastPartialAt = Date.now();
        this.cb.onCapturing(true);
      }
      return;
    }
    this.speechChunks.push(frame);
    this.speechSamples += len;
    if (rms >= onsetThresh * 0.75) {
      this.voicedSamples += len;
      this.silenceSamples = 0;
    } else {
      this.silenceSamples += len;
    }
    if (this.opts.partialPreview && !this.partialInFlight && this.silenceSamples < 16e3 * 0.4 && Date.now() - this.lastPartialAt >= 900) {
      this.lastPartialAt = Date.now();
      this.partialInFlight = true;
      const wav = encodeWav(concatFloat(this.speechChunks));
      try {
        const ret = this.cb.onPartial(wav);
        if (ret && typeof ret.then === "function") ret.finally(() => {
          this.partialInFlight = false;
        });
        else this.partialInFlight = false;
      } catch {
        this.partialInFlight = false;
      }
    }
    const silenceLimit = Math.round(this.opts.silenceMs * 16);
    const maxLimit = Math.round(this.opts.maxUtteranceMs * 16);
    if (this.silenceSamples >= silenceLimit || this.speechSamples >= maxLimit) {
      const ok = this.voicedSamples >= Math.round(this.opts.minSpeechMs * 16);
      const wav = ok ? encodeWav(concatFloat(this.speechChunks)) : null;
      this.resetUtterance();
      if (wav) this.cb.onUtterance(wav);
    }
  }
  pushPreRoll(frame) {
    this.preRoll.push(frame);
    this.preRollSamples += frame.length;
    const maxSamples = TARGET_RATE * 0.4;
    while (this.preRollSamples - this.preRoll[0].length >= maxSamples && this.preRoll.length > 1) {
      this.preRollSamples -= this.preRoll[0].length;
      this.preRoll.shift();
    }
  }
  pushBarge(frame) {
    this.bargeWindow.push(frame);
    this.bargeWindowSamples += frame.length;
    const maxSamples = TARGET_RATE * 1.2;
    while (this.bargeWindowSamples - this.bargeWindow[0].length >= maxSamples && this.bargeWindow.length > 1) {
      this.bargeWindowSamples -= this.bargeWindow[0].length;
      this.bargeWindow.shift();
    }
  }
};
var TtsPlayer = class {
  cb;
  ctx = null;
  queue = [];
  sources = /* @__PURE__ */ new Set();
  playing = false;
  epoch = 0;
  constructor(cb) {
    this.cb = cb;
  }
  isPlaying() {
    return this.playing;
  }
  warm() {
    try {
      const ctx = this.ensureContext();
      if (ctx.state === "suspended") void ctx.resume();
    } catch {
    }
  }
  ensureContext() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) throw new Error("Web Audio unavailable");
      this.ctx = new Ctor();
    }
    return this.ctx;
  }
  async enqueueBase64(b64, text) {
    const epoch = this.epoch;
    let bytes;
    try {
      bytes = base64ToBytes(b64);
    } catch {
      this.cb.onError("\u97F3\u9891\u6570\u636E\u65E0\u6548");
      return;
    }
    let ctx;
    try {
      ctx = this.ensureContext();
    } catch (e) {
      this.cb.onError(String(e.message || e));
      return;
    }
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
      }
    }
    let buffer;
    try {
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      buffer = await new Promise((resolve, reject) => {
        try {
          const p = ctx.decodeAudioData(ab, resolve, reject);
          if (p && typeof p.then === "function") p.then(resolve, reject);
        } catch (e) {
          reject(e);
        }
      });
    } catch {
      if (epoch === this.epoch) this.cb.onError("\u97F3\u9891\u89E3\u7801\u5931\u8D25");
      return;
    }
    if (epoch !== this.epoch) return;
    this.queue.push({ buffer, text });
    this.pump();
  }
  pump() {
    if (this.sources.size > 0) return;
    const item = this.queue.shift();
    if (!item) return;
    let ctx;
    try {
      ctx = this.ensureContext();
    } catch (e) {
      this.cb.onError(String(e.message || e));
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = item.buffer;
    src.connect(ctx.destination);
    this.sources.add(src);
    const wasPlaying = this.playing;
    this.playing = true;
    this.cb.onCaption(item.text);
    if (!wasPlaying) this.cb.onPlayingChange(true);
    src.onended = () => {
      this.sources.delete(src);
      if (this.sources.size > 0) return;
      if (this.queue.length > 0) {
        this.pump();
        return;
      }
      this.playing = false;
      this.cb.onPlayingChange(false);
    };
    try {
      src.start();
    } catch {
      this.sources.delete(src);
      this.playing = false;
      this.cb.onPlayingChange(false);
    }
  }
  stop() {
    this.epoch += 1;
    this.queue = [];
    const was = this.playing;
    for (const src of this.sources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
      }
    }
    this.sources.clear();
    this.playing = false;
    if (was) this.cb.onPlayingChange(false);
  }
};

// src/segmenter.ts
function stripWakeWord(text, wakeWord) {
  const original = String(text ?? "").trim();
  const wake = normalizeForWake(wakeWord);
  if (!wake) return { matched: true, rest: original };
  let count = 0;
  let i = 0;
  for (; i < original.length && count < wake.length; i++) {
    count += normalizeForWake(original[i]).length;
  }
  if (count !== wake.length) return { matched: false, rest: "" };
  if (normalizeForWake(original.slice(0, i)) !== wake) return { matched: false, rest: "" };
  const rest = original.slice(i).replace(/^[,，。.、!！?？:：;；\s]+/, "").trim();
  return { matched: true, rest };
}
function normalizeForWake(s) {
  return String(s ?? "").toLowerCase().replace(/[\s,，。.!！?？、:：;；"'“”‘’()（）]/g, "");
}

// src/client.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var BASE = "/cloud-voice";
var localeService = null;
function currentLang() {
  try {
    const active = localeService?.getSnapshot?.()?.active ?? localeService?.getLocale?.()?.active;
    if (typeof active === "string" && active) return active.toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
  }
  try {
    const docLang = typeof document !== "undefined" ? document.documentElement.lang : "";
    const nav = typeof navigator !== "undefined" ? navigator.language : "";
    return String(docLang || nav || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "en";
  }
}
function T(zh, en, lang) {
  return (lang ?? currentLang()) === "zh" ? zh : en;
}
function useLang() {
  const [lang, setLang] = (0, import_react.useState)(() => currentLang());
  (0, import_react.useEffect)(() => {
    const loc = localeService;
    if (!loc || typeof loc.subscribe !== "function") return;
    const off = loc.subscribe(() => setLang(currentLang()));
    return typeof off === "function" ? off : void 0;
  }, []);
  return lang;
}
async function fetchJson(url, init) {
  const res = await fetch(url, { credentials: "same-origin", ...init, headers: { ...init?.body ? { "content-type": "application/json" } : {}, ...init?.headers || {} } });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("application/json") ? await res.json().catch(() => null) : await res.text().catch(() => "");
  if (!res.ok) {
    const msg = data && typeof data === "object" && (data.error || data.code) ? String(data.error || data.code) : typeof data === "string" && data ? data.slice(0, 200) : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}
function postJson(path, body) {
  return fetchJson(`${BASE}${path}`, { method: "POST", body: JSON.stringify(body) });
}
var VoiceBus = class {
  ui = {
    active: false,
    activeSessionId: null,
    phase: "idle",
    partial: "",
    caption: "",
    userText: "",
    error: "",
    notice: "",
    playing: false,
    running: false,
    capturing: false,
    transcribing: false,
    sseDown: false,
    serverActive: null
  };
  player;
  controls = null;
  listeners = /* @__PURE__ */ new Set();
  sse = null;
  ownerLost = null;
  audioChain = Promise.resolve();
  constructor() {
    this.player = new TtsPlayer({
      onPlayingChange: (playing) => {
        this.setUi({ playing });
      },
      onCaption: (text) => {
        this.setUi({ caption: text });
      },
      onError: (message) => {
        this.setUi({ error: message });
      }
    });
  }
  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.ui;
  setOwnerLostHandler(fn) {
    this.ownerLost = fn;
  }
  setUi = (patch) => {
    this.ui = { ...this.ui, ...patch };
    for (const fn of this.listeners) fn();
  };
  ensureSse() {
    if (this.sse || typeof EventSource === "undefined") return;
    const es = new EventSource(`${BASE}/stream`);
    this.sse = es;
    es.onopen = () => {
      this.setUi({ sseDown: false });
    };
    es.onerror = () => {
      this.setUi({ sseDown: true });
    };
    es.addEventListener("mode", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        const active = typeof d.active === "string" ? d.active : null;
        this.setUi({ serverActive: active });
        const mine = this.ui.activeSessionId;
        if (this.ui.active && mine && active !== mine) {
          try {
            this.ownerLost?.();
          } catch {
          }
        }
      } catch {
      }
    });
    es.addEventListener("audio", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        const ui = this.ui;
        if (!ui.active || !ui.activeSessionId || d.sessionId !== ui.activeSessionId) return;
        if (typeof d.audio === "string" && d.audio) {
          const audio = d.audio;
          const text = typeof d.text === "string" ? d.text : "";
          this.audioChain = this.audioChain.then(() => this.player.enqueueBase64(audio, text)).catch(() => {
          });
        }
      } catch {
      }
    });
    es.addEventListener("stopped", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (this.ui.activeSessionId && d.sessionId === this.ui.activeSessionId) {
          this.player.stop();
          this.setUi({ caption: "", notice: T("\u5DF2\u505C\u6B62\u6717\u8BFB", "Playback stopped") });
        }
      } catch {
      }
    });
    es.addEventListener("tts-error", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (!this.ui.activeSessionId || d.sessionId === this.ui.activeSessionId) this.setUi({ error: String(d.message || T("\u8BED\u97F3\u5408\u6210\u5931\u8D25", "Speech synthesis failed")) });
      } catch {
      }
    });
    es.addEventListener("settings", () => {
    });
  }
  closeSse() {
    try {
      this.sse?.close();
    } catch {
    }
    this.sse = null;
  }
  dispose() {
    this.closeSse();
    this.player.stop();
  }
};
var bus = new VoiceBus();
function useVoiceUi() {
  return (0, import_react.useSyncExternalStore)(bus.subscribe, bus.getSnapshot);
}
var CSS = `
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
`;
function MicIcon({ size = 18 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "9", y: "3", width: "6", height: "11", rx: "3" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M5.5 11.5a6.5 6.5 0 0 0 13 0" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M12 18v3" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M8.5 21h7" })
  ] });
}
function errorMessage(e) {
  const name = e?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return T("\u6CA1\u6709\u9EA6\u514B\u98CE\u6743\u9650\uFF08\u6216\u9875\u9762\u4E0D\u662F\u5B89\u5168\u6765\u6E90\uFF09\u3002\u8BF7\u5728\u6D4F\u89C8\u5668\u5730\u5740\u680F\u5141\u8BB8\u9EA6\u514B\u98CE\u540E\u91CD\u8BD5\u3002", "Microphone permission denied (or the page is not a secure context). Allow microphone access and try again.");
  if (name === "NotFoundError" || name === "NotReadableError") return T("\u627E\u4E0D\u5230\u53EF\u7528\u7684\u9EA6\u514B\u98CE\uFF0C\u6216\u9EA6\u514B\u98CE\u88AB\u5176\u4ED6\u5E94\u7528\u5360\u7528\u3002", "No usable microphone found, or it is busy in another app.");
  if (e instanceof Error && e.message) return e.message;
  const s = String(e ?? "");
  return s || T("\u64CD\u4F5C\u5931\u8D25", "Operation failed");
}
var noopSelect = (sel) => sel(void 0);
var clientCtx = null;
function MicButton(props) {
  const lang = useLang();
  const ui = useVoiceUi();
  const { sessionId, useSession, useInput, inputActions } = props;
  const useSessionHook = useSession ?? noopSelect;
  const useInputHook = useInput ?? noopSelect;
  const running = useSessionHook((s) => s?.running === true) === true;
  const draft = useInputHook((s) => typeof s?.draft === "string" ? s.draft : "");
  const inputPhase = useInputHook((s) => s?.phase);
  const [capturing, setCapturing] = (0, import_react.useState)(false);
  const [pendingCount, setPendingCount] = (0, import_react.useState)(0);
  const activeRef = (0, import_react.useRef)(false);
  const startingRef = (0, import_react.useRef)(false);
  const sessionIdRef = (0, import_react.useRef)(sessionId);
  const runningRef = (0, import_react.useRef)(false);
  const draftRef = (0, import_react.useRef)("");
  const phaseRef = (0, import_react.useRef)(void 0);
  const inputActionsRef = (0, import_react.useRef)(void 0);
  const behaviorRef = (0, import_react.useRef)({});
  const recorderRef = (0, import_react.useRef)(null);
  const utteranceChainRef = (0, import_react.useRef)(Promise.resolve());
  const stopReadingRef = (0, import_react.useRef)(() => {
  });
  const cancelTaskRef = (0, import_react.useRef)(async () => {
  });
  const stopVoiceRef = (0, import_react.useRef)(async () => {
  });
  const partialRef = (0, import_react.useRef)(async () => {
  });
  const bargeRef = (0, import_react.useRef)(() => {
  });
  const queueUtteranceRef = (0, import_react.useRef)(() => {
  });
  const deliverRef = (0, import_react.useRef)(async () => {
  });
  sessionIdRef.current = sessionId;
  runningRef.current = running;
  draftRef.current = draft;
  phaseRef.current = inputPhase;
  inputActionsRef.current = inputActions;
  const transcribing = pendingCount > 0;
  const phase = !ui.active ? "idle" : ui.playing ? "speaking" : transcribing ? "transcribing" : running ? "thinking" : capturing ? "hearing" : "listening";
  const activeHere = ui.active && (!ui.activeSessionId || ui.activeSessionId === sessionId);
  (0, import_react.useEffect)(() => {
    if (!ui.active || ui.activeSessionId === sessionId) bus.setUi({ running, capturing, transcribing, phase });
  }, [running, capturing, transcribing, phase, ui.active, ui.activeSessionId, sessionId]);
  const stopReading = () => {
    bus.player.stop();
    const sid = sessionIdRef.current;
    if (sid) void postJson("/cancel", { sessionId: sid, reason: "stop-reading" }).catch(() => {
    });
  };
  stopReadingRef.current = stopReading;
  const cancelTask = async () => {
    const sid = sessionIdRef.current;
    stopReading();
    const session = sid ? clientCtx?.sessions?.binding?.(sid)?.session : null;
    if (runningRef.current && session?.cancel) {
      try {
        await session.cancel();
      } catch {
      }
    }
  };
  cancelTaskRef.current = cancelTask;
  const stopVoice = async () => {
    const wasActive = activeRef.current;
    activeRef.current = false;
    const sid = sessionIdRef.current;
    try {
      recorderRef.current?.stop();
    } catch {
    }
    recorderRef.current = null;
    bus.player.stop();
    setCapturing(false);
    setPendingCount(0);
    if (wasActive && sid) {
      try {
        await postJson("/toggle", { sessionId: sid, on: false });
      } catch {
      }
    }
    bus.setUi({ active: false, activeSessionId: null, phase: "idle", partial: "", caption: "", userText: "", error: "", notice: "", playing: false, capturing: false, transcribing: false });
  };
  stopVoiceRef.current = stopVoice;
  const partial = async (wav) => {
    if (!activeRef.current) return;
    try {
      const res = await postJson("/stt", { audioBase64: bytesToBase64(wav), mime: "audio/wav" });
      const text = typeof res?.text === "string" ? res.text.trim() : "";
      if (activeRef.current && text) bus.setUi({ partial: text });
    } catch {
    }
  };
  partialRef.current = partial;
  const handleBargeIn = () => {
    bus.player.stop();
    const sid = sessionIdRef.current;
    if (sid) void postJson("/cancel", { sessionId: sid, reason: "barge-in" }).catch(() => {
    });
    bus.setUi({ notice: T("\u5DF2\u505C\u6B62\u6717\u8BFB\uFF0C\u8BF7\u7EE7\u7EED\u8BF4\u2026", "Playback stopped \u2014 keep talking\u2026"), caption: "" });
  };
  bargeRef.current = handleBargeIn;
  const deliver = async (textRaw) => {
    let text = textRaw.trim();
    if (!text) return;
    const behavior = behaviorRef.current || {};
    const wake = typeof behavior.wakeWord === "string" ? behavior.wakeWord.trim() : "";
    if (wake) {
      const w = stripWakeWord(text, wake);
      if (!w.matched) {
        bus.setUi({ notice: T(`\u672A\u542C\u5230\u5524\u9192\u8BCD\u300C${wake}\u300D`, `Wake word "${wake}" not heard`) });
        return;
      }
      text = w.rest;
      if (!text) {
        bus.setUi({ notice: T("\u6211\u5728\uFF0C\u8BF7\u8BF4\u2026", "Listening\u2026") });
        return;
      }
    }
    if (behavior.voiceCommands !== false) {
      const norm = text.toLowerCase().replace(/[\s,，。.!！?？、]/g, "");
      const stopSpeech = ["\u505C\u6B62\u6717\u8BFB", "\u522B\u8BFB\u4E86", "\u522B\u8BF4\u4E86", "stopreading", "stopspeaking", "shutup"];
      const stopTask = ["\u505C\u6B62\u4EFB\u52A1", "\u53D6\u6D88\u4EFB\u52A1", "\u505C\u6B62\u64CD\u4F5C", "\u505C\u4E0B", "\u505C\u6B62", "\u53D6\u6D88", "stoptask", "stop", "cancel"];
      if (stopSpeech.includes(norm)) {
        stopReadingRef.current();
        return;
      }
      if (stopTask.includes(norm)) {
        void cancelTaskRef.current();
        return;
      }
    }
    bus.setUi({ caption: "", error: "", partial: "", userText: text });
    const actions = inputActionsRef.current;
    if (behavior.autoSend === false) {
      const cur = (draftRef.current || "").trim();
      try {
        actions?.setDraft?.(cur ? `${cur} ${text}` : text);
        bus.setUi({ notice: T("\u5DF2\u5199\u5165\u8F93\u5165\u6846\uFF0C\u8BF7\u6309\u56DE\u8F66\u53D1\u9001", "Inserted into the composer \u2014 press Enter to send") });
      } catch (e) {
        bus.setUi({ error: errorMessage(e) });
      }
      return;
    }
    const sid = sessionIdRef.current;
    if (!sid) {
      bus.setUi({ error: T("\u672A\u627E\u5230\u5F53\u524D\u4F1A\u8BDD", "No active session") });
      return;
    }
    const session = clientCtx?.sessions?.binding?.(sid)?.session;
    const interruptMode = behavior.interruptMode === "cancel" || behavior.interruptMode === "queue" ? behavior.interruptMode : "steer";
    const wasRunning = runningRef.current;
    let mode = "queue";
    if (wasRunning) {
      if (interruptMode === "steer") mode = "steer";
      else if (interruptMode === "cancel") {
        try {
          await session?.cancel?.();
        } catch {
        }
        mode = "queue";
      }
    }
    try {
      if (session && typeof session.prompt === "function") {
        let res = await session.prompt([{ type: "text", text }], mode);
        if ((!res || res.ok !== true) && mode === "steer") {
          const code = String(res?.error?.code || "");
          if (/steer[-_]unavailable|not[-_]running|no[-_]running|not[-_]steerable/i.test(code)) {
            res = await session.prompt([{ type: "text", text }], "queue");
          }
        }
        if (res && res.ok === true) {
          bus.setUi({ notice: mode === "steer" ? T("\u5DF2\u63D2\u8BDD\uFF0C\u6B63\u5728\u8C03\u6574\u2026", "Steered the running turn") : "" });
          return;
        }
        throw new Error(res?.error?.message || res?.error?.code || T("\u53D1\u9001\u5931\u8D25", "Send failed"));
      }
      if (!actions?.setDraft || !actions?.submit) throw new Error(T("\u5F53\u524D\u754C\u9762\u65E0\u6CD5\u53D1\u9001\u6D88\u606F", "Composer unavailable"));
      actions.setDraft(text);
      await new Promise((r) => setTimeout(r, 40));
      actions.submit();
    } catch (e) {
      bus.setUi({ error: errorMessage(e) });
      try {
        actions?.setDraft?.(text);
      } catch {
      }
    }
  };
  deliverRef.current = deliver;
  const queueUtterance = (wav) => {
    const run = async () => {
      if (!activeRef.current) return;
      setPendingCount((n) => n + 1);
      try {
        const res = await postJson("/stt", { audioBase64: bytesToBase64(wav), mime: "audio/wav" });
        if (!activeRef.current) return;
        bus.setUi({ partial: "" });
        const text = typeof res?.text === "string" ? res.text.trim() : "";
        if (text) await deliverRef.current(text);
      } catch (e) {
        if (activeRef.current) bus.setUi({ error: errorMessage(e) });
      } finally {
        setPendingCount((n) => Math.max(0, n - 1));
      }
    };
    utteranceChainRef.current = utteranceChainRef.current.then(run, run);
  };
  queueUtteranceRef.current = queueUtterance;
  const startVoice = async () => {
    if (startingRef.current || activeRef.current) return;
    const sid = sessionIdRef.current;
    if (!sid) {
      bus.setUi({ error: T("\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A\u4F1A\u8BDD", "Open a session first") });
      return;
    }
    startingRef.current = true;
    try {
      bus.setUi({ error: "", notice: "" });
      const cfg = await fetchJson(`${BASE}/config`);
      const st = cfg?.settings || {};
      const behavior = st.behavior || {};
      if (!st.sttProviderId) throw new Error(T("\u8BF7\u5148\u5728 \u8BBE\u7F6E \u2192 \u4E91\u8BED\u97F3 \u4E2D\u914D\u7F6E STT \u670D\u52A1\u5546", "Configure an STT provider in Settings \u2192 Cloud Voice first"));
      behaviorRef.current = behavior;
      const recorder = new VoiceRecorder({
        silenceMs: Number(behavior.silenceMs) || 1e3,
        minSpeechMs: Number(behavior.minSpeechMs) || 260,
        maxUtteranceMs: Number(behavior.maxUtteranceMs) || 3e4,
        bargeInMode: behavior.bargeInMode === "manual" || behavior.bargeInMode === "off" ? behavior.bargeInMode : "auto",
        partialPreview: behavior.partialPreview === true,
        isPlaying: () => bus.player.isPlaying()
      }, {
        onCapturing: (c) => {
          setCapturing(c);
        },
        onUtterance: (wav) => {
          queueUtteranceRef.current(wav);
        },
        onPartial: (wav) => partialRef.current(wav),
        onBargeIn: () => bargeRef.current(),
        onError: (m) => bus.setUi({ error: m }),
        onTrackEnded: () => {
          void stopVoiceRef.current().then(() => bus.setUi({ error: T("\u9EA6\u514B\u98CE\u8FDE\u63A5\u5DF2\u65AD\u5F00\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u540E\u91CD\u8BD5\u3002", "Microphone disconnected. Check the device and try again.") }));
        }
      });
      await recorder.start();
      recorderRef.current = recorder;
      try {
        bus.ensureSse();
        bus.player.warm();
        await postJson("/toggle", { sessionId: sid, on: true });
      } catch (e) {
        recorder.stop();
        recorderRef.current = null;
        throw e;
      }
      activeRef.current = true;
      bus.setUi({
        active: true,
        activeSessionId: sid,
        error: "",
        notice: st.ttsProviderId ? "" : T("\u5C1A\u672A\u914D\u7F6E TTS \u670D\u52A1\u5546\uFF1A\u53EA\u80FD\u8BED\u97F3\u8F93\u5165\uFF0C\u4E0D\u4F1A\u6717\u8BFB\u56DE\u590D", "No TTS provider configured: voice input only"),
        caption: "",
        partial: "",
        userText: "",
        playing: false
      });
    } catch (e) {
      bus.setUi({ error: errorMessage(e) });
      setCapturing(false);
    } finally {
      startingRef.current = false;
    }
  };
  (0, import_react.useEffect)(() => {
    bus.controls = {
      stopVoice: () => {
        void stopVoiceRef.current();
      },
      stopReading: () => stopReadingRef.current(),
      cancelTask: () => {
        void cancelTaskRef.current();
      }
    };
    bus.setOwnerLostHandler(() => {
      if (activeRef.current) void stopVoiceRef.current();
    });
    return () => {
      if (bus.controls) bus.controls = null;
      bus.setOwnerLostHandler(null);
    };
  }, []);
  (0, import_react.useEffect)(() => {
    return () => {
      void stopVoiceRef.current();
    };
  }, []);
  (0, import_react.useEffect)(() => {
    if (activeRef.current && sessionIdRef.current !== sessionId) void stopVoiceRef.current();
  }, [sessionId]);
  (0, import_react.useEffect)(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" || !activeRef.current) return;
      if (bus.player.isPlaying()) stopReadingRef.current();
      else void stopVoiceRef.current();
    };
    window.addEventListener("keydown", onKey);
    const onGesture = () => {
      bus.player.warm();
      recorderRef.current?.resume();
    };
    document.addEventListener("pointerdown", onGesture, { passive: true });
    document.addEventListener("keydown", onGesture, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onGesture);
      document.removeEventListener("keydown", onGesture);
    };
  }, []);
  const label = activeHere ? T("\u4E91\u8BED\u97F3\u5BF9\u8BDD\u8FDB\u884C\u4E2D\uFF0C\u70B9\u51FB\u7ED3\u675F", "Cloud voice is active \u2014 click to end") : ui.active ? T("\u4E91\u8BED\u97F3\u6B63\u5728\u53E6\u4E00\u4E2A\u4F1A\u8BDD\u4E2D\u8FDB\u884C\uFF0C\u70B9\u51FB\u7ED3\u675F\u5B83", "Cloud voice is active in another session \u2014 click to end it") : T("\u5F00\u59CB\u4E91\u8BED\u97F3\u5BF9\u8BDD", "Start cloud voice chat");
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: CSS }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        className: "dshcv-mic",
        "data-active": activeHere ? "true" : "false",
        "data-speaking": activeHere && ui.playing ? "true" : "false",
        "aria-pressed": activeHere,
        "aria-label": label,
        title: label,
        onClick: () => {
          if (activeHere) void stopVoiceRef.current();
          else if (ui.active) bus.controls?.stopVoice();
          else void startVoice();
        },
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MicIcon, {})
      }
    )
  ] });
}
function VoiceStatusBar({ sessionId }) {
  const lang = useLang();
  const ui = useVoiceUi();
  if (!ui.active && !ui.error && !ui.notice) return null;
  if (ui.active && ui.activeSessionId && sessionId && ui.activeSessionId !== sessionId) return null;
  const phaseLabel = {
    idle: "",
    listening: T("\u6B63\u5728\u8046\u542C\u2026", "Listening\u2026", lang),
    hearing: T("\u6B63\u5728\u542C\u4F60\u8BF4\u2026", "Hearing you\u2026", lang),
    transcribing: T("\u6B63\u5728\u8BC6\u522B\u2026", "Transcribing\u2026", lang),
    thinking: T("\u6B63\u5728\u601D\u8003 / \u6267\u884C\u2026", "Thinking / working\u2026", lang),
    speaking: T("\u6B63\u5728\u6717\u8BFB\u2026", "Speaking\u2026", lang),
    error: T("\u51FA\u9519\u4E86", "Error", lang)
  }[ui.phase];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: CSS }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-bar", role: "status", "aria-live": "polite", children: [
      ui.active && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-dot", "data-phase": ui.phase }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-phase", children: ui.active ? phaseLabel : T("\u4E91\u8BED\u97F3", "Cloud voice", lang) }),
      ui.active && ui.playing && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-hint", style: { margin: 0 }, children: T("\u53EF\u76F4\u63A5\u5F00\u53E3\u6253\u65AD", "Speak to interrupt", lang) }),
      ui.active && ui.caption && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dshcv-caption", title: ui.caption, children: [
        "\u{1F50A} ",
        ui.caption
      ] }),
      ui.active && ui.partial && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-caption", children: ui.partial }),
      ui.active && ui.userText && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dshcv-caption", title: ui.userText, children: [
        T("\u4F60\uFF1A", "You: ", lang),
        ui.userText
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { display: "inline-flex", flexWrap: "wrap", gap: "6px", marginLeft: "auto" }, children: [
        ui.active && ui.playing && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", onClick: () => bus.controls?.stopReading(), children: T("\u505C\u6B62\u6717\u8BFB", "Stop speaking", lang) }),
        ui.active && ui.running && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", onClick: () => bus.controls?.cancelTask(), children: T("\u505C\u6B62\u4EFB\u52A1", "Stop task", lang) }),
        ui.active && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", onClick: () => bus.controls?.stopVoice(), children: T("\u7ED3\u675F\u8BED\u97F3", "End voice", lang) }),
        !ui.active && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", onClick: () => bus.setUi({ error: "", notice: "" }), children: T("\u5173\u95ED\u63D0\u793A", "Dismiss", lang) })
      ] }),
      ui.notice && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-msg", children: ui.notice }),
      ui.error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-msg dshcv-err", role: "alert", children: ui.error }),
      ui.sseDown && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-msg dshcv-warn", children: T("\u4E0E\u5BBF\u4E3B\u7684\u5B9E\u65F6\u8FDE\u63A5\u5DF2\u65AD\u5F00\uFF0C\u6B63\u5728\u91CD\u8FDE\u2026", "Live connection lost \u2014 reconnecting\u2026", lang) })
    ] })
  ] });
}
function clone(x) {
  return JSON.parse(JSON.stringify(x));
}
function VoiceSettingsView() {
  const lang = useLang();
  const [config, setConfig] = (0, import_react.useState)(null);
  const [draft, setDraft] = (0, import_react.useState)(null);
  const [presets, setPresets] = (0, import_react.useState)([]);
  const [newKeys, setNewKeys] = (0, import_react.useState)({});
  const [clearKeys, setClearKeys] = (0, import_react.useState)(/* @__PURE__ */ new Set());
  const [status, setStatus] = (0, import_react.useState)(null);
  const [saving, setSaving] = (0, import_react.useState)(false);
  const [testing, setTesting] = (0, import_react.useState)(false);
  const [testText, setTestText] = (0, import_react.useState)("\u4F60\u597D\uFF0C\u6211\u662F\u4F60\u7684\u4E91\u8BED\u97F3\u52A9\u624B\u3002");
  const [modelInfo, setModelInfo] = (0, import_react.useState)({ models: [], voices: [] });
  const load = (0, import_react.useCallback)(async () => {
    try {
      const cfg = await fetchJson(`${BASE}/config`);
      setConfig(cfg);
      setPresets(Array.isArray(cfg?.presets) ? cfg.presets : []);
      setDraft(clone(cfg?.settings || { version: 1, providers: [], sttProviderId: "", ttsProviderId: "", behavior: {} }));
      setNewKeys({});
      setClearKeys(/* @__PURE__ */ new Set());
    } catch (e) {
      setStatus({ kind: "err", text: errorMessage(e) });
    }
  }, []);
  (0, import_react.useEffect)(() => {
    void load();
  }, [load]);
  const loadModels = (0, import_react.useCallback)(async () => {
    try {
      const info = await fetchJson(`${BASE}/models`);
      setModelInfo({ models: Array.isArray(info?.models) ? info.models : [], voices: Array.isArray(info?.voices) ? info.voices : [] });
    } catch {
    }
  }, []);
  (0, import_react.useEffect)(() => {
    void loadModels();
  }, [loadModels]);
  const modelsBusy = modelInfo.models.some((m) => m.phase === "checking" || m.phase === "downloading" || m.phase === "verifying");
  (0, import_react.useEffect)(() => {
    if (!modelsBusy) return;
    const timer = setInterval(() => {
      void loadModels();
    }, 1e3);
    return () => clearInterval(timer);
  }, [modelsBusy, loadModels]);
  const providers = Array.isArray(draft?.providers) ? draft.providers : [];
  const updateDraft = (fn) => setDraft((prev) => prev ? fn(prev) : prev);
  const patchBehavior = (key, value) => updateDraft((prev) => ({ ...prev, behavior: { ...prev.behavior, [key]: value } }));
  const updateEndpoint = (id, kind, key, value) => updateDraft((prev) => ({
    ...prev,
    providers: prev.providers.map((p) => p.id === id && p[kind] ? { ...p, [kind]: { ...p[kind], [key]: value } } : p)
  }));
  const updateProviderName = (id, name) => updateDraft((prev) => ({
    ...prev,
    providers: prev.providers.map((p) => p.id === id ? { ...p, name } : p)
  }));
  const makeProvider = (preset) => ({
    id: preset.id,
    name: preset.name,
    protocol: preset.protocol || "openai",
    stt: preset.stt ? { ...preset.stt, apiKeyHeader: preset.stt.apiKeyHeader || "Authorization", apiKeyPrefix: preset.stt.apiKeyPrefix ?? "Bearer ", hasKey: false } : null,
    tts: preset.tts ? { ...preset.tts, apiKeyHeader: preset.tts.apiKeyHeader || "Authorization", apiKeyPrefix: preset.tts.apiKeyPrefix ?? "Bearer ", responseFormat: preset.tts.responseFormat || "mp3", hasKey: false } : null
  });
  const addProvider = (preset) => {
    updateDraft((prev) => {
      if (prev.providers.some((p) => p.id === preset.id)) return prev;
      const provider = makeProvider(preset);
      return {
        ...prev,
        providers: [...prev.providers, provider],
        sttProviderId: prev.sttProviderId || (provider.stt ? provider.id : ""),
        ttsProviderId: prev.ttsProviderId || (provider.tts ? provider.id : "")
      };
    });
    setStatus({ kind: "info", text: T(`\u5DF2\u52A0\u5165 ${preset.name}\uFF1A\u586B\u5199 API Key \u540E\u70B9\u51FB\u4FDD\u5B58`, `Added ${preset.name}: fill in the API key and save`, lang) });
  };
  const addCustom = () => {
    let n = 1;
    while (providers.some((p) => p.id === `custom-${n}`)) n += 1;
    const id = `custom-${n}`;
    updateDraft((prev) => ({
      ...prev,
      providers: [...prev.providers, {
        id,
        name: T("\u81EA\u5B9A\u4E49\u670D\u52A1\u5546", "Custom provider", lang),
        protocol: "openai",
        stt: { baseUrl: "", path: "/audio/transcriptions", model: "", language: "zh", apiKeyHeader: "Authorization", apiKeyPrefix: "Bearer ", hasKey: false },
        tts: { baseUrl: "", path: "/audio/speech", model: "", voice: "", responseFormat: "mp3", apiKeyHeader: "Authorization", apiKeyPrefix: "Bearer ", hasKey: false }
      }]
    }));
  };
  const removeProvider = (id) => {
    updateDraft((prev) => ({
      ...prev,
      providers: prev.providers.filter((p) => p.id !== id),
      sttProviderId: prev.sttProviderId === id ? "" : prev.sttProviderId,
      ttsProviderId: prev.ttsProviderId === id ? "" : prev.ttsProviderId
    }));
    setNewKeys((prev) => {
      const next = { ...prev };
      delete next[`${id}:stt`];
      delete next[`${id}:tts`];
      return next;
    });
    setClearKeys((prev) => {
      const next = new Set(prev);
      next.delete(`${id}:stt`);
      next.delete(`${id}:tts`);
      return next;
    });
  };
  const toggleClear = (key, on) => setClearKeys((prev) => {
    const next = new Set(prev);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  });
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setStatus(null);
    try {
      const payloadProviders = providers.map((p) => {
        const cleanEndpoint = (ep, kind) => {
          if (!ep) return null;
          const { hasKey: _hasKey, apiKey: _oldKey, ...rest } = ep;
          const typed = newKeys[`${p.id}:${kind}`];
          if (typeof typed === "string" && typed.trim()) rest.apiKey = typed.trim();
          return rest;
        };
        return { id: p.id, name: p.name, protocol: p.protocol, stt: cleanEndpoint(p.stt, "stt"), tts: cleanEndpoint(p.tts, "tts") };
      });
      const payload = {
        providers: payloadProviders,
        sttProviderId: draft.sttProviderId || "",
        ttsProviderId: draft.ttsProviderId || "",
        behavior: draft.behavior || {}
      };
      if (clearKeys.size > 0) {
        payload.clearKeys = Array.from(clearKeys).map((s) => {
          const i = s.lastIndexOf(":");
          return { providerId: s.slice(0, i), kind: s.slice(i + 1) };
        });
      }
      const res = await postJson("/settings", payload);
      const next = res?.settings || draft;
      setConfig((c) => c ? { ...c, settings: next } : c);
      setDraft(clone(next));
      setNewKeys({});
      setClearKeys(/* @__PURE__ */ new Set());
      setStatus({ kind: "ok", text: T("\u5DF2\u4FDD\u5B58", "Saved", lang) });
    } catch (e) {
      setStatus({ kind: "err", text: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };
  const testTts = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const res = await fetch(`${BASE}/tts`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: testText.trim() || "\u4F60\u597D\uFF0C\u8FD9\u662F\u4E00\u6BB5\u8BED\u97F3\u6D4B\u8BD5\u3002" })
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      const revoke = () => {
        try {
          URL.revokeObjectURL(url);
        } catch {
        }
      };
      audio.onended = revoke;
      audio.onerror = revoke;
      await audio.play();
      setStatus({ kind: "ok", text: T("\u6B63\u5728\u8BD5\u542C\uFF08\u4F7F\u7528\u5DF2\u4FDD\u5B58\u7684 TTS \u914D\u7F6E\uFF09", "Playing preview (saved TTS settings)", lang) });
    } catch (e) {
      setStatus({ kind: "err", text: errorMessage(e) });
    } finally {
      setTesting(false);
    }
  };
  const prepareModel = async (engine) => {
    try {
      const res = await postJson("/models/prepare", { engine });
      if (res?.model) setModelInfo((prev) => ({ ...prev, models: prev.models.map((m) => m.engine === engine ? res.model : m) }));
      const label = engine === "sensevoice" ? T("SenseVoice \u9AD8\u7CBE\u5EA6\u8BC6\u522B", "SenseVoice (high accuracy)", lang) : engine === "paraformer" ? T("Paraformer \u8F7B\u91CF\u8BC6\u522B", "Paraformer (lightweight)", lang) : engine === "melo" ? T("MeloTTS \u8F7B\u91CF\u4E2D\u82F1\u6717\u8BFB", "MeloTTS (lightweight zh/en)", lang) : T("VITS \u591A\u97F3\u8272\u4E2D\u6587\u6717\u8BFB", "VITS Chinese TTS", lang);
      setStatus({ kind: "info", text: T(`\u5F00\u59CB\u4E0B\u8F7D\u672C\u5730\u6A21\u578B\uFF08${label}\uFF09\u2026`, `Downloading local model (${label})\u2026`, lang) });
      void loadModels();
    } catch (e) {
      setStatus({ kind: "err", text: errorMessage(e) });
    }
  };
  const renderEndpoint = (p, kind) => {
    const ep = p[kind];
    if (!ep) return null;
    const localEngine = p.protocol === "local-sensevoice" ? "sensevoice" : p.protocol === "local-paraformer" ? "paraformer" : p.protocol === "local-vits" ? "vits" : p.protocol === "local-melo" ? "melo" : null;
    if (localEngine) {
      const model = modelInfo.models.find((m) => m.engine === localEngine);
      const installed = Boolean(model?.installed);
      const customDir = typeof ep.modelDir === "string" ? ep.modelDir.trim() : "";
      const phase = String(model?.phase || "idle");
      const totalBytes = Number(model?.totalBytes || 0);
      const pct = totalBytes > 0 ? Math.min(100, Math.round(Number(model?.completedBytes || 0) / totalBytes * 100)) : 0;
      const busy = phase === "checking" || phase === "downloading" || phase === "verifying";
      const totalMB = Math.round(totalBytes / 1024 / 1024);
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { marginTop: 12 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-section-title", style: { marginTop: 4 }, children: [
          kind === "stt" ? p.protocol === "local-paraformer" ? T("\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u8BC6\u522B\uFF08Paraformer \u8F7B\u91CF\uFF09", "Built-in local STT (Paraformer, lightweight)", lang) : T("\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u8BC6\u522B\uFF08SenseVoice \u9AD8\u7CBE\u5EA6\uFF09", "Built-in local STT (SenseVoice, high accuracy)", lang) : p.protocol === "local-melo" ? T("\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u5408\u6210\uFF08MeloTTS \u8F7B\u91CF\u4E2D\u82F1\uFF09", "Built-in local TTS (MeloTTS, lightweight zh/en)", lang) : T("\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u5408\u6210\uFF08VITS \u591A\u97F3\u8272\uFF09", "Built-in local TTS (VITS, multiple voices)", lang),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: customDir ? T("\u4F7F\u7528\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55", "Custom model directory", lang) : installed ? T("\u6A21\u578B\u5DF2\u5C31\u7EEA", "Model ready", lang) : T("\u9700\u8981\u4E0B\u8F7D\u6A21\u578B\uFF08\u53EF\u9009\uFF09", "Download optional", lang) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", children: model?.description || T("\u672C\u5730\u6A21\u578B\u9996\u6B21\u4F7F\u7528\u524D\u9700\u8981\u4E0B\u8F7D\u3002", "The local model must be downloaded before first use.", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u6A21\u578B", "Model", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.model || "", disabled: true })
          ] }),
          kind === "stt" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u8BC6\u522B\u8BED\u8A00", "Language", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: p.protocol === "local-paraformer" ? T("\u4E2D\u6587\u4E3A\u4E3B\uFF08\u8F7B\u91CF\u6A21\u578B\uFF09", "Chinese (lightweight model)", lang) : "auto (zh / en / ja / ko / yue)", disabled: true })
          ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
            p.protocol === "local-melo" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u58F0\u97F3", "Voice", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: T("\u9ED8\u8BA4\u5973\u58F0\uFF08\u4E2D\u82F1\u53CC\u8BED\uFF09", "Default female voice (Chinese + English)", lang), disabled: true })
            ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u8BF4\u8BDD\u4EBA", "Speaker", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { className: "dshcv-select", value: ep.voice || "suyingxue", onChange: (e) => updateEndpoint(p.id, kind, "voice", e.target.value), children: (modelInfo.voices.length ? modelInfo.voices : [{ id: "suyingxue", label: "\u7D20\u6620\u96EA" }]).map((v) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", { value: v.id, children: [
                v.label,
                " (",
                v.id,
                ")"
              ] }, v.id)) })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 110px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u8BED\u901F", "Speed", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", type: "number", step: "0.05", min: "0.5", max: "2", value: ep.speed ?? 1, onChange: (e) => updateEndpoint(p.id, kind, "speed", Number(e.target.value) || 1) })
            ] })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-row", style: { marginTop: 8 }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "1 1 340px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55\uFF08\u53EF\u9009\uFF1B\u7559\u7A7A\u5219\u4F7F\u7528\u63D2\u4EF6\u4E0B\u8F7D\u7684\u5185\u7F6E\u6A21\u578B\uFF09", "Custom model directory (optional; blank = plugin-managed model)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.modelDir || "", spellCheck: false, placeholder: kind === "stt" ? "~/models/sensevoice" : p.protocol === "local-melo" ? "~/models/melo-tts" : "~/models/vits-zh-ll", onChange: (e) => updateEndpoint(p.id, kind, "modelDir", e.target.value) })
        ] }) }),
        customDir ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-model-box", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line", children: T("\u4F7F\u7528\u4F60\u81EA\u5DF1\u7684\u6A21\u578B\u76EE\u5F55\uFF0C\u4E0D\u4F1A\u4E0B\u8F7D\u6216\u6821\u9A8C\u63D2\u4EF6\u5185\u7F6E\u6A21\u578B\uFF1B\u8BF7\u786E\u8BA4\u76EE\u5F55\u5185\u4E3A sherpa-onnx \u5BF9\u5E94\u683C\u5F0F\u7684\u6A21\u578B\u6587\u4EF6\u3002", "Using your own model directory: no plugin download or hash check; make sure it contains the matching sherpa-onnx model files.", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line", children: customDir })
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-box", children: busy ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-model-line", children: [
            T(`\u6B63\u5728\u51C6\u5907\u6A21\u578B\uFF08${phase === "downloading" ? "\u4E0B\u8F7D" : phase === "verifying" ? "\u6821\u9A8C" : "\u68C0\u67E5"}\uFF09`, `Preparing model (${phase})`, lang),
            " ",
            model?.file ? `\xB7 ${model.file}` : "",
            " ",
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
              pct,
              "%"
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-progress", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-progress-fill", style: { width: `${pct}%` } }) })
        ] }) : installed ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-model-line", children: [
          "\u2713 ",
          T(`\u6A21\u578B\u5DF2\u5C31\u7EEA\uFF08\u7EA6 ${totalMB} MB\uFF09\uFF0C\u79BB\u7EBF\u53EF\u7528`, `Model ready (~${totalMB} MB), available offline`, lang)
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line", children: T(`\u5C1A\u672A\u4E0B\u8F7D\u672C\u5730\u6A21\u578B\uFF08\u7EA6 ${totalMB} MB\uFF0C\u53EF\u9009\uFF09\u3002\u53EA\u6709\u70B9\u51FB\u4E0B\u9762\u6309\u94AE\u624D\u4F1A\u8054\u7F51\u4E0B\u8F7D\u5E76\u6821\u9A8C\uFF1B\u4E5F\u53EF\u4EE5\u6539\u7528\u4E91\u7AEF\u670D\u52A1\u3001\u672C\u673A\u670D\u52A1\u6216\u4E0A\u9762\u7684\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55\u3002`, `Local model not downloaded (~${totalMB} MB, optional). Nothing is downloaded until you click below; you can also use a cloud provider, a local server, or a custom model directory above.`, lang) }),
          model?.error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line dshcv-err", children: model.error }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn dshcv-btn-primary", onClick: () => {
            void prepareModel(localEngine);
          }, children: T("\u4E0B\u8F7D\u5E76\u51C6\u5907\u672C\u5730\u6A21\u578B\uFF08\u53EF\u9009\uFF09", "Download and prepare local model (optional)", lang) })
        ] }) }),
        !customDir && installed && !busy && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", style: { marginTop: 8 }, disabled: saving, onClick: () => {
          void prepareModel(localEngine);
        }, children: T("\u91CD\u65B0\u6821\u9A8C\u6A21\u578B", "Verify model again", lang) })
      ] }, kind);
    }
    const keyName = `${p.id}:${kind}`;
    const cleared = clearKeys.has(keyName);
    const hasKey = Boolean(ep.hasKey);
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { marginTop: 12 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-section-title", style: { marginTop: 4 }, children: [
        kind === "stt" ? T("\u8BED\u97F3\u8BC6\u522B\uFF08STT\uFF09", "Speech recognition (STT)", lang) : T("\u8BED\u97F3\u5408\u6210\uFF08TTS\uFF09", "Speech synthesis (TTS)", lang),
        " ",
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: hasKey && !cleared ? T("Key \u5DF2\u4FDD\u5B58", "Key saved", lang) : T("\u672A\u4FDD\u5B58 Key", "No key", lang) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "2 1 260px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: "Base URL" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.baseUrl || "", placeholder: "https://api.openai.com/v1", spellCheck: false, onChange: (e) => updateEndpoint(p.id, kind, "baseUrl", e.target.value) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u6A21\u578B", "Model", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.model || "", spellCheck: false, onChange: (e) => updateEndpoint(p.id, kind, "model", e.target.value) })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", style: { marginTop: 8 }, children: [
        kind === "stt" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u8BC6\u522B\u8BED\u8A00\uFF08\u7559\u7A7A\u7528\u9ED8\u8BA4\u503C\uFF0Cauto = \u81EA\u52A8\uFF09", "Language (blank = default, auto = detect)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.language || "", placeholder: "zh", onChange: (e) => updateEndpoint(p.id, kind, "language", e.target.value) })
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u97F3\u8272\uFF08voice\uFF09", "Voice", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.voice || "", placeholder: "alloy", onChange: (e) => updateEndpoint(p.id, kind, "voice", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 120px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u8FD4\u56DE\u683C\u5F0F", "Format", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { className: "dshcv-select", value: ep.responseFormat || "mp3", onChange: (e) => updateEndpoint(p.id, kind, "responseFormat", e.target.value), children: ["mp3", "wav", "opus", "aac", "flac"].map((f) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: f, children: f }, f)) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 110px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u8BED\u901F", "Speed", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", type: "number", step: "0.05", min: "0.25", max: "4", value: ep.speed ?? "", onChange: (e) => updateEndpoint(p.id, kind, "speed", e.target.value === "" ? void 0 : Number(e.target.value)) })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
            "API Key",
            hasKey ? T("\uFF08\u5DF2\u4FDD\u5B58\uFF09", " (saved)", lang) : ""
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              className: "dshcv-input",
              type: "password",
              autoComplete: "off",
              spellCheck: false,
              value: newKeys[keyName] || "",
              placeholder: hasKey ? T("\u7559\u7A7A\u4FDD\u6301\u4E0D\u53D8", "Leave blank to keep", lang) : "sk-...",
              onChange: (e) => setNewKeys((prev) => ({ ...prev, [keyName]: e.target.value }))
            }
          )
        ] })
      ] }),
      hasKey && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", style: { marginTop: 6 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: cleared, onChange: (e) => toggleClear(keyName, e.target.checked) }),
        T("\u6E05\u9664\u5DF2\u4FDD\u5B58\u7684 API Key", "Clear saved API key", lang)
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "dshcv-adv", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: T("\u9AD8\u7EA7\u9009\u9879\uFF08\u63A5\u53E3\u8DEF\u5F84\u4E0E\u9274\u6743\u5934\uFF09", "Advanced (path and auth header)", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", style: { marginTop: 6 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u63A5\u53E3\u8DEF\u5F84", "Path", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.path || "", placeholder: kind === "stt" ? "/audio/transcriptions" : "/audio/speech", onChange: (e) => updateEndpoint(p.id, kind, "path", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("API Key \u8BF7\u6C42\u5934", "API key header", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.apiKeyHeader || "", placeholder: "Authorization", onChange: (e) => updateEndpoint(p.id, kind, "apiKeyHeader", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u524D\u7F00", "Prefix", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.apiKeyPrefix || "", placeholder: "Bearer ", onChange: (e) => updateEndpoint(p.id, kind, "apiKeyPrefix", e.target.value) })
          ] }),
          kind === "stt" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u63D0\u793A\u8BCD\uFF08prompt\uFF09", "Prompt", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.prompt || "", onChange: (e) => updateEndpoint(p.id, kind, "prompt", e.target.value) })
          ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u98CE\u683C\u6307\u4EE4\uFF08instructions\uFF09", "Instructions", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: ep.instructions || "", onChange: (e) => updateEndpoint(p.id, kind, "instructions", e.target.value) })
          ] })
        ] })
      ] })
    ] }, kind);
  };
  const behavior = draft?.behavior || {};
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-settings", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: CSS }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", children: T("\u4E91\u8BED\u97F3\uFF1A\u652F\u6301\u4E91\u7AEF\u4E0E\u672C\u5730 STT/TTS \u6A21\u578B\u8FDB\u884C\u514D\u624B\u8BED\u97F3\u5BF9\u8BDD\uFF1B\u5728\u4F1A\u8BDD\u8F93\u5165\u6846\u53F3\u4FA7\u70B9\u51FB\u9EA6\u514B\u98CE\u5F00\u59CB\u3002API Key \u53EA\u4FDD\u5B58\u5728 DSH \u5BBF\u4E3B\u673A\uFF0C\u4E0D\u4F1A\u56DE\u4F20\u6D4F\u89C8\u5668\uFF1B\u672C\u5730\u6A21\u578B\u4E0E\u97F3\u9891\u4E0D\u4F1A\u79BB\u5F00\u672C\u673A\u3002", "Cloud Voice: hands-free voice chat with cloud or local STT/TTS models. Click the microphone to the right of the composer to start. API keys stay on the DSH host and are never returned to the browser; local models and audio stay on this machine.", lang) }),
    !draft && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", children: T("\u6B63\u5728\u52A0\u8F7D\u8BBE\u7F6E\u2026", "Loading settings\u2026", lang) }),
    draft && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-section-title", children: T("\u672C\u5730\u6A21\u578B", "Local models", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", children: T("\u672C\u5730\u6A21\u578B\u5168\u90E8\u4E3A\u53EF\u9009\uFF1A\u4E0D\u4E0B\u8F7D\u4E5F\u80FD\u76F4\u63A5\u4F7F\u7528\u4E91\u7AEF\u6216\u81EA\u5EFA\u670D\u52A1\u3002\u5185\u7F6E\u8F7B\u91CF\u8BC6\u522B Paraformer\uFF08\u7EA6 78 MB\uFF09\u3001\u9AD8\u7CBE\u5EA6\u8BC6\u522B SenseVoice\uFF08\u7EA6 239 MB\uFF09\u3001\u8F7B\u91CF\u4E2D\u82F1\u6717\u8BFB MeloTTS\uFF08\u7EA6 61 MB\uFF09\u4E0E\u591A\u97F3\u8272\u6717\u8BFB VITS\uFF08\u7EA6 116 MB\uFF09\uFF1B\u8F7B\u91CF\u7EC4\u5408\u7EA6 139 MB\u3002\u53EA\u6709\u70B9\u51FB\u4E0B\u8F7D\u65F6\u624D\u4F1A\u8054\u7F51\u83B7\u53D6\uFF1B\u4E5F\u53EF\u4EE5\u586B\u5199\u81EA\u5DF1\u7684\u6A21\u578B\u76EE\u5F55\uFF0C\u6216\u8FDE\u63A5\u672C\u673A Whisper / Kokoro \u670D\u52A1\u3002", "All local models are optional: you can use cloud or self-hosted services without downloading anything. Built-in options are lightweight Paraformer STT (~78 MB), high-accuracy SenseVoice STT (~239 MB), lightweight MeloTTS zh/en (~61 MB) and multi-voice VITS (~116 MB); the lightweight pair is ~139 MB. Nothing is downloaded until you click. You can also point to your own model directory or connect local Whisper / Kokoro servers.", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-row", children: presets.filter((pr) => pr.id.startsWith("local-")).map((pr) => {
        const exists = providers.some((p) => p.id === pr.id);
        return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: exists, title: pr.description || "", onClick: () => addProvider(pr), children: exists ? `\u2713 ${pr.name}` : `+ ${pr.name}` }, pr.id);
      }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-section-title", style: { marginTop: 10 }, children: T("\u4E91\u670D\u52A1\u5546", "Cloud providers", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", children: T("\u9009\u62E9\u4E00\u4E2A\u4E91\u7AEF\u9884\u8BBE\uFF0C\u6216\u6DFB\u52A0\u81EA\u5B9A\u4E49\u7684 OpenAI \u517C\u5BB9\u670D\u52A1\u5546\u3002STT \u4F7F\u7528 /audio/transcriptions\uFF0CTTS \u4F7F\u7528 /audio/speech\u3002", "Add a cloud preset, or a custom OpenAI-compatible provider. STT uses /audio/transcriptions and TTS uses /audio/speech.", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", children: [
        presets.filter((pr) => !pr.id.startsWith("local-")).map((pr) => {
          const exists = providers.some((p) => p.id === pr.id);
          return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: exists, title: pr.description || "", onClick: () => addProvider(pr), children: exists ? `\u2713 ${pr.name}` : `+ ${pr.name}` }, pr.id);
        }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", className: "dshcv-btn", onClick: addCustom, children: [
          "+ ",
          T("\u81EA\u5B9A\u4E49\u670D\u52A1\u5546", "Custom provider", lang)
        ] })
      ] }),
      providers.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", style: { marginTop: 8 }, children: T("\u8FD8\u6CA1\u6709\u670D\u52A1\u5546\u3002\u5148\u6DFB\u52A0\u4E00\u4E2A\uFF0C\u518D\u586B\u5199 Base URL\u3001\u6A21\u578B\u548C API Key\u3002", "No providers yet. Add one, then fill in the Base URL, model and API key.", lang) }),
      providers.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: 8, alignItems: "center" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { style: { flex: 1, color: "var(--dsw-alias-label-primary, #e6edf3)" }, children: p.name || p.id }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: p.id }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: p.protocol }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", onClick: () => removeProvider(p.id), children: T("\u79FB\u9664", "Remove", lang) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", style: { marginTop: 8 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u663E\u793A\u540D\u79F0", "Display name", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: p.name || "", onChange: (e) => updateProviderName(p.id, e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 180px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u534F\u8BAE", "Protocol", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: { openai: "OpenAI \u517C\u5BB9", "xiaomi-chat-audio": "\u5C0F\u7C73 MiMo \u97F3\u9891", elevenlabs: "ElevenLabs", minimax: "MiniMax", "local-paraformer": "\u5185\u7F6E\u672C\u5730\u8BC6\u522B\uFF08\u8F7B\u91CF\uFF09", "local-sensevoice": "\u5185\u7F6E\u672C\u5730\u8BC6\u522B\uFF08\u9AD8\u7CBE\u5EA6\uFF09", "local-vits": "\u5185\u7F6E\u672C\u5730\u5408\u6210\uFF08\u591A\u97F3\u8272\uFF09", "local-melo": "\u5185\u7F6E\u672C\u5730\u5408\u6210\uFF08\u8F7B\u91CF\u4E2D\u82F1\uFF09" }[p.protocol] || p.protocol, disabled: true })
          ] })
        ] }),
        renderEndpoint(p, "stt"),
        renderEndpoint(p, "tts")
      ] }, p.id)),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", style: { marginTop: 12 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u9ED8\u8BA4\u8BED\u97F3\u8BC6\u522B\uFF08STT\uFF09", "Default STT provider", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { className: "dshcv-select", value: draft.sttProviderId || "", onChange: (e) => updateDraft((prev) => ({ ...prev, sttProviderId: e.target.value })), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: T("\u672A\u9009\u62E9", "None", lang) }),
            providers.filter((p) => p.stt).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: p.id, children: p.name || p.id }, p.id))
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u9ED8\u8BA4\u8BED\u97F3\u5408\u6210\uFF08TTS\uFF09", "Default TTS provider", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { className: "dshcv-select", value: draft.ttsProviderId || "", onChange: (e) => updateDraft((prev) => ({ ...prev, ttsProviderId: e.target.value })), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: T("\u672A\u9009\u62E9\uFF08\u53EA\u8BED\u97F3\u8F93\u5165\uFF0C\u4E0D\u6717\u8BFB\uFF09", "None (voice input only)", lang) }),
            providers.filter((p) => p.tts).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: p.id, children: p.name || p.id }, p.id))
          ] })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-section-title", children: T("\u5BF9\u8BDD\u884C\u4E3A", "Conversation behavior", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", children: T("\u670D\u52A1\u5546\u914D\u7F6E\u4FEE\u6539\u540E\u4E0B\u4E00\u6B21\u8BF7\u6C42\u5373\u751F\u6548\uFF1B\u5BF9\u8BDD\u884C\u4E3A\uFF08\u65AD\u53E5\u65F6\u957F\u3001\u63D2\u8BDD/\u6253\u65AD\u65B9\u5F0F\u3001\u5524\u9192\u8BCD\uFF09\u4F1A\u5728\u91CD\u65B0\u8FDB\u5165\u8BED\u97F3\u6A21\u5F0F\u65F6\u8BFB\u53D6\u3002", "Provider changes apply to the next request; conversation behavior (VAD timing, interrupt/barge-in mode, wake word) is read when you next enter voice mode.", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-checks", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.autoSend !== false, onChange: (e) => patchBehavior("autoSend", e.target.checked) }),
          T("\u8BF4\u5B8C\u81EA\u52A8\u53D1\u9001", "Auto-send after speech", lang)
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.readAloud !== "off", onChange: (e) => patchBehavior("readAloud", e.target.checked ? "voice" : "off") }),
          T("\u6717\u8BFB\u56DE\u590D", "Read replies aloud", lang)
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.voiceCommands !== false, onChange: (e) => patchBehavior("voiceCommands", e.target.checked) }),
          T("\u8BED\u97F3\u505C\u6B62\u6307\u4EE4\uFF08\u201C\u505C\u6B62\u6717\u8BFB\u201D\u201C\u505C\u6B62\u4EFB\u52A1\u201D\uFF09", "Spoken stop commands", lang)
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.partialPreview === true, onChange: (e) => patchBehavior("partialPreview", e.target.checked) }),
          T("\u8FB9\u8BF4\u8FB9\u51FA\u5B57\uFF08\u591A\u6B21\u8C03\u7528\u4E91 STT\uFF0C\u6309\u91CF\u8BA1\u8D39\uFF09", "Live captions (extra cloud STT calls, billed per request)", lang)
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-row", style: { marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u6267\u884C\u4E2D\u63D2\u8BDD\u65B9\u5F0F", "Interrupt mode while busy", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { className: "dshcv-select", value: behavior.interruptMode || "steer", onChange: (e) => patchBehavior("interruptMode", e.target.value), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "steer", children: T("\u63D2\u8BDD\uFF08steer\uFF0C\u6CE8\u5165\u5F53\u524D\u56DE\u5408\u7EE7\u7EED\u6267\u884C\uFF09", "Steer (inject into the running turn)", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "cancel", children: T("\u53D6\u6D88\u5F53\u524D\u4EFB\u52A1\uFF0C\u518D\u53D1\u9001\u65B0\u6307\u4EE4", "Cancel the running task, then send", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "queue", children: T("\u6392\u961F\uFF0C\u7B49\u5F53\u524D\u56DE\u5408\u7ED3\u675F\u540E\u53D1\u9001", "Queue after the current turn", lang) })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u6717\u8BFB\u65F6\u6253\u65AD\u65B9\u5F0F", "Barge-in mode while speaking", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { className: "dshcv-select", value: behavior.bargeInMode || "auto", onChange: (e) => patchBehavior("bargeInMode", e.target.value), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "auto", children: T("\u81EA\u52A8\uFF1A\u5F00\u53E3\u5373\u6253\u65AD\uFF08\u5EFA\u8BAE\u8033\u673A\uFF09", "Auto: speak to interrupt (headphones recommended)", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "manual", children: T("\u624B\u52A8\uFF1A\u70B9\u201C\u505C\u6B62\u6717\u8BFB\u201D\u6309\u94AE\uFF08\u5916\u653E\u63A8\u8350\uFF09", "Manual: use Stop speaking button (speakers)", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "off", children: T("\u5173\u95ED\uFF1A\u6717\u8BFB\u65F6\u5FFD\u7565\u9EA6\u514B\u98CE", "Off: ignore the mic while speaking", lang) })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 140px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u9759\u97F3\u65AD\u53E5\uFF08\u6BEB\u79D2\uFF09", "Silence cutoff (ms)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", type: "number", min: "300", max: "5000", step: "50", value: behavior.silenceMs ?? 1e3, onChange: (e) => patchBehavior("silenceMs", Number(e.target.value)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 140px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u6700\u77ED\u8BED\u97F3\uFF08\u6BEB\u79D2\uFF09", "Min speech (ms)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", type: "number", min: "80", max: "2000", step: "20", value: behavior.minSpeechMs ?? 260, onChange: (e) => patchBehavior("minSpeechMs", Number(e.target.value)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 150px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u5355\u53E5\u6700\u957F\uFF08\u6BEB\u79D2\uFF09", "Max utterance (ms)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", type: "number", min: "5000", max: "120000", step: "1000", value: behavior.maxUtteranceMs ?? 3e4, onChange: (e) => patchBehavior("maxUtteranceMs", Number(e.target.value)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 140px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u9ED8\u8BA4\u8BC6\u522B\u8BED\u8A00", "Default recognition language", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: behavior.language || "zh", placeholder: "zh", onChange: (e) => patchBehavior("language", e.target.value) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", style: { flex: "0 1 160px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { children: T("\u5524\u9192\u8BCD\uFF08\u7559\u7A7A = \u514D\u5524\u9192\uFF09", "Wake word (blank = always listen)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", value: behavior.wakeWord || "", placeholder: T("\u4F8B\u5982\uFF1A\u5C0F\u4E91", "e.g. Hey D"), onChange: (e) => patchBehavior("wakeWord", e.target.value) })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-hint", style: { marginTop: 8 }, children: T("\u63D0\u793A\uFF1A\u6717\u8BFB\u65F6\u5F00\u53E3\u4F1A\u5148\u505C\u6B62\u64AD\u653E\u5E76\u628A\u4F60\u8BF4\u7684\u8BDD\u8F6C\u5199\u51FA\u6765\uFF0C\u518D\u6309\u201C\u6267\u884C\u4E2D\u63D2\u8BDD\u65B9\u5F0F\u201D\u9001\u8FBE\uFF08\u53D6\u6D88\u5F53\u524D\u4EFB\u52A1 / \u63D2\u8BDD / \u6392\u961F\uFF09\uFF1B\u53EA\u60F3\u505C\u6B62\u97F3\u9891\u53EF\u4EE5\u76F4\u63A5\u70B9\u201C\u505C\u6B62\u6717\u8BFB\u201D\u6216\u8BF4\u201C\u505C\u6B62\u6717\u8BFB\u201D\u3002\u81EA\u52A8\u6253\u65AD\u4F9D\u8D56\u9EA6\u514B\u98CE\u56DE\u58F0\u6D88\u9664\uFF0C\u5916\u653E\u73AF\u5883\u5EFA\u8BAE\u8033\u673A\u6216\u6539\u4E3A\u624B\u52A8\u3002", "Tip: speaking during playback stops the audio immediately and transcribes what you said; the instruction is then delivered according to Interrupt mode (cancel the task / steer / queue). To stop audio only, use Stop speaking or say \u201Cstop reading\u201D. Auto barge-in relies on microphone echo cancellation; use headphones or Manual with speakers.", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-savebar", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn dshcv-btn-primary", disabled: saving, onClick: () => {
          void save();
        }, children: saving ? T("\u4FDD\u5B58\u4E2D\u2026", "Saving\u2026", lang) : T("\u4FDD\u5B58\u8BBE\u7F6E", "Save settings", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: saving, onClick: () => {
          void load();
        }, children: T("\u91CD\u65B0\u52A0\u8F7D", "Reload", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-input", style: { flex: "1 1 220px" }, value: testText, onChange: (e) => setTestText(e.target.value), "aria-label": T("\u8BD5\u542C\u6587\u672C", "Preview text", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: testing || !draft.ttsProviderId, onClick: () => {
          void testTts();
        }, children: testing ? T("\u5408\u6210\u4E2D\u2026", "Synthesizing\u2026", lang) : T("\u8BD5\u542C\u5DF2\u4FDD\u5B58\u7684 TTS", "Preview saved TTS", lang) }),
        status && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `dshcv-msg ${status.kind === "err" ? "dshcv-err" : ""}`, style: { flexBasis: "100%" }, role: status.kind === "err" ? "alert" : "status", children: status.text }),
        config?.warning && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-msg dshcv-warn", style: { flexBasis: "100%" }, children: config.warning })
      ] })
    ] })
  ] });
}
var inject = ["slots", "sessions"];
function apply(ctx) {
  clientCtx = ctx;
  localeService = ctx.get?.("locale") ?? null;
  ctx.effect(() => () => {
    bus.dispose();
  });
  const injectSlot = (key, setup) => {
    const slots = ctx?.slots;
    if (!slots?.inject) return;
    try {
      slots.inject(key, () => {
        try {
          return setup();
        } catch (error) {
          console.warn(`[dsh-cloud-voice] slot ${key} registration failed`, error);
          return void 0;
        }
      });
    } catch (error) {
      console.warn(`[dsh-cloud-voice] slot ${key} inject failed`, error);
    }
  };
  injectSlot("conversation.input.right", () => ctx.slots.register({
    name: "conversation.input.right",
    id: "cloud-voice",
    order: 80
  }, MicButton));
  injectSlot("conversation.input.dock", () => ctx.slots.register({
    name: "conversation.input.dock",
    id: "cloud-voice-status",
    order: 10
  }, VoiceStatusBar));
  injectSlot("settings.section", () => ctx.slots.register({
    name: "settings.section",
    id: "cloud-voice",
    order: 110,
    label: () => T("\u4E91\u8BED\u97F3", "Cloud voice")
  }, VoiceSettingsView));
}
return module.exports; } });
