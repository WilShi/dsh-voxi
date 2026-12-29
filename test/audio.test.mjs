import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TtsPlayer, encodeWav, resampleLinear, bytesToBase64, base64ToBytes, concatFloat, highPass16k, vadProfile } from '../src/client/audio.ts'

test('encodeWav writes a valid 16-bit mono WAV header', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1])
  const wav = encodeWav(samples, 16000)
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF')
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE')
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 16000)
  assert.equal(view.getUint32(40, true), 8)
  assert.equal(wav.length, 44 + 8)
  assert.equal(view.getInt16(44, true), 0)
  assert.equal(view.getInt16(46, true), Math.round(0.5 * 0x7fff))
})

test('resampleLinear halves the sample count for 32k -> 16k', () => {
  const input = new Float32Array([0, 1, 0, 1, 0, 1])
  const out = resampleLinear(input, 32000, 16000)
  assert.equal(out.length, 3)
  assert.ok(Math.abs(out[0]) < 1e-6)
})

test('base64 helpers round-trip binary data', () => {
  const bytes = new Uint8Array(70000).map((_, i) => i % 251)
  const round = base64ToBytes(bytesToBase64(bytes))
  assert.equal(round.length, bytes.length)
  assert.equal(round[0], bytes[0])
  assert.equal(round[69999], bytes[69999])
})

test('concatFloat joins chunks', () => {
  const out = concatFloat([new Float32Array([1, 2]), new Float32Array([3])])
  assert.deepEqual([...out], [1, 2, 3])
})
test('TtsPlayer plays queued clips in order and clears the playing gate', async () => {
  const started = []
  const playingEvents = []
  let current = null
  class FakeSource {
    constructor() { this.buffer = null; this.onended = null }
    connect() {}
    start() { started.push(this.buffer.id); current = this }
    stop() {}
  }
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.destination = {} }
    resume() { return Promise.resolve() }
    createBufferSource() { return new FakeSource() }
    decodeAudioData(ab, ok) { ok({ id: String.fromCharCode(...new Uint8Array(ab)) }) }
  }
  globalThis.window = { AudioContext: FakeAudioContext }
  try {
    const player = new TtsPlayer({
      onPlayingChange: (p) => playingEvents.push(p),
      onCaption: () => {},
      onError: (m) => { throw new Error('player error: ' + m) },
    })
    await player.enqueueBase64(Buffer.from('A').toString('base64'), 'one')
    await player.enqueueBase64(Buffer.from('B').toString('base64'), 'two')
    assert.deepEqual(started, ['A'])
    assert.equal(player.isPlaying(), true)
    current.onended()
    assert.deepEqual(started, ['A', 'B'], 'second queued sentence starts after the first ends')
    assert.equal(player.isPlaying(), true)
    current.onended()
    assert.equal(player.isPlaying(), false)
    assert.deepEqual(playingEvents, [true, false])
    // stop() invalidates in-flight decodes and clears queue state
    await player.enqueueBase64(Buffer.from('C').toString('base64'), 'three')
    player.stop()
    current.onended?.()
    assert.equal(player.isPlaying(), false)
  } finally {
    delete globalThis.window
  }
})

test('VAD sensitivity profiles grow stricter from high to low', () => {
  const low = vadProfile('low')
  const normal = vadProfile('normal')
  const high = vadProfile('high')
  assert.ok(low.onsetFloor > normal.onsetFloor && normal.onsetFloor > high.onsetFloor)
  assert.ok(low.onsetConfirmMs > normal.onsetConfirmMs && normal.onsetConfirmMs > high.onsetConfirmMs)
  assert.ok(low.bargeFloor > normal.bargeFloor && normal.bargeFloor > high.bargeFloor)
  assert.deepEqual(vadProfile('unknown'), normal)
})

test('highPass16k removes DC and attenuates rumble but preserves speech-band tones', () => {
  const n = 1600
  const dc = highPass16k(new Float32Array(n).fill(0.25), { prevX: 0, prevY: 0 })
  const dcTail = Math.sqrt(dc.slice(n / 2).reduce((s, v) => s + v * v, 0) / (n / 2))
  assert.ok(dcTail < 0.005, 'DC settles near zero')
  const tone = (freq) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * freq * i) / 16000))
  const rmsTail = (arr) => Math.sqrt(arr.slice(400).reduce((s, v) => s + v * v, 0) / (arr.length - 400))
  const out30 = rmsTail(highPass16k(tone(30), { prevX: 0, prevY: 0 }))
  const out1k = rmsTail(highPass16k(tone(1000), { prevX: 0, prevY: 0 }))
  assert.ok(out1k > out30 * 3, '30 Hz rumble is strongly attenuated relative to 1 kHz speech content')
})
