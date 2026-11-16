import type { ModelId } from '../lib/models'
import type { ModelPack } from '../lib/modelFiles'
import type { TrackerId } from '../lib/trackers'
import type { Keyframe, MaskPixels, SubjectKind, PromptPoint, PromptBox } from '../lib/types'
import type { CutRegion } from '../lib/cutRegion'

export interface SelectionMask {
  pixels: Uint8Array
  logits: Float32Array
  score: number
  area: number
  confidence?: Uint8Array
  primary?: boolean
}

/** То, что воркеру нужно знать об объекте. */
export interface SubjectSpec {
  id: string
  assetId: string
  kind: SubjectKind
  start: number
  end: number
  anchor: number
  keyframes: Keyframe[]
  edge: number
}

export interface VideoSpec {
  kind: 'video' | 'image'
  assetId: string
  file: File
  frameTimes: Float64Array
  width: number
  height: number
  maskW: number
  maskH: number
}

export type ModelKind = 'tracker' | 'matting'

export type WorkerRequest =
  | { type: 'open'; video: VideoSpec }
  | { type: 'close'; assetId: string }
  | { type: 'warmup'; tracker: TrackerId }
  | { type: 'select'; reqId: number; assetId: string; frame: number; point: PromptPoint | null; prior: Float32Array | null; context: PromptPoint[]; box?: PromptBox }
  | { type: 'correct'; reqId: number; assetId: string; frame: number; previous: MaskPixels; points: PromptPoint[] }
  | { type: 'region'; reqId: number; assetId: string; frame: number; region: CutRegion }
  /** Маска на одном кадре по подсказкам ключевого кадра — мгновенный предпросмотр. */
  | { type: 'predict'; reqId: number; tracker: TrackerId; subject: SubjectSpec; frame: number }
  /** Отслеживание: вперёд от fwdFrom до конца отрезка и назад от bwdFrom до начала. */
  | { type: 'track'; jobId: number; tracker: TrackerId; subject: SubjectSpec; fwdFrom: number | null; bwdFrom: number | null }
  /** Уточнение краёв сетью матирования по кропу вокруг маски трекера. */
  | { type: 'refine'; jobId: number; matting: ModelId; subject: SubjectSpec; frames: number[] }
  /** «Главный объект» — сеть матирования на весь кадр. */
  | { type: 'auto'; jobId: number; matting: ModelId; subject: SubjectSpec; frames: number[] }
  | { type: 'cancel'; jobId: number }
  | { type: 'forget'; subjectId: string }
  /**
   * Готовые маски трекера объекта (копия при разрезании слоя, возврат по отмене) — основа для уточнения краёв
   * тех кадров, где его ещё нет. data[i] — кадр frames[i] (deflate) или null.
   */
  | { type: 'seed'; subjectId: string; tracker: TrackerId; anchor: number; frames: number[]; data: (ArrayBuffer | null)[] }

export type WorkerResponse =
  | { type: 'selected'; reqId: number; masks: SelectionMask[]; width: number; height: number; ms: number }
  | { type: 'model-progress'; kind: ModelKind; name: string; loaded: number; total: number }
  | { type: 'model-ready'; kind: ModelKind; name: string; device: string }
  | {
      type: 'predicted'
      reqId: number
      subjectId: string
      frame: number
      /** deflate, Uint8 maskW×maskH; null — объект не найден */
      data: ArrayBuffer | null
      score: number
      iou: number
      ms: number
    }
  | {
      type: 'mask'
      jobId: number
      subjectId: string
      frame: number
      layer: 'coarse' | 'fine'
      /** deflate, Uint8 maskW×maskH; null — на кадре объекта нет */
      data: ArrayBuffer | null
    }
  | { type: 'progress'; jobId: number; done: number; total: number }
  | { type: 'job-start'; jobId: number; total: number }
  | { type: 'job-done'; jobId: number; cancelled: boolean }
  /** model — файла модели нет или он повреждён: окно предлагает установку, это не сбой */
  | { type: 'error'; jobId?: number; reqId?: number; message: string; model?: { pack: ModelPack; state: 'missing' | 'corrupt' } }
