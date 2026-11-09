/// Заглушка вместо файла, которого нет на диске: одна картинка на файл, общая для холста и экспорта.
import type { MissingAsset } from '../lib/types'

/** Размер заглушки не зависит от файла: подпись чёткая и у маленького видео, развёрнутого на весь кадр */
const LONG_SIDE = 1280
const cache = new WeakMap<MissingAsset, ImageBitmap>()

export function missingBitmap(a: MissingAsset): ImageBitmap {
  const hit = cache.get(a)
  if (hit) return hit
  const k = LONG_SIDE / Math.max(a.width, a.height)
  const W = Math.max(2, Math.round(a.width * k))
  const H = Math.max(2, Math.round(a.height * k))
  const m = Math.min(W, H)
  const cv = new OffscreenCanvas(W, H)
  const ctx = cv.getContext('2d')!
  ctx.fillStyle = '#17171d'
  ctx.fillRect(0, 0, W, H)
  // Штриховка: сразу видно, что это не кадр ролика
  ctx.strokeStyle = '#ffffff0d'
  ctx.lineWidth = Math.max(1, m / 80)
  const step = Math.max(4, m / 14)
  ctx.beginPath()
  for (let x = -H; x < W; x += step) {
    ctx.moveTo(x, H)
    ctx.lineTo(x + H, 0)
  }
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const title = m * 0.065
  ctx.font = `600 ${title}px Inter, system-ui, sans-serif`
  ctx.fillStyle = '#ffb547'
  ctx.fillText('Файл не найден', W / 2, H / 2 - title * 0.7)
  ctx.font = `400 ${title * 0.62}px Inter, system-ui, sans-serif`
  ctx.fillStyle = '#8b8b9a'
  let name = a.name
  const room = W * 0.86
  if (ctx.measureText(name).width > room) {
    while (name.length > 1 && ctx.measureText(`${name}…`).width > room) name = name.slice(0, -1)
    name += '…'
  }
  ctx.fillText(name, W / 2, H / 2 + title * 0.7)
  const bmp = cv.transferToImageBitmap()
  cache.set(a, bmp)
  return bmp
}
