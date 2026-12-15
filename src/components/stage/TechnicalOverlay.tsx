/// Технический просмотр. Canvas живёт только в окне редактора и обновляется синхронно с показом кадра, включая попадания в кэш.
import { useCallback, useLayoutEffect, useRef } from 'react'
import { numAt } from '../../lib/anim'
import { carouselSlot } from '../../lib/carousel/place'
import { animAt } from '../../lib/enterExit'
import { fromStage } from '../../lib/layerOverlay'
import { matteState } from '../../lib/matte'
import { OBJECT_COLORS } from '../../lib/objectColors'
import type { ClipBox } from '../../lib/project'
import { toScreen } from '../../lib/space'
import { technicalMotion, type MotionSample } from '../../lib/technicalMotion'
import { fontState } from '../../lib/text'
import { textAnimationAt, textRanks, textUnitPose, textUnitProgress } from '../../lib/textAnimation'
import { trackIndex } from '../../lib/tracks'
import { applyMat4 } from '../../lib/transform'
import type { Clip, ShapeGeom, TextClip } from '../../lib/types'
import type { ViewInfo } from '../../render/FrameRenderer'
import { layoutText, textParams, textSig } from '../../render/text'
import type { Scene } from '../../render/types'

type Point = [number, number]
type Pen = CanvasRenderingContext2D
type Frame = { scene: Scene; boxes: ClipBox[]; view: ViewInfo }
type Size = { width: number; height: number }
const INK = '#080c16'
const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** Тонкая тёмная кромка под цветом сохраняет контраст и на белом, и на пёстром видео. */
function stroke(g: Pen, path: Path2D, color: string, width: number, alpha: number, dash: number[] = []) {
  g.setLineDash(dash)
  g.strokeStyle = INK
  g.lineWidth = width + 1.65
  g.globalAlpha = alpha * 0.62
  g.stroke(path)
  g.strokeStyle = color
  g.lineWidth = width
  g.globalAlpha = alpha
  g.stroke(path)
}

function polygon(points: Point[]) {
  const path = new Path2D()
  path.moveTo(...points[0])
  for (let i = 1; i < points.length; i++) path.lineTo(...points[i])
  path.closePath()
  return path
}

const shapes = new WeakMap<ShapeGeom, Path2D>()

/** В плоском виде контур фигуры можно перенести без растра, включая SVG из библиотеки. */
function silhouette(c: Clip, box: ClipBox, q: Point[], view: ViewInfo, k: number, t: number, fps: number) {
  if (box.outline) return polygon(box.outline.map(([x, y]) => [x * k, y * k]))
  if (box.line?.length) {
    const path = new Path2D()
    for (let i = 0; i < box.line.length; i += 3) {
      const p = toScreen(view.pose, applyMat4(box.m4, box.line[i], box.line[i + 1], 0), view.size)
      if (p.depth <= 1) return null
      path.lineTo(p.x * k, p.y * k)
    }
    return path
  }
  if (c.kind !== 'shape') return null
  const [a, b, d, e] = q, geom = c.geom
  const w = box.x1 - box.x0, h = box.y1 - box.y0
  if (w <= 0 || h <= 0) return null
  // При перспективе аффинный контур расходится с краями. Оставляем точную проекцию рамки.
  if (Math.hypot(a[0] + d[0] - b[0] - e[0], a[1] + d[1] - b[1] - e[1]) > 0.5) return null
  const mat = new DOMMatrix([(b[0] - a[0]) / w, (b[1] - a[1]) / w, (e[0] - a[0]) / h, (e[1] - a[1]) / h, ...a])
  let local = new Path2D()
  if (geom.kind === 'ellipse') local.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
  else if (geom.kind === 'path') {
    const [x, y, vw, vh] = geom.vb
    mat.scaleSelf(w / vw, h / vh).translateSelf(-x, -y)
    if (!shapes.has(geom)) shapes.set(geom, new Path2D(geom.d))
    local = shapes.get(geom)!
  } else {
    const r = numAt(c, 'radius', t, fps)
    if (r <= 0) return null
    local.roundRect(0, 0, w, h, r)
  }
  const path = new Path2D()
  path.addPath(local, mat)
  return path
}

