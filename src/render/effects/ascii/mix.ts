/// Общая сила и область ASCII, без постобработки рисунка.
import type { FxContext, FxImage, FxValues } from '../types'
import { VIGNETTE_GLSL, vignetteOn, vignetteUniforms } from '../vignette'

const MIX = /* glsl */ `
uniform sampler2D uInput, uOriginal;
uniform float uMix;
uniform bool uVignette;
${VIGNETTE_GLSL}
void main() {
  vec4 c = texture(uOriginal, vUv);
  float k = uMix;
  if (uVignette) k *= vignette(vUv);
  o = c + (texture(uInput, vUv) - c) * k;
}`

export const mixAscii = (ctx: FxContext, drawn: FxImage, original: FxImage, v: FxValues) =>
  ctx.pass(MIX, { uInput: drawn, uOriginal: original, uMix: v.mix, uVignette: vignetteOn(v), ...vignetteUniforms(ctx, v, original) })
