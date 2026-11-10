/// Контуры читают яркость исходных ячеек, до автоуровней и неровности символов.
import type { FxContext, FxImage, FxValues } from '../types'

const SMOOTH = /* glsl */ `
uniform sampler2D uCells;
uniform float uSigma;
uniform ivec2 uLast;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float sum = 0.0, weight = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    float w = exp(-float(x*x + y*y) / (2.0*uSigma*uSigma));
    sum += dot(texelFetch(uCells, clamp(p + ivec2(x,y), ivec2(1), uLast), 0).rgb, vec3(0.299,0.587,0.114)) * w;
    weight += w;
  }
  o = vec4(sum / weight, 0.0, 0.0, 1.0);
}`

const SOBEL = /* glsl */ `
uniform sampler2D uTone, uLuma;
uniform bool uSmoothed;
uniform float uStrength;
uniform ivec2 uLast;
float luma(ivec2 p) {
  vec4 c = texelFetch(uLuma, clamp(p, ivec2(1), uLast), 0);
  return uSmoothed ? c.r : dot(c.rgb,vec3(0.299,0.587,0.114));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 tone = texelFetch(uTone,p,0);
  float a=luma(p+ivec2(-1,-1)), b=luma(p+ivec2(0,-1)), c=luma(p+ivec2(1,-1));
  float d=luma(p+ivec2(-1,0)), f=luma(p+ivec2(1,0));
  float g=luma(p+ivec2(-1,1)), h=luma(p+ivec2(0,1)), i=luma(p+ivec2(1,1));
  float gx = -a+c-2.0*d+2.0*f-g+i, gy = -a-2.0*b-c+g+2.0*h+i;
  float strength = smoothstep(0.35,0.75,length(vec2(gx,gy))*uStrength*2.0);
  if (strength > 0.0) {
    float code = abs(gy)>2.414214*abs(gx) ? 1.0 : abs(gx)>2.414214*abs(gy) ? 3.0 : gx*gy>0.0 ? 2.0 : 4.0;
    tone.b = strength;
    tone.a = code + 1.0;
  }
  o = tone;
}`

export function outlineTone(ctx: FxContext, cells: FxImage, tone: FxImage, v: FxValues, shift: number[]) {
  const smooth = v.edgeSmooth > 0
  // Защитные клетки A1 за прямоугольником пусты; их нельзя принимать за границу предмета.
  const last = [cells.width - 2 - (shift[0] > 0 ? 1 : 0), cells.height - 2 - (shift[1] > 0 ? 1 : 0)].map(n => Math.max(1, n))
  const luma = smooth ? ctx.passTo(SMOOTH, { uCells: cells, uSigma: Math.max(0.01, v.edgeSmooth * 2), uLast: last }, cells.width, cells.height) : cells
  return ctx.passTo(SOBEL, { uTone: tone, uLuma: luma, uSmoothed: smooth, uStrength: v.edgeStrength, uLast: last }, cells.width, cells.height)
}