function corners(g: Pen, q: Point[], color: string, alpha: number) {
  const marks = new Path2D()
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const end = (b: Point): Point => {
      const u = Math.min(0.25, 10 / Math.max(1, distance(a, b)))
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
    }
    marks.moveTo(...end(q[(i + 3) % 4]))
    marks.lineTo(...a)
    marks.lineTo(...end(q[(i + 1) % 4]))
  }
  stroke(g, marks, color, 2, alpha)
}

function target(g: Pen, [x, y]: Point, color: string, alpha: number) {
  const path = new Path2D()
  path.arc(x, y, 4.5, 0, Math.PI * 2)
  for (const s of [-1, 1]) {
    path.moveTo(x + 3 * s, y)
    path.lineTo(x + 8 * s, y)
    path.moveTo(x, y + 3 * s)
    path.lineTo(x, y + 8 * s)
  }
  stroke(g, path, color, 1.1, alpha)
  g.fillStyle = '#fff'
  g.fillRect(x - 1, y - 1, 2, 2)
}

/** Сплошной след до текущего кадра, пунктир дальше. Точки через равные интервалы времени показывают скорость. */
function trail(g: Pen, samples: MotionSample[], key: 'pivot' | 'corner' | 'opposite', frame: number, fps: number, k: number, color: string, alpha: number) {
  const now = samples.findIndex(s => s.f === frame)
  const origin = samples[now]?.[key]
  if (!origin) return false
  let drawn = false
  for (const dir of [-1, 1]) {
    const path = new Path2D(), marks = new Path2D()
    let x = origin[0] * k, y = origin[1] * k, length = 0, lastMark = 0
    path.moveTo(x, y)
    for (let i = now + dir; samples[i]; i += dir) {
      const s = samples[i], p = s[key]
      if (!p || !Number.isFinite(p[0] + p[1])) break
      const dx = p[0] * k - x, dy = p[1] * k - y, step = Math.hypot(dx, dy)
      if (step > 16000) break
      if (step < 0.25) continue
      length += step
      x += dx
      y += dy
      path.lineTo(x, y)
      if (dir > 0 && length >= 28 && length - step < 28) {
        const u = dx / step, v = dy / step
        const ax = x - u * (length - 28), ay = y - v * (length - 28)
        marks.moveTo(ax - u * 6 - v * 3, ay - v * 6 + u * 3)
        marks.lineTo(ax, ay)
        marks.lineTo(ax - u * 6 + v * 3, ay - v * 6 - u * 3)
        lastMark = 28
      } else if (dir < 0 && length > 9 && length - lastMark > 5 && s.f % Math.max(1, Math.round(fps / 8)) === 0) {
        marks.moveTo(x + 1, y)
        marks.arc(x, y, 1, 0, Math.PI * 2)
        lastMark = length
      }
    }
    if (length < 6) continue
    drawn = true
    if (length > 18 && length - lastMark > 5) {
      marks.moveTo(x, y - 3)
      marks.lineTo(x + 3, y)
      marks.lineTo(x, y + 3)
      marks.lineTo(x - 3, y)
      marks.closePath()
    }
    stroke(g, path, color, 1.25, alpha * (dir < 0 ? 0.72 : 0.92), dir < 0 ? [] : [5, 4])
    stroke(g, marks, color, 1.5, alpha)
  }
  return drawn
}

/** У текстовых пресетов двигаются буквы или слова внутри неподвижной рамки.
 * Отмечаем их текущее положение и путь до места в строке, без растеризации текста. */
