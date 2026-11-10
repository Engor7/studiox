/// Отделка читает уже нарисованные символы. Нулевые шаги не выделяют целей.
import { HASH_GLSL, hash01, pcg } from '../noiseGlsl'
import type { FxContext, FxImage, FxValues } from '../types'
import { VIGNETTE_GLSL, vignetteOn, vignetteUniforms } from '../vignette'

export const hasFinish = (v: FxValues) => v.curvature > 0 || v.chroma > 0 || v.bloom > 0 || v.scanlines > 0 || v.vignetteDark > 0 || v.grain > 0 || (v.animate >= 0.5 && v.flicker > 0)

const WARP = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform float uCurve;
void main() {
  vec2 p = ((vUv-uRect.xy)/uRect.zw-0.5)*2.0;
  vec2 q = (p*(1.0+uCurve*dot(p,p))*0.5+0.5);
  vec2 w = max(fwidth(q),vec2(1e-6));
  vec2 cover = clamp((0.5-abs(q-0.5))/w+0.5,0.0,1.0);
  o = texture(uInput,uRect.xy+clamp(q,0.0,1.0)*uRect.zw)*cover.x*cover.y;
}`

const CHROMA = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform float uChroma;
vec4 readAt(vec2 uv) {
  vec2 w=max(fwidth(uv),vec2(1e-6));
  vec2 cov=clamp((0.5-abs(uv-0.5))/w+0.5,0.0,1.0);
  return texture(uInput,uv)*cov.x*cov.y;
}
void main() {
  vec2 p = (vUv-uRect.xy)/uRect.zw-0.5;
  vec2 by = p*dot(p,p)*uRect.zw*uChroma;
  vec4 c = texture(uInput,vUv), r=readAt(vUv+by), b=readAt(vUv-by);
  float a = max(c.a,max(r.a,b.a));
  o = vec4(r.r,c.g,b.b,a);
}`

const BRIGHT = /* glsl */ `
uniform sampler2D uInput;
void main() {
  vec4 c=texture(uInput,vUv);
  float y=c.a>0.0 ? dot(c.rgb/c.a,vec3(0.299,0.587,0.114)) : 0.0;
  // Широкое мягкое колено сохраняет свет сглаженных краёв мелкой буквы при смене качества.
  o=c*smoothstep(0.08,0.35,y);
}`

const BLOOM = /* glsl */ `
uniform sampler2D uInput,uNear,uMid,uFar;
uniform float uBloom;
void main() {
  vec4 c=texture(uInput,vUv);
  vec4 glow=(texture(uNear,vUv)*0.5+texture(uMid,vUv)*0.3+texture(uFar,vUv)*0.2)*uBloom;
  o=vec4(c.rgb+glow.rgb-c.rgb*glow.rgb,c.a+glow.a-c.a*glow.a);
}`

const SURFACE = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform float uPx,uRows,uScan,uDark,uGrain,uFlicker;
uniform uint uFrame;
void main() {
  vec4 c=texture(uInput,vUv);
  vec2 q=(vUv-uRect.xy)/uRect.zw;
  float gain=1.0;
  if (uScan>0.0) {
    float phase=q.y*uRows*3.141592653589793;
    float footprint=fwidth(phase)*0.5;
    float avg=footprint>1e-4 ? sin(footprint)/footprint : 1.0;
    gain*=1.0-uScan*0.6*(0.5-0.5*cos(phase)*avg);
  }
  if (uDark>0.0) {
    vec2 p=(q-0.5)*2.0, size=uRect.zw*vec2(textureSize(uInput,0));
    p*=size/max(size.x,size.y);
    gain*=1.0-uDark*0.8*smoothstep(0.0,1.0,dot(p,p));
  }
  vec3 color=c.rgb*gain;
  if (uGrain>0.0 && c.a>0.0) {
    vec2 p=(vUv-uRect.xy)*vec2(textureSize(uInput,0))/uPx;
    ivec2 cell=ivec2(floor(p));
    float n=hash01(pcg(uvec3(uint(cell.x),uint(cell.y),uFrame+9187u)).x)-0.5;
    // При уменьшении несколько крупинок усредняются; разброс убывает в корень из площади.
    color+=n*uGrain*0.12*min(1.0,uPx)*c.a;
  }
  o=vec4(clamp(color*uFlicker,vec3(0.0),vec3(c.a)),c.a);
}`

const MIX = /* glsl */ `
uniform sampler2D uInput,uOriginal;
uniform float uMix;
uniform bool uVignette;
${VIGNETTE_GLSL}
void main() {
  vec4 c=texture(uOriginal,vUv);
  float k=uMix;
  if(uVignette) k*=vignette(vUv);
  o=c+(texture(uInput,vUv)-c)*k;
}`

export function finishAscii(ctx: FxContext, input: FxImage, original: FxImage, v: FxValues, rows: number) {
  let out = input
  if (v.curvature > 0) out = ctx.pass(WARP, { uInput: out, uRect: ctx.rect, uCurve: v.curvature * v.curvature * 0.25 })
  if (v.chroma > 0) out = ctx.pass(CHROMA, { uInput: out, uRect: ctx.rect, uChroma: v.chroma * v.chroma * 0.06 })
  if (v.bloom > 0) {
    const bright = ctx.pass(BRIGHT, { uInput: out })
    const width = ctx.rect[2] * input.width
    const near = ctx.blur(bright, width * 0.005, true)
    const mid = ctx.blur(bright, width * 0.015, true)
    const far = ctx.blur(bright, width * 0.04, true)
    out = ctx.pass(BLOOM, { uInput: out, uNear: near, uMid: mid, uFar: far, uBloom: v.bloom })
  }
  const live = v.animate >= 0.5
  if (v.scanlines > 0 || v.vignetteDark > 0 || v.grain > 0 || (live && v.flicker > 0)) {
    // Глубина между хэшами каждых четырёх кадров, без накопления состояния.
    const tick = Math.floor(ctx.frame / 4), f = ctx.frame / 4 - tick, t = f * f * (3 - 2 * f)
    const a = hash01(pcg(tick, 717, 9187)[0]), b = hash01(pcg(tick + 1, 717, 9187)[0])
    out = ctx.pass(SURFACE, { uInput: out, uRect: ctx.rect, uPx: ctx.pxPerUnit, uRows: rows,
      uScan: v.scanlines, uDark: v.vignetteDark, uGrain: v.grain, uFrame: live ? ctx.frame : 0,
      uFlicker: live ? 1 + v.flicker * (2 * (a + (b - a) * t) - 1) : 1 })
  }
  return ctx.pass(MIX, { uInput: out, uOriginal: original, uMix: v.mix, uVignette: vignetteOn(v), ...vignetteUniforms(ctx, v, original) })
}
