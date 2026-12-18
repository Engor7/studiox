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
import { technicalMotion } from '../../lib/technicalMotion'
import { fontState } from '../../lib/text'
import { textAnimationAt, textRanks, textUnitPose, textUnitProgress } from '../../lib/textAnimation'
import { trackIndex } from '../../lib/tracks'
import { applyMat4 } from '../../lib/transform'
import type { Clip, TextClip } from '../../lib/types'
import type { ViewInfo } from '../../render/FrameRenderer'
import { layoutText, textParams, textSig } from '../../render/text'
import type { Scene } from '../../render/types'
import { useEditor } from '../../store/editor'
import { corners, distance, readout, stroke, target, trail, TRAIL_COLOR, type Pen, type Point, type Readout, type Rect } from './technicalMarks'

type Frame = { scene: Scene; boxes: ClipBox[]; view: ViewInfo }
type Size = { width: number; height: number }

function polygon(points: Point[]) {
  const path = new Path2D()
  path.moveTo(...points[0])
  for (let i = 1; i < points.length; i++) path.lineTo(...points[i])
  path.closePath()
  return path
}

/** У текстовых пресетов двигаются буквы или слова внутри неподвижной рамки.
 * Отмечаем их текущее положение и путь до места в строке, без растеризации текста. */
function textMovement() {
  const cache = new WeakMap<TextClip, { sig: string; units: ReturnType<typeof layoutText>['units']; ranks: number[] }>()
  let measure: OffscreenCanvasRenderingContext2D | null = null
  return (g: Pen, c: TextClip, box: ClipBox, { time, project }: Scene, view: ViewInfo, k: number, color: string, alpha: number) => {
    if (c.textPath !== 'none' || c.counter || c.text.length > 512) return
    const state = textAnimationAt(c, time, project.fps)
    if (!state || state.tail) return
    const a = state.animation, tx = a.text!
    // Перо пишет на месте: двигаться нечему
    if (tx.write) return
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
          dots.moveTo(q[0] + 1.8, q[1])
          dots.arc(...q, 1.8, 0, Math.PI * 2)
          if (units.length > 3) continue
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
    if (units.length <= 3) stroke(g, outlines, color, 1, alpha * 0.65)
    stroke(g, lines, TRAIL_COLOR, 1.5, alpha, [3, 5])
    stroke(g, dots, TRAIL_COLOR, 1.5, alpha)
  }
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

  return (g: Pen, boxes: ClipBox[], current: Scene, w: number, viewport: Rect) => {
    const t = current.time, frame = Math.round(t * fps), k = w / view.size.width
    const selected = new Set(useEditor.getState().selection)
    const layers = []
    let count = 0
    for (const box of boxes) {
      const c = byId.get(box.id)
      if (!c || box.group || c.kind === 'mask' || !visible(c, t)) continue
      if (box.path.some(id => !visible(byId.get(id), t))) continue
      const parent = c.parent && byId.get(c.parent)
      if (parent && parent.kind === 'group' && parent.carousel && (carouselSlot(clips, parent, c, t, fps, project)?.opacity ?? 1) <= 0.001) continue
      const q = box.quad.map(([x, y]): Point => [x * k, y * k])
      // Точки за камерой проецируются очень далеко. Огромный пунктир тормозит даже за границами canvas.
      if (q.some(([x, y]) => !(Math.abs(x) < 100000 && Math.abs(y) < 100000))) continue
      const xs = q.map(p => p[0]), ys = q.map(p => p[1])
      const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
      const onScreen = bounds.left < viewport.right && bounds.right > viewport.left &&
        bounds.top < viewport.bottom && bounds.bottom > viewport.top
      const diagonal = distance(q[0], q[2])
      const full = diagonal > Math.hypot(view.size.width, view.size.height) * k * 0.95
      if (onScreen && !full) count++
      const focus = onScreen && (selected.has(c.id) || box.path.some(id => selected.has(id)))
      const editing = !current.playing && selected.has(c.id)
      const color = colors.get(c.track + ':' + c.color)!
      layers.push({ box, c, color, q, diagonal, full, bounds, onScreen, focus, editing })
    }

    // Важна плотность в видимой части окна. В тесном кадре уменьшаем метки и убираем подписи.
    const area = (viewport.right - viewport.left) * (viewport.bottom - viewport.top)
    const capacity = Math.min(6, Math.max(2, area / 55000))
    const focusCount = layers.filter(l => l.focus).length
    const focused = focusCount > 0
    const crowded = (focusCount || count) > capacity
    if (focused) layers.sort((a, b) => Number(a.focus) - Number(b.focus))
    const labels: Readout[] = []
    const anchors: { point: Point; color: string; alpha: number; active: boolean }[] = []
    const obstacles = crowded ? undefined : layers.filter(l => !l.full && l.onScreen).map(l => l.bounds)
    // Сначала все рамки, затем пути. Граница соседнего объекта не разрежет траекторию.
    // На паузе у выбранного слоя уже есть интерактивная рамка с ручками.
    for (const { q, color, full, onScreen, focus, editing } of layers) {
      if (!onScreen || editing) continue
      const strength = focused && !focus ? 0.22 : full ? 0.4 : crowded ? 0.82 : 1
      stroke(g, polygon(q), color, 1.5, strength)
    }
    for (const { box, c, color, q, diagonal, full, bounds, onScreen, focus, editing } of layers) {
      const muted = focused && !focus
      const detail = !muted && !crowded
      const alpha = (muted ? 0.5 : detail ? 1 : 0.94) * (0.88 + 0.12 * animAt(c, t, fps).opacity)
      if (!motion.has(c)) motion.set(c, technicalMotion(clips, c, project, view))
      const samples = motion.get(c)?.(frame, box)
      const avoid = detail ? obstacles : undefined
      const moved = samples && trail(g, samples, 'pivot', frame, fps, k, alpha, detail, avoid)
      let labelTop = bounds.top
      if (samples && !moved) {
        const start = avoid?.length ?? 0
        trail(g, samples, 'corner', frame, fps, k, alpha, detail, avoid)
        trail(g, samples, 'opposite', frame, fps, k, alpha, detail, avoid)
        // При вращении держим подпись над всей дугой, иначе она мигает на проходах угла.
        if (avoid) for (let i = start; i < avoid.length; i++) labelTop = Math.min(labelTop, avoid[i].top)
      }
      if (!onScreen) continue
      if (c.kind === 'text' && (c.enter?.text || c.exit?.text)) text(g, c, box, current, view, k, color, alpha)
      if (!editing && diagonal > 14) {
        const large = detail && !full && diagonal > 32
        corners(g, q, large, muted ? 0.34 : full ? 0.55 : large ? 1 : 0.85)
      }
      if (!editing && !muted && (moved || detail && !full && diagonal > 24)) {
        anchors.push({ point: [box.pivot[0] * k, box.pivot[1] * k], color, alpha, active: detail && !!samples })
      }
      if (c.kind !== 'image' && detail && !full && (focus || diagonal > 70 && (samples || count <= 2))) {
        labels.push({ x: (bounds.left + bounds.right) / 2, y: labelTop, pivot: box.pivot, color, elapsed: (t - c.start) / c.duration })
      }
    }
    // Опора должна сохранять свой цвет, даже если через неё проходит чужой путь.
    for (const a of anchors) target(g, a.point, a.color, a.alpha, a.active)
    if (obstacles) for (const label of labels.reverse().slice(0, 3)) readout(g, label, obstacles, viewport)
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
      g.lineCap = 'round'
      draw(g, boxes, scene, w, { left: x, top: y, right: Math.min(w, win.width - left), bottom: Math.min(h, win.height - top) })
    }
    if (last.current) paint.current(last.current)
    return () => { paint.current = null }
  }, [enabled, width, height, dpr, x, y, w, h, left, top, win.width, win.height])
  const overlay = enabled && <canvas data-technical-view="" aria-hidden="true" ref={canvas} className="pointer-events-none absolute"
    width={Math.ceil(width * dpr)} height={Math.ceil(height * dpr)} style={{ width, height, left: x, top: y }} />
  return { present, overlay }
}
