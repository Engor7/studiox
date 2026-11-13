/// Преобразование векторных свойств вместе с независимыми осями.
import { baseAt, newKeyId } from './anim'
import { axisPath } from './propAxes'
import { LINEAR, sameEase } from './ease'
import type { Clip, Value, Vec3 } from './types'
const indices = [0, 1, 2]

/** Аффинная правка всего свойства: компенсация родителя и размера кадра сохраняет оси. */
export function mapVector<C extends Clip>(c: C, path: string, map: (v: Vec3) => Vec3, dir = map): C {
  const p = c.props[path]
  if (!p) return c
  if (!p.split) return { ...c, props: { ...c.props, [path]: { ...p, v: map(p.v as Vec3), keys: p.keys.map(k => ({ ...k, v: map(k.v as Vec3), path: k.path && { in: dir(k.path.in), out: dir(k.path.out) } })) } } }
  const initial = indices.map(i => c.props[axisPath(path, i)]?.v ?? (p.v as Vec3)[i]) as Vec3
  // Смешение осей требует общей сетки. Диагональный перенос сохраняет свои времена и кривые.
  const origin = map([0, 0, 0]), basis = indices.map(i => map(indices.map(j => i === j ? 1 : 0) as Vec3).map((v, j) => v - origin[j]))
  if (basis.every((v, i) => v.every((n, j) => i === j || Math.abs(n) < 1e-12))) {
    const props = { ...c.props, [path]: { ...p, v: map(initial) } }
    for (const i of indices) {
      const own = c.props[axisPath(path, i)]
      if (!own) continue
      const transform = (v: Value) => origin[i] + basis[i][i] * (v as number)
      props[axisPath(path, i)] = { ...own, v: transform(own.v), keys: own.keys.map(k => ({ ...k, v: transform(k.v) })) }
    }
    return { ...c, props }
  }
  const dynamic = indices.map(i => c.props[axisPath(path, i)]).filter(p => p?.keys.length)
  const shared = dynamic.every(p => p.keys.length === dynamic[0].keys.length && p.keys.every((k, i) => k.f === dynamic[0].keys[i].f && sameEase(k.ease, dynamic[0].keys[i].ease)))
  const times = new Set(dynamic.flatMap(p => p.keys.map(k => k.f)))
  if (!shared) {
    const from = Math.min(...times), to = Math.max(...times)
    for (let f = from; f <= to; f++) times.add(f)
  }
  const frames = [...times].sort((a, b) => a - b)
  const eases = new Map(dynamic[0]?.keys.map(k => [k.f, k.ease]))
  const props = { ...c.props, [path]: { ...p, v: map(initial) } }
  for (const i of indices) {
    const own = c.props[axisPath(path, i)]
    props[axisPath(path, i)] = { ...own, v: (props[path].v as Vec3)[i], keys: frames.map(f => ({ id: newKeyId(), f, v: map(baseAt(c, path, f) as Vec3)[i], ease: shared ? eases.get(f)! : LINEAR })) }
  }
  return { ...c, props }
}
