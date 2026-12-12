/// Размытие в движении: что нужно шейдеру слоя. Движение считается чистыми функциями на долях кадра, копии слоя не накапливаются:
/// в каждом пикселе идёт интеграл по пути (обратные гомографии на ключевых долях окна), число сэмплов — от длины пути в этом пикселе.
/// Окно из двух частей: размытие — сам объект, равные веса вокруг кадра; след — хвост позади него, вес падает с возрастом. Итог: объект поверх следа.
import { axisPath } from '../lib/propAxes'
import { SHADE_GLSL } from './depthShade'
import { animAt, animFrames } from '../lib/enterExit'
import { behaviorBreaks, hasBehaviors } from '../lib/behaviors'
import { keyTime, numAt, lfAt } from '../lib/anim'
import { clipEnd } from '../lib/project'
import { framePose, v3, type CamPose } from '../lib/space'
import { applyMat4, transformAncestors, worldMat4 } from '../lib/transform'
import { ancestors } from '../lib/tree'
import { MAX_SHUTTER, MAX_TRAIL_FRAMES, type Clip, type Project, type Vec3 } from '../lib/types'

/** Отрезков пути у размытия и у следа: столько, сколько нужно по кривизне, но не больше этого */
const BLUR_SEGS = 16
const TRAIL_SEGS = 32
/** Ключи лежат подряд: след от дальнего конца к стыку, затем размытие. Стык общий */
export const MAX_KEYS = BLUR_SEGS + TRAIL_SEGS + 1
export const MAX_SAMPLES = 512
/** Шаг сэмплов вдоль пути, пиксели вывода */
const SAMPLE_STEP = 0.5
/** В следе нет резких краёв, шаг шире */
const TRAIL_STEP = 1
/** Как быстро след гаснет к дальнему концу */
const TRAIL_FALL = 2.5

/** Что смазывается: скачок этих свойств на ключе удержания — не движение. */
const MOTION_PROPS = ['position', 'rotation', 'scale', 'anchor', 'opacity', 'pathProgress', 'followNose', 'followGap', 'followDelay', 'linePath', 'strokeEnd', 'strokeStart', 'strokeOffset']

export interface BlurPlan {
  /** Всего ключей: сначала след, потом размытие */
  keys: number
  /** Индекс стыка следа и размытия. 0 — следа нет */
  trailKeys: number
  /** Ключ момента кадра: от него размер пикселя и уровень мипмапа */
  now: number
  /** Возраст следа на дальнем ключе и на стыке, доли его полной длины. Вес считается по времени, поэтому обрезанное окно не меняет форму хвоста */
  tau: [number, number]
  /** Вес следа: у стыка плотность та же, что у размытия, поэтому хвост продолжает объект и не бывает ярче его */
  density: number
  /** Обратные гомографии: пиксель вывода → (u, v, q) плоскости, по столбцам */
  inv: Float32Array
  /** Глубина точки плоскости на каждом ключе: строка · (u, v, 1) */
  depth: Float32Array
  opacity: Float32Array
  /** Средняя непрозрачность за выдержку, только по части размытия: итог в пикселе нормируется по ней, поэтому плавное появление считается точно и без шума */
  opMean: number
  /** Что покрывает путь, пиксели вывода сверху вниз */
  box: [number, number, number, number]
  /** Размер плоскости на экране, пиксели вывода: от него длина пути в пикселях */
  px: [number, number]
  /** Углы плоскости в мире на всех ключах: ближняя и дальняя плоскости сцены должны их вместить */
  world: Vec3[]
}

/** Окно движения слоя на кадр */
export interface MotionWindow {
  /** Дальний конец следа */
  from: number
  /** Стык: хвост заканчивается, начинается размытие */
  seam: number
  /** Конец выдержки */
  to: number
}

