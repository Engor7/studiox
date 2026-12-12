/// Растр линии. Каждый отрезок — свой квад с точным расстоянием до неравной капсулы: тугие закрутки, петли и самопересечения
/// не ломают ленту, толщина непрерывна, стыки круглые сами собой. Покрытие собирается смешением MAX, поэтому соседние
/// отрезки не складывают альфу. Чтобы пересечение было сглажено, второй проход делит пиксель на два слоя пути:
/// верхний — участки рядом с самым поздним по длине, и нижний — всё, что дальше по пути. Окраска — общий шейдер render/paint.ts.
import * as THREE from 'three'
import type { LineDraw } from '../lib/linePath'
import { inkStrokes, type HeadDraw } from '../lib/lineHeads'
import { PAINT_GLSL, paintUniforms } from './paint'

/** Квад отрезка в пикселях цели: капсула с запасом на сглаживание. y = 0 — верхняя строка, как у всех целей. */
const SEG_VS = /* glsl */ `
in vec3 position;
in vec4 aA;
in vec4 aB;
uniform vec2 uSize;
flat out vec4 vA;
flat out vec4 vB;
void main() {
  vec2 d = aB.xy - aA.xy;
  float l = length(d);
  vec2 t = l > 1e-6 ? d / l : vec2(1.0, 0.0), n = vec2(-t.y, t.x);
  float r = max(aA.z, aB.z) + 1.5;
  vec2 p = mix(aA.xy - t * r, aB.xy + t * r, position.x) + n * r * (position.y * 2.0 - 1.0);
  vA = aA;
  vB = aB;
  gl_Position = vec4(p / uSize * 2.0 - 1.0, 0.0, 1.0);
}`

const SEG_GLSL = /* glsl */ `
precision highp float;
flat in vec4 vA;
flat in vec4 vB;
uniform int uCaps;
uniform vec4 uCapP[4];
uniform float uCapU[4];
uniform float uReach;
out vec4 o;
/** Расстояние до капсулы с разными радиусами концов (Иñиго Кильес, sdUnevenCapsule). */
float sdUneven(vec2 p, vec2 a, vec2 b, float r1, float r2) {
  vec2 ba = b - a;
  float h = length(ba);
  if (h < 1e-4 || abs(r1 - r2) >= h) return min(length(p - a) - r1, length(p - b) - r2);
  vec2 ey = ba / h, ex = vec2(ey.y, -ey.x);
  vec2 q = vec2(abs(dot(p - a, ex)), dot(p - a, ey));
  float k1 = (r1 - r2) / h, k2 = sqrt(1.0 - k1 * k1);
  float k = dot(q, vec2(-k1, k2));
  if (k < 0.0) return length(q) - r1;
  if (k > k2 * h) return length(q - vec2(0.0, h)) - r2;
  return dot(q, vec2(k2, k1)) - r1;
}
/**
 * Покрытие пикселя отрезком и доля длины. Доля — по продолжению отрезка, без зажима: пиксель задевают и круглые концы
 * соседних отрезков впереди, и с зажатой долей MAX брал бы долю на радиус дальше ближайшей точки.
 * Плоский конец срезает отрезки рядом с ним по длине.
 */
float cover(vec2 p, out float u) {
  vec2 ba = vB.xy - vA.xy;
  float l2 = dot(ba, ba);
  u = mix(vA.w, vB.w, l2 > 0.0 ? dot(p - vA.xy, ba) / l2 : 0.0);
  float c = clamp(0.5 - sdUneven(p, vA.xy, vB.xy, vA.z, vB.z), 0.0, 1.0);
  if (vA.w == vB.w) return c; // Штрих наконечника не срезается плоским концом линии
  for (int i = 0; i < 4; i++) {
    if (i >= uCaps) break;
    if (abs(u - uCapU[i]) < uReach) c *= clamp(0.5 - dot(p - uCapP[i].xy, uCapP[i].zw), 0.0, 1.0);
  }
  return c;
}`

