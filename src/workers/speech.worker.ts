/// Воркер субтитров: звук клипов → куски речи → слова со временем. Модели держит загруженными между запусками.
/// Язык «Авто»: первые куски слушает GigaAM; если она пишет латиницей — речь английская, дальше Parakeet.
import * as ort from 'onnxruntime-web/webgpu'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import { ModelFileError } from './fetchModel'
import { decodeSpeech, energyDb, offsetOf, onsetOf, SR } from './speechAudio'
import { Aligner, Gigaam, Parakeet, speechChunks, Vad, type Chunk, type RawWord } from './speechModels'
import { MODEL_PACKS, type ModelPack } from '../lib/modelFiles'

ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href, mjs: new URL(ortMjsUrl, self.location.href).href }
ort.env.logLevel = 'error'

export type SpeechLang = 'auto' | 'ru' | 'en'

/** Кусок файла [from, to) с; offset — где этот кусок начинается во времени папки, speed — с какой скоростью он там играет. */
export interface SpeechPart {
  file: File
  from: number
  to: number
  offset: number
  speed: number
}

export type SpeechRequest =
  | { type: 'run'; id: number; lang: SpeechLang; parts: SpeechPart[] }
  /** Громкость и вероятность речи кусков файлов подряд (составной клип — по частям) — для поиска пауз (vad: false — только громкость, без сети) */
  | { type: 'levels'; id: number; parts: SpeechPart[]; vad: boolean }
  | { type: 'cancel'; id: number }

export type SpeechStage = 'audio' | 'load' | 'detect' | 'recognize'

export type SpeechResponse =
  /** done/total: секунды речи (recognize), байты (load) или части (audio) */
  | { type: 'progress'; id: number; stage: SpeechStage; done: number; total: number; lang?: 'ru' | 'en' }
  | { type: 'result'; id: number; lang: 'ru' | 'en'; model: string; words: RawWord[]; speech: number; seconds: number }
  /** energy — дБ на LEVEL_MS, probs — вероятность речи на 32 мс (null без сети) */
  | { type: 'levels'; id: number; energy: Float32Array; probs: Float32Array | null }
  | { type: 'error'; id: number; message: string; pack?: ModelPack; state?: 'missing' | 'corrupt' }
  | { type: 'canceled'; id: number }

const scope = self as unknown as { postMessage(msg: SpeechResponse): void; onmessage: ((e: MessageEvent<SpeechRequest>) => void) | null }
const post = (m: SpeechResponse) => scope.postMessage(m)

let current = -1
const models: { vad?: Promise<Vad>; ru?: Promise<Gigaam>; en?: Promise<Parakeet>; align?: Promise<Aligner> } = {}

/** Загрузка моделей с общим ходом по байтам всех нужных файлов. */
function loader(id: number, packs: ModelPack[]) {
  const total = packs.reduce((a, p) => a + MODEL_PACKS[p].files.reduce((b, f) => b + f.size, 0), 0)
  const got = new Map<string, number>()
  return (name: string) => (loaded: number) => {
    got.set(name, loaded)
    post({ type: 'progress', id, stage: 'load', done: [...got.values()].reduce((a, b) => a + b, 0), total })
  }
}

const need = (lang: 'ru' | 'en'): ModelPack[] => (lang === 'ru' ? ['speech-ru'] : ['speech-en', 'speech-align'])

async function load<K extends 'ru' | 'en' | 'align'>(key: K, p: (name: string) => (l: number) => void) {
  const make = { ru: () => Gigaam.load((n) => p(`ru/${n}`)), en: () => Parakeet.load((n) => p(`en/${n}`)), align: () => Aligner.load((n) => p(`align/${n}`)) }[key]
  models[key] ??= make() as never
  try {
    return (await models[key]) as Awaited<NonNullable<(typeof models)[K]>>
  } catch (e) {
    models[key] = undefined
    throw e
  }
}

const latinShare = (words: RawWord[]) => {
  const s = words.map((w) => w.text).join('')
  const lat = (s.match(/[A-Za-z]/g) ?? []).length
  const cyr = (s.match(/[А-Яа-яЁё]/g) ?? []).length
  return lat / Math.max(1, lat + cyr)
}

