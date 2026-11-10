/// Картинка без прозрачности: от этого зависят значения эффектов по умолчанию и то, как плёнка гуляет в кадре.
const opaqueImages = new WeakMap<ImageBitmap, boolean>()

/** Картинка без прозрачности: смотрим на уменьшенную копию. */
export function isOpaque(bitmap: ImageBitmap) {
  let res = opaqueImages.get(bitmap)
  if (res === undefined) {
    const ctx = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, 32, 32)
    const { data } = ctx.getImageData(0, 0, 32, 32)
    res = true
    for (let i = 3; i < data.length && res; i += 4) res = data[i] === 255
    opaqueImages.set(bitmap, res)
  }
  return res
}
