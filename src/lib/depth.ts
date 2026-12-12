/// Блок «Глубина» у 3D-слоя, папки и карусели: цвет и туман вдали, ярче вблизи, размытие вне фокуса.
/// Числа — доли глубины: 0 — ближняя точка того, чему принадлежит блок, 1 — дальняя. В мировые Z их переводит `depthField`.
import { colorAt, numAt } from './anim'
import type { PropDef } from './props'
import type { Clip, Color, Prop } from './types'

const S = 'Глубина' as const
const look = { group: 'Вид размытия', closed: true }

export const DEPTH_DEFS: PropDef[] = [
  { path: 'depth.farColor', label: 'Цвет вдали', section: S, type: 'color', def: [0, 0, 0, 1], rare: true },
  { path: 'depth.dark', label: 'Сила цвета', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, rare: true },
  { path: 'depth.colorEnd', label: 'Полный цвет с', section: S, type: 'percent', min: 0.01, max: 1, step: 0.005, digits: 0, def: 1, rare: true },
  { path: 'depth.fog', label: 'Туман вдали', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, rare: true },
  { path: 'depth.fogColor', label: 'Цвет тумана', section: S, type: 'color', alpha: true, def: [0, 0, 0, 0], rare: true },
  { path: 'depth.bright', label: 'Ярче вблизи', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, rare: true },
  { path: 'depth.blur', label: 'Размытие вне фокуса', section: S, type: 'number', min: 0, max: 300, step: 0.25, digits: 1, def: 0, rare: true },
  { path: 'depth.zone', label: 'Зона резкости', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.1, rare: true },
  { path: 'depth.focus', label: 'Фокус', section: S, type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0, rare: true },
  { path: 'depth.near', label: 'Спереди', section: S, type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1, rare: true, ...look },
  { path: 'depth.far', label: 'Сзади', section: S, type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1, rare: true, ...look },
  { path: 'depth.maxBlur', label: 'Предел размытия', section: S, type: 'number', min: 1, max: 300, step: 1, digits: 0, def: 80, rare: true, ...look },
  { path: 'depth.chroma', label: 'Цветная кайма', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, rare: true, ...look },
  { path: 'depth.stretch', label: 'Растянуть', section: S, type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, rare: true, ...look },
  { path: 'depth.dim', label: 'Темнее вне фокуса', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, rare: true, ...look },
]

/** Силы блока: ненулевая или с ключами — блок работает и виден в панели даже без кнопки 3D. */
const STRENGTH = ['depth.dark', 'depth.fog', 'depth.bright', 'depth.blur']
const on = (c: Clip, path: string) => { const p = c.props[path]; return !!p && (p.keys.length > 0 || !!p.behaviors?.some(b => b.enabled) || (p.v as number) > 0) }
export const depthUsed = (c: Clip) => STRENGTH.some(path => on(c, path))

/** Строки блока на таймлайне без ключей, когда он работает: силы, а при размытии ещё фокус, как в инспекторе. Вид размытия — только в инспекторе. */
export const depthRows = (c: Clip): string[] => !depthUsed(c) ? [] : on(c, 'depth.blur') && !(c.kind === 'group' && c.carousel && c.carousel.focus !== 'free') ? [...STRENGTH, 'depth.focus'] : STRENGTH

export interface DepthValues {
  dark: number; farColor: Color; colorEnd: number; fog: number; fogColor: Color; bright: number
  blur: number; zone: number; focus: number
  near: number; far: number; maxBlur: number; chroma: number; stretch: number; dim: number
}

export function depthAt(c: Clip, t: number, fps: number): DepthValues | null {
  if (!depthUsed(c)) return null
  const n = (key: string, def: number) => numAt(c, `depth.${key}`, t, fps, def)
  const v: DepthValues = {
    dark: n('dark', 0), farColor: colorAt(c, 'depth.farColor', t, fps), colorEnd: n('colorEnd', 1),
    fog: n('fog', 0), fogColor: c.props['depth.fogColor'] ? colorAt(c, 'depth.fogColor', t, fps) : [0, 0, 0, 0], bright: n('bright', 0),
    blur: n('blur', 0), zone: n('zone', 0.1), focus: n('focus', 0),
    near: n('near', 1), far: n('far', 1), maxBlur: n('maxBlur', 80), chroma: n('chroma', 0), stretch: n('stretch', 0), dim: n('dim', 0),
  }
  return v.dark > 0 || v.fog > 0 || v.bright > 0 || v.blur > 0 ? v : null
}