function textMovement() {
  const cache = new WeakMap<TextClip, { sig: string; units: ReturnType<typeof layoutText>['units']; ranks: number[] }>()
  let measure: OffscreenCanvasRenderingContext2D | null = null
  return (g: Pen, c: TextClip, box: ClipBox, { time, project }: Scene, view: ViewInfo, k: number, color: string) => {
    if (c.textPath !== 'none' || c.counter || c.text.length > 512) return
    const state = textAnimationAt(c, time, project.fps)
    if (!state || state.tail) return
    const a = state.animation, tx = a.text!
    const params = textParams(c, time, project.fps)
    const sig = `${textSig(c, params, 1)}|${tx.unit}|${tx.order}|${fontState(c, params.px)}`
    let layout = cache.get(c)
    if (layout?.sig !== sig) {
      measure ??= new OffscreenCanvas(1, 1).getContext('2d')!
      const { units } = layoutText(measure, c, params, 1, tx.unit)
      layout = { sig, units, ranks: textRanks(units.length, tx.order, c.id) }
      cache.set(c, layout)
    }
    const { units, ranks } = layout
    const origin = a.origin && fromStage(box, { pose: view.framePose, project }, a.origin.x, a.origin.y)
    const lines = new Path2D(), dots = new Path2D(), outlines = new Path2D()
    const projectPoint = (x: number, y: number): Point | null => {
      const q = toScreen(view.pose, applyMat4(box.m4, x, y, 0), view.size)
      return q.depth > 1 && Math.abs(q.x * k) < 100000 && Math.abs(q.y * k) < 100000 ? [q.x * k, q.y * k] : null
    }
    let count = 0
    for (let i = 0; i < units.length && count < 10; i++) {
      const u = units[i], p = state.wordProgress?.[u.wordIndex] ?? textUnitProgress(state.progress, ranks[i], units.length, tx.overlap)
      if (p <= 0 || p >= 1) continue
      const x = u.x + u.width / 2, y = u.y
      const path = origin ? { width: project.width, height: project.height, delta: { x: origin[0] - x, y: origin[1] - y } } : undefined
      for (let j = 0; j <= 6; j++) {
        const pose = textUnitPose(a, p + (1 - p) * j / 6, i, units.length, c.id, path)
        const cx = x + pose.x * project.width, cy = y + pose.y * project.height
        const q = projectPoint(cx, cy)
        if (!q) break
        if (!j) {
          lines.moveTo(...q)
          dots.rect(q[0] - 1.5, q[1] - 1.5, 3, 3)
          const angle = pose.rotate * Math.PI / 180, co = Math.cos(angle), si = Math.sin(angle)
          const bounds = [[u.left, u.top], [u.right, u.top], [u.right, u.bottom], [u.left, u.bottom]].map(([px, py]) => {
            const dx = (px - x) * pose.scale * pose.scaleX, dy = (py - y) * pose.scale * pose.scaleY
            return projectPoint(cx + co * dx - si * dy, cy + si * dx + co * dy)
          })
          if (bounds.every(p => p !== null)) outlines.addPath(polygon(bounds))
        } else lines.lineTo(...q)
      }
      count++
    }
    stroke(g, outlines, color, 1, 0.72)
    stroke(g, lines, color, 1, 0.85, [3, 3])
    stroke(g, dots, color, 1.25, 1)
  }
}

/** Небольшой индикатор над рамкой: координаты опоры в проекции и прошедшая доля клипа. */
function readout(g: Pen, box: ClipBox, q: Point[], color: string, elapsed: number, used: Point[], w: number) {
  const x = Math.round((q[0][0] + q[2][0]) / 2), y = Math.round(Math.min(...q.map(p => p[1]))) - 13
  if (y < 9 || x < 42 || x > w - 42 || used.some(([a, b]) => Math.abs(x - a) < 84 && Math.abs(y - b) < 19)) return
  used.push([x, y])
  g.globalAlpha = 0.85
  g.fillStyle = INK
  g.fillRect(x - 40, y - 8, 80, 16)
  g.globalAlpha = 1
  g.fillStyle = color
  g.fillRect(x - 40, y + 7, 80 * elapsed, 1)
  g.font = '500 10px ui-monospace, monospace'
  g.textAlign = 'center'
  g.fillText(`X ${Math.round(box.pivot[0])}  Y ${Math.round(box.pivot[1])}`, x, y + 3, 72)
}

