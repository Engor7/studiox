/// Служебные эффекты краёв раскладки: размытие, шлейф, спектральная кайма и свет.
import { smearPass } from './smear'
import type { EffectDef } from './types'

const LIGHT = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uShift;
uniform float uFlare;
vec4 sampleAt(vec2 uv) {
  vec2 coverage = clamp((0.5 - abs(uv - 0.5)) * vec2(textureSize(uInput, 0)) + 0.5, 0.0, 1.0);
  return texture(uInput, uv) * coverage.x * coverage.y;
}
void main() {
  vec4 c = sampleAt(vUv), r = sampleAt(vUv + uShift), b = sampleAt(vUv - uShift);
  float alpha = max(c.a, max(r.a, b.a));
  if (alpha <= 0.0) { o = vec4(0.0); return; }
  vec3 rgb = vec3(r.r, c.g, b.b) / alpha;
  rgb += (1.0 - rgb) * uFlare * 0.5;
  rgb = clamp(rgb * (1.0 + uFlare * 0.6), 0.0, 1.0);
  o = vec4(rgb * alpha, alpha);
}`

export const layoutEdge: EffectDef = {
  type: 'layEdge', name: 'К краям', category: 'Размытие', params: [],
  pad: v => v.blur * 3 + v.smear + 2,
  neutral: v => !(v.blur > 0 || v.smear > 0 || v.fringe > 0 || v.flare > 0),
  render(ctx, input, v) {
    if (!(v.blur > 0 || v.smear > 0 || v.fringe > 0 || v.flare > 0)) return input
    const angle = v.angle * Math.PI / 180
    const dir: [number, number] = [Math.cos(angle), Math.sin(angle)]
    let img = v.blur > 0 ? ctx.blur(input, v.blur * ctx.pxPerUnit) : input
    if (v.smear > 0) img = smearPass(ctx, img, { length: v.smear, dir, fade: 0.6 })
    if (v.fringe > 0 || v.flare > 0) {
      const shift = v.fringe * (4 + v.smear * 0.05) * ctx.pxPerUnit
      img = ctx.pass(LIGHT, { uInput: img, uShift: [dir[0] * shift / img.width, dir[1] * shift / img.height], uFlare: v.flare })
    }
    return img
  },
}
