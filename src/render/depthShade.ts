/// Блок «Глубина» в шейдере плоскости сцены и смаза: цвет по мировой Z пикселя.
/**
 * Глубина пикселя → цвет: «Ярче вблизи» мягкой кривой (белое остаётся белым, пересвета нет), «Темнее вдали»,
 * «Туман вдали» — в прозрачность или, с непрозрачным цветом, в этот цвет. Цвет премультиплирован.
 */
export const SHADE_GLSL = /* glsl */ `
uniform bool uShadeOn;
uniform vec2 uShadeZ;
uniform vec3 uShade;
uniform vec4 uFogColor;
vec4 depthShade(vec4 c, float z) {
  if (!uShadeOn || c.a <= 0.0) return c;
  float f = clamp((z - uShadeZ.x) / max(uShadeZ.y - uShadeZ.x, 1e-6), 0.0, 1.0);
  vec3 rgb = c.rgb / c.a;
  float k = 1.5 * uShade.z * (1.0 - f);
  rgb = rgb * (1.0 + k) / (1.0 + k * rgb);
  rgb *= 1.0 - uShade.x * f;
  float fog = uShade.y * f;
  rgb = mix(rgb, uFogColor.rgb, fog * uFogColor.a);
  float a = c.a * (1.0 - fog * (1.0 - uFogColor.a));
  return vec4(rgb * a, a);
}`
