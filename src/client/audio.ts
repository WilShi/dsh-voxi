// Browser audio helpers: WAV encoding, energy VAD recorder, and queued TTS playback.

const TARGET_RATE = 16000

export function concatFloat(chunks: Float32Array[]): Float32Array {
  let total = 0
  for (const c of chunks) total += c.length
  const out = new Float32Array(total)
  let off = 0
  for (const c of chunks) { out.set(c, off); off += c.length }
  return out
}

/** Linear resampling of one frame to 16 kHz. Good enough for speech recognition and VAD. */
export function resampleLinear(input: Float32Array, fromRate: number, toRate = TARGET_RATE): Float32Array {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const outLen = Math.max(1, Math.round(input.length / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(input.length - 1, i0 + 1)
    const frac = pos - i0
    out[i] = input[i0] * (1 - frac) + input[i1] * frac
  }
  return out
}

/** Encode mono float samples as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = TARGET_RATE): Uint8Array {
  const dataLen = samples.length * 2
  const buf = new ArrayBuffer(44 + dataLen)
  const view = new DataView(buf)
  const writeStr = (off: number, s: string): void => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)) }
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + dataLen, true); writeStr(8, 'WAVE')
  writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  writeStr(36, 'data'); view.setUint32(40, dataLen, true)
  let off = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(off, Math.max(-32768, Math.min(32767, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff))), true)
    off += 2
  }
  return new Uint8Array(buf)
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)) as number[])
  }
  return btoa(binary)
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export type VadSensitivity = 'low' | 'normal' | 'high'

export interface VadProfile {
  onsetFloor: number
  onsetMul: number
  onsetAdd: number
  onsetConfirmMs: number
  sustainFactor: number
  bargeFloor: number
  bargeMul: number
  bargeAdd: number
  bargeConfirmMs: number
}

// Energy thresholds must be cleared only after the signal has stayed above them for a while.
// Low = noise-resistant, normal = default, high = quiet-room soft speech.
export const VAD_PROFILES: Record<VadSensitivity, VadProfile> = {
  high: { onsetFloor: 0.018, onsetMul: 2.2, onsetAdd: 0.008, onsetConfirmMs: 80, sustainFactor: 0.8, bargeFloor: 0.035, bargeMul: 2.8, bargeAdd: 0.014, bargeConfirmMs: 120 },
  normal: { onsetFloor: 0.028, onsetMul: 2.7, onsetAdd: 0.011, onsetConfirmMs: 110, sustainFactor: 0.8, bargeFloor: 0.052, bargeMul: 3.2, bargeAdd: 0.020, bargeConfirmMs: 160 },
  low: { onsetFloor: 0.042, onsetMul: 3.2, onsetAdd: 0.015, onsetConfirmMs: 150, sustainFactor: 0.8, bargeFloor: 0.070, bargeMul: 3.6, bargeAdd: 0.028, bargeConfirmMs: 220 },
}

export function vadProfile(sensitivity?: string): VadProfile {
  return VAD_PROFILES[sensitivity === 'low' || sensitivity === 'high' ? sensitivity : 'normal']
}

export interface HighPassState { prevX: number; prevY: number }

/** One-pole high-pass filter (~100 Hz at 16 kHz) that removes mic rumble and DC before VAD measurement. */
export function highPass16k(input: Float32Array, state: HighPassState, r = 0.962): Float32Array {
  const out = new Float32Array(input.length)
  let px = state.prevX
  let py = state.prevY
  for (let i = 0; i < input.length; i++) {
    const x = input[i]
    const y = x - px + r * py
    out[i] = y
    px = x
    py = y
  }
  state.prevX = px
  state.prevY = py
  return out
}

export interface RecorderOptions {
  silenceMs: number
  minSpeechMs: number
  maxUtteranceMs: number
  bargeInMode: 'auto' | 'manual' | 'off'
  partialPreview: boolean
  vadSensitivity?: VadSensitivity
  isPlaying: () => boolean
}

export interface RecorderCallbacks {
  onCapturing: (capturing: boolean) => void
  onUtterance: (wav: Uint8Array) => void
  onPartial: (wav: Uint8Array) => void | Promise<void>
  onBargeIn: () => void
  onError: (message: string) => void
  onCalibrating?: (calibrating: boolean) => void
  onTrackEnded?: () => void
}

/**
 * Energy-based voice activity recorder. Captures microphone audio, keeps a pre-roll ring,
 * emits one 16 kHz mono WAV per utterance, and detects sustained speech during TTS playback
 * for barge-in when enabled.
 */
export class VoiceRecorder {
  private opts: RecorderOptions
  private cb: RecorderCallbacks
  private active = false
  private ending = false
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private proc: ScriptProcessorNode | null = null
  private silentGain: GainNode | null = null
  private readonly profile: VadProfile
  private noiseFloor = 0.008
  private calibrating = false
  private calibrationSamples = 0
  private calibrationLevels: number[] = []
  private hpState: HighPassState = { prevX: 0, prevY: 0 }
  private state: 'idle' | 'speech' = 'idle'
  private onsetSamples = 0
  private preRoll: Float32Array[] = []
  private preRollSamples = 0
  private speechChunks: Float32Array[] = []
  private speechSamples = 0
  private voicedSamples = 0
  private silenceSamples = 0
  private bargeWindow: Float32Array[] = []
  private bargeWindowSamples = 0
  private bargeSamples = 0
  private barged = false
  private lastPartialAt = 0
  private partialInFlight = false

  constructor(opts: RecorderOptions, cb: RecorderCallbacks) {
    this.opts = opts
    this.cb = cb
    this.profile = vadProfile(opts.vadSensitivity)
  }

  isActive(): boolean { return this.active }

  async start(): Promise<void> {
    if (this.active) return
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('microphone API unavailable')
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    this.ending = false
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (this.active && !this.ending) this.cb.onTrackEnded?.()
      })
    }
    let ctx: AudioContext
    try {
      ctx = new AudioContext({ sampleRate: TARGET_RATE })
    } catch {
      ctx = new AudioContext()
    }
    try { await ctx.resume() } catch { /* ignore */ }
    const source = ctx.createMediaStreamSource(stream)
    const proc = ctx.createScriptProcessor(1024, 1, 1)
    const silentGain = ctx.createGain()
    silentGain.gain.value = 0
    source.connect(proc)
    proc.connect(silentGain)
    silentGain.connect(ctx.destination)
    proc.onaudioprocess = (ev: AudioProcessingEvent): void => {
      if (!this.active) return
      const input = ev.inputBuffer.getChannelData(0)
      const frame = resampleLinear(new Float32Array(input), ctx.sampleRate, TARGET_RATE)
      this.handleFrame(frame)
    }
    this.stream = stream
    this.ctx = ctx
    this.source = source
    this.proc = proc
    this.silentGain = silentGain
    this.active = true
    this.noiseFloor = 0.008
    this.calibrating = true
    this.calibrationSamples = 0
    this.calibrationLevels = []
    this.hpState = { prevX: 0, prevY: 0 }
    this.resetUtterance()
    this.cb.onCalibrating?.(true)
  }

  /** Resume a suspended AudioContext (browsers may suspend it before the first decoded frame). */
  resume(): void {
    try { if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume() } catch { /* ignore */ }
  }

  stop(): void {
    this.active = false
    this.ending = true
    try { if (this.proc) this.proc.onaudioprocess = null } catch { /* ignore */ }
    try { this.source?.disconnect() } catch { /* ignore */ }
    try { this.proc?.disconnect() } catch { /* ignore */ }
    try { this.silentGain?.disconnect() } catch { /* ignore */ }
    try { this.stream?.getTracks().forEach((t) => t.stop()) } catch { /* ignore */ }
    try { void this.ctx?.close() } catch { /* ignore */ }
    this.stream = null; this.ctx = null; this.source = null; this.proc = null; this.silentGain = null
    this.calibrating = false
    this.cb.onCapturing(false)
    this.cb.onCalibrating?.(false)
  }

  private resetUtterance(): void {
    this.state = 'idle'
    this.onsetSamples = 0
    this.preRoll = []
    this.preRollSamples = 0
    this.speechChunks = []
    this.speechSamples = 0
    this.voicedSamples = 0
    this.silenceSamples = 0
    this.bargeWindow = []
    this.bargeWindowSamples = 0
    this.bargeSamples = 0
    this.barged = false
    this.lastPartialAt = 0
    this.partialInFlight = false
    this.cb.onCapturing(false)
  }

  private adaptNoiseFloor(rms: number): void {
    const target = Math.min(rms, 0.08)
    const alpha = target > this.noiseFloor ? 0.012 : 0.06
    this.noiseFloor = Math.max(0.0015, Math.min(0.08, this.noiseFloor + (target - this.noiseFloor) * alpha))
  }

  private finishCalibration(): void {
    const levels = this.calibrationLevels.slice().sort((a, b) => a - b)
    const median = levels.length ? levels[Math.floor(levels.length / 2)] : this.noiseFloor
    this.noiseFloor = Math.max(0.0015, Math.min(0.08, median))
    this.calibrating = false
    this.calibrationSamples = 0
    this.calibrationLevels = []
    this.onsetSamples = 0
    this.bargeSamples = 0
    this.cb.onCalibrating?.(false)
  }

  private handleFrame(rawFrame: Float32Array): void {
    if (!rawFrame.length) return
    const frame = highPass16k(rawFrame, this.hpState)
    const len = frame.length
    let sum = 0
    for (let i = 0; i < len; i++) sum += frame[i] * frame[i]
    const rms = Math.sqrt(sum / len)

    // Start by measuring the room for ~0.5 s instead of treating ambient sound as speech.
    if (this.calibrating) {
      this.calibrationLevels.push(rms)
      this.calibrationSamples += len
      if (this.calibrationSamples >= 16000 * 0.5) this.finishCalibration()
      return
    }

    const p = this.profile
    const onsetThresh = Math.max(p.onsetFloor, this.noiseFloor * p.onsetMul + p.onsetAdd)
    const playing = this.opts.isPlaying()

    // While the assistant is speaking, only auto barge-in consumes microphone frames.
    if (playing && !this.barged) {
      if (this.opts.bargeInMode !== 'auto') { this.bargeSamples = 0; return }
      this.pushBarge(frame)
      const bargeThresh = Math.max(p.bargeFloor, this.noiseFloor * p.bargeMul + p.bargeAdd)
      if (rms >= bargeThresh) this.bargeSamples += len
      else if (rms < bargeThresh * 0.8) this.bargeSamples = 0
      // In between, keep the accumulated speech run (hysteresis) so a short dip does not reset it.
      if (this.bargeSamples >= p.bargeConfirmMs * 16) {
        this.barged = true
        this.state = 'speech'
        this.speechChunks = [...this.bargeWindow]
        this.speechSamples = this.bargeWindowSamples
        this.voicedSamples = this.bargeWindowSamples
        this.silenceSamples = 0
        this.bargeWindow = []
        this.bargeWindowSamples = 0
        this.bargeSamples = 0
        this.onsetSamples = 0
        this.lastPartialAt = Date.now()
        this.cb.onCapturing(true)
        this.cb.onBargeIn()
      }
      return
    }

    if (this.state === 'idle') {
      this.pushPreRoll(frame)
      if (rms >= onsetThresh) this.onsetSamples += len
      else if (rms < onsetThresh * 0.85) this.onsetSamples = 0
      else this.onsetSamples = Math.max(0, this.onsetSamples - len * 0.5)
      if (this.onsetSamples === 0) this.adaptNoiseFloor(rms)
      if (this.onsetSamples >= p.onsetConfirmMs * 16) {
        this.state = 'speech'
        this.speechChunks = [...this.preRoll]
        this.speechSamples = this.preRollSamples
        this.voicedSamples = this.onsetSamples
        this.silenceSamples = 0
        this.preRoll = []
        this.preRollSamples = 0
        this.lastPartialAt = Date.now()
        this.cb.onCapturing(true)
      }
      return
    }

    // state === 'speech'
    this.speechChunks.push(frame)
    this.speechSamples += len
    if (rms >= onsetThresh * p.sustainFactor) {
      this.voicedSamples += len
      this.silenceSamples = 0
    } else {
      this.silenceSamples += len
    }

    if (this.opts.partialPreview && !this.partialInFlight && this.silenceSamples < 16000 * 0.4 && Date.now() - this.lastPartialAt >= 900) {
      this.lastPartialAt = Date.now()
      this.partialInFlight = true
      const wav = encodeWav(concatFloat(this.speechChunks))
      try {
        const ret = this.cb.onPartial(wav)
        if (ret && typeof (ret as Promise<void>).then === 'function') (ret as Promise<void>).finally(() => { this.partialInFlight = false })
        else this.partialInFlight = false
      } catch { this.partialInFlight = false }
    }

    const silenceLimit = Math.round(this.opts.silenceMs * 16)
    const maxLimit = Math.round(this.opts.maxUtteranceMs * 16)
    if (this.silenceSamples >= silenceLimit || this.speechSamples >= maxLimit) {
      const ok = this.voicedSamples >= Math.round(this.opts.minSpeechMs * 16)
      const wav = ok ? encodeWav(concatFloat(this.speechChunks)) : null
      this.resetUtterance()
      if (wav) this.cb.onUtterance(wav)
    }
  }

  private pushPreRoll(frame: Float32Array): void {
    this.preRoll.push(frame)
    this.preRollSamples += frame.length
    const maxSamples = TARGET_RATE * 0.4
    while (this.preRollSamples - this.preRoll[0].length >= maxSamples && this.preRoll.length > 1) {
      this.preRollSamples -= this.preRoll[0].length
      this.preRoll.shift()
    }
  }

  private pushBarge(frame: Float32Array): void {
    this.bargeWindow.push(frame)
    this.bargeWindowSamples += frame.length
    const maxSamples = TARGET_RATE * 1.2
    while (this.bargeWindowSamples - this.bargeWindow[0].length >= maxSamples && this.bargeWindow.length > 1) {
      this.bargeWindowSamples -= this.bargeWindow[0].length
      this.bargeWindow.shift()
    }
  }
}

