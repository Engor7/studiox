/// Световой сгиб: края слоя загибаются к зрителю и раскрываются веером света — середина горит (пятно настраивается), края веера в радуге,
/// вокруг мягкий ореол. Края включаются по отдельности и вместе; углы при нескольких краях сходятся без шва.
import type { EffectDef, FxValues } from './types'

// Изгиб строится обратным отображением: для точки кадра ищем, откуда в слое она пришла. Вперёд: точка зоны
// на доле u от начала сгиба уходит на Z·(u + R·u²) и расширяется в 1 + F·u² раз. Производные в начале зоны
// как у плоской картинки, поэтому стыка нет. Несколько краёв — композиция отображений одного за другим.
const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uBlur;
uniform vec4 uRect, uColor, uSides;
uniform vec2 uBox;
uniform float uAmount, uZone, uFlare, uReach, uGlow, uFringe, uBlurOn, uSpot;
uniform int uLight;

vec2 toSide(vec2 p, int k) {
  if (k == 0) return vec2(p.x, (p.y - 1.0) * uBox.y);
  if (k == 1) return vec2(p.x, -p.y * uBox.y);
  if (k == 2) return vec2(p.y, -p.x * uBox.x);
  return vec2(p.y, (p.x - 1.0) * uBox.x);
}
vec2 fromSide(vec2 s, int k) {
  if (k == 0) return vec2(s.x, 1.0 + s.y / uBox.y);
  if (k == 1) return vec2(s.x, -s.y / uBox.y);
  if (k == 2) return vec2(-s.y / uBox.x, s.x);
  return vec2(1.0 + s.y / uBox.x, s.x);
}

// t — доля веера в кадре (0 — начало сгиба, 1 — конец вылета), по ней идут свет, размытие и растворение;
// light — свет веера, glow — близость к середине веера, far — точка дальше конца веера
vec2 bend(vec2 p, float spread, out float t, out float light, out float glow, out bool far) {
  float Z = uZone * min(uBox.x, uBox.y), R = uReach * uAmount, F = uFlare * uAmount * spread;
  t = 0.0; light = 0.0; glow = 0.0; far = false;
  for (int k = 0; k < 4; k++) {
    if (uSides[k] < 0.5) continue;
    vec2 s = toSide(p, k);
    float f = (s.y + Z) / Z;
    if (f <= 0.0) continue;
    if (f > 1.0 + R) { far = true; return p; }
    float u = R > 1e-4 ? (sqrt(1.0 + 4.0 * R * f) - 1.0) / (2.0 * R) : f;
    float a = 0.5 + (s.x - 0.5) / (1.0 + F * u * u);
    // Горячая полоса около края слоя: от начала сгиба нарастает с нулевым наклоном, горит к середине веера
    // и гаснет к концу. «Пятно в центре»: 0 — поперёк веера свет ровный, 1 — к бокам слабее, выше — середина ярче и уже
    float g = f / (1.0 + R), core = exp(-pow((a - 0.5) * (1.0 + max(uSpot - 1.0, 0.0) * 0.8) / 0.32, 2.0)), x = g / 0.45;
    float across = mix(0.6, 0.3 + 0.7 * core, min(uSpot, 1.0)) * (1.0 + max(uSpot - 1.0, 0.0) * core);
    light = max(light, x * x * exp(2.0 * (1.0 - x)) * across);
    glow = max(glow, core);
    t = max(t, g);
    p = fromSide(vec2(a, -Z + Z * u), k);
  }
  return p;
}

// Мягкое плечо: до 0,75 цвет как есть, выше плавно подходит к белому, без пересвета пятном
vec3 shoulder(vec3 x) {
  return mix(x, 0.75 + 0.25 * (1.0 - exp(-(x - 0.75) * 4.0)), step(0.75, x));
}

vec4 sampleAt(vec2 p, float t) {
  vec2 uv = uRect.xy + p * uRect.zw;
  return mix(texture(uInput, uv), texture(uBlur, uv), uBlurOn * min(uAmount, 1.0) * smoothstep(0.0, 0.6, t));
}