/** Проход 1: R — покрытие, G — самая поздняя доля длины в пикселе. */
const PASS_A_FS = SEG_GLSL + /* glsl */ `
void main() {
  float u, c = cover(gl_FragCoord.xy, u);
  if (c <= 0.0) discard;
  o = vec4(c, u, 0.0, 0.0);
}`

/**
 * Проход 2: R — покрытие верхнего слоя пути, G — доля длины нижнего, B — его покрытие, A — доля верхнего.
 * Участки ближе uDelta по длине — одна полоса: их покрытие объединяется, а не накладывается.
 */
const PASS_B_FS = SEG_GLSL + /* glsl */ `
precision highp sampler2D;
uniform sampler2D uTop;
uniform float uDelta;
uniform bool uClosed;
void main() {
  float u, c = cover(gl_FragCoord.xy, u);
  if (c <= 0.0) discard;
  float top = texelFetch(uTop, ivec2(gl_FragCoord.xy), 0).g, du = top - u;
  if (uClosed) du = min(abs(du), 1.0 - abs(du));
  o = du <= uDelta ? vec4(c, 0.0, 0.0, top) : vec4(0.0, u, c, top);
}`

/**
 * Наконечники: до двух на линию, расстояние до формы в пикселях цели. Начало координат — конец пути, x — наружу вдоль линии.
 * Покрытие и доля длины — как у отрезков, поэтому проходы A и B объединяют их с линией тем же MAX.
 */
const HEAD_GLSL = /* glsl */ `
precision highp float;
uniform int uHeads;
uniform vec4 uHP[2];
uniform vec4 uHS[2];
uniform float uHK[2];
uniform float uHU[2];
out vec4 o;
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2, v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(q0, q0), s * (v0.x * e0.y - v0.y * e0.x)), vec2(dot(q1, q1), s * (v1.x * e1.y - v1.y * e1.x))), vec2(dot(q2, q2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
/** Четырёхугольник, в том числе вогнутый: острая стрелка с вырезом. */
float sdQuad(vec2 p, vec2 v0, vec2 v1, vec2 v2, vec2 v3) {
  vec2 v[4] = vec2[4](v0, v1, v2, v3);
  float d = dot(p - v[0], p - v[0]), s = 1.0;
  for (int i = 0; i < 4; i++) {
    int j = (i + 3) % 4;
    vec2 e = v[j] - v[i], w = p - v[i], b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= v[i].y, p.y < v[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  return s * sqrt(d);
}
float sdRhombus(vec2 p, vec2 b) {
  p = abs(p);
  float h = clamp(((b.x - 2.0 * p.x) * b.x - (b.y - 2.0 * p.y) * b.y) / dot(b, b), -1.0, 1.0);
  return length(p - 0.5 * b * vec2(1.0 - h, 1.0 + h)) * sign(p.x * b.y + p.y * b.x - b.x * b.y);
}
float headSd(float k, vec2 q, vec4 s) {
  if (k < 1.5) { float r = min(s.z, 0.45 * s.y); return sdTri(q, vec2(-r, 0.0), vec2(-s.x + r, s.y - r), vec2(-s.x + r, r - s.y)) - r; }
  if (k < 2.5) return sdQuad(q, vec2(0.0), vec2(-s.x, s.y), vec2(-s.z, 0.0), vec2(-s.x, -s.y));
  if (k < 3.5) return min(sdSeg(q, vec2(0.0), vec2(-s.x, s.y)), sdSeg(q, vec2(0.0), vec2(-s.x, -s.y))) - s.z;
  if (k < 4.5) return length(q) - s.x;
  if (k < 5.5) return abs(length(q - vec2(s.x, 0.0)) - s.x) - s.y;
  if (k < 6.5) { float l = length(q - vec2(s.x, 0.0)); return min(abs(l - s.x) - s.y, l - s.z); }
  if (k < 7.5) return sdRhombus(q, max(vec2(s.x, s.y) - s.z, vec2(1e-3))) - s.z;
  if (k < 8.5) { vec2 d = abs(q) - max(s.x - s.z, 1e-3); return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - s.z; }
  return sdSeg(q, vec2(0.0, -s.x), vec2(0.0, s.x)) - s.y;
}
/** Покрытие пикселя наконечниками и доля длины покрывающего. */
float headCover(vec2 p, out float u) {
  float c = 0.0;
  u = 0.0;
  for (int i = 0; i < 2; i++) {
    if (i >= uHeads) break;
    vec2 d = p - uHP[i].xy, t = uHP[i].zw;
    float ci = clamp(0.5 - headSd(uHK[i], vec2(dot(d, t), dot(d, vec2(-t.y, t.x))), uHS[i]), 0.0, 1.0);
    if (ci > 0.0) u = max(u, uHU[i]);
    c = max(c, ci);
  }
  return c;
}`