/** Размытие: окно по центру кадра, угол/360 длительности кадра. След: позади него, длина в кадрах. */
export function shutterInterval(p: Project, t: number): MotionWindow | null {
  const dt = 1 / (p.fps || 30)
  const half = (Math.max(0, Math.min(MAX_SHUTTER, p.shutterAngle)) / 360) * dt * 0.5
  const tail = trailLength(p)
  if (half <= 0 && tail <= 0) return null
  return { from: t - half - tail, seam: t - half, to: t + half }
}

/** Настоящая длина следа, секунды. При нулевой яркости его нет совсем. */
function trailLength(p: Project) {
  return p.trailGain > 0 ? Math.max(0, Math.min(MAX_TRAIL_FRAMES, p.trailFrames)) / (p.fps || 30) : 0
}

/**
 * Какая часть выдержки реально есть у слоя: границы клипа и всех родителей, скачки на ключах удержания.
 * Остаётся кусок вокруг кадра: первый и последний кадры не становятся полупрозрачными, скачок не смазывается, а след через него не тянется.
 */
export function exposure(clips: Clip[], c: Clip, p: Project, t: number): MotionWindow | null {
  const s = shutterInterval(p, t)
  if (!s) return null
  const fps = p.fps || 30
  let a = s.from
  let b = s.to
  const chain = [c, ...ancestors(clips, c)]
  for (const x of chain.filter((x) => x.kind !== 'null')) {
    a = Math.max(a, x.start)
    b = Math.min(b, clipEnd(x))
  }
  const opacityIds = new Set(chain.map((x) => x.id))
  for (const x of [c, ...transformAncestors(clips, c)]) {
    for (const path of MOTION_PROPS.flatMap(path => x.props[path]?.split ? [0, 1, 2].map(i => axisPath(path, i)) : [path])) {
      // Непрозрачность передаётся папками, но не привязкой движения.
      if (path === 'opacity' && !opacityIds.has(x.id)) continue
      const prop = x.props[path]
      const keys = prop?.keys
      if (!keys) continue
      if (hasBehaviors(prop)) {
        for (const f of behaviorBreaks(x, path, lfAt(x, a, fps), lfAt(x, b, fps), fps)) {
          const j = keyTime(x, f, fps)
          if (j <= t + 1e-6) a = Math.max(a, j)
          else b = Math.min(b, j)
        }
        continue
      }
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
  return b - a > 1e-6 ? { from: a, seam: Math.min(b, Math.max(a, s.seam)), to: b } : null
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
function planeH(clips: Clip[], c: Clip, t: number, fps: number, pose: CamPose, r: Rect, size: { width: number; height: number }, W: number, H: number): { h: Mat3; depth: Vec3; world: Vec3[] } {
  const m = worldMat4(clips, c, t, fps, size)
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

const CORNERS: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]]

type Corners = { x: number; y: number; w: number }[]

/** Сколько отрезков хватит: прямые между ключами отличаются от настоящего пути меньше tol пикселей. */
function segmentsFor(rows: Corners[], tol: number) {
  const total = rows.length - 1
  for (let cand = 1; cand < total; cand *= 2) {
    const step = total / cand
    let err = 0
    for (let i = 0; i <= total; i++) {
      const s = i / step
      const lo = Math.min(cand - 1, Math.floor(s))
      const f = s - lo
      const A = rows[Math.round(lo * step)]
      const B = rows[Math.round((lo + 1) * step)]
      for (let k = 0; k < 4; k++) err = Math.max(err, Math.hypot(A[k].x + (B[k].x - A[k].x) * f - rows[i][k].x, A[k].y + (B[k].y - A[k].y) * f - rows[i][k].y))
    }
    if (err < tol) return cand
  }
  return total
}

/** План смаза слоя на этот кадр. null — смазывать нечего: рисуется обычным проходом. */
export function blurPlan(a: { clips: Clip[]; clip: Clip; project: Project; W: number; H: number; t: number; rect: Rect }): BlurPlan | null {
  const { clips, clip, project, W, H, t, rect } = a
  const fps = project.fps || 30
  const span = exposure(clips, clip, project, t)
  if (!span) return null
  const pose = framePose(project)
  const stateAt = (ti: number) => ({ ...planeH(clips, clip, ti, fps, pose, rect, project, W, H), op: Math.min(1, Math.max(0, numAt(clip, 'opacity', ti, fps, 1))) * animAt(clip, ti, fps).opacity })
  type State = ReturnType<typeof stateAt>
  const cornersOf = (s: State): Corners =>
    CORNERS.map(([u, v]) => {
      const w = s.h[2] * u + s.h[5] * v + s.h[8]
      return { x: (s.h[0] * u + s.h[3] * v + s.h[6]) / w, y: (s.h[1] * u + s.h[4] * v + s.h[7]) / w, w }
    })
  // Что происходит на всех долях окна: отдельно на размытии и отдельно на следе, у них разная длина и разный шаг
  const blurStates: State[] = []
  for (let i = 0; i <= BLUR_SEGS; i++) blurStates.push(stateAt(span.seam + ((span.to - span.seam) * i) / BLUR_SEGS))
  const trailStates: State[] = []
  if (span.seam - span.from > 1e-6) for (let i = 0; i <= TRAIL_SEGS; i++) trailStates.push(stateAt(span.from + ((span.seam - span.from) * i) / TRAIL_SEGS))
  const hs = [...trailStates, ...blurStates]
  const blurCorners = blurStates.map(cornersOf)
  const trailCorners = trailStates.map(cornersOf)
  const corners = [...trailCorners, ...blurCorners]
  const mid = blurCorners[BLUR_SEGS >> 1]
  let moved = 0
  let behind = false
  for (const row of corners) {
    for (let k = 0; k < 4; k++) {
      if (row[k].w <= 1e-3) behind = true
      moved = Math.max(moved, Math.hypot(row[k].x - mid[k].x, row[k].y - mid[k].y))
    }
  }
  const opSame = hs.every((s) => Math.abs(s.op - hs[0].op) < 1e-4)
  // Неподвижный лишнего не считает. Проверка по всему окну: след догоняет остановившийся объект
  if (moved < 0.25 && opSame) return null
  // Целиком за камерой — нечего считать
  if (corners.every((row) => row.every((q) => q.w <= 1e-3))) return null
  const animated = [clip, ...transformAncestors(clips, clip)].some((c) => {
    const [a, b] = animFrames(c, fps)
    const inWindow = (lo: number, hi: number) => span.to >= lo && span.from <= hi
    return (a > 0 && inWindow(c.start, c.start + a / fps)) || (b > 0 && inWindow(clipEnd(c) - (b + 1) / fps, clipEnd(c)))
  })
  const segB = behind || animated ? BLUR_SEGS : segmentsFor(blurCorners, 0.5)
  const segT = !trailStates.length ? 0 : behind || animated ? TRAIL_SEGS : segmentsFor(trailCorners, 1)
  const picked: State[] = []
  for (let i = 0; i < segT; i++) picked.push(trailStates[Math.round((i * TRAIL_SEGS) / segT)])
  for (let i = 0; i <= segB; i++) picked.push(blurStates[Math.round((i * BLUR_SEGS) / segB)])
  const inv = new Float32Array(MAX_KEYS * 9)
  const depth = new Float32Array(MAX_KEYS * 3)
  const opacity = new Float32Array(MAX_KEYS)
  let last: Mat3 | null = null
  for (let i = 0; i < picked.length; i++) {
    const s = picked[i]
    const m: Mat3 | null = inv3(s.h) ?? last
    if (!m) return null
    last = m
    inv.set(m, i * 9)
    depth.set(s.depth, i * 3)
    opacity[i] = s.op
  }
  let opMean = 0
  for (let i = 0; i < BLUR_SEGS; i++) opMean += (blurStates[i].op + blurStates[i + 1].op) / 2
  opMean /= BLUR_SEGS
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
  // Возраст считается от того места, где след начинался бы без обрезки
  const tail = trailLength(project) || 1
  const nominal = shutterInterval(project, t)!.seam
  const shutter = (t - nominal) * 2
  return {
    keys: picked.length,
    trailKeys: segT,
    now: segT + ((segB + 1) >> 1),
    tau: [(nominal - span.from) / tail, (nominal - span.seam) / tail],
    density: (project.trailGain * tail) / Math.max(shutter, 1 / fps),
    inv,
    depth,
    opacity,
    opMean,
    box,
    px: [Math.hypot(mid[1].x - m0.x, mid[1].y - m0.y), Math.hypot(mid[3].x - m0.x, mid[3].y - m0.y)],
    world: hs.flatMap((s) => s.world),
  }
}

/** Шейдер смаза плоскостей сцены. */
export const BLUR_VS = /* glsl */ `
in vec3 position;
uniform vec4 uBox;
void main() { gl_Position = vec4(mix(uBox.xy, uBox.zw, position.xy), 0.0, 1.0); }`

const TRAIL_END = Math.exp(-TRAIL_FALL)

export const BLUR_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uTex, uDepthTex;
uniform mat3 uInv[${MAX_KEYS}];
uniform vec3 uRow[${MAX_KEYS}];
uniform float uOp[${MAX_KEYS}];
uniform int uK, uKT, uNow, uMax;
uniform vec2 uPx, uDepthAB, uTau;
uniform float uBias, uH, uOpMean, uDensity;
// Где кадр в цели с запасом за кадром, снизу вверх: всё считается в пикселях кадра
uniform vec2 uShift;
uniform bool uOpaque;
// Глубина смазанной плоскости — по её центру в момент кадра
uniform float uShadeZc;
${SHADE_GLSL}
out vec4 o;
void main() {
  // Цель сцены — снизу вверх
  vec2 f = gl_FragCoord.xy - uShift;
  vec3 p = vec3(f.x, uH - f.y, 1.0);
  vec3 q[${MAX_KEYS}];
  for (int i = 0; i < uK; i++) q[i] = uInv[i] * p;
  // Длина пути этого пикселя: у центра вращения короткая, там и считать меньше
  float len = 0.0;
  float lenT = 0.0;
  for (int i = 1; i < uK; i++) {
    if (q[i].z > 0.0 && q[i - 1].z > 0.0) {
      float d = length((q[i].xy / q[i].z - q[i - 1].xy / q[i - 1].z) * uPx);
      if (i <= uKT) lenT += d;
      else len += d;
    }
  }
  // Шаг меньше ширины края (пиксель покрытия и тексель фильтра): сэмплы на равном шаге дают гладкий склон, без ступеней и шума
  int n = clamp(int(ceil(len / ${SAMPLE_STEP.toFixed(2)})), 4, uMax);
  int nT = uKT > 0 ? clamp(int(ceil(lenT / ${TRAIL_STEP.toFixed(2)})), 4, uMax) : 0;
  // Сдвиг по пикселям нужен, только если сэмплов не хватило и шаг вышел шире края: вместо гребёнки почти незаметный шум.
  // При достаточном числе сэмплов сдвиг сам был бы шумом: он смещает весь смаз на долю шага. Детерминирован: пауза и экспорт совпадают
  float ign = fract(52.9829189 * fract(dot(f, vec2(0.06711056, 0.00583715))));
  float jitter = mix(0.5, ign, clamp(len / float(n) / ${SAMPLE_STEP.toFixed(2)} - 1.0, 0.0, 1.0));
  float jitterT = nT > 0 ? mix(0.5, ign, clamp(lenT / float(nT) / ${TRAIL_STEP.toFixed(2)} - 1.0, 0.0, 1.0)) : 0.5;
  vec3 middle = q[uNow];
  // Размер пикселя в развёртке: от него и край, и уровень мипмапа, как в обычном проходе, поэтому резкость не прыгает, когда слой останавливается
  vec2 muv = middle.xy / middle.z;
  vec2 mdx = dFdx(muv);
  vec2 mdy = dFdy(muv);
  vec2 w = max(abs(mdx) + abs(mdy), vec2(1e-6));
  float scene = texelFetch(uDepthTex, ivec2(gl_FragCoord.xy), 0).r;
  float span = float(uK - 1 - uKT);
  float spanT = float(uKT);
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  float cover = 0.0;
  // Самое плотное покрытие на следе: полупрозрачное (свечение, тень) закрывает свой же след так же, как сплошное
  float tailCover = 0.0;
  vec4 tail = vec4(0.0);
  for (int j = 0; j < nT + n; j++) {
    bool inTail = j < nT;
    float s = inTail ? (float(j) + jitterT) / float(nT) * spanT : spanT + (float(j - nT) + jitter) / float(n) * span;
    int i = min(int(s), uK - 2);
    float f = s - float(i);
    float op = mix(uOp[i], uOp[i + 1], f);
    // Считаются и те сэмплы, где слоя в этом пикселе нет: это доля времени, когда он здесь не виден
    if (!inTail) weight += op;
    vec3 h = mix(q[i], q[i + 1], f);
    if (h.z <= 0.0) continue;
    vec2 uv = h.xy / h.z;
    // Край сглажен покрытием, как у обычного слоя
    vec2 cov = clamp((0.5 - abs(uv - 0.5)) / w + 0.5, 0.0, 1.0);
    float edge = cov.x * cov.y;
    if (edge <= 0.0) continue;
    // Глубина плоскости в момент этого сэмпла — против глубины сцены
    vec3 uvw = vec3(uv, 1.0);
    float d = mix(dot(uRow[i], uvw), dot(uRow[i + 1], uvw), f);
    float z = 0.5 * (uDepthAB.x + uDepthAB.y / d) + 0.5 - uBias * 0.5;
    // Своей глубины в карте нет, поэтому запас не нужен: совпавшие плоскости разводит сдвиг стопки
    if (z > scene) continue;
    vec4 c = textureGrad(uTex, uv, mdx, mdy);
    if (uOpaque) c.a = 1.0;
    c = depthShade(c, uShadeZc, 1.0);
    if (inTail) {
      // Вес падает с настоящим возрастом следа и к дальнему концу доходит до нуля: обрыва нет
      float age = mix(uTau.x, uTau.y, s / spanT);
      tailCover = max(tailCover, c.a * edge);
      tail += c * edge * op * (exp(${(-TRAIL_FALL).toFixed(3)} * age) - ${TRAIL_END.toFixed(6)}) / ${(1 - TRAIL_END).toFixed(6)};
    } else {
      sum += c * edge * op;
      cover += c.a * edge;
    }
  }
  // Сэмпл попадает на случайную долю выдержки: без нормировки меняющаяся непрозрачность дала бы шум
  o = weight > 1e-6 ? sum * uOpMean / weight : vec4(0.0);
  if (nT > 0) {
    // Сколько объект пробыл в этом пикселе, с поправкой на шаг: обрезанное окно даёт меньше, а не другую форму
    float x = tail.a * (uTau.x - uTau.y) / float(nT) * uDensity;
    // Копится как слои краски: альфа не выходит за единицу. Объект поверх следа и не тускнеет от него.
    // Считается покрытие, а не альфа с непрозрачностью, иначе след проступит сквозь полупрозрачный слой. И в долях покрытия на самом следе:
    // ореол свечения с альфой 0,2 там, где он и был, — это не след, а тот же ореол. Без этого он ложился сам на себя вдвое плотнее
    if (x > 1e-5) o += tail * ((1.0 - exp(-x)) / tail.a) * (1.0 - min(1.0, cover / float(n) / max(tailCover, 1e-6)));
  }
}`