void main() {
  float t, light, core, tr, tb, lr, lb, cr, cb;
  bool far, farR, farB;
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = bend(q, 1.0, t, light, core, far);
  if (t <= 0.0 && !far) { o = uLight == 1 ? vec4(0.0) : texelFetch(uInput, ivec2(gl_FragCoord.xy), 0); return; }
  if (far) { o = vec4(0.0); return; }

  // Радуга по бокам: красный раскрыт чуть шире, синий чуже
  vec4 g = sampleAt(p, t);
  vec4 r = uFringe > 0.0 ? sampleAt(bend(q, 1.0 + uFringe * 0.35, tr, lr, cr, farR), t) : g;
  vec4 b = uFringe > 0.0 ? sampleAt(bend(q, 1.0 - uFringe * 0.35, tb, lb, cb, farB), t) : g;
  if (uFringe > 0.0) { r *= farR ? 0.0 : 1.0; b *= farB ? 0.0 : 1.0; }
  vec4 c = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);

  // Свет перекрашивает веер: картинка уходит в яркий цвет света, середина полосы горит почти белым
  float w = clamp(uGlow * uAmount * light, 0.0, 1.0) * uColor.a;
  // Оттенок света сохраняется: в белое уходит только избыток яркости в середине веера
  vec3 hue = uColor.rgb / max(1e-4, max(uColor.r, max(uColor.g, uColor.b)));
  float power = 0.8 + 0.5 * core * uSpot;
  vec3 hot = min(hue * min(power, 1.0) + (1.0 - hue) * max(power - 1.0, 0.0) + rgb * hue * 0.3, vec3(1.0));
  // Растворение и плечо растут вместе с силой: на малой силе край почти прежний, скачка нет
  float k = min(uAmount, 1.0);
  // Картинка растворяется со второй половины веера, свет держится дольше
  float fade = c.a * mix(1.0 - k * smoothstep(0.5, 1.0, t), 1.0 - k * smoothstep(0.7, 1.0, t), w);
  if (uLight == 1) { vec3 e = hot * w * fade; o = vec4(e, min(1.0, max(e.r, max(e.g, e.b)))); return; }
  // Плечо включается вместе со сгибом: на стыке с плоской частью цвет прежний
  vec3 raw = mix(rgb, hot, w);
  vec3 col = clamp(mix(raw, shoulder(raw), k * smoothstep(0.0, 0.2, t)), 0.0, 1.0) * fade;
  o = vec4(col, fade);
}`

// Ореол: размытый свет веера ложится под слой. Где слой непрозрачен, кадр прежний до байта, шва у начала сгиба нет
const BLOOM = /* glsl */ `
uniform sampler2D uInput, uHalo;
uniform float uBloom;
void main() {
  vec4 base = texelFetch(uInput, ivec2(gl_FragCoord.xy), 0);
  vec4 h = min(texture(uHalo, vUv) * uBloom, vec4(1.0));
  o = base + h * (1.0 - base.a);
}`

const SIDES = ['bottom', 'top', 'left', 'right'] as const
const sides = (v: FxValues) => SIDES.map(k => (v[k] >= 0.5 ? 1 : 0))
const glow = { group: 'Свечение', closed: true }

export const LUMEN_SIDES: { key: (typeof SIDES)[number]; label: string }[] = [
  { key: 'bottom', label: 'Снизу' }, { key: 'top', label: 'Сверху' }, { key: 'left', label: 'Слева' }, { key: 'right', label: 'Справа' },
]

export const lumen: EffectDef = {
  type: 'lumen', name: 'Световой сгиб', category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1.5, step: 0.005, digits: 0, def: 1 },
    { key: 'bottom', label: 'Снизу', type: 'toggle', def: 1 },
    { key: 'top', label: 'Сверху', type: 'toggle', def: 0 },
    { key: 'left', label: 'Слева', type: 'toggle', def: 0 },
    { key: 'right', label: 'Справа', type: 'toggle', def: 0 },
    { key: 'zone', label: 'Длина сгиба', type: 'percent', min: 0.05, max: 0.5, step: 0.005, digits: 0, def: 0.3 },
    { key: 'flare', label: 'Раскрытие', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.7 },
    { key: 'reach', label: 'Вылет', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1 },
    { key: 'blur', label: 'Размытие', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 30 },
    { key: 'glow', label: 'Свет', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'spot', label: 'Пятно в центре', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'color', label: 'Цвет света', type: 'color', def: [0.5, 0.7, 1, 1] },
    { key: 'bloom', label: 'Ореол', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.5, ...glow },
    { key: 'fringe', label: 'Радуга по бокам', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...glow },
  ],
  presets: [
    { label: 'Холодный', values: {} },
    { label: 'Тёплый', values: { color: [1, 0.72, 0.42, 1] } },
    { label: 'Неон', values: { color: [0.55, 0.35, 1, 1], glow: 1.5, flare: 1.1, bloom: 1.3, fringe: 0.6 } },
    { label: 'Мягкий', values: { blur: 80, reach: 1.8, flare: 0.5, glow: 0.7, fringe: 0, spot: 0.3 } },
    { label: 'Сверху и снизу', values: { top: 1, zone: 0.25 } },
    { label: 'Все края', values: { top: 1, left: 1, right: 1, zone: 0.2, flare: 0.35, reach: 0.7 } },
  ],
  neutral: v => v.amount <= 0 || !sides(v).some(Boolean),
  // Неизменённая часть фото должна читаться в той же сетке пикселей, что и слой без эффекта.
  frameBounds: true,
  pixelGrid: () => true,
  pad: (v, box) => {
    const z = v.zone * Math.min(box.width, box.height), a = Math.max(0, v.amount)
    return Math.max(z * v.reach * a, Math.max(box.width, box.height) * v.flare * a * (0.5 + v.fringe * 0.2)) + z * 1.5 + 2
  },
  render(ctx, input, v) {
    const on = sides(v)
    if (v.amount <= 0 || !on.some(Boolean)) return input
    const px = ctx.pxPerUnit
    const box = [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px]
    const blurred = v.blur > 0 ? ctx.blur(input, v.blur * px) : input
    const uniforms = {
      uInput: input, uBlur: blurred, uRect: ctx.rect, uBox: box, uSides: on, uAmount: v.amount, uZone: v.zone,
      uFlare: v.flare, uReach: v.reach, uGlow: v.glow, uFringe: v.fringe, uSpot: v.spot, uColor: [...v.color], uBlurOn: v.blur > 0 ? 1 : 0,
    }
    const out = ctx.pass(FRAGMENT, { ...uniforms, uLight: 0 })
    if (v.bloom <= 0 || v.glow <= 0) return out
    const halo = ctx.blur(ctx.pass(FRAGMENT, { ...uniforms, uLight: 1 }), v.zone * Math.min(box[0], box[1]) * 0.3 * px)
    return ctx.pass(BLOOM, { uInput: out, uHalo: halo, uBloom: v.bloom })
  },
}
