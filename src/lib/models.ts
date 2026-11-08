export type ModelId = 'ben2' | 'birefnet-lite' | 'modnet'

export type ModelInputSize =
  | { kind: 'fixed'; width: number; height: number }
  | { kind: 'shortest-edge'; edge: number; divisor: number }

export interface ModelDef {
  id: ModelId
  repo: string
  /** путь к .onnx внутри репозитория */
  file: string
  name: string
  tagline: string
  dtype: 'fp16' | 'fp32'
  sizeMB: number
  input: ModelInputSize
  mean: [number, number, number]
  std: [number, number, number]
  subjects: 'any' | 'people'
  /**
   * Раскладка тензоров в WebGPU-EP. NHWC быстрее, но у onnxruntime-web 1.31 в ней баг на части операций
   * (MODNet выдаёт «рваную» маску) — для таких моделей принудительно NCHW.
   */
  layout: 'NHWC' | 'NCHW'
  speed: 1 | 2 | 3 | 4 // 1 = самая быстрая
  quality: 1 | 2 | 3 | 4 // 4 = самая качественная
}

const IMAGENET_MEAN: [number, number, number] = [0.485, 0.456, 0.406]
const IMAGENET_STD: [number, number, number] = [0.229, 0.224, 0.225]

export const MODELS: Record<ModelId, ModelDef> = {
  ben2: {
    id: 'ben2',
    repo: 'onnx-community/BEN2-ONNX',
    file: 'onnx/model_fp16.onnx',
    name: 'BEN2',
    tagline: 'Лучшая детализация волос и полупрозрачных краёв. Люди и объекты.',
    dtype: 'fp16',
    sizeMB: 219,
    input: { kind: 'fixed', width: 1024, height: 1024 },
    mean: IMAGENET_MEAN,
    std: IMAGENET_STD,
    subjects: 'any',
    layout: 'NHWC',
    speed: 2,
    quality: 4,
  },
  'birefnet-lite': {
    id: 'birefnet-lite',
    // Экспорт с переписанным графом (Split-деревья, GatherND→Gather), чтобы 1024 работал на WebGPU.
    // Веса не изменены, MIT. https://huggingface.co/jiabins0303/birefnet-lite-1024-webgpu
    repo: 'jiabins0303/birefnet-lite-1024-webgpu',
    file: 'onnx/model_fp16.onnx',
    name: 'BiRefNet Lite',
    tagline: 'Самый плотный и чёткий контур: предметы, животные, одежда. Чуть медленнее BEN2.',
    dtype: 'fp16',
    sizeMB: 115,
    input: { kind: 'fixed', width: 1024, height: 1024 },
    mean: IMAGENET_MEAN,
    std: IMAGENET_STD,
    subjects: 'any',
    layout: 'NHWC',
    speed: 2,
    quality: 4,
  },
  modnet: {
    id: 'modnet',
    repo: 'Xenova/modnet',
    file: 'onnx/model.onnx',
    name: 'MODNet',
    tagline: 'Очень быстрая, только люди. Для черновика и проверки идеи.',
    dtype: 'fp32',
    sizeMB: 26,
    input: { kind: 'shortest-edge', edge: 512, divisor: 32 },
    mean: [0.5, 0.5, 0.5],
    std: [0.5, 0.5, 0.5],
    subjects: 'people',
    layout: 'NCHW',
    speed: 1,
    quality: 2,
  },
}

export const MODEL_ORDER: ModelId[] = ['ben2', 'birefnet-lite', 'modnet']

/** Размер входа сети для кадра заданного размера. */
export function modelInputSize(def: ModelDef, frameW: number, frameH: number) {
  if (def.input.kind === 'fixed') return { width: def.input.width, height: def.input.height }
  const { edge, divisor } = def.input
  const scale = edge / Math.min(frameW, frameH)
  const round = (v: number) => Math.max(divisor, Math.round((v * scale) / divisor) * divisor)
  return { width: round(frameW), height: round(frameH) }
}
