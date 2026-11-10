/// ASCII: средний цвет ячеек → уровни → тон → символы. Весь кадр остаётся на GPU.
import { BLEND_GLSL } from '../../blendGlsl'
import { MOTION_GLSL, motionAnimated, motionOffset, motionUniforms } from '../motion'
import { HASH_GLSL } from '../noiseGlsl'
import type { EffectDef } from '../types'
import { VIGNETTE_GLSL, vignetteOn, vignetteUniforms } from '../vignette'
import { fontLoaded, makeAtlas } from './atlas'
import { BACKGROUNDS, PALETTES, rgb } from './palettes'
import { PARAMS } from './params'
import { initAscii, reviveAscii, STYLES } from './styles'

const CELLS = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uGrid, uShift;
uniform int uSamples;
void main() {
  vec2 cell = floor(gl_FragCoord.xy) - 1.0 + uShift;
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 8; y++) {
    if (y >= uSamples) break;
    for (int x = 0; x < 8; x++) {
      if (x >= uSamples) break;
      vec2 q = (cell + (vec2(x, y) + 0.5) / float(uSamples)) / uGrid;
      if (any(lessThan(q, vec2(0.0))) || any(greaterThanEqual(q, vec2(1.0)))) continue;
      vec2 uv = uRect.xy + uRect.zw * q;
      if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) sum += texture(uInput, uv);
    }
  }
  o = sum / float(uSamples * uSamples);
}`

const LEVELS = /* glsl */ `
uniform sampler2D uCells;
void main() {
  float lo = 1.0, hi = 0.0;
  ivec2 size = textureSize(uCells, 0);
  for (int y = 0; y < 32; y++) for (int x = 0; x < 32; x++) {
    ivec2 p = min(size - 1, ivec2((vec2(x, y) + 0.5) / 32.0 * vec2(size)));
    vec4 c = texelFetch(uCells, p, 0);
    if (c.a <= 0.5) continue;
    float l = dot(c.rgb / c.a, vec3(0.299, 0.587, 0.114));
    lo = min(lo, l); hi = max(hi, l);
  }
  if (hi < lo) { lo = 0.0; hi = 1.0; }
  float span = max(0.08, hi - lo);
  o = vec4((lo + hi - span) * 0.5, span, 0.0, 1.0);
}`

const TONE = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uCells, uLevels;
uniform bool uAuto, uInvert, uPaper;
uniform float uBrightness, uContrast, uGamma, uScatter, uCutoff;
${MOTION_GLSL}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 cell = p - 1 - uMI;
  vec4 c = texelFetch(uCells, p, 0);
  float y = c.a > 0.0 ? dot(c.rgb / c.a, vec3(0.299, 0.587, 0.114)) : 0.0;
  if (uAuto) { vec2 l = texelFetch(uLevels, ivec2(0), 0).rg; y = clamp((y - l.x) / l.y, 0.0, 1.0); }
  y = clamp((y - 0.5) * exp2(uContrast / 50.0) + 0.5 + uBrightness / 200.0, 0.0, 1.0);
  y = pow(y, 1.0 / uGamma);
  if (uInvert) y = 1.0 - y;
  float rnd = hash01(pcg(uvec3(uint(cell.x), uint(cell.y), uMSeed + 9187u)).x);
  y = clamp(y * (1.0 + (rnd - 0.5) * uScatter * 1.8), 0.0, 1.0);
  if (uMFlicker > 0.0) y = clamp(y + uMFlicker * 0.36 * (2.0 * cellFlicker(cell, 17u) - 1.0), 0.0, 1.0);
  o = vec4(y, c.a, rnd, (uPaper ? 1.0 - y : y) >= uCutoff ? 1.0 : 0.0);
}`

