/// Цифровой сбой: рваные полосы, блоки и расхождение каналов. Рисунок — из номера смены и зерна, без состояния между кадрами.
import { EDGE_GLSL, EDGE_OPTIONS } from './edgeGlsl'
import { HASH_GLSL } from './noiseGlsl'
import { REVEAL_GLSL, revealOn, revealUniforms } from './reveal'
import type { EffectDef } from './types'

const fragment = (reveal: boolean) => /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uReal;
uniform float uPx, uAmount, uSize, uShift, uDensity, uChroma, uBlocks, uNoise, uWave, uFlow;
uniform uint uStep, uSeed;
uniform int uOutside;
uniform bool uKeep;
${EDGE_GLSL}
${reveal ? REVEAL_GLSL : ''}
uvec3 randomAt(ivec2 cell, uint salt) {
  return pcg(uvec3(uint(cell.x), uint(cell.y), uStep * 747796405u + uSeed * 2891336453u + salt));
}
vec4 at(vec2 p) { return edgeTexture(uInput, p, uReal, uOutside); }
void main() {
  vec2 target = vec2(textureSize(uInput, 0));
  vec2 p = (vUv - uRect.xy) * target / uPx;
  int row = int(floor(p.y / uSize));
  uvec3 band = randomAt(ivec2(0, row), 17u);
  float hit = hash01(band.x) < uDensity ? 1.0 : 0.0;
  float dx = hit * (2.0 * hash01(band.y) - 1.0) * uShift;
  ivec2 cell = ivec2(floor(p / (uSize * vec2(6.0, 2.0))));
  uvec3 block = randomAt(cell, 71u);
  float broken = hash01(block.x) < uBlocks ? 1.0 : 0.0;
  dx += broken * (2.0 * hash01(block.y) - 1.0) * uShift;
  dx += uWave * sin(p.y / (uSize * 5.0) + uFlow * 6.2831853);
  vec2 uv = vUv + vec2(dx * uPx / target.x, 0.0);
  float split = uChroma * (0.3 + 0.7 * hit) * uPx / target.x;
  vec4 base = texture(uInput, vUv), c = at(uv);
  if (uChroma > 0.0) {
    vec4 r = at(uv + vec2(split, 0.0)), b = at(uv - vec2(split, 0.0));
    c = vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
  }
  if (uKeep) c = c.a > 0.0 ? c * (base.a / c.a) : vec4(0.0);
  // Помехи не рождают непрозрачный прямоугольник вокруг текста и вырезанного объекта
  float grain = hash01(randomAt(ivec2(floor(p)), 193u).x);
  c.rgb = mix(c.rgb, vec3(grain) * c.a, uNoise * (0.15 + 0.85 * hit));
  c.rgb = mix(c.rgb, c.a - c.rgb, broken * 0.18);
  vec4 result = mix(base, c, uAmount);
  ${reveal ? `
  // Полоса и её блоки собираются целиком, цветные разрывы остаются на движущемся фронте
  vec2 q = (vec2(cell) + 0.5) * uSize * vec2(6.0, 2.0) * uPx / (uRect.zw * target);
  float order = revealOrder(q, rvHash(cell, 29u));
  float take = smoothstep(0.0, 1.0, revealLocal(uRvOut, order));
  result = take >= 1.0 ? base : mix(result, base, take);
  float show = smoothstep(0.0, 1.0, revealLocal(uRvIn, order));
  result = uRvKeep ? (show <= 0.0 ? base : mix(base, result, show)) : result * show;
  ` : ''}
  o = result;
}`

const detail = { group: 'Помехи', closed: true }

export const glitch: EffectDef = {
  type: 'glitch',
  name: 'Глитч',
  category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'shift', label: 'Сдвиг полос', type: 'number', min: 0, max: 500, step: 1, digits: 1, def: 45 },
    { key: 'density', label: 'Количество сбоев', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
    { key: 'size', label: 'Толщина полос', type: 'number', min: 1, max: 300, step: 1, digits: 1, def: 12 },
    { key: 'chroma', label: 'Цветные края', type: 'number', min: 0, max: 100, step: 0.5, digits: 1, def: 6 },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 30, step: 0.5, digits: 1, unit: '/с', def: 8, rate: true },
    { key: 'blocks', label: 'Битые блоки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.06, ...detail },
    { key: 'noise', label: 'Помехи', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.12, ...detail },
    { key: 'wave', label: 'Волна', type: 'number', min: 0, max: 200, step: 1, digits: 1, def: 0, ...detail },
    { key: 'edges', label: 'Край слоя', type: 'select', def: 0, options: [{ value: 0, label: 'Сохранить' }, { value: 1, label: 'Искажать' }], ...detail },
    { key: 'outside', label: 'За краем', type: 'select', def: 0, options: EDGE_OPTIONS, ...detail },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...detail },
  ],
  presets: [
    { label: 'Цифровой сбой', values: {} },
    { label: 'Цветной разрыв', values: { shift: 18, chroma: 18, density: 0.12, blocks: 0, noise: 0 } },
    { label: 'Битый сигнал', values: { shift: 100, density: 0.5, size: 22, chroma: 12, blocks: 0.22, noise: 0.3, speed: 12 } },
    { label: 'Помехи VHS', values: { shift: 16, density: 0.15, size: 4, chroma: 3, blocks: 0, wave: 12, noise: 0.25, speed: 15 } },
    { label: 'Крупные блоки', values: { shift: 65, density: 0.1, size: 32, chroma: 0, blocks: 0.35, noise: 0, speed: 5 } },
  ],
  defaults: (t) => ({ edges: t.solid ? 0 : 1 }),
  neutral: (v) => v.amount <= 0,
  pad: (v) => v.amount > 0 && v.edges >= 0.5 ? 2 * v.shift + v.wave + v.chroma + 2 : 0,
  animated: (v) => v.amount > 0 && v.speed > 0,
  ownReveal: (v) => v.amount > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const phase = v.speedPhase ?? 0
    return ctx.pass(fragment(revealOn(v)), {
      uInput: input, uRect: ctx.rect, uReal: ctx.real, uPx: ctx.pxPerUnit,
      uAmount: v.amount, uSize: Math.max(1, v.size), uShift: v.shift, uDensity: v.density,
      uChroma: v.chroma, uBlocks: v.blocks, uNoise: v.noise, uWave: v.wave,
      uStep: Math.floor(phase + 1e-6) >>> 0, uSeed: Math.floor(v.seed) >>> 0, uFlow: (phase / 12) % 1,
      uKeep: v.edges < 0.5, uOutside: ctx.bounded ? 2 : Math.round(v.outside),
      ...(revealOn(v) ? revealUniforms(ctx, v, input) : {}),
    })
  },
}
