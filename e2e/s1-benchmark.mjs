// S1: замер распознавания в настоящем Chrome на WebGPU — те же фикстуры и меры, что e2e/s1-reference.py.
// node e2e/s1-benchmark.mjs [ru|en] — печатает таблицу и пишет e2e/out/s1-benchmark.json
import fs from 'node:fs'
import path from 'node:path'
import { FIX, OUT, open } from './lib.mjs'

const DIR = path.join(FIX, 'speech')
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'speech.json'), 'utf8'))
const langs = process.argv.slice(2).filter((a) => ['ru', 'en'].includes(a))
const app = await open({ viewport: { width: 1200, height: 800 } })
const { page, errors } = app
await page.route('**/__speech/**', (route) => route.fulfill({ path: path.join(DIR, decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop())), contentType: 'audio/wav' }))
await page.waitForFunction(() => !!window.__speech)

const norm = (t) => t.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean)
function dist(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}
/** Совпавшие по тексту слова по порядку (LCS): пары [распознанное, эталон]. */
function pairs(a, b) {
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1])
  const out = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out.push([i++, j++])
    else if (d[i + 1][j] >= d[i][j + 1]) i++
    else j++
  }
  return out
}
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return NaN
  const k = p * (s.length - 1)
  return s[Math.floor(k)] + (s[Math.ceil(k)] - s[Math.floor(k)]) * (k - Math.floor(k))
}

/** Перезагрузка страницы посреди замера (правка исходника рядом) повторяет этот файл, а не валит весь замер. */
async function run(file, lang, retry = true) {
  try {
    return await once(file, lang)
  } catch (e) {
    if (!retry || !String(e).includes('Execution context was destroyed')) throw e
    await page.waitForFunction(() => !!window.__speech)
    return run(file, lang, false)
  }
}

async function once(file, lang) {
  return page.evaluate(async ({ file, lang }) => {
    const blob = await (await fetch(`/__speech/${encodeURIComponent(file)}`)).blob()
    const f = new File([blob], file, { type: 'audio/wav' })
    const dur = blob.size / 32000
    const stages = {}
    const t = performance.now()
    const r = await window.__speech.recognize([{ file: f, from: 0, to: dur, offset: 0, speed: 1 }], lang, (p) => { stages[p.stage] ??= performance.now() - t })
    return { ...r, wall: (performance.now() - t) / 1000, stages, dur }
  }, { file, lang })
}

const report = {}
for (const lang of langs.length ? langs : ['ru', 'en']) {
  const m = meta[lang]
  const r = {}
  const cold = await run(m.words.file, lang)
  r.cold = { wall: +cold.wall.toFixed(1), stages: cold.stages }
  const confs = []
  let speechSec = 0
  let wallSec = 0
  for (const key of ['file', 'music']) {
    let errs = 0
    let total = 0
    for (const item of m.fleurs) {
      if (!item[key]) continue
      const out = await run(item[key], lang)
      speechSec += out.dur
      wallSec += out.wall
      const hyp = norm(out.words.map((w) => w.text).join(' '))
      const ref = norm(item.text)
      errs += dist(hyp, ref)
      total += ref.length
      // Уверенность слова против того, совпало ли оно с эталоном: по этому выбирается порог «проверь это слово»
      const hw = out.words.map((w) => ({ t: norm(w.text).join(' '), conf: w.conf }))
      const good = new Set(pairs(hw.map((w) => w.t), ref).map(([i]) => i))
      hw.forEach((w, i) => confs.push([w.conf, good.has(i)]))
    }
    r[key === 'file' ? 'wer' : 'wer_music'] = +((100 * errs) / total).toFixed(2)
  }
  r.perMinuteFleurs = +((wallSec / speechSec) * 60).toFixed(2)
  r.doubt = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9].map((th) => {
    const flagged = confs.filter(([c]) => c < th)
    const bad = confs.filter(([, g]) => !g)
    return { th, wrongFlagged: +(flagged.filter(([, g]) => !g).length / Math.max(1, bad.length)).toFixed(2), rightFlagged: +(flagged.filter(([, g]) => g).length / Math.max(1, confs.length - bad.length)).toFixed(3) }
  })
  for (const fx of ['words', 'tight']) {
    const out = await run(m[fx].file, lang)
    const truth = m[fx].words
    const pp = pairs(out.words.map((w) => norm(w.text).join(' ')), truth.map((w) => norm(w.text).join(' ')))
    const e = pp.map(([i, j]) => (out.words[i].t0 - truth[j].t0) * 1000)
    r[fx] = { median: +pct(e.map(Math.abs), 0.5).toFixed(1), p95: +pct(e.map(Math.abs), 0.95).toFixed(1), bias: +pct(e, 0.5).toFixed(1), matched: +(pp.length / truth.length).toFixed(3) }
  }
  for (const key of ['file', 'music']) {
    const out = await run(m.long[key], lang)
    const inGaps = out.words.filter((w) => m.long.gaps.some((g) => w.t0 > g.t0 + 0.15 && w.t0 < g.t1 - 0.15)).map((w) => w.text)
    r[key === 'file' ? 'long' : 'long_music'] = { words: out.words.length, inGaps, perMinute: +((out.wall / out.dur) * 60).toFixed(2), text: out.words.map((w) => w.text).join(' ').slice(0, 300) }
  }
  r.model = cold.model
  report[lang] = r
  console.log(lang, JSON.stringify(r))
}
report.errors = errors
fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 's1-benchmark.json'), JSON.stringify(report, null, 1))
console.log('ошибок в консоли:', errors.length, errors.slice(0, 3))
await app.close()
