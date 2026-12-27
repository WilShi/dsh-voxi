/**
 * Sentence segmentation for spoken replies. Pure and deterministic so it can be unit tested.
 * - discards fenced code blocks and markdown table rows
 * - strips common inline markdown so the TTS does not read symbols
 * - emits on Chinese/English sentence punctuation and hard-wraps very long sentences
 */
const HARD_MAX = 180

export function cleanForSpeech(raw: string): string {
  let s = raw.replace(/\r\n?/g, '\n')
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  s = s.replace(/`([^`]+)`/g, '$1')
  s = s.replace(/https?:\/\/\S+/g, '链接')
  s = s.replace(/[*_~]{1,3}/g, '')
  s = s.replace(/^\s{0,3}(#{1,6}|>|[-+*])\s+/gm, '')
  s = s.replace(/^\s*\d+[.)、]\s+/gm, '')
  s = s.replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').trim()
  return s
}

export class SentenceSegmenter {
  private buffer = ''
  private inFence = false
  private fenceMarker = ''

  feed(delta: string): string[] {
    if (!delta) return []
    const out: string[] = []
    const text = String(delta).replace(/\r\n?/g, '\n')
    // Process fenced code blocks line-by-line so code is never sent to TTS.
    let pending = ''
    for (const line of text.split(/(?<=\n)/)) {
      const trimmed = line.trimStart()
      const fence = /^(`{3,}|~{3,})/.exec(trimmed)
      if (fence) {
        const marker = fence[1][0]
        if (!this.inFence) {
          this.inFence = true
          this.fenceMarker = marker
          pending += line
        } else if (marker === this.fenceMarker) {
          this.inFence = false
          this.fenceMarker = ''
        }
        continue
      }
      if (this.inFence) continue
      pending += line
    }
    if (!pending) return out
    this.buffer += pending
    out.push(...this.drain(false))
    return out
  }

  flush(): string[] {
    const out = this.drain(true)
    if (this.inFence) {
      this.inFence = false
      this.fenceMarker = ''
    }
    return out
  }

  private drain(flush: boolean): string[] {
    const out: string[] = []
    let guard = 0
    while (guard++ < 200) {
      const buf = this.buffer
      if (!buf) break
      let cut = -1
      let cutLen = 1
      // Pick the earliest boundary: Chinese sentence punctuation, newline, or an English
      // full stop followed by whitespace/end (decimals like 3.14 are preserved).
      for (let i = 0; i < buf.length; i++) {
        const ch = buf[i]
        if (ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '!' || ch === '?') {
          cut = i; cutLen = 1
          while (cut + cutLen < buf.length && '”’」』）)】]'.includes(buf[cut + cutLen])) cutLen++
          break
        }
        if (ch === '\n') { cut = i; cutLen = 1; break }
        if (ch === '.' && (i + 1 >= buf.length || /\s/.test(buf[i + 1]))) { cut = i; cutLen = 1; break }
      }
      if (cut < 0) {
        // English full stop followed by whitespace or end of buffer (skip decimals like 3.14).
        const m = /[.!](?=\s|$)/.exec(buf)
        if (m) { cut = m.index; cutLen = 1 }
      }
      if (cut < 0) {
        if (buf.length > HARD_MAX) {
          const window = buf.slice(0, HARD_MAX)
          const soft = Math.max(window.lastIndexOf('，'), window.lastIndexOf(','), window.lastIndexOf(' '), window.lastIndexOf('、'))
          cut = soft > 40 ? soft : HARD_MAX - 1
          cutLen = 1
        } else break
      }
      const piece = buf.slice(0, cut + cutLen)
      this.buffer = buf.slice(cut + cutLen)
      this.emitPiece(piece, out)
    }
    if (flush && this.buffer.trim()) {
      this.emitPiece(this.buffer, out)
      this.buffer = ''
    }
    return out
  }

  private emitPiece(raw: string, out: string[]): void {
    // Markdown table rows are skipped for speech.
    if (/^\s*\|.*\|\s*$/.test(raw) || /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(raw)) return
    const cleaned = cleanForSpeech(raw)
    if (cleaned && /[\p{L}\p{N}]/u.test(cleaned)) out.push(cleaned)
  }
}

export function stripWakeWord(text: string, wakeWord: string): { matched: boolean; rest: string } {
  const original = String(text ?? '').trim()
  const wake = normalizeForWake(wakeWord)
  if (!wake) return { matched: true, rest: original }
  let count = 0
  let i = 0
  for (; i < original.length && count < wake.length; i++) {
    count += normalizeForWake(original[i]).length
  }
  if (count !== wake.length) return { matched: false, rest: '' }
  // Confirm the accumulated prefix really matches the normalized wake word.
  if (normalizeForWake(original.slice(0, i)) !== wake) return { matched: false, rest: '' }
  const rest = original.slice(i).replace(/^[,，。.、!！?？:：;；\s]+/, '').trim()
  return { matched: true, rest }
}

function normalizeForWake(s: string): string {
  return String(s ?? '').toLowerCase().replace(/[\s,，。.!！?？、:：;；"'“”‘’()（）]/g, '')
}