/// Желе: отставание тела от движения слоя — отклик затухающей пружины, считается заново на каждый кадр без памяти между кадрами.
import { evalTransform } from './transform'
import type { Clip } from './types'

/** x, y — отставание в единицах слоя по его осям; s — отставание масштаба (логарифм); r — поворота, градусы. */
export interface JellyMotion { x: number; y: number; s: number; r: number }

const STILL: JellyMotion = { x: 0, y: 0, s: 0, r: 0 }
const SAMPLES = 40
const memo = new WeakMap<Clip, { key: string; v: JellyMotion }>()

/** Пружина x'' = −ω²x − 2ζωx' − a(t). Свёртка скорости с производной импульсного отклика: x = −∫ v(t−τ) h'(τ) dτ. */
export function jellyMotion(c: Clip, time: number, fps: number, size: { width: number; height: number }, freq: number, damp: number): JellyMotion {
  const key = `${time}|${freq}|${damp}|${size.width}|${size.height}`
  const hit = memo.get(c)
  if (hit?.key === key) return hit.v
  const w = 2 * Math.PI * Math.max(0.1, freq), z = Math.min(0.98, Math.max(0.02, damp)), wd = w * Math.sqrt(1 - z * z)
  // Окно до затухания в тысячу раз: дальше прошлое уже не шевелит тело
  const span = Math.min(4, 6.9 / (z * w)), dt = span / SAMPLES
  const states = Array.from({ length: SAMPLES + 1 }, (_, k) => {
    const v = evalTransform(c, time - k * dt, fps, size)
    return [v.position[0], v.position[1], Math.log(Math.max(1e-3, Math.abs(v.scale[0] * v.scale[1]))) / 2, v.rotZ]
  })
  const lag = [0, 0, 0, 0]
  for (let k = 0; k < SAMPLES; k++) {
    const tau = (k + 0.5) * dt, e = Math.exp(-z * w * tau)
    const dh = e * (Math.cos(wd * tau) - (z * w / wd) * Math.sin(wd * tau))
    for (let i = 0; i < 4; i++) lag[i] -= (states[k][i] - states[k + 1][i]) * dh
  }
  if (lag.every(v => v === 0)) { memo.set(c, { key, v: STILL }); return STILL }
  // В оси слоя: тело отстаёт в своей плоскости, а не в осях кадра
  const now = evalTransform(c, time, fps, size), a = -now.rotZ * Math.PI / 180
  const sx = Math.max(1e-3, Math.abs(now.scale[0])), sy = Math.max(1e-3, Math.abs(now.scale[1]))
  const v = { x: (lag[0] * Math.cos(a) - lag[1] * Math.sin(a)) / sx, y: (lag[0] * Math.sin(a) + lag[1] * Math.cos(a)) / sy, s: lag[2], r: lag[3] }
  memo.set(c, { key, v })
  return v
}
