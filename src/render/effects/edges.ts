/// Общие края размытия: растянуть прямоугольник до проходов, вернуть исходную альфу после них.
/** Крайний пиксель частично покрыт сглаживанием: читаем не ближе полутора пикселей к краю. */
export const EXTEND = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
void main() {
  vec2 inset = 1.5 / vec2(textureSize(uInput, 0));
  vec2 mid = uRect.xy + uRect.zw * 0.5;
  o = texture(uInput, clamp(vUv, min(uRect.xy + inset, mid), max(uRect.xy + uRect.zw - inset, mid)));
}`

/** Результат не выходит за исходную альфу: края остаются чёткими. */
export const CLIP = /* glsl */ `
uniform sampler2D uInput, uBlur;
void main() { o = texture(uBlur, vUv) * texture(uInput, vUv).a; }`
