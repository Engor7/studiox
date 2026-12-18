/// Картинка с диска или из буфера. Проект хранит только то, что Chrome откроет и после перезагрузки, поэтому TIFF становится PNG сразу.

const isTiff = async (f: File) => ['II*\0', 'MM\0*'].includes(String.fromCharCode(...new Uint8Array(await f.slice(0, 4).arrayBuffer())))

async function tiffToPng(f: File) {
  const worker = new Worker(new URL('../workers/tiff.worker.ts', import.meta.url), { type: 'module' })
  try {
    const png = await new Promise<Blob | null>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<Blob | null>) => resolve(e.data)
      worker.onerror = reject
      worker.postMessage(f)
    })
    if (!png) throw new Error('tiff')
    return new File([png], `${f.name.replace(/\.tiff?$/i, '')}.png`, { type: 'image/png', lastModified: f.lastModified })
  } finally {
    worker.terminate()
  }
}

export async function openImage(f: File): Promise<{ file: File; bitmap: ImageBitmap }> {
  try {
    const file = await isTiff(f) ? await tiffToPng(f) : f
    return { file, bitmap: await createImageBitmap(file) }
  } catch {
    throw new Error('не открывается, нужен PNG')
  }
}
