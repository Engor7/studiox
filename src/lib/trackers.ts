/**
 * Трекеры объектов: SAM 2.1 с памятью (memory encoder + memory attention + указатели объекта),
 * экспортированный в ONNX для WebGPU. Графы — от Diffusion Studio (Apache-2.0), файлы — в `modelFiles.ts`.
 */
import type { ModelPack } from './modelFiles'

export type TrackerId = 'fast' | 'precise'

export interface TrackerDef {
  id: TrackerId
  name: string
  model: string
  tagline: string
  /** папка в `public/models/` */
  pack: ModelPack
  imageSize: number
}

export const TRACKER_FILES = [
  'constants.json',
  'vision_encoder.onnx',
  'mask_decoder.onnx',
  'memory_encoder.onnx',
  'memory_attention.onnx',
  'pointer_tpos.onnx',
] as const

export const TRACKERS: Record<TrackerId, TrackerDef> = {
  precise: {
    id: 'precise',
    name: 'Точно',
    model: 'SAM 2.1 Small · 1024',
    tagline: 'Надёжно держит объект за другими людьми и при быстром движении. ~0,4 с на кадр.',
    pack: 'sam2.1-small',
    imageSize: 1024,
  },
  fast: {
    id: 'fast',
    name: 'Быстро',
    model: 'SAM 2.1 Tiny · 512',
    tagline: 'В 4 раза быстрее, но грубее на мелких и далёких объектах. ~0,1 с на кадр.',
    pack: 'sam2.1-tiny',
    imageSize: 512,
  },
}

export const TRACKER_ORDER: TrackerId[] = ['precise', 'fast']
