/// Распознавание речи для субтитров и поиск пауз: один воркер, одна задача за раз; новая отменяет прежнюю.
import { markModel } from './modelStore'
import type { SpeechLang, SpeechPart, SpeechRequest, SpeechResponse, SpeechStage } from '../workers/speech.worker'
import type { RawWord } from '../workers/speechModels'

export type { SpeechLang, SpeechPart, SpeechStage }

export interface SpeechProgress {
  stage: SpeechStage
  done: number
  total: number
  lang?: 'ru' | 'en'
}

export interface SpeechResult {
  lang: 'ru' | 'en'
  model: string
  words: RawWord[]
  /** секунд речи и секунд работы */
  speech: number
  seconds: number
}

let worker: Worker | null = null
let seq = 0
/** Громкость и вероятность речи куска звука: для поиска пауз */
/** Шаг громкости в SoundLevels, с (LEVEL_MS воркера) */
export const LEVEL_STEP = 0.005
/** Шаг вероятности речи, с: окно Silero 512 отсчётов на 16 кГц */
export const VAD_STEP = 0.032

export interface SoundLevels {
  /** дБ на каждые LEVEL_STEP с */
  energy: Float32Array
  /** вероятность речи на 32 мс; null — искали только по громкости */
  probs: Float32Array | null
}

let active: { id: number; resolve: (r: unknown) => void; reject: (e: Error) => void; progress: (p: SpeechProgress) => void } | null = null

function ensure() {
  if (worker) return worker
  worker = new Worker(new URL('../workers/speech.worker.ts', import.meta.url), { type: 'module' })
  // Воркер упал целиком (не загрузился, кончилась память видеокарты): задача не должна висеть, следующий запуск — с новым воркером
  worker.onerror = (e) => {
    e.preventDefault()
    const job = active
    active = null
    worker?.terminate()
    worker = null
    job?.reject(new Error(`Распознавание прервалось: ${e.message || 'ошибка воркера'}`))
  }
  worker.onmessage = (e: MessageEvent<SpeechResponse>) => {
    const m = e.data
    if (!active || m.id !== active.id) return
    const job = active
    if (m.type === 'progress') return job.progress({ stage: m.stage, done: m.done, total: m.total, lang: m.lang })
    active = null
    const done = job.resolve
    if (m.type === 'result') done({ lang: m.lang, model: m.model, words: m.words, speech: m.speech, seconds: m.seconds } satisfies SpeechResult)
    else if (m.type === 'levels') done({ energy: m.energy, probs: m.probs } satisfies SoundLevels)
    else if (m.type === 'canceled') done(null)
    else {
      if (m.pack && m.state) markModel(m.pack, m.state)
      job.reject(Object.assign(new Error(m.message), { pack: m.pack }))
    }
  }
  return worker
}

/** Одна задача воркеру; прежняя отменяется. */
function job<T>(make: (id: number) => SpeechRequest, progress: (p: SpeechProgress) => void): Promise<T | null> {
  cancelRecognition()
  const id = ++seq
  const w = ensure()
  return new Promise((resolve, reject) => {
    active = { id, resolve: resolve as (r: unknown) => void, reject, progress }
    w.postMessage(make(id))
  })
}

/** Сколько раз запускалось распознавание: проверки убеждаются, что готовые слова берутся без него */
export const speechStats = { runs: 0 }

/** Слова со временем во времени папки. null — отменено. */
export function recognize(parts: SpeechPart[], lang: SpeechLang, progress: (p: SpeechProgress) => void) {
  speechStats.runs++
  return job<SpeechResult>((id) => ({ type: 'run', id, lang, parts }), progress)
}

/** Громкость (и вероятность речи, если vad) кусков файлов, каждый на своём месте (offset). null — отменено. */
export const soundLevels = (parts: SpeechPart[], vad: boolean, progress: (p: SpeechProgress) => void) =>
  job<SoundLevels>((id) => ({ type: 'levels', id, parts, vad }), progress)

export function cancelRecognition() {
  if (!active || !worker) return
  const job = active
  worker.postMessage({ type: 'cancel', id: job.id } satisfies SpeechRequest)
  active = null
  job.resolve(null)
}

/** Нейросети речи держат память: воркер жив и сейчас ничего не распознаёт. */
export const speechIdle = () => !!worker && !active

/** Выгрузить нейросети речи из памяти. Следующее распознавание загрузит их заново. */
export function unloadSpeech() {
  if (!speechIdle()) return
  worker!.terminate()
  worker = null
}
