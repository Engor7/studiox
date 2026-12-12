/// Блок «Глубина» в шейдере плоскости сцены и смаза: цвет по мировой Z пикселя.
import * as THREE from 'three'
import type { DepthField } from '../lib/depth'

export const shadeUniforms = () => ({
  uShadeOn: { value: false }, uShadeZ: { value: new THREE.Vector2() },
  uShade: { value: new THREE.Vector4() }, uFarColor: { value: new THREE.Vector3() }, uFogColor: { value: new THREE.Vector4() },
})

export type ShadeUniforms = ReturnType<typeof shadeUniforms>
export type Shade = Pick<DepthField, 'near' | 'far' | 'dark' | 'farColor' | 'colorEnd' | 'fog' | 'fogColor' | 'bright'>

export function setShade(u: ShadeUniforms, sh: Shade | null) {
  u.uShadeOn.value = !!sh
  if (!sh) return
  u.uShadeZ.value.set(sh.near, sh.far)
  u.uShade.value.set(sh.dark, sh.fog, sh.bright, Math.max(0.01, Math.min(1, sh.colorEnd)))
  u.uFarColor.value.fromArray(sh.farColor)
  u.uFogColor.value.set(...sh.fogColor)
}

/**
 * Глубина пикселя → цвет: «Ярче вблизи» мягкой кривой (белое остаётся белым, пересвета нет), «Цвет вдали» без изменения альфы,
 * «Туман вдали» — в прозрачность или, с непрозрачным цветом, в этот цвет. Цвет премультиплирован.
 */
export const SHADE_GLSL = /* glsl */ `
uniform bool uShadeOn;
uniform vec2 uShadeZ;
uniform vec4 uShade;
uniform vec3 uFarColor;
uniform vec4 uFogColor;
vec4 depthShade(vec4 c, float z, float dim) {
  if (!uShadeOn || c.a <= 0.0) return vec4(c.rgb * dim, c.a);
  float f = clamp((z - uShadeZ.x) / max(uShadeZ.y - uShadeZ.x, 1e-6), 0.0, 1.0);
  vec3 rgb = c.rgb / c.a;
  float k = 1.5 * uShade.z * (1.0 - f);
  rgb = rgb * (1.0 + k) / (1.0 + k * rgb);
  // Граница цвета независима от тумана, подсветки и фокуса.
  float amount = uShade.x * min(1.0, f / uShade.w);
  rgb *= 1.0 - amount;
  float fog = uShade.y * f;
  rgb = mix(rgb, uFogColor.rgb, fog * uFogColor.a);
  float a = c.a * (1.0 - fog * (1.0 - uFogColor.a));
  // «Остальные темнее» приглушает карточку, но не цвет фона. Сохраняем
  // порядок умножений для прежнего чёрного, туман покрывает оба цвета.
  vec3 tint = uFarColor * amount * (1.0 - fog * uFogColor.a);
  return vec4(rgb * a * dim + tint * a, a);
}`