const HEAD_A_FS = HEAD_GLSL + /* glsl */ `
void main() {
  float u, c = headCover(gl_FragCoord.xy, u);
  if (c <= 0.0) discard;
  o = vec4(c, u, 0.0, 0.0);
}`

const HEAD_B_FS = HEAD_GLSL + /* glsl */ `
precision highp sampler2D;
uniform sampler2D uTop;
uniform float uDelta;
uniform bool uClosed;
void main() {
  float u, c = headCover(gl_FragCoord.xy, u);
  if (c <= 0.0) discard;
  float top = texelFetch(uTop, ivec2(gl_FragCoord.xy), 0).g, du = top - u;
  if (uClosed) du = min(abs(du), 1.0 - abs(du));
  o = du <= uDelta ? vec4(c, 0.0, 0.0, top) : vec4(0.0, u, c, top);
}`

const QUAD_VS = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy;
  gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
}`

/** Окраска: верхний слой поверх нижнего, каждый своим цветом по своей доле длины. */
const PAINT_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uFillTex;
uniform float uFillProgress;
uniform bool uLoop;
out vec4 o;
${PAINT_GLSL}
void main() {
  vec4 m = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0);
  float top = m.r, under = m.b * (1.0 - m.r);
  float fill = uFOn && uFillProgress > 0.0 ? texelFetch(uFillTex, ivec2(gl_FragCoord.xy), 0).a * uFillProgress : 0.0;
  if (uCover) { float s = uSOn ? top + under : 0.0; o = vec4(s + fill * (1.0 - s)); return; }
  vec2 p = paintPoint(vUv);
  // У замкнутого пути доля за шов продолжается за 1, у открытого круглые концы выходят за 0 и 1
  paintAlong = uLoop ? fract(m.a) : clamp(m.a, 0.0, 1.0);
  vec4 a = uSPaint(p);
  paintAlong = uLoop ? fract(m.g) : clamp(m.g, 0.0, 1.0);
  o = a * top + uSPaint(p) * under;
  vec4 f = uFPaint(p) * fill;
  o += f * (1.0 - o.a);
}`

const corners = () => new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3)

const target = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, {
  format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  generateMipmaps: false, depthBuffer: false, stencilBuffer: false, colorSpace: THREE.NoColorSpace,
})

/** Цель нужного размера: та же, если подходит. */
export function sized(rt: THREE.WebGLRenderTarget | undefined, w: number, h: number) {
  if (!rt) return target(w, h)
  if (rt.width !== w || rt.height !== h) rt.setSize(w, h)
  return rt
}

export interface LinePass {
  /** Размер цели и перевод из единиц слоя: px = (x − x0) · scale */
  w: number
  h: number
  x0: number
  y0: number
  scale: number
  closed: boolean
  /** Ширина одной полосы по длине, доли */
  delta: number
  /** Сколько отрезков от плоского конца он срезает, доли длины */
  reach: number
  /** Наконечники в единицах слоя */
  heads?: HeadDraw[]
}

export class LineRaster {
  private scene = new THREE.Scene()
  private quadScene = new THREE.Scene()
  private cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private geo: THREE.InstancedBufferGeometry
  private buf: THREE.InstancedInterleavedBuffer
  private mesh: THREE.Mesh
  private quad: THREE.Mesh
  private passA: THREE.RawShaderMaterial
  private passB: THREE.RawShaderMaterial
  private headA: THREE.RawShaderMaterial
  private headB: THREE.RawShaderMaterial
  readonly paint: THREE.RawShaderMaterial
  /** Покрытие самой поздней доли: нужно только внутри одного растра, по размеру */
  private scratch = new Map<string, { rt: THREE.WebGLRenderTarget; used: boolean }>()

