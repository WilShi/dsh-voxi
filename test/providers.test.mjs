import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { callStt, callTts, sanitizeProviderError, ProviderRequestError, extractUpstreamMessage } from '../src/providers.ts'

async function withServer(handler, fn) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try { return await fn(`http://127.0.0.1:${port}/v1`) }
  finally { await new Promise((resolve) => server.close(resolve)) }
}

function readBody(req) {
  return new Promise((resolve) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks))) })
}

const provider = (baseUrl) => ({
  id: 'test', name: 'Test', protocol: 'openai',
  stt: { baseUrl, model: 'stt-model', apiKey: 'sk-test', language: 'zh' },
  tts: { baseUrl, model: 'tts-model', voice: 'alloy', apiKey: 'sk-test', responseFormat: 'mp3' },
})

test('callStt sends multipart fields and auth header, parses text', async () => {
  let seen = null
  await withServer(async (req, res) => {
    const body = await readBody(req)
    seen = { url: req.url, auth: req.headers.authorization, ct: req.headers['content-type'], body: body.toString('latin1') }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: '你好世界' }))
  }, async (base) => {
    const text = await callStt(provider(base), Buffer.from('RIFFxxxxWAVEfmt '), { language: 'zh', mime: 'audio/wav' })
    assert.equal(text, '你好世界')
  })
  assert.equal(seen.url, '/v1/audio/transcriptions')
  assert.equal(seen.auth, 'Bearer sk-test')
  assert.match(seen.ct, /^multipart\/form-data; boundary=/)
  assert.match(seen.body, /name="model"/)
  assert.match(seen.body, /stt-model/)
  assert.match(seen.body, /name="language"/)
  assert.match(seen.body, /name="file"; filename="speech.wav"/)
})

test('callTts sends JSON and returns audio with mime', async () => {
  let seen = null
  await withServer(async (req, res) => {
    const body = await readBody(req)
    seen = { url: req.url, auth: req.headers.authorization, json: JSON.parse(body.toString('utf8')) }
    res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.end(Buffer.from([1, 2, 3, 4]))
  }, async (base) => {
    const out = await callTts(provider(base), '测试朗读')
    assert.deepEqual([...out.audio], [1, 2, 3, 4])
    assert.equal(out.mime, 'audio/mpeg')
  })
  assert.equal(seen.url, '/v1/audio/speech')
  assert.equal(seen.auth, 'Bearer sk-test')
  assert.deepEqual(seen.json, { model: 'tts-model', input: '测试朗读', voice: 'alloy', response_format: 'mp3' })
})

test('upstream 401 becomes a safe auth error without leaking the key', async () => {
  await withServer(async (req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-test-secret-value' } }))
  }, async (base) => {
    await assert.rejects(() => callTts(provider(base), 'hi'), (e) => {
      assert.ok(e instanceof ProviderRequestError)
      assert.equal(e.code, 'auth')
      assert.equal(e.status, 401)
      assert.doesNotMatch(e.message, /sk-test-secret-value/)
      return true
    })
  })
})

test('TTS 200 JSON response is rejected as bad_response', async () => {
  await withServer(async (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true }))
  }, async (base) => {
    await assert.rejects(() => callTts(provider(base), 'hi'), (e) => e.code === 'bad_response')
  })
})

test('STT empty text is rejected', async () => {
  await withServer(async (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"text":""}') }, async (base) => {
    await assert.rejects(() => callStt(provider(base), Buffer.from('RIFFxxxxWAVE')), (e) => e.code === 'empty_result')
  })
})

test('helper sanitizes credentials and extracts messages', () => {
  assert.equal(sanitizeProviderError('bad sk-abcdef123456 and Bearer abcdef123456'), 'bad sk-*** and Bearer ***')
  assert.equal(extractUpstreamMessage({ error: { message: 'nope' } }), 'nope')
  assert.equal(extractUpstreamMessage({ msg: 'x' }), 'x')
  const customKey = 'mimo-secret-key-ABCDEF123456'
  const redacted = sanitizeProviderError(`upstream echoed ${customKey} and xi-api-key: ${customKey} and api-key=${customKey}`, 400, customKey)
  assert.doesNotMatch(redacted, /mimo-secret-key/)
  assert.match(redacted, /\*\*\*/)
})
test('Xiaomi MiMo chat-audio STT/TTS shape with api-key header', async () => {
  const seen = []
  await withServer(async (req, res) => {
    const raw = (await readBody(req)).toString('utf8')
    const j = JSON.parse(raw)
    seen.push({ url: req.url, key: req.headers['api-key'], j })
    res.writeHead(200, { 'content-type': 'application/json' })
    if (j.messages?.[0]?.content?.[0]?.type === 'input_audio') res.end(JSON.stringify({ choices: [{ message: { content: '你好小米' } }] }))
    else res.end(JSON.stringify({ choices: [{ message: { audio: { data: Buffer.from([9, 8, 7]).toString('base64') } } }] }))
  }, async (base) => {
    const p = { id: 'mimo', name: 'MiMo', protocol: 'xiaomi-chat-audio', stt: { baseUrl: base, path: '/chat/completions', model: 'mimo-v2.5-asr', apiKey: 'k', apiKeyHeader: 'api-key', apiKeyPrefix: '', language: 'zh' }, tts: { baseUrl: base, path: '/chat/completions', model: 'mimo-v2.5-tts', voice: 'Chloe', responseFormat: 'wav', apiKey: 'k', apiKeyHeader: 'api-key', apiKeyPrefix: '' } }
    const text = await callStt(p, Buffer.from('RIFFxxxxWAVE'), { mime: 'audio/wav' })
    assert.equal(text, '你好小米')
    assert.equal(seen[0].url, '/v1/chat/completions')
    assert.equal(seen[0].key, 'k')
    assert.deepEqual(seen[0].j.asr_options, { language: 'zh' })
    assert.match(seen[0].j.messages[0].content[0].input_audio.data, /^data:audio\/wav;base64,/)
    const out = await callTts(p, '朗读文本')
    assert.deepEqual([...out.audio], [9, 8, 7])
    assert.equal(out.mime, 'audio/wav')
    assert.equal(seen[1].j.audio.voice, 'Chloe')
    assert.equal(seen[1].j.audio.format, 'wav')
    assert.equal(seen[1].j.messages[0].role, 'assistant')
  })
})

