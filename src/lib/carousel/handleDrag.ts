/// Жест карусели: решаем положение ручки в текущей проекции, записываем свойства одним шагом отмены.
import { useEditor } from '../../store/editor'
import { baseAt, editFrame, numAt, setPropValue, vecAt } from '../anim'
import { holdHistory } from '../history'
import { writeProp } from '../keys'
import { playback } from '../playback'
import { effectiveLocked } from '../tree'
import { toScreen, type CamPose } from '../space'
import { carDef } from './defs'
import { handlesOf, type CarouselHandle } from './handles'
import { carouselPlaces } from './place'
import type { GroupClip, Value } from '../types'

type Point = { x: number; y: number }
type Patch = Record<string, Value>
const scalarPath = { radius: 'car.radius', direction: 'car.dir', tilt: 'car.tilt', rise: 'car.rise', gap: 'car.gap' }

export function beginCarouselHandle(id: string, handle: CarouselHandle, pointer: Point, pose: CamPose) {
  const s = useEditor.getState(), group = s.clips.find(c => c.id === id)
  if (group?.kind !== 'group' || !group.carousel || effectiveLocked(s.clips, group)) return null
  playback.pause()
  const t = s.time, fps = s.project.fps, size = s.project
  let release: (() => void) | null = null, manualRadius: number | null = null
  let g: GroupClip = group
  // Ручной радиус становится явным. Возврат автоматического замыкания — в той же отмене.
  if (handle.kind === 'radius' && g.carousel?.form === 'ring' && g.carousel.close) {
    manualRadius = (carouselPlaces(s.clips, g, t, fps, size)?.path?.length ?? 0) / (Math.PI * 2)
    g = setPropValue({ ...g, carousel: { ...g.carousel, close: false } }, 'car.radius', manualRadius, t, fps)
  }
  const read = (path: string) => baseAt(g, path, editFrame(g, t, fps))
  const scalar = handle.kind in scalarPath ? scalarPath[handle.kind as keyof typeof scalarPath] : null
  const cell = vecAt(g, 'car.cell', t, fps), scale = vecAt(g, 'scale', t, fps)
  const initial = scalar ? [read(scalar) as number] : handle.kind === 'wave' ? [read('car.amp') as number, read('car.waveLen') as number] : [1, 1]
  let values = [...initial], ended = false
  const clamp = (path: string, value: number) => { const d = carDef(path); return Math.max(d?.min ?? -Infinity, Math.min(d?.max ?? Infinity, value)) }
  const patch = (v: number[], free: boolean): Patch => {
    if (scalar) return { [scalar]: clamp(scalar, v[0]) }
    if (handle.kind === 'wave') return { 'car.amp': clamp('car.amp', v[0]), 'car.waveLen': clamp('car.waveLen', v[1]) }
    if (handle.kind === 'size') return { scale: scale.map((x, i) => x * Math.max(0.005, free && i === 1 ? v[1] : free && i === 2 ? 1 : v[0])) }
    const out: Patch = { 'car.cell': cell.map(x => x * Math.max(0.005, v[0])) }
    if (g.carousel?.seat === 'ribbon' && ['helix', 'twist'].includes(g.carousel.form)) out['car.ribbonWidth'] = Math.max(1, numAt(g, 'car.ribbonWidth', t, fps, cell[1]) * v[0])
    return out
  }
  const project = (v: number[], free: boolean) => {
    let candidate = g
    for (const [path, value] of Object.entries(patch(v, free))) candidate = setPropValue(candidate, path, value, t, fps)
    const clips = s.clips.map(c => c.id === id ? candidate : c)
    const h = handlesOf(clips, candidate, t, fps, size, pose, false).handles.find(h => h.id === handle.id)
    return h ? toScreen(pose, h.world, size) : null
  }
  const origin = project(initial, false)
  if (!origin) return null
  // Отступ — прямо от мыши: сдвиг вдоль ряда на экране, наклон пересчёта взят один раз в начале жеста.
  // Иначе на сомкнутом кольце и бесконечном ряду вместе с отступом едет всё вокруг, и решение прыгает
  const gapRate = (() => {
    if (handle.kind !== 'gap') return null
    const k = Math.max(1, cell[0] * 0.02), A = project([initial[0] - k], false), B = project([initial[0] + k], false)
    if (!A || !B) return null
    const d = [(B.x - A.x) / (2 * k), (B.y - A.y) / (2 * k)], len2 = d[0] ** 2 + d[1] ** 2
    return len2 > 1e-8 ? { d, len2 } : null
  })()
  return {
    move(p: Point, shift: boolean) {
      if (ended) return
      if (!release) {
        if (Math.hypot(p.x - pointer.x, p.y - pointer.y) < 0.5) return
        release = holdHistory()
        if (manualRadius !== null) {
          s.updateClip(id, { carousel: g.carousel })
          writeProp(id, 'car.radius', manualRadius)
        }
      }
      if (gapRate) {
        const dx = p.x - pointer.x, dy = p.y - pointer.y, w = cell[0]
        const v = initial[0] + (dx * gapRate.d[0] + dy * gapRate.d[1]) / gapRate.len2
        writeProp(id, 'car.gap', Math.round(Math.max(-0.5 * w, Math.min(3 * w, v))))
        return
      }
      const free = handle.kind === 'size' && shift, count = handle.kind === 'wave' || free ? 2 : 1
      const target = { x: origin.x + p.x - pointer.x, y: origin.y + p.y - pointer.y }
      for (let iteration = 0; iteration < 7; iteration++) {
        const at = project(values, free)
        if (!at || at.depth <= 1) break
        const error = [target.x - at.x, target.y - at.y]
        if (Math.hypot(...error) < 0.05) break
        const cols = Array.from({ length: count }, (_, i) => {
          const h = Math.max(0.001, Math.abs(values[i]) * 0.001), a = [...values], b = [...values]
          a[i] -= h; b[i] += h
          const A = project(a, free), B = project(b, free)
          return A && B ? [(B.x - A.x) / (2 * h), (B.y - A.y) / (2 * h)] : [0, 0]
        })
        const [a, b] = cols
        let delta: number[]
        const det = b ? a[0] * b[1] - a[1] * b[0] : 0
        if (b && Math.abs(det) > 1e-8) delta = [(error[0] * b[1] - error[1] * b[0]) / det, (a[0] * error[1] - a[1] * error[0]) / det]
        else delta = [(error[0] * a[0] + error[1] * a[1]) / Math.max(1e-8, a[0] ** 2 + a[1] ** 2)]
        values = values.map((v, i) => {
          const limit = scalar?.match(/dir|tilt/) ? 12 : handle.kind === 'card' || handle.kind === 'size' ? 0.3 : Math.max(20, Math.abs(v) * 0.3)
          const next = v + Math.max(-limit, Math.min(limit, delta[i] ?? 0))
          return scalar ? clamp(scalar, next) : handle.kind === 'wave' ? clamp(i ? 'car.waveLen' : 'car.amp', next) : Math.max(0.005, next)
        })
      }
      const out = patch(values, free)
      if (scalar === 'car.dir' && shift) out[scalar] = Math.round((out[scalar] as number) / 15) * 15
      for (const [path, value] of Object.entries(out)) writeProp(id, path, value)
    },
    end() { if (!ended) { ended = true; release?.() } },
  }
}
