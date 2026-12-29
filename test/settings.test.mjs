import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { defaultSettings, mergeSettings, publicSettings, saveSettings, loadSettings, resolveProvider, settingsFilePath, SettingsError } from '../src/settings.ts'

const sampleKey = 'sk-test-secret-123456'
function withProvider() {
  return mergeSettings(defaultSettings(), {
    providers: [{ id: 'openai', name: 'OpenAI', protocol: 'openai', stt: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', apiKey: sampleKey }, tts: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'alloy', apiKey: sampleKey } }],
    sttProviderId: 'openai', ttsProviderId: 'openai', behavior: { silenceMs: 1200, autoSend: true },
  })
}

test('add provider, select defaults, and hide secrets in public view', () => {
  const s = withProvider()
  assert.equal(s.sttProviderId, 'openai')
  assert.equal(s.behavior.silenceMs, 1200)
  assert.equal(resolveProvider(s, 'stt')?.id, 'openai')
  const pub = publicSettings(s)
  const p = pub.providers[0]
  assert.equal(p.stt.apiKey, undefined)
  assert.equal(p.tts.apiKey, undefined)
  assert.equal(p.stt.hasKey, true)
  assert.doesNotMatch(JSON.stringify(pub), /sk-test-secret/)
})

test('re-saving without apiKey preserves the stored key; clearKeys removes it', () => {
  const s = withProvider()
  const kept = mergeSettings(s, { providers: [{ id: 'openai', name: 'OpenAI', protocol: 'openai', stt: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe' }, tts: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'nova' } }] })
  assert.equal(kept.providers[0].stt.apiKey, sampleKey)
  assert.equal(kept.providers[0].tts.apiKey, sampleKey)
  assert.equal(kept.providers[0].tts.voice, 'nova')
  const cleared = mergeSettings(kept, { clearKeys: [{ providerId: 'openai', kind: 'tts' }] })
  assert.equal(cleared.providers[0].tts.apiKey, undefined)
  assert.equal(cleared.providers[0].stt.apiKey, sampleKey)
})

test('invalid inputs are rejected with SettingsError', () => {
  const s = defaultSettings()
  assert.throws(() => mergeSettings(s, { providers: [{ id: 'x', protocol: 'openai', stt: { baseUrl: 'ftp://x', model: 'm' } }] }), SettingsError)
  assert.throws(() => mergeSettings(s, { providers: [{ id: 'Bad ID', protocol: 'openai', stt: { baseUrl: 'https://x', model: 'm' } }] }), SettingsError)
  assert.throws(() => mergeSettings(s, { providers: [{ id: 'x', protocol: 'openai', stt: { baseUrl: 'https://x', model: 'm' } }], sttProviderId: 'missing' }), SettingsError)
  assert.throws(() => mergeSettings(s, { behavior: { interruptMode: 'nope' } }), SettingsError)
  assert.throws(() => mergeSettings(s, { behavior: { silenceMs: 1 } }), SettingsError)
  assert.throws(() => mergeSettings(s, { nope: true }), SettingsError)
  assert.throws(() => mergeSettings(s, { providers: [{ id: 'x', protocol: 'openai' }] }), SettingsError)
})

test('saveSettings round-trips and writes owner-only permissions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshcv-settings-'))
  try {
    const path = settingsFilePath(dir)
    const s = withProvider()
    saveSettings(s, path)
    assert.equal(statSync(path).mode & 0o777, 0o600)
    const loaded = loadSettings(path)
    assert.equal(loaded.warning, undefined)
    assert.equal(loaded.settings.providers[0].stt.apiKey, sampleKey)
    assert.equal(loaded.settings.behavior.silenceMs, 1200)
    const json = JSON.parse(readFileSync(path, 'utf8'))
    assert.equal(json.providers[0].tts.voice, 'alloy')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('invalid settings file falls back to defaults with a warning', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshcv-settings-'))
  try {
    const path = settingsFilePath(dir)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '{not json')
    const loaded = loadSettings(path)
    assert.ok(loaded.warning)
    assert.deepEqual(loaded.settings, defaultSettings())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('settingsFilePath prefers voxi storage and reuses legacy cloud-voice settings until migrated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshvoxi-settings-'))
  try {
    const legacyPath = join(dir, 'cloud-voice', 'settings.json')
    mkdirSync(dirname(legacyPath), { recursive: true })
    writeFileSync(legacyPath, '{}')
    assert.equal(settingsFilePath(dir), legacyPath)
    const primaryPath = join(dir, 'voxi', 'settings.json')
    mkdirSync(dirname(primaryPath), { recursive: true })
    writeFileSync(primaryPath, '{}')
    assert.equal(settingsFilePath(dir), primaryPath)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('behavior defaults to a noise-resistant VAD profile and validates sensitivity', () => {
  const s = defaultSettings()
  assert.equal(s.behavior.minSpeechMs, 450)
  assert.equal(s.behavior.vadSensitivity, 'normal')
  assert.equal(mergeSettings(s, { behavior: { vadSensitivity: 'low' } }).behavior.vadSensitivity, 'low')
  assert.equal(mergeSettings(s, { behavior: { vadSensitivity: 'high' } }).behavior.vadSensitivity, 'high')
  assert.throws(() => mergeSettings(s, { behavior: { vadSensitivity: 'extreme' } }), SettingsError)
})
