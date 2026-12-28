import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PRESETS } from '../src/presets.ts'
import { defaultSettings, mergeSettings, resolveProvider, SettingsError } from '../src/settings.ts'

test('every built-in preset validates and selects defaults', () => {
  for (const preset of PRESETS) {
    const provider = {
      id: preset.id, name: preset.name, protocol: preset.protocol,
      stt: preset.stt ? { ...preset.stt } : null,
      tts: preset.tts ? { ...preset.tts } : null,
    }
    const settings = mergeSettings(defaultSettings(), {
      providers: [provider],
      sttProviderId: preset.stt ? preset.id : '',
      ttsProviderId: preset.tts ? preset.id : '',
    })
    const p = settings.providers[0]
    assert.equal(p.protocol, preset.protocol)
    if (preset.stt) assert.equal(resolveProvider(settings, 'stt')?.id, preset.id)
    if (preset.tts) assert.equal(resolveProvider(settings, 'tts')?.id, preset.id)
    if (preset.protocol.startsWith('local-')) {
      assert.equal((preset.stt || preset.tts).baseUrl, '')
    }
  }
})

test('presets cover expected cloud providers', () => {
  const ids = PRESETS.map((p) => p.id)
  for (const id of ['openai', 'siliconflow', 'groq', 'openrouter', 'fish-audio', 'xiaomi-mimo', 'minimax', 'elevenlabs', 'local-paraformer', 'local-sensevoice', 'local-vits', 'local-melo', 'local-whisper-server', 'local-kokoro-server']) assert.ok(ids.includes(id), id)
})

test('unknown protocol and oversized extraBody are rejected', () => {
  assert.throws(() => mergeSettings(defaultSettings(), { providers: [{ id: 'x', protocol: 'nope', stt: { baseUrl: 'https://x', model: 'm' } }] }), SettingsError)
  assert.throws(() => mergeSettings(defaultSettings(), { providers: [{ id: 'x', protocol: 'openai', tts: { baseUrl: 'https://x', model: 'm', extraBody: { big: 'x'.repeat(5000) } } }] }), SettingsError)
})
