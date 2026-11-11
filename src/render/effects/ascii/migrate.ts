/// A4b: старые плотность и доля вылета становятся одним количеством, стекание — направлением.
import { evalProp, newKeyId } from '../../../lib/anim'
import type { Prop } from '../../../lib/types'

export const REMOVED_PARTICLES = ['pAmount', 'pGather', 'pDepth', 'pSeed', 'animate', 'pSpread', 'pFlow', 'pMelt', 'pDrift']

export function migrateParticles(props: Record<string, unknown>, id: string) {
  const path = (key: string) => `fx:ascii:${id}.${key}`
  const read = (key: string, fallback: number): Prop<number> => {
    const p = props[path(key)] as Prop<number> | undefined
    return { v: typeof p?.v === 'number' && Number.isFinite(p.v) ? p.v : fallback,
      keys: Array.isArray(p?.keys) ? p.keys.filter(k => Number.isFinite(k.f) && typeof k.v === 'number' && Number.isFinite(k.v)).map(k => ({ ...k, ease: k.ease ?? { kind: 'linear' } })) : [] }
  }
  const combine = (a: Prop<number>, b: Prop<number>, fn: (a: number, b: number) => number, linear = false): Prop<number> => {
    const v = fn(a.v,b.v)
    if (!a.keys.length && !b.keys.length) return { v, keys: [] }
    // Умножение на константу сохраняет исходную кривую и её редактируемые ключи.
    if (linear && (!a.keys.length || !b.keys.length)) {
      const p = a.keys.length ? a : b
      return { v, keys: p.keys.map(k => ({ ...k, v: a.keys.length ? fn(k.v,b.v) : fn(a.v,k.v) })) }
    }
    // Произведение двух кривых и переключение направления не выражаются одной кривой Безье.
    // Сохраняем значения на всех кадрах, включая ключи за обрезанными краями клипа.
    const frames = [...a.keys,...b.keys].map(k => k.f)
    const from = Math.floor(Math.min(...frames)), to = Math.ceil(Math.max(...frames))
    return { v, keys: Array.from({ length: to-from+1 }, (_, i) => ({ id: newKeyId(), f: from+i,
      v: fn(evalProp(a,from+i),evalProp(b,from+i)), ease: { kind: 'linear' as const } })) }
  }
  props[path('pSplash')] = combine(read('pAmount',2),read('pSplash',0.55), (amount,splash) => amount*splash/1.1, true)
  const melt = read('pMelt',0)
  if (melt.v >= 0.5 || melt.keys.length) props[path('pAngle')] = combine(read('pAngle',0),melt, (angle,melt) => melt >= 0.5 ? 90 : angle)
  const animate = read('animate',1)
  if (animate.v < 0.5 || animate.keys.length) props[path('pSpeed')] = combine(read('pSpeed',1),animate, (speed,animate) => animate >= 0.5 ? speed : 0)
  for (const key of REMOVED_PARTICLES) delete props[path(key)]
}
