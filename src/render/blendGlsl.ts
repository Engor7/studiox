/// Формулы режимов наложения, одни на слои и на эффекты. Номер режима — место в BLEND_MODES.
/// cb — то, что снизу, cs — то, что сверху: значения как в кадре, без премультипликации, в пределах 0–1.
export const BLEND_GLSL = /* glsl */ `
vec3 blendSoftD(vec3 b) {
  return mix(((16.0 * b - 12.0) * b + 4.0) * b, sqrt(b), step(0.25, b));
}
vec3 blendMode(int mode, vec3 cb, vec3 cs) {
  switch (mode) {
    case 1: return cb * cs;
    case 2: return cb + cs - cb * cs;
    case 3: return mix(2.0 * cb * cs, 1.0 - 2.0 * (1.0 - cb) * (1.0 - cs), step(0.5, cb));
    case 4: return mix(cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb), cb + (2.0 * cs - 1.0) * (blendSoftD(cb) - cb), step(0.5, cs));
    case 5: return min(cb + cs, vec3(1.0));
    case 6: return min(cb, cs);
    case 7: return max(cb, cs);
    case 8: return abs(cb - cs);
    case 9: return cb + cs - 2.0 * cb * cs;
  }
  return cs;
}`
