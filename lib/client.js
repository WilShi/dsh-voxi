window.__ModuleLoader__.load({ id: "dsh-voxi", factory: (require) => {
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
var VAD_PROFILES = {
  high: { onsetFloor: 0.018, onsetMul: 2.2, onsetAdd: 8e-3, onsetConfirmMs: 80, sustainFactor: 0.8, bargeFloor: 0.035, bargeMul: 2.8, bargeAdd: 0.014, bargeConfirmMs: 120 },
  normal: { onsetFloor: 0.028, onsetMul: 2.7, onsetAdd: 0.011, onsetConfirmMs: 110, sustainFactor: 0.8, bargeFloor: 0.052, bargeMul: 3.2, bargeAdd: 0.02, bargeConfirmMs: 160 },
  low: { onsetFloor: 0.042, onsetMul: 3.2, onsetAdd: 0.015, onsetConfirmMs: 150, sustainFactor: 0.8, bargeFloor: 0.07, bargeMul: 3.6, bargeAdd: 0.028, bargeConfirmMs: 220 }
};
function vadProfile(sensitivity) {
  return VAD_PROFILES[sensitivity === "low" || sensitivity === "high" ? sensitivity : "normal"];
}
function highPass16k(input, state, r = 0.962) {
  const out = new Float32Array(input.length);
  let px = state.prevX;
  let py = state.prevY;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = x - px + r * py;
    out[i] = y;
    px = x;
    py = y;
  }
  state.prevX = px;
  state.prevY = py;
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
  profile;
  noiseFloor = 8e-3;
  calibrating = false;
  calibrationSamples = 0;
  calibrationLevels = [];
  hpState = { prevX: 0, prevY: 0 };
  state = "idle";
  onsetSamples = 0;
  preRoll = [];
  preRollSamples = 0;
  speechChunks = [];
  speechSamples = 0;
  voicedSamples = 0;
  silenceSamples = 0;
  bargeWindow = [];
  bargeWindowSamples = 0;
  bargeSamples = 0;
  barged = false;
  lastPartialAt = 0;
  partialInFlight = false;
  constructor(opts, cb) {
    this.opts = opts;
    this.cb = cb;
    this.profile = vadProfile(opts.vadSensitivity);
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
    this.noiseFloor = 8e-3;
    this.calibrating = true;
    this.calibrationSamples = 0;
    this.calibrationLevels = [];
    this.hpState = { prevX: 0, prevY: 0 };
    this.resetUtterance();
    this.cb.onCalibrating?.(true);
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
    this.calibrating = false;
    this.cb.onCapturing(false);
    this.cb.onCalibrating?.(false);
  }
  resetUtterance() {
    this.state = "idle";
    this.onsetSamples = 0;
    this.preRoll = [];
    this.preRollSamples = 0;
    this.speechChunks = [];
    this.speechSamples = 0;
    this.voicedSamples = 0;
    this.silenceSamples = 0;
    this.bargeWindow = [];
    this.bargeWindowSamples = 0;
    this.bargeSamples = 0;
    this.barged = false;
    this.lastPartialAt = 0;
    this.partialInFlight = false;
    this.cb.onCapturing(false);
  }
  adaptNoiseFloor(rms) {
    const target = Math.min(rms, 0.08);
    const alpha = target > this.noiseFloor ? 0.012 : 0.06;
    this.noiseFloor = Math.max(15e-4, Math.min(0.08, this.noiseFloor + (target - this.noiseFloor) * alpha));
  }
  finishCalibration() {
    const levels = this.calibrationLevels.slice().sort((a, b) => a - b);
    const median = levels.length ? levels[Math.floor(levels.length / 2)] : this.noiseFloor;
    this.noiseFloor = Math.max(15e-4, Math.min(0.08, median));
    this.calibrating = false;
    this.calibrationSamples = 0;
    this.calibrationLevels = [];
    this.onsetSamples = 0;
    this.bargeSamples = 0;
    this.cb.onCalibrating?.(false);
  }
  handleFrame(rawFrame) {
    if (!rawFrame.length) return;
    const frame = highPass16k(rawFrame, this.hpState);
    const len = frame.length;
    let sum = 0;
    for (let i = 0; i < len; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / len);
    if (this.calibrating) {
      this.calibrationLevels.push(rms);
      this.calibrationSamples += len;
      if (this.calibrationSamples >= 16e3 * 0.5) this.finishCalibration();
      return;
    }
    const p = this.profile;
    const onsetThresh = Math.max(p.onsetFloor, this.noiseFloor * p.onsetMul + p.onsetAdd);
    const playing = this.opts.isPlaying();
    if (playing && !this.barged) {
      if (this.opts.bargeInMode !== "auto") {
        this.bargeSamples = 0;
        return;
      }
      this.pushBarge(frame);
      const bargeThresh = Math.max(p.bargeFloor, this.noiseFloor * p.bargeMul + p.bargeAdd);
      if (rms >= bargeThresh) this.bargeSamples += len;
      else if (rms < bargeThresh * 0.8) this.bargeSamples = 0;
      if (this.bargeSamples >= p.bargeConfirmMs * 16) {
        this.barged = true;
        this.state = "speech";
        this.speechChunks = [...this.bargeWindow];
        this.speechSamples = this.bargeWindowSamples;
        this.voicedSamples = this.bargeWindowSamples;
        this.silenceSamples = 0;
        this.bargeWindow = [];
        this.bargeWindowSamples = 0;
        this.bargeSamples = 0;
        this.onsetSamples = 0;
        this.lastPartialAt = Date.now();
        this.cb.onCapturing(true);
        this.cb.onBargeIn();
      }
      return;
    }
    if (this.state === "idle") {
      this.pushPreRoll(frame);
      if (rms >= onsetThresh) this.onsetSamples += len;
      else if (rms < onsetThresh * 0.85) this.onsetSamples = 0;
      else this.onsetSamples = Math.max(0, this.onsetSamples - len * 0.5);
      if (this.onsetSamples === 0) this.adaptNoiseFloor(rms);
      if (this.onsetSamples >= p.onsetConfirmMs * 16) {
        this.state = "speech";
        this.speechChunks = [...this.preRoll];
        this.speechSamples = this.preRollSamples;
        this.voicedSamples = this.onsetSamples;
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
    if (rms >= onsetThresh * p.sustainFactor) {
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
var BASE = "/voxi";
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
  const [calibrating, setCalibrating] = (0, import_react.useState)(false);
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
  const phase = !ui.active ? "idle" : ui.playing ? "speaking" : transcribing ? "transcribing" : running ? "thinking" : calibrating ? "calibrating" : capturing ? "hearing" : "listening";
  const activeHere = ui.active && (!ui.activeSessionId || ui.activeSessionId === sessionId);
  (0, import_react.useEffect)(() => {
    if (!ui.active || ui.activeSessionId === sessionId) bus.setUi({ running, capturing, transcribing, phase });
  }, [running, capturing, transcribing, calibrating, phase, ui.active, ui.activeSessionId, sessionId]);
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
    setCalibrating(false);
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
      if (!st.sttProviderId) throw new Error(T("\u8BF7\u5148\u5728 \u8BBE\u7F6E \u2192 Voxi \u8BED\u97F3 \u4E2D\u914D\u7F6E STT \u670D\u52A1\u5546", "Configure an STT provider in Settings \u2192 Voxi first"));
      behaviorRef.current = behavior;
      const recorder = new VoiceRecorder({
        silenceMs: Number(behavior.silenceMs) || 1e3,
        minSpeechMs: Number(behavior.minSpeechMs) || 450,
        maxUtteranceMs: Number(behavior.maxUtteranceMs) || 3e4,
        bargeInMode: behavior.bargeInMode === "manual" || behavior.bargeInMode === "off" ? behavior.bargeInMode : "auto",
        partialPreview: behavior.partialPreview === true,
        vadSensitivity: behavior.vadSensitivity === "low" || behavior.vadSensitivity === "high" ? behavior.vadSensitivity : "normal",
        isPlaying: () => bus.player.isPlaying()
      }, {
        onCapturing: (c) => {
          setCapturing(c);
        },
        onCalibrating: (c) => {
          setCalibrating(c);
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
      setCalibrating(false);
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
  const label = activeHere ? T("Voxi \u8BED\u97F3\u5BF9\u8BDD\u8FDB\u884C\u4E2D\uFF0C\u70B9\u51FB\u7ED3\u675F", "Voxi voice chat is active \u2014 click to end") : ui.active ? T("Voxi \u8BED\u97F3\u6B63\u5728\u53E6\u4E00\u4E2A\u4F1A\u8BDD\u4E2D\u8FDB\u884C\uFF0C\u70B9\u51FB\u7ED3\u675F\u5B83", "Voxi voice is active in another session \u2014 click to end it") : T("\u5F00\u59CB Voxi \u8BED\u97F3\u5BF9\u8BDD", "Start Voxi voice chat");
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
    calibrating: T("\u6B63\u5728\u9002\u5E94\u73AF\u5883\u566A\u58F0\u2026", "Calibrating noise floor\u2026", lang),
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
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-phase", children: ui.active ? phaseLabel : T("Voxi \u8BED\u97F3", "Voxi", lang) }),
      ui.active && ui.playing && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-hint", style: { margin: 0 }, children: T("\u53EF\u76F4\u63A5\u5F00\u53E3\u6253\u65AD", "Speak to interrupt", lang) }),
      ui.active && ui.caption && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dshcv-caption", title: ui.caption, children: [
        "\u{1F50A} ",
        ui.caption
      ] }),
      ui.active && ui.partial && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dshcv-caption", title: ui.partial, children: [
        T("\u4F60\uFF1A", "You: ", lang),
        ui.partial
      ] }),
      ui.active && !ui.partial && ui.userText && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dshcv-caption", title: ui.userText, children: [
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
var LOCAL_PRESET_ORDER = ["local-paraformer", "local-melo", "local-sensevoice", "local-vits", "local-whisper-server", "local-kokoro-server"];
var PRESET_COPY = {
  openai: {
    zh: { name: "OpenAI", description: "OpenAI Audio API\uFF1A\u8BED\u97F3\u8BC6\u522B\u4E0E\u8BED\u97F3\u5408\u6210\u3002" },
    en: { name: "OpenAI", description: "OpenAI Audio API: speech recognition and synthesis." }
  },
  siliconflow: {
    zh: { name: "\u7845\u57FA\u6D41\u52A8", description: "SenseVoice \u8BC6\u522B + CosyVoice2 \u5408\u6210\u3002" },
    en: { name: "SiliconFlow", description: "SenseVoice STT + CosyVoice2 TTS." }
  },
  groq: {
    zh: { name: "Groq", description: "Whisper \u8BC6\u522B + Orpheus \u5408\u6210\uFF08TTS \u76EE\u524D\u4E3B\u8981\u652F\u6301\u82F1\u8BED\uFF09\u3002" },
    en: { name: "Groq", description: "Whisper STT + Orpheus TTS (TTS is currently mainly English)." }
  },
  openrouter: {
    zh: { name: "OpenRouter", description: "\u4E00\u4E2A Key \u8DEF\u7531\u591A\u5BB6 STT / TTS \u6A21\u578B\u3002" },
    en: { name: "OpenRouter", description: "One key for multiple STT / TTS models." }
  },
  "fish-audio": {
    zh: { name: "Fish Audio", description: "OpenAI \u517C\u5BB9\u5C42\uFF1B\u9ED8\u8BA4\u97F3\u8272\u53EF\u628A voice \u7559\u7A7A\u3002" },
    en: { name: "Fish Audio", description: "OpenAI-compatible layer; leave voice blank for the default voice." }
  },
  "xiaomi-mimo": {
    zh: { name: "\u5C0F\u7C73 MiMo", description: "MiMo ASR / TTS\uFF0C\u8D70\u97F3\u9891\u6269\u5C55\u534F\u8BAE\u3002" },
    en: { name: "Xiaomi MiMo", description: "MiMo ASR / TTS over the chat-audio protocol." }
  },
  minimax: {
    zh: { name: "MiniMax", description: "MiniMax \u8BC6\u522B\u4E0E\u5408\u6210\uFF1BBase URL \u53EF\u6539\u4E3A\u56FD\u5185\u7AD9\u3002" },
    en: { name: "MiniMax", description: "MiniMax STT and TTS; Base URL is editable for regional endpoints." }
  },
  elevenlabs: {
    zh: { name: "ElevenLabs", description: "Scribe \u8BC6\u522B + Eleven \u5408\u6210\uFF1BTTS \u7684 voice \u586B Voice ID\u3002" },
    en: { name: "ElevenLabs", description: "Scribe STT + Eleven TTS; use a Voice ID for the TTS voice." }
  },
  "local-paraformer": {
    zh: { name: "Paraformer \u8F7B\u91CF\u8BC6\u522B", description: "\u4E2D\u6587\u79BB\u7EBF\u8BC6\u522B\uFF0C\u7EA6 78 MB\uFF0C\u4F53\u79EF\u5C0F\u3001\u542F\u52A8\u5FEB\u3001\u4E0D\u6DFB\u52A0\u6807\u70B9\u3002" },
    en: { name: "Paraformer \xB7 lightweight STT", description: "Offline Chinese STT, ~78 MB, small and fast to start, no punctuation." }
  },
  "local-sensevoice": {
    zh: { name: "SenseVoice \u9AD8\u7CBE\u5EA6\u8BC6\u522B", description: "\u4E2D / \u82F1 / \u65E5 / \u97E9 / \u7CA4\u79BB\u7EBF\u8BC6\u522B\uFF0C\u7EA6 239 MB\uFF0C\u81EA\u52A8\u8865\u6807\u70B9\u3002" },
    en: { name: "SenseVoice \xB7 high-accuracy STT", description: "Offline zh / en / ja / ko / yue STT, ~239 MB, automatic punctuation." }
  },
  "local-melo": {
    zh: { name: "MeloTTS \u8F7B\u91CF\u4E2D\u82F1\u6717\u8BFB", description: "\u4E2D\u82F1\u53CC\u8BED\u79BB\u7EBF\u6717\u8BFB\uFF0C\u7EA6 61 MB\uFF0C\u9ED8\u8BA4\u5973\u58F0\uFF0CMIT \u8BB8\u53EF\u3002" },
    en: { name: "MeloTTS \xB7 lightweight zh/en TTS", description: "Offline Chinese + English TTS, ~61 MB, default female voice, MIT license." }
  },
  "local-vits": {
    zh: { name: "VITS \u591A\u97F3\u8272\u4E2D\u6587\u6717\u8BFB", description: "\u4E2D\u6587\u79BB\u7EBF\u6717\u8BFB\uFF0C\u7EA6 116 MB\uFF0C\u542B 5 \u4E2A\u8BF4\u8BDD\u4EBA\u3002" },
    en: { name: "VITS \xB7 multi-voice Chinese TTS", description: "Offline Chinese TTS, ~116 MB, with 5 speakers." }
  },
  "local-whisper-server": {
    zh: { name: "\u672C\u673A Whisper \u670D\u52A1", description: "\u8FDE\u63A5\u672C\u673A OpenAI \u517C\u5BB9\u8BC6\u522B\u670D\u52A1\uFF0C\u5982 whisper.cpp\u3001faster-whisper \u6216 LocalAI\u3002" },
    en: { name: "Local Whisper server", description: "Connect a local OpenAI-compatible STT server such as whisper.cpp, faster-whisper, or LocalAI." }
  },
  "local-kokoro-server": {
    zh: { name: "\u672C\u673A Kokoro \u670D\u52A1", description: "\u8FDE\u63A5\u672C\u673A OpenAI \u517C\u5BB9\u6717\u8BFB\u670D\u52A1\uFF0C\u5982 Kokoro-FastAPI \u6216 LocalAI\uFF08\u9700\u81EA\u884C\u542F\u52A8\uFF09\u3002" },
    en: { name: "Local Kokoro server", description: "Connect a local OpenAI-compatible TTS server such as Kokoro-FastAPI or LocalAI (run it yourself)." }
  }
};
function presetCopy(preset, lang) {
  const hit = PRESET_COPY[preset.id];
  if (hit) return hit[lang];
  return { name: preset.name || preset.id, description: preset.description || "" };
}
function protocolLabel(protocol, lang) {
  const labels = {
    openai: ["OpenAI \u517C\u5BB9", "OpenAI-compatible"],
    "xiaomi-chat-audio": ["\u5C0F\u7C73 MiMo \u97F3\u9891", "Xiaomi MiMo audio"],
    elevenlabs: ["ElevenLabs", "ElevenLabs"],
    minimax: ["MiniMax", "MiniMax"],
    "local-paraformer": ["Paraformer\uFF08\u5185\u7F6E\uFF09", "Paraformer (built-in)"],
    "local-sensevoice": ["SenseVoice\uFF08\u5185\u7F6E\uFF09", "SenseVoice (built-in)"],
    "local-vits": ["VITS\uFF08\u5185\u7F6E\uFF09", "VITS (built-in)"],
    "local-melo": ["MeloTTS\uFF08\u5185\u7F6E\uFF09", "MeloTTS (built-in)"]
  };
  const pair = labels[protocol];
  return pair ? lang === "zh" ? pair[0] : pair[1] : protocol;
}
var LOCAL_ENGINE = {
  "local-paraformer": "paraformer",
  "local-sensevoice": "sensevoice",
  "local-melo": "melo",
  "local-vits": "vits"
};
var LOCAL_FALLBACK_MB = { sensevoice: 239, paraformer: 78, vits: 116, melo: 61 };
var LOCAL_TITLES = {
  "local-paraformer": ["\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u8BC6\u522B", "Built-in local STT"],
  "local-sensevoice": ["\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u8BC6\u522B", "Built-in local STT"],
  "local-melo": ["\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u5408\u6210", "Built-in local TTS"],
  "local-vits": ["\u5185\u7F6E\u672C\u5730\u8BED\u97F3\u5408\u6210", "Built-in local TTS"]
};
var LOCAL_META = {
  "local-paraformer": ["Model paraformer-zh-small \xB7 \u4E2D\u6587\u4E3A\u4E3B \xB7 \u4E0D\u6DFB\u52A0\u6807\u70B9", "Model paraformer-zh-small \xB7 Chinese-focused \xB7 no punctuation"],
  "local-sensevoice": ["Model sensevoice-small \xB7 \u4E2D / \u82F1 / \u65E5 / \u97E9 / \u7CA4 \xB7 \u81EA\u52A8\u6807\u70B9", "Model sensevoice-small \xB7 zh / en / ja / ko / yue \xB7 punctuation"],
  "local-melo": ["Model melo-tts-zh_en \xB7 \u4E2D\u82F1\u53CC\u8BED \xB7 \u9ED8\u8BA4\u5973\u58F0", "Model melo-tts-zh_en \xB7 Chinese + English \xB7 default female voice"],
  "local-vits": ["Model vits-zh-ll \xB7 \u4E2D\u6587 \xB7 5 \u4E2A\u8BF4\u8BDD\u4EBA", "Model vits-zh-ll \xB7 Chinese \xB7 5 speakers"]
};
function fieldDomId(providerId, kind, key) {
  return "dshcv-" + providerId.replace(/[^A-Za-z0-9_-]/g, "-") + "-" + kind + "-" + key;
}
function settingsStateSignature(settings, newKeys, clearKeys) {
  return JSON.stringify({
    settings,
    newKeys: Object.entries(newKeys).filter(([, value]) => typeof value === "string" && value.trim()).sort(([a], [b]) => a.localeCompare(b)),
    clearKeys: Array.from(clearKeys).sort()
  });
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
  const [saveError, setSaveError] = (0, import_react.useState)("");
  const [lastSaved, setLastSaved] = (0, import_react.useState)(false);
  const [previewLoading, setPreviewLoading] = (0, import_react.useState)(false);
  const [previewing, setPreviewing] = (0, import_react.useState)(false);
  const [previewStatus, setPreviewStatus] = (0, import_react.useState)(null);
  const [testText, setTestText] = (0, import_react.useState)(() => T("\u4F60\u597D\uFF0C\u6211\u662F Voxi\uFF0C\u4F60\u7684\u8BED\u97F3\u52A9\u624B\u3002", "Hello, this is Voxi, your voice assistant."));
  const [modelInfo, setModelInfo] = (0, import_react.useState)({ models: [], voices: [] });
  const previewAudioRef = (0, import_react.useRef)(null);
  const previewUrlRef = (0, import_react.useRef)(null);
  const load = (0, import_react.useCallback)(async () => {
    try {
      const cfg = await fetchJson(BASE + "/config");
      setConfig(cfg);
      setPresets(Array.isArray(cfg?.presets) ? cfg.presets : []);
      setDraft(clone(cfg?.settings || { version: 1, providers: [], sttProviderId: "", ttsProviderId: "", behavior: {} }));
      setNewKeys({});
      setClearKeys(/* @__PURE__ */ new Set());
      setSaveError("");
      setLastSaved(false);
      setStatus(null);
    } catch (e) {
      setStatus({ kind: "err", text: T("\u65E0\u6CD5\u52A0\u8F7D\u8BBE\u7F6E\uFF1A", "Could not load settings: ") + errorMessage(e) });
    }
  }, []);
  (0, import_react.useEffect)(() => {
    void load();
  }, [load]);
  const loadModels = (0, import_react.useCallback)(async () => {
    try {
      const info = await fetchJson(BASE + "/models");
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
  const dirty = Boolean(draft && config && settingsStateSignature(draft, newKeys, clearKeys) !== settingsStateSignature(config.settings, {}, /* @__PURE__ */ new Set()));
  const editState = JSON.stringify([draft, newKeys, Array.from(clearKeys).sort()]);
  (0, import_react.useEffect)(() => {
    if (!saving) setSaveError("");
  }, [editState]);
  (0, import_react.useEffect)(() => {
    if (!dirty) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  (0, import_react.useEffect)(() => () => {
    const audio = previewAudioRef.current;
    if (audio) {
      try {
        audio.pause();
      } catch {
      }
    }
    const url = previewUrlRef.current;
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
      }
    }
  }, []);
  const stopPreview = () => {
    const audio = previewAudioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
      }
    }
    previewAudioRef.current = null;
    const url = previewUrlRef.current;
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
      }
    }
    previewUrlRef.current = null;
    setPreviewing(false);
  };
  const makeProvider = (preset, name) => ({
    id: preset.id,
    name: name || preset.name,
    protocol: preset.protocol || "openai",
    stt: preset.stt ? { ...preset.stt, apiKeyHeader: preset.stt.apiKeyHeader || "Authorization", apiKeyPrefix: preset.stt.apiKeyPrefix ?? "Bearer ", hasKey: false } : null,
    tts: preset.tts ? { ...preset.tts, apiKeyHeader: preset.tts.apiKeyHeader || "Authorization", apiKeyPrefix: preset.tts.apiKeyPrefix ?? "Bearer ", responseFormat: preset.tts.responseFormat || "mp3", hasKey: false } : null
  });
  const addProvider = (preset) => {
    const copy = presetCopy(preset, lang);
    updateDraft((prev) => {
      if (prev.providers.some((p) => p.id === preset.id)) return prev;
      const provider = makeProvider(preset, copy.name);
      return {
        ...prev,
        providers: [...prev.providers, provider],
        sttProviderId: prev.sttProviderId || (provider.stt ? provider.id : ""),
        ttsProviderId: prev.ttsProviderId || (provider.tts ? provider.id : "")
      };
    });
    let text;
    if (preset.protocol.startsWith("local-")) text = T("\u5DF2\u52A0\u5165\u300C" + copy.name + "\u300D\uFF1A\u9700\u8981\u65F6\u4E0B\u8F7D\u6A21\u578B\u6216\u586B\u5199\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55\uFF0C\u7136\u540E\u70B9\u51FB\u4FDD\u5B58\u3002", 'Added "' + copy.name + '": download the model or set a custom model directory when needed, then save.', lang);
    else if (preset.id.startsWith("local-")) text = T("\u5DF2\u52A0\u5165\u300C" + copy.name + "\u300D\uFF1A\u786E\u8BA4\u672C\u673A\u670D\u52A1\u5730\u5740\u540E\u70B9\u51FB\u4FDD\u5B58\u3002", 'Added "' + copy.name + '": check the local server URL, then save.', lang);
    else text = T("\u5DF2\u52A0\u5165\u300C" + copy.name + "\u300D\uFF1A\u586B\u5199 API Key \u540E\u70B9\u51FB\u4FDD\u5B58\u3002", 'Added "' + copy.name + '": enter the API key, then save.', lang);
    setStatus({ kind: "info", text });
  };
  const addCustom = () => {
    let n = 1;
    while (providers.some((p) => p.id === "custom-" + n)) n += 1;
    const id = "custom-" + n;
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
    updateDraft((prev) => {
      const remaining = prev.providers.filter((p) => p.id !== id);
      return {
        ...prev,
        providers: remaining,
        sttProviderId: prev.sttProviderId === id ? remaining.find((p) => p.stt)?.id || "" : prev.sttProviderId,
        ttsProviderId: prev.ttsProviderId === id ? remaining.find((p) => p.tts)?.id || "" : prev.ttsProviderId
      };
    });
    setNewKeys((prev) => {
      const next = { ...prev };
      delete next[id + ":stt"];
      delete next[id + ":tts"];
      return next;
    });
    setClearKeys((prev) => {
      const next = new Set(prev);
      next.delete(id + ":stt");
      next.delete(id + ":tts");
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
    setSaveError("");
    setStatus(null);
    try {
      const payloadProviders = providers.map((p) => {
        const cleanEndpoint = (ep, kind) => {
          if (!ep) return null;
          const { hasKey: _hasKey, apiKey: _oldKey, ...rest } = ep;
          const typed = newKeys[p.id + ":" + kind];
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
      setLastSaved(true);
      setSaveError("");
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const testTts = async () => {
    if (previewing) {
      stopPreview();
      setPreviewStatus(null);
      return;
    }
    setPreviewLoading(true);
    setPreviewStatus(null);
    try {
      const res = await fetch(BASE + "/tts", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: testText.trim() || T("\u4F60\u597D\uFF0C\u8FD9\u662F\u4E00\u6BB5\u8BED\u97F3\u6D4B\u8BD5\u3002", "Hello, this is a voice preview.") })
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || "HTTP " + res.status);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      let finished = false;
      const finish = (result) => {
        if (finished) return;
        finished = true;
        if (previewAudioRef.current === audio) previewAudioRef.current = null;
        if (previewUrlRef.current === url) previewUrlRef.current = null;
        try {
          URL.revokeObjectURL(url);
        } catch {
        }
        setPreviewing(false);
        if (result !== void 0) setPreviewStatus(result);
      };
      audio.onended = () => finish(null);
      audio.onerror = () => finish({ kind: "err", text: T("\u65E0\u6CD5\u64AD\u653E\u8BD5\u542C\u97F3\u9891", "Could not play preview audio", lang) });
      setPreviewing(true);
      setPreviewStatus({ kind: "ok", text: T("\u6B63\u5728\u8BD5\u542C\uFF08\u4F7F\u7528\u5DF2\u4FDD\u5B58\u7684 TTS \u914D\u7F6E\uFF09", "Playing preview (saved TTS settings)", lang) });
      void audio.play().catch((e) => finish({ kind: "err", text: errorMessage(e) }));
    } catch (e) {
      setPreviewStatus({ kind: "err", text: errorMessage(e) });
    } finally {
      setPreviewLoading(false);
    }
  };
  const prepareModel = async (engine, verifyOnly = false) => {
    try {
      const res = await postJson("/models/prepare", { engine });
      if (res?.model) setModelInfo((prev) => ({ ...prev, models: prev.models.map((m) => m.engine === engine ? res.model : m) }));
      const label = engine === "sensevoice" ? T("SenseVoice \u9AD8\u7CBE\u5EA6\u8BC6\u522B", "SenseVoice (high accuracy)", lang) : engine === "paraformer" ? T("Paraformer \u8F7B\u91CF\u8BC6\u522B", "Paraformer (lightweight)", lang) : engine === "melo" ? T("MeloTTS \u8F7B\u91CF\u4E2D\u82F1\u6717\u8BFB", "MeloTTS (lightweight zh/en)", lang) : T("VITS \u591A\u97F3\u8272\u4E2D\u6587\u6717\u8BFB", "VITS Chinese TTS", lang);
      setStatus({ kind: "info", text: verifyOnly ? T("\u5F00\u59CB\u6821\u9A8C\u672C\u5730\u6A21\u578B\uFF08" + label + "\uFF09\u2026", "Verifying local model (" + label + ")\u2026", lang) : T("\u5F00\u59CB\u51C6\u5907\u672C\u5730\u6A21\u578B\uFF08" + label + "\uFF09\u2026", "Preparing local model (" + label + ")\u2026", lang) });
      void loadModels();
    } catch (e) {
      setStatus({ kind: "err", text: errorMessage(e) });
    }
  };
  const renderEndpoint = (p, kind) => {
    const ep = p[kind];
    if (!ep) return null;
    const localEngine = LOCAL_ENGINE[p.protocol] || null;
    if (localEngine) {
      const model = modelInfo.models.find((m) => m.engine === localEngine);
      const installed = Boolean(model?.installed);
      const customDir = typeof ep.modelDir === "string" ? ep.modelDir.trim() : "";
      const phase = String(model?.phase || "idle");
      const totalBytes = Number(model?.totalBytes || 0);
      const pct = totalBytes > 0 ? Math.min(100, Math.max(0, Math.round(Number(model?.completedBytes || 0) / totalBytes * 100))) : 0;
      const busy = phase === "checking" || phase === "downloading" || phase === "verifying";
      const totalMB = totalBytes > 0 ? Math.round(totalBytes / 1024 / 1024) : LOCAL_FALLBACK_MB[localEngine] || 0;
      const title = LOCAL_TITLES[p.protocol] ? lang === "zh" ? LOCAL_TITLES[p.protocol][0] : LOCAL_TITLES[p.protocol][1] : p.protocol;
      const meta = LOCAL_META[p.protocol] ? lang === "zh" ? LOCAL_META[p.protocol][0] : LOCAL_META[p.protocol][1] : "";
      const statusText = customDir ? T("\u4F7F\u7528\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55", "Custom model directory", lang) : installed ? T("\u6A21\u578B\u5DF2\u5C31\u7EEA", "Model ready", lang) : busy ? T("\u51C6\u5907\u4E2D\u2026", "Preparing\u2026", lang) : phase === "error" ? T("\u51C6\u5907\u5931\u8D25", "Preparation failed", lang) : T("\u53EF\u6309\u9700\u4E0B\u8F7D", "Optional download", lang);
      const statusClass = customDir ? "dshcv-tag dshcv-tag-info" : installed ? "dshcv-tag dshcv-tag-ok" : busy ? "dshcv-tag dshcv-tag-info" : phase === "error" ? "dshcv-tag dshcv-tag-warn" : "dshcv-tag";
      const modelDirId = fieldDomId(p.id, kind, "modelDir");
      const voiceId2 = fieldDomId(p.id, kind, "voice");
      const speedId2 = fieldDomId(p.id, kind, "speed");
      const phaseLabel = phase === "downloading" ? T("\u4E0B\u8F7D", "downloading", lang) : phase === "verifying" ? T("\u6821\u9A8C", "verifying", lang) : T("\u68C0\u67E5", "checking", lang);
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-endpoint", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-endpoint-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { className: "dshcv-endpoint-title", children: title }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: statusClass, children: statusText })
        ] }),
        meta && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line", style: { marginBottom: 8 }, children: meta }),
        (p.protocol === "local-vits" || p.protocol === "local-melo") && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid", style: { marginBottom: 10 }, children: [
          p.protocol === "local-vits" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: voiceId2, children: T("\u8BF4\u8BDD\u4EBA", "Speaker", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { id: voiceId2, className: "dshcv-select", value: ep.voice || "suyingxue", onChange: (e) => updateEndpoint(p.id, kind, "voice", e.target.value), children: (modelInfo.voices.length ? modelInfo.voices : [{ id: "suyingxue", label: "\u7D20\u6620\u96EA" }]).map((v) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: v.id, children: v.label + " (" + v.id + ")" }, v.id)) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field dshcv-field-narrow", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: speedId2, children: T("\u8BED\u901F\uFF080.5\u20132.0\uFF09", "Speed (0.5\u20132.0)", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: speedId2, className: "dshcv-input", type: "number", step: "0.05", min: "0.5", max: "2", value: ep.speed ?? 1, onChange: (e) => updateEndpoint(p.id, kind, "speed", e.target.value === "" ? 1 : Number(e.target.value) || 1) })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: modelDirId, children: T("\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55\uFF08\u53EF\u9009\uFF1B\u7559\u7A7A\u5219\u4F7F\u7528\u63D2\u4EF6\u4E0B\u8F7D\u7684\u5185\u7F6E\u6A21\u578B\uFF09", "Custom model directory (optional; blank = plugin-managed model)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: modelDirId, className: "dshcv-input dshcv-mono", value: ep.modelDir || "", spellCheck: false, placeholder: kind === "stt" ? p.protocol === "local-paraformer" ? "~/models/paraformer" : "~/models/sensevoice" : p.protocol === "local-melo" ? "~/models/melo-tts" : "~/models/vits-zh-ll", onChange: (e) => updateEndpoint(p.id, kind, "modelDir", e.target.value) })
        ] }),
        customDir ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-box", style: { marginTop: 10 }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line", children: T("\u4F7F\u7528\u4F60\u81EA\u5DF1\u7684 sherpa-onnx \u6A21\u578B\u76EE\u5F55\uFF1A\u4E0D\u4F1A\u4E0B\u8F7D\u6216\u6821\u9A8C\u63D2\u4EF6\u5185\u7F6E\u6A21\u578B\uFF0C\u8BF7\u786E\u8BA4\u76EE\u5F55\u5185\u5305\u542B\u5BF9\u5E94\u683C\u5F0F\u7684\u6A21\u578B\u6587\u4EF6\u3002", "Using your own sherpa-onnx model directory: no plugin download or hash check; make sure it contains the matching model files.", lang) }) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-box", style: { marginTop: 10 }, children: busy ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-model-line", children: [
            T("\u6B63\u5728\u51C6\u5907\u6A21\u578B", "Preparing model", lang),
            "\uFF08",
            phaseLabel,
            "\uFF09",
            model?.file ? " \xB7 " + model.file : "",
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { float: "right", marginLeft: 8 }, children: [
              pct,
              "%"
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct, "aria-label": T("\u51C6\u5907\u672C\u5730\u6A21\u578B", "Preparing local model", lang), children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-progress-fill", style: { width: pct + "%" } }) })
        ] }) : installed ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-model-box-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-ok-line", children: [
            "\u2713 ",
            T("\u6A21\u578B\u5DF2\u5C31\u7EEA\uFF08\u7EA6 " + totalMB + " MB\uFF09\uFF0C\u79BB\u7EBF\u53EF\u7528", "Model ready (~" + totalMB + " MB), available offline", lang)
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: saving, onClick: () => {
            void prepareModel(localEngine, true);
          }, children: T("\u91CD\u65B0\u6821\u9A8C", "Verify again", lang) })
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line", children: T("\u5C1A\u672A\u4E0B\u8F7D\uFF08\u7EA6 " + totalMB + " MB\uFF0C\u53EF\u9009\uFF09\u3002\u53EA\u6709\u70B9\u51FB\u4E0B\u65B9\u6309\u94AE\u624D\u4F1A\u8054\u7F51\u4E0B\u8F7D\u5E76\u6821\u9A8C\uFF1B\u4E5F\u53EF\u4EE5\u6539\u7528\u4E91\u7AEF\u670D\u52A1\u3001\u672C\u673A\u670D\u52A1\u6216\u4E0A\u9762\u7684\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55\u3002", "Not downloaded (~" + totalMB + " MB, optional). Nothing is fetched until you click below; you can also use a cloud provider, a local server, or the custom model directory above.", lang) }),
          model?.error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-line dshcv-err", children: model.error }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-model-actions", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn dshcv-btn-accent", disabled: saving, onClick: () => {
            void prepareModel(localEngine);
          }, children: T("\u4E0B\u8F7D\u5E76\u51C6\u5907\u672C\u5730\u6A21\u578B\uFF08\u53EF\u9009\uFF09", "Download and prepare local model (optional)", lang) }) })
        ] }) })
      ] }, kind);
    }
    const keyName = p.id + ":" + kind;
    const cleared = clearKeys.has(keyName);
    const hasKey = Boolean(ep.hasKey);
    const baseUrlId = fieldDomId(p.id, kind, "baseUrl");
    const modelId = fieldDomId(p.id, kind, "model");
    const apiKeyId = fieldDomId(p.id, kind, "apiKey");
    const languageId = fieldDomId(p.id, kind, "language");
    const voiceId = fieldDomId(p.id, kind, "voice");
    const formatId = fieldDomId(p.id, kind, "responseFormat");
    const speedId = fieldDomId(p.id, kind, "speed");
    const pathId = fieldDomId(p.id, kind, "path");
    const headerId = fieldDomId(p.id, kind, "apiKeyHeader");
    const prefixId = fieldDomId(p.id, kind, "apiKeyPrefix");
    const extraId = fieldDomId(p.id, kind, kind === "stt" ? "prompt" : "instructions");
    const statusTag = cleared ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag dshcv-tag-warn", children: T("\u4FDD\u5B58\u540E\u5C06\u6E05\u9664\u5DF2\u4FDD\u5B58\u7684 Key", "Saved key will be cleared on save", lang) }) : hasKey ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag dshcv-tag-ok", children: T("Key \u5DF2\u4FDD\u5B58", "Key saved", lang) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: T("\u672A\u4FDD\u5B58 Key", "No key", lang) });
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-endpoint", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-endpoint-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { className: "dshcv-endpoint-title", children: kind === "stt" ? T("\u8BED\u97F3\u8BC6\u522B\uFF08STT\uFF09", "Speech recognition (STT)", lang) : T("\u8BED\u97F3\u5408\u6210\uFF08TTS\uFF09", "Speech synthesis (TTS)", lang) }),
        statusTag
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: baseUrlId, children: "Base URL" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: baseUrlId, className: "dshcv-input", value: ep.baseUrl || "", placeholder: "https://api.openai.com/v1", spellCheck: false, onChange: (e) => updateEndpoint(p.id, kind, "baseUrl", e.target.value) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: modelId, children: T("\u6A21\u578B", "Model", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: modelId, className: "dshcv-input", value: ep.model || "", spellCheck: false, onChange: (e) => updateEndpoint(p.id, kind, "model", e.target.value) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: apiKeyId, children: "API Key" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: apiKeyId, className: "dshcv-input", type: "password", autoComplete: "off", spellCheck: false, disabled: cleared, value: cleared ? "" : newKeys[keyName] || "", placeholder: cleared ? T("\u4FDD\u5B58\u540E\u5C06\u6E05\u9664", "Will be cleared on save", lang) : hasKey ? T("\u7559\u7A7A\u4FDD\u6301\u4E0D\u53D8", "Leave blank to keep", lang) : "sk-...", onChange: (e) => setNewKeys((prev) => ({ ...prev, [keyName]: e.target.value })) })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-grid", style: { marginTop: 10 }, children: kind === "stt" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: languageId, children: T("\u8BC6\u522B\u8BED\u8A00\uFF08\u7559\u7A7A\u7528\u9ED8\u8BA4\u503C\uFF0Cauto = \u81EA\u52A8\uFF09", "Language (blank = default, auto = detect)", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: languageId, className: "dshcv-input", value: ep.language || "", placeholder: "zh", onChange: (e) => updateEndpoint(p.id, kind, "language", e.target.value) })
      ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: voiceId, children: T("\u97F3\u8272\uFF08voice\uFF09", "Voice", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: voiceId, className: "dshcv-input", value: ep.voice || "", placeholder: "alloy", onChange: (e) => updateEndpoint(p.id, kind, "voice", e.target.value) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: formatId, children: T("\u8FD4\u56DE\u683C\u5F0F", "Format", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { id: formatId, className: "dshcv-select", value: ep.responseFormat || "mp3", onChange: (e) => updateEndpoint(p.id, kind, "responseFormat", e.target.value), children: ["mp3", "wav", "opus", "aac", "flac"].map((f) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: f, children: f }, f)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: speedId, children: T("\u8BED\u901F", "Speed", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: speedId, className: "dshcv-input", type: "number", step: "0.05", min: "0.25", max: "4", value: ep.speed ?? "", onChange: (e) => updateEndpoint(p.id, kind, "speed", e.target.value === "" ? void 0 : Number(e.target.value)) })
        ] })
      ] }) }),
      hasKey && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", style: { marginTop: 8 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: cleared, onChange: (e) => {
          const on = e.target.checked;
          toggleClear(keyName, on);
          if (on) setNewKeys((prev) => {
            const next = { ...prev };
            delete next[keyName];
            return next;
          });
        } }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: T("\u6E05\u9664\u5DF2\u4FDD\u5B58\u7684 API Key", "Clear saved API key", lang) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "dshcv-adv", style: { marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: T("\u9AD8\u7EA7\u9009\u9879\uFF08\u63A5\u53E3\u8DEF\u5F84\u3001\u9274\u6743\u5934\u7B49\uFF09", "Advanced (path, auth header, and more)", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-adv-body", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: pathId, children: T("\u63A5\u53E3\u8DEF\u5F84", "Path", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: pathId, className: "dshcv-input dshcv-mono", value: ep.path || "", placeholder: kind === "stt" ? "/audio/transcriptions" : "/audio/speech", onChange: (e) => updateEndpoint(p.id, kind, "path", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: headerId, children: T("API Key \u8BF7\u6C42\u5934", "API key header", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: headerId, className: "dshcv-input dshcv-mono", value: ep.apiKeyHeader || "", placeholder: "Authorization", onChange: (e) => updateEndpoint(p.id, kind, "apiKeyHeader", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: prefixId, children: T("\u524D\u7F00", "Prefix", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: prefixId, className: "dshcv-input dshcv-mono", value: ep.apiKeyPrefix || "", placeholder: "Bearer ", onChange: (e) => updateEndpoint(p.id, kind, "apiKeyPrefix", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: extraId, children: kind === "stt" ? T("\u63D0\u793A\u8BCD\uFF08prompt\uFF09", "Prompt", lang) : T("\u98CE\u683C\u6307\u4EE4\uFF08instructions\uFF09", "Instructions", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: extraId, className: "dshcv-input", value: (kind === "stt" ? ep.prompt : ep.instructions) || "", onChange: (e) => updateEndpoint(p.id, kind, kind === "stt" ? "prompt" : "instructions", e.target.value) })
          ] })
        ] }) })
      ] })
    ] }, kind);
  };
  const behavior = draft?.behavior || {};
  const presetOrder = (pr) => {
    const i = LOCAL_PRESET_ORDER.indexOf(pr.id);
    return i === -1 ? 99 : i;
  };
  const builtinLocal = presets.filter((pr) => pr.protocol.startsWith("local-")).sort((a, b) => presetOrder(a) - presetOrder(b));
  const localServers = presets.filter((pr) => pr.id.startsWith("local-") && !pr.protocol.startsWith("local-")).sort((a, b) => presetOrder(a) - presetOrder(b));
  const cloudPresets = presets.filter((pr) => !pr.id.startsWith("local-"));
  const renderPresetChips = (list) => list.map((pr) => {
    const exists = providers.some((p) => p.id === pr.id);
    const copy = presetCopy(pr, lang);
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", className: "dshcv-chip", disabled: exists, title: copy.description, "aria-label": exists ? T("\u5DF2\u6DFB\u52A0\uFF1A" + copy.name, "Added: " + copy.name, lang) : T("\u6DFB\u52A0\uFF1A" + copy.name, "Add: " + copy.name, lang), onClick: () => addProvider(pr), children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": "true", children: exists ? "\u2713" : "+" }),
      copy.name
    ] }, pr.id);
  });
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-settings", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: CSS }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-hero", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-hero-icon", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MicIcon, { size: 20 }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-hero-body", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-hero-text", children: T("\u5728\u4F1A\u8BDD\u8F93\u5165\u6846\u53F3\u4FA7\u70B9\u51FB\u9EA6\u514B\u98CE\u5373\u53EF\u5F00\u59CB\uFF1B\u56DE\u590D\u4F1A\u9010\u53E5\u6717\u8BFB\uFF0C\u5F00\u53E3\u5373\u53EF\u6253\u65AD\u3002", "Click the microphone beside the composer to start; replies are spoken sentence by sentence and you can interrupt by speaking.", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-hero-chips", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-pill", children: T("\u4E91\u7AEF / \u672C\u5730\u6A21\u578B\u5747\u53EF", "Cloud or local models", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-pill", children: T("API Key \u4EC5\u4FDD\u5B58\u5728\u5BBF\u4E3B", "API keys stay on the host", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-pill", children: T("\u672C\u5730\u6A21\u578B\u4E0E\u97F3\u9891\u4E0D\u51FA\u672C\u673A", "Local models and audio stay on this machine", lang) })
        ] })
      ] })
    ] }),
    status && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-alert", "data-kind": status.kind, role: status.kind === "err" ? "alert" : "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-alert-icon", "aria-hidden": "true", children: status.kind === "ok" ? "\u2713" : status.kind === "err" ? "!" : "i" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-alert-body", children: status.text }),
      !draft && status.kind === "err" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", onClick: () => {
        setStatus(null);
        void load();
      }, children: T("\u91CD\u8BD5", "Retry", lang) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-iconbtn", "aria-label": T("\u5173\u95ED\u63D0\u793A", "Dismiss", lang), onClick: () => setStatus(null), children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": "true", children: "\xD7" }) })
    ] }),
    config?.warning && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-alert", "data-kind": "warn", role: "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-alert-icon", "aria-hidden": "true", children: "!" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-alert-body", children: config.warning })
    ] }),
    !draft && !status && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-loading", role: "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-spinner", "aria-hidden": "true" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: T("\u6B63\u5728\u52A0\u8F7D\u8BBE\u7F6E\u2026", "Loading settings\u2026", lang) })
    ] }),
    !draft && status?.kind === "err" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-empty", children: T("\u65E0\u6CD5\u8BFB\u53D6\u8BBE\u7F6E\u3002\u8BF7\u786E\u8BA4 DSH \u5BBF\u4E3B\u6B63\u5728\u8FD0\u884C\uFF0C\u7136\u540E\u70B9\u51FB\u4E0A\u9762\u7684\u300C\u91CD\u8BD5\u300D\u3002", "Settings could not be loaded. Make sure the DSH host is running, then click Retry above.", lang) }),
    draft && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-section-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "dshcv-section-title", children: T("\u6DFB\u52A0\u670D\u52A1\u5546", "Add a provider", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: T("\u5DF2\u6DFB\u52A0 " + providers.length + " \u4E2A", providers.length + " added", lang) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-section-desc", children: T("\u672C\u5730\u6A21\u578B\u5B8C\u5168\u6309\u9700\u3001\u4E0D\u4F1A\u81EA\u52A8\u4E0B\u8F7D\uFF1B\u4E91\u7AEF\u670D\u52A1\u5546\u53EA\u9700\u586B\u597D API Key\u3002\u5148\u9009\u4E00\u4E2A\u9884\u8BBE\u5F00\u59CB\u3002", "Local models are strictly opt-in and never downloaded automatically; cloud providers just need an API key. Start from a preset.", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-add-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-add-label", children: T("\u5185\u7F6E\u672C\u5730\u6A21\u578B\uFF08\u53EF\u9009\u4E0B\u8F7D\uFF09", "Built-in local models (optional download)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-chips", children: renderPresetChips(builtinLocal) })
        ] }),
        localServers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-add-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-add-label", children: T("\u672C\u673A\u8FD0\u884C\u7684\u670D\u52A1\uFF08\u4E0D\u4E0B\u8F7D\u6A21\u578B\uFF09", "Local servers (no model download)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-chips", children: renderPresetChips(localServers) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-add-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-add-label", children: T("\u4E91\u7AEF\u670D\u52A1\u5546", "Cloud providers", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-chips", children: [
            renderPresetChips(cloudPresets),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", className: "dshcv-chip", onClick: addCustom, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": "true", children: "+" }),
              T("\u81EA\u5B9A\u4E49\u670D\u52A1\u5546", "Custom provider", lang)
            ] })
          ] })
        ] }),
        builtinLocal.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-inline-note", children: T("\u8F7B\u91CF\u7EC4\u5408\uFF08Paraformer + MeloTTS\uFF09\u7EA6 139 MB\uFF1BSenseVoice \u4E0E VITS \u662F\u9AD8\u8D28\u91CF\u53EF\u9009\u6863\u3002", "Lightweight pair (Paraformer + MeloTTS) is ~139 MB; SenseVoice and VITS are higher-quality options.", lang) })
      ] }),
      providers.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-empty", children: T("\u8FD8\u6CA1\u6709\u670D\u52A1\u5546\u3002\u4ECE\u4E0A\u9762\u7684\u9884\u8BBE\u91CC\u6DFB\u52A0\u4E00\u4E2A\uFF0C\u6216\u6DFB\u52A0\u81EA\u5B9A\u4E49\u670D\u52A1\u5546\uFF1B\u6DFB\u52A0\u540E\u5728\u8FD9\u91CC\u586B\u5199\u914D\u7F6E\u3002", "No providers yet. Add a preset above or a custom provider, then configure it here.", lang) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-section-head", style: { marginTop: 2 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "dshcv-section-title", children: T("\u5DF2\u6DFB\u52A0\u7684\u670D\u52A1\u5546", "Added providers", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-section-desc", children: T("\u4FEE\u6539\u540E\u70B9\u51FB\u5E95\u90E8\u300C\u4FDD\u5B58\u8BBE\u7F6E\u300D\u751F\u6548", "Click \u201CSave settings\u201D at the bottom to apply changes", lang) })
        ] }),
        providers.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-card", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-provider-head", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "dshcv-name-input", value: p.name || "", placeholder: T("\u670D\u52A1\u5546\u540D\u79F0", "Provider name", lang), "aria-label": T("\u663E\u793A\u540D\u79F0", "Display name", lang), title: T("\u70B9\u51FB\u4FEE\u6539\u663E\u793A\u540D\u79F0", "Click to rename", lang), onChange: (e) => updateProviderName(p.id, e.target.value) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tags", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag", children: protocolLabel(p.protocol, lang) }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn dshcv-btn-danger", "aria-label": T("\u79FB\u9664 " + (p.name || p.id), "Remove " + (p.name || p.id), lang), onClick: () => removeProvider(p.id), children: T("\u79FB\u9664", "Remove", lang) })
          ] }),
          renderEndpoint(p, "stt"),
          renderEndpoint(p, "tts")
        ] }, p.id))
      ] }),
      providers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-section-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "dshcv-section-title", children: T("\u9ED8\u8BA4\u670D\u52A1\u4E0E\u8BD5\u542C", "Defaults & preview", lang) }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid-wide", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-default-stt", children: T("\u9ED8\u8BA4\u8BED\u97F3\u8BC6\u522B\uFF08STT\uFF09", "Default STT provider", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { id: "dshcv-default-stt", className: "dshcv-select", value: draft.sttProviderId || "", onChange: (e) => updateDraft((prev) => ({ ...prev, sttProviderId: e.target.value })), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: T("\u672A\u9009\u62E9", "None", lang) }),
              providers.filter((p) => p.stt).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: p.id, children: p.name || p.id }, p.id))
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-default-tts", children: T("\u9ED8\u8BA4\u8BED\u97F3\u5408\u6210\uFF08TTS\uFF09", "Default TTS provider", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { id: "dshcv-default-tts", className: "dshcv-select", value: draft.ttsProviderId || "", onChange: (e) => updateDraft((prev) => ({ ...prev, ttsProviderId: e.target.value })), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: T("\u672A\u9009\u62E9\uFF08\u53EA\u8BED\u97F3\u8F93\u5165\uFF0C\u4E0D\u6717\u8BFB\uFF09", "None (voice input only)", lang) }),
              providers.filter((p) => p.tts).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: p.id, children: p.name || p.id }, p.id))
            ] })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-divider" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-subhead", children: T("\u8BD5\u542C TTS", "Preview TTS", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-preview-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-preview-text", children: T("\u8BD5\u542C\u6587\u672C", "Preview text", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: "dshcv-preview-text", className: "dshcv-input", value: testText, onChange: (e) => setTestText(e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: previewLoading || !previewing && !draft.ttsProviderId, onClick: () => {
            void testTts();
          }, children: previewLoading ? T("\u5408\u6210\u4E2D\u2026", "Synthesizing\u2026", lang) : previewing ? T("\u505C\u6B62\u8BD5\u542C", "Stop preview", lang) : T("\u8BD5\u542C\u5DF2\u4FDD\u5B58\u7684 TTS", "Preview saved TTS", lang) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-inline-note", children: !draft.ttsProviderId ? T("\u5C1A\u672A\u9009\u62E9\u9ED8\u8BA4 TTS\uFF1B\u8BF7\u5148\u5728\u4E0A\u9762\u9009\u62E9\uFF0C\u4FDD\u5B58\u540E\u518D\u8BD5\u542C\u3002", "No default TTS selected yet; choose one above and save before previewing.", lang) : dirty ? T("\u5F53\u524D\u6709\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\uFF1B\u8BD5\u542C\u4F7F\u7528\u5DF2\u4FDD\u5B58\u7684 TTS \u914D\u7F6E\u3002", "You have unsaved changes; preview uses the saved TTS configuration.", lang) : T("\u4F7F\u7528\u5DF2\u4FDD\u5B58\u7684 TTS \u914D\u7F6E\uFF1B\u4FEE\u6539\u540E\u8BF7\u5148\u4FDD\u5B58\u518D\u8BD5\u542C\u3002", "Uses the saved TTS configuration; save changes before previewing.", lang) }),
        previewStatus && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-alert", "data-kind": previewStatus.kind, role: previewStatus.kind === "err" ? "alert" : "status", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-alert-icon", "aria-hidden": "true", children: previewStatus.kind === "ok" ? "\u2713" : "!" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-alert-body", children: previewStatus.text })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-section-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "dshcv-section-title", children: T("\u5BF9\u8BDD\u884C\u4E3A", "Conversation behavior", lang) }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-section-desc", children: T("\u670D\u52A1\u5546\u4FEE\u6539\u4F1A\u5728\u4E0B\u4E00\u6B21\u8BF7\u6C42\u751F\u6548\uFF1B\u5BF9\u8BDD\u884C\u4E3A\u5728\u91CD\u65B0\u8FDB\u5165\u8BED\u97F3\u6A21\u5F0F\u65F6\u8BFB\u53D6\u3002", "Provider changes apply to the next request; behavior settings are read when you next enter voice mode.", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-check-grid", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.autoSend !== false, onChange: (e) => patchBehavior("autoSend", e.target.checked) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: T("\u8BF4\u5B8C\u81EA\u52A8\u53D1\u9001", "Auto-send after speech", lang) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.readAloud !== "off", onChange: (e) => patchBehavior("readAloud", e.target.checked ? "voice" : "off") }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: T("\u6717\u8BFB\u56DE\u590D", "Read replies aloud", lang) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.voiceCommands !== false, onChange: (e) => patchBehavior("voiceCommands", e.target.checked) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: T("\u8BED\u97F3\u505C\u6B62\u6307\u4EE4\uFF08\u201C\u505C\u6B62\u6717\u8BFB\u201D\u201C\u505C\u6B62\u4EFB\u52A1\u201D\uFF09", "Spoken stop commands", lang) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dshcv-check", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: behavior.partialPreview === true, onChange: (e) => patchBehavior("partialPreview", e.target.checked) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: T("\u8FB9\u8BF4\u8FB9\u51FA\u5B57\uFF08\u591A\u6B21\u8C03\u7528 STT\uFF1B\u672C\u5730\u6A21\u578B\u4F1A\u589E\u52A0 CPU \u5360\u7528\uFF09", "Live captions (repeated STT calls; local models use more CPU)", lang) })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-divider" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-subhead", children: T("\u6253\u65AD\u65B9\u5F0F", "Barge-in", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid-wide", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-interrupt-mode", children: T("\u6267\u884C\u4E2D\u63D2\u8BDD\u65B9\u5F0F", "Interrupt mode while busy", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { id: "dshcv-interrupt-mode", className: "dshcv-select", value: behavior.interruptMode || "steer", onChange: (e) => patchBehavior("interruptMode", e.target.value), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "steer", children: T("\u63D2\u8BDD\uFF08steer\uFF0C\u6CE8\u5165\u5F53\u524D\u56DE\u5408\u7EE7\u7EED\u6267\u884C\uFF09", "Steer (inject into the running turn)", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "cancel", children: T("\u53D6\u6D88\u5F53\u524D\u4EFB\u52A1\uFF0C\u518D\u53D1\u9001\u65B0\u6307\u4EE4", "Cancel the running task, then send", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "queue", children: T("\u6392\u961F\uFF0C\u7B49\u5F53\u524D\u56DE\u5408\u7ED3\u675F\u540E\u53D1\u9001", "Queue after the current turn", lang) })
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-bargein-mode", children: T("\u6717\u8BFB\u65F6\u6253\u65AD\u65B9\u5F0F", "Barge-in mode while speaking", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { id: "dshcv-bargein-mode", className: "dshcv-select", value: behavior.bargeInMode || "auto", onChange: (e) => patchBehavior("bargeInMode", e.target.value), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "auto", children: T("\u81EA\u52A8\uFF1A\u5F00\u53E3\u5373\u6253\u65AD\uFF08\u5EFA\u8BAE\u8033\u673A\uFF09", "Auto: speak to interrupt (headphones recommended)", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "manual", children: T("\u624B\u52A8\uFF1A\u70B9\u201C\u505C\u6B62\u6717\u8BFB\u201D\u6309\u94AE\uFF08\u5916\u653E\u63A8\u8350\uFF09", "Manual: use Stop speaking button (speakers)", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "off", children: T("\u5173\u95ED\uFF1A\u6717\u8BFB\u65F6\u5FFD\u7565\u9EA6\u514B\u98CE", "Off: ignore the mic while speaking", lang) })
            ] })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-section-desc", children: T("\u6717\u8BFB\u65F6\u5F00\u53E3\u4F1A\u5148\u505C\u6B62\u64AD\u653E\u5E76\u8F6C\u5199\uFF0C\u518D\u6309\u201C\u6267\u884C\u4E2D\u63D2\u8BDD\u65B9\u5F0F\u201D\u9001\u8FBE\uFF1B\u5916\u653E\u73AF\u5883\u5EFA\u8BAE\u8033\u673A\u6216\u4F7F\u7528\u624B\u52A8\u6253\u65AD\u3002", "Speaking during playback stops audio first and transcribes your instruction, then delivers it using the interrupt mode; use headphones or manual barge-in with speakers.", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-divider" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-subhead", children: T("\u8BC6\u522B\u4E0E\u5524\u9192", "Recognition & wake word", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid-wide", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-behavior-vad", children: T("\u8F93\u5165\u7075\u654F\u5EA6", "Input sensitivity", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { id: "dshcv-behavior-vad", className: "dshcv-select", value: behavior.vadSensitivity || "normal", onChange: (e) => patchBehavior("vadSensitivity", e.target.value), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "low", children: T("\u4F4E\uFF08\u6297\u566A\u4F18\u5148\uFF0C\u9002\u5408\u5608\u6742\u73AF\u5883\uFF09", "Low (noise-resistant, for noisy rooms)", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "normal", children: T("\u6807\u51C6\uFF08\u9ED8\u8BA4\uFF09", "Standard (default)", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "high", children: T("\u9AD8\uFF08\u5B89\u9759\u73AF\u5883\uFF0C\u8F7B\u58F0\u4E5F\u89E6\u53D1\uFF09", "High (quiet rooms, soft speech also triggers)", lang) })
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-behavior-language", children: T("\u9ED8\u8BA4\u8BC6\u522B\u8BED\u8A00", "Default recognition language", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: "dshcv-behavior-language", className: "dshcv-input", value: behavior.language || "zh", placeholder: "zh", onChange: (e) => patchBehavior("language", e.target.value) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-behavior-wakeword", children: T("\u5524\u9192\u8BCD\uFF08\u7559\u7A7A = \u514D\u5524\u9192\uFF09", "Wake word (blank = always listen)", lang) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: "dshcv-behavior-wakeword", className: "dshcv-input", value: behavior.wakeWord || "", placeholder: T("\u4F8B\u5982\uFF1A\u5C0F\u6C83", "e.g. Hey Voxi", lang), onChange: (e) => patchBehavior("wakeWord", e.target.value) })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dshcv-inline-note", children: T("\u5F00\u59CB\u8BED\u97F3\u5BF9\u8BDD\u540E\u4F1A\u5148\u7528\u7EA6 0.5 \u79D2\u9002\u5E94\u73AF\u5883\u566A\u58F0\u3002\u8BEF\u89E6\u53D1\u591A\u65F6\u628A\u8F93\u5165\u7075\u654F\u5EA6\u8C03\u5230\u300C\u4F4E\u300D\uFF1B\u5B89\u9759\u73AF\u5883\u8F7B\u58F0\u8BF4\u8BDD\u53EF\u8C03\u5230\u300C\u9AD8\u300D\u3002", "Voice mode spends ~0.5 s measuring the room before listening. Choose Low when background noise triggers too often, or High for quiet rooms and soft speech.", lang) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "dshcv-adv", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: T("\u65AD\u53E5\u8BA1\u65F6\u7EC6\u8282\uFF08\u6BEB\u79D2\uFF09", "Timing details (ms)", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-adv-body", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-grid", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-behavior-silence", children: T("\u9759\u97F3\u65AD\u53E5", "Silence cutoff", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: "dshcv-behavior-silence", className: "dshcv-input", type: "number", min: "300", max: "5000", step: "50", value: behavior.silenceMs ?? 1e3, onChange: (e) => patchBehavior("silenceMs", Number(e.target.value)) })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-behavior-minspeech", children: T("\u6700\u77ED\u8BED\u97F3", "Min speech", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: "dshcv-behavior-minspeech", className: "dshcv-input", type: "number", min: "80", max: "2000", step: "20", value: behavior.minSpeechMs ?? 450, onChange: (e) => patchBehavior("minSpeechMs", Number(e.target.value)) })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-field", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "dshcv-behavior-maxutterance", children: T("\u5355\u53E5\u6700\u957F", "Max utterance", lang) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { id: "dshcv-behavior-maxutterance", className: "dshcv-input", type: "number", min: "5000", max: "120000", step: "1000", value: behavior.maxUtteranceMs ?? 3e4, onChange: (e) => patchBehavior("maxUtteranceMs", Number(e.target.value)) })
            ] })
          ] }) })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-savebar", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dshcv-save-msg", "aria-live": "polite", children: saveError ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-msg dshcv-err", role: "alert", children: saveError }) : saving ? null : dirty ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-tag dshcv-tag-warn", children: T("\u6709\u672A\u4FDD\u5B58\u7684\u4FEE\u6539", "Unsaved changes", lang) }) : lastSaved ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dshcv-tag dshcv-tag-ok", children: [
          "\u2713 ",
          T("\u5DF2\u4FDD\u5B58", "Saved", lang)
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dshcv-hint", children: T("\u4FEE\u6539\u8BBE\u7F6E\u540E\u8BF7\u70B9\u51FB\u4FDD\u5B58", "Change settings, then save", lang) }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dshcv-save-actions", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn", disabled: saving || !dirty, onClick: () => {
            stopPreview();
            setStatus(null);
            setPreviewStatus(null);
            void load();
          }, children: T("\u64A4\u9500\u66F4\u6539", "Undo changes", lang) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dshcv-btn dshcv-btn-primary", disabled: saving || !dirty, "aria-busy": saving, onClick: () => {
            void save();
          }, children: saving ? T("\u4FDD\u5B58\u4E2D\u2026", "Saving\u2026", lang) : T("\u4FDD\u5B58\u8BBE\u7F6E", "Save settings", lang) })
        ] })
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
          console.warn(`[dsh-voxi] slot ${key} registration failed`, error);
          return void 0;
        }
      });
    } catch (error) {
      console.warn(`[dsh-voxi] slot ${key} inject failed`, error);
    }
  };
  injectSlot("conversation.input.right", () => ctx.slots.register({
    name: "conversation.input.right",
    id: "voxi",
    order: 80
  }, MicButton));
  injectSlot("conversation.input.dock", () => ctx.slots.register({
    name: "conversation.input.dock",
    id: "voxi-status",
    order: 10
  }, VoiceStatusBar));
  injectSlot("settings.section", () => ctx.slots.register({
    name: "settings.section",
    id: "voxi",
    order: 110,
    label: () => T("Voxi \u8BED\u97F3", "Voxi")
  }, VoiceSettingsView));
}
return module.exports; } });
