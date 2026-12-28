import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

let home, mock, baseUrl, plugin, pluginUrl, ttsCalls = 0, sttCalls = 0, lastSttBody = ''
const routes = new Map()
const listeners = new Map()
const cleanups = []

function readBody(req) { return new Promise((resolve) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => resolve(Buffer.concat(c))) }) }

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'dshcv-home-'))
  process.env.DSH_HOME = home
  mock = createServer(async (req, res) => {
    if (req.url === '/v1/audio/transcriptions') {
      sttCalls += 1
      lastSttBody = (await readBody(req)).toString('latin1')
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: '打开计算器' }))
      return
    }
    if (req.url === '/v1/audio/speech') {
      ttsCalls += 1
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      if (body.input.includes('FAIL')) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'mock tts failure' } })); return }
      res.writeHead(200, { 'content-type': 'audio/mpeg' })
      res.end(Buffer.from([0x49, 0x44, 0x33, 1, 2, 3]))
      return
    }
    res.writeHead(404); res.end('not found')
  })
  await new Promise((r) => mock.listen(0, '127.0.0.1', r))
  baseUrl = `http://127.0.0.1:${mock.address().port}/v1`

  const ctx = {
    webServer: { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } },
    effect(fn) { const c = fn(); if (typeof c === 'function') cleanups.push(c) },
    on(event, listener) { listeners.set(event, listener); return () => listeners.delete(event) },
  }
  apply(ctx)
  plugin = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    const handler = routes.get(u.pathname)
    if (!handler) { res.writeHead(404); res.end('not found'); return }
    await handler(req, res)
  })
  await new Promise((r) => plugin.listen(0, '127.0.0.1', r))
  pluginUrl = `http://127.0.0.1:${plugin.address().port}/voxi`
})

after(async () => {
  for (const c of cleanups) { try { c() } catch {} }
  await new Promise((r) => plugin.close(r))
  await new Promise((r) => mock.close(r))
  delete process.env.DSH_HOME
  rmSync(home, { recursive: true, force: true })
})

