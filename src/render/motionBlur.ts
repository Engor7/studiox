/// Размытие в движении: что нужно шейдеру слоя. Движение считается чистыми функциями на долях кадра, копии слоя не накапливаются:
/// в каждом пикселе идёт интеграл по пути (обратные гомографии на ключевых долях выдержки), число сэмплов — от длины пути в этом пикселе.
import { keyTime, numAt } from '../lib/anim'
import { clipEnd } from '../lib/project'
import { poseOfCamera, v3, type CamPose } from '../lib/space'
import { applyMat4, worldMat4, worldMatrix, type Affine } from '../lib/transform'
import { ancestors } from '../lib/tree'
import type { CameraClip, Clip, Project, Vec3 } from '../lib/types'

export const MAX_KEYS = 17
export const MAX_SAMPLES = 256
/** Шаг сэмплов вдоль пути, пиксели вывода */
const SAMPLE_STEP = 0.5

/** Что смазывается: скачок этих свойств на ключе удержания — не движение. */
const MOTION_PROPS = ['position', 'rotation', 'scale', 'anchor', 'opacity', 'target', 'focal']

export interface BlurPlan {
  keys: number
  /** Обратные гомографии: пиксель вывода → (u, v, q) плоскости, по столбцам */
  inv: Float32Array
  /** Глубина точки плоскости на каждом ключе: строка · (u, v, 1) */
  depth: Float32Array
  opacity: Float32Array
  /** Средняя непрозрачность за выдержку: итог в пикселе нормируется по ней, поэтому плавное появление считается точно и без шума */
  opMean: number
  /** Что покрывает путь, пиксели вывода сверху вниз */
  box: [number, number, number, number]
  /** Размер плоскости на экране, пиксели вывода: от него длина пути в пикселях */
  px: [number, number]
  /** Углы плоскости в мире на всех ключах: ближняя и дальняя плоскости сцены должны их вместить */
  world: Vec3[]
}

/** Выдержка: угол/360 длительности кадра, сдвиг по фазе. По умолчанию −90° при 180°: по центру кадра. */
export function shutterInterval(p: Project, t: number): [number, number] | null {
  const dt = 1 / (p.fps || 30)
  const angle = Math.max(0, Math.min(720, p.shutterAngle))
  if (angle <= 0) return null
  return [t + (p.shutterPhase / 360) * dt, t + ((p.shutterPhase + angle) / 360) * dt]
}

/**
 * Какая часть выдержки реально есть у слоя: границы клипа и всех родителей, скачки на ключах удержания.
 * Остаётся кусок вокруг кадра: первый и последний кадры не становятся полупрозрачными, а скачок не смазывается.
 */
export function exposure(clips: Clip[], c: Clip, cam: CameraClip | null, p: Project, t: number): [number, number] | null {
  const s = shutterInterval(p, t)
  if (!s) return null
  const fps = p.fps || 30
  let [a, b] = s
  const chain = [c, ...ancestors(clips, c)]
  for (const x of chain) {
    a = Math.max(a, x.start)
    b = Math.min(b, clipEnd(x))
  }
  const movers = cam && c.is3D ? [...chain, cam, ...ancestors(clips, cam)] : chain
  for (const x of movers) {
    for (const path of MOTION_PROPS) {
      const keys = x.props[path]?.keys
      if (!keys) continue
      for (let i = 0; i + 1 < keys.length; i++) {
        if (keys[i].ease.kind !== 'hold') continue
        const j = keyTime(x, keys[i + 1].f, fps)
        if (j <= a || j >= b) continue
        if (j <= t + 1e-6) a = j
        else b = j
      }
    }
  }
  // Конец — чуть раньше границы: на ней уже следующее значение
  b -= 0.002 / fps
  return b - a > 1e-6 ? [a, b] : null
}

type Mat3 = number[]

