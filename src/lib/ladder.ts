/// Лесенка (⌥⌘ и потянуть): выделенные слои расходятся ровными ступенями в целых кадрах.
/// Номер ступени — расстояние от того края порядка, который стоит; схваченный едет за мышью.
/// Всё считается от снимка клипов на момент нажатия, поэтому смещение — прибавка к тому, где клипы стояли.
import { clipEnd, hasSource, sourceDuration } from './project'
import { fixColors, shiftTrees } from './groups'
import { fits, toNewTrack } from './tracks'
import { childLimits, growParents } from './tree'
import type { Asset, Clip } from './types'

export type LadderEdge = 'start' | 'body' | 'end'

/**
 * Номера ступеней: стоит дальний от схваченного край порядка, при равном расстоянии — первый.
 * Возвращает номер каждого и номер схваченного (он не меньше 1, если слоёв два и больше).
 */
export function ladderSteps(order: string[], grabbed: string) {
  const k = order.indexOf(grabbed)
  const last = order.length - 1
  const fromFirst = k >= last - k
  const index = new Map(order.map((id, i) => [id, fromFirst ? i : last - i]))
  return { index, grab: index.get(grabbed) ?? 0 }
}

/** Пределы шага в кадрах, общие на всех: условие у каждого клипа линейно по шагу. */
export function ladderLimits(base: Clip[], index: Map<string, number>, edge: LadderEdge, assets: Record<string, Asset>, fps: number) {
  const F = (t: number) => Math.round(t * fps)
  let lo = -Infinity
  let hi = Infinity
  const atLeast = (v: number, i: number) => (lo = Math.max(lo, Math.ceil(v / i - 1e-9)))
  const atMost = (v: number, i: number) => (hi = Math.min(hi, Math.floor(v / i + 1e-9)))
  for (const [id, i] of index) {
    const c = base.find((x) => x.id === id)
    if (!c || i === 0) continue
    const lim = childLimits(base, c)
    const S = F(c.start)
    const D = F(c.duration)
    const max = Number.isFinite(lim.max) ? F(lim.max) : Infinity
    // Сколько кадров исходника осталось после srcIn: дальше клип вырасти не может
    const src = hasSource(c) ? sourceDuration(assets[c.assetId]) : null
    const room = src !== null && hasSource(c) ? Math.floor((src - c.srcIn) * fps + 1e-6) : Infinity
    if (edge !== 'end') atLeast(F(lim.min) - S, i)
    if (edge === 'body') atMost(max - S - D, i)
    if (edge === 'start') {
      atMost(D - 1, i)
      atLeast(D - room, i)
    }
    if (edge === 'end') {
      atLeast(1 - D, i)
      atMost(room - D, i)
      atMost(max - S - D, i)
    }
  }
  // Исходное положение допустимо всегда: лесенка не прыгает в момент нажатия
  return { lo: Math.min(0, lo), hi: Math.max(0, hi) }
}

/**
 * Лесенка с шагом f кадров. Тело — клип целиком; левый край — клип приезжает с ключами и кадрами видео,
 * лишний конец срезается; правый край — двигается только конец. Группа едет с содержимым, папки растут.
 */
export function applyLadder(base: Clip[], index: Map<string, number>, edge: LadderEdge, f: number, fps: number): Clip[] {
  if (!f) return base
  const q = (t: number) => Math.round(t * fps) / fps
  let next = base
  for (const [id, i] of index) {
    const c = base.find((x) => x.id === id)
    if (!c || i === 0) continue
    const d = (f * i) / fps
    if (edge !== 'end') next = shiftTrees(next, [id], d)
    if (edge !== 'body') {
      const duration = q(edge === 'start' ? c.duration - d : c.duration + d)
      next = next.map((x) => (x.id === id ? ({ ...x, duration } as Clip) : x))
    }
  }
  for (const id of index.keys()) next = growParents(next, id, fps)
  return next
}

/**
 * Отпускание: наехавший клип уходит на новую строку над своей, по порядку ступеней.
 * Стоящий клип не двигался, поэтому не уходит никуда.
 */
export function settleLadder(clips: Clip[], index: Map<string, number>): Clip[] {
  let next = clips
  const up: string[] = []
  for (const [id] of [...index].filter(([, i]) => i > 0).sort((a, b) => a[1] - b[1])) {
    const c = next.find((x) => x.id === id)
    if (!c || fits(next, c.track, c.start, clipEnd(c), c.id)) continue
    next = toNewTrack(next, [id]).clips
    up.push(id)
  }
  return up.length ? fixColors(next, up) : clips
}

/** Шаг готовой лесенки в кадрах, если клипы уже стояли ровно (соседние по номеру отличаются на одно и то же). */
export function regularStep(base: Clip[], index: Map<string, number>, edge: LadderEdge, fps: number): number | null {
  const at = (c: Clip) => Math.round((edge === 'end' ? clipEnd(c) : c.start) * fps)
  const byStep = [...index].sort((a, b) => a[1] - b[1]).map(([id]) => base.find((x) => x.id === id))
  if (byStep.some((c) => !c) || byStep.length < 2) return null
  const v = (byStep as Clip[]).map(at)
  const s = v[1] - v[0]
  return v.every((x, i) => i === 0 || x - v[i - 1] === s) ? s : null
}

const plural = (n: number) => {
  const a = n % 10
  const b = n % 100
  return a === 1 && b !== 11 ? 'слой' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'слоя' : 'слоёв'
}

const sec = (t: number) => `${Math.abs(t).toFixed(2).replace('.', ',')} с`

/** Подсказка у мыши. step — показываемый шаг в кадрах: итоговый у ровной лесенки, иначе прибавка. */
export function ladderHint(step: number, count: number, fps: number, limited: boolean) {
  const sign = step > 0 ? '+' : step < 0 ? '−' : ''
  return `лесенка · шаг ${sign}${sec(step / fps)} (${Math.abs(step)} к) · всего ${sec((step * (count - 1)) / fps)} · ${count} ${plural(count)}${limited ? ' · предел' : ''}`
}
