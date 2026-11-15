/// SRT/VTT: текст показанных фраз, время от начала проекта. Импорт без распознавания не обещает точного времени слов.
import { newWordId, shownWords, lineSplit, slots, tokens } from './subtitles'
import type { SubtitleDoc } from './types'

const stamp = (t: number, vtt: boolean) => {
  const ms = Math.max(0, Math.round(t * 1000))
  return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}${vtt ? '.' : ','}${String(ms % 1000).padStart(3, '0')}`
}
export function subtitleFile(doc: SubtitleDoc, origin: number, fps: number, vtt = false) {
  const cues = slots(doc, origin, fps).flatMap(s => {
    const text = lineSplit(shownWords(doc, s.from, s.to).map(w => w.text), doc.display?.layout).join('\n')
    return text ? [{ ...s, ...(doc.approximate ? { start: origin + doc.words[s.from].t0, end: origin + doc.words[s.to - 1].t1 } : {}), text }] : []
  })
  return (vtt ? 'WEBVTT\n\n' : '') + cues.map((s, i) => `${i + 1}\n${stamp(s.start, vtt)} --> ${stamp(s.end, vtt)}\n${s.text}\n`).join('\n')
}

export function parseSrt(text: string, origin = 0, previous?: SubtitleDoc): SubtitleDoc {
  const words: SubtitleDoc['words'] = [], breaks: number[] = []
  let last = -Infinity
  const time = (s: string) => { const [h, m, sec] = s.replace(',', '.').split(':').map(Number); return h * 3600 + m * 60 + sec }
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r/g, '').trim().split(/\n\s*\n/)) {
    const lines = block.trim().split('\n')
    if (/^\d+$/.test(lines[0])) lines.shift()
    const match = lines.shift()?.match(/^(\d{2,}:\d{2}:\d{2}[,.]\d{3})\s+-->\s+(\d{2,}:\d{2}:\d{2}[,.]\d{3})$/)
    if (!match) throw new Error('Не удалось прочитать SRT: проверь время и пустые строки между фразами.')
    const a = time(match[1]) - origin, b = time(match[2]) - origin
    const texts = tokens(lines.join(' ').replace(/<[^>]*>/g, ''))
    if (a < -0.001 || b <= a || a < last || !texts.length) throw new Error('SRT: фразы должны идти по времени, после начала папки, без пустого текста.')
    breaks.push(words.length)
    const weights = texts.map(t => Math.max(1, Array.from(t).length)), total = weights.reduce((a, b) => a + b, 0)
    let cursor = 0
    texts.forEach((text, i) => { const t0 = a + (b - a) * cursor / total; cursor += weights[i]; words.push({ id: newWordId(), text, t0, t1: a + (b - a) * cursor / total, conf: 1 }) })
    last = a
  }
  if (!words.length) throw new Error('В SRT нет фраз.')
  return { lang: previous?.lang ?? 'ru', model: 'srt', words, breaks, source: previous?.source ?? { clipIds: [], tracks: [] }, approximate: true, ...(previous?.display ? { display: previous.display } : {}) }
}

export function downloadSubtitles(doc: SubtitleDoc, origin: number, fps: number, vtt = false) {
  const blob = new Blob([subtitleFile(doc, origin, fps, vtt)], { type: vtt ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8' })
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = `Субтитры.${vtt ? 'vtt' : 'srt'}`; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
