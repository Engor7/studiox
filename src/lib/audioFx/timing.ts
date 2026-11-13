/// Время в звуковых эффектах: огибающие у краёв клипа и генераторы, у которых фаза считается от начала клипа.
/// Всё по времени таймлайна, поэтому воспроизведение с середины и экспорт звучат одинаково.
import { scheduleParam, type VolumePoint } from '../volume'
import type { AudioTime } from './types'

/** Шаг выборки огибающей, с: как у появления и затухания */
const STEP = 1 / 240

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
/** Четверть синуса: 0 → 1 с равной мощностью. В концах ровно 0 и 1, без хвостов cos(π/2) = 6e−17 */
export const rise = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : Math.sin(x * Math.PI / 2))
export const fall = (x: number) => (x <= 0 ? 1 : x >= 1 ? 0 : Math.cos(x * Math.PI / 2))

/** Последние len секунд клипа, не длиннее клипа: отрезанный кусок концовка берёт целиком */
export const tailZone = (t: AudioTime, len: number): [number, number] => [Math.max(t.start, t.end - len), t.end]
/** Первые len секунд клипа */
export const headZone = (t: AudioTime, len: number): [number, number] => [t.start, Math.min(t.end, t.start + len)]

/** f(x) на отрезке [from, to] таймлайна, x от 0 до 1; до отрезка — f(0), после — f(1). */
export function envelope(param: AudioParam, t: AudioTime, [from, to]: [number, number], f: (x: number) => number) {
  const len = Math.max(1e-6, to - from)
  const n = Math.max(8, Math.ceil(len / STEP))
  const points: VolumePoint[] = []
  for (let i = 0; i <= n; i++) points.push({ t: from + len * i / n, v: f(i / n) })
  scheduleParam(param, points, t.at, t.now, f(clamp01((t.now - t.at(0) - from) / len)))
}

/**
 * Генератор sin(2π·f·(T − начало клипа) + phase). У OscillatorNode фазы нет: она задаётся волной с одной гармоникой
 * (sin φ — косинусная часть, cos φ — синусная), запуск — с текущего момента или с начала клипа.
 */
export function lfo(ctx: BaseAudioContext, f: number, phase = 0) {
  const node = new OscillatorNode(ctx, { frequency: f })
  let started = false
  return {
    node,
    start(t: AudioTime) {
      if (started) return
      started = true
      const when = Math.max(t.now, t.at(t.start))
      const p = 2 * Math.PI * f * (when - t.at(t.start)) + phase
      node.setPeriodicWave(new PeriodicWave(ctx, { real: [0, Math.sin(p)], imag: [0, Math.cos(p)], disableNormalization: true }))
      node.start(when)
    },
  }
}
