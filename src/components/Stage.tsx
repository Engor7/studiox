import { useEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { Film, Upload } from 'lucide-react'
import { FrameRenderer, type ViewInfo } from '../render/FrameRenderer'
import { MAX_SAMPLES } from '../render/motionBlur'
import { useEditor } from '../store/editor'
import { valueAt } from '../lib/anim'
import { clearKeySelection, insertKeyOnCurve, writeProp } from '../lib/keys'
import { buildPath, nearestPathFrame, type PathGeometry } from '../lib/path'
import { playback } from '../lib/playback'
import { ensureFonts } from '../lib/text'
import { boxQuad, type ClipBox } from '../lib/project'
import { renderTime } from '../lib/timecode'
import { navOrbit, navPan, navZoom, setViewport } from '../lib/nav'
import { isObject } from '../lib/props'
import { rayAt, rayPlane, toScreen, v3, worldPerPixel, type CamPose } from '../lib/space'
import { FIT_VIEW, PIXELATED_FROM, fitScale, frameBox, markHandUsed, panStage, scalePercent, scrollStage, setStageHover, setStageWindow, zoomStageAt } from '../lib/stageView'
import { applyAffine, applyDir, applyMat4, invMat4, invertAffine, invertPoint, parentMat4, parentWorld, type Affine, type Mat4 } from '../lib/transform'
import { ancestors, effectiveLocked, isSpatial } from '../lib/tree'
import type { Clip, Vec3 } from '../lib/types'
import { Gizmo } from './stage/Gizmo'
import { cx } from './ui/controls'
import { MotionOverlay } from './stage/MotionOverlay'
import { SceneOverlay } from './stage/SceneOverlay'

/** Прилипание к центру холста, в долях его размера */
const SNAP = 0.012
/** Но не дальше этого на экране: при большом увеличении слой не должен липнуть издалека */
const SNAP_SCREEN = 8
/** Масштаб меняется: кадр в новом размере рисуется, когда жест остановился, мс */
const ZOOM_SETTLE = 120

const frameOf = (time: number, fps: number) => Math.floor(time * (fps || 30) + 1e-3)

/** Текущее значение свойства в момент плейхеда. */
function current<V extends Vec3>(c: Clip, path: string) {
  const s = useEditor.getState()
  return valueAt<V>(c, path, s.time, s.project.fps || 30)
}

/** Курсор уголка: по его направлению от центра рамки. */
function cornerCursor(cx: number, cy: number, x: number, y: number) {
  const a = ((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 360) % 180
  if (a < 22.5 || a >= 157.5) return 'ew-resize'
  if (a < 67.5) return 'nwse-resize'
  if (a < 112.5) return 'ns-resize'
  return 'nesw-resize'
}

/**
 * Какой уровень выделяет клик по слою: группа верхнего уровня; но если выделен объект внутри группы —
 * объекты той же группы, как в обычных редакторах: двойной клик вошёл внутрь, клик мимо вышел обратно.
 */
function pickLevel(hit: ClipBox, clips: Clip[], selection: string[]) {
  const chain = [...hit.path, hit.id]
  let level = 0
  for (const id of selection) {
    const c = clips.find((x) => x.id === id)
    if (!c?.parent) continue
    const i = chain.indexOf(c.parent)
    if (i >= 0) level = Math.max(level, i + 1)
  }
  return chain[Math.min(level, chain.length - 1)]
}

/** Что едет при перетаскивании: позиция каждого объекта и обратная матрица его родителя. */
interface MoveItem {
  id: string
  o: Vec3
  inv: Affine
  /** Мировое положение опорной точки в начале */
  w: [number, number]
  /** Слой в пространстве: двигается в плоскости экрана на своей глубине */
  spatial?: { w3: Vec3; inv: Mat4 }
}

type Drag =
  | { kind: 'move'; items: MoveItem[]; sx: number; sy: number }
  /** Нажали внутри рамки выбранного слоя: потянули — двигаем его, просто кликнули — выбираем верхний слой под курсором */
  | { kind: 'press'; items: MoveItem[]; sx: number; sy: number; px: number; py: number }
  | { kind: 'scale'; id: string; cx: number; cy: number; d0: number; s0: Vec3 }
  /** Рамка с пустого места */
  | { kind: 'band'; x0: number; y0: number; base: string[]; moved: boolean }

/** Попадание по плоскости 3D-слоя: глубина или null. */
function spatialHit(b: ClipBox, pose: CamPose, size: { width: number; height: number }, x: number, y: number, marginPx: number) {
  const inv = invMat4(b.m4)
  if (!inv) return null
  const ray = rayAt(pose, x, y, size)
  const o = applyMat4(inv, ray.o[0], ray.o[1], ray.o[2])
  const d = applyDir(inv, ray.d[0], ray.d[1], ray.d[2])
  if (Math.abs(d[2]) < 1e-9) return null
  const s = -o[2] / d[2]
  if (s <= 0) return null
  const lx = o[0] + d[0] * s
  const ly = o[1] + d[1] * s
  const w = applyMat4(b.m4, lx, ly, 0)
  const depth = v3.dot(v3.sub(w, pose.eye), pose.forward)
  const m = marginPx * worldPerPixel(pose, depth)
  const mx = m / Math.max(1e-6, Math.hypot(b.m4[0], b.m4[1], b.m4[2]))
  const my = m / Math.max(1e-6, Math.hypot(b.m4[4], b.m4[5], b.m4[6]))
  return lx >= b.x0 - mx && lx <= b.x1 + mx && ly >= b.y0 - my && ly <= b.y1 + my ? depth : null
}

/** Холст проекта: все слои, выделение и перетаскивание мышью. */
export function Stage({ onPickMedia }: { onPickMedia: () => void }) {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection)
  const hasClips = useEditor((s) => s.clips.length > 0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const compRef = useRef<FrameRenderer | null>(null)
  /** Окно холста: кадр обрезается им, а не панелями */
  const [win, setWin] = useState({ width: 0, height: 0 })
  const free = useEditor((s) => s.space.mode === 'free')
  const view = useEditor((s) => s.stageView)
  const hand = useEditor((s) => s.stageHand)
  const [panning, setPanning] = useState(false)
  const [boxes, setBoxes] = useState<ClipBox[]>([])
  const [viewInfo, setViewInfo] = useState<ViewInfo | null>(null)
  const viewRef = useRef<ViewInfo | null>(null)
  const navDrag = useRef<{ kind: 'orbit' | 'pan' | 'zoom' | 'canvas'; x: number; y: number } | null>(null)
  const [guides, setGuides] = useState({ v: false, h: false })
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)
  const sizeRef = useRef({ W: 1, H: 1, view: { width: 1, height: 1 } })
  const requestRef = useRef<() => void>(() => {})

  useEffect(() => {
    let comp: FrameRenderer
    try {
      comp = new FrameRenderer(canvasRef.current!)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return
    }
    compRef.current = comp
    if (import.meta.env.DEV) Object.assign(window, { __comp: comp })
    const canvas = canvasRef.current!
    // Потеря контекста: браузер вернёт его сам, все текстуры и цели создаются заново
    const onLost = (e: Event) => e.preventDefault()
    const onRestored = () => {
      comp.dispose()
      comp = new FrameRenderer(canvas)
      compRef.current = comp
      if (import.meta.env.DEV) Object.assign(window, { __comp: comp })
      request()
    }
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    let raf = 0
    // Смаз при воспроизведении: сэмплов меньше, только если иначе не держится 60 fps. Пауза и экспорт — всегда полное качество
    let blurMax = MAX_SAMPLES
    let lastAt = 0
    let pace = 0
    const render = () => {
      raf = 0
      const s = useEditor.getState()
      const { W, H } = sizeRef.current
      const at = performance.now()
      if (s.playing && lastAt) {
        pace += (at - lastAt - pace) * 0.1
        if (pace > 19) blurMax = Math.max(32, Math.round(blurMax * 0.8))
        else if (pace < 17.2) blurMax = Math.min(MAX_SAMPLES, Math.round(blurMax * 1.05 + 1))
      } else {
        blurMax = MAX_SAMPLES
        pace = 16.7
      }
      lastAt = at
      const b = comp.render({
        project: s.project,
        clips: s.clips,
        assets: s.assets,
        subjects: s.subjects,
        // Показываем кадры проекта, как в экспорте
        time: renderTime(s.time, s.project.fps || 30),
        W,
        H,
        video: (c) => playback.source(c),
        view: s.space,
        viewSize: sizeRef.current.view,
        grid: s.showGuides,
        blurMax: s.playing ? blurMax : undefined,
      })
      setBoxes(b)
      viewRef.current = comp.view
      setViewInfo(comp.view)
    }
    const request = () => {
      if (!raf) raf = requestAnimationFrame(render)
    }
    requestRef.current = request
    const offFrame = playback.onFrame(request)
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.clips !== prev.clips || s.assets !== prev.assets) playback.syncClips()
      if (s.clips !== prev.clips) {
        void ensureFonts(s.clips).then((loaded) => {
          if (loaded) {
            comp.invalidate()
            request()
          }
        })
      }
      if (
        s.clips !== prev.clips ||
        s.assets !== prev.assets ||
        s.subjects !== prev.subjects ||
        s.project !== prev.project ||
        s.space !== prev.space ||
        s.showGuides !== prev.showGuides ||
        // Тот же кадр проекта рисовать незачем
        frameOf(s.time, s.project.fps) !== frameOf(prev.time, prev.project.fps) ||
        s.maskVersion !== prev.maskVersion
      )
        request()
    })
    const onFonts = () => {
      comp.invalidate()
      request()
    }
    document.fonts.addEventListener('loadingdone', onFonts)
    playback.syncClips()
    request()
    return () => {
      cancelAnimationFrame(raf)
      offFrame()
      unsub()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      document.fonts.removeEventListener('loadingdone', onFonts)
      comp.dispose()
      compRef.current = null
    }
  }, [])

  // Сколько места есть
  useEffect(() => {
    const el = wrapRef.current!
    setStageWindow(el)
    const ro = new ResizeObserver(([entry]) => setWin({ width: entry.contentRect.width, height: entry.contentRect.height }))
    ro.observe(el)
    return () => {
      ro.disconnect()
      setStageWindow(null)
    }
  }, [])

  // Камера — кадр в окне: вписанный или увеличенный. Свободный вид — всё окно в масштабе вписанного кадра: кадр не прыгает, вокруг него видно больше
  const fit = fitScale(win, project)
  const box = frameBox(win, project, view)
  const stage = free ? { w: Math.floor(win.width), h: Math.floor(win.height) } : { w: box.w, h: box.h }
  const stagePos = free ? { left: 0, top: 0 } : { left: box.left, top: box.top }
  /** Окно холста в пикселях проекта */
  const size = free && fit ? { width: stage.w / fit, height: stage.h / fit } : { width: project.width, height: project.height }
  // Настоящие пиксели кадра: выше 100% рендер больше не растёт, а при большом увеличении они видны как есть
  const pixelated = !free && scalePercent(box.scale) >= PIXELATED_FROM

  useEffect(() => {
    useEditor.setState({ stageFit: fit })
  }, [fit])

  // Другой формат — снова вписать
  useEffect(() => {
    useEditor.setState({ stageView: FIT_VIEW })
  }, [project.width, project.height])

  useEffect(() => {
    if (fit) setViewport({ width: Math.floor(win.width) / fit, height: Math.floor(win.height) / fit })
  }, [fit, win.width, win.height])

  useEffect(() => {
    if (!stage.w) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    // Рендер растёт вместе с масштабом, но не выше размера проекта
    const W = Math.min(Math.round(size.width), Math.round(stage.w * dpr))
    const next = { W, H: Math.round((W * size.height) / size.width), view: size }
    const cur = sizeRef.current
    const sameView = cur.view.width === size.width && cur.view.height === size.height
    if (sameView && cur.W === next.W && cur.H === next.H) return
    const apply = () => {
      sizeRef.current = next
      requestRef.current()
    }
    if (!sameView || cur.W <= 1) {
      apply()
      return
    }
    // Пока идёт жест, холст растягивается браузером: цели не пересоздаются на каждый шаг. Остановились — кадр в нужном размере
    const id = setTimeout(apply, ZOOM_SETTLE)
    return () => clearTimeout(id)
    // Размер окна — по значению: объект новый на каждую отрисовку
  }, [stage.w, stage.h, size.width, size.height])

  /** Пиксели проекта на экранный пиксель */
  const unit = stage.w ? size.width / stage.w : 1
  /** Указатель в пикселях проекта */
  const toProject = (e: { clientX: number; clientY: number }) => {
    const r = stageRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * size.width, y: ((e.clientY - r.top) / r.height) * size.height }
  }

  /** Все слои под точкой (пиксели проекта) — сверху вниз. Рамки групп и заблокированные не отвечают. Внутри 3D-сцены — ближайшая. */
  const hits = (x: number, y: number) => {
    const clips = useEditor.getState().clips
    const margin = 6 * unit
    const out: ClipBox[] = []
    let run: { b: ClipBox; depth: number }[] = []
    let runBatch = -2
    const flush = () => {
      run.sort((p, q) => p.depth - q.depth)
      for (const r of run) out.push(r.b)
      run = []
    }
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i]
      if (b.group) continue
      const c = clips.find((k) => k.id === b.id)
      if (!c || effectiveLocked(clips, c)) continue
      if (b.spatial && viewInfo) {
        const depth = spatialHit(b, viewInfo.pose, size, x, y, margin)
        if (depth === null) continue
        if (b.batch !== runBatch) {
          flush()
          runBatch = b.batch
        }
        run.push({ b, depth })
        continue
      }
      flush()
      runBatch = -2
      const p = invertPoint(b.m, x, y)
      if (!p) continue
      // Запас считается в экранных пикселях: по осям слоя с учётом масштаба
      const mx = margin / Math.max(1e-6, Math.hypot(b.m[0], b.m[1]))
      const my = margin / Math.max(1e-6, Math.hypot(b.m[2], b.m[3]))
      if (p[0] >= b.x0 - mx && p[0] <= b.x1 + mx && p[1] >= b.y0 - my && p[1] <= b.y1 + my) out.push(b)
    }
    flush()
    return out
  }

  /** Что поедет: выделенные объекты, без содержимого выделенных групп. */
  const moveItems = (): MoveItem[] => {
    const s = useEditor.getState()
    const f = s.project.fps || 30
    const set = new Set(s.selection)
    const out: MoveItem[] = []
    for (const id of s.selection) {
      const c = s.clips.find((x) => x.id === id)
      if (!c || !c.props.position || effectiveLocked(s.clips, c) || ancestors(s.clips, c).some((a) => set.has(a.id))) continue
      const o = current<Vec3>(c, 'position')
      if (isSpatial(s.clips, c)) {
        const pm = parentMat4(s.clips, c, s.time, f)
        const inv4 = invMat4(pm)
        if (!inv4) continue
        out.push({ id, o, inv: [1, 0, 0, 1, 0, 0], w: [0, 0], spatial: { w3: applyMat4(pm, o[0], o[1], c.is3D ? o[2] : 0), inv: inv4 } })
        continue
      }
      const pw = parentWorld(s.clips, c, s.time, f)
      const inv = invertAffine(pw)
      if (!inv) continue
      out.push({ id, o, inv, w: applyAffine(pw, o[0], o[1]) })
    }
    return out
  }

  const startMove = (e: RPointerEvent) => {
    const { x, y } = toProject(e)
    drag.current = { kind: 'move', items: moveItems(), sx: x, sy: y }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  }

  /** ⌘/Ctrl+клик — слой под текущим, и внутри групп тоже (каждый следующий клик — глубже по стопке). */
  const deepSelect = (e: RPointerEvent) => {
    const { x, y } = toProject(e)
    const list = hits(x, y)
    if (!list.length) return
    const sel = useEditor.getState().selection
    const i = list.findIndex((b) => sel.includes(b.id))
    const next = list[(i + 1) % list.length]
    useEditor.getState().select(next.id)
    startMove(e)
  }

  const pathView = () => {
    const v = viewRef.current
    return v ? { pose: v.pose, project: size, flat: v.flat, through: v.flat ? v.camera?.id : undefined } : undefined
  }

  /** ⌘ + клик по траектории выделенного слоя — новый ключ на этом кадре; анимация не меняется. */
  const pathKeyAt = (e: RPointerEvent) => {
    const s = useEditor.getState()
    const f = s.project.fps || 30
    const paths: PathGeometry[] = []
    for (const id of s.selection) {
      const c = s.clips.find((x) => x.id === id)
      const g = c && buildPath(s.clips, c, f, s.keySelection, pathView())
      if (g) paths.push(g)
    }
    const { x, y } = toProject(e)
    const hit = nearestPathFrame(paths, x, y, 7 * unit)
    if (!hit) return false
    const id = insertKeyOnCurve(hit.clipId, 'position', hit.f)
    if (id) useEditor.setState({ keySelection: new Set([id]) })
    return true
  }

  // Клик по холсту: выбранный слой не перехватывается верхними — его рамка обрабатывает клики сама
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if ((e.metaKey || e.ctrlKey) && pathKeyAt(e)) return
    clearKeySelection()
    if (e.metaKey || e.ctrlKey) return deepSelect(e)
    const { x, y } = toProject(e)
    const top = hits(x, y)[0]
    const s = useEditor.getState()
    if (!top) {
      // Рамка с пустого места; с Shift — добавить к выделенному
      if (!e.shiftKey) s.select(null)
      drag.current = { kind: 'band', x0: x, y0: y, base: e.shiftKey ? s.selection : [], moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    const target = pickLevel(top, s.clips, s.selection)
    if (e.shiftKey) {
      s.toggleSelect(target)
      if (!useEditor.getState().selection.includes(target)) return
    } else if (!s.selection.includes(target)) s.select(target)
    startMove(e)
  }

  const onSelectionDown = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if ((e.metaKey || e.ctrlKey) && pathKeyAt(e)) return
    clearKeySelection()
    if (e.metaKey || e.ctrlKey) return deepSelect(e)
    const { x, y } = toProject(e)
    if (e.shiftKey) {
      const top = hits(x, y)[0]
      const s = useEditor.getState()
      if (top) s.toggleSelect(pickLevel(top, s.clips, s.selection))
      return
    }
    drag.current = { kind: 'press', items: moveItems(), sx: x, sy: y, px: e.clientX, py: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onHandleDown = (e: RPointerEvent<SVGElement>, id: string) => {
    e.stopPropagation()
    if (e.button !== 0) return
    const s = useEditor.getState()
    const clip = s.clips.find((c) => c.id === id)
    if (!clip) return
    // Масштаб идёт вокруг опорной точки: на экране она там, где позиция (с учётом групп и камеры)
    const r = stageRef.current!.getBoundingClientRect()
    const pos = current<Vec3>(clip, 'position')
    const w = boxes.find((b) => b.id === id)?.pivot ?? applyAffine(parentWorld(s.clips, clip, s.time, s.project.fps || 30), pos[0], pos[1])
    const cx = r.left + (w[0] / project.width) * r.width
    const cy = r.top + (w[1] / project.height) * r.height
    drag.current = { kind: 'scale', id, cx, cy, d0: Math.hypot(e.clientX - cx, e.clientY - cy), s0: current(clip, 'scale') }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: RPointerEvent<Element>) => {
    let d = drag.current
    if (!d) return
    if (d.kind === 'press') {
      // Сдвинули больше чем на 3 px — это перетаскивание выбранного слоя
      if (Math.hypot(e.clientX - d.px, e.clientY - d.py) < 3) return
      d = drag.current = { kind: 'move', items: d.items, sx: d.sx, sy: d.sy }
    }
    if (d.kind === 'scale') {
      const k = Math.hypot(e.clientX - d.cx, e.clientY - d.cy) / Math.max(4, d.d0)
      // Не ноль и не бесконечность: иначе слой не поймать мышью
      const big = Math.max(Math.abs(d.s0[0]), Math.abs(d.s0[1]), 1e-6)
      const f = Math.max(0.05 / big, Math.min(8 / big, k))
      const is3D = useEditor.getState().clips.find((c) => c.id === (d as { id: string }).id)?.is3D
      writeProp(d.id, 'scale', [d.s0[0] * f, d.s0[1] * f, is3D ? d.s0[2] * f : d.s0[2]])
      return
    }
    const { x: px, y: py } = toProject(e)
    if (d.kind === 'band') {
      d.moved = true
      const b = { x0: d.x0, y0: d.y0, x1: px, y1: py }
      setBand(b)
      const s = useEditor.getState()
      const x0 = Math.min(b.x0, b.x1)
      const x1 = Math.max(b.x0, b.x1)
      const y0 = Math.min(b.y0, b.y1)
      const y1 = Math.max(b.y0, b.y1)
      const picked = new Set(d.base)
      for (const box of boxes) {
        if (box.group) continue
        const c = s.clips.find((k) => k.id === box.id)
        if (!c || effectiveLocked(s.clips, c)) continue
        const q = boxQuad(box)
        const qx0 = Math.min(...q.map((p) => p[0]))
        const qx1 = Math.max(...q.map((p) => p[0]))
        const qy0 = Math.min(...q.map((p) => p[1]))
        const qy1 = Math.max(...q.map((p) => p[1]))
        if (qx1 >= x0 && qx0 <= x1 && qy1 >= y0 && qy0 <= y1) picked.add(pickLevel(box, s.clips, d.base))
      }
      s.setSelection([...picked])
      return
    }
    if (!d.items.length) return
    // Сдвиг на холсте — в координатах проекта; прилипание к центру — у главного объекта
    let dx = px - d.sx
    let dy = py - d.sy
    const main = d.items[d.items.length - 1]
    const pose = viewRef.current?.pose
    // Прилипание к центру кадра — там, где слой виден в кадре
    if (!free) {
      const at = main.spatial && pose ? toScreen(pose, main.spatial.w3, project) : { x: main.w[0], y: main.w[1] }
      const vx = at.x + dx
      const vy = at.y + dy
      const v = Math.abs(vx - project.width / 2) < Math.min(SNAP * project.width, SNAP_SCREEN * unit)
      const h = Math.abs(vy - project.height / 2) < Math.min(SNAP * project.height, SNAP_SCREEN * unit)
      if (v) dx = project.width / 2 - at.x
      if (h) dy = project.height / 2 - at.y
      setGuides({ v, h })
    }
    for (const it of d.items) {
      if (it.spatial && pose) {
        // В пространстве — в плоскости экрана на глубине слоя: точка под указателем остаётся под указателем
        const a = rayPlane(rayAt(pose, d.sx, d.sy, size), it.spatial.w3, pose.forward)
        const b = rayPlane(rayAt(pose, d.sx + dx, d.sy + dy, size), it.spatial.w3, pose.forward)
        if (!a || !b) continue
        const w = v3.add(it.spatial.w3, v3.sub(b, a))
        const l = applyMat4(it.spatial.inv, w[0], w[1], w[2])
        const c = useEditor.getState().clips.find((x) => x.id === it.id)
        writeProp(it.id, 'position', [l[0], l[1], c?.is3D ? l[2] : it.o[2]])
        continue
      }
      const wx = it.w[0] + dx
      const wy = it.w[1] + dy
      // В координатах родителя: на холсте объект там, где указатель
      const l = applyAffine(it.inv, wx, wy)
      writeProp(it.id, 'position', [l[0], l[1], it.o[2]])
    }
  }

  const onPointerUp = (e: RPointerEvent<Element>) => {
    const d = drag.current
    drag.current = null
    setGuides({ v: false, h: false })
    setBand(null)
    if (d?.kind === 'press') clickTop(e)
  }

  /** Просто клик: выбираем то, что видно сверху под курсором (например, картинку над большим видео). */
  const clickTop = (e: { clientX: number; clientY: number }) => {
    const { x, y } = toProject(e)
    const top = hits(x, y)[0]
    const s = useEditor.getState()
    if (top) s.select(pickLevel(top, s.clips, s.selection))
  }

  /** Двойной клик: на шаг внутрь группы; на тексте — к редактированию; на пустом месте — новый текст. */
  const dive = (e: RMouseEvent) => {
    const { x, y } = toProject(e)
    const top = hits(x, y)[0]
    const s = useEditor.getState()
    if (!top) {
      // Новый текст — только в кадре: со стороны непонятно, куда его ставить
      if (e.target === e.currentTarget && s.space.mode === 'frame') s.addText({}, { position: [x, y, 0] })
      return
    }
    const chain = [...top.path, top.id]
    const main = s.selection[s.selection.length - 1]
    const at = chain.indexOf(main)
    if (at >= 0 && at < chain.length - 1) {
      s.select(chain[at + 1])
      return
    }
    if (at < 0 && chain.length > 1) {
      s.select(chain[Math.min(1, chain.length - 1)])
      return
    }
    const c = s.clips.find((k) => k.id === top.id)
    if (c?.kind === 'text') {
      s.select(c.id)
      requestAnimationFrame(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('aside textarea')
        ta?.focus()
        ta?.select()
      })
    }
  }

  // ---------- навигация по сцене ----------

  const hasObjects = () => useEditor.getState().clips.some(isObject)

  /**
   * ⌥ + тянуть — орбита, ⌥⇧ или средняя кнопка — панорама, ⌥ + правая кнопка — приближение. Опорная точка и путь важнее: у них ⌥ своё.
   * В виде «Камера» средняя кнопка и Пробел + тянуть двигают сам холст; когда ведём камеру, жесты по-прежнему её.
   */
  const onNavDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (!hasObjects()) return
    const s = useEditor.getState()
    if (s.space.mode === 'frame' && !s.driveCamera && (e.button === 1 || (e.button === 0 && s.stageHand))) {
      e.preventDefault()
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      navDrag.current = { kind: 'canvas', x: e.clientX, y: e.clientY }
      markHandUsed()
      setPanning(true)
      return
    }
    if ((e.target as Element).closest('[data-anchor],[data-path-handle],[data-path-key]')) return
    const mid = e.button === 1
    const left = e.button === 0 && e.altKey
    const right = e.button === 2 && e.altKey
    if (!mid && !left && !right) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    navDrag.current = { kind: right ? 'zoom' : mid || e.shiftKey ? 'pan' : 'orbit', x: e.clientX, y: e.clientY }
  }

  const onNavMove = (e: RPointerEvent<HTMLDivElement>) => {
    const n = navDrag.current
    if (!n) return
    e.stopPropagation()
    const dx = e.clientX - n.x
    const dy = e.clientY - n.y
    n.x = e.clientX
    n.y = e.clientY
    if (n.kind === 'canvas') panStage(dx, dy)
    else if (n.kind === 'orbit') navOrbit(dx, dy)
    else if (n.kind === 'pan') navPan(dx * unit, dy * unit)
    else navZoom(Math.exp((dx - dy) * 0.006))
  }

  const onNavUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (!navDrag.current) return
    e.stopPropagation()
    navDrag.current = null
    setPanning(false)
  }

  // Трекпад. Камера: щипок и ⌘ + колесо — масштаб холста к точке под курсором, два пальца — сдвиг, когда кадр больше окна.
  // Свободный вид и «Вести камеру»: два пальца — орбита, Shift — панорама, щипок — приближение
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      // Щипок над холстом не увеличивает страницу
      if (e.ctrlKey || e.metaKey) e.preventDefault()
      if (!hasObjects()) return
      const s = useEditor.getState()
      if (s.space.mode === 'frame' && !s.driveCamera) {
        e.preventDefault()
        const line = e.deltaMode === 1 ? 16 : 1
        // Щипок приходит с ctrl и мелкими шагами, колесо мыши с ⌘ — крупными
        if (e.metaKey) zoomStageAt(Math.exp(-Math.max(-150, Math.min(150, e.deltaY * line)) * 0.003), e.clientX, e.clientY)
        else if (e.ctrlKey) zoomStageAt(Math.exp(-Math.max(-40, Math.min(40, e.deltaY * line)) * 0.01), e.clientX, e.clientY)
        else scrollStage(-e.deltaX * line, -e.deltaY * line)
        return
      }
      e.preventDefault()
      const r = stageRef.current?.getBoundingClientRect()
      const u = 1 / Math.max(1e-6, (r?.height ?? 1) / sizeRef.current.view.height)
      if (e.ctrlKey || e.metaKey) navZoom(Math.exp(-e.deltaY * 0.01))
      else if (e.shiftKey) navPan(-e.deltaX * u, -e.deltaY * u)
      else navOrbit(-e.deltaX, -e.deltaY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const checker = project.background === 'transparent'
  const moveHandlers = { onPointerMove, onPointerUp, onPointerCancel: onPointerUp }
  // Рамки выделенных слоёв — в экранных пикселях холста
  const k = stage.w / size.width
  const frames = selection.flatMap((id) => {
    const b = boxes.find((x) => x.id === id)
    if (!b) return []
    return [{ id, quad: boxQuad(b).map(([x, y]) => [x * k, y * k] as [number, number]) }]
  })
  const single = frames.length === 1 && selection.length === 1 ? frames[0] : null
  const qc = single ? [(single.quad[0][0] + single.quad[2][0]) / 2, (single.quad[0][1] + single.quad[2][1]) / 2] : [0, 0]

  return (
    <div
      ref={wrapRef}
      data-stage-window=""
      // Окно — до краёв основной области: увеличенный кадр занимает всё и обрезается здесь, панели не перекрывает
      className="relative isolate -mx-4 -mt-4 -mb-3 min-h-0 flex-1 overflow-hidden"
      // Клик мимо холста — снять выделение
      onPointerDown={(e) => e.target === e.currentTarget && useEditor.getState().select(null)}
      onPointerDownCapture={onNavDown}
      onPointerMoveCapture={onNavMove}
      onPointerUpCapture={onNavUp}
      onPointerCancelCapture={onNavUp}
      onPointerEnter={() => setStageHover(true)}
      onPointerLeave={() => setStageHover(false)}
      onContextMenu={(e) => e.altKey && e.preventDefault()}
    >
      <div ref={stageRef} className="absolute" style={{ left: stagePos.left, top: stagePos.top, width: stage.w, height: stage.h }}>
        <div className="absolute inset-0 overflow-hidden" style={{ background: checker ? 'repeating-conic-gradient(#2b2b33 0 25%, #1d1d24 0 50%) 0 0 / 20px 20px' : '#000' }}>
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" style={{ imageRendering: pixelated ? 'pixelated' : undefined }} />
        </div>
        <div data-stage-input="" className="absolute inset-0 touch-none select-none" onPointerDown={onPointerDown} onDoubleClick={dive} {...moveHandlers}>
          {guides.v && <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-accent/70" />}
          {guides.h && <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-accent/70" />}
        </div>
        {/* В других видах холст — это окно в сцену: значки не вылезают на панели */}
        <div className={cx('pointer-events-none absolute inset-0', free && 'overflow-hidden')}>
        {frames.length > 0 && (
          // Рамка выбранного слоя — поверх всего и не обрезается краями холста.
          // Перетаскивание внутри неё всегда двигает выбранный слой, даже если сверху лежат другие.
          <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width={stage.w} height={stage.h}>
            {frames.map((f) => (
              <polygon
                key={f.id}
                data-selection-frame={f.id}
                points={f.quad.map((p) => p.join(',')).join(' ')}
                fill="transparent"
                stroke="var(--color-accent)"
                strokeWidth={1.5}
                pointerEvents="all"
                className="cursor-move"
                onPointerDown={onSelectionDown}
                onDoubleClick={dive}
                {...moveHandlers}
              >
                <title>Тяни — двигать выбранный слой · клик — выбрать верхний под курсором · уголки — размер · ⌘+клик — слой под ним · двойной клик — внутрь группы</title>
              </polygon>
            ))}
            {/* Уголки — размер. Со стороны размер не задают: для этого панель и строка свойства */}
            {single &&
              !free &&
              single.quad.map(([x, y], i) => (
                <rect
                  key={i}
                  data-selection-handle={i}
                  x={x - 6}
                  y={y - 6}
                  width={12}
                  height={12}
                  rx={2}
                  fill="#fff"
                  stroke="var(--color-accent)"
                  pointerEvents="all"
                  style={{ cursor: cornerCursor(qc[0], qc[1], x, y) }}
                  onPointerDown={(e) => onHandleDown(e, single.id)}
                  {...moveHandlers}
                />
              ))}
          </svg>
        )}
        <MotionOverlay boxes={boxes} k={k} unit={unit} toProject={toProject} pass={{ down: onSelectionDown, move: onPointerMove, up: onPointerUp, click: clickTop, dive }} view={viewInfo ? { pose: viewInfo.pose, project: size, flat: viewInfo.flat, through: viewInfo.flat ? viewInfo.camera?.id : undefined } : null} />
        {viewInfo && <SceneOverlay view={viewInfo} k={k} width={stage.w} height={stage.h} toProject={toProject} />}
        {/* В виде «Камера» — обычная рамка, как в монтажках. Стрелки и кольца — со стороны */}
        {viewInfo && free && <Gizmo pose={viewInfo.pose} k={k} unit={unit} size={size} toProject={toProject} pass={{ down: onSelectionDown, move: onPointerMove, up: onPointerUp, click: clickTop, dive }} />}
        </div>
        {band && (
          <div
            className="pointer-events-none absolute border border-white/70 bg-white/10"
            style={{ left: Math.min(band.x0, band.x1) * k, top: Math.min(band.y0, band.y1) * k, width: Math.abs(band.x1 - band.x0) * k, height: Math.abs(band.y1 - band.y0) * k }}
          />
        )}
        {!hasClips && (
          <button
            type="button"
            onClick={onPickMedia}
            className="group absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent transition-transform group-hover:scale-105">
              <Upload size={24} />
            </div>
            <div className="text-[15px] font-semibold">Перетащи видео или картинки</div>
            <div className="text-[12px] text-muted">или нажми, чтобы выбрать файлы · каждый файл станет слоем</div>
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-dim">
              <Film size={12} /> Холст {project.width}×{project.height}
            </div>
          </button>
        )}
        {error && <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-accent">{error}</div>}
      </div>
      {(hand || panning) && !free && <div data-stage-hand="" className={cx('absolute inset-0 z-20 touch-none', panning ? 'cursor-grabbing' : 'cursor-grab')} />}
    </div>
  )
}
