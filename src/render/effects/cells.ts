/// Целые клетки от края до края: подогнанная сетка, резкое отсечение и общая длительность перехода в секундах.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uFlashColor, uLineColor, uPixelFrame;
uniform vec2 uBox, uGrid, uDir;
uniform float uProgress, uMixRand, uFlash, uShrink, uLevels, uLines, uLineWidth, uPx, uPixelRatio;
uniform int uOrder;
uniform uint uSeed;

float cellRand(ivec2 c, uint seed) { return hash01(pcg(uvec3(uint(c.x), uint(c.y), seed)).x); }
float gridLine(float point, float boundary, float width) {
  float odd = mod(ceil(width - 1e-5), 2.0) * 0.5;
  float center = floor(boundary - odd + 0.5) + odd;
  return clamp((width * 0.5 - abs(point - center)) * uPixelRatio + 0.5, 0.0, 1.0);
}
float spiralRank(vec2 c, vec2 n) {
  float ring = min(min(c.x, c.y), min(n.x - 1.0 - c.x, n.y - 1.0 - c.y));
  vec2 size = n - 2.0 * ring, p = c - ring;
  float before = n.x * n.y - size.x * size.y;
  if (size.y == 1.0) return before + p.x;
  if (size.x == 1.0) return before + p.y;
  if (p.y == 0.0) return before + p.x;
  if (p.x == size.x - 1.0) return before + size.x - 1.0 + p.y;
  if (p.y == size.y - 1.0) return before + size.x + size.y - 2.0 + size.x - 1.0 - p.x;
  return before + 2.0 * size.x + size.y - 3.0 + size.y - 1.0 - p.y;
}
void main() {
  if (uProgress >= 1.0) { o = vec4(0.0); return; }
  vec4 base = texture(uInput, vUv);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  ivec2 cell = ivec2(clamp(floor(q * uGrid), vec2(0.0), uGrid - 1.0));
  vec2 lo = vec2(cell) / uGrid, hi = (vec2(cell) + 1.0) / uGrid;
  float r = cellRand(cell, uSeed), part = 0.5;
  if (r < uLevels * 0.5) {
    ivec2 child = ivec2(clamp(floor((q - lo) / (hi - lo) * 2.0), vec2(0.0), vec2(1.0)));
    vec2 halfSize = (hi - lo) * 0.5;
    lo += vec2(child) * halfSize;
    hi = lo + halfSize;
    r = cellRand(cell * 2 + child, uSeed + 193u);
    float childRank = child.y == 0 ? float(child.x) : 3.0 - float(child.x);
    part = (childRank + 0.5) * 0.25;
  }
  vec2 center = (lo + hi) * 0.5 * uBox, cs = (hi - lo) * uBox;
  vec2 fromCenter = center - uBox * 0.5;
  float ord = r;
  if (uOrder == 1) {
    float reach = dot(abs(uDir), uBox - uBox / uGrid);
    ord = reach > 1e-6 ? dot(fromCenter, uDir) / reach + 0.5 : 0.5;
  } else if (uOrder == 2 || uOrder == 3) {
    float reach = length((uBox - uBox / uGrid) * 0.5);
    ord = reach > 1e-6 ? length(fromCenter) / reach : 0.5;
    if (uOrder == 3) ord = 1.0 - ord;
  } else if (uOrder == 4) ord = (float(cell.y) + part) / uGrid.y;
  else if (uOrder == 5) ord = 1.0 - (spiralRank(vec2(cell), uGrid) + 1.0 - part) / (uGrid.x * uGrid.y);
  if (uOrder != 0) ord = mix(clamp(ord, 0.0, 1.0), r, uMixRand);

  float t = clamp((uProgress - ord + 0.075) / 0.075, 0.0, 1.0);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  float flash = sin(3.14159265359 * t);
  rgb = mix(rgb, uFlashColor.rgb, clamp(uFlash * uFlashColor.a * flash * flash, 0.0, 1.0));
  vec2 p = q * uBox, texSize = vec2(textureSize(uInput, 0));
  vec2 pixel = (vUv * texSize * uPixelFrame.zw + uPixelFrame.xy) / uPixelRatio;
  vec2 a = ((uRect.xy + lo * uRect.zw) * texSize * uPixelFrame.zw + uPixelFrame.xy) / uPixelRatio;
  vec2 b = ((uRect.xy + hi * uRect.zw) * texSize * uPixelFrame.zw + uPixelFrame.xy) / uPixelRatio;
  float width = uLineWidth * uPx / uPixelRatio, grid = 0.0;
  // Единое покрытие, а не наложенные друг на друга половины обводок клеток.
  if (uLines > 0.0) {
    if (lo.x > 1e-6) grid = max(grid, gridLine(pixel.x, a.x, width));
    if (lo.y > 1e-6) grid = max(grid, gridLine(pixel.y, a.y, width));
    if (hi.x < 1.0 - 1e-6) grid = max(grid, gridLine(pixel.x, b.x, width));
    if (hi.y < 1.0 - 1e-6) grid = max(grid, gridLine(pixel.y, b.y, width));
  }
  float fade = min(1.0, min(uProgress, 1.0 - uProgress) / 0.04);
  float alpha = uProgress < ord ? base.a : 0.0;
  if (uShrink > 0.0 && t > 0.0) {
    vec2 cover = clamp((cs * 0.5 * (1.0 - uShrink * t) - abs(p - center)) * uPx + 0.5, 0.0, 1.0);
    alpha *= cover.x * cover.y;
  }
  // Под линией нет картинки клетки: даже прозрачный цвет сетки не окрашивается её содержимым.
  alpha *= 1.0 - grid;
  float lineAlpha = base.a * grid * uLineColor.a * fade;
  o = vec4(rgb * alpha + uLineColor.rgb * lineAlpha, alpha + lineAlpha);
}`

function progress(v: FxValues) {
  if (v.auto < 0.5) return v.dir >= 0.5 ? 1 - v.p : v.p
  if (v.cd <= 0) return v.dir >= 0.5 ? 0 : 1
  const duration = Math.max(1e-6, Math.min(v.duration, v.cd))
  const p = v.dir >= 0.5 ? 1 - v.ct / duration : 1 - (v.cd - v.ct) / duration
  return Math.min(1, Math.max(0, p))
}

const detail = { group: 'Подробно', closed: true }
const finish = { group: 'Отделка', closed: true }
const grid = { group: 'Сетка', closed: true }

export const cells: EffectDef = {
  type: 'cells', name: 'Клетки', category: 'Переход', clipTime: true, frameBounds: true,
  params: [
    { key: 'auto', label: 'Автоматически', type: 'toggle', def: 1 },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 10, step: 0.05, digits: 2, unit: 'с', def: 0.5, when: v => v.auto >= 0.5 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => v.auto < 0.5 },
    { key: 'dir', label: 'Что делает', type: 'select', def: 0, options: ['Исчезает', 'Появляется'].map((label, value) => ({ value, label })) },
    { key: 'size', label: 'Размер клеток', type: 'number', min: 8, max: 1000, step: 1, digits: 0, def: 135 },
    { key: 'order', label: 'Порядок', type: 'select', def: 0, options: ['Случайно', 'Волной', 'Из центра', 'К центру', 'Рядами', 'По спирали'].map((label, value) => ({ value, label })) },
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: 0, when: v => Math.round(v.order) === 1 },
    { key: 'lines', label: 'Сетка', type: 'toggle', def: 0, ...grid },
    { key: 'lineColor', label: 'Цвет сетки', type: 'color', def: [1, 1, 1, 1], ...grid },
    { key: 'lineWidth', label: 'Толщина', type: 'number', min: 1, max: 20, step: 1, digits: 0, def: 1, ...grid },
    { key: 'flash', label: 'Вспышка', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0, ...finish },
    { key: 'flashColor', label: 'Цвет вспышки', type: 'color', def: [1, 1, 1, 1], ...finish },
    { key: 'shrink', label: 'Сжатие', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...finish },
    { key: 'mixRand', label: 'Случайность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...detail, when: v => Math.round(v.order) !== 0 },
    { key: 'ratio', label: 'Вытянуть', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...detail },
    { key: 'levels', label: 'Крупные и мелкие', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...detail },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...detail },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Крупные', values: { size: 270 } },
    { label: 'Мелкая россыпь', values: { size: 54 } },
    { label: 'Волна', values: { order: 1 } },
    { label: 'Из центра', values: { order: 2 } },
    { label: 'По спирали', values: { order: 5 } },
    { label: 'С сеткой', values: { lines: 1 } },
    { label: 'Разные', values: { levels: 0.7 } },
    { label: 'Вспышки', values: { flash: 1 } },
  ],
  neutral: v => progress(v) <= 0,
  animated: v => v.auto >= 0.5,
  pixelGrid: v => v.lines >= 0.5,
  render(ctx, input, v) {
    const p = progress(v)
    if (p <= 0) return input
    const angle = v.angle * Math.PI / 180
    const rect = ctx.visibleRect ?? ctx.rect
    const box = [rect[2] * input.width / ctx.pxPerUnit, rect[3] * input.height / ctx.pxPerUnit]
    const size = [v.size * 2 ** v.ratio, v.size * 2 ** -v.ratio]
    const counts = box.map((side, i) => Math.max(1, Math.round(side / size[i])))
    const px = ctx.pxPerUnit / ctx.pixelRatio
    const lineWidth = ctx.pixelAligned ? Math.max(1, Math.round(v.lineWidth * px)) / px : v.lineWidth
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: rect, uBox: box, uGrid: counts, uPx: ctx.pxPerUnit,
      uPixelRatio: ctx.pixelAligned ? ctx.pixelRatio : 1, uPixelFrame: ctx.pixelFrame ?? [0, 0, 1, 1],
      uProgress: p, uMixRand: v.mixRand,
      uDir: [Math.cos(angle), Math.sin(angle)], uOrder: Math.round(v.order), uSeed: Math.floor(v.seed) >>> 0,
      uFlash: v.flash, uFlashColor: [...v.flashColor], uShrink: v.shrink, uLevels: v.levels,
      uLines: v.lines >= 0.5 ? 1 : 0, uLineColor: [...v.lineColor], uLineWidth: lineWidth,
    })
  },
}
