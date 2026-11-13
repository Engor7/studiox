/// Файлы нейросетей читаются только из папки программы `/models/`: ни сети, ни кэша браузера.
import { MODEL_PACKS, type ModelFile, type ModelPack } from '../lib/modelFiles'

/** Файла нет или он не той длины: окно выреза предлагает установить модель вместо сбоя. */
export class ModelFileError extends Error {
  readonly pack: ModelPack
  readonly state: 'missing' | 'corrupt'
  constructor(pack: ModelPack, state: 'missing' | 'corrupt') {
    const name = MODEL_PACKS[pack].name
    super(state === 'missing' ? `Модель ${name} не установлена` : `Файл модели ${name} повреждён — переустанови`)
    this.pack = pack
    this.state = state
  }
}

/** Читает файл модели с прогрессом. Длина сверяется со списком: обрезанный файл не доходит до ORT. */
export async function loadModelFile(file: ModelFile, onProgress: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const pack = file.path.slice(0, file.path.indexOf('/')) as ModelPack
  const res = await fetch(`/models/${file.path}`, { cache: 'no-store' })
  if (res.status === 404) throw new ModelFileError(pack, 'missing')
  if (!res.ok || !res.body) throw new Error(`Не удалось прочитать файл модели (HTTP ${res.status})`)
  const corrupt = () => new ModelFileError(pack, 'corrupt')
  if (Number(res.headers.get('content-length')) !== file.size) {
    void res.body.cancel()
    throw corrupt()
  }
  const buf = new Uint8Array(file.size)
  const reader = res.body.getReader()
  let received = 0
  let lastReport = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (received + value.length > file.size) {
      void reader.cancel()
      throw corrupt()
    }
    buf.set(value, received)
    received += value.length
    const now = performance.now()
    if (now - lastReport > 120) {
      lastReport = now
      onProgress(received, file.size)
    }
  }
  if (received !== file.size) throw corrupt()
  onProgress(received, received)
  return buf
}

let webgpuReady: Promise<boolean> | null = null

export function hasWebGPU() {
  webgpuReady ??= (async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(o?: object): Promise<unknown> } }).gpu
    if (!gpu) return false
    try {
      return !!(await gpu.requestAdapter({ powerPreference: 'high-performance' }))
    } catch {
      return false
    }
  })()
  return webgpuReady
}