function makeDrawing(scene: Scene, view: ViewInfo) {
  const { clips, project } = scene, fps = project.fps || 30
  const { byId } = trackIndex(clips)
  const masks = new Set(clips.flatMap(c => c.matteFrom ? [c.matteFrom.track] : []))
  const motion = new WeakMap<Clip, ReturnType<typeof technicalMotion>>()
  const text = textMovement()
  // У длинного проекта палитра повторяется. Части дорожки после разреза сохраняют один оттенок.
  const colors = new Map<string, string>(), used = new Set<string>()
  for (const c of clips) {
    const key = c.track + ':' + c.color
    if (colors.has(key)) continue
    const color = c.color || OBJECT_COLORS[colors.size % OBJECT_COLORS.length]
    colors.set(key, used.has(color) ? `hsl(${(colors.size * 137.508 + 15) % 360} 88% 73%)` : color)
    used.add(color)
  }
  const visible = (c: Clip | undefined, t: number) => c && !masks.has(c.track) && numAt(c, 'opacity', t, fps, 1) > 0.001 &&
    !(c.matteFrom && matteState(clips, c.matteFrom, t) === 'empty')

  return (g: Pen, boxes: ClipBox[], current: Scene, w: number) => {
    const t = current.time, labels: Point[] = []
    const frame = Math.round(t * fps), k = w / view.size.width
    for (const box of boxes) {
      const c = byId.get(box.id)
      if (!c || box.group || c.kind === 'mask' || !visible(c, t)) continue
      if (box.path.some(id => !visible(byId.get(id), t))) continue
      const parent = c.parent && byId.get(c.parent)
      if (parent && parent.kind === 'group' && parent.carousel && (carouselSlot(clips, parent, c, t, fps, project)?.opacity ?? 1) <= 0.001) continue
      const q = box.quad.map(([x, y]): Point => [x * k, y * k])
      // Точки за камерой проецируются очень далеко. Огромный пунктир тормозит даже за границами canvas.
      if (q.some(([x, y]) => !(Math.abs(x) < 100000 && Math.abs(y) < 100000))) continue
      const color = colors.get(c.track + ':' + c.color)!
      const alpha = (boxes.length > 16 ? 0.78 : 1) * (0.5 + 0.5 * animAt(c, t, fps).opacity)
      if (!motion.has(c)) motion.set(c, technicalMotion(clips, c, project, view))
      const samples = motion.get(c)?.(frame, box)
      const moved = samples && trail(g, samples, 'pivot', frame, fps, k, color, alpha)
      if (samples && !moved) {
        trail(g, samples, 'corner', frame, fps, k, color, alpha * 0.8)
        trail(g, samples, 'opposite', frame, fps, k, color, alpha * 0.8)
      }
      const shape = silhouette(c, box, q, view, k, t, fps)
      if (c.kind === 'text' && (c.enter?.text || c.exit?.text)) text(g, c, box, current, view, k, color)
      if (shape) stroke(g, shape, color, 1.25, alpha * 0.94, box.line ? [5, 3] : [])
      if (!box.outline) stroke(g, polygon(q), color, 1, alpha * (shape ? 0.58 : 0.94), [4, 3])
      corners(g, q, color, alpha)
      const diagonal = distance(q[0], q[2])
      const full = diagonal > Math.hypot(view.size.width, view.size.height) * k * 0.95
      if (moved || !full && diagonal > 24) target(g, [box.pivot[0] * k, box.pivot[1] * k], color, alpha)
      if (!full && boxes.length <= 10 && diagonal > 70) readout(g, box, q, color, (t - c.start) / c.duration, labels, w)
    }
  }
}

export function useTechnicalOverlay(enabled: boolean, win: Size, { w, h }: { w: number; h: number }, { left, top }: { left: number; top: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const last = useRef<Frame | null>(null)
  const paint = useRef<((frame: Frame) => void) | null>(null)
  const present = useCallback((scene: Scene, boxes: ClipBox[], view: ViewInfo | null) => {
    if (!view) return
    last.current = { scene, boxes, view }
    paint.current?.(last.current)
  }, [])

  // При увеличении до 1600% буфер всё равно не больше окна.
  const x = Math.max(0, -left), y = Math.max(0, -top)
  const width = Math.min(w, win.width), height = Math.min(h, win.height)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  useLayoutEffect(() => {
    const g = canvas.current?.getContext('2d')
    if (!g || !width || !height) return
    let draw: ReturnType<typeof makeDrawing>, prev: Frame | undefined, camera: string
    paint.current = frame => {
      const { scene, boxes, view } = frame
      const key = JSON.stringify([view.pose, view.size])
      if (prev?.scene.clips !== scene.clips || prev.scene.project !== scene.project || key !== camera) {
        draw = makeDrawing(scene, view)
        camera = key
      }
      prev = frame
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, Math.ceil(width), Math.ceil(height))
      g.translate(-x, -y)
      g.lineJoin = 'round'
      draw(g, boxes, scene, w)
    }
    if (last.current) paint.current(last.current)
    return () => { paint.current = null }
  }, [enabled, width, height, dpr, x, y, w])
  const overlay = enabled && <canvas data-technical-view="" aria-hidden="true" ref={canvas} className="pointer-events-none absolute"
    width={Math.ceil(width * dpr)} height={Math.ceil(height * dpr)} style={{ width, height, left: x, top: y }} />
  return { present, overlay }
}
