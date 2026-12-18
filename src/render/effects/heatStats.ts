/// Общая оценка яркости и покрытия для тепловых эффектов.
import type { FxContext, FxImage } from './types'

// Максимальная альфа отделяет прозрачность материала от покрытия края. Порог «почти любая альфа» раздувал глиф на полпикселя
// при каждой плотности растра: после уменьшения 4K контур съезжал относительно Full HD
export const LIGHT = /* glsl */ `
float lightness(vec4 c) {
  return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)) / max(c.a, 1e-6);
}`

// В той же пирамиде считаем среднее и дисперсию яркости с весом по альфе.
// Объединяем дисперсии напрямую: разность двух моментов в RGBA16F шумит на однотонном белом.
const PEAK = /* glsl */ `
${LIGHT}
uniform sampler2D uInput;
uniform bool uFirst;
void main() {
  ivec2 size = textureSize(uInput, 0), p = ivec2(gl_FragCoord.xy) * 2;
  vec4 samples[4];
  float weight = 0.0, sum = 0.0, peak = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 at = p + ivec2(i % 2, i / 2);
    vec4 c = all(lessThan(at, size)) ? texelFetch(uInput, at, 0) : vec4(0.0);
    if (uFirst) c = vec4(lightness(c), 0.0, c.a, c.a);
    samples[i] = c;
    weight += c.b;
    sum += c.r * c.b;
    peak = max(peak, c.a);
  }
  float mean = sum / max(weight, 1e-8), variance = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 c = samples[i];
    float d = c.r - mean;
    variance += c.b * (c.g + d * d);
  }
  o = vec4(mean, variance / max(weight, 1e-8), weight * 0.25, peak);
}`

export function heatStats(ctx: FxContext, input: FxImage) {
  let peak = input
  do {
    peak = ctx.passTo(PEAK, { uInput: peak, uFirst: peak === input }, Math.ceil(peak.width / 2), Math.ceil(peak.height / 2))
  } while (peak.width > 1 || peak.height > 1)
  return peak
}
