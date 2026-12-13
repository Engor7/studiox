/// Одна окраска для SDF, путей и текста. Вход — покрытие, выход — премультиплированный sRGB в HalfFloat.
import { hasCounterFace } from '../lib/counter'
import * as THREE from 'three'
import { paintAt, strokeTrim, type PaintClip } from '../lib/paint'
import { colorAt } from '../lib/anim'

const gradient = (p: string) => /* glsl */ `
uniform int ${p}Mode, ${p}Count;
uniform bool ${p}On;
uniform vec4 ${p}Solid, ${p}Colors[8];
uniform float ${p}Stops[8], ${p}Angle, ${p}Scale;
uniform vec2 ${p}Center;
vec4 ${p}Paint(vec2 uv) {
  if (!${p}On) return vec4(0.0);
  if (${p}Mode == 0) return vec4(${p}Solid.rgb * ${p}Solid.a, ${p}Solid.a);
  vec2 q = uv - ${p}Center;
  float a = radians(${p}Angle), t;
  if (${p}Mode == 1) {
    vec2 d = vec2(cos(a), sin(a));
    t = 0.5 + dot(q, d) / (max(1e-6, abs(d.x) + abs(d.y)) * ${p}Scale);
  } else if (${p}Mode == 2) t = length(q * 2.0) / ${p}Scale;
  else if (${p}Mode == 4) t = paintAlong;
  else t =dot(q,q) < 1e-16 ? 0.0 : fract(atan(q.y, q.x) / 6.28318530718 - ${p}Angle / 360.0 + 1.0);
  vec4 c = ${p}Colors[0];
  for (int i = 1; i < 8; i++) {
    if (i >= ${p}Count) break;
    vec4 b = ${p}Colors[i];
    float k = clamp((t - ${p}Stops[i-1]) / max(1e-6, ${p}Stops[i] - ${p}Stops[i-1]), 0.0, 1.0);
    c = mix(c, b, k);
    if (t < ${p}Stops[i]) break;
  }
  return c;
}`

/** paintAlong — доля длины линии для режима «Вдоль линии»: её ставит шейдер линии перед вызовом окраски. */
export const PAINT_GLSL = /* glsl */ `
float paintAlong = 0.0;
${gradient('uF')}
${gradient('uS')}
uniform vec2 uPaintExtent, uPaintBox, uPaintOffset;
uniform vec3 uTrim;
uniform bool uTrimX, uText, uCover;
uniform vec4 uCounterFace;
// Синее покрытие — подложка кубика; её цвет не проходит через краску текста.
vec4 counterBackdrop(float mask) {
  return uCover ? vec4(mask * uCounterFace.a) : vec4(uCounterFace.rgb * uCounterFace.a, uCounterFace.a) * mask;
}
float trimX(vec2 uv) {
  float span = uTrim.y - uTrim.x;
  if (!uTrimX || span >= 1.0) return 1.0;
  if (span <= 0.0) return 0.0;
  float x = uv.x - uTrim.z;
  // Без сдвига края не закольцовываются на наружную половину обводки.
  if (abs(uTrim.z) > 1e-7) x = fract(x);
  float aa = max(fwidth(uv.x), 1e-6);
  float lo = uTrim.x <= 0.0 && abs(uTrim.z) < 1e-7 ? 1.0 : clamp((x - uTrim.x) / aa + 0.5, 0.0, 1.0);
  float hi = uTrim.y >= 1.0 && abs(uTrim.z) < 1e-7 ? 1.0 : clamp((uTrim.y - x) / aa + 0.5, 0.0, 1.0);
  return lo * hi;
}
vec2 paintPoint(vec2 uv) { return ((uv - 0.5) * uPaintExtent - uPaintOffset) / max(uPaintBox, vec2(1e-6)) + 0.5; }
vec4 paintCoverage(vec2 mask, vec2 uv) {
  vec2 p = paintPoint(uv);
  mask.g *= trimX(p);
  if (uCover) {
    mask *= vec2(uFOn ? 1.0 : 0.0, uSOn ? 1.0 : 0.0);
    return vec4(mask.g + mask.r * (1.0 - mask.g));
  }
  vec4 f = uFPaint(p) * mask.r, s = uSPaint(p) * mask.g;
  // Canvas-текст кладёт заливку поверх обводки, фигура — обводку поверх заливки.
  return uText ? f + s * (1.0 - f.a) : s + f * (1.0 - s.a);
}`

export function paintUniforms() {
  const out: Record<string, THREE.IUniform> = {
    uPaintExtent: { value: new THREE.Vector2() }, uPaintBox: { value: new THREE.Vector2() }, uPaintOffset: { value: new THREE.Vector2() }, uTrim: { value: new THREE.Vector3() },
    uTrimX: { value: false }, uText: { value: false }, uCover: { value: false },
    uCounterFace: { value: new THREE.Vector4() },
  }
  for (const p of ['uF', 'uS']) Object.assign(out, {
    [`${p}Mode`]: { value: 0 }, [`${p}Count`]: { value: 0 }, [`${p}On`]: { value: true }, [`${p}Solid`]: { value: new THREE.Vector4() },
    [`${p}Colors`]: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, [`${p}Stops`]: { value: new Float32Array(8) },
    [`${p}Angle`]: { value: 0 }, [`${p}Scale`]: { value: 1 }, [`${p}Center`]: { value: new THREE.Vector2() },
  })
  return out
}

export function setPaintUniforms(u: Record<string, THREE.IUniform>, c: PaintClip, time: number, fps: number, extent: number[], box: number[]) {
  const f = paintAt(c, 'fill', time, fps), s = paintAt(c, 'stroke', time, fps), trim = strokeTrim(c, time, fps)
  for (const [prefix, v] of [['uF', f], ['uS', s]] as const) {
    u[`${prefix}Mode`].value = Math.max(0, ['solid', 'linear', 'radial', 'conic', 'along'].indexOf(v.mode))
    u[`${prefix}Count`].value = v.stops.length
    u[`${prefix}On`].value = v.on
    u[`${prefix}Solid`].value.fromArray(v.color)
    u[`${prefix}Angle`].value = v.angle
    u[`${prefix}Scale`].value = v.scale
    u[`${prefix}Center`].value.set(v.center[0], v.center[1])
    for (let i = 0; i < 8; i++) {
      const stop = v.stops[Math.min(i, v.stops.length - 1)]
      const color = stop?.color ?? v.color
      u[`${prefix}Colors`].value[i].set(color[0] * color[3], color[1] * color[3], color[2] * color[3], color[3])
      u[`${prefix}Stops`].value[i] = stop?.pos ?? 1
    }
  }
  u.uPaintExtent.value.fromArray(extent)
  u.uPaintBox.value.fromArray(box)
  u.uPaintOffset.value.set(box[2] ?? 0, box[3] ?? 0)
  u.uTrim.value.set(trim.start, trim.end, trim.offset)
  const dir = c.kind === 'line' ? 'path' : c.strokeDir
  u.uTrimX.value = dir === 'x'
  u.uText.value = c.kind === 'text'
  u.uCover.value = false
  // Счётчик и парная надпись исключают друг друга. Синий канал покрытия свободен для подписи.
  u.uCounterFace.value.fromArray(c.kind === 'text' && c.accent && !c.counter ? colorAt(c, 'accentColor', time, fps) : c.kind === 'text' && c.counter?.enabled !== false && c.counter && hasCounterFace(c.counter) ? colorAt(c, 'countFaceColor', time, fps) : [0, 0, 0, 0])
  return JSON.stringify([f, s, trim, dir])
}
