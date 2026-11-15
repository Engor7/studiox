/// Снимок маски ключевого кадра: сжатый, переносимый между проектом, историей и ML-воркером.
import { deflateSync, inflateSync } from 'fflate'
import type { CutResult } from './types'

function encode(bytes: Uint8Array) {
  const packed = deflateSync(bytes, { level: 1 })
  let binary = ''
  for (let i = 0; i < packed.length; i += 0x8000) binary += String.fromCharCode(...packed.subarray(i, i + 0x8000))
  return btoa(binary)
}

const decode = (value: string) => inflateSync(Uint8Array.from(atob(value), c => c.charCodeAt(0)))

export const packedCutResult = (result: CutResult) => Uint8Array.from(atob(result.mask), c => c.charCodeAt(0)).buffer

export function saveCutResult(pixels: Uint8Array, logits: Float32Array, width: number, height: number, confidence?: Uint8Array): CutResult {
  return { width, height, mask: encode(pixels), logits: encode(new Uint8Array(logits.buffer, logits.byteOffset, logits.byteLength)), ...(confidence ? { confidence: encode(confidence) } : {}) }
}

export function readCutResult(result: CutResult) {
  const bytes = decode(result.logits)
  return { pixels: decode(result.mask), logits: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), confidence: result.confidence ? decode(result.confidence) : undefined }
}
