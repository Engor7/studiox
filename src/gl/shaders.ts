// Все текстуры живут в «пространстве изображения»: vUv.y = 0 — верх кадра.
// Переворот по Y делается только в финальном проходе на экран/холст.

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
`

/** Мягкое временное сглаживание масок (bilateral во времени) + даунсемпл кадра-гайда до разрешения маски. */
export const PREP_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uSrcStep;
uniform sampler2D uM0, uM1, uM2, uM3, uM4;
uniform float uW[5];
uniform float uRangeInv;
out vec4 o;

void tap(sampler2D m, float w, float c, inout float s, inout float ws) {
  if (w <= 0.0) return;
  float v = texture(m, vUv).r;
  float d = v - c;
  float k = w * exp(-d * d * uRangeInv);
  s += k * v;
  ws += k;
}

void main() {
  vec2 d = uSrcStep;
  vec3 I = 0.25 * (
    texture(uSrc, vUv + vec2(-d.x, -d.y)).rgb +
    texture(uSrc, vUv + vec2( d.x, -d.y)).rgb +
    texture(uSrc, vUv + vec2(-d.x,  d.y)).rgb +
    texture(uSrc, vUv + vec2( d.x,  d.y)).rgb);
  float c = texture(uM2, vUv).r;
  float s = c * uW[2];
  float ws = uW[2];
  tap(uM0, uW[0], c, s, ws);
  tap(uM1, uW[1], c, s, ws);
  tap(uM3, uW[3], c, s, ws);
  tap(uM4, uW[4], c, s, ws);
  o = vec4(I, s / ws);
}`

/** Guided filter, горизонтальный проход: средние I, p, I*p и I*I^T (MRT x4). */
export const GF_H_FS = /* glsl */ `${HEAD}
uniform sampler2D uLow;
uniform int uR;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
layout(location = 3) out vec4 o3;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int maxX = textureSize(uLow, 0).x - 1;
  vec4 s0 = vec4(0.0), s1 = vec4(0.0), s2 = vec4(0.0), s3 = vec4(0.0);
  for (int k = -uR; k <= uR; k++) {
    vec4 t = texelFetch(uLow, ivec2(clamp(p.x + k, 0, maxX), p.y), 0);
    vec3 I = t.rgb;
    float a = t.a;
    s0 += t;
    s1.rgb += I * a;
    s2 += vec4(I.r * I.r, I.r * I.g, I.r * I.b, I.g * I.g);
    s3.xy += vec2(I.g * I.b, I.b * I.b);
  }
  float n = float(2 * uR + 1);
  o0 = s0 / n; o1 = s1 / n; o2 = s2 / n; o3 = s3 / n;
}`

/** Guided filter, вертикальный проход + решение 3x3 системы → коэффициенты (a.rgb, b). */
export const GF_V_FS = /* glsl */ `${HEAD}
uniform sampler2D uS0, uS1, uS2, uS3;
uniform int uR;
uniform float uEps;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int maxY = textureSize(uS0, 0).y - 1;
  vec4 m0 = vec4(0.0), m1 = vec4(0.0), m2 = vec4(0.0), m3 = vec4(0.0);
  for (int k = -uR; k <= uR; k++) {
    ivec2 q = ivec2(p.x, clamp(p.y + k, 0, maxY));
    m0 += texelFetch(uS0, q, 0);
    m1 += texelFetch(uS1, q, 0);
    m2 += texelFetch(uS2, q, 0);
    m3 += texelFetch(uS3, q, 0);
  }
  float n = float(2 * uR + 1);
  m0 /= n; m1 /= n; m2 /= n; m3 /= n;
  vec3 mI = m0.rgb;
  float mp = m0.a;
  float rr = m2.r - mI.r * mI.r + uEps;
  float rg = m2.g - mI.r * mI.g;
  float rb = m2.b - mI.r * mI.b;
  float gg = m2.a - mI.g * mI.g + uEps;
  float gb = m3.r - mI.g * mI.b;
  float bb = m3.g - mI.b * mI.b + uEps;
  vec3 cov = m1.rgb - mI * mp;
  mat3 S = mat3(rr, rg, rb, rg, gg, gb, rb, gb, bb);
  vec3 a = inverse(S) * cov;
  float b = mp - dot(a, mI);
  o = vec4(a, b);
}`

