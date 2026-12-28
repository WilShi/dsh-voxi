import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LOCAL_MODEL_SPECS, LocalSpeech, VITS_VOICES, vitsSpeakerSid, localModelsRoot } from '../lib/index.js'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('local model specs are pinned with expected files and sizes', () => {
  assert.equal(LOCAL_MODEL_SPECS.sensevoice.files.length, 2)
  assert.equal(LOCAL_MODEL_SPECS.sensevoice.bytes, LOCAL_MODEL_SPECS.sensevoice.files.reduce((n, f) => n + f.size, 0))
  assert.equal(LOCAL_MODEL_SPECS.paraformer.files.length, 2)
  assert.equal(LOCAL_MODEL_SPECS.paraformer.bytes, LOCAL_MODEL_SPECS.paraformer.files.reduce((n, f) => n + f.size, 0))
  assert.ok(LOCAL_MODEL_SPECS.paraformer.bytes < LOCAL_MODEL_SPECS.sensevoice.bytes, 'Paraformer is the lightweight STT option')
  assert.equal(LOCAL_MODEL_SPECS.vits.files.length, 7)
  assert.equal(LOCAL_MODEL_SPECS.vits.bytes, LOCAL_MODEL_SPECS.vits.files.reduce((n, f) => n + f.size, 0))
  assert.equal(LOCAL_MODEL_SPECS.melo.files.length, 6)
  assert.equal(LOCAL_MODEL_SPECS.melo.bytes, LOCAL_MODEL_SPECS.melo.files.reduce((n, f) => n + f.size, 0))
  assert.ok(LOCAL_MODEL_SPECS.melo.bytes < LOCAL_MODEL_SPECS.vits.bytes, 'MeloTTS is the lightweight TTS option')
  assert.ok(LOCAL_MODEL_SPECS.melo.bytes < 70 * 1024 * 1024)
  for (const file of [...LOCAL_MODEL_SPECS.sensevoice.files, ...LOCAL_MODEL_SPECS.paraformer.files, ...LOCAL_MODEL_SPECS.vits.files, ...LOCAL_MODEL_SPECS.melo.files]) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/)
  }
})

test('VITS speaker resolution accepts ids, names and Chinese labels', () => {
  assert.deepEqual(VITS_VOICES.map((v) => v.sid), [0, 1, 2, 3, 4])
  assert.equal(vitsSpeakerSid('suyingxue'), 0)
  assert.equal(vitsSpeakerSid('gunian'), 1)
  assert.equal(vitsSpeakerSid('2'), 2)
  assert.equal(vitsSpeakerSid('霸总'), 4)
  assert.equal(vitsSpeakerSid('unknown'), 0)
  assert.equal(vitsSpeakerSid(undefined), 0)
})

test('LocalSpeech reports missing models and resolves the model root', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshcv-local-'))
  try {
    const ls = new LocalSpeech({ modelRoot: dir, workerPath: '/nonexistent.js' })
    const statuses = ls.modelStatuses()
    assert.deepEqual(statuses.map((s) => s.engine), ['sensevoice', 'paraformer', 'vits', 'melo'])
    assert.ok(statuses.every((s) => s.installed === false && s.phase === 'idle'))
    assert.ok(statuses[0].totalBytes > 200 * 1024 * 1024)
    assert.ok(statuses[1].totalBytes < 100 * 1024 * 1024)
    assert.ok(statuses[2].totalBytes > 100 * 1024 * 1024)
    assert.ok(statuses[3].totalBytes < 70 * 1024 * 1024)
    ls.dispose()
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const old = process.env.DSH_HOME
  const oldVoxi = process.env.DSH_VOXI_MODELS
  const oldLegacy = process.env.DSH_CLOUD_VOICE_MODELS
  const rootDir = mkdtempSync(join(tmpdir(), 'dshvoxi-root-'))
  try {
    delete process.env.DSH_VOXI_MODELS
    delete process.env.DSH_CLOUD_VOICE_MODELS
    process.env.DSH_HOME = rootDir
    assert.equal(localModelsRoot(), join(rootDir, 'voxi', 'models'))
    mkdirSync(join(rootDir, 'cloud-voice', 'models'), { recursive: true })
    assert.equal(localModelsRoot(), join(rootDir, 'cloud-voice', 'models'), 'reuses legacy models when voxi does not exist yet')
    mkdirSync(join(rootDir, 'voxi', 'models'), { recursive: true })
    assert.equal(localModelsRoot(), join(rootDir, 'voxi', 'models'), 'prefers the new voxi location once it exists')
    process.env.DSH_VOXI_MODELS = '/tmp/custom-models'
    assert.equal(localModelsRoot(), '/tmp/custom-models')
    delete process.env.DSH_VOXI_MODELS
    process.env.DSH_CLOUD_VOICE_MODELS = '/tmp/legacy-models'
    assert.equal(localModelsRoot(), '/tmp/legacy-models', 'accepts the legacy env variable when the new one is unset')
  } finally {
    if (old === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = old
    if (oldVoxi === undefined) delete process.env.DSH_VOXI_MODELS; else process.env.DSH_VOXI_MODELS = oldVoxi
    if (oldLegacy === undefined) delete process.env.DSH_CLOUD_VOICE_MODELS; else process.env.DSH_CLOUD_VOICE_MODELS = oldLegacy
    rmSync(rootDir, { recursive: true, force: true })
  }
})

test('LocalSpeech rejects transcribe/synthesize before models are prepared', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshcv-local-'))
  try {
    const ls = new LocalSpeech({ modelRoot: dir, workerPath: '/nonexistent.js' })
    await assert.rejects(() => ls.transcribe(Buffer.alloc(64)), (e) => e.code === 'model_not_prepared')
    await assert.rejects(() => ls.transcribe(Buffer.alloc(64), { engine: 'paraformer' }), (e) => e.code === 'model_not_prepared')
    await assert.rejects(() => ls.synthesize('你好'), (e) => e.code === 'model_not_prepared')
    await assert.rejects(() => ls.transcribe(Buffer.alloc(64), { engine: 'paraformer', modelDir: '/definitely/missing-model-dir' }), (e) => e.code === 'invalid_model_dir')
    await assert.rejects(() => ls.synthesize('你好', { modelDir: '/definitely/missing-model-dir' }), (e) => e.code === 'invalid_model_dir')
    await assert.rejects(() => ls.synthesize('你好', { engine: 'melo', modelDir: '/definitely/missing-model-dir' }), (e) => e.code === 'invalid_model_dir')
    ls.dispose()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
