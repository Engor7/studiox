/// Распознавание речи для субтитров: один воркер, одна задача за раз; новая отменяет прежнюю.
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
let active: { id: number; resolve: (r: SpeechResult | null) => void; reject: (e: Error) => void; progress: (p: SpeechProgress) => void } | null = null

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
    if (m.type === 'result') job.resolve({ lang: m.lang, model: m.model, words: m.words, speech: m.speech, seconds: m.seconds })
    else if (m.type === 'canceled') job.resolve(null)
    else {
      if (m.pack && m.state) markModel(m.pack, m.state)
      job.reject(Object.assign(new Error(m.message), { pack: m.pack }))
    }
  }
  return worker
}

/** Слова со временем во времени папки. null — отменено. */
export function recognize(parts: SpeechPart[], lang: SpeechLang, progress: (p: SpeechProgress) => void): Promise<SpeechResult | null> {
  cancelRecognition()
  const id = ++seq
  const w = ensure()
  return new Promise((resolve, reject) => {
    active = { id, resolve, reject, progress }
    w.postMessage({ type: 'run', id, lang, parts } satisfies SpeechRequest)
  })
}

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