/** Box blur по одной оси для одной RGBA-текстуры. */
export const BOX1_FS = /* glsl */ `${HEAD}
uniform sampler2D uTex;
uniform ivec2 uDir;
uniform int uR;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(uTex, 0) - 1;
  vec4 s = vec4(0.0);
  for (int k = -uR; k <= uR; k++) s += texelFetch(uTex, clamp(p + uDir * k, ivec2(0), mx), 0);
  o = s / float(2 * uR + 1);
}`

/** Box blur по одной оси для двух текстур сразу (MRT). */
export const BOX2_FS = /* glsl */ `${HEAD}
uniform sampler2D uA, uB;
uniform ivec2 uDir;
uniform int uR;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(uA, 0) - 1;
  vec4 a = vec4(0.0), b = vec4(0.0);
  for (int k = -uR; k <= uR; k++) {
    ivec2 q = clamp(p + uDir * k, ivec2(0), mx);
    a += texelFetch(uA, q, 0);
    b += texelFetch(uB, q, 0);
  }
  float n = float(2 * uR + 1);
  o0 = a / n; o1 = b / n;
}`

/** Гауссово размытие по одной оси (RGBA). */
export const GAUSS_FS = /* glsl */ `${HEAD}
uniform sampler2D uTex;
uniform ivec2 uDir;
uniform int uR;
uniform float uInv2s2;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(uTex, 0) - 1;
  vec4 s = vec4(0.0);
  float ws = 0.0;
  for (int k = -uR; k <= uR; k++) {
    float w = exp(-float(k * k) * uInv2s2);
    s += w * texelFetch(uTex, clamp(p + uDir * k, ivec2(0), mx), 0);
    ws += w;
  }
  o = s / ws;
}`

/** Апсемплинг маски до разрешения кадра через коэффициенты guided filter + уровни. */
export const REFINE_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc, uLow, uAB;
uniform bool uGuided;
uniform float uAmount, uBlack, uWhite;
out vec4 o;
void main() {
  float base = texture(uLow, vUv).a;
  float a = base;
  if (uGuided) {
    vec4 ab = texture(uAB, vUv);
    vec3 I = texture(uSrc, vUv).rgb;
    a = mix(base, dot(ab.rgb, I) + ab.a, uAmount);
  }
  a = clamp((a - uBlack) / max(uWhite - uBlack, 1e-4), 0.0, 1.0);
  o = vec4(a, 0.0, 0.0, 1.0);
}`

/** Морфология: сжатие (min) / расширение (max) по одной оси. */
export const MORPH_FS = /* glsl */ `${HEAD}
uniform sampler2D uTex;
uniform ivec2 uDir;
uniform int uR;
uniform bool uGrow;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(uTex, 0) - 1;
  float v = texelFetch(uTex, p, 0).r;
  for (int k = 1; k <= uR; k++) {
    float a = texelFetch(uTex, clamp(p + uDir * k, ivec2(0), mx), 0).r;
    float b = texelFetch(uTex, clamp(p - uDir * k, ivec2(0), mx), 0).r;
    v = uGrow ? max(v, max(a, b)) : min(v, min(a, b));
  }
  o = vec4(v, 0.0, 0.0, 1.0);
}`

/** Даунсемпл для оценки цвета переднего плана: (I*a, a) и (I*(1-a), 1-a). */
export const FG_DOWN_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc, uAlpha;
uniform vec2 uStep;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void acc(vec2 uv, inout vec4 f, inout vec4 b) {
  vec3 I = texture(uSrc, uv).rgb;
  float a = texture(uAlpha, uv).r;
  f += vec4(I * a, a);
  b += vec4(I * (1.0 - a), 1.0 - a);
}
void main() {
  vec4 f = vec4(0.0), b = vec4(0.0);
  acc(vUv + vec2(-uStep.x, -uStep.y), f, b);
  acc(vUv + vec2( uStep.x, -uStep.y), f, b);
  acc(vUv + vec2(-uStep.x,  uStep.y), f, b);
  acc(vUv + vec2( uStep.x,  uStep.y), f, b);
  o0 = f * 0.25;
  o1 = b * 0.25;
}`

/**
 * Blur-fusion оценка цвета переднего плана (Forte & Pitié, 2021):
 * F = F̄ + a·(I − a·F̄ − (1−a)·B̄). Убирает «ореол» старого фона на полупрозрачных краях.
 */
