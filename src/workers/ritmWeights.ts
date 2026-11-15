/// Из checkpoint читаются только известные ZIP-хранилища. pickle и код из файла не исполняются.
import { unzlibSync, unzipSync } from 'fflate'
import { RITM_GRAPH, RITM_WEIGHTS } from './ritmGraph'

function half(data: Uint8Array) {
  const bytes = data.byteOffset % 4 ? data.slice() : data
  const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  const bits = new Uint32Array(values.buffer, values.byteOffset, values.length)
  const out = new Uint16Array(values.length)
  for (let i = 0; i < values.length; i++) {
    const b = bits[i], sign = b >>> 16 & 0x8000, abs = Math.abs(values[i])
    if (abs > 0 && abs < 1e-7) { out[i] = sign | 2; continue }
    if (abs > 1e4) { out[i] = sign | 0x70e2; continue }
    const exponent = (b >>> 23 & 255) - 112
    let mantissa = b & 0x7fffff
    if (exponent < -10) { out[i] = sign; continue }
    const shift = exponent <= 0 ? 14 - exponent : 13
    if (exponent <= 0) mantissa |= 0x800000
    let value = (exponent > 0 ? exponent << 10 : 0) | mantissa >>> shift
    const rest = mantissa & (1 << shift) - 1, halfway = 1 << shift - 1
    if (rest > halfway || rest === halfway && (value & 1)) value++
    out[i] = sign | value
  }
  return new Uint8Array(out.buffer)
}

export function ritmWeights(checkpoint: Uint8Array) {
  const names = new Set<string>(RITM_WEIGHTS.map(w => w.storage))
  const entries = unzipSync(checkpoint, { filter: f => names.has(f.name) })
  const externalData = RITM_WEIGHTS.map(w => {
    const source = entries[w.storage]
    if (!source) throw new Error(`В checkpoint нет параметра ${w.storage}`)
    const data = w.transform === 'half' ? half(source) : source
    if (data.length !== w.size) throw new Error(`Неверный размер параметра ${w.path}`)
    return { path: w.path, data }
  })
  return { graph: unzlibSync(Uint8Array.from(atob(RITM_GRAPH), c => c.charCodeAt(0))), externalData }
}
