const MODEL_CACHE = 'studiox-models-v1'

/** Скачивает файл модели с прогрессом; повторно берёт из Cache Storage. */
export async function fetchModel(url: string, onProgress: (loaded: number, total: number) => void): Promise<Uint8Array> {
  let cache: Cache | null = null
  try {
    cache = await caches.open(MODEL_CACHE)
    const hit = await cache.match(url)
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer())
      onProgress(buf.length, buf.length)
      return buf
    }
  } catch {
    cache = null
  }

  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Не удалось скачать модель (HTTP ${res.status})`)
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  let lastReport = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.length
    const now = performance.now()
    if (now - lastReport > 120) {
      lastReport = now
      onProgress(received, Math.max(total, received))
    }
  }
  const buf = new Uint8Array(received)
  let offset = 0
  for (const c of chunks) {
    buf.set(c, offset)
    offset += c.length
  }
  onProgress(received, received)
  if (cache) {
    cache
      .put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }))
      .catch((e: unknown) => console.warn('Не удалось сохранить модель в кэш', e))
  }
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
