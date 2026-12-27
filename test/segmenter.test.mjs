import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SentenceSegmenter, cleanForSpeech, stripWakeWord } from '../src/segmenter.ts'

test('Chinese sentences emit on punctuation and flush emits tail', () => {
  const s = new SentenceSegmenter()
  assert.deepEqual(s.feed('你好。今天天气'), ['你好。'])
  assert.deepEqual(s.flush(), ['今天天气'])
})

test('English sentences and decimals', () => {
  const s = new SentenceSegmenter()
  const out = [...s.feed('Hello world. Pi is 3.14 today! Bye'), ...s.flush()]
  assert.deepEqual(out, ['Hello world.', 'Pi is 3.14 today!', 'Bye'])
})

test('fenced code and markdown tables are not spoken', () => {
  const s = new SentenceSegmenter()
  const out = [...s.feed('看代码：\n```js\nconst a = 1; console.log(a)\n```\n完成。\n| a | b |\n|---|---|\n| 1 | 2 |\n继续。'), ...s.flush()]
  const joined = out.join(' ')
  assert.match(joined, /完成。/)
  assert.match(joined, /继续。/)
  assert.doesNotMatch(joined, /console\.log/)
  assert.doesNotMatch(joined, /\|/)
})

test('markdown is cleaned for speech', () => {
  assert.equal(cleanForSpeech('**加粗** 和 `code` 与 [链接](https://example.com)'), '加粗 和 code 与 链接')
})

test('long sentence is split at a soft boundary', () => {
  const s = new SentenceSegmenter()
  const long = '这是一段很长的句子，'.repeat(30)
  const out = [...s.feed(long), ...s.flush()]
  assert.ok(out.length >= 2)
  assert.ok(out.every((x) => x.length <= 181))
})

test('wake word strips prefix with punctuation and whitespace', () => {
  assert.deepEqual(stripWakeWord('小云，打开计算器', '小云'), { matched: true, rest: '打开计算器' })
  assert.deepEqual(stripWakeWord('小云 打开计算器', '小云'), { matched: true, rest: '打开计算器' })
  assert.deepEqual(stripWakeWord('打开计算器', '小云'), { matched: false, rest: '' })
  assert.deepEqual(stripWakeWord('小云', '小云'), { matched: true, rest: '' })
  assert.deepEqual(stripWakeWord('随便说句话', ''), { matched: true, rest: '随便说句话' })
  assert.deepEqual(stripWakeWord('hey d, open it', 'Hey D'), { matched: true, rest: 'open it' })
})
