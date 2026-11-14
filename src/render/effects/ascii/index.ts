/// ASCII: средний цвет ячеек → уровни → тон → символы. Весь кадр остаётся на GPU.
import { BLEND_GLSL } from '../../blendGlsl'
import { MOTION_GLSL, motionAnimated, motionOffset, motionUniforms } from '../motion'
import { HASH_GLSL } from '../noiseGlsl'
import type { EffectDef } from '../types'
import { VIGNETTE_GLSL, vignetteOn, vignetteUniforms } from '../vignette'
import { fontLoaded, makeAtlas } from './atlas'
import { BACKGROUNDS, BRICKS, PALETTES, rgb } from './palettes'
import { PARAMS } from './params'
import { hasOutlines, initAscii, isParticles, KINDS, reviveAscii, STYLES } from './styles'
import { STYLE_GLSL } from './drawStyles'
import { outlineTone } from './edges'
import { TONE_GLSL } from './common'
import { drawParticles, PARTICLE_SIDE, particlePad } from './particles'
import { REVEAL_GLSL, revealOn, revealUniforms } from '../reveal'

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
uniform sampler2D uCells;
uniform bool uPaper;
uniform float uCutoff;
${TONE_GLSL}
${MOTION_GLSL}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 cell = p - 1 - uMI;
  vec4 c = texelFetch(uCells, p, 0);
  float rnd = hash01(pcg(uvec3(uint(cell.x), uint(cell.y), uMSeed + 9187u)).x);
  float y = asciiTone(c, rnd);
  if (uMFlicker > 0.0) y = clamp(y + uMFlicker * 0.36 * (2.0 * cellFlicker(cell, 17u) - 1.0), 0.0, 1.0);
  o = vec4(y, c.a, rnd, (uPaper ? 1.0 - y : y) >= uCutoff ? 1.0 : 0.0);
}`

const DRAW = /* glsl */ `
uniform sampler2D uInput, uCells, uTone, uAtlas;
uniform vec4 uRect;
uniform vec2 uGrid, uShift;
uniform float uAspect, uCount, uMix, uUnderlay, uGlyphOp, uGlyphFade, uBoost;
uniform float uVariety;
uniform uint uVariant;
uniform bool uOverlay, uTransparent, uLight, uVignette, uEdges;
uniform int uColor, uBlend;
uniform vec3 uMono, uBg, uPalette[4];
${BLEND_GLSL}
${VIGNETTE_GLSL}
${HASH_GLSL}
${MOTION_GLSL}
${REVEAL_GLSL}
uniform bool uRv;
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
${STYLE_GLSL}
void main() {
  vec4 original = texture(uInput, vUv);
  vec2 g = (vUv - uRect.xy) / uRect.zw * uGrid - uShift;
  // Деление сразу на шаг в пикселях: у целочисленной клетки одинаковые локальные координаты до бита.
  if (uKind != 0) {
    vec2 size = vec2(textureSize(uInput, 0));
    g = (gl_FragCoord.xy - uRect.xy * size) / (uRect.zw * size / uGrid) - uShift;
  }
  // Производные до floor и до ветвлений: на границах клеток они непрерывны
  vec2 dx = dFdx(g), dy = dFdy(g);
  ivec2 base = ivec2(floor(g));
  ivec2 p = base + 1;
  vec2 local = fract(g);
  ivec2 n = textureSize(uTone, 0);
  p = clamp(p, ivec2(0), n - 1);
  vec4 tone = texelFetch(uTone, p, 0);
  vec4 cell = texelFetch(uCells, p, 0);
  if (uKind == 2) {
    cell = vec4(0.0); tone = vec4(0.0);
    for (int j = 0; j < 4; j++) for (int i = 0; i < 2; i++) {
      ivec2 at = base * ivec2(2, 4) + ivec2(i, j) + 1;
      cell += table(uCells, at) / 8.0;
      tone += table(uTone, at) / 8.0;
    }
  }
  float y = uLight && !uOverlay ? 1.0 - tone.r : tone.r;
  float index = floor(clamp(y, 0.0, 1.0) * (uCount - 1.0) + 0.5);
  if (uKind == 0 && uVariety > 0.0 && uCount > 1.0) {
    ivec2 cellId = base - uMI;
    float rnd = hash01(pcg(uvec3(uint(cellId.x), uint(cellId.y), uVariant + 73523u)).x);
    float pick = index + 0.5 + (rnd * 2.0 - 1.0) * uVariety * uCount;
    // Отражение вместо clamp: крайние знаки не скапливаются, на 100% весь набор равновероятен.
    index = min(uCount - 1.0, floor(uCount - abs(mod(pick, 2.0 * uCount) - uCount)));
  }
  vec2 w = max(abs(dx) + abs(dy), vec2(1e-6));
  float width = 1.0 / max(length(vec2(dx.x, dy.x)), 1e-6);
  vec3 color = cellColor(cell, tone.r);
  float cov;
  if (uKind == 1) cov = blocks(local, y, w);
  else if (uKind == 2) cov = braille(local, base, w);
  else if (uKind == 3) cov = dots(local, base, w, color);
  else if (uKind == 4) cov = dither(base, y, tone.b, w);
  else if (uKind == 5) {
    // У сплошного кирпичика тон меняет пластик: одного выбора формы, как у букв, здесь нет.
    if (uColor == 1) {
      float luma = cell.a > 0.0 ? dot(cell.rgb / cell.a, vec3(0.299, 0.587, 0.114)) : 0.0;
      color = clamp(luma > 1e-5 ? color * (tone.r / luma) : vec3(tone.r), 0.0, 1.0);
    } else if (uColor == 0) color *= tone.r;
    cov = bricks(local, w, color);
    if (uMFlicker > 0.0) color = clamp(color * (1.0 + uMFlicker * 0.35 * (2.0 * cellFlicker(base - uMI, 17u) - 1.0)), 0.0, 1.0);
  }
  else if (uKind == 6) cov = tiles(local, dx, dy, w, width, tone.r, tone.a, tone.b, color);
  else cov = glyph(index, local, dx, dy, width);
  if (uEdges && tone.a >= 1.5) cov = mix(cov, glyph(uCount + tone.a - 2.0, local, dx, dy, width), tone.b);
  // Переход по ячейкам: у каждой свой ход по фронту. В пути буква перебирается случайными знаками набора и встаёт на свою
  float show = 1.0, take = 0.0;
  if (uRv) {
    ivec2 rc = base - uMI;
    float order = revealOrder((vec2(base) + 0.5 + uShift) / uGrid, rvHash(rc, 3u));
    show = revealLocal(uRvIn, order);
    take = revealLocal(uRvOut, order);
    float path = show < 1.0 ? show : take;
    if (uKind == 0 && uCount > 1.5 && path > 0.0 && path < 0.7) {
      float pick = rvHash(rc + ivec2(0, int(floor(path * 9.0)) * 7919), show < 1.0 ? 17u : 19u);
      cov = glyph(1.0 + floor(pick * (uCount - 1.0)), local, dx, dy, width);
    }
  }
  // Пластик и плитка существуют и в тенях. У брайля прозрачность и порог проверены для каждой точки отдельно.
  if (uKind != 2 && (tone.g <= 0.5 || (uKind < 5 && tone.a < 0.5))) cov = 0.0;
  vec2 inRect = (vUv - uRect.xy) / uRect.zw;
  if (any(lessThan(inRect, vec2(0.0))) || any(greaterThanEqual(inRect, vec2(1.0)))) cov = 0.0;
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
  if (uRv) {
    // Снятие: ячейка целиком становится картинкой. Появление: ячейка проступает целиком, вместе с фоном
    float t = smoothstep(0.35, 1.0, take);
    o = t >= 1.0 ? original : mix(o, original, t);
    float a = smoothstep(0.0, 0.45, show);
    o = uRvKeep ? (a <= 0.0 ? original : mix(original, o, a)) : o * a;
  }
}`

export const ascii: EffectDef = {
  type: 'ascii', name: 'ASCII', category: 'Стилизация',
  params: PARAMS, canvas: { vignette: true },
  data: { init: initAscii, revive: reviveAscii },
  neutral: (v) => v.mix <= 0 || (v.overlay >= 0.5 && v.glyphOp <= 0 && v.underlay === 1),
  animated: (v) => v.mix > 0 && (isParticles(v.style) ? v.pSpeed > 0 : motionAnimated(v)),
  // У частиц своих ячеек нет: их переход общий
  ownReveal: (v) => v.mix > 0 && !isParticles(v.style) && !(v.overlay >= 0.5 && v.glyphOp <= 0 && v.underlay === 1),
  pad: (v, box) => isParticles(v.style) && v.mix > 0 ? particlePad(v, box) : 0,
  sampleWidth: (v) => isParticles(v.style) ? PARTICLE_SIDE : 0,
  render(ctx, input, v, data) {
    if (v.mix <= 0 || (v.overlay >= 0.5 && v.glyphOp <= 0 && v.underlay === 1)) return input
    const cols = Math.round(v.cols)
    const style = STYLES[Math.round(v.style)] ?? STYLES[0]
    if (style.kind === 'particles') {
      const cells = v.autoLevels >= 0.5 ? ctx.passTo(CELLS, { uInput: input, uRect: ctx.rect, uGrid: [32,32], uShift: [0,0], uSamples: 4 }, 34, 34) : input
      const levels = v.autoLevels >= 0.5 ? ctx.passTo(LEVELS, { uCells: cells }, 1, 1) : input
      return drawParticles(ctx, input, levels, v)
    }
    const kind = KINDS.indexOf(style.kind)
    const [rx, ry, rw, rh] = ctx.rect
    const rows = Math.max(1, Math.round(cols * rh * input.height / (rw * input.width) * (style.aspect ?? v.spacing)))
    const aspect = rw * input.width / cols / (rh * input.height / rows)
    const offset = motionOffset(v)
    const motion = motionUniforms(v, [offset[0] * ctx.pxPerUnit * cols / (rw * input.width), offset[1] * ctx.pxPerUnit * rows / (rh * input.height)])
    const shift = motion.uMF as number[]
    const grid = kind === 2 ? [cols * 2, rows * 4] : [cols, rows]
    const cellShift = kind === 2 ? [shift[0] * 2, shift[1] * 4] : shift
    const cells = ctx.passTo(CELLS, { uInput: input, uRect: [rx, ry, rw, rh], uGrid: grid, uShift: cellShift, uSamples: Math.max(1, Math.min(8, Math.ceil(Math.max(rw * input.width / grid[0], rh * input.height / grid[1]) / 2))) }, grid[0] + 2, grid[1] + 2)
    const levels = v.autoLevels >= 0.5 ? ctx.passTo(LEVELS, { uCells: cells }, 1, 1) : cells
    const bg = Math.round(v.bgMode) === 3 ? v.bgColor.slice(0, 3) : rgb(BACKGROUNDS[Math.round(v.bgMode)] ?? BACKGROUNDS[0])
    const light = v.bgMode < 3.5 && bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114 > 0.55
    const tone = ctx.passTo(TONE, { uCells: cells, uLevels: levels, uAuto: v.autoLevels >= 0.5, uPaper: kind !== 6 && light && v.overlay < 0.5, uInvert: v.invert >= 0.5, uBrightness: v.brightness, uContrast: v.contrast, uGamma: v.gamma, uScatter: v.scatter, uCutoff: v.cutoff, ...motion, uMI: kind === 2 ? (motion.uMI as number[]).map((n, i) => n * (i === 0 ? 2 : 4)) : motion.uMI }, grid[0] + 2, grid[1] + 2)
    const ramp = Math.round(v.style) === 4 ? reviveAscii(data).ramp : style.ramp || ' '
    const system = v.font >= 0.5
    const edges = v.edges >= 0.5 && v.edgeStrength > 0 && hasOutlines(v.style)
    const outlined = edges ? outlineTone(ctx, cells, tone, v, shift) : tone
    const atlas = ctx.atlas(`ascii:${system}|${ramp}|${system || fontLoaded()}|${edges}`, () => makeAtlas(ramp, system, edges))

    const drawn = ctx.pass(DRAW, {
      uInput: input, uCells: cells, uTone: outlined, uAtlas: atlas, uEdges: edges,
      uKind: kind, uDither: Math.round(v.dither), ...motion,
      uVariety: v.variety ?? 0, uVariant: Math.round(v.variant ?? 0) >>> 0,
      uTileGap: v.tileGap, uTileSoft: v.tileSoft, uTileInk: Math.round(v.tileInk), uTileAccent: v.tileAccent, uTileFlip: v.tileFlip,
      uBricks: BRICKS.flatMap(rgb),
      uRect: ctx.rect, uGrid: [cols, rows], uShift: shift, uAspect: aspect, uCount: Array.from(ramp).length,
      uMix: v.mix, uOverlay: v.overlay >= 0.5, uUnderlay: v.underlay, uGlyphOp: v.glyphOp, uGlyphFade: v.glyphFade,
      uBlend: [0, 3, 4, 2, 1][Math.round(v.blend)] ?? 0,
      uColor: Math.round(v.colorMode), uMono: v.mono.slice(0, 3), uBoost: v.boost,
      uPalette: (PALETTES[Math.round(v.palette)] ?? PALETTES[0]).colors.flatMap(rgb),
      uBg: bg, uTransparent: v.bgMode >= 3.5, uLight: light,
      uVignette: vignetteOn(v), ...vignetteUniforms(ctx, v, input),
      uRv: revealOn(v), ...revealUniforms(ctx, v, input),
    })
    return drawn
  },
}