/** Обратная матрица 3×3 по столбцам; null — вырождена. */
function inv3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = c * h - b * i
  const C = b * f - c * e
  const det = a * A + d * B + g * C
  if (Math.abs(det) < 1e-18) return null
  const k = 1 / det
  return [A * k, B * k, C * k, (f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k, (d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k]
}

interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Плоскость (u, v, 1) → (X, Y, W) пикселей вывода через камеру, строки сверху вниз. */
function spatialH(clips: Clip[], c: Clip, t: number, fps: number, pose: CamPose, r: Rect, size: { width: number; height: number }, W: number, H: number): { h: Mat3; depth: Vec3; world: Vec3[] } {
  const m = worldMat4(clips, c, t, fps)
  const sx = r.x1 - r.x0
  const sy = r.y1 - r.y0
  const A: Vec3 = [m[0] * sx, m[1] * sx, m[2] * sx]
  const B: Vec3 = [m[4] * sy, m[5] * sy, m[6] * sy]
  const C = applyMat4(m, r.x0, r.y0, 0)
  const rel = v3.sub(C, pose.eye)
  const depth: Vec3 = [v3.dot(A, pose.forward), v3.dot(B, pose.forward), v3.dot(rel, pose.forward)]
  const kx = (W / size.width) * pose.zoom
  const ky = (H / size.height) * pose.zoom
  const X = (v: Vec3, i: number) => (W / 2) * depth[i] + kx * v3.dot(v, pose.right)
  const Y = (v: Vec3, i: number) => (H / 2) * depth[i] + ky * v3.dot(v, pose.down)
  return {
    h: [X(A, 0), Y(A, 0), depth[0], X(B, 1), Y(B, 1), depth[1], X(rel, 2), Y(rel, 2), depth[2]],
    depth,
    world: [C, v3.add(C, A), v3.add(v3.add(C, A), B), v3.add(C, B)],
  }
}

/** Закреплённый в кадре слой: аффинная матрица, глубины нет. */
function flatH(m: Affine, r: Rect, kx: number, ky: number): Mat3 {
  const sx = r.x1 - r.x0
  const sy = r.y1 - r.y0
  return [kx * m[0] * sx, ky * m[1] * sx, 0, kx * m[2] * sy, ky * m[3] * sy, 0, kx * (m[0] * r.x0 + m[2] * r.y0 + m[4]), ky * (m[1] * r.x0 + m[3] * r.y0 + m[5]), 1]
}

const CORNERS: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]]

