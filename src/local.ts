// Local speech engines: model download/verification and forked sherpa-onnx worker clients.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import { ProviderRequestError } from './providers.ts'

export type LocalEngineId = 'sensevoice' | 'paraformer' | 'vits' | 'melo'
export type LocalModelPhase = 'idle' | 'checking' | 'downloading' | 'verifying' | 'ready' | 'error'

interface WorkerRuntime { execPath: string; source: 'node' | 'system-node' | 'electron-fallback'; version?: string }
let cachedWorkerRuntime: WorkerRuntime | null = null

function probeNodeRuntime(candidate: string): string | null {
  if (!existsSync(candidate)) return null
  try {
    const out = execFileSync(candidate, ['-p', 'JSON.stringify({ node: process.versions.node, electron: process.versions.electron || null })'], {
      encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    }).trim()
    const info = JSON.parse(out) as { node?: unknown; electron?: unknown }
    if (info.electron || typeof info.node !== 'string') return null
    const major = Number(info.node.split('.')[0])
    return Number.isFinite(major) && major >= 22 ? info.node : null
  } catch { return null }
}

// DSH Desktop embeds Electron's Node runtime, whose Node 24 build currently rejects the native
// sherpa-onnx TTS result ("External buffers are not allowed"). Use a plain system Node 22+
// executable for the worker when available; plain Node hosts keep using their own executable.
function resolveWorkerRuntime(): WorkerRuntime {
  if (cachedWorkerRuntime) return cachedWorkerRuntime
  if (!process.versions.electron) {
    cachedWorkerRuntime = { execPath: process.execPath, source: 'node', version: process.versions.node }
    return cachedWorkerRuntime
  }
  const candidates: string[] = []
  if (process.env.DSH_VOXI_NODE) candidates.push(process.env.DSH_VOXI_NODE)
  const nodeNames = process.platform === 'win32' ? ['node.exe'] : ['node']
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!dir) continue
    for (const name of nodeNames) candidates.push(join(dir, name))
  }
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs') : undefined]) {
      if (base) candidates.push(join(base, 'nodejs', 'node.exe'))
    }
    if (process.env.NVM_SYMLINK) candidates.push(join(process.env.NVM_SYMLINK, 'node.exe'))
  } else {
    candidates.push('/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node')
    const home = homedir()
    candidates.push(join(home, '.local/bin/node'), join(home, '.volta/bin/node'), join(home, '.asdf/shims/node'), join(home, '.fnm/aliases/default/bin/node'))
    const nvmRoot = join(home, '.nvm/versions/node')
    try {
      const versions = readdirSync(nvmRoot).filter((v) => /^v\d+\./.test(v)).sort((a, b) => {
        const pa = a.slice(1).split('.').map(Number)
        const pb = b.slice(1).split('.').map(Number)
        const pref = (v: number[]): number => v[0] === 22 ? 0 : v[0] > 22 ? 1 : 2
        return pref(pa) - pref(pb) || pb[0] - pa[0] || (pb[1] || 0) - (pa[1] || 0) || (pb[2] || 0) - (pa[2] || 0)
      })
      for (const v of versions) candidates.push(join(nvmRoot, v, 'bin', 'node'))
    } catch { /* ignore */ }
    const fnmRoot = join(home, '.local/share/fnm/node-versions')
    try { for (const v of readdirSync(fnmRoot)) candidates.push(join(fnmRoot, v, 'installation/bin/node')) } catch { /* ignore */ }
  }
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    const version = probeNodeRuntime(candidate)
    if (version) {
      cachedWorkerRuntime = { execPath: candidate, source: 'system-node', version }
      return cachedWorkerRuntime
    }
  }
  cachedWorkerRuntime = { execPath: process.execPath, source: 'electron-fallback', version: process.versions.node }
  return cachedWorkerRuntime
}

export interface LocalModelFileSpec { name: string; size: number; sha256?: string }
export interface LocalModelSpec {
  id: LocalEngineId
  label: string
  description: string
  repo: string
  revision: string
  files: LocalModelFileSpec[]
  bytes: number
}