test('ElevenLabs STT/TTS paths and headers', async () => {
  const seen = []
  const server = createServer(async (req, res) => {
    const raw = await readBody(req)
    const u = new URL(req.url, 'http://x')
    seen.push({ path: u.pathname, query: u.search, key: req.headers['xi-api-key'], raw })
    if (u.pathname === '/v1/speech-to-text') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: 'hello' })); return }
    res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.end(Buffer.from([4, 5]))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const base = `http://127.0.0.1:${server.address().port}`
    const p = { id: 'el', name: 'ElevenLabs', protocol: 'elevenlabs', stt: { baseUrl: base, path: '/v1/speech-to-text', model: 'scribe_v3', language: 'zh', languageField: 'language_code', apiKey: 'xi', apiKeyHeader: 'xi-api-key', apiKeyPrefix: '' }, tts: { baseUrl: base, path: '/v1/text-to-speech/{voice_id}/stream', model: 'eleven_v4', voice: 'voice123', responseFormat: 'mp3', apiKey: 'xi', apiKeyHeader: 'xi-api-key', apiKeyPrefix: '' } }
    const text = await callStt(p, Buffer.from('RIFFxxxxWAVE'))
    assert.equal(text, 'hello')
    assert.match(seen[0].raw.toString('latin1'), /name="model_id"/)
    assert.match(seen[0].raw.toString('latin1'), /name="language_code"/)
    assert.equal(seen[0].key, 'xi')
    const out = await callTts(p, 'hi there')
    assert.deepEqual([...out.audio], [4, 5])
    assert.equal(seen[1].path, '/v1/text-to-speech/voice123/stream')
    assert.equal(seen[1].query, '?output_format=mp3_44100_128')
    const body = JSON.parse(seen[1].raw.toString('utf8'))
    assert.equal(body.model_id, 'eleven_v4')
    assert.equal(body.text, 'hi there')
  } finally { await new Promise((r) => server.close(r)) }
})

test('MiniMax STT header language and TTS hex audio', async () => {
  const seen = []
  await withServer(async (req, res) => {
    const raw = await readBody(req)
    seen.push({ url: req.url, lang: req.headers.language, raw })
    res.writeHead(200, { 'content-type': 'application/json' })
    if (req.url === '/v1/speech_to_text') res.end(JSON.stringify({ text: '你好' }))
    else res.end(JSON.stringify({ data: { audio: '0102ff' } }))
  }, async (base) => {
    base = base.replace(/\/v1$/, '')
    const p = { id: 'mm', name: 'MiniMax', protocol: 'minimax', stt: { baseUrl: base, path: '/v1/speech_to_text', model: 'asr-1.0', language: 'zh', apiKey: 'key' }, tts: { baseUrl: base, path: '/v1/t2a_v2', model: 'speech-2.8-hd', voice: 'Chinese (Mandarin)_Lyrical_Voice', responseFormat: 'mp3', apiKey: 'key' } }
    const text = await callStt(p, Buffer.from('RIFFxxxxWAVE'))
    assert.equal(text, '你好')
    assert.equal(seen[0].lang, 'zh')
    assert.equal(seen[0].url, '/v1/speech_to_text')
    const out = await callTts(p, '测试')
    assert.deepEqual([...out.audio], [1, 2, 255])
    const body = JSON.parse(seen[1].raw.toString('utf8'))
    assert.equal(body.output_format, 'hex')
    assert.equal(body.stream, false)
    assert.equal(body.voice_setting.voice_id, 'Chinese (Mandarin)_Lyrical_Voice')
    assert.equal(body.audio_setting.format, 'mp3')
  })
})
