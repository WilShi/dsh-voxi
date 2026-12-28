// Manual verification against real local models: `npm run test:local` (requires prepared models).
import { LocalSpeech } from '../lib/index.js'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ls = new LocalSpeech({ workerPath: new URL('../lib/local-worker.cjs', import.meta.url).pathname })
const statuses = ls.modelStatuses()
console.log('models:', statuses.map((s) => `${s.engine}=${s.phase}`).join(', '))
if (!statuses.every((s) => s.installed)) {
  console.error('Local models are not prepared. Open the plugin settings and download them first (or prefetch into ~/.dsh/cloud-voice/models).')
  process.exit(2)
}
const t0 = Date.now()
const tts = await ls.synthesize('今天天气真不错，我们出去走走吧。', { voice: 'suyingxue', speed: 1 })
console.log(`TTS: ${tts.audio.length} bytes ${tts.mime} in ${Date.now() - t0} ms`)
const t1 = Date.now()
const text = await ls.transcribe(tts.audio)
console.log(`ASR: ${JSON.stringify(text)} in ${Date.now() - t1} ms`)
if (!text.includes('天气')) { console.error('ASR result did not contain expected keyword'); ls.dispose(); process.exit(1) }
ls.dispose()
console.log('local speech round-trip OK')
