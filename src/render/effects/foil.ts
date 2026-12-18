/// Фольга. Яркость и силуэт задают высоту тиснения, наклон поверхности преломляет отражённые полосы света.
import { bgBox, foldPhase, hex } from './bgCommon'
import { colors, fraction, scale, speed, strength } from './flowCommon'
import { LIGHT } from './heatStats'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${LIGHT}
uniform sampler2D uInput, uSoft;
uniform bool uSolid;
uniform vec4 uRect, uShadow, uMetal, uShine;
uniform vec2 uBox, uDir, uStep;
uniform float uTime, uScale, uAmount, uRelief, uRainbow, uGloss;

float heightAt(vec2 offset) {
  vec4 c = texture(uSoft, vUv + offset);
  // У сплошного фото прозрачный запас вокруг текстуры не должен превращаться в рамку.
  if (uSolid) return lightness(c);
  return 0.6 * c.a + dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
}
void main() {
  vec4 src = texture(uInput, vUv);
  vec2 slope = vec2(heightAt(uStep * vec2(1, 0)) - heightAt(uStep * vec2(-1, 0)),
                    heightAt(uStep * vec2(0, 1)) - heightAt(uStep * vec2(0, -1)));
  vec2 p = ((vUv - uRect.xy) / uRect.zw - 0.5) * uBox / (min(uBox.x, uBox.y) * uScale);
  vec2 normal = normalize(vec3(slope * uRelief * 5.0, 1.0)).xy;
  vec2 q = p + normal * (uSolid ? 0.42 : 0.25);
  float x = dot(q, uDir), y = dot(q, vec2(-uDir.y, uDir.x));
  float sweep = 6.4 * x + 1.6 * sin(y * 4.7 + 0.4 * uTime) - 1.2 * uTime;
  float reflection = 0.5 + 0.35 * cos(sweep) + 0.15 * sin(2.0 * sweep + 0.7);
  float tone = clamp(0.61 * lightness(src) + 0.62 * reflection - 0.11, 0.0, 1.0);
  vec3 metal = mix(uShadow.rgb, uMetal.rgb, smoothstep(0.0, 0.68, tone));
  vec3 tint = 0.5 + 0.5 * cos((5.0 / 3.0) * sweep + y * 4.0 + vec3(0.0, 4.19, 2.09));
  // На крутом скосе буквы спектр сжимается до пикселя. Оставляем там серебристый блик,
  // иначе при прореживании цвета в MP4 соседние оттенки образуют грязную кайму.
  float spectrum = uSolid ? 1.0 : 1.0 - 0.92 * smoothstep(0.12, 0.83, length(normal));
  metal *= mix(vec3(1.0), 0.31 + 1.21 * tint, uRainbow * spectrum);
  float strip = pow(max(0.0, 0.5 + 0.5 * cos(sweep - 0.4)), 18.0);
  float glint = min(1.0, uGloss * (1.3 * strip + 0.68 * smoothstep(0.68, 0.96, tone)));
  vec3 color = mix(metal, uShine.rgb, glint);
  o = vec4(mix(src.rgb, clamp(color, 0.0, 1.0) * src.a, uAmount), src.a);
}`

export const foil: EffectDef = {
  type: 'foil',
  name: 'Фольга',
  category: 'Стилизация',
  params: [
    strength, speed, scale,
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 1, def: 30 },
    fraction('relief', 'Тиснение', 0.62), fraction('gloss', 'Блеск', 0.59), fraction('rainbow', 'Переливы', 0.88),
    { key: 'c1', label: 'Тени', type: 'color', def: hex('#100e24') },
    { key: 'c2', label: 'Металл', type: 'color', def: hex('#b7c8fa') },
    { key: 'c3', label: 'Блик', type: 'color', def: hex('#fffefa') },
  ],
  presets: [
    { id: 'default', label: 'Голограмма', values: {} },
    { id: 'gold', label: 'Золото', values: { ...colors('#341406', '#ffbc49', '#fffcd2'), rainbow: 0, gloss: 0.72, speed: 0.7, scale: 0.74, angle: -32 } },
    { id: 'chrome', label: 'Хром', values: { ...colors('#070a10', '#96a7bf', '#ffffff'), relief: 0.95, rainbow: 0, gloss: 1, angle: 80, scale: 0.55 } },
    { id: 'pearl', label: 'Перламутр', values: { ...colors('#492d66', '#ffd6f8', '#ffffee'), relief: 0.35, rainbow: 0.45, gloss: 0.55, scale: 1.24, speed: -0.5 } },
  ],
  neutral: v => v.amount <= 0,
  animated: v => v.amount > 0 && v.speed !== 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const box = bgBox(ctx, input)
    const radius = Math.min(...box) * ctx.pxPerUnit * (ctx.solid ? 0.007 : 0.017)
    const angle = v.angle * Math.PI / 180
    return ctx.pass(FRAGMENT, {
      uInput: input, uSolid: ctx.solid, uRect: ctx.rect, uBox: box, uAmount: v.amount,
      uSoft: v.relief > 0 ? ctx.blur(input, radius) : input, uStep: [radius / input.width, radius / input.height],
      uTime: foldPhase(v, 'speed', 5 * Math.PI), uScale: v.scale, uDir: [Math.cos(angle), Math.sin(angle)],
      uRelief: v.relief, uGloss: v.gloss, uRainbow: v.rainbow, uShadow: v.c1, uMetal: v.c2, uShine: v.c3,
    })
  },
}