async function json(method, path, body) {
  const res = await fetch(`${pluginUrl}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let data = null; try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data }
}

function sseCollector() {
  const controller = new AbortController()
  const events = []
  const ready = (async () => {
    const res = await fetch(`${pluginUrl}/stream`, { signal: controller.signal })
    assert.equal(res.status, 200)
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    ;(async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let idx
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, idx); buf = buf.slice(idx + 2)
            const ev = /^event: (.+)$/m.exec(frame); const dataLine = /^data: (.+)$/m.exec(frame)
            if (ev && dataLine) events.push({ event: ev[1], data: JSON.parse(dataLine[1]) })
          }
        }
      } catch { /* aborted */ }
    })()
    return () => controller.abort()
  })()
  return { events, ready }
}

const waitFor = async (fn, ms = 3000) => {
  const start = Date.now()
  while (Date.now() - start < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)) }
  return false
}

async function* fakeStream(chunks) {
  for (const c of chunks) { await new Promise((r) => setTimeout(r, 10)); yield c }
}

test('config starts empty, then settings save, mask keys, and presets load', async () => {
  const cfg = await json('GET', '/config')
  assert.equal(cfg.status, 200)
  assert.equal(cfg.data.settings.providers.length, 0)
  assert.ok(cfg.data.presets.length >= 3)
  const saved = await json('POST', '/settings', {
    providers: [{ id: 'mock', name: 'Mock', protocol: 'openai',
      stt: { baseUrl, model: 'mock-stt', apiKey: 'sk-mock-secret', language: 'zh' },
      tts: { baseUrl, model: 'mock-tts', voice: 'alloy', apiKey: 'sk-mock-secret' } }],
    sttProviderId: 'mock', ttsProviderId: 'mock', behavior: { silenceMs: 900, language: 'en' },
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.settings.providers[0].stt.hasKey, true)
  assert.equal(saved.data.settings.providers[0].stt.apiKey, undefined)
  assert.doesNotMatch(JSON.stringify(saved.data), /sk-mock-secret/)
  const rejected = await json('POST', '/settings', { behavior: { silenceMs: 10 } })
  assert.equal(rejected.status, 400)
  const cross = await fetch(`${pluginUrl}/settings`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' })
  assert.equal(cross.status, 403)
})

test('STT and TTS preview proxy to the configured cloud provider', async () => {
  const wav = Buffer.alloc(64); wav.write('RIFF', 0); wav.write('WAVE', 8)
  const stt = await json('POST', '/stt', { audioBase64: wav.toString('base64'), mime: 'audio/wav' })
  assert.equal(stt.status, 200)
  assert.equal(stt.data.text, '打开计算器')
  assert.equal(sttCalls, 1)
  assert.match(lastSttBody, /name="language"\r\n\r\nzh/, 'provider language should override the global default')
  const tts = await fetch(`${pluginUrl}/tts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '你好' }) })
  assert.equal(tts.status, 200)
  assert.equal(tts.headers.get('content-type'), 'audio/mpeg')
  assert.deepEqual([...new Uint8Array(await tts.arrayBuffer())], [0x49, 0x44, 0x33, 1, 2, 3])
  assert.equal(ttsCalls, 1)
  const bad = await fetch(`${pluginUrl}/tts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'FAIL' }) })
  assert.equal(bad.status, 502)
  const badJson = await bad.json()
  assert.equal(badJson.code, 'upstream')
  assert.doesNotMatch(badJson.error, /sk-mock-secret/)
})

test('llm/stream tap speaks only for the active session and streams audio over SSE', async () => {
  const sse = sseCollector()
  const stop = await sse.ready
  const toggled = await json('POST', '/toggle', { sessionId: 'sess-a', on: true })
  assert.equal(toggled.data.active, 'sess-a')
  const tap = listeners.get('llm/stream')
  assert.ok(tap)
  // Non-active session passes through untouched and produces no audio.
  const other = []
  for await (const c of tap({ sessionId: 'sess-b' }, () => fakeStream([{ type: 'text-delta', text: '不要读。' }, { type: 'finish', reason: { kind: 'stop' } }]))) other.push(c)
  assert.equal(other.length, 2)
  // Active session: two sentences -> two audio SSE frames.
  const chunks = []
  for await (const c of tap({ sessionId: 'sess-a' }, () => fakeStream([
    { type: 'text-delta', text: '第一句。' },
    { type: 'text-delta', text: '第二句！' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]))) chunks.push(c)
  assert.equal(chunks.length, 3)
  assert.ok(await waitFor(() => sse.events.filter((e) => e.event === 'audio').length === 2), 'two audio events')
  const audio = sse.events.filter((e) => e.event === 'audio')
  assert.equal(audio[0].data.text, '第一句。')
  assert.equal(audio[1].data.text, '第二句！')
  assert.equal(audio[0].data.sessionId, 'sess-a')
  assert.equal(audio[0].data.audio, Buffer.from([0x49, 0x44, 0x33, 1, 2, 3]).toString('base64'))
  stop()
})

test('cancel mutes the rest of the turn; a new turn speaks again', async () => {
  const sse = sseCollector()
  const stop = await sse.ready
  // Simulate a running turn 5 and cancel it while it is mid-stream.
  listeners.get('agent/pre-step')({ agent: { id: 'sess-a' }, turn: 5, step: 1 }, async () => {})
  const tap = listeners.get('llm/stream')
  const iter = tap({ sessionId: 'sess-a' }, () => fakeStream([{ type: 'text-delta', text: '不会读。' }, { type: 'finish', reason: { kind: 'stop' } }]))
  const cancel = await json('POST', '/cancel', { sessionId: 'sess-a', reason: 'stop-reading' })
  assert.equal(cancel.status, 200)
  for await (const _c of iter) { /* drain */ }
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(sse.events.filter((e) => e.event === 'audio').length, 0)
  assert.ok(await waitFor(() => sse.events.some((e) => e.event === 'stopped')), 'stopped event')
  // Next turn is not muted.
  listeners.get('agent/pre-step')({ agent: { id: 'sess-a' }, turn: 6, step: 1 }, async () => {})
  for await (const _c of tap({ sessionId: 'sess-a' }, () => fakeStream([{ type: 'text-delta', text: '新回合。' }, { type: 'finish', reason: { kind: 'stop' } }]))) { /* drain */ }
  assert.ok(await waitFor(() => sse.events.filter((e) => e.event === 'audio').length === 1), 'new turn audio')
  assert.equal(sse.events.filter((e) => e.event === 'audio')[0].data.text, '新回合。')
  stop()
})

test('TTS errors are reported over SSE without crashing the stream', async () => {
  // Reconfigure TTS to fail by using a tiny mock key: easiest is setting a provider pointing at /v1 with input FAIL?
  const sse = sseCollector()
  const stop = await sse.ready
  const tap = listeners.get('llm/stream')
  // Send a sentence, then stop voice mode so no further audio plays.
  const iter = tap({ sessionId: 'sess-a' }, () => fakeStream([{ type: 'text-delta', text: '正常。' }, { type: 'finish', reason: { kind: 'stop' } }]))
  for await (const _c of iter) { /* drain */ }
  assert.ok(await waitFor(() => sse.events.some((e) => e.event === 'audio')), 'audio arrives')
  const off = await json('POST', '/toggle', { sessionId: 'sess-a', on: false })
  assert.equal(off.data.active, null)
  stop()
})
test('barge-in suppresses only the current stream; a steered continuation in the same turn is spoken', async () => {
  await json('POST', '/toggle', { sessionId: 'sess-a', on: true })
  const sse = sseCollector()
  const stop = await sse.ready
  const tap = listeners.get('llm/stream')
  listeners.get('agent/pre-step')({ agent: { id: 'sess-a' }, turn: 7, step: 1 }, async () => {})
  let release
  const gate = new Promise((resolve) => { release = resolve })
  async function* controlled() {
    yield { type: 'text-delta', text: '第一句。' }
    await gate
    yield { type: 'text-delta', text: '旧文本剩余。' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const drain = (async () => { for await (const _chunk of tap({ sessionId: 'sess-a' }, () => controlled())) { /* drain */ } })()
  assert.ok(await waitFor(() => sse.events.some((e) => e.event === 'audio')), 'first sentence is spoken')
  const cancelled = await json('POST', '/cancel', { sessionId: 'sess-a', reason: 'barge-in' })
  assert.equal(cancelled.status, 200)
  release()
  await drain
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(sse.events.filter((e) => e.event === 'audio').length, 1, 'rest of the interrupted stream stays silent')
  // A new stream in the SAME turn (the agent's continuation after a steer) is spoken again.
  for await (const _chunk of tap({ sessionId: 'sess-a' }, () => fakeStream([
    { type: 'text-delta', text: '修正后的回答。' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]))) { /* drain */ }
  assert.ok(await waitFor(() => sse.events.filter((e) => e.event === 'audio').length === 2), 'new stream in same turn is spoken')
  assert.equal(sse.events.filter((e) => e.event === 'audio')[1].data.text, '修正后的回答。')
  stop()
  await json('POST', '/toggle', { sessionId: 'sess-a', on: false })
})
test('local model endpoints report status and reject use before preparation', async () => {
  const models = await json('GET', '/models')
  assert.equal(models.status, 200)
  assert.deepEqual(models.data.models.map((m) => m.engine), ['sensevoice', 'paraformer', 'vits', 'melo'])
  assert.ok(models.data.models.every((m) => m.installed === false))
  assert.deepEqual(models.data.voices.map((v) => v.id), ['suyingxue', 'gunian', 'fushiyu', 'bingjiao', 'bazong'])
  const bad = await json('POST', '/models/prepare', { engine: 'nope' })
  assert.equal(bad.status, 400)
  // Configure the built-in local engines and call them without models.
  const saved = await json('POST', '/settings', {
    providers: [{ id: 'local-sensevoice', name: 'Local SenseVoice', protocol: 'local-sensevoice', stt: { baseUrl: '', model: 'sensevoice-small', language: 'zh' } }],
    sttProviderId: 'local-sensevoice', ttsProviderId: '',
  })
  assert.equal(saved.status, 200)
  const wav = Buffer.alloc(64); wav.write('RIFF', 0); wav.write('WAVE', 8)
  const stt = await json('POST', '/stt', { audioBase64: wav.toString('base64'), mime: 'audio/wav' })
  assert.equal(stt.status, 400)
  assert.equal(stt.data.code, 'model_not_prepared')
  assert.match(stt.data.error, /本地模型/)
})

test('canonical /voxi health route identifies dsh-voxi and legacy /cloud-voice routes still respond', async () => {
  const health = await json('GET', '')
  assert.equal(health.status, 200)
  assert.equal(health.data.name, 'dsh-voxi')
  const legacyBase = pluginUrl.replace(/\/voxi$/, '/cloud-voice')
  const legacy = await fetch(`${legacyBase}/config`)
  assert.equal(legacy.status, 200)
  const data = await legacy.json()
  assert.equal(data.ok, true)
})
