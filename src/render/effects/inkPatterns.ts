/// Растущие пятна: дымчатый край, жидкие затёки и направленные волокна сухой кисти.
export const INK_PATTERNS_GLSL = /* glsl */ `
uniform int uPattern, uSpotsCount;
uniform vec2 uCenters[12], uBrush;

vec2 spotField(vec2 p) {
  vec2 q = p / uScale;
  vec2 warp = vec2(fbm(q * 1.7 + uPhase * 0.35, uSeed + 317u),
                   fbm(q * 1.7 + uPhase * 0.35 + 19.1, uSeed + 719u)) - 0.5;
  vec2 delta = vec2(0.0);
  float distance = 1e20;
  for (int i = 0; i < 12; i++) {
    if (i >= uSpotsCount) break;
    vec2 d = (p - uCenters[i]) / uScale + warp * (0.5 + uDetail * 0.5);
    float r = length(d);
    if (r < distance) { distance = r; delta = d; }
  }
  vec2 radial = delta / max(length(delta), 0.001);
  float coarse = fbm(q * 3.2 + warp + uPhase * 0.2, uSeed + 491u);
  float medium = fbm(q * 12.0 + warp * 2.0 + uPhase * 0.3, uSeed + 811u);
  float fine = fbm(q * 48.0 + warp * 4.0 + uPhase * 0.4, uSeed + 1237u);
  float grain = fbm(q * 135.0 + warp * 6.0 + uPhase * 0.5, uSeed + 1663u);
  float rough = (coarse - 0.5) * 0.6 + (medium - 0.5) * 0.2 + (fine - 0.5) * 0.07;
  float pigment = mix(medium, fine, 0.6);
  if (uPattern == 2) {
    float fingers = fbm(radial * 3.0 + distance * 0.3 + uPhase * 0.15, uSeed + 2017u);
    float bleed = fbm(q * vec2(6.0, 14.0) + warp * 2.0 + uPhase * 0.25, uSeed + 3011u);
    rough += ((fingers - 0.5) * 0.25 + (bleed - 0.5) * 0.13) * smoothstep(0.05, 0.3, distance);
    pigment = mix(medium, grain, 0.6);
  } else if (uPattern == 3) {
    vec2 stroke = vec2(dot(q, uBrush), dot(q, vec2(-uBrush.y, uBrush.x)));
    // Направления смешиваются пятнами: сильное искривление одной сетки превращало щетину в замкнутые контуры.
    vec2 crossed = mat2(0.94, -0.342, 0.342, 0.94) * stroke;
    float first = fbm(stroke * vec2(14.0, 160.0) + uPhase * 0.2, uSeed + 4001u);
    float second = fbm(crossed * vec2(18.0, 140.0) + uPhase * 0.2, uSeed + 4931u);
    float fibers = mix(first, second, smoothstep(0.35, 0.65, medium));
    rough += (fibers - 0.5) * 0.22;
    pigment = mix(fibers, grain, 0.3);
  }
  float ord = -distance + rough * (0.35 + uDetail * 1.1) + (grain - 0.5) * uDetail * 0.025;
  return vec2(ord, clamp(pigment, 0.0, 1.0));
}`
