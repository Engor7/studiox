/// Один тон и цвет у символов и частиц; вход всегда премультиплирован.
export const TONE_GLSL = /* glsl */ `
uniform sampler2D uLevels;
uniform bool uAuto, uInvert;
uniform float uBrightness, uContrast, uGamma, uScatter;
float asciiTone(vec4 c, float rnd) {
  float y = c.a > 0.0 ? dot(c.rgb / c.a, vec3(0.299, 0.587, 0.114)) : 0.0;
  if (uAuto) { vec2 l = texelFetch(uLevels, ivec2(0), 0).rg; y = clamp((y - l.x) / l.y, 0.0, 1.0); }
  y = clamp((y - 0.5) * exp2(uContrast / 50.0) + 0.5 + uBrightness / 200.0, 0.0, 1.0);
  y = pow(y, 1.0 / uGamma);
  if (uInvert) y = 1.0 - y;
  return clamp(y * (1.0 + (rnd - 0.5) * uScatter * 1.8), 0.0, 1.0);
}
`

export const COLOR_GLSL = /* glsl */ `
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
`
