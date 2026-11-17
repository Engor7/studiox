/// Клетки вспыхивают и исчезают целиком: порядок из PCG, сетка в единицах слоя, ход вручную или по длине клипа.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uFlashColor, uLineColor;
uniform vec2 uBox, uDir;
uniform float uProgress, uSize, uRatio, uLife, uMixRand, uFlash, uShrink, uLevels, uLines, uLineWidth, uPx;
uniform int uOrder;
uniform uint uSeed;

float cellRand(ivec2 c, uint salt) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uSeed + salt)).x);
}
void main() {
  if (uProgress >= 1.0) { o = vec4(0.0); return; }
  vec4 base = texture(uInput, vUv);
  vec2 p = ((vUv - uRect.xy) / uRect.zw - 0.5) * uBox;
  vec2 cs = uSize * exp2(vec2(uRatio, -uRatio));
  ivec2 cell = ivec2(floor(p / cs + 0.5));
  vec2 center = vec2(cell) * cs;
  float r = cellRand(cell, 0u);
  if (r < uLevels * 0.5) {
    ivec2 child = ivec2(floor((p - center + cs * 0.5) / (cs * 0.5)));
    cs *= 0.5;
    center += (vec2(child) - 0.5) * cs;
    r = cellRand(cell * 2 + child, 193u);
  }

  float ord = r;
  if (uOrder == 1) ord = dot(center, uDir) / max(dot(abs(uDir), uBox), 1e-6) + 0.5;
  else if (uOrder == 2 || uOrder == 3) {
    ord = length(center) / max(length(uBox) * 0.5, 1e-6);
    if (uOrder == 3) ord = 1.0 - ord;
  } else if (uOrder == 4) {
    float row = floor((center.y + uBox.y * 0.5) / cs.y);
    ord = row / max(ceil(uBox.y / cs.y) - 1.0, 1.0);
  }
  if (uOrder != 0) ord = mix(clamp(ord, 0.0, 1.0), r, uMixRand);
  float t = clamp((uProgress * (1.0 + uLife) - ord) / uLife, 0.0, 1.0);
  if (t >= 0.6) { o = vec4(0.0); return; }
  vec2 local = abs(p - center);
  if (any(greaterThan(local, cs * 0.5 * (1.0 - uShrink * t / 0.6)))) {
    o = vec4(0.0); return;
  }

  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  float flash = sin(3.14159265359 * t / 0.6);
  rgb = mix(rgb, uFlashColor.rgb, clamp(uFlash * uFlashColor.a * flash * flash, 0.0, 1.0));
  vec2 edge = cs * 0.5 - local;
  float aa = 0.75 / uPx;
  float grid = 1.0 - smoothstep(uLineWidth * 0.5 - aa, uLineWidth * 0.5 + aa, min(edge.x, edge.y));
  float fade = smoothstep(0.0, 0.08, uProgress) * (1.0 - smoothstep(0.92, 1.0, uProgress));
  rgb = mix(rgb, uLineColor.rgb, grid * uLines * uLineColor.a * fade);
  o = vec4(rgb * base.a, base.a);
}`

function progress(v: FxValues) {
  const p = v.auto >= 0.5 ? v.cp : v.p
  return v.dir >= 0.5 ? 1 - p : p
}

const form = { group: 'Клетки', closed: true }
const grid = { group: 'Сетка', closed: true }

export const cells: EffectDef = {
  type: 'cells', name: 'Клетки', category: 'Переход', clipProgress: true,
  params: [
    { key: 'auto', label: 'По длине слоя', type: 'toggle', def: 1 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => v.auto < 0.5 },
    { key: 'dir', label: 'Что делает', type: 'select', def: 0, options: ['Исчезает', 'Появляется'].map((label, value) => ({ value, label })) },
    { key: 'size', label: 'Размер клетки', type: 'number', min: 8, max: 1000, step: 1, digits: 0, def: 135 },
    { key: 'order', label: 'Порядок', type: 'select', def: 0, options: ['Случайно', 'Волной', 'Из центра', 'К центру', 'Рядами'].map((label, value) => ({ value, label })) },
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: 0, when: v => Math.round(v.order) === 1 },
    { key: 'flash', label: 'Вспышка', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'flashColor', label: 'Цвет вспышки', type: 'color', def: [1, 1, 1, 1] },
    { key: 'life', label: 'Длина жизни клетки', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.2, ...form },
    { key: 'mixRand', label: 'Доля случайности', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...form, when: v => Math.round(v.order) !== 0 },
    { key: 'ratio', label: 'Вытянуть', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'shrink', label: 'Сжимается', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'levels', label: 'Крупные и мелкие', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'lines', label: 'Сетка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...grid },
    { key: 'lineColor', label: 'Цвет сетки', type: 'color', def: [1, 1, 1, 1], ...grid },
    { key: 'lineWidth', label: 'Толщина', type: 'number', min: 0.5, max: 20, step: 0.5, digits: 1, def: 2, ...grid },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...grid },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Крупные', values: { size: 270, life: 0.3 } },
    { label: 'Мелкая россыпь', values: { size: 54, life: 0.1 } },
    { label: 'Волна', values: { order: 1, angle: 0, mixRand: 0.2 } },
    { label: 'Из центра', values: { order: 2 } },
    { label: 'С сеткой', values: { lines: 0.8, flash: 0.5 } },
    { label: 'Разные', values: { levels: 0.7 } },
  ],
  neutral: v => progress(v) <= 0,
  animated: v => v.auto >= 0.5,
  render(ctx, input, v) {
    const p = progress(v)
    if (p <= 0) return input
    const angle = v.angle * Math.PI / 180
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uBox: box, uPx: ctx.pxPerUnit,
      uProgress: p, uSize: v.size, uRatio: v.ratio, uLife: v.life, uMixRand: v.mixRand,
      uDir: [Math.cos(angle), Math.sin(angle)], uOrder: Math.round(v.order), uSeed: Math.floor(v.seed) >>> 0,
      uFlash: v.flash, uFlashColor: [...v.flashColor], uShrink: v.shrink, uLevels: v.levels,
      uLines: v.lines, uLineColor: [...v.lineColor], uLineWidth: v.lineWidth,
    })
  },
}
