/// Рой без симуляции: идентичность, источник и траектория каждой точки заданы её номером.
import { HASH_GLSL } from '../noiseGlsl'
import type { FxContext, FxImage, FxValues } from '../types'
import { BLEND_GLSL } from '../../blendGlsl'
import { COLOR_GLSL, TONE_GLSL } from './common'
import { finishAscii } from './finish'
import { BACKGROUNDS, PALETTES, rgb } from './palettes'

export const PARTICLE_SIDE = 724
export const PARTICLE_COUNT = PARTICLE_SIDE * PARTICLE_SIDE

const VERTEX = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uSize, uPointRange, uDirection, uClock[64];
uniform float uAmount, uDrift, uSplash, uGather, uDepth, uDisperse, uParticleSize, uCutoff, uBoost;
uniform uint uSeed;
uniform int uColor;
uniform bool uMelt;
uniform vec3 uMono, uPalette[4];
out vec4 vColor;
${TONE_GLSL}
${COLOR_GLSL}
void main() {
  uint id = uint(gl_VertexID);
  uvec3 h = pcg(uvec3(id, uSeed, 9187u)), h2 = pcg(h);
  vec3 r = vec3(h) / 4294967296.0, s = vec3(h2) / 4294967296.0;
  vec2 q = (vec2(id % ${PARTICLE_SIDE}u, id / ${PARTICLE_SIDE}u) + r.xy) / ${PARTICLE_SIDE}.0;
  vec4 cell = texture(uInput, uRect.xy + q * uRect.zw);
  float y = asciiTone(cell, s.z);
  float live = smoothstep(0.18 + 0.5*uCutoff, 0.43 + 0.5*uCutoff, y);
  gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
  gl_PointSize = 1.0;
  vColor = vec4(0.0);
  uvec3 extra = pcg(h2);
  if (cell.a <= 0.0 || live <= 0.0 || hash01(extra.y) >= uAmount || uDisperse >= 1.0) return;

  vec2 clock = uClock[min(63, int(r.x*64.0))];
  float phase = clock.y + r.y*6.28318530718;
  vec2 by = vec2(cos(phase), sin(phase)) * uDrift*0.012*(0.4+r.z);
  by += (r.xy-0.5)*(1.0-uGather)*0.06;
  float a = live*cell.a;
  bool spark = s.x >= 1.0-uSplash*0.22;
  vec2 direction = uMelt ? vec2(0.0, 1.0) : uDirection;
  vec2 cross = vec2(-direction.y, direction.x);
  if (spark) {
    float life = fract(clock.x+r.y);
    float reach = (0.1+0.7*r.z)*(0.5+uSplash);
    float across = (r.x-0.5)*life*life*0.16*(0.3+uSplash) + 0.01*sin(life*5.0+r.y*6.0);
    by += (direction*life*life*reach + cross*across) * (uMelt ? 0.55 : 1.0);
    a *= (1.0-life)*smoothstep(0.0,0.06,life);
  }
  if (uDisperse > 0.0) {
    float age = clamp((uDisperse-s.y)/0.06,0.0,1.0);
    by += uDirection*age*age*(0.35+0.7*r.z) + vec2(cos(phase+age*8.0),sin(phase+age*8.0))*age*0.08;
    a *= (1.0-smoothstep(0.0,1.0,age))*clamp((1.0-uDisperse)/0.06,0.0,1.0);
  }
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
    uMelt: v.pMelt >= 0.5, uDirection: [Math.cos(angle),Math.sin(angle)], uClock: clock,
    uParticleSize: v.pSize, uDisperse: v.pDisperse, uSeed: Math.round(v.pSeed),
    uAuto: v.autoLevels >= 0.5, uInvert: v.invert >= 0.5, uBrightness: v.brightness, uContrast: v.contrast,
    uGamma: v.gamma, uScatter: v.scatter, uCutoff: v.cutoff,
    uColor: Math.round(v.colorMode), uBoost: v.boost, uMono: v.mono.slice(0,3),
    uPalette: (PALETTES[Math.round(v.palette)] ?? PALETTES[0]).colors.flatMap(rgb),
  }, PARTICLE_COUNT, input)
  const bg = Math.round(v.bgMode) === 3 ? v.bgColor.slice(0,3) : rgb(BACKGROUNDS[Math.round(v.bgMode)] ?? BACKGROUNDS[0])
  const drawn = ctx.pass(COMPOSE, { uInput: input, uPoints: points, uRect: ctx.rect,
    uBg: bg, uTransparent: v.bgMode >= 3.5, uOverlay: v.overlay >= 0.5,
    uUnderlay: v.underlay, uGlyphOp: v.glyphOp, uGlyphFade: v.glyphFade,
    uBlend: [0,3,4,2,1][Math.round(v.blend)] ?? 0 })
  return finishAscii(ctx, drawn, input, v, PARTICLE_SIDE)
}

export function particlePad(v: FxValues, box: { width: number; height: number }) {
  const spark = v.pSplash > 0 ? 0.8*(0.5+v.pSplash) + 0.12 : 0
  const dust = v.pDisperse > 0 ? 1.13 : 0
  const drift = v.pDrift*0.012*1.4 + (1-v.pGather)*0.03
  const radius = Math.max(box.width,box.height)*0.5*(spark+dust+drift)
  return radius + box.width*(v.pSize*2.4/PARTICLE_SIDE + v.bloom*0.16)
}
