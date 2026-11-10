/// Рой без симуляции: идентичность, источник и траектория каждой точки заданы её номером.
import { HASH_GLSL } from '../noiseGlsl'
import type { FxContext, FxImage, FxValues } from '../types'
import { BLEND_GLSL } from '../../blendGlsl'
import { COLOR_GLSL, TONE_GLSL } from './common'
import { mixAscii } from './mix'
import { BACKGROUNDS, PALETTES, rgb } from './palettes'

export const PARTICLE_SIDE = 724
export const PARTICLE_COUNT = PARTICLE_SIDE * PARTICLE_SIDE

const VERTEX = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uSize, uPointRange, uDirection, uClock[64];
uniform float uFlowPhase, uFlow, uChunk, uReach, uSpread;
uniform int uBehavior;
uniform float uAmount, uDrift, uSplash, uGather, uDepth, uDisperse, uParticleSize, uCutoff, uBoost;
uniform uint uSeed;
uniform int uColor;
uniform bool uMelt;
uniform vec3 uMono, uPalette[4];
out vec4 vColor;
${TONE_GLSL}
${COLOR_GLSL}
vec2 turn(vec2 p, float a) {
  float c = cos(a), s = sin(a);
  return vec2(c*p.x-s*p.y, s*p.x+c*p.y);
}
vec2 flight(vec2 q, float age, vec3 r, vec2 direction) {
  vec2 cross = vec2(-direction.y,direction.x);
  vec2 fan = turn(direction,(r.x-0.5)*uSpread);
  float reach = 0.1+0.7*r.z;
  float along = age*age*reach;
  vec2 by = fan*along;
  if (uBehavior == 1) {
    float gust = sin(dot(q,cross)*13.0 + uFlowPhase + age*4.0);
    by = fan*reach*(0.2*age+0.8*age*age) + cross*gust*age*0.16*uFlow;
  } else if (uBehavior == 2) {
    by += cross*sin(age*12.0+dot(q,cross)*9.0-uFlowPhase)*age*0.16*uFlow;
  } else if (uBehavior == 3) {
    by = turn(fan,age*(1.2+uFlow*4.0))*along;
  } else if (uBehavior == 4) {
    by += cross*sin(age*5.0+r.y*6.0)*age*0.06*uFlow;
  }
  if (uMelt) by = by*0.55 + vec2(0.0,age*age*reach*0.3);
  return by*uReach;
}
void main() {
  uint id = uint(gl_VertexID), cellId = id % ${PARTICLE_COUNT}u;
  uvec3 h = pcg(uvec3(id, uSeed, 9187u)), h2 = pcg(h);
  vec3 r = vec3(h) / 4294967296.0, s = vec3(h2) / 4294967296.0;
  vec2 q = (vec2(cellId % ${PARTICLE_SIDE}u, cellId / ${PARTICLE_SIDE}u) + r.xy) / ${PARTICLE_SIDE}.0;
  vec4 cell = texture(uInput, uRect.xy + q * uRect.zw);
  float y = asciiTone(cell, s.z);
  float live = smoothstep(0.18 + 0.5*uCutoff, 0.43 + 0.5*uCutoff, y);
  gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
  gl_PointSize = 1.0;
  vColor = vec4(0.0);
  uvec3 extra = pcg(h2);
  if (cell.a <= 0.0 || live <= 0.0 || float(id / ${PARTICLE_COUNT}u)+hash01(extra.y) >= uAmount || uDisperse >= 1.0) return;

  vec2 size = uRect.zw*uSize;
  vec2 basis = vec2(min(size.x,size.y))/size;
  vec2 origin = q, within = vec2(0.0);
  vec3 mr = r, ms = s;
  if (uBehavior == 4) {
    vec2 step = basis*max(uChunk,0.01);
    ivec2 chunk = ivec2(floor(q/step));
    origin = (vec2(chunk)+0.5)*step;
    within = (q-origin)/basis;
    uvec3 group = pcg(uvec3(uint(chunk.x),uint(chunk.y),uSeed+1719u));
    mr = vec3(group)/4294967296.0;
    ms = vec3(pcg(group))/4294967296.0;
  }
  vec2 clock = uClock[min(63,int(mr.x*64.0))];
  float phase = clock.y+mr.y*6.28318530718;
  vec2 drift = vec2(cos(phase),sin(phase))*uDrift*0.012*(0.4+mr.z);
  vec2 by = (mr.xy-0.5)*(1.0-uGather)*0.06;
  vec2 direction = uMelt ? vec2(0.0,1.0) : uDirection;
  vec2 physical = origin/basis;
  float a = live*cell.a;
  bool spark = ms.x >= 1.0-uSplash;
  float spin = 0.0;
  if (spark) {
    float life = fract(clock.x+mr.y);
    by += drift+flight(physical,life,mr,direction)*basis;
    if (uBehavior == 4) spin += life*(mr.z-0.5)*uFlow*3.0;
    a *= (1.0-life)*smoothstep(0.0,0.06,life);
  }
  if (uDisperse > 0.0) {
    float age = clamp((uDisperse-ms.y)/0.06,0.0,1.0);
    by += drift*smoothstep(0.0,0.1,age)+flight(physical,age,mr,direction)*basis;
    if (uBehavior == 4) spin += age*(mr.z-0.5)*uFlow*4.0;
    a *= (1.0-smoothstep(0.0,1.0,age))*clamp((1.0-uDisperse)/0.06,0.0,1.0);
  }
  // Все точки одного куска получают одну траекторию и один поворот, исходная картинка внутри сохраняется.
  if (uBehavior == 4) by += (turn(within,spin)-within)*basis*2.0;
  float z = (y-0.35)*uDepth*1.6;
  float cellSize = uRect.z*uSize.x/${PARTICLE_SIDE}.0;
  float density = min(2.0,inversesqrt(max(uAmount,0.02)));
  // Половина точек: sqrt-компенсация альфы и площади сохраняет суммарный свет, точки остаются теми же.
  float diameter = uParticleSize*cellSize*(1.1+z*0.7+(spark ? 0.0 : r.z*0.5))*sqrt(density);
  float drawnSize = clamp(diameter,uPointRange.x,uPointRange.y);
  // Запас до насыщения нужен для сохранения энергии при прореживании и распаде роя.
  float glint = hash01(extra.x);
  a *= pow(diameter/drawnSize,2.0)*density*0.25*(0.25+2.25*glint*glint);
  vec3 color = cellColor(cell,y)*(uColor == 1 ? 1.25 : 1.0);
  vColor = vec4(color*a,a);
  gl_Position = vec4((uRect.xy+(q+by*0.5)*uRect.zw)*2.0-1.0,0.0,1.0);
  gl_PointSize = drawnSize;
}`

const FRAGMENT = /* glsl */ `
in vec4 vColor;
out vec4 o;
void main() {
  float d = length(gl_PointCoord-0.5);
  o = vColor*(1.0-smoothstep(0.1,0.5,d));
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uPoints;
uniform vec4 uRect;
uniform vec3 uBg;
uniform bool uTransparent, uOverlay;
uniform float uUnderlay, uGlyphOp, uGlyphFade;
uniform int uBlend;
${BLEND_GLSL}
void main() {
  vec4 original = texture(uInput,vUv), p = texture(uPoints,vUv);
  float a = clamp(p.a,0.0,1.0);
  vec3 color = p.a > 0.0 ? clamp(p.rgb/p.a,0.0,1.0) : vec3(0.0);
  // Фон заполняет прямоугольник, но не запас вокруг прозрачного слоя: там видны отлетевшие искры.
  vec2 q = (vUv-uRect.xy)/uRect.zw, w = max(fwidth(q),vec2(1e-6));
  vec2 cover = clamp((0.5-abs(q-0.5))/w+0.5,0.0,1.0);
  float bgA = uTransparent ? 0.0 : cover.x*cover.y;
  vec4 base = vec4(uBg*bgA,bgA);
  if (uOverlay) {
    base = original*uUnderlay;
    a *= uGlyphOp*mix(1.0,dot(color,vec3(0.299,0.587,0.114)),uGlyphFade);
    vec3 cb = base.a > 0.0 ? clamp(base.rgb/base.a,0.0,1.0) : vec3(0.0);
    color = mix(color,blendMode(uBlend,cb,color),base.a);
  }
  o = vec4(base.rgb*(1.0-a)+color*a,base.a+a*(1.0-base.a));
}`

export function drawParticles(ctx: FxContext, input: FxImage, levels: FxImage, v: FxValues) {
  const t = v.animate >= 0.5 ? (v.pSpeedPhase ?? ctx.time*v.pSpeed) : 0
  // Фазы считаются в double до отправки в GPU: на часовом таймлайне нет потери субпиксельной точности.
  const clock = Array.from({ length: 64 }, (_, i) => {
    const spark = t*(0.1+0.22*i/63), drift = t*(0.6+1.2*i/63)
    return [spark-Math.floor(spark), drift%(2*Math.PI)]
  }).flat()
  const angle = v.pAngle*Math.PI/180
  const points = ctx.points(VERTEX, FRAGMENT, {
    uInput: input, uLevels: levels, uRect: ctx.rect, uSize: [input.width,input.height],
    uAmount: v.pAmount, uDrift: v.pDrift, uSplash: v.pSplash, uGather: v.pGather, uDepth: v.pDepth,
    uBehavior: Math.round(v.pBehavior), uFlow: v.pFlow, uChunk: v.pChunk, uReach: v.pReach, uSpread: v.pSpread*Math.PI/180,
    uFlowPhase: t%(2*Math.PI), uMelt: v.pMelt >= 0.5, uDirection: [Math.cos(angle),Math.sin(angle)], uClock: clock,
    uParticleSize: v.pSize, uDisperse: v.pDisperse, uSeed: Math.round(v.pSeed),
    uAuto: v.autoLevels >= 0.5, uInvert: v.invert >= 0.5, uBrightness: v.brightness, uContrast: v.contrast,
    uGamma: v.gamma, uScatter: v.scatter, uCutoff: v.cutoff,
    uColor: Math.round(v.colorMode), uBoost: v.boost, uMono: v.mono.slice(0,3),
    uPalette: (PALETTES[Math.round(v.palette)] ?? PALETTES[0]).colors.flatMap(rgb),
  }, PARTICLE_COUNT*Math.ceil(v.pAmount), input)
  const bg = Math.round(v.bgMode) === 3 ? v.bgColor.slice(0,3) : rgb(BACKGROUNDS[Math.round(v.bgMode)] ?? BACKGROUNDS[0])
  const drawn = ctx.pass(COMPOSE, { uInput: input, uPoints: points, uRect: ctx.rect,
    uBg: bg, uTransparent: v.bgMode >= 3.5, uOverlay: v.overlay >= 0.5,
    uUnderlay: v.underlay, uGlyphOp: v.glyphOp, uGlyphFade: v.glyphFade,
    uBlend: [0,3,4,2,1][Math.round(v.blend)] ?? 0 })
  return mixAscii(ctx, drawn, input, v)
}

export function particlePad(v: FxValues, box: { width: number; height: number }) {
  const flights = Number(v.pSplash > 0)+Number(v.pDisperse > 0)
  const travel = 0.8*v.pReach*flights
  const flow = v.pBehavior > 0.5 ? v.pFlow*0.18*v.pReach*flights : 0
  const chunk = Math.round(v.pBehavior) === 4 && flights > 0 ? v.pChunk*3 : 0
  const drift = (flights > 0 ? v.pDrift*0.012*1.4 : 0)+(1-v.pGather)*0.03
  const radius = Math.max(box.width,box.height)*0.5*(travel+flow+chunk+drift)
  return radius+box.width*v.pSize*2.4/PARTICLE_SIDE
}
