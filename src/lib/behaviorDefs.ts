/// Описания поведений: параметры живут в props, как параметры эффектов.
import type { Behavior, BehaviorType, Clip } from './types'

export interface BehaviorParam {
  key: string
  label: string
  type: 'number' | 'percent' | 'angle'
  def: number
  min?: number
  max?: number
  step: number
  unit?: string
}
export const BEHAVIORS: Record<BehaviorType, { name: string; params: BehaviorParam[]; modes?: [string, string][] }> = {
  loop: { name: 'Повтор ключей', modes: [['repeat', 'Заново'], ['pingpong', 'Туда-обратно'], ['offset', 'С накоплением']], params: [
    { key: 'pause', label: 'Пауза', type: 'number', def: 0, min: 0, step: 0.01, unit: ' с' },
    { key: 'random', label: 'Случайность паузы', type: 'percent', def: 0, min: 0, max: 1, step: 0.01 },
  ] },
  pulse: { name: 'Пульс', modes: [['sine', 'Синус'], ['triangle', 'Треугольник'], ['square', 'Меандр']], params: [
    { key: 'period', label: 'Период', type: 'number', def: 1, min: 0.02, step: 0.01, unit: ' с' },
    { key: 'amount', label: 'Размах', type: 'number', def: 0.25, min: 0, step: 0.01 },
    { key: 'phase', label: 'Фаза', type: 'angle', def: 0, step: 1 },
  ] },
  flicker: { name: 'Лампочка', params: [
    { key: 'frequency', label: 'Частота', type: 'number', def: 8, min: 0, max: 60, step: 0.1, unit: ' Гц' },
    { key: 'depth', label: 'Глубина', type: 'percent', def: 0.85, min: 0, max: 1, step: 0.01 },
    { key: 'sharpness', label: 'Резкость', type: 'percent', def: 0.8, min: 0, max: 1, step: 0.01 },
  ] },
  wiggle: { name: 'Хаос', params: [
    { key: 'speed', label: 'Скорость', type: 'number', def: 1, min: 0, max: 60, step: 0.01, unit: ' Гц' },
    { key: 'amount', label: 'Размах', type: 'number', def: 30, min: 0, step: 0.5 },
    { key: 'complexity', label: 'Сложность', type: 'number', def: 2, min: 1, max: 6, step: 0.1 },
  ] },
  spin: { name: 'Вращение', modes: [['z', 'Ось Z'], ['x', 'Ось X'], ['y', 'Ось Y']], params: [
    { key: 'speed', label: 'Скорость', type: 'number', def: 0.25, step: 0.01, unit: ' об/с' },
  ] },
}
export const bhPath = (b: Pick<Behavior, 'type' | 'id'>, key: string) => `bh:${b.type}:${b.id}.${key}`
export function behaviorParam(path: string) {
  const m = /^bh:(loop|pulse|flicker|wiggle|spin):([^.]+)\.(.+)$/.exec(path)
  if (!m) return null
  const def = BEHAVIORS[m[1] as BehaviorType]
  const param = def.params.find((p) => p.key === m[3])
  return param ? { ...param, name: def.name, id: m[2] } : null
}

/** Сброс или удаление владельца убирает также ключи его параметров. */
export function pruneBehaviorParams(props: Clip['props']) {
  const prefixes = new Set(Object.values(props).flatMap((p) => (p.behaviors ?? []).map((b) => bhPath(b, ''))))
  let out = props
  for (const path in props) if (path.startsWith('bh:') && !prefixes.has(path.slice(0, path.indexOf('.') + 1))) {
    if (out === props) out = { ...props }
    delete out[path]
  }
  return out
}
