/// Разделение вектора и обратное соединение. Оси — обычные свойства, история хранит одну замену клипов.
import { baseAt, evalProp, isCurved, keyTime, newKeyId, valueAt } from './anim'
import { BEHAVIORS, bhPath, pruneBehaviorParams } from './behaviorDefs'
import { deltaOf, retypeKeys } from './curves'
import { LINEAR, sameEase } from './ease'
import { checkpoint } from './history'
import { axisPath } from './propAxes'
import { propDef } from './props'
import { matchingPropPath, selectedClips } from './selection'
import { useEditor } from '../store/editor'
import type { Behavior, Clip, Key, Prop, Vec3 } from './types'

const indices = [0, 1, 2]
const spinAxis = (b: Behavior) => b.mode === 'x' ? 0 : b.mode === 'y' ? 1 : 2
const fresh = (p: Prop): Prop => ({ ...p, keys: p.keys.map(k => ({ ...k, id: newKeyId() })) })

export function splitProp<C extends Clip>(c: C, path: string): C {
  const p = c.props[path]
  if (!p || p.split || propDef(path, c.kind)?.type !== 'vec3') return c
  const props = { ...c.props }
  const samples = new Map<number, Key>()
  const refine = (a: Key, b: Key) => {
    let worst = 0.5, at = -1
    for (let f = a.f + 1; f < b.f; f++) {
      const v = evalProp(p, f) as Vec3, q = (f - a.f) / (b.f - a.f)
      const distance = Math.hypot(...v.map((n, i) => n - ((a.v as Vec3)[i] + ((b.v as Vec3)[i] - (a.v as Vec3)[i]) * q)))
      if (distance > worst) { worst = distance; at = f }
    }
    if (at < 0) return
    const mid = { id: newKeyId(), f: at, v: evalProp(p, at), ease: LINEAR }
    samples.set(at, mid)
    refine(a, mid)
    refine(mid, b)
  }
  for (const [i, k] of p.keys.entries()) {
    samples.set(k.f, k)
    const end = p.keys[i + 1]
    if (!end || k.ease.kind === 'hold' || !isCurved(k, end)) continue
    // Делим только там, где прямая уходит от исходного пути больше чем на полпикселя проекта.
    samples.set(k.f, { ...k, ease: LINEAR })
    refine(k, end)
  }
  const keys = [...samples.values()].sort((a, b) => a.f - b.f)
  for (const i of indices) {
    const behaviors: Behavior[] = []
    for (const b of p.behaviors ?? []) {
      if (b.type === 'spin' && spinAxis(b) !== i) continue
      const copy = { ...b, id: newKeyId(), seed: b.seed + (b.type === 'wiggle' ? i * 1013 : 0) }
      behaviors.push(copy)
      for (const param of BEHAVIORS[b.type].params) {
        const own = c.props[bhPath(b, param.key)]
        if (own) props[bhPath(copy, param.key)] = fresh(own)
      }
    }
    props[axisPath(path, i)] = { v: (p.v as number[])[i], keys: keys.map(k => ({ id: newKeyId(), f: k.f, v: (k.v as number[])[i], ease: k.ease })), ...(behaviors.length ? { behaviors } : {}) }
  }
  props[path] = { v: p.v, keys: [], split: true }
  return { ...c, props: pruneBehaviorParams(props) }
}

const equalProp = (a: Prop | undefined, b: Prop | undefined) => a === b || !!a && !!b && JSON.stringify(a.v) === JSON.stringify(b.v) && a.keys.length === b.keys.length && a.keys.every((k, i) => k.f === b.keys[i].f && JSON.stringify(k.v) === JSON.stringify(b.keys[i].v) && sameEase(k.ease, b.keys[i].ease))