async function run(req: Extract<SpeechRequest, { type: 'run' }>) {
  const { id } = req
  const cancelled = () => current !== id
  const t0 = performance.now()
  post({ type: 'progress', id, stage: 'audio', done: 0, total: req.parts.length })
  const audio: Float32Array[] = []
  for (const [i, p] of req.parts.entries()) {
    audio.push(await decodeSpeech(p.file, p.from, p.to, cancelled))
    if (cancelled()) return post({ type: 'canceled', id })
    post({ type: 'progress', id, stage: 'audio', done: i + 1, total: req.parts.length })
  }
  models.vad ??= Vad.load(() => {})
  const vad = await models.vad
  const chunks: (Chunk & { part: number })[] = []
  for (const [i, x] of audio.entries()) {
    const e = energyDb(x)
    let found = speechChunks(await vad.probs(x), e, x.length / SR)
    // Детектор не услышал речь, а звук есть (речь тихая или под громкой музыкой): слушает сама модель, кусками до 20 с
    if (!found.length && e.some((v) => v > -45)) found = speechChunks(new Float32Array(Math.floor(x.length / 512)).fill(1), e, x.length / SR)
    for (const c of found) chunks.push({ ...c, part: i })
    if (cancelled()) return post({ type: 'canceled', id })
  }
  const speech = chunks.reduce((s, c) => s + c.b - c.a, 0)

  /** Слова куска во времени папки. Время начала уточняется по громкости уже после отбора по стыку. */
  async function hear(c: Chunk & { part: number }, asr: Gigaam | Parakeet, align: Aligner | null): Promise<RawWord[] | null> {
    const cut = (from: number) => audio[c.part].subarray(Math.floor(from * SR), Math.ceil(c.b * SR))
    let at = c.a
    let x = cut(at)
    let got = await asr.recognize(x, cancelled)
    // Трансдьюсер изредка молчит на целом куске, если тот начался неудачно (у Parakeet так и на эталоне в Python):
    // тот же кусок с началом на 0,6 с раньше слышится нормально
    if (!got.length && c.b - c.a > 2 && c.a > 0) {
      at = Math.max(0, c.a - 0.6)
      x = cut(at)
      got = await asr.recognize(x, cancelled)
    }
    if (cancelled()) return null
    // Выравнивание — по всем словам куска и только потом отбор по стыку: лишняя речь на краях сбила бы путь букв
    if (align) got = await align.refine(x, got)
    const e = energyDb(x)
    // Слушаем файл на его скорости, а время слов — уже на скорости слоя
    const { offset, speed } = req.parts[c.part], time = (s: number) => offset + (at + s) / speed
    const kept = got.filter((w) => at + w.t0 >= c.lo && at + w.t0 < c.hi)
    const starts = kept.map((w) => onsetOf(e, w.t0))
    return kept.map((w, i) => {
      const end = offsetOf(e, starts[i], w.t1, starts[i + 1] ?? x.length / SR)
      return { ...w, t0: time(starts[i]), t1: time(Math.max(starts[i] + 0.02, end)) }
    })
  }

  let lang: 'ru' | 'en' = req.lang === 'en' ? 'en' : 'ru'
  const early = new Map<number, RawWord[]>()
  if (req.lang === 'auto' && chunks.length) {
    // Определение языка: русская модель на первых ~8 с речи. Её же слова пойдут в результат, если речь русская
    const ru = await load('ru', loader(id, need('ru')))
    let heard = 0
    for (const [i, c] of chunks.entries()) {
      if (heard >= 8) break
      post({ type: 'progress', id, stage: 'detect', done: heard, total: Math.min(8, speech) })
      const got = await hear(c, ru, null)
      if (!got) return post({ type: 'canceled', id })
      early.set(i, got)
      heard += c.b - c.a
    }
    lang = latinShare([...early.values()].flat()) > 0.5 ? 'en' : 'ru'
    if (lang === 'en') early.clear()
  }
  const p = loader(id, need(lang))
  const asr = lang === 'ru' ? await load('ru', p) : await load('en', p)
  const align = lang === 'en' ? await load('align', p) : null
  if (cancelled()) return post({ type: 'canceled', id })

  const words: RawWord[] = []
  let done = 0
  for (const [i, c] of chunks.entries()) {
    post({ type: 'progress', id, stage: 'recognize', done, total: speech, lang })
    const got = early.get(i) ?? (await hear(c, asr, align))
    if (!got) return post({ type: 'canceled', id })
    words.push(...got)
    done += c.b - c.a
  }
  words.sort((a, b) => a.t0 - b.t0)
  post({ type: 'progress', id, stage: 'recognize', done: speech, total: speech, lang })
  post({ type: 'result', id, lang, model: asr.id + (align ? ' + wav2vec2' : ''), words, speech, seconds: (performance.now() - t0) / 1000 })
}

// Тот же шаг — LEVEL_STEP в lib/speech.ts
const LEVEL_MS = 5

