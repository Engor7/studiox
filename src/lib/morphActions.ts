/// Установка пары и длительность в панели «Анимации» и командах редактора.
import { useEditor } from '../store/editor'
import { newKeyId } from './anim'
import { morphOffset, morphRange, type Morph } from './morph'
import type { Clip } from './types'

export function setMorph(a: Clip, b: Clip | null, options: Partial<Omit<Morph, 'track'>> = {}, start?: number, duration?: number) {
  const s = useEditor.getState()
  const fps = s.project.fps || 30
  const props = { ...a.props }
  if (!b) {
    props.morphProgress = { v: 0, keys: [] }
    s.updateClip(a.id, { morph: null, props })
    return
  }
  const morph: Morph = { style: 'wave', finish: 'spring', ...a.morph, ...options, track: b.track }
  if (a.morph?.track !== b.track || start !== undefined || duration !== undefined) {
    const { first, last } = morphRange(s.clips, a, b, fps)
    const prev = a.morph?.track === b.track ? props.morphProgress.keys : []
    if (last <= first) return
    const offset = morphOffset(a, fps)
    const at = start === undefined && prev.length ? prev[0].f + offset : Math.round((start ?? s.time) * fps)
    // Изменение длительности не двигает уже установленное начало.
    const limit = prev.length && duration !== undefined ? Math.max(first, Math.min(last - 1, at)) : first
    const frames = Math.min(last - limit, Math.max(1, duration !== undefined ? Math.round(duration * fps)
      : prev.length > 1 ? prev[prev.length - 1].f - prev[0].f : Math.round(0.8 * fps)))
    const from = Math.max(first, Math.min(last - frames, at))
    // При изменении длительности сохраняем ручные ключи и их кривые.
    const keys = prev.length > 1 ? prev.map(k => ({ ...k, f: from - offset + Math.round(frames * (k.f - prev[0].f) / (prev[prev.length - 1].f - prev[0].f)) }))
      : [0, 1].map(v => ({ id: newKeyId(), f: from - offset + frames * v, v, ease: { kind: 'linear' as const } }))
    if (keys.some((k, i) => i && keys[i - 1].f >= k.f)) return
    props.morphProgress = { v: 0, keys }
  }
  s.updateClip(a.id, { morph, props })
}