export const FG_EST_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc, uAlpha, uBF, uBB;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  vec3 I = texture(uSrc, vUv).rgb;
  float a = texture(uAlpha, vUv).r;
  vec4 bf = texture(uBF, vUv);
  vec4 bb = texture(uBB, vUv);
  vec3 F = bf.rgb / (bf.a + 1e-5);
  vec3 B = bb.rgb / (bb.a + 1e-5);
  F = clamp(F + a * (I - a * F - (1.0 - a) * B), 0.0, 1.0);
  o0 = vec4(F * a, a);
  o1 = vec4(B * (1.0 - a), 1.0 - a);
}`

export const FG_FINAL_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc, uAlpha, uBF, uBB;
uniform float uStrength;
out vec4 o;
void main() {
  vec3 I = texture(uSrc, vUv).rgb;
  float a = texture(uAlpha, vUv).r;
  vec4 bf = texture(uBF, vUv);
  vec4 bb = texture(uBB, vUv);
  vec3 F = bf.rgb / (bf.a + 1e-5);
  vec3 B = bb.rgb / (bb.a + 1e-5);
  F = clamp(F + a * (I - a * F - (1.0 - a) * B), 0.0, 1.0);
  o = vec4(mix(I, F, uStrength), 1.0);
}`

/** Даунсемпл фона без объекта (нормированная свёртка), чтобы размытие не давало ореол от человека. */
export const BG_DOWN_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc, uAlpha;
uniform vec2 uStep;
out vec4 o;
void acc(vec2 uv, inout vec4 s) {
  float w = 1.0 - texture(uAlpha, uv).r + 0.002;
  s += vec4(texture(uSrc, uv).rgb * w, w);
}
void main() {
  vec4 s = vec4(0.0);
  acc(vUv + vec2(-uStep.x, -uStep.y), s);
  acc(vUv + vec2( uStep.x, -uStep.y), s);
  acc(vUv + vec2(-uStep.x,  uStep.y), s);
  acc(vUv + vec2( uStep.x,  uStep.y), s);
  o = s * 0.25;
}`

export const COMPOSITE_FS = /* glsl */ `${HEAD}
uniform sampler2D uSrc, uAlpha, uFg, uBgBlur, uBgImg, uTextB, uTextF;
uniform int uView;
uniform int uBgMode;
uniform bool uUseFg, uHasTextB, uHasTextF, uChecker, uFlipY;
uniform vec3 uBgColor;
uniform float uDim, uDesat;
uniform vec4 uImgXform;
out vec4 o;

vec4 over(vec4 top, vec4 bottom) { return top + bottom * (1.0 - top.a); }

vec3 adjust(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l), uDesat);
  return c * (1.0 - uDim);
}

void main() {
  vec2 uv = uFlipY ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
  vec4 src = texture(uSrc, uv);
  vec3 I = src.rgb;
  float a = texture(uAlpha, uv).r;
  vec3 F = uUseFg ? texture(uFg, uv).rgb : I;

  vec4 res;
  if (uView == 1) {
    res = vec4(vec3(a), 1.0);
  } else if (uView == 2) {
    float alpha = a * src.a;
    res = vec4(F * alpha, alpha);
  } else if (uView == 3) {
    vec3 tint = vec3(1.0, 0.18, 0.36);
    res = vec4(mix(I, mix(I, tint, 0.65), (1.0 - a) * 0.75) * src.a, src.a);
  } else if (uView == 4) {
    res = vec4(I * src.a, src.a);
  } else {
    vec4 bg;
    if (uBgMode == 0) {
      // Чистый фон под полупрозрачными краями: B = (I − a·F) / (1 − a).
      // Без текста и правок это даёт ровно исходный кадр.
      vec3 B = clamp((I - a * F) / max(1.0 - a, 1e-3), 0.0, 1.0);
      bg = vec4(adjust(B), 1.0);
    } else if (uBgMode == 1) {
      vec4 t = texture(uBgBlur, uv);
      bg = vec4(adjust(t.rgb / max(t.a, 1e-4)), 1.0);
    } else if (uBgMode == 2) {
      bg = vec4(adjust(uBgColor), 1.0);
    } else if (uBgMode == 3) {
      bg = vec4(adjust(texture(uBgImg, uv * uImgXform.xy + uImgXform.zw).rgb), 1.0);
    } else {
      bg = vec4(0.0);
    }
    if (uHasTextB) bg = over(texture(uTextB, uv), bg);
    res = vec4(F * a, a) + bg * (1.0 - a);
    if (uHasTextF) res = over(texture(uTextF, uv), res);
  }

  if (uChecker) {
    vec2 c = floor(gl_FragCoord.xy / 10.0);
    float k = mod(c.x + c.y, 2.0);
    vec4 checker = vec4(mix(vec3(0.17), vec3(0.24), k), 1.0);
    res = over(res, checker);
  }
  o = res;
}`
