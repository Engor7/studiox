/// Глубина карусели для блоков «Глубина» и «Края»: ближняя и дальняя точка, глубина главной карточки, сила края у карточки.
/// Границы берутся по самому пути на отрезке `rest`, а не по карточкам: при движении они не дрожат.
import { numAt } from '../anim'
import { applyMat4, type Mat4 } from '../transform'
import type { GroupClip, Vec3 } from '../types'
import type { Places } from './place'
import { isPathForm } from './defs'

export interface CarouselDepth { near: number; far: number; main: number }

/** Мировые Z: world — матрица папки карусели (её единицы → мир). */
export function carouselDepth(pl: Places, world: Mat4): CarouselDepth | null {
  if (!pl.cards.length) return null
  const z = (p: Vec3) => applyMat4(world, p[0], p[1], p[2])[2]
  let near = Infinity, far = -Infinity
  const put = (v: number) => { near = Math.min(near, v); far = Math.max(far, v) }
  const car = pl.group.carousel!
  const h = Math.max(...pl.cards.map(c => c.h * c.scale)) / 2
  if (pl.path && pl.rest && isPathForm(car.form)) {
    const [a, b] = pl.rest, count = 192
    for (let i = 0; i <= count; i++) {
      const q = pl.path.at(a + (b - a) * i / count)
      // Поперёк пути карточка занимает ±h: у «Лицом» — по вертикали карусели, иначе по бинормали
      const across: Vec3 = car.seat === 'face' ? [0, 1, 0] : q.B
      for (const k of [-h, h]) put(z(applyMat4(pl.base, q.p[0] + across[0] * k, q.p[1] + across[1] * k, q.p[2] + across[2] * k)))
    }
  } else {
    // Расклады без пути: углы карточек на своих местах
    for (const c of pl.cards) {
      const [X, Y] = c.axes, w = c.w * c.scale / 2, hh = c.h * c.scale / 2
      for (const sx of [-w, w]) for (const sy of [-hh, hh]) put(z([c.p[0] + X[0] * sx + Y[0] * sy, c.p[1] + X[1] * sx + Y[1] * sy, c.p[2] + X[2] * sx + Y[2] * sy]))
    }
  }
  // Главная — ближайшая к главному месту из видимых: фокус едет вместе с ней
  const shown = pl.cards.filter(c => c.opacity > 0.01), pool = shown.length ? shown : pl.cards
  const main = pool.reduce((m, c) => Math.abs(c.d) < Math.abs(m.d) ? c : m, pool[0])
  const mz = z(main.p)
  put(mz)
  return { near, far, main: mz }
}

export interface EdgeValues { zone: number; flare: number; smear: number; fringe: number; blur: number }

/** Числа блока «Края» в момент t или null, если блок выключен или всё по нулям. */
export function edgeValues(group: GroupClip, t: number, fps: number): EdgeValues | null {
  if (!group.carousel?.edges) return null
  const n = (key: string, def: number) => numAt(group, `car.edge${key}`, t, fps, def)
  const v = { zone: n('Zone', 0.3), flare: n('Flare', 0.45), smear: n('Smear', 90), fringe: n('Fringe', 0.6), blur: n('Blur', 3) }
  return v.flare > 0 || v.smear > 0 || v.fringe > 0 || v.blur > 0 ? v : null
}

/**
 * Где карточка относительно края: d в её центре и прибавка d поперёк карточки (слева направо по её X), половина «видимого».
 * Край растёт по пикселю, а не по карточке: на сомкнутой ленте у соседей на стыке одинаковая сила.
 */
export function edgeSpan(pl: Places, d: number, half: number, at: { t: number; fps: number }) {
  const car = pl.group.carousel!, visible = numAt(pl.group, 'car.visible', at.t, at.fps, 0)
  const along = isPathForm(car.form) && car.seat !== 'face' ? 2 * half / pl.pitch : 0
  return { d, along, reach: Math.max(1, (visible > 0 ? visible : pl.cards.length) / 2) }
}
