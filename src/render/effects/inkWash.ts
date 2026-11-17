/// Чернильный переход: тонкие струйки и цветной пигмент на общем с «Гуашью» поле воды.
import { ink } from './ink'
import type { EffectDef } from './types'

const defaults: Record<string, number> = { scale: 240, soft: 0.4, flow: 140, blur: 18, ring: 0.15, detail: 1, drift: 70, swirl: 0.2 }
const params = ink.params.map(p => p.key in defaults ? { ...p, def: defaults[p.key] } : p)
const water = params.findIndex(p => p.group === 'Вода')

export const inkWash: EffectDef = {
  ...ink,
  type: 'inkWash', name: 'Чернила',
  params: [
    ...params.slice(0, water),
    { key: 'pigment', label: 'Цвет чернил', type: 'color', def: [0.025, 0.055, 0.16, 1] },
    { key: 'density', label: 'Плотность чернил', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.85 },
    ...params.slice(water),
  ],
  presets: [
    { label: 'Синие чернила', values: {} },
    { label: 'Чёрная тушь', values: { pigment: [0.015, 0.015, 0.02, 1], density: 1, soft: 0.25, blur: 10, flow: 180 } },
    { label: 'Фиолетовые', values: { pigment: [0.22, 0.025, 0.42, 1], scale: 360, soft: 0.6, blur: 35 } },
    { label: 'Сепия', values: { pigment: [0.24, 0.09, 0.025, 1], density: 0.7, flow: 80, ring: 0.5 } },
    { label: 'Дымка', values: { scale: 700, soft: 1, blur: 90, flow: 40, density: 0.5 } },
  ],
}