/**
 * Поле глубины в мировых Z: всё, что нужно рендеру. Его же даст фокус камеры (K8), подставив свои границы и фокус.
 * amount — сигма на 1000 мировых единиц от зоны резкости, как у прежнего эффекта: старые проекты считаются той же формулой.
 */
export interface DepthField {
  near: number; far: number
  focus: number; range: number; amount: number
  nearMul: number; farMul: number; maxBlur: number; chroma: number; stretch: number; dim: number
  dark: number; farColor: Color; colorEnd: number; fog: number; fogColor: Color; bright: number
  /** Фокус камеры: блики боке 0..1, форма пятна (0 — мягкое, см. `BOKEH_SHAPES`) и подсветка резкого (только превью) */
  bokeh?: number; shape?: number; peak?: boolean
}

/** Доли блока → мир. near/far — ближняя и дальняя точка владельца; focus — своя доля или мировая Z главной карточки. */
export function depthField(v: DepthValues, near: number, far: number, focusZ?: number): DepthField | null {
  const span = far - near
  if (!(span > 1e-3)) return null
  return {
    near, far, focus: focusZ ?? near + v.focus * span, range: v.zone * span, amount: v.blur / span * 1000,
    nearMul: v.near, farMul: v.far, maxBlur: v.maxBlur, chroma: v.chroma, stretch: v.stretch, dim: v.dim,
    dark: v.dark, farColor: v.farColor, colorEnd: v.colorEnd, fog: v.fog, fogColor: v.fogColor, bright: v.bright,
  }
}

/** Доля глубины для мировой Z: та же, что видит шейдер. */
export const depthFraction = (f: Pick<DepthField, 'near' | 'far'>, z: number) => Math.min(1, Math.max(0, (z - f.near) / Math.max(1e-6, f.far - f.near)))

/** Сигма размытия в точке с мировой Z — формула прежнего эффекта. */
export const sigmaAtZ = (f: DepthField, z: number) => Math.min(f.amount * Math.max(Math.abs(z - f.focus) - f.range / 2, 0) / 1000 * (z < f.focus ? f.nearMul : f.farMul), f.maxBlur)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Эффект «Глубина резкости» → блок «Глубина» того же слоя. Фокус и зона эффекта были в мировых Z: блок получает свои
 * границы `depthRange` шириной 1000 вокруг фокуса, и доли переводятся в них точно, вид не меняется. Возвращает границы или null.
 */
export function migrateDof(effects: { type: string; id: string; enabled: boolean }[], fxOn: boolean, props: Record<string, unknown>): [number, number] | null {
  const list = effects.filter(e => e.type === 'dof')
  if (!list.length) return null
  const e = fxOn ? list.find(e => e.enabled) : undefined
  const take = (key: string) => {
    const p = e && props[`fx:dof:${e.id}.${key}`]
    return isObj(p) ? structuredClone(p) as unknown as Prop<number> : null
  }
  const values = (p: Prop<number> | null, def: number) => p ? [p.v, ...p.keys.map(k => k.v)].filter(v => typeof v === 'number') : [def]
  const amount = take('amount'), focus = take('focus'), range = take('range')
  const rest = ['near', 'far', 'maxBlur', 'chroma', 'stretch', 'dim'].map(key => [key, take(key)] as const)
  for (const x of list) for (const path of Object.keys(props)) if (path.startsWith(`fx:dof:${x.id}.`)) delete props[path]
  if (!e) return null
  const fs = values(focus, 0), lo = Math.min(...fs) - 500, hi = Math.max(...fs) + 500, span = hi - lo
  const map = (p: Prop<number> | null, def: number, f: (v: number) => number): Prop<number> => {
    const out = p ?? { v: def, keys: [] }
    out.v = f(Number(out.v))
    out.keys = out.keys.map(k => ({ ...k, v: f(Number(k.v)) }))
    // Поведения были в мировых единицах: в долях их смысл другой
    delete out.behaviors
    return out
  }
  props['depth.blur'] = map(amount, 12, v => v * span / 1000)
  props['depth.focus'] = map(focus, 0, v => (v - lo) / span)
  props['depth.zone'] = map(range, 100, v => v / span)
  for (const [key, p] of rest) if (p) props[`depth.${key}`] = p
  return [lo, hi]
}