const DRAW = /* glsl */ `
uniform sampler2D uInput, uCells, uTone, uAtlas;
uniform vec4 uRect;
uniform vec2 uGrid, uShift;
uniform float uAspect, uCount, uMix, uUnderlay, uGlyphOp, uGlyphFade, uBoost;
uniform bool uOverlay, uTransparent, uLight, uVignette;
uniform int uColor, uBlend;
uniform vec3 uMono, uBg, uPalette[4];
${BLEND_GLSL}
${VIGNETTE_GLSL}
float glyph(float index, vec2 local, vec2 dx, vec2 dy, float cellWidth) {
  vec2 tile = vec2(mod(index, 16.0), floor(index / 16.0)) * vec2(64.0, 128.0);
  vec2 size = vec2(textureSize(uAtlas, 0));
  // Мип 6 содержит ровно 1×2 тексела своего символа. Для клетки мельче трёх пикселей берём его площадь,
  // а не случайную точку буквы: средняя яркость мелкого превью остаётся той же
  ivec2 t = ivec2(tile / 64.0);
  float avg = (texelFetch(uAtlas, t, 6).a + texelFetch(uAtlas, t + ivec2(0, 1), 6).a) * 0.5;
  avg *= (128.0 / 96.0) * 0.64 * (64.0 / 96.0) / uAspect;
  if (cellWidth <= 2.0) return avg;
  vec2 stretch = vec2(uAspect / (64.0 / 96.0), 1.0) / 0.8;
  vec2 q = (local - 0.5) * stretch + 0.5;
  vec2 gx = dx * stretch * vec2(64.0, 96.0);
  vec2 gy = dy * stretch * vec2(64.0, 96.0);
  float lod = clamp(log2(max(max(length(gx), length(gy)), 1.0)), 0.0, 5.0);
  float edge = exp2(ceil(lod)) * 0.5;
  vec2 pixel = tile + vec2(0.0, 16.0) + q * vec2(64.0, 96.0);
  pixel = clamp(pixel, tile + edge, tile + vec2(64.0, 128.0) - edge);
  float a = textureGrad(uAtlas, pixel / size, gx / size, gy / size).a;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) a = 0.0;
  return mix(avg, a, smoothstep(2.0, 3.0, cellWidth));
}
void main() {
  vec4 original = texture(uInput, vUv);
  vec2 g = (vUv - uRect.xy) / uRect.zw * uGrid - uShift;
  // Производные до floor и до ветвлений: на границах клеток они непрерывны
  vec2 dx = dFdx(g), dy = dFdy(g);
  ivec2 p = ivec2(floor(g)) + 1;
  vec2 local = fract(g);
  ivec2 n = textureSize(uTone, 0);
  p = clamp(p, ivec2(0), n - 1);
  vec4 tone = texelFetch(uTone, p, 0);
  vec4 cell = texelFetch(uCells, p, 0);
  float y = uLight && !uOverlay ? 1.0 - tone.r : tone.r;
  float index = floor(clamp(y, 0.0, 1.0) * (uCount - 1.0) + 0.5);
  float cov = glyph(index, local, dx, dy, 1.0 / max(length(vec2(dx.x, dy.x)), 1e-6));
  if (tone.g <= 0.5 || tone.a < 0.5) cov = 0.0;
  vec2 inRect = (vUv - uRect.xy) / uRect.zw;
  if (any(lessThan(inRect, vec2(0.0))) || any(greaterThanEqual(inRect, vec2(1.0)))) cov = 0.0;
  vec3 color = uMono;
  if (uColor == 1) {
    vec3 c = cell.a > 0.0 ? cell.rgb / cell.a : vec3(0.0);
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    color = clamp(mix(vec3(l), c, 1.0 + uBoost), 0.0, 1.0);
  }
  if (uColor == 2) {
    float h = clamp(tone.r, 0.0, 1.0) * 3.0;
    int i = min(2, int(floor(h)));
    color = mix(uPalette[i], uPalette[i + 1], h - float(i));
  }
  vec4 result;
  if (uOverlay) {
    vec4 base = original * uUnderlay;
    float a = cov * uGlyphOp * mix(1.0, tone.r, uGlyphFade);
    vec3 cb = base.a > 0.0 ? clamp(base.rgb / base.a, 0.0, 1.0) : vec3(0.0);
    result = vec4(base.rgb * (1.0 - a) + mix(color, blendMode(uBlend, cb, color), base.a) * a, base.a + a * (1.0 - base.a));
  } else {
    float a = uTransparent ? 0.0 : original.a;
    result = vec4(uBg * a * (1.0 - cov) + color * cov, a + cov * (1.0 - a));
  }
  float k = uMix;
  if (uVignette) k *= vignette(vUv);
  o = original + (result - original) * k;
}`