/** Порядок восстанавливается по головам списков: вращение есть только в своей оси, остальные — во всех. */
function joinedBehaviors(c: Clip, path: string): { behaviors: Behavior[]; props: Clip['props'] } | null {
  const lists = indices.map(i => [...c.props[axisPath(path, i)]?.behaviors ?? []])
  const behaviors: Behavior[] = [], props: Clip['props'] = {}
  while (lists.some(l => l.length)) {
    const spin = lists.findIndex((l, i) => l[0]?.type === 'spin' && spinAxis(l[0]) === i)
    const axis = spin >= 0 ? spin : 0
    const b = lists[axis][0]
    if (!b) return null
    if (spin < 0 && !lists.every((l, i) => {
      const other = l[0]
      return other && other.type === b.type && other.enabled === b.enabled && other.mode === b.mode && other.seed - (b.type === 'wiggle' ? i * 1013 : 0) === b.seed && BEHAVIORS[b.type].params.every(param => equalProp(c.props[bhPath(b, param.key)], c.props[bhPath(other, param.key)]))
    })) return null
    const copy = { ...b, id: newKeyId() }
    behaviors.push(copy)
    for (const param of BEHAVIORS[b.type].params) {
      const p = c.props[bhPath(b, param.key)]
      if (p) props[bhPath(copy, param.key)] = fresh(p)
    }
    if (spin >= 0) lists[axis].shift()
    else lists.forEach(l => l.shift())
  }
  return { behaviors, props }
}

export function canJoinAxes(c: Clip, path: string) {
  if (!c.props[path]?.split) return true
  const axes = indices.map(i => c.props[axisPath(path, i)])
  if (axes.some(p => !p)) return false
  return axes.every(p => p.keys.length === axes[0].keys.length && p.keys.every((k, i) => k.f === axes[0].keys[i].f && sameEase(k.ease, axes[0].keys[i].ease))) && !!joinedBehaviors(c, path)
}

export function joinAxes<C extends Clip>(c: C, path: string, t: number, fps: number): C {
  if (!c.props[path]?.split) return c
  const exact = canJoinAxes(c, path)
  const axes = indices.map(i => c.props[axisPath(path, i)])
  const frames = [...new Set(axes.flatMap(p => p?.keys.map(k => k.f) ?? []))].sort((a, b) => a - b)
  const animated = axes.some(p => p?.behaviors?.some(b => b.enabled))
  if (!exact && animated) {
    // У поведения без ключей тоже должен остаться видимый результат во всём окне слоя.
    for (let f = c.animIn; f < c.animIn + Math.round(c.duration * fps); f++) frames.push(f)
    frames.sort((a, b) => a - b)
  }
  const joined = exact ? joinedBehaviors(c, path)! : { behaviors: [], props: {} }
  const value = (f: number) => (exact ? baseAt(c, path, f) : valueAt(c, path, keyTime(c, f, fps), fps)) as Vec3
  const common: boolean[] = []
  let keys: Key[] = [...new Set(frames)].map(f => {
    const eases = axes.map(p => p?.keys.find(k => k.f === f)?.ease)
    const same = !!(exact || !animated) && !!eases[0] && eases.every(e => e && sameEase(e, eases[0]!))
    common.push(same)
    const ease = same ? eases[0]! : LINEAR
    return { id: newKeyId(), f, v: value(f), ease }
  })
  if (!exact && common.some(same => !same)) {
    const smooth = retypeKeys(keys, new Set(keys.map(k => k.id)), 'smooth', deltaOf(c, path))
    keys = keys.map((k, i) => common[i] ? k : smooth[i])
  }
  const props = { ...c.props, ...joined.props, [path]: { v: value((t - c.start) * fps + c.animIn), keys, ...(joined.behaviors.length ? { behaviors: joined.behaviors } : {}) } }
  for (const i of indices) delete props[axisPath(path, i)]
  return { ...c, props: pruneBehaviorParams(props) }
}

export function toggleSelectedAxes(id: string, path: string) {
  const s = useEditor.getState(), source = s.clips.find(c => c.id === id)
  if (!source) return
  const split = !source.props[path]?.split
  const targets = selectedClips(id).flatMap(c => {
    const other = matchingPropPath(source, c, path)
    return other && !!c.props[other].split === !split ? [{ c, path: other }] : []
  })
  const losses = !split ? targets.filter(({ c, path }) => !canJoinAxes(c, path)) : []
  if (losses.length && !window.confirm(`Ключи осей разные: они встанут на общие кадры, поведения осей уберутся.\nСвойств: ${losses.length}; ключей: ${losses.reduce((sum, { c, path }) => sum + indices.reduce((n, i) => n + c.props[axisPath(path, i)].keys.length, 0), 0)}.\n⌘Z вернёт разделённые оси.`)) return
  checkpoint()
  const changes = new Map(targets.map(({ c, path }) => [c.id, split ? splitProp(c, path) : joinAxes(c, path, s.time, s.project.fps || 30)]))
  useEditor.setState({ clips: s.clips.map(c => changes.get(c.id) ?? c), keySelection: new Set(), graphFocus: null })
  checkpoint()
}