/** План смаза слоя на этот кадр. null — смазывать нечего: рисуется обычным проходом. */
export function blurPlan(a: { clips: Clip[]; clip: Clip; camera: CameraClip | null; project: Project; size: { width: number; height: number }; W: number; H: number; t: number; rect: Rect; spatial: boolean }): BlurPlan | null {
  const { clips, clip, camera, project, size, W, H, t, rect, spatial } = a
  const fps = project.fps || 30
  const span = exposure(clips, clip, camera, project, t)
  if (!span) return null
  const at = (i: number) => span[0] + ((span[1] - span[0]) * i) / (MAX_KEYS - 1)
  const kx = W / size.width
  const ky = H / size.height
  // Что происходит на всех долях выдержки
  const hs: { h: Mat3; depth: Vec3; world: Vec3[]; op: number }[] = []
  for (let i = 0; i < MAX_KEYS; i++) {
    const ti = at(i)
    const op = Math.min(1, Math.max(0, numAt(clip, 'opacity', ti, fps, 1)))
    if (spatial) hs.push({ ...spatialH(clips, clip, ti, fps, poseOfCamera(clips, camera, ti, fps, project), rect, size, W, H), op })
    else hs.push({ h: flatH(worldMatrix(clips, clip, ti, fps), rect, kx, ky), depth: [0, 0, 1], world: [], op })
  }
  const corners = hs.map((s) =>
    CORNERS.map(([u, v]) => {
      const w = s.h[2] * u + s.h[5] * v + s.h[8]
      return { x: (s.h[0] * u + s.h[3] * v + s.h[6]) / w, y: (s.h[1] * u + s.h[4] * v + s.h[7]) / w, w }
    }),
  )
  const mid = corners[(MAX_KEYS - 1) >> 1]
  let moved = 0
  let behind = false
  for (const row of corners) {
    for (let k = 0; k < 4; k++) {
      if (row[k].w <= 1e-3) behind = true
      moved = Math.max(moved, Math.hypot(row[k].x - mid[k].x, row[k].y - mid[k].y))
    }
  }
  const opSame = hs.every((s) => Math.abs(s.op - hs[0].op) < 1e-4)
  // Неподвижный лишнего не считает
  if (moved < 0.25 && opSame) return null
  // Целиком за камерой — нечего считать
  if (corners.every((row) => row.every((q) => q.w <= 1e-3))) return null
  // Сколько ключей нужно: столько, чтобы прямые между ними отличались от настоящего пути меньше половины пикселя
  let keys = MAX_KEYS
  if (!behind) {
    for (const cand of [2, 3, 5, 9]) {
      const step = (MAX_KEYS - 1) / (cand - 1)
      let err = 0
      for (let i = 0; i < MAX_KEYS; i++) {
        const s = i / step
        const lo = Math.min(cand - 2, Math.floor(s))
        const f = s - lo
        const A = corners[Math.round(lo * step)]
        const B = corners[Math.round((lo + 1) * step)]
        for (let k = 0; k < 4; k++) err = Math.max(err, Math.hypot(A[k].x + (B[k].x - A[k].x) * f - corners[i][k].x, A[k].y + (B[k].y - A[k].y) * f - corners[i][k].y))
      }
      if (err < 0.5) {
        keys = cand
        break
      }
    }
  }
  const step = (MAX_KEYS - 1) / (keys - 1)
  const inv = new Float32Array(MAX_KEYS * 9)
  const depth = new Float32Array(MAX_KEYS * 3)
  const opacity = new Float32Array(MAX_KEYS)
  let last: Mat3 | null = null
  for (let i = 0; i < keys; i++) {
    const s = hs[Math.round(i * step)]
    const m: Mat3 | null = inv3(s.h) ?? last
    if (!m) return null
    last = m
    inv.set(m, i * 9)
    depth.set(s.depth, i * 3)
    opacity[i] = s.op
  }
  let opMean = 0
  for (let i = 0; i + 1 < MAX_KEYS; i++) opMean += (hs[i].op + hs[i + 1].op) / 2
  opMean /= MAX_KEYS - 1
  // То, что покрывает путь: при камере в плоскости — весь кадр
  let box: BlurPlan['box'] = [0, 0, W, H]
  if (!behind) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const row of corners) {
      for (const q of row) {
        x0 = Math.min(x0, q.x)
        y0 = Math.min(y0, q.y)
        x1 = Math.max(x1, q.x)
        y1 = Math.max(y1, q.y)
      }
    }
    box = [Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(W, x1 + 2), Math.min(H, y1 + 2)]
  }
  const m0 = mid[0]
  return {
    keys,
    inv,
    depth,
    opacity,
    opMean,
    box,
    px: [Math.hypot(mid[1].x - m0.x, mid[1].y - m0.y), Math.hypot(mid[3].x - m0.x, mid[3].y - m0.y)],
    world: hs.flatMap((s) => s.world),
  }
}

/** Шейдер смаза: один на плоскости сцены и закреплённые слои. */
export const BLUR_VS = /* glsl */ `
in vec3 position;
uniform vec4 uBox;
void main() { gl_Position = vec4(mix(uBox.xy, uBox.zw, position.xy), 0.0, 1.0); }`

