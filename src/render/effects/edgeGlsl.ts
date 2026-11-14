/// Правило «За краем»: что видит эффект, когда луч уходит за настоящую картинку. Одна выборка на все эффекты, без копий.
/// Настоящая картинка — весь кадр или, у папки с запасом, вся цель: сначала берётся она, правило — только за её пределами.

/** Пункты списка «За краем» у эффекта. Первый — по умолчанию */
export const EDGE_OPTIONS = [
  { value: 0, label: 'Отразить' },
  { value: 1, label: 'Продлить край' },
  { value: 2, label: 'Прозрачно' },
]

/**
 * `edgeTexture(t, uv, real, mode)`: real — прямоугольник настоящей картинки в долях цели (x0, y0, x1, y1).
 * Внутри него, между центрами крайних текселей, выборка та же, что `texture`, до бита: кадр без выхода за край прежний.
 * Отражение — по центрам крайних текселей: крайний столбец не повторяется, шва нет.
 */
export const EDGE_GLSL = /* glsl */ `
vec4 edgeTexture(sampler2D t, vec2 uv, vec4 real, int mode) {
  vec2 n = vec2(textureSize(t, 0));
  vec2 p = uv * n;
  vec2 lo = real.xy * n + 0.5, hi = real.zw * n - 0.5;
  if (all(greaterThanEqual(p, lo)) && all(lessThanEqual(p, hi))) return texture(t, uv);
  if (mode == 2) {
    if (any(lessThan(p, real.xy * n)) || any(greaterThan(p, real.zw * n))) return vec4(0.0);
    return texture(t, clamp(p, lo, hi) / n);
  }
  if (mode == 1) return texture(t, clamp(p, lo, hi) / n);
  vec2 span = max(hi - lo, vec2(0.0));
  vec2 c = mod(p - lo, max(2.0 * span, vec2(1e-6)));
  return texture(t, (lo + span - abs(c - span)) / n);
}`