  constructor(private three: THREE.WebGLRenderer) {
    const max = {
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation, blendEquationAlpha: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    } as const
    const seg = () => ({ uSize: { value: new THREE.Vector2() }, uCaps: { value: 0 }, uCapP: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) }, uCapU: { value: new Float32Array(4) }, uReach: { value: 0 } })
    this.passA = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: SEG_VS, fragmentShader: PASS_A_FS, uniforms: seg(), ...max })
    this.passB = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: SEG_VS, fragmentShader: PASS_B_FS, uniforms: { ...seg(), uTop: { value: null }, uDelta: { value: 0 }, uClosed: { value: false } }, ...max })
    const head = () => ({ uHeads: { value: 0 }, uHP: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uHS: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uHK: { value: new Float32Array(2) }, uHU: { value: new Float32Array(2) } })
    this.headA = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD_VS, fragmentShader: HEAD_A_FS, uniforms: head(), ...max })
    this.headB = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD_VS, fragmentShader: HEAD_B_FS, uniforms: { ...head(), uTop: { value: null }, uDelta: { value: 0 }, uClosed: { value: false } }, ...max })
    this.paint = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD_VS,
      fragmentShader: PAINT_FS,
      uniforms: { ...paintUniforms(), uTex: { value: null }, uLoop: { value: false }, uFillTex: { value: null }, uFillProgress: { value: 0 } },
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending,
    })
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(0), 8)
    this.geo = this.makeGeometry(0)
    this.mesh = new THREE.Mesh(this.geo, this.passA)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
    const quadGeo = new THREE.BufferGeometry()
    quadGeo.setAttribute('position', corners())
    quadGeo.setIndex([0, 1, 2, 2, 1, 3])
    this.quad = new THREE.Mesh(quadGeo, this.paint)
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)
  }

  /** Своя геометрия на каждый рост буфера: удаление старой освобождает и её углы, поэтому углы не общие с окраской. */
  private makeGeometry(capacity: number) {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', corners())
    geo.setIndex([0, 1, 2, 2, 1, 3])
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 8), 8)
    this.buf.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aA', new THREE.InterleavedBufferAttribute(this.buf, 4, 0))
    geo.setAttribute('aB', new THREE.InterleavedBufferAttribute(this.buf, 4, 4))
    return geo
  }

  /** Отрезки в буфер, уже в пикселях цели. */
  private upload(d: LineDraw, p: LinePass) {
    let count = d.count
    for (const h of p.heads ?? []) for (const stroke of inkStrokes(h)) count += stroke.length - 1
    if (count * 8 > this.buf.array.length) {
      this.geo.dispose()
      this.geo = this.makeGeometry(Math.max(1024, 2 ** Math.ceil(Math.log2(count))))
      this.mesh.geometry = this.geo
    }
    const a = this.buf.array as Float32Array, s = d.segs, k = p.scale
    for (let i = 0; i < d.count * 8; i += 4) {
      a[i] = (s[i] - p.x0) * k
      a[i + 1] = (s[i + 1] - p.y0) * k
      a[i + 2] = s[i + 2] * k
      a[i + 3] = s[i + 3]
    }
    // Обеим точкам штриха даём долю самого конца, чтобы сохранить его цвет и единое покрытие.
    let offset = d.count * 8
    for (const h of p.heads ?? []) {
      for (const stroke of inkStrokes(h)) {
        for (let i = 1; i < stroke.length; i++) {
          for (let j = i - 1; j <= i; j++) {
            const [x, y, r] = stroke[j]
            a[offset++] = (h.x - p.x0 + (x * h.dx - y * h.dy) * h.a) * k
            a[offset++] = (h.y - p.y0 + (x * h.dy + y * h.dx) * h.a) * k
            a[offset++] = r * h.a * k
            a[offset++] = h.u
          }
        }
      }
    }
    this.buf.clearUpdateRanges()
    this.buf.addUpdateRange(0, count * 8)
    this.buf.needsUpdate = true
    this.geo.instanceCount = count
  }

  private setSeg(m: THREE.RawShaderMaterial, d: LineDraw, p: LinePass) {
    const u = m.uniforms
    u.uSize.value.set(p.w, p.h)
    u.uCaps.value = Math.min(4, d.caps.length)
    d.caps.slice(0, 4).forEach((c, i) => {
      u.uCapP.value[i].set((c.x - p.x0) * p.scale, (c.y - p.y0) * p.scale, c.dx, c.dy)
      u.uCapU.value[i] = c.u
    })
    u.uReach.value = p.reach
    m.uniformsNeedUpdate = true
  }

  /** Наконечники поверх отрезков того же прохода: тем же MAX, по всей цели. */
  private drawHeads(m: THREE.RawShaderMaterial, p: LinePass) {
    const hs = p.heads?.filter((h) => !h.ink) ?? []
    if (!hs.length) return
    const u = m.uniforms, k = p.scale
    u.uHeads.value = Math.min(2, hs.length)
    hs.slice(0, 2).forEach((h, i) => {
      u.uHP.value[i].set((h.x - p.x0) * k, (h.y - p.y0) * k, h.dx, h.dy)
      u.uHS.value[i].set(h.a * k, h.b * k, h.c * k, h.d * k)
      u.uHK.value[i] = h.kind
      u.uHU.value[i] = h.u
    })
    m.uniformsNeedUpdate = true
    this.quad.material = m
    this.three.render(this.quadScene, this.cam)
    this.quad.material = this.paint
  }

  private clearTo(rt: THREE.WebGLRenderTarget) {
    this.three.setRenderTarget(rt)
    this.three.setClearColor(0x000000, 0)
    this.three.clear(true, false, false)
  }

  /** Покрытие линии в out: верхний и нижний слой пути с их долями длины. */
  cover(d: LineDraw, p: LinePass, out: THREE.WebGLRenderTarget) {
    const key = `${p.w}x${p.h}`
    let s = this.scratch.get(key)
    if (!s) this.scratch.set(key, s = { rt: target(p.w, p.h), used: true })
    s.used = true
    this.upload(d, p)
    this.clearTo(s.rt)
    this.setSeg(this.passA, d, p)
    this.mesh.material = this.passA
    if (this.geo.instanceCount) this.three.render(this.scene, this.cam)
    this.drawHeads(this.headA, p)
    this.clearTo(out)
    this.setSeg(this.passB, d, p)
    const u = this.passB.uniforms
    u.uTop.value = s.rt.texture
    u.uDelta.value = p.delta
    u.uClosed.value = p.closed
    this.mesh.material = this.passB
    if (this.geo.instanceCount) this.three.render(this.scene, this.cam)
    if (p.heads?.length) {
      const h = this.headB.uniforms
      h.uTop.value = s.rt.texture
      h.uDelta.value = p.delta
      h.uClosed.value = p.closed
      this.drawHeads(this.headB, p)
    }
  }

  /** Окраска покрытия: uniforms окраски уже выставлены у paint. */
  shade(coverage: THREE.Texture, out: THREE.WebGLRenderTarget, cover: boolean, loop: boolean) {
    this.paint.uniforms.uTex.value = coverage
    this.paint.uniforms.uCover.value = cover
    this.paint.uniforms.uLoop.value = loop
    this.paint.uniformsNeedUpdate = true
    this.three.setRenderTarget(out)
    this.three.render(this.quadScene, this.cam)
  }

  /** Конец кадра: вспомогательные цели, которые не понадобились, освобождаются. */
  sweep() {
    for (const [key, s] of this.scratch) {
      if (!s.used) { s.rt.dispose(); this.scratch.delete(key) }
      else s.used = false
    }
  }

  dispose() {
    for (const s of this.scratch.values()) s.rt.dispose()
    this.scratch.clear()
    this.geo.dispose()
    this.quad.geometry.dispose()
    this.passA.dispose()
    this.passB.dispose()
    this.headA.dispose()
    this.headB.dispose()
    this.paint.dispose()
  }
}
