/// TIFF → PNG. Chrome этот формат не открывает, а macOS и Photoshop отдают картинки из буфера именно в нём.
/// Цвет переводит сам Chrome: профиль файла (Display P3, Adobe RGB) едет в промежуточном PNG.
import { zlibSync } from 'fflate'
import UTIF, { type TiffImage } from 'three/examples/jsm/libs/utif.module.js'

const tag = (img: TiffImage, n: number, def: number) => Number(img[`t${n}`]?.[0] ?? def)

function read(file: ArrayBuffer) {
  // Внутри бывает несколько размеров одной картинки: нужен самый большой
  const img = UTIF.decode(file).reduce((a, b) => (tag(b, 256, 0) > tag(a, 256, 0) ? b : a))
  const spp = tag(img, 277, 1), bytes = tag(img, 258, 8) / 8, kind = tag(img, 262, 2), extra = tag(img, 338, 0)
  // Каналы отдельными плоскостями декодер молча превращает в кашу
  if (spp > 1 && tag(img, 284, 1) === 2) throw new Error('planar')
  UTIF.decodeImage(file, img)
  const rgba = UTIF.toRGBA8(img), gray = kind < 2 && spp > 1 && bytes >= 1
  if (gray || (kind === 2 && spp > 3)) for (let i = 0; i < rgba.length; i += 4) {
    // Серый с прозрачностью декодер читает без альфы. Порядок байтов он уже привёл к little-endian: старший — последний
    if (gray) {
      const at = (i / 4) * spp * bytes + bytes - 1, v = img.data[at]
      rgba.fill(kind ? v : 255 - v, i, i + 3)
      rgba[i + 3] = img.data[at + bytes]
    }
    // Четвёртый канал — прозрачность, только если так сказано в файле; 1 — цвет уже умножен на неё (так пишет macOS)
    if (extra !== 1 && extra !== 2) rgba[i + 3] = 255
    const a = rgba[i + 3]
    if (extra === 1 && a && a < 255) for (let k = i; k < i + 3; k++) rgba[k] = Math.min(255, Math.round((rgba[k] * 255) / a))
  }
  const icc = img.t34675 ? Uint8Array.from(img.t34675) : null
  // Профиль серого или CMYK к готовому RGB не подходит
  const rgb = icc && String.fromCharCode(...icc.subarray(16, 20)) === 'RGB ' && (kind === 2 || kind === 3)
  return { rgba, width: img.width, height: img.height, icc: rgb ? icc : null }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})

function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  let c = ~0
  for (let i = 4; i < out.length - 4; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8)
  view.setUint32(out.length - 4, ~c)
  return out
}

/** PNG без сжатия: живёт только до чтения Chrome */
function rawPng({ rgba, width, height, icc }: ReturnType<typeof read>) {
  const head = new Uint8Array(13), view = new DataView(head.buffer), row = width * 4
  view.setUint32(0, width)
  view.setUint32(4, height)
  head.set([8, 6], 8)
  const rows = new Uint8Array((row + 1) * height)
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * row, (y + 1) * row), y * (row + 1) + 1)
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', head)]
  // «i», конец имени, способ сжатия, профиль
  if (icc) parts.push(chunk('iCCP', Uint8Array.of(0x69, 0, 0, ...zlibSync(icc))))
  parts.push(chunk('IDAT', zlibSync(rows, { level: 0 })), chunk('IEND', new Uint8Array()))
  return new Blob(parts as Uint8Array<ArrayBuffer>[], { type: 'image/png' })
}

self.onmessage = async (e: MessageEvent<File>) => {
  try {
    const bitmap = await createImageBitmap(rawPng(read(await e.data.arrayBuffer())))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    self.postMessage(await canvas.convertToBlob({ type: 'image/png' }))
  } catch {
    self.postMessage(null)
  }
}
