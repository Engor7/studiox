/// Край слоя плавно вытягивается к зрителю, размывается и растворяется в мягком пятне света.
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uBlur;
uniform vec4 uRect, uColor;
uniform vec2 uBox;
uniform float uAmount, uZone, uCurl, uGlow, uPool, uSpread;
uniform int uSide;

vec2 orient(vec2 q) {
  if (uSide == 1) return 1.0 - q;
  if (uSide == 2) return vec2(q.y, 1.0 - q.x);
  if (uSide == 3) return vec2(1.0 - q.y, q.x);
  return q;
}
vec2 restore(vec2 q) {
  if (uSide == 1) return 1.0 - q;
  if (uSide == 2) return vec2(1.0 - q.y, q.x);
  if (uSide == 3) return vec2(q.y, 1.0 - q.x);
  return q;
}
void main() {
  vec4 base = texelFetch(uInput, ivec2(gl_FragCoord.xy), 0);
  vec2 q = orient((vUv - uRect.xy) / uRect.zw);
  float z = max(uZone * min(uAmount, 1.0), 1e-6);
  if (q.y <= 1.0 - z) { o = base; return; }

  float s = clamp((q.y - (1.0 - z)) / z, 0.0, 1.0);
  vec2 src = vec2(0.5 + (q.x - 0.5) / (1.0 + uCurl * 0.35 * s * s),
    (1.0 - z) + z * pow(max(s, 0.0), 1.0 + uCurl * 2.0));
  vec2 uv = uRect.xy + restore(src) * uRect.zw;
  base = mix(texture(uInput, uv), texture(uBlur, uv), s);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  rgb = mix(rgb, uColor.rgb, clamp(s * s * uGlow * uAmount * uColor.a, 0.0, 1.0));
  base.a *= 1.0 - smoothstep(0.55, 1.0, s);
  base.rgb = rgb * base.a;

  vec3 light = vec3(0.0);
  if (uPool > 0.0 && uGlow > 0.0) {
    float d = (q.y - 1.0) * uBox.y;
    float reach = d >= 0.0 ? uPool : z * uBox.y * 0.5;
    float along = d / max(reach, 1e-6);
    float across = (q.x - 0.5) / (uSpread * 0.5);
    float fade = d >= 0.0 ? 1.0 - smoothstep(1.5, 2.0, along)
      : smoothstep(1.0 - z * 0.5, 1.0, q.y);
    light = uColor.rgb * uColor.a * uGlow * uAmount * exp(-along * along - across * across) * fade;
  }
  rgb = clamp(base.rgb + light, 0.0, 1.0);
  o = vec4(rgb, max(base.a, max(rgb.r, max(rgb.g, rgb.b))));
}`

const pool = { group: 'Пятно света', closed: true }

export const lumen: EffectDef = {
  type: 'lumen', name: 'Световой сгиб', category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1.5, step: 0.005, digits: 0, def: 0.7 },
    { key: 'side', label: 'Край', type: 'select', def: 0, options: ['Снизу', 'Сверху', 'Слева', 'Справа'].map((label, value) => ({ value, label })) },
    { key: 'zone', label: 'Высота сгиба', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'curl', label: 'Загиб', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6 },
    { key: 'blur', label: 'Размытие сгиба', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 24 },
    { key: 'glow', label: 'Свет', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'color', label: 'Цвет света', type: 'color', def: [1, 0.92, 0.8, 1] },
    { key: 'pool', label: 'Размер пятна', type: 'number', min: 0, max: 1000, step: 1, digits: 0, def: 220, ...pool },
    { key: 'spread', label: 'Ширина пятна', type: 'percent', min: 0.3, max: 1.5, step: 0.005, digits: 0, def: 0.9, ...pool },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Стекло', values: { curl: 0.9, blur: 40, glow: 0.7 } },
    { label: 'Металл', values: { color: [0.8, 0.9, 1, 1], curl: 0.3, glow: 1.4 } },
    { label: 'Сверху', values: { side: 1 } },
    { label: 'Мягкий свет', values: { zone: 0.6, blur: 60, pool: 400 } },
  ],
  neutral: v => v.amount <= 0,
  // Неизменённая часть фото должна читаться в той же сетке пикселей, что и слой без эффекта.
  frameBounds: true,
  pixelGrid: () => true,
  pad: v => v.pool * 2 + 2,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const px = ctx.pxPerUnit
    const box = [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px]
    const side = Math.round(v.side)
    const blurred = v.blur > 0 ? ctx.blur(input, v.blur * px) : input
    return ctx.pass(FRAGMENT, {
      uInput: input, uBlur: blurred, uRect: ctx.rect, uBox: side >= 2 ? [box[1], box[0]] : box,
      uSide: side, uAmount: v.amount, uZone: v.zone, uCurl: v.curl, uGlow: v.glow,
      uColor: [...v.color], uPool: v.pool, uSpread: v.spread,
    })
  },
}