/**
 * Звук кусков → громкость и вероятность речи. Куски ложатся каждый на своё место (offset), между ними тишина.
 * Стадии хода: чтение звука, затем детектор (done/total — окна 32 мс).
 */
async function levels(req: Extract<SpeechRequest, { type: 'levels' }>) {
  const { id, parts } = req
  const cancelled = () => current !== id
  post({ type: 'progress', id, stage: 'audio', done: 0, total: parts.length })
  const got: Float32Array[] = []
  for (const [i, p] of parts.entries()) {
    got.push(await decodeSpeech(p.file, p.from, p.to, cancelled))
    if (cancelled()) return post({ type: 'canceled', id })
    post({ type: 'progress', id, stage: 'audio', done: i + 1, total: parts.length })
  }
  if (parts.some((p) => p.speed !== 1)) return scaledLevels(req, got, cancelled)
  let x = got[0] ?? new Float32Array(0)
  if (parts.length > 1 || parts[0]?.offset) {
    const at = parts.map((p) => Math.round(p.offset * SR))
    x = new Float32Array(Math.max(0, ...got.map((g, i) => at[i] + g.length)))
    for (const [i, g] of got.entries()) x.set(g, at[i])
  }
  // Шаг 5 мс: край паузы точнее полукадра
  const energy = energyDb(x, LEVEL_MS)
  let probs: Float32Array | null = null
  if (req.vad) {
    models.vad ??= Vad.load(() => {})
    const vad = await models.vad
    probs = await vad.probs(x, (done, total) => {
      if (cancelled()) return false
      post({ type: 'progress', id, stage: 'detect', done, total })
    })
    if (cancelled()) return post({ type: 'canceled', id })
  }
  ;(scope as unknown as Worker).postMessage({ type: 'levels', id, energy, probs } satisfies SpeechResponse, [energy.buffer, ...(probs ? [probs.buffer] : [])])
}

/** Части на другой скорости: каждая слушается как в файле (детектор не знает ускоренной речи), шкала сжимается после. */
async function scaledLevels({ id, parts, vad: withVad }: Extract<SpeechRequest, { type: 'levels' }>, got: Float32Array[], cancelled: () => boolean) {
  const length = Math.max(0, ...got.map((g, i) => parts[i].offset + g.length / SR / parts[i].speed))
  /** Отсчёты части с шагом step — на общую шкалу: громче или увереннее всего, что попало в отсчёт */
  const place = (all: Float32Array, own: Float32Array, p: SpeechPart, step: number) => {
    const first = Math.max(0, Math.round(p.offset / step)), n = Math.round(own.length / p.speed)
    for (let j = 0; j < n && first + j < all.length; j++) {
      const a = Math.min(own.length - 1, Math.floor(j * p.speed)), b = Math.min(own.length, Math.max(a + 1, Math.floor((j + 1) * p.speed)))
      let v = own[a]
      for (let i = a + 1; i < b; i++) v = Math.max(v, own[i])
      all[first + j] = v
    }
  }
  const step = LEVEL_MS / 1000, win = 512 / SR
  // Тишина между частями — как у нулевого звука в energyDb
  const energy = new Float32Array(Math.floor(length / step)).fill(-100)
  for (const [i, g] of got.entries()) place(energy, energyDb(g, LEVEL_MS), parts[i], step)
  let probs: Float32Array | null = null
  if (withVad) {
    models.vad ??= Vad.load(() => {})
    const vad = await models.vad
    probs = new Float32Array(Math.ceil(length / win))
    const total = got.reduce((n, g) => n + Math.ceil(g.length / 512), 0)
    let before = 0
    for (const [i, g] of got.entries()) {
      const own = await vad.probs(g, (done) => {
        if (cancelled()) return false
        post({ type: 'progress', id, stage: 'detect', done: before + done, total })
      })
      if (cancelled()) return post({ type: 'canceled', id })
      before += Math.ceil(g.length / 512)
      place(probs, own, parts[i], win)
    }
  }
  ;(scope as unknown as Worker).postMessage({ type: 'levels', id, energy, probs } satisfies SpeechResponse, [energy.buffer, ...(probs ? [probs.buffer] : [])])
}

scope.onmessage = (e) => {
  const msg = e.data
  if (msg.type === 'cancel') {
    if (current === msg.id) current = -1
    return
  }
  current = msg.id
  ;(msg.type === 'levels' ? levels(msg) : run(msg)).catch((err: unknown) => {
    if (err instanceof ModelFileError) post({ type: 'error', id: msg.id, message: err.message, pack: err.pack, state: err.state })
    else post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) })
  })
}
