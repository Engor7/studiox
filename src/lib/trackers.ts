/**
 * Трекеры объектов: SAM 2.1 с памятью (memory encoder + memory attention + указатели объекта),
 * экспортированный в ONNX для WebGPU. Графы — от Diffusion Studio (Apache-2.0), ревизии закреплены.
 */
export type TrackerId = 'fast' | 'precise'

export interface TrackerDef {
  id: TrackerId
  name: string
  model: string
  tagline: string
  /** Базовый URL репозитория на закреплённой ревизии */
  base: string
  imageSize: number
  sizeMB: number
}

export const TRACKER_FILES = [
  'constants.json',
  'onnx/vision_encoder.onnx',
  'onnx/mask_decoder.onnx',
  'onnx/memory_encoder.onnx',
  'onnx/memory_attention.onnx',
  'onnx/pointer_tpos.onnx',
] as const

export const TRACKERS: Record<TrackerId, TrackerDef> = {
  precise: {
    id: 'precise',
    name: 'Точно',
    model: 'SAM 2.1 Small · 1024',
    tagline: 'Надёжно держит объект за другими людьми и при быстром движении. ~0,4 с на кадр.',
    base: 'https://huggingface.co/diffusionstudio/sam2.1-small-video-onnx-fp16/resolve/927ecec6e6ae2727d0af7720eefdb07f2efe4689',
    imageSize: 1024,
    sizeMB: 112,
  },
  fast: {
    id: 'fast',
    name: 'Быстро',
    model: 'SAM 2.1 Tiny · 512',
    tagline: 'В 4 раза быстрее, но грубее на мелких и далёких объектах. ~0,1 с на кадр.',
    base: 'https://huggingface.co/diffusionstudio/sam2.1-tiny-video-onnx-fp16/resolve/66673b5db39371b7dd7847f4d3bc0d4f4179b79e',
    imageSize: 512,
    sizeMB: 83,
  },
}

export const TRACKER_ORDER: TrackerId[] = ['precise', 'fast']
