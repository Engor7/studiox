/// Шлейф из цветных частиц: место рождения переносится из прошлого положения слоя в нынешнее.
/// Жизни частиц задаются целочисленным хэшем и накопленной фазой, без памяти между кадрами.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const VERTEX = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput, uDepth;
uniform vec4 uRect, uColor;
uniform vec2 uBox, uOrigin, uTarget, uPointRange, uDirection;
uniform float uHist[96];
uniform float uClock, uLife, uSize, uPx, uVariety, uTwinkle, uVel, uBias, uGravity, uTurb, uReach;
uniform uint uSeed, uCycle;
uniform int uFrom, uColorMode, uStill;
out vec4 vColor;
out float vScale, vDiameter;

vec2 past(vec2 p, float age) {
  float f = clamp(age / uLife, 0.0, 1.0) * 15.0;
  int a = int(floor(f)) * 6, b = min(a + 6, 90);
  vec2 pa = vec2(uHist[a] * p.x + uHist[a + 2] * p.y + uHist[a + 4],
                 uHist[a + 1] * p.x + uHist[a + 3] * p.y + uHist[a + 5]);
  vec2 pb = vec2(uHist[b] * p.x + uHist[b + 2] * p.y + uHist[b + 4],
                 uHist[b + 1] * p.x + uHist[b + 3] * p.y + uHist[b + 5]);
  return mix(pa, pb, fract(f));
}
float random(ivec2 c, uint seed) { return hash01(pcg(uvec3(uvec2(c), seed)).x); }
float vnoise(vec2 x, uint seed) {
  ivec2 i = ivec2(floor(x)); vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(random(i, seed), random(i + ivec2(1, 0), seed), f.x),
             mix(random(i + ivec2(0, 1), seed), random(i + ivec2(1, 1), seed), f.x), f.y);
}
void main() {
  uint id = uint(gl_VertexID);
  float offset = hash01(pcg(uvec3(id, uSeed, 1987u)).x);
  float clock = uClock + offset, age = fract(clock) * uLife;
  uint cycle = uCycle + uint(floor(clock));
  uvec3 h = pcg(uvec3(id, cycle, uSeed)), h2 = pcg(h);
  vec3 r = vec3(h) / 4294967296.0, s = vec3(h2) / 4294967296.0;
  vec2 uv = uRect.xy + r.xy * uRect.zw;
  vec4 color = texture(uInput, uv);
  vec2 home = uOrigin + r.xy * uBox;
  vec2 born = past(home, age);
  bool moving = length(past(home, age + uLife / 15.0) - born) >= 0.5;
  float angle = s.x * 6.2831853;
  vec2 direction = mix(vec2(cos(angle), sin(angle)), uDirection, uBias);
  vec2 travel = born - home + direction * uVel * age;
  vec2 swirl = vec2(vnoise(home / 120.0 + vec2(age * 2.0), uSeed),
                    vnoise(home / 120.0 + vec2(31.0 + age * 2.0), uSeed)) - 0.5;
  travel += swirl * uVel * 0.35 * uTurb * age + vec2(0.0, uGravity * 300.0 * age * age);
  travel *= min(1.0, uReach / max(length(travel), 1e-6));
  float opacity = pow(max(0.0, sin(3.14159265 * age / uLife)), 0.6);
  float light = 0.5 + 0.5 * sin(age / uLife * 12.5663706 + s.y * 6.2831853);
  opacity *= mix(1.0, light * light * light, uTwinkle);
  vColor = (uColorMode == 1 ? uColor : vec4(color.rgb / max(color.a, 1e-6), 1.0)) * opacity;
  vColor.rgb *= uColorMode == 1 ? uColor.a : 1.0;
  float diameter = uSize * mix(1.0, 0.25 + 1.5 * s.z, uVariety) * uPx;
  float drawn = clamp(max(2.0, diameter + 2.0), uPointRange.x, uPointRange.y);
  vScale = diameter / drawn;
  vDiameter = diameter;
  gl_PointSize = drawn;
  vec2 pos = uv + travel * uPx / uTarget;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
  if (color.a < 0.5 || (uFrom == 1 && texture(uDepth, uv).r >= 8.0 * uPx) || (uStill == 0 && !moving))
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
in vec4 vColor;
in float vScale, vDiameter;
out vec4 o;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  float d = length(p) / max(vScale, 1e-6), aa = max(fwidth(d), 1e-4);
  float coverage = 1.0 - smoothstep(1.0 - aa * 0.5, 1.0 + aa * 0.5, d);
  if (vDiameter < 2.0)
    coverage = 3.14159265 * vScale * vScale * max(0.0, 1.0 - abs(p.x)) * max(0.0, 1.0 - abs(p.y));
  o = vColor * coverage;
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uPoints, uGlow;
uniform float uAmount, uGlowK;
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 light = 1.0 - exp(-uAmount * (texture(uPoints, vUv).rgb + texture(uGlow, vUv).rgb * uGlowK));
  float alpha = max(light.r, max(light.g, light.b));
  o = vec4(base.rgb + (1.0 - base.rgb) * light, base.a + (1.0 - base.a) * alpha);
}`

const motion = { group: 'Движение', closed: true }
const view = { group: 'Вид', closed: true }
const idle = (v: FxValues) => v.amount <= 0 || v.count <= 0
const identity = Array.from({ length: 16 }, () => [1, 0, 0, 1, 0, 0]).flat()

export const emit: EffectDef = {
  type: 'emit', name: 'Шлейф частиц', category: 'Частицы',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'count', label: 'Количество', type: 'number', min: 0, max: 20000, step: 10, digits: 0, def: 1500 },
    { key: 'size', label: 'Размер', type: 'number', min: 0.2, max: 60, step: 0.1, digits: 1, def: 3 },
    { key: 'life', label: 'Живут, с', type: 'number', min: 0.1, max: 5, step: 0.1, digits: 1, def: 1.2 },
    { key: 'vel', label: 'Разлёт', type: 'number', min: 0, max: 1000, step: 1, digits: 0, def: 60 },
    { key: 'from', label: 'Откуда', type: 'select', def: 0, options: ['Вся форма', 'Края'].map((label, value) => ({ value, label })) },
    { key: 'colorMode', label: 'Цвет', type: 'select', def: 0, options: ['Как у слоя', 'Свой'].map((label, value) => ({ value, label })) },
    { key: 'color', label: 'Свой цвет', type: 'color', def: [1, 1, 1, 1], when: v => v.colorMode >= 0.5 },
    { key: 'still', label: 'Испускать и на месте', type: 'toggle', def: 1, ...motion },
    { key: 'angle', label: 'Куда летят', type: 'angle', step: 1, digits: 0, def: -90, ...motion },
    { key: 'bias', label: 'Сила направления', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...motion },
    { key: 'gravity', label: 'Тяжесть', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...motion },
    { key: 'turb', label: 'Завихрения', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...motion },
    { key: 'speed', label: 'Скорость времени', type: 'number', min: 0, max: 4, step: 0.05, digits: 2, def: 1, rate: true, ...motion },
    { key: 'reach', label: 'Дальность', type: 'number', min: 50, max: 4000, step: 1, digits: 0, def: 800, ...motion },
    { key: 'sizeVar', label: 'Разный размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...view },
    { key: 'twinkle', label: 'Мерцание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...view },
    { key: 'glow', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...view },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Пыль', values: { size: 2, count: 3000, vel: 20, life: 2 } },
    { label: 'Искры', values: { colorMode: 1, color: [1, 0.7, 0.2, 1], vel: 200, gravity: 0.6, life: 0.7, glow: 0.8 } },
    { label: 'Волшебный след', values: { size: 6, sizeVar: 1, twinkle: 1, from: 1 } },
    { label: 'Только в движении', values: { still: 0 } },
  ],
  history: { seconds: v => v.life, samples: 16 },
  pad: v => v.reach,
  neutral: idle,
  animated: v => v.speed > 0,
  render(ctx, input, v) {
    if (idle(v)) return input
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    const life = Math.max(0.1, v.life), clock = (v.speedPhase ?? 0) / life, angle = v.angle * Math.PI / 180
    const depth = v.from >= 0.5 ? ctx.depth(input, 12 * ctx.pxPerUnit) : input
    const points = ctx.points(VERTEX, FRAGMENT, {
      uInput: input, uDepth: depth, uRect: ctx.rect, uBox: box, uTarget: [input.width, input.height],
      uOrigin: [v.histX ?? -box[0] / 2, v.histY ?? -box[1] / 2], uHist: v.hist ?? identity,
      uClock: clock - Math.floor(clock), uCycle: Math.floor(clock) >>> 0, uLife: life,
      uSeed: Math.floor(v.seed) >>> 0, uSize: v.size, uPx: ctx.pxPerUnit,
      uVariety: v.sizeVar, uTwinkle: v.twinkle, uVel: v.vel,
      uDirection: [Math.cos(angle), Math.sin(angle)], uBias: v.bias, uGravity: v.gravity,
      uTurb: v.turb, uReach: v.reach, uFrom: Math.round(v.from), uColorMode: Math.round(v.colorMode),
      uColor: v.color, uStill: Math.round(v.still),
    }, Math.min(20000, Math.max(0, Math.round(v.count))), input)
    const glow = v.glow > 0 ? ctx.blur(points, Math.max(1, v.size) * ctx.pxPerUnit) : points
    return ctx.pass(COMPOSE, { uInput: input, uPoints: points, uGlow: glow, uAmount: v.amount, uGlowK: v.glow })
  },
}
