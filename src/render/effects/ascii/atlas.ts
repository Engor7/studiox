/// Один атлас на шрифт и набор. Между клетками 64×96 — вертикальный запас до шага 128:
/// степени двойки сохраняют независимые мипы каждого символа вплоть до его среднего.
const SPEC = '400 90px "Geist Mono"'
export const fontLoaded = () => document.fonts.check(SPEC, '@Ж')
export const fontFamily = (system: boolean) => system ? 'ui-monospace, Menlo, monospace' : '"Geist Mono", ui-monospace, monospace'

/** Возвращает признак догрузки, чтобы холст сбросил кэш первого запасного атласа. */
export async function ensureAsciiFont() {
  if (fontLoaded()) return false
  await document.fonts.load(SPEC, '@Ж')
  return true
}

export function makeAtlas(ramp: string, system: boolean) {
  const chars = Array.from(ramp)
  const rows = 2 ** Math.ceil(Math.log2(Math.max(1, Math.ceil(chars.length / 16))))
  const canvas = new OffscreenCanvas(16 * 64, rows * 128)
  const c = canvas.getContext('2d')!
  c.font = `400 90px ${fontFamily(system)}`
  c.fillStyle = '#fff'
  c.textAlign = 'center'
  c.textBaseline = 'alphabetic'
  const metrics = chars.map((ch) => c.measureText(ch))
  const top = Math.max(1, ...metrics.map((m) => m.actualBoundingBoxAscent))
  const bottom = Math.max(0, ...metrics.map((m) => m.actualBoundingBoxDescent))
  const width = Math.max(1, ...metrics.map((m) => m.actualBoundingBoxLeft + m.actualBoundingBoxRight))
  const scale = Math.min(1, 52 / width, 84 / (top + bottom))
  chars.forEach((ch, i) => {
    c.save()
    c.translate((i % 16) * 64 + 32, Math.floor(i / 16) * 128 + 64 + (top - bottom) * scale / 2)
    c.scale(scale, scale)
    c.fillText(ch, 0, 0)
    c.restore()
  })
  return canvas
}