export const VITS_VOICES: ReadonlyArray<{ id: string; label: string; sid: number }> = [
  { id: 'suyingxue', label: '素映雪', sid: 0 },
  { id: 'gunian', label: '顾念', sid: 1 },
  { id: 'fushiyu', label: '傅斯遇', sid: 2 },
  { id: 'bingjiao', label: '冰娇', sid: 3 },
  { id: 'bazong', label: '霸总', sid: 4 },
]

const VITS_FILES: LocalModelFileSpec[] = [
  { name: 'model.onnx', size: 121100803, sha256: '6c349bdd73dc928234dd7bc86929748bba32cd5264d32d915bf7b7aa0595965b' },
  { name: 'lexicon.txt', size: 376868, sha256: 'b3a82f16b286c424953dea3686039e7ab465fa8e15d87ef8abd0ec69175beb21' },
  { name: 'tokens.txt', size: 331, sha256: '34b035b9aeb070df6188b022f29c00e0e142c7ade9f25611ced65db5e9cc8402' },
  { name: 'G_multisperaker_latest.json', size: 2352, sha256: 'f31e4bf23827c3528fdf090fd7b6fb8e63333709b80670d40fa864f1fa9fadf3' },
  { name: 'date.fst', size: 59154, sha256: 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718' },
  { name: 'phone.fst', size: 88630, sha256: '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7' },
  { name: 'number.fst', size: 64482, sha256: '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd' },
]

const SENSEVOICE_FILES: LocalModelFileSpec[] = [
  { name: 'model.int8.onnx', size: 239233841, sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51' },
  { name: 'tokens.txt', size: 315894, sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc' },
]

const PARAFORMER_FILES: LocalModelFileSpec[] = [
  { name: 'model.int8.onnx', size: 81828675, sha256: '3ef6c19369b912f7caf3cef8e545c5ccd1a33d9d7ec792a46668dc41c4b229ec' },
  { name: 'tokens.txt', size: 75352, sha256: '4b2d964e18b9cf139b473003b6698fb2ed9a2a5ec55b93daa677b28f578897aa' },
]

const MELO_FILES: LocalModelFileSpec[] = [
  { name: 'model.int8.onnx', size: 53517430, sha256: 'f085f5079e05f039b800aeb542f5253c26a303211b0c6465d0d9387977855a63' },
  { name: 'lexicon.txt', size: 6837671, sha256: '7236884b02435ac5d10cf69b4be40a61b45aa676b5300f0e412f185748fee528' },
  { name: 'tokens.txt', size: 655, sha256: 'd18664a7e12bd7ea1022ddaf951e534e136815016c5a809d6b64156bffb4369d' },
  { name: 'date.fst', size: 59154, sha256: 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718' },
  { name: 'phone.fst', size: 88630, sha256: '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7' },
  { name: 'number.fst', size: 64482, sha256: '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd' },
]

function sumBytes(files: LocalModelFileSpec[]): number { return files.reduce((n, f) => n + f.size, 0) }

export const LOCAL_MODEL_SPECS: Record<LocalEngineId, LocalModelSpec> = {
  sensevoice: {
    id: 'sensevoice', label: 'SenseVoiceSmall 本地识别',
    description: '阿里达摩院 SenseVoiceSmall（int8 ONNX）离线语音识别，支持中文、英文、日语、韩语、粤语。',
    repo: 'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17',
    revision: '2365baeacb507f821a0c8120fcee3d484dba7a07',
    files: SENSEVOICE_FILES, bytes: sumBytes(SENSEVOICE_FILES),
  },
  paraformer: {
    id: 'paraformer', label: 'Paraformer-zh-small 轻量本地识别',
    description: '轻量中文离线语音识别（Paraformer-zh-small int8 ONNX，约 78 MB），体积小、启动快，适合日常语音指令。',
    repo: 'csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09',
    revision: '63ddc3cd0f2810b68289a7b3876e62ef5d53d6df',
    files: PARAFORMER_FILES, bytes: sumBytes(PARAFORMER_FILES),
  },
  vits: {
    id: 'vits', label: 'VITS 中文朗读',
    description: 'sherpa-onnx VITS 中文语音合成模型（vits-zh-ll，约 116 MB，5 个说话人），多音色离线可用。',
    repo: 'csukuangfj/sherpa-onnx-vits-zh-ll',
    revision: '7ddf37bcacf05ed56afee360d96835be633a5265',
    files: VITS_FILES, bytes: sumBytes(VITS_FILES),
  },
  melo: {
    id: 'melo', label: 'MeloTTS 中英朗读（轻量）',
    description: 'MeloTTS 中英双语离线语音合成（int8 ONNX，约 61 MB，默认女声），上游 MIT 许可，体积更小。',
    repo: 'csukuangfj/vits-melo-tts-zh_en',
    revision: 'a0d5c6a264c0ef92d70d8661d8cc502d79627cd6',
    files: MELO_FILES, bytes: sumBytes(MELO_FILES),
  },
}

export function localModelsRoot(): string {
  const env = process.env.DSH_VOXI_MODELS || process.env.DSH_CLOUD_VOICE_MODELS
  if (env) return env
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const primary = join(home, 'voxi', 'models')
  const legacy = join(home, 'cloud-voice', 'models')
  // Reuse models downloaded by a pre-rename install instead of downloading them again.
  return !existsSync(primary) && existsSync(legacy) ? legacy : primary
}

export function vitsSpeakerSid(voice?: string): number {
  const raw = String(voice ?? '').trim().toLowerCase()
  if (/^\d+$/.test(raw)) {
    const n = Number(raw)
    return VITS_VOICES.some((v) => v.sid === n) ? n : 0
  }
  const hit = VITS_VOICES.find((v) => v.id === raw || v.label === String(voice ?? '').trim())
  return hit ? hit.sid : 0
}

async function sha256File(path: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function abortError(): Error {
  const e = new Error('请求已取消')
  e.name = 'AbortError'
  return e
}

export interface LocalModelStatus {
  engine: LocalEngineId
  label: string
  description: string
  installed: boolean
  phase: LocalModelPhase
  file?: string
  completedBytes: number
  totalBytes: number
  error?: string
}

export interface LocalSpeechOptions {
  modelRoot?: string
  workerPath?: string
  /** Explicit Node executable for local worker processes (plain Node 22+ is required for local TTS on Electron). */
  workerExecPath?: string
  mirrors?: string[]
  broadcast?: (event: string, payload: unknown) => void
  fetchImpl?: typeof fetch
}

interface WorkerPending {
  resolve: (value: any) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

class EngineWorker {
  private child: ChildProcess | null = null
  private ready: Promise<void> | null = null
  private seq = 0
  private pending = new Map<number, WorkerPending>()
  private readonly engine: LocalEngineId
  private readonly workerScript: string
  private readonly paths: Record<string, string>
  private readonly runtimeExecPath: string

  constructor(engine: LocalEngineId, workerScript: string, paths: Record<string, string>, runtimeExecPath: string = process.execPath) {
    this.engine = engine
    this.workerScript = workerScript
    this.paths = paths
    this.runtimeExecPath = runtimeExecPath
  }

  private failAll(error: Error): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error) }
    this.pending.clear()
  }

  private ensure(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise<void>((resolve, reject) => {
      let child: ChildProcess
      try {
        // JSON IPC + base64 audio keeps communication compatible between Electron's Node and a system Node worker.
        child = fork(this.workerScript, [], { serialization: 'json', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execPath: this.runtimeExecPath })
      } catch (e) {
        this.ready = null
        reject(e as Error)
        return
      }
      this.child = child
      const initId = ++this.seq
      const timer = setTimeout(() => {
        this.failAll(new Error('本地语音引擎加载超时'))
        try { child.kill() } catch { /* ignore */ }
      }, 120000)
      this.pending.set(initId, {
        resolve: () => { clearTimeout(timer); resolve() },
        reject: (e) => { clearTimeout(timer); reject(e) },
        timer,
      })
      child.on('message', (msg: any) => this.onMessage(msg))
      child.on('error', (e) => {
        if (this.child === child) { this.child = null; this.ready = null }
        this.failAll(e instanceof Error ? e : new Error(String(e)))
      })
      child.on('exit', () => {
        if (this.child === child) { this.child = null; this.ready = null }
        this.failAll(new Error('本地语音引擎进程已退出'))
      })
      try { child.send({ id: initId, type: 'init', engine: this.engine, paths: this.paths }) } catch (e) { this.failAll(e as Error) }
    })
    return this.ready
  }

  private onMessage(msg: any): void {
    if (!msg || typeof msg.id !== 'number') return
    const pending = this.pending.get(msg.id)
    if (!pending) return
    this.pending.delete(msg.id)
    clearTimeout(pending.timer)
    if (msg.ok) pending.resolve(msg)
    else pending.reject(new Error(String(msg.error || '本地语音引擎出错')))
  }

  async request(payload: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<any> {
    try { await this.ensure() } catch (e) {
      this.kill()
      throw e
    }
    if (signal?.aborted) throw abortError()
    const child = this.child
    if (!child) throw new Error('本地语音引擎未启动')
    const id = ++this.seq
    return await new Promise<any>((resolve, reject) => {
      const cleanup = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
      const timer = setTimeout(() => {
        this.pending.delete(id)
        cleanup()
        try { child.kill() } catch { /* ignore */ }
        reject(new Error('本地语音引擎处理超时'))
      }, timeoutMs)
      const onAbort = (): void => {
        if (!this.pending.delete(id)) return
        cleanup()
        try { child.kill() } catch { /* ignore */ }
        reject(abortError())
      }
      this.pending.set(id, {
        resolve: (value) => { cleanup(); resolve(value) },
        reject: (error) => { cleanup(); reject(error) },
        timer,
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      try { child.send({ ...payload, id }) } catch (e) {
        this.pending.delete(id)
        cleanup()
        reject(e as Error)
      }
    })
  }

  kill(): void {
    const child = this.child
    this.child = null
    this.ready = null
    this.failAll(new Error('本地语音引擎已关闭'))
    try { child?.kill() } catch { /* ignore */ }
  }
}

export class LocalSpeech {
  readonly root: string
  private readonly workerScript: string
  private readonly workerExecPath: string
  private readonly broadcast?: (event: string, payload: unknown) => void
  private readonly fetchImpl: typeof fetch
  private readonly configuredMirrors?: string[]
  private readonly jobs = new Map<LocalEngineId, { controller: AbortController; promise: Promise<void> }>()
  private readonly workers = new Map<string, EngineWorker>()
  private readonly statuses: Record<LocalEngineId, LocalModelStatus>
  private readonly lastEmit = new Map<LocalEngineId, number>()

  constructor(opts: LocalSpeechOptions = {}) {
    this.root = opts.modelRoot || localModelsRoot()
    this.workerScript = opts.workerPath || join(dirname(fileURLToPath(import.meta.url)), 'local-worker.cjs')
    this.workerExecPath = opts.workerExecPath || resolveWorkerRuntime().execPath
    this.broadcast = opts.broadcast
    this.fetchImpl = opts.fetchImpl || fetch
    this.configuredMirrors = opts.mirrors
    const make = (spec: LocalModelSpec): LocalModelStatus => ({
      engine: spec.id, label: spec.label, description: spec.description, installed: false,
      phase: 'idle', completedBytes: 0, totalBytes: spec.bytes,
    })
    this.statuses = Object.fromEntries(
      (Object.keys(LOCAL_MODEL_SPECS) as LocalEngineId[]).map((id) => [id, make(LOCAL_MODEL_SPECS[id])]),
    ) as Record<LocalEngineId, LocalModelStatus>
    for (const id of Object.keys(this.statuses) as LocalEngineId[]) {
      if (this.isInstalled(id)) Object.assign(this.statuses[id], { installed: true, phase: 'ready', completedBytes: this.statuses[id].totalBytes })
    }
  }

  isInstalled(id: LocalEngineId): boolean {
    const dir = join(this.root, id)
    try {
      return LOCAL_MODEL_SPECS[id].files.every((f) => {
        const p = join(dir, f.name)
        return existsSync(p) && statSync(p).size === f.size
      })
    } catch { return false }
  }

  modelStatus(id: LocalEngineId): LocalModelStatus {
    const current = this.statuses[id]
    if (!this.jobs.has(id)) {
      const installed = this.isInstalled(id)
      if (installed) return { ...current, installed: true, phase: 'ready', error: undefined, file: undefined, completedBytes: current.totalBytes }
      if (current.phase === 'ready') return { ...current, installed: false, phase: 'idle', completedBytes: 0, file: undefined }
    }
    return { ...current }
  }

  modelStatuses(): LocalModelStatus[] {
    return (Object.keys(LOCAL_MODEL_SPECS) as LocalEngineId[]).map((id) => this.modelStatus(id))
  }

  private emitModel(id: LocalEngineId): void {
    this.lastEmit.set(id, Date.now())
    try { this.broadcast?.('model', this.modelStatus(id)) } catch { /* ignore */ }
  }

  private updateStatus(id: LocalEngineId, patch: Partial<LocalModelStatus>, emit = true): void {
    this.statuses[id] = { ...this.statuses[id], ...patch }
    if (emit) this.emitModel(id)
  }

  private updateProgress(id: LocalEngineId, patch: Partial<LocalModelStatus>): void {
    this.statuses[id] = { ...this.statuses[id], ...patch }
    const now = Date.now()
    if (now - (this.lastEmit.get(id) ?? 0) >= 200) this.emitModel(id)
  }

  private mirrorList(): string[] | null {
    if (this.configuredMirrors && this.configuredMirrors.length > 0) return this.configuredMirrors.map((m) => m.replace(/\/+$/, ''))
    const env = process.env.DSH_VOXI_MODEL_MIRROR || process.env.DSH_CLOUD_VOICE_MODEL_MIRROR
    if (env && env.trim()) return env.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
    return null
  }

  private async pickMirrors(spec: LocalModelSpec, signal: AbortSignal): Promise<string[]> {
    const configured = this.mirrorList()
    if (configured) return configured
    const bases = ['https://huggingface.co', 'https://hf-mirror.com']
    const probe = async (base: string): Promise<string | null> => {
      try {
        const res = await this.fetchImpl(`${base}/${spec.repo}/resolve/${spec.revision}/${spec.files[0].name}`, {
          method: 'HEAD', redirect: 'follow',
          signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        })
        return res.ok ? base : null
      } catch { return null }
    }
    const ok = (await Promise.all(bases.map(probe))).filter((b): b is string => Boolean(b))
    return ok.length > 0 ? ok : bases
  }

  private async downloadFile(spec: LocalModelSpec, file: LocalModelFileSpec, dest: string, mirrors: string[], signal: AbortSignal, onProgress: (written: number) => void): Promise<void> {
    const part = `${dest}.part`
    let lastError: unknown = null
    for (const mirror of mirrors) {
      try {
        if (signal.aborted) throw abortError()
        const url = `${mirror}/${spec.repo}/resolve/${spec.revision}/${file.name}`
        const res = await this.fetchImpl(url, {
          redirect: 'follow',
          headers: { 'user-agent': 'dsh-voxi' },
          signal: AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1000)]),
        })
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
        await mkdir(dirname(part), { recursive: true })
        const fh = await open(part, 'w')
        let written = 0
        let last = 0
        try {
          for await (const chunk of res.body as any) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
            await fh.write(buf)
            written += buf.length
            if (file.size && written > file.size) throw new Error('下载内容超过预期大小')
            const now = Date.now()
            if (now - last > 180) { last = now; onProgress(written) }
          }
        } finally { await fh.close() }
        if (file.size && written !== file.size) throw new Error(`文件大小不符（${written}/${file.size}）`)
        renameSync(part, dest)
        return
      } catch (e) {
        lastError = e
        try { if (existsSync(part)) unlinkSync(part) } catch { /* ignore */ }
        if (signal.aborted) throw abortError()
      }
    }
    throw new Error(`下载 ${file.name} 失败：${lastError instanceof Error ? lastError.message : String(lastError)}`)
  }

  /** Download and verify the model files for one local engine. Idempotent; safe to call repeatedly. */
  prepare(id: LocalEngineId): Promise<void> {
    const existing = this.jobs.get(id)
    if (existing) return existing.promise
    const spec = LOCAL_MODEL_SPECS[id]
    const dir = join(this.root, id)
    const controller = new AbortController()
    this.updateStatus(id, { installed: false, phase: 'checking', file: undefined, completedBytes: 0, error: undefined })
    const run = async (): Promise<void> => {
      try {
        await mkdir(dir, { recursive: true })
        const mirrors = await this.pickMirrors(spec, controller.signal)
        let done = 0
        for (const file of spec.files) {
          if (controller.signal.aborted) throw abortError()
          const dest = join(dir, file.name)
          let ok = false
          if (existsSync(dest) && statSync(dest).size === file.size) {
            if (!file.sha256 || (await sha256File(dest)) === file.sha256) ok = true
          }
          if (!ok) {
            this.updateStatus(id, { phase: 'downloading', file: file.name, completedBytes: done })
            await this.downloadFile(spec, file, dest, mirrors, controller.signal, (written) => {
              this.updateProgress(id, { phase: 'downloading', file: file.name, completedBytes: done + written })
            })
            if (file.sha256) {
              this.updateStatus(id, { phase: 'verifying', file: file.name })
              const hash = await sha256File(dest)
              if (hash !== file.sha256) {
                try { unlinkSync(dest) } catch { /* ignore */ }
                throw new Error(`${file.name} 校验失败`)
              }
            }
          }
          done += file.size
          this.updateStatus(id, { phase: 'downloading', file: undefined, completedBytes: done })
        }
        if (!this.isInstalled(id)) throw new Error('模型文件不完整')
        this.updateStatus(id, { installed: true, phase: 'ready', file: undefined, completedBytes: spec.bytes, error: undefined })
      } catch (e) {
        const aborted = controller.signal.aborted
        this.updateStatus(id, {
          phase: aborted ? 'idle' : 'error', installed: false, file: undefined,
          error: aborted ? undefined : (e instanceof Error ? e.message : String(e)).slice(0, 300),
        })
      } finally {
        this.jobs.delete(id)
        this.emitModel(id)
      }
    }
    const promise = run()
    this.jobs.set(id, { controller, promise })
    return promise
  }

  private resolveDir(modelDir: string): string {
    const raw = modelDir.trim()
    if (raw === '~') return homedir()
    if (raw.startsWith('~/')) return join(homedir(), raw.slice(2))
    return raw
  }

  private enginePaths(engine: LocalEngineId, dir: string): Record<string, string> {
    if (engine === 'vits' || engine === 'melo') {
      const fst = (name: string): string => { const p = join(dir, name); return existsSync(p) ? p : '' }
      const full = join(dir, 'model.onnx')
      const int8 = join(dir, 'model.int8.onnx')
      const model = existsSync(full) ? full : int8
      return {
        model, lexicon: join(dir, 'lexicon.txt'), tokens: join(dir, 'tokens.txt'),
        date: fst('date.fst'), phone: fst('phone.fst'), number: fst('number.fst'),
      }
    }
    const int8 = join(dir, 'model.int8.onnx')
    const full = join(dir, 'model.onnx')
    const model = existsSync(int8) ? int8 : (existsSync(full) ? full : int8)
    return { model, tokens: join(dir, 'tokens.txt') }
  }

  private checkCustomDir(engine: LocalEngineId, modelDir: string): string {
    const dir = this.resolveDir(modelDir)
    const missing: string[] = []
    if (engine === 'vits' || engine === 'melo') {
      if (!existsSync(join(dir, 'model.onnx')) && !existsSync(join(dir, 'model.int8.onnx'))) missing.push('model.onnx 或 model.int8.onnx')
      for (const f of ['lexicon.txt', 'tokens.txt']) if (!existsSync(join(dir, f))) missing.push(f)
    } else {
      if (!existsSync(join(dir, 'model.int8.onnx')) && !existsSync(join(dir, 'model.onnx'))) missing.push('model.int8.onnx')
      if (!existsSync(join(dir, 'tokens.txt'))) missing.push('tokens.txt')
    }
    if (missing.length) throw new ProviderRequestError(`自定义模型目录 ${dir} 缺少文件：${missing.join('、')}`, 400, 'invalid_model_dir')
    return dir
  }

  private assertReady(id: LocalEngineId, modelDir?: string): string {
    if (modelDir && modelDir.trim()) return this.checkCustomDir(id, modelDir)
    if (this.isInstalled(id)) return join(this.root, id)
    const spec = LOCAL_MODEL_SPECS[id]
    throw new ProviderRequestError(`本地模型「${spec.label}」尚未准备：请在 设置 → Voxi 语音 中点击“下载并准备本地模型”，或填写你自己的模型目录`, 400, 'model_not_prepared')
  }

  private workerFor(id: LocalEngineId, dir: string): EngineWorker {
    const key = `${id}:${dir}`
    const existing = this.workers.get(key)
    if (existing) return existing
    const worker = new EngineWorker(id === 'melo' ? 'vits' : id, this.workerScript, this.enginePaths(id, dir), this.workerExecPath)
    this.workers.set(key, worker)
    return worker
  }

  /** Transcribe one 16 kHz mono PCM WAV utterance with a local ASR model. */
  async transcribe(audio: Buffer, opts: { engine?: 'sensevoice' | 'paraformer'; modelDir?: string; signal?: AbortSignal } = {}): Promise<string> {
    const engine = opts.engine || 'sensevoice'
    const dir = this.assertReady(engine, opts.modelDir)
    const result = await this.workerFor(engine, dir).request({ type: 'transcribe', audioBase64: audio.toString('base64') }, 180000, opts.signal)
    return String(result?.text || '').trim()
  }

  /** Synthesize one sentence with a local VITS-family model (VITS zh-ll or MeloTTS) and return a WAV file. */
  async synthesize(text: string, opts: { engine?: 'vits' | 'melo'; voice?: string; speed?: number; signal?: AbortSignal; modelDir?: string } = {}): Promise<{ audio: Buffer; mime: string }> {
    const engine = opts.engine || 'vits'
    const dir = this.assertReady(engine, opts.modelDir)
    const sid = engine === 'melo' ? 0 : vitsSpeakerSid(opts.voice)
    const speed = Math.min(2, Math.max(0.5, Number(opts.speed ?? 1) || 1))
    let result: any
    try {
      result = await this.workerFor(engine, dir).request({ type: 'synthesize', text, sid, speed }, 180000, opts.signal)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (/external buffers are not allowed/i.test(message) && process.versions.electron && this.workerExecPath === process.execPath) {
        throw new ProviderRequestError('本地朗读引擎与当前 DSH 桌面端内置运行时（Electron）不兼容。请安装 Node.js 22+ 并确保终端中 `node -v` 可用，或设置环境变量 DSH_VOXI_NODE 指向 node 可执行文件，然后重启 DSH。', undefined, 'tts_runtime_incompatible')
      }
      throw e
    }
    const audio = Buffer.from(String(result?.wavBase64 || ''), 'base64')
    if (!audio.length) throw new ProviderRequestError('本地语音合成返回了空音频', undefined, 'empty_result')
    return { audio, mime: 'audio/wav' }
  }

  dispose(): void {
    for (const job of this.jobs.values()) { try { job.controller.abort() } catch { /* ignore */ } }
    this.jobs.clear()
    for (const worker of this.workers.values()) worker.kill()
    this.workers.clear()
  }
}
