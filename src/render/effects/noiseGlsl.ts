/// Общий целочисленный хэш эффектов с рисунком: шейдер и тот же счёт в JS.
/// PCG на 32-битных целых одинаков на любой видеокарте; хэш через sin на Metal даёт узоры.

/** Ставить первым в шейдере: без строки точности целые в заголовке FxRunner средние, а хэшу нужны все 32 бита. */
export const HASH_GLSL = /* glsl */ `
precision highp int;
uvec3 pcg(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
float hash01(uint v) {
  return float(v) / 4294967296.0;
}`

const m = Math.imul

/** Тот же PCG в JS: значения совпадают с шейдером бит в бит. */
export function pcg(x: number, y: number, z: number): [number, number, number] {
  x = (m(x, 1664525) + 1013904223) >>> 0
  y = (m(y, 1664525) + 1013904223) >>> 0
  z = (m(z, 1664525) + 1013904223) >>> 0
  x = (x + m(y, z)) >>> 0
  y = (y + m(z, x)) >>> 0
  z = (z + m(x, y)) >>> 0
  x = (x ^ (x >>> 16)) >>> 0
  y = (y ^ (y >>> 16)) >>> 0
  z = (z ^ (z >>> 16)) >>> 0
  x = (x + m(y, z)) >>> 0
  y = (y + m(z, x)) >>> 0
  z = (z + m(x, y)) >>> 0
  return [x, y, z]
}

export const hash01 = (v: number) => v / 4294967296
