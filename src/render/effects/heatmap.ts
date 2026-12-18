/// Тепловая волна. У букв нагревается край силуэта, у фото и вырезов — детали по яркости.
import { bgBox, foldPhase } from './bgCommon'
import { colors, fraction, paletteGlsl, paletteParams, paletteUniforms, scale, speed, strength } from './flowCommon'
import { heatStats, LIGHT } from './heatStats'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${LIGHT}
${paletteGlsl(10)}
uniform sampler2D uInput, uStats, uEdge, uInner, uOuter;
uniform vec4 uRect;
uniform vec2 uBox, uDir;
uniform int uSource;
uniform float uTime, uNoise, uScale, uAmount, uInnerGlow, uOuterGlow, uContour, uSmoothness;

vec4 heatColor(float heat) {
  vec4 original = ramp(heat, 0.5);
  if (uSmoothness <= 0.0 || heat <= 0.0 || heat >= 1.0) return original;
  // Кубический B-сплайн проходит стыки без остановки. На концах продолжаем
  // прямую через две крайние точки, чтобы сохранить чистые цвета палитры.
  float t = heat * float(uCount);
  int i = min(int(t), uCount - 1);
  float f = t - float(i), g = 1.0 - f;
  vec4 a = uPalette[i], b = uPalette[i + 1];
  vec4 curve = mix(a, b, f);
  if (i > 0) curve += (uPalette[i - 1] - 2.0 * a + b) * (g * g * g / 6.0);
  if (i + 1 < uCount) curve += (a - 2.0 * b + uPalette[i + 2]) * (f * f * f / 6.0);
  vec4 color = mix(original, curve, uSmoothness);
  // Дизеринг в пределах одного уровня восьмибитного канала, неподвижный и независимый от зерна.
  uvec3 bits = pcg(uvec3(ivec2(gl_FragCoord.xy), 709u));
  float dither = (hash01(bits.x) - hash01(bits.y)) / 255.0;
  color.rgb += uSmoothness * dither * min(vec3(1.0), 255.0 * (abs(a.rgb - b.rgb) + abs(curve.rgb - a.rgb)));
  return color;
}

void main() {
  vec4 src = texture(uInput, vUv);
  vec4 stats = texelFetch(uStats, ivec2(0), 0);
  float peak = max(stats.a, 1e-6);
  float image = uSource == 0 ? smoothstep(0.01, 0.06, sqrt(max(stats.g, 0.0))) : float(uSource == 2);
  vec4 edge = texture(uEdge, vUv);
  vec4 inner = texture(uInner, vUv);
  float outer = texture(uOuter, vUv).a / peak;
  float coverage = clamp(src.a / peak, 0.0, 1.0);
  vec2 p = ((vUv - uRect.xy) / uRect.zw - 0.5) * uBox;
  vec2 q = p / (min(uBox.x, uBox.y) * uScale);
  float along = dot(q, uDir), side = dot(q, vec2(uDir.y, -uDir.x));
  float phase = along * 3.3 - uTime + 0.28 * sin(2.4 * side + 0.5 * uTime);
  float wave = pow(0.5 + 0.5 * cos(phase), 2.0);
  // Тонкая кромка остаётся резкой независимо от ширины рассеянного света.
  float rim = min(1.0, 2.0 * abs(coverage - edge.a / peak));
  float silhouette = (0.02 + 0.94 * wave) * (1.0 - smoothstep(0.36, 0.94, inner.a / peak)) * min(1.0, uInnerGlow * 4.0);
  float luma = lightness(src);
  float textureHeat = 0.19 + 0.64 * wave + (stats.r - luma) * (0.14 + 0.25 * wave);
  textureHeat += (lightness(edge) - luma) * uContour * 0.48 + (lightness(inner) - luma) * uInnerGlow * 0.32;
  float outside = (0.51 + 0.63 * wave) * sqrt(max(outer, 0.0)) * min(1.0, uOuterGlow * 4.0);
  float heat = mix(outside, mix(silhouette, textureHeat, image), coverage);
  heat += uContour * max(rim, 1.0 - abs(2.0 * coverage - 1.0)) * (0.42 + 0.54 * wave) * (1.0 - 0.92 * image);
  float grain = hash01(pcg(uvec3(ivec2(floor(p)), 317u)).x) - 0.5;
  vec4 color = heatColor(heat + grain * uNoise * 0.24);
  color.rgb = clamp(color.rgb + grain * uNoise * 0.25, 0.0, 1.0);
  float alpha = stats.a * max(coverage, smoothstep(0.002, 0.075, outer) * min(1.0, uOuterGlow * 12.0));
  alpha *= color.a;
  o = mix(src, vec4(color.rgb * alpha, alpha), uAmount);
}`

export const heatmap: EffectDef = {
  type: 'heatmap',
  name: 'Тепловая волна',
  category: 'Стилизация',
  params: [
    strength,
    { key: 'source', label: 'Основа', type: 'select', def: 0, options: ['Авто', 'Силуэт', 'Изображение'].map((label, value) => ({ label, value })) },
    speed, scale,
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 1, def: 0 },
    fraction('innerGlow', 'Свет внутри', 0.5), fraction('outerGlow', 'Свет снаружи', 0.5), fraction('contour', 'Контур', 0.5),
    fraction('smoothness', 'Плавность', 1), fraction('noise', 'Зерно', 0),
    ...paletteParams(7, '#112069', '#1f3ca3', '#3265e7', '#6bd8ff', '#ffe77a', '#ff9a1f', '#ff4d00', '#f32c4a', '#ff8cb4', '#fff8db'),
  ],
  presets: [
    { id: 'default', label: 'Жар', values: {} },
    { id: 'sepia', label: 'Сепия', values: { speed: 0.5, noise: 0.75, count: 2, ...colors('#9b8046', '#ffffff') } },
  ],
  pad: (v, box) => v.amount > 0 ? 2 + Math.min(box.width, box.height) * 1.29 * v.outerGlow : 0,
  neutral: v => v.amount <= 0,
  animated: v => v.amount > 0 && v.speed !== 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const box = bgBox(ctx, input)
    const unit = Math.min(...box) * ctx.pxPerUnit
    const angle = v.angle * Math.PI / 180
    const inner = ctx.blur(input, unit * 0.43 * v.innerGlow)
    return ctx.pass(FRAGMENT, {
      uInput: input, uStats: heatStats(ctx, input), uRect: ctx.rect, uBox: box,
      uEdge: ctx.blur(input, unit * 0.014), uInner: inner,
      uOuter: v.outerGlow === v.innerGlow ? inner : ctx.blur(input, unit * 0.43 * v.outerGlow),
      uSource: v.source === 0 && ctx.solid ? 2 : Math.round(v.source),
      uScale: v.scale, uDir: [-Math.sin(angle), Math.cos(angle)], uTime: foldPhase(v, 'speed', 2 * Math.PI) * 2 - 1.1,
      uSmoothness: v.smoothness, uNoise: v.noise, uAmount: v.amount, uInnerGlow: v.innerGlow, uOuterGlow: v.outerGlow, uContour: v.contour,
      ...paletteUniforms(v, 10),
    })
  },
}
