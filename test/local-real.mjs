// Manual verification against real local models: `npm run test:local` (requires prepared models).
import { LocalSpeech, localModelsRoot } from '../lib/index.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const ls = new LocalSpeech({ workerPath: new URL('../lib/local-worker.cjs', import.meta.url).pathname })
const statuses = ls.modelStatuses()
console.log('models:', statuses.map((s) => `${s.engine}=${s.phase}`).join(', '))
const ready = Object.fromEntries(statuses.map((s) => [s.engine, s.installed]))
if (!ready.vits && !ready.melo) { console.error('No local TTS model is prepared.'); process.exit(2) }
if (!ready.sensevoice && !ready.paraformer) { console.error('Neither local STT model is prepared.'); process.exit(2) }
let ok = true
const engines = []
if (ready.paraformer) engines.push('paraformer')
if (ready.sensevoice) engines.push('sensevoice')
for (const ttsEngine of ['melo', 'vits']) {
  if (!ready[ttsEngine]) continue
  const t0 = Date.now()
  const opts = ttsEngine === 'melo' ? { engine: 'melo' } : { engine: 'vits', voice: 'suyingxue', speed: 1 }
  const tts = await ls.synthesize('今天天气真不错，我们出去走走吧。', opts)
  console.log(`${ttsEngine} TTS: ${tts.audio.length} bytes ${tts.mime} in ${Date.now() - t0} ms`)
  for (const engine of engines) {
    const t1 = Date.now(); const text = await ls.transcribe(tts.audio, { engine })
    console.log(`${engine} ASR (${ttsEngine} audio): ${JSON.stringify(text)} in ${Date.now() - t1} ms`)
    if (!text.includes('天气')) ok = false
  }
}
if (ready.paraformer) {
  const dir = join(localModelsRoot(), 'paraformer')
  if (existsSync(join(dir, 'model.int8.onnx'))) {
    const ttsOpts = ready.vits ? { engine: 'vits', voice: 'suyingxue' } : { engine: 'melo' }
    const sample = await ls.synthesize('今天天气真不错。', ttsOpts)
    const custom = await ls.transcribe(sample.audio, { engine: 'paraformer', modelDir: dir })
    console.log(`Paraformer ASR (custom modelDir): ${JSON.stringify(custom)}`)
    if (!custom.includes('天气')) ok = false
  }
}
ls.dispose()
if (!ok) { console.error('local speech round-trip produced an unexpected transcript'); process.exit(1) }
console.log('local speech round-trip OK')
