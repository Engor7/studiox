/// Рисунок внутри ячейки. Производные приходят от непрерывной сетки, до floor и ветвлений.
export const STYLE_GLSL = /* glsl */ `
uniform int uKind, uDither, uTileInk;
uniform float uTileGap, uTileSoft, uTileAccent, uTileFlip;
uniform vec3 uBricks[32];
const int BRAILLE[8] = int[8](0, 4, 6, 2, 3, 7, 5, 1);
const int BAYER4[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
const int BAYER8[64] = int[64](
  0,32,8,40,2,34,10,42, 48,16,56,24,50,18,58,26,
  12,44,4,36,14,46,6,38, 60,28,52,20,62,30,54,22,
  3,35,11,43,1,33,9,41, 51,19,59,27,49,17,57,25,
  15,47,7,39,13,45,5,37, 63,31,55,23,61,29,53,21);
// Усредняем уже к двум пикселям на период: ожидание одного пикселя оставляет алиасинг на границе Найквиста.
float fineMix(vec2 w) { return smoothstep(0.25, 0.5, max(w.x, w.y)); }
float edge(float d, float w) { return clamp(0.5 - d / max(w, 1e-6), 0.0, 1.0); }
float boxD(vec2 q, float halfSize, float radius) {
  vec2 d = abs(q) - halfSize + radius;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - radius;
}
vec4 table(sampler2D tex, ivec2 p) { return texelFetch(tex, clamp(p, ivec2(0), textureSize(tex, 0) - 1), 0); }
vec3 cellColor(vec4 cell, float tone) {
  if (uColor == 1) {
    vec3 c = cell.a > 0.0 ? cell.rgb / cell.a : vec3(0.0);
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    return clamp(mix(vec3(l), c, 1.0 + uBoost), 0.0, 1.0);
  }
  if (uColor == 2) {
    float h = clamp(tone, 0.0, 1.0) * 3.0;
    int i = min(2, int(floor(h)));
    return mix(uPalette[i], uPalette[i + 1], h - float(i));
  }
  return uMono;
}
float blocks(vec2 local, float y, vec2 w) {
  float level = min(4.0, floor(y * 5.0));
  // Точная площадь пересечения пикселя с 16 подъячеек: даже дробный шаг не даёт муара.
  vec2 lo = local - w * 0.5, hi = local + w * 0.5;
  float cov = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    if (float(BAYER4[j * 4 + i]) >= level * 4.0) continue;
    vec2 a = vec2(i, j) * 0.25;
    vec2 area = (floor(hi) - floor(lo)) * 0.25 + clamp(fract(hi) - a, 0.0, 0.25) - clamp(fract(lo) - a, 0.0, 0.25);
    cov += area.x * area.y;
  }
  return mix(clamp(cov / max(w.x * w.y, 1e-8), 0.0, 1.0), level * 0.25, fineMix(w));
}
float braille(vec2 local, ivec2 p, vec2 w) {
  float cov = 0.0, count = 0.0;
  vec2 s = local * vec2(2.0, 4.0);
  float width = max(w.x * 2.0, w.y * 4.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 2; i++) {
    vec4 t = table(uTone, p * ivec2(2, 4) + ivec2(i, j) + 1);
    float y = uLight && !uOverlay ? 1.0 - t.r : t.r;
    float on = y > (float(BRAILLE[j * 2 + i]) + 0.5) / 8.0 && t.g > 0.5 && t.a > 0.5 ? 1.0 : 0.0;
    cov += on * edge(length(s - vec2(i, j) - 0.5) - 0.32, width);
    count += on;
  }
  return mix(min(1.0, cov), count / 8.0 * 3.14159265 * 0.32 * 0.32, fineMix(w * vec2(2.0, 4.0)));
}
float dither(ivec2 p, float y, float rnd, vec2 w) {
  ivec2 cell = p - uMI;
  int side = uDither == 0 ? 4 : 8;
  ivec2 q = (cell % side + side) % side;
  float rank = uDither == 0 ? float(BAYER4[q.y * 4 + q.x]) : float(BAYER8[q.y * 8 + q.x]);
  float threshold = uDither == 2 ? rnd : (rank + 0.5) / float(side * side);
  float avg = uDither == 2 ? y : floor(y * float(side * side) + 0.5) / float(side * side);
  return mix(y > threshold ? 1.0 : 0.0, avg, fineMix(w));
}
float dots(vec2 local, ivec2 p, vec2 w, inout vec3 color) {
  float cov = 0.0, total = 0.0;
  vec3 sum = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 at = p + ivec2(i, j) + 1;
    vec4 t = table(uTone, at), c = table(uCells, at);
    float y = uLight && !uOverlay ? 1.0 - t.r : t.r;
    float r = 0.68 * sqrt(y);
    float a = y > 0.0 && t.g > 0.5 && t.a > 0.5 ? edge(length(local - vec2(i, j) - 0.5) - r, max(w.x, w.y)) : 0.0;
    sum += cellColor(c, t.r) * a; total += a; cov = max(cov, a);
  }
  if (total > 0.0) color = sum / total;
  vec4 t = table(uTone, p + 1);
  float y = uLight && !uOverlay ? 1.0 - t.r : t.r;
  float r = 0.68 * sqrt(y), r2 = r * r;
  // Круги соседей пересекаются при r > 0.5. До r=sqrt(0.5) четверных пересечений нет.
  float segment = r > 0.5 ? r2 * acos(0.5 / r) - 0.5 * sqrt(max(0.0, r2 - 0.25)) : 0.0;
  float avg = 3.14159265 * r2 - 4.0 * segment;
  return mix(cov, avg, fineMix(w));
}
float bricks(vec2 local, vec2 w, inout vec3 color) {
  if (uColor == 1) {
    float best = 1e9; vec3 nearest = color;
    for (int i = 0; i < 32; i++) {
      vec3 d = color - uBricks[i];
      float dist = dot(d, d);
      if (dist < best) { best = dist; nearest = uBricks[i]; }
    }
    color = nearest;
  }
  vec2 q = local - 0.5;
  float width = max(w.x, w.y), d = boxD(q, 0.455, 0.045);
  float cov = edge(d, width);
  vec3 plastic = color;
  float bevel = smoothstep(-0.04, 0.0, d);
  float side = dot(q, vec2(-0.70710678));
  color *= 0.85 + bevel * clamp(side * 1.5, -0.24, 0.16);
  float r = length(q), stud = edge(r - 0.245, width);
  float height = sqrt(max(0.0, 1.0 - dot(q / 0.245, q / 0.245)));
  vec3 normal = vec3(q / 0.245, height);
  float light = clamp(dot(normal, normalize(vec3(-0.5, -0.6, 1.0))), 0.0, 1.0);
  vec3 top = plastic * (0.65 + light * 0.4) + vec3(pow(light, 18.0) * 0.075);
  float shadow = edge(length(q - vec2(0.026, 0.035)) - 0.26, width) * (1.0 - stud);
  color = mix(color * (1.0 - shadow * 0.3), top, stud);
  float small = fineMix(w * 2.0);
  color = mix(color, plastic * 0.85, small);
  return mix(cov, 0.91 * 0.91 - (4.0 - 3.14159265) * 0.045 * 0.045, fineMix(w));
}
float tiles(vec2 local, vec2 dx, vec2 dy, vec2 w, float width, float y, float visible, float rnd, inout vec3 color) {
  float halfSize = 0.5 * (1.0 - uTileGap * 0.7), radius = 0.035 * min(1.0, uTileGap * 5.0);
  vec2 q = local - 0.5;
  float d = boxD(q, halfSize, radius);
  float along = abs(q.x) > abs(q.y) ? q.y : q.x;
  // Короткие штрихи края остаются внутри своей плитки; даже при дрейфе плитки не пересекаются.
  float dash = step(0.55, fract(along * 18.0 + rnd * 13.0));
  d += uTileSoft * uTileGap * dash * 0.055;
  float cov = uTileGap <= 0.0 ? 1.0 : edge(d, max(w.x, w.y));
  float avg = 4.0 * halfSize * halfSize - (4.0 - 3.14159265) * radius * radius;
  cov = mix(cov, avg, fineMix(w));
  float index = floor(clamp(y, 0.0, 1.0) * (uCount - 1.0) + 0.5);
  float ink = glyph(index, local, dx, dy, width) * visible;
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  float white = uTileInk == 1 || (uTileInk == 0 && luma < 0.5) ? 1.0 : 0.0;
  if (rnd < uTileFlip * 0.035) white = 1.0 - white;
  vec3 paint = vec3(white);
  if (fract(rnd * 173.0) < uTileAccent * 0.025) {
    paint = mix(vec3(1.0, 0.30, 0.08), vec3(0.61, 0.20, 0.95), step(0.5, fract(rnd * 37.0)));
  }
  color = mix(color, paint, ink);
  return cov;
}
`