export const BLUR_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uTex, uDepthTex;
uniform mat3 uInv[${MAX_KEYS}];
uniform vec3 uRow[${MAX_KEYS}];
uniform float uOp[${MAX_KEYS}];
uniform int uK, uMax;
uniform vec2 uPx, uDepthAB;
uniform float uBias, uH, uOpMean;
uniform bool uOpaque, uUseDepth, uFlip;
out vec4 o;
void main() {
  // Цель сцены — снизу вверх, остальные — сверху вниз
  vec3 p = vec3(gl_FragCoord.x, uFlip ? uH - gl_FragCoord.y : gl_FragCoord.y, 1.0);
  vec3 q[${MAX_KEYS}];
  for (int i = 0; i < uK; i++) q[i] = uInv[i] * p;
  // Длина пути этого пикселя: у центра вращения короткая, там и считать меньше
  float len = 0.0;
  for (int i = 1; i < uK; i++) {
    if (q[i].z > 0.0 && q[i - 1].z > 0.0) len += length((q[i].xy / q[i].z - q[i - 1].xy / q[i - 1].z) * uPx);
  }
  // Шаг меньше ширины края (пиксель покрытия и тексель фильтра): сэмплы на равном шаге дают гладкий склон, без ступеней и шума
  int n = clamp(int(ceil(len / ${SAMPLE_STEP.toFixed(2)})), 4, uMax);
  // Сдвиг по пикселям нужен, только если сэмплов не хватило и шаг вышел шире края: вместо гребёнки почти незаметный шум.
  // При достаточном числе сэмплов сдвиг сам был бы шумом: он смещает весь смаз на долю шага. Детерминирован: пауза и экспорт совпадают
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float jitter = mix(0.5, ign, clamp(len / float(n) / ${SAMPLE_STEP.toFixed(2)} - 1.0, 0.0, 1.0));
  vec3 middle = q[uK / 2];
  // Размер пикселя в развёртке: от него и край, и уровень мипмапа, как в обычном проходе, поэтому резкость не прыгает, когда слой останавливается
  vec2 muv = middle.xy / middle.z;
  vec2 mdx = dFdx(muv);
  vec2 mdy = dFdy(muv);
  vec2 w = max(abs(mdx) + abs(mdy), vec2(1e-6));
  float scene = uUseDepth ? texelFetch(uDepthTex, ivec2(gl_FragCoord.xy), 0).r : 1.0;
  float span = float(uK - 1);
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  for (int j = 0; j < n; j++) {
    float s = (float(j) + jitter) / float(n) * span;
    int i = min(int(s), uK - 2);
    float f = s - float(i);
    float op = mix(uOp[i], uOp[i + 1], f);
    // Считаются и те сэмплы, где слоя в этом пикселе нет: это доля времени, когда он здесь не виден
    weight += op;
    vec3 h = mix(q[i], q[i + 1], f);
    if (h.z <= 0.0) continue;
    vec2 uv = h.xy / h.z;
    // Край сглажен покрытием, как у обычного слоя
    vec2 cov = clamp((0.5 - abs(uv - 0.5)) / w + 0.5, 0.0, 1.0);
    float edge = cov.x * cov.y;
    if (edge <= 0.0) continue;
    if (uUseDepth) {
      // Глубина плоскости в момент этого сэмпла — против глубины сцены
      vec3 uvw = vec3(uv, 1.0);
      float d = mix(dot(uRow[i], uvw), dot(uRow[i + 1], uvw), f);
      float z = 0.5 * (uDepthAB.x + uDepthAB.y / d) + 0.5 - uBias * 0.5;
      // Своей глубины в карте нет, поэтому запас не нужен: совпавшие плоскости разводит сдвиг стопки
      if (z > scene) continue;
    }
    vec4 c = textureGrad(uTex, uv, mdx, mdy);
    if (uOpaque) c.a = 1.0;
    sum += c * edge * op;
  }
  // Сэмпл попадает на случайную долю выдержки: без нормировки меняющаяся непрозрачность дала бы шум
  o = weight > 1e-6 ? sum * uOpMean / weight : vec4(0.0);
}`
