// Local speech worker: runs in a forked child process so SenseVoice / VITS inference never blocks the DSH host thread.
import sherpa from 'sherpa-onnx-node'

interface InitMessage { id: number; type: 'init'; engine: 'sensevoice' | 'paraformer' | 'vits'; paths: Record<string, string> }
interface TranscribeMessage { id: number; type: 'transcribe'; audioBase64?: string; audio?: Uint8Array | Buffer }
interface SynthesizeMessage { id: number; type: 'synthesize'; text: string; sid: number; speed: number }
interface ShutdownMessage { id: number; type: 'shutdown' }
type WorkerMessage = InitMessage | TranscribeMessage | SynthesizeMessage | ShutdownMessage

let engine: 'sensevoice' | 'paraformer' | 'vits' | null = null
let recognizer: any = null
let tts: any = null
let GenerationConfig: any = null

function reply(id: number, payload: Record<string, unknown>): void {
  if (typeof process.send === 'function') process.send({ id, ...payload })
}

function decodeWav(input: Uint8Array | Buffer): { samples: Float32Array; sampleRate: number } {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('音频不是有效的 WAV 文件')
  let offset = 12
  let fmt: { format: number; channels: number; sampleRate: number; bits: number; blockAlign: number } | null = null
  let dataStart = -1
  let dataSize = 0
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ' && size >= 16 && body + 16 <= buf.length) {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), blockAlign: buf.readUInt16LE(body + 12), bits: buf.readUInt16LE(body + 14) }
    } else if (id === 'data') {
      dataStart = body
      dataSize = Math.min(size, buf.length - body)
      break
    }
    offset = body + size + (size % 2)
  }
  if (!fmt || dataStart < 0) throw new Error('WAV 缺少 fmt 或 data 块')
  if (fmt.format !== 1 || fmt.bits !== 16 || fmt.channels !== 1) throw new Error('仅支持 16-bit 单声道 PCM WAV')
  const count = Math.floor(dataSize / 2)
  const raw = new Float32Array(count)
  for (let i = 0; i < count; i++) raw[i] = buf.readInt16LE(dataStart + i * 2) / 32768
  return { samples: fmt.sampleRate === 16000 ? raw : resampleLinear(raw, fmt.sampleRate, 16000), sampleRate: 16000 }
}

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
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

function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const dataSize = samples.length * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + dataSize, 4); header.write('WAVE', 8)
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(dataSize, 40)
  const pcm = Buffer.alloc(dataSize)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff))), i * 2)
  }
  return Buffer.concat([header, pcm])
}

function cleanSpeechText(text: string): string {
  return String(text || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

async function handle(msg: WorkerMessage): Promise<void> {
  try {
    if (msg.type === 'init') {
      engine = msg.engine
      const paths = msg.paths
      if (engine === 'sensevoice') {
        recognizer = new sherpa.OfflineRecognizer({
          featConfig: { sampleRate: 16000, featureDim: 80 },
          modelConfig: {
            senseVoice: { model: paths.model, language: '', useInverseTextNormalization: 1, useItn: 1 },
            tokens: paths.tokens,
            numThreads: 2,
            provider: 'cpu',
            debug: 0,
          },
        })
      } else if (engine === 'paraformer') {
        recognizer = new sherpa.OfflineRecognizer({
          featConfig: { sampleRate: 16000, featureDim: 80 },
          modelConfig: {
            paraformer: { model: paths.model },
            tokens: paths.tokens,
            numThreads: 2,
            provider: 'cpu',
            debug: 0,
          },
        })
      } else if (engine === 'vits') {
        GenerationConfig = sherpa.GenerationConfig
        tts = new sherpa.OfflineTts({
          model: {
            vits: { model: paths.model, lexicon: paths.lexicon, tokens: paths.tokens },
            numThreads: 2,
            provider: 'cpu',
            debug: 0,
          },
          ruleFsts: [paths.date, paths.phone, paths.number].filter(Boolean).join(','),
          maxNumSentences: 1,
        })
      } else {
        throw new Error('未知的本地引擎')
      }
      reply(msg.id, { ok: true })
      return
    }
    if (msg.type === 'transcribe') {
      if (!recognizer) throw new Error('本地识别引擎尚未初始化')
      const raw = typeof msg.audioBase64 === 'string' ? Buffer.from(msg.audioBase64, 'base64') : msg.audio
      if (!raw) throw new Error('缺少音频数据')
      const { samples, sampleRate } = decodeWav(raw)
      const stream = recognizer.createStream()
      try {
        stream.acceptWaveform({ samples, sampleRate })
        recognizer.decode(stream)
        const result = recognizer.getResult(stream)
        reply(msg.id, { ok: true, text: String(result?.text || '').trim() })
      } finally {
        try { stream.free?.() } catch { /* ignore */ }
      }
      return
    }
    if (msg.type === 'synthesize') {
      if (!tts) throw new Error('本地朗读引擎尚未初始化')
      const text = cleanSpeechText(msg.text)
      if (!text) {
        const silence = new Float32Array(Math.round(24000 * 0.2))
        reply(msg.id, { ok: true, wavBase64: encodeWav(silence, 24000).toString('base64') })
        return
      }
      const sid = Number.isFinite(msg.sid) ? Math.max(0, Math.trunc(msg.sid)) : 0
      const speed = Number.isFinite(msg.speed) ? Math.min(2, Math.max(0.5, msg.speed)) : 1
      const audio = tts.generate({ text, generationConfig: new GenerationConfig({ sid, speed, silenceScale: 0.2 }) })
      const wav = encodeWav(audio.samples as Float32Array, Number(audio.sampleRate) || 24000)
      reply(msg.id, { ok: true, wavBase64: wav.toString('base64') })
      return
    }
    if (msg.type === 'shutdown') {
      try { recognizer?.free?.() } catch { /* ignore */ }
      try { tts?.free?.() } catch { /* ignore */ }
      reply(msg.id, { ok: true })
      setImmediate(() => process.exit(0))
      return
    }
    throw new Error('未知消息类型')
  } catch (e) {
    reply(typeof msg?.id === 'number' ? msg.id : 0, { ok: false, error: e instanceof Error ? e.message : String(e) })
  }
}

let chain: Promise<void> = Promise.resolve()
process.on('message', (msg: WorkerMessage) => {
  chain = chain.then(() => handle(msg)).catch(() => undefined)
})
