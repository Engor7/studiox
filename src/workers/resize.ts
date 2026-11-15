/// Bilinear Resize с antialias в float32, как torchvision; без промежуточного округления Canvas до 8 бит.
function weights(input: number, output: number) {
  const scale = input / output, support = Math.max(1, scale)
  return Array.from({ length: output }, (_, i) => {
    const center = (i + .5) * scale
    const start = Math.max(0, Math.floor(center - support + .5)), end = Math.min(input, Math.floor(center + support + .5))
    const values = Float32Array.from({ length: end - start }, (_, j) => Math.max(0, 1 - Math.abs((start + j + .5 - center) / support)))
    const sum = values.reduce((a, b) => a + b, 0)
    for (let j = 0; j < values.length; j++) values[j] /= sum
    return { start, values }
  })
}

export function samPixels(rgba: Uint8ClampedArray, width: number, height: number, size: number) {
  const wx = weights(width, size), wy = weights(height, size), temp = new Float32Array(height * size * 3), out = new Float32Array(size * size * 3)
  const mean = Float32Array.of(.485, .456, .406), std = Float32Array.of(.229, .224, .225)
  for (let y = 0; y < height; y++) for (let x = 0; x < size; x++) {
    const a = wx[x]
    for (let c = 0; c < 3; c++) {
      let value = 0
      for (let j = 0; j < a.values.length; j++) value = Math.fround(value + Math.fround(Math.fround(rgba[(y * width + a.start + j) * 4 + c] / 255) * a.values[j]))
      temp[(y * size + x) * 3 + c] = value
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = wy[y]
    for (let c = 0; c < 3; c++) {
      let value = 0
      for (let j = 0; j < a.values.length; j++) value = Math.fround(value + Math.fround(temp[((a.start + j) * size + x) * 3 + c] * a.values[j]))
      out[c * size * size + y * size + x] = Math.fround(Math.fround(value - mean[c]) / std[c])
    }
  }
  return out
}
