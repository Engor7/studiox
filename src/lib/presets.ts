/// Пресеты анимации — одноразовые действия: удаляют ключи своих свойств в своём окне времени и ставят новые.
/// Рендер про пресеты ничего не знает: две параллельные системы анимации не нужны.
import { notify, useEditor } from '../store/editor'
import { clipFrames, evalProp, withProp } from './anim'
import { LINEAR } from './ease'
import { replaceInWindow } from './keys'
import type { Clip, Ease, Prop, Value, Vec3 } from './types'

export type PresetId = 'in-fade' | 'in-rise' | 'in-pop' | 'out-fade' | 'move-left' | 'move-right'

export interface PresetOptions {
  /** Длительность появления или исчезновения, с */
  dur: number
  /** Длина пути движения, в ширинах холста */
  travel: number
}

const fn = (name: Extract<Ease, { kind: 'fn' }>['fn']): Ease => ({ kind: 'fn', fn: name })

/** Два ключа на краях окна [a, b]. */
function span(p: Prop, a: number, b: number, from: Value, to: Value, ease: Ease) {
  return replaceInWindow(p, a, b, [
    { f: a, v: from, ease },
    { f: b, v: to, ease: LINEAR },
  ])
}

export function applyPreset(clipId: string, id: PresetId, opts: PresetOptions) {
  const s = useEditor.getState()
  const c = s.clips.find((x) => x.id === clipId)
  if (!c || c.locked) return false
  const fps = s.project.fps || 30
  const n = clipFrames(c, fps)
  if (n < 2) {
    notify('Клип слишком короткий для анимации')
    return false
  }
  const first = c.animIn
  const last = c.animIn + n - 1
  // Как раньше: появление или исчезновение занимает не больше половины клипа
  const d = Math.max(1, Math.min(Math.round(opts.dur * fps), Math.floor((n - 1) / 2) || 1))
  let out: Clip = c
  const opacity = () => out.props.opacity as Prop<number>
  const position = () => out.props.position as Prop<Vec3>
  const scale = () => out.props.scale as Prop<Vec3>
  switch (id) {
    case 'in-fade': {
      const v = evalProp(opacity(), first + d)
      out = withProp(out, 'opacity', span(opacity(), first, first + d, 0, v, fn('outCubic')))
      break
    }
    case 'in-rise': {
      const v = evalProp(opacity(), first + d)
      out = withProp(out, 'opacity', span(opacity(), first, first + d, 0, v, fn('outCubic')))
      const pos = evalProp(position(), first + d)
      const from: Vec3 = [pos[0], pos[1] + s.project.height * 0.06, pos[2]]
      out = withProp(out, 'position', span(position(), first, first + d, from, pos, fn('outCubic')))
      break
    }
    case 'in-pop': {
      const a = Math.max(1, Math.round(d / 3))
      const v = evalProp(opacity(), first + a)
      out = withProp(out, 'opacity', span(opacity(), first, first + a, 0, v, LINEAR))
      const sc = evalProp(scale(), first + d)
      const from: Vec3 = [sc[0] * 0.55, sc[1] * 0.55, sc[2]]
      out = withProp(out, 'scale', span(scale(), first, first + d, from, sc, fn('outBack')))
      break
    }
    case 'out-fade': {
      const v = evalProp(opacity(), last - d)
      out = withProp(out, 'opacity', span(opacity(), last - d, last, v, 0, fn('inOutSine')))
      break
    }
    case 'move-left':
    case 'move-right': {
      const dir = id === 'move-left' ? -1 : 1
      const pos = evalProp(position(), (first + last) / 2)
      const half = (opts.travel * s.project.width) / 2
      const from: Vec3 = [pos[0] - dir * half, pos[1], pos[2]]
      const to: Vec3 = [pos[0] + dir * half, pos[1], pos[2]]
      out = withProp(out, 'position', span(position(), first, last, from, to, LINEAR))
      break
    }
  }
  useEditor.setState((x) => ({ clips: x.clips.map((k) => (k.id === clipId ? out : k)) }))
  return true
}
