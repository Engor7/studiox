/// Окраска сохраняет альфу даже у полупрозрачных краёв букв. Остальные шаги — обычные эффекты слоя.
import type { Appearance } from '../lib/proximity'
import type { FxStep } from './FxRunner'
import type { EffectDef, FxValues } from './effects/types'
import { deepGlow } from './effects/deepGlow'
import { gaussBlur } from './effects/gaussBlur'
import { pixelate } from './effects/pixelate'

const tint: EffectDef = {
  type: 'proximityTint', name: 'Цвет', category: 'Цвет', params: [],
  render: (ctx, input, v) => ctx.pass(`
    uniform sampler2D uInput;
    uniform vec4 uTint;
    void main() {
      vec4 c = texture(uInput, vUv);
      o = vec4(mix(c.rgb, uTint.rgb * c.a, uTint.a), c.a);
    }`, { uInput: input, uTint: v.tint }),
}

const defaults = (def: EffectDef) => Object.fromEntries(def.params.map(p => [p.key, p.def]))
const glowBase = defaults(deepGlow)
const pixelBase = defaults(pixelate)

export function appearanceSteps(changes: Appearance[]): FxStep[] {
  return changes.map(a => {
    if (a.tint) return { def: tint, values: { tint: a.tint } as unknown as FxValues }
    if (a.glow) return { def: deepGlow, values: { ...glowBase, intensity: a.glow, radius: 60 } as unknown as FxValues }
    if (a.blur) return { def: gaussBlur, values: { amount: a.blur, repeat: 0 } as unknown as FxValues }
    const size = a.pixels ?? 0
    return { def: pixelate, values: { ...pixelBase, amount: Math.min(1, size / 4), size: Math.max(1, size) } as unknown as FxValues }
  })
}
