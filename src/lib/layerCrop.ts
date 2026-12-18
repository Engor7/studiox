/// Кадрирование фото и видео. Черновик живёт только на холсте, в проект пишутся обычные свойства обрезки.
import { create } from 'zustand'
import { notify, useEditor } from '../store/editor'
import { valueAt } from './anim'
import { batchHistory } from './history'
import { writeProp } from './keys'
import { playback } from './playback'
import { baseSize } from './project'
import { renderTime } from './timecode'
import { effectiveLocked, isVisibleAt } from './tree'
import type { CutClip } from './types'

const sides = ['cropTop', 'cropRight', 'cropBottom', 'cropLeft'] as const
export type Crop = [top: number, right: number, bottom: number, left: number]

export function cropOf(c: CutClip): Crop {
  const { time, project } = useEditor.getState()
  return sides.map(p => valueAt<number>(c, p, time, project.fps || 30, 0)) as Crop
}

export function resizeCrop([t, r, b, l]: Crop, sx: number, sy: number, dx: number, dy: number): Crop {
  // Между краями остаётся хотя бы процент картинки.
  const edge = (v: number, opposite: number) => Math.max(0, Math.min(1 - opposite - 0.01, v))
  return [sy < 0 ? edge(t + dy, b) : t, sx > 0 ? edge(r - dx, l) : r,
    sy > 0 ? edge(b - dy, t) : b, sx < 0 ? edge(l + dx, r) : l]
}

export function writeCrop(c: CutClip, crop: Crop) {
  const before = cropOf(c)
  batchHistory(() => sides.forEach((p, i) => {
    if (crop[i] !== before[i]) writeProp(c.id, p, crop[i])
  }))
}

interface CropSession {
  clip: CutClip
  w: number
  h: number
}

export const useLayerCrop = create<{ session: CropSession | null; draft: Crop }>(() => ({ session: null, draft: [0, 0, 0, 0] }))

export function beginCrop(clip: CutClip) {
  const s = useEditor.getState()
  if (effectiveLocked(s.clips, clip)) return
  if (s.lineTool || s.motionPathTool) return notify('Сначала закончи рисование пути')
  if (s.space.mode !== 'frame') return notify('Для кадрирования переключись в вид «Камера»')
  if (!isVisibleAt(s.clips, clip, renderTime(s.time, s.project.fps || 30))) return notify('Для кадрирования покажи слой под плейхедом')
  const asset = s.assets[clip.assetId]
  if (!asset || asset.kind === 'missing' || asset.kind === 'audio') return notify('Для кадрирования нужен исходный файл')
  if (s.playing) playback.pause()
  useEditor.setState({ tool: 'select', maskSel: null, fxEdit: null })
  useLayerCrop.setState({ session: { clip, ...baseSize(asset, s.project) }, draft: cropOf(clip) })
}

export function endCrop(apply: boolean) {
  const { session, draft } = useLayerCrop.getState()
  useLayerCrop.setState({ session: null })
  if (apply && session) writeCrop(session.clip, draft)
}

/** При повторном входе видны и ранее обрезанные края. Маски и вырез остаются на месте. */
export function uncropped(c: CutClip): CutClip {
  const props = { ...c.props }
  for (const p of sides) props[p] = { v: 0, keys: [] }
  return { ...c, props }
}
