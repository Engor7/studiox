/// Образец для LUT и автокоррекции. Для медиа берём сам исходник без других слоёв и без повторного наложения LUT.
import { srgbToLinear } from '../render/effects/colorMath'
import { useEditor } from '../store/editor'
import { frameAt } from './frames'
import { srcTime } from './project'
import { renderTime } from './timecode'
import { gradeFrame } from './debugFrame'
import { playback } from './playback'
import { isVisibleAt } from './tree'
import { fxPath } from './props'
import { writeProp } from './keys'
import { batchHistory } from './history'
import type { Clip } from './types'

export function gradeSample(c: Clip, effectId: string) {
  const s = useEditor.getState()
  if (!isVisibleAt(s.clips, c, s.time)) return null
  const asset = c.kind === 'image' || c.kind === 'video' ? s.assets[c.assetId] : null
  const video = c.kind === 'video' ? playback.source(c) : null
  // Во время перемотки playback может выдать соседнюю миниатюру до декодирования нужного кадра.
  if (c.kind === 'video' && asset?.kind === 'video') {
    const t = renderTime(s.time, s.project.fps)
    if (video?.frame !== frameAt(asset.frameTimes, srcTime(c, t))) return null
  }
  const bitmap = asset?.kind === 'image' ? asset.bitmap : null
  const { width, height } = bitmap ?? video ?? s.project
  const scale = 160 / Math.max(width, height)
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  const source = c.kind === 'image' ? bitmap : c.kind === 'video' ? video?.image : gradeFrame(c.id, effectId, w, h)
  if (!source || source instanceof ImageData || (source instanceof HTMLVideoElement && source.readyState < 2)) return null
  const ctx = new OffscreenCanvas(w, h).getContext('2d')!
  ctx.drawImage(source, 0, 0, w, h)
  return ctx.getImageData(0, 0, w, h)
}

const limit = (x: number, max: number) => Math.min(max, Math.max(-max, x))

export function autoGrade(c: Clip, effectId: string, whiteOnly: boolean) {
  const sample = gradeSample(c, effectId)
  if (!sample) return null
  const { data } = sample
  const levels: number[] = []
  let red = 0, green = 0, blue = 0, weight = 0, chroma = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255
    const y = .2126 * r + .7152 * g + .0722 * b
    const hi = Math.max(r, g, b), delta = hi - Math.min(r, g, b)
    levels.push(y)
    chroma += delta
    // Белый ищем по светлым малонасыщенным участкам без клиппинга.
    if (hi >= .985 || y < .12) continue
    const w = y * Math.max(0, 1 - delta / hi / .38) ** 2
    red += w * srgbToLinear(r)
    green += w * srgbToLinear(g)
    blue += w * srgbToLinear(b)
    weight += w
  }
  if (!levels.length) return null
  const values: Record<string, number> = {}
  // Обратная формула gains в colorCorrect.
  if (weight > levels.length * .002) {
    values.temperature = limit(Math.log2(blue / red) / 1.6, .65)
    values.tint = limit(Math.log2(green / Math.sqrt(red * blue)) / .75, .55)
  } else if (whiteOnly) return null
  if (!whiteOnly) {
    levels.sort((a, b) => a - b)
    const at = (p: number) => levels[Math.floor(p * levels.length)]
    const low = at(.04), mid = at(.5), high = at(.97)
    // Сдерживаем подъём экспозиции по светам, узкий диапазон расширяем контрастом.
    values.exposure = limit(Math.min(Math.log2(.46 / Math.max(.05, mid)), Math.max(0, Math.log2(.96 / Math.max(.1, high))) + .15), 1.25)
    values.contrast = limit((.78 - high + low) * .65, .32)
    values.shadows = limit((.16 - low) * 1.5, .28)
    values.highlights = limit((.88 - high) * .8, .25)
    values.vibrance = limit((.25 - chroma / levels.length) * .9, .18)
  }
  batchHistory(() => {
    for (const [key, value] of Object.entries(values)) writeProp(c.id, fxPath('colorCorrect', effectId, key), value)
  })
  return values
}