export interface PlayerCallbacks {
  onPlayingChange: (playing: boolean) => void
  onCaption: (text: string) => void
  onError: (message: string) => void
}

/** Sentence audio queue using Web Audio; stop() cancels queued and in-flight playback. */
export class TtsPlayer {
  private cb: PlayerCallbacks
  private ctx: AudioContext | null = null
  private queue: Array<{ buffer: AudioBuffer; text: string }> = []
  private sources = new Set<AudioBufferSourceNode>()
  private playing = false
  private epoch = 0

  constructor(cb: PlayerCallbacks) { this.cb = cb }

  isPlaying(): boolean { return this.playing }

  warm(): void {
    try {
      const ctx = this.ensureContext()
      if (ctx.state === 'suspended') void ctx.resume()
    } catch { /* ignore */ }
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) throw new Error('Web Audio unavailable')
      this.ctx = new Ctor()
    }
    return this.ctx
  }

  async enqueueBase64(b64: string, text: string): Promise<void> {
    const epoch = this.epoch
    let bytes: Uint8Array
    try { bytes = base64ToBytes(b64) } catch { this.cb.onError('音频数据无效'); return }
    let ctx: AudioContext
    try { ctx = this.ensureContext() } catch (e) { this.cb.onError(String((e as Error).message || e)); return }
    if (ctx.state === 'suspended') { try { await ctx.resume() } catch { /* ignore */ } }
    let buffer: AudioBuffer
    try {
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      buffer = await new Promise<AudioBuffer>((resolve, reject) => {
        try {
          const p = ctx.decodeAudioData(ab, resolve, reject)
          if (p && typeof (p as Promise<AudioBuffer>).then === 'function') (p as Promise<AudioBuffer>).then(resolve, reject)
        } catch (e) { reject(e) }
      })
    } catch {
      if (epoch === this.epoch) this.cb.onError('音频解码失败')
      return
    }
    if (epoch !== this.epoch) return
    this.queue.push({ buffer, text })
    this.pump()
  }

  private pump(): void {
    if (this.sources.size > 0) return
    const item = this.queue.shift()
    if (!item) return
    let ctx: AudioContext
    try { ctx = this.ensureContext() } catch (e) { this.cb.onError(String((e as Error).message || e)); return }
    const src = ctx.createBufferSource()
    src.buffer = item.buffer
    src.connect(ctx.destination)
    this.sources.add(src)
    const wasPlaying = this.playing
    this.playing = true
    this.cb.onCaption(item.text)
    if (!wasPlaying) this.cb.onPlayingChange(true)
    src.onended = (): void => {
      this.sources.delete(src)
      if (this.sources.size > 0) return
      // Immediately start the next queued sentence while keeping 'playing' true across the gap.
      if (this.queue.length > 0) { this.pump(); return }
      this.playing = false
      this.cb.onPlayingChange(false)
    }
    try { src.start() } catch {
      this.sources.delete(src)
      this.playing = false
      this.cb.onPlayingChange(false)
    }
  }

  stop(): void {
    this.epoch += 1
    this.queue = []
    const was = this.playing
    for (const src of this.sources) { try { src.onended = null; src.stop() } catch { /* ignore */ } }
    this.sources.clear()
    this.playing = false
    if (was) this.cb.onPlayingChange(false)
  }
}