export const ascii: EffectDef = {
  type: 'ascii', name: 'ASCII', category: 'Стилизация',
  params: PARAMS, canvas: { vignette: true },
  data: { init: initAscii, revive: reviveAscii },
  neutral: (v) => v.mix <= 0 || (v.overlay >= 0.5 && v.glyphOp <= 0 && v.underlay === 1),
  animated: (v) => v.mix > 0 && motionAnimated(v),
  render(ctx, input, v, data) {
    if (v.mix <= 0 || (v.overlay >= 0.5 && v.glyphOp <= 0 && v.underlay === 1)) return input
    const cols = Math.round(v.cols)
    const [rx, ry, rw, rh] = ctx.rect
    const rows = Math.max(1, Math.round(cols * rh * input.height / (rw * input.width) * v.spacing))
    const aspect = rw * input.width / cols / (rh * input.height / rows)
    const offset = motionOffset(v)
    const motion = motionUniforms(v, [offset[0] * ctx.pxPerUnit * cols / (rw * input.width), offset[1] * ctx.pxPerUnit * rows / (rh * input.height)])
    const shift = motion.uMF as number[]
    const cells = ctx.passTo(CELLS, { uInput: input, uRect: [rx, ry, rw, rh], uGrid: [cols, rows], uShift: shift, uSamples: Math.max(1, Math.min(8, Math.ceil(Math.max(rw * input.width / cols, rh * input.height / rows) / 2))) }, cols + 2, rows + 2)
    const levels = v.autoLevels >= 0.5 ? ctx.passTo(LEVELS, { uCells: cells }, 1, 1) : cells
    const bg = Math.round(v.bgMode) === 3 ? v.bgColor.slice(0, 3) : rgb(BACKGROUNDS[Math.round(v.bgMode)] ?? BACKGROUNDS[0])
    const light = v.bgMode < 3.5 && bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114 > 0.55
    const tone = ctx.passTo(TONE, { uCells: cells, uLevels: levels, uAuto: v.autoLevels >= 0.5, uPaper: light && v.overlay < 0.5, uInvert: v.invert >= 0.5, uBrightness: v.brightness, uContrast: v.contrast, uGamma: v.gamma, uScatter: v.scatter, uCutoff: v.cutoff, ...motion }, cols + 2, rows + 2)
    const ramp = Math.round(v.style) === 4 ? reviveAscii(data).ramp : (STYLES[Math.round(v.style)] ?? STYLES[0]).ramp
    const system = v.font >= 0.5
    const atlas = ctx.atlas(`ascii:${system}|${ramp}|${system || fontLoaded()}`, () => makeAtlas(ramp, system))

    return ctx.pass(DRAW, {
      uInput: input, uCells: cells, uTone: tone, uAtlas: atlas,
      uRect: ctx.rect, uGrid: [cols, rows], uShift: shift, uAspect: aspect, uCount: Array.from(ramp).length,
      uMix: v.mix, uOverlay: v.overlay >= 0.5, uUnderlay: v.underlay, uGlyphOp: v.glyphOp, uGlyphFade: v.glyphFade,
      uBlend: [0, 3, 4, 2, 1][Math.round(v.blend)] ?? 0,
      uColor: Math.round(v.colorMode), uMono: v.mono.slice(0, 3), uBoost: v.boost,
      uPalette: (PALETTES[Math.round(v.palette)] ?? PALETTES[0]).colors.flatMap(rgb),
      uBg: bg, uTransparent: v.bgMode >= 3.5, uLight: light,
      uVignette: vignetteOn(v), ...vignetteUniforms(ctx, v, input),
    })
  },
}
