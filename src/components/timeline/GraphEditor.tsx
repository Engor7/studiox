/// Редактор кривых: заменяет дорожки, ось времени и колонка свойств те же. Графики значения и скорости,
/// ручки Безье на выделенных ключах, несколько свойств сразу. Кривые и значки — на canvas, попадание считается в JS.
import { hasBehaviors } from '../../lib/behaviors'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { ScanLine } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { isCurved, keyTime, keysMix, withProp } from '../../lib/anim'
import { MIN_INFLUENCE, deltaOf, dimsOf, moveHandle, toggleSmooth, type HandleSide } from '../../lib/curves'
import { asHandles, easeSlope, evalEase } from '../../lib/ease'
import {
  buildScales,
  buildScene,
  curveValue,
  curveAt,
  frameOfX,
  graphData,
  hitCurve,
  hitScene,
  keySpeeds,
  valueOfY,
  windowX,
  xOfFrame,
  yOf,
  yTicks,
  type GraphCurve,
  type GraphScale,
  type GraphScales,
  type GraphScene,
  type GraphView,
  type KeyPoint,
} from '../../lib/graph'
import { globalFrame, graphFocusOf, insertKeyOnCurve, linkScale, moveKeys, setGraphFocus } from '../../lib/keys'
import { matchingPropPath, matchingSelectedKeys } from '../../lib/selection'
import { formatNumber, propDef, speedUnit } from '../../lib/props'
import { formatTC, frameStart } from '../../lib/timecode'
import type { Clip, Value, Vec3 } from '../../lib/types'
import { Segmented, cx } from '../ui/controls'
import { shapePath } from './KeyLayer'
import { themeColor, useTheme } from '../../lib/theme'
import { keyMenu, type MenuItem } from './menus'
import { T_PAD } from './layout'

/** Поля графика. Сверху легенда и кнопки: при нескольких рядах легенды поле растёт */
const TOP_MIN = 36
const BOTTOM = 12
const KEY_R = 5
const HANDLE_R = 3.5

type Drag =
  | {
      kind: 'keys'
      cx0: number
      cy0: number
      /** Снимок клипов: каждый шаг считается от него */
      base: Clip[]
      ids: ReadonlySet<string>
      grabF: number
      grabT: number
      keyId: string
      curve: GraphCurve
      moved: boolean
      /** Клик без движения по одному из выделенных: оставить только его */
      onClick: (() => void) | null
    }
  | { kind: 'handle'; base: Clip[]; clipId: string; path: string; i: number; side: HandleSide; curve: GraphCurve; y0: number }
  | { kind: 'band'; x0: number; y0: number; base: ReadonlySet<string>; moved: boolean }

const st = () => useEditor.getState()

const clampTo = (v: number, min?: number, max?: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))

/** Сдвинуть значения выделенных ключей. Схваченная координата — у всех, у числа — само значение. */
function shiftValues(clips: Clip[], ids: ReadonlySet<string>, grabbed: GraphCurve, dy: number, scales: GraphScales, view: GraphView) {
  const h = (view.H - view.top - view.bottom) * view.zoom
  return clips.map((c) => {
    let props: Clip['props'] | null = null
    for (const path in c.props) {
      const p = c.props[path]
      const same = matchingPropPath(grabbed.prop.clip, c, grabbed.prop.path) === path
      const sc = scales.byProp.get(same ? grabbed.prop.id : `${c.id}:${path}`)
      if (!sc || !p.keys.some((k) => ids.has(k.id))) continue
      const d = propDef(path, c.kind)
      const dv = (-dy / h) * (sc.hi - sc.lo)
      const dims = dimsOf(c, path)
      const comps = grabbed.comps.length ? grabbed.comps.filter((i) => i < dims) : Array.from({ length: dims }, (_, i) => i)
      const min = d?.type === 'color' ? 0 : d?.min
      const max = d?.type === 'color' ? 1 : d?.max
      const keys = p.keys.map((k) => {
        if (!ids.has(k.id)) return k
        if (typeof k.v === 'number') return { ...k, v: clampTo(k.v + dv, min, max) }
        const v = k.v as number[]
        if (path === 'scale' && c.scaleLock && comps.length === 1) return { ...k, v: linkScale(v as Vec3, comps[0], clampTo(v[comps[0]] + dv, min, max)) }
        const out = [...v]
        for (const i of comps) out[i] = clampTo(v[i] + dv, min, max)
        return { ...k, v: out as Value }
      })
      props ??= { ...c.props }
      props[path] = { ...p, keys }
    }
    return props ? { ...c, props } : c
  })
}

/** Путь кривой на экране. Безье рисуется кривой, точные функции и скорость — точками по экрану. */
function traceCurve(ctx: CanvasRenderingContext2D, curve: GraphCurve, sc: GraphScale, view: GraphView, mode: 'value' | 'speed', fps: number) {
  const { clip, path } = curve.prop
  const keys = clip.props[path].keys
  ctx.beginPath()
  if (!keys.length) {
    const [a, b] = windowX(clip, fps, view)
    const y = yOf(sc, mode === 'value' ? curveValue(clip.props[path].v, curve.comps) : 0, view)
    ctx.moveTo(a, y)
    ctx.lineTo(b, y)
    return
  }
  const X = (f: number) => xOfFrame(clip, f, fps, view)
  const Y = (v: number) => yOf(sc, v, view)
  const [xa, xb] = windowX(clip, fps, view)
  const val = (v: Value) => curveValue(v, curve.comps)
  const first = keys[0]
  const last = keys[keys.length - 1]
  const delta = deltaOf(clip, path)
  const sample = (xA: number, xB: number, fn: (q: number) => number) => {
    const span = xB - xA
    const q0 = Math.max(0, (-20 - xA) / span)
    const q1 = Math.min(1, (view.W + 20 - xA) / span)
    const n = Math.min(1600, Math.max(8, Math.ceil(((q1 - q0) * span) / 1.5)))
    for (let j = 0; j <= n; j++) {
      const q = q0 + ((q1 - q0) * j) / n
      ctx.lineTo(xA + q * span, Y(fn(q)))
    }
  }
  const startV = mode === 'value' ? val(first.v) : 0
  ctx.moveTo(Math.min(xa, X(first.f)), Y(startV))
  ctx.lineTo(X(first.f), Y(startV))
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    const xA = X(a.f)
    const xB = X(b.f)
    if (xB < -50 || xA > view.W + 50) {
      ctx.moveTo(xB, Y(mode === 'value' ? val(b.v) : 0))
      continue
    }
    const T = b.f - a.f
    const e = a.ease
    if (mode === 'value') {
      const va = val(a.v)
      const vb = val(b.v)
      const d = vb - va
      if (e.kind === 'hold') {
        ctx.lineTo(xB, Y(va))
        ctx.lineTo(xB, Y(vb))
      } else if (isCurved(a, b)) sample(xA, xB, (q) => val(keysMix(a, b, evalEase(e, q))))
      else if (e.kind === 'linear') ctx.lineTo(xB, Y(vb))
      else if (e.kind === 'bezier') ctx.bezierCurveTo(X(a.f + e.x1 * T), Y(va + e.y1 * d), X(a.f + e.x2 * T), Y(va + e.y2 * d), xB, Y(vb))
      else sample(xA, xB, (q) => va + d * evalEase(e, q))
    } else {
      const avg = delta(a, b) / (T / fps)
      if (e.kind === 'hold') {
        ctx.lineTo(xA, Y(0))
        ctx.lineTo(xB, Y(0))
      } else if (e.kind === 'linear') {
        ctx.lineTo(xA, Y(avg))
        ctx.lineTo(xB, Y(avg))
      } else sample(xA, xB, (q) => avg * easeSlope(e, q))
    }
  }
  const endV = mode === 'value' ? val(last.v) : 0
  ctx.lineTo(X(last.f), Y(endV))
  ctx.lineTo(Math.max(xb, X(last.f)), Y(endV))
}

export function GraphEditor({
  pps,
  scrollX,
  viewW,
  height,
  ticks,
  duration,
  onMenu,
  onPopover,
  onHint,
  onEdge,
}: {
  pps: number
  scrollX: number
  viewW: number
  height: number
  /** Деления времени, как на линейке: x от начала дорожек */
  ticks: { x: number; major: boolean }[]
  duration: number
  onMenu: (m: { x: number; y: number; items: MenuItem[] } | null) => void
  onPopover: (ids: string[], x: number, y: number) => void
  onHint: (h: { x: number; y: number; text: string } | null) => void
  onEdge: (clientX: number) => void
}) {
  const data = useEditor(graphData)
  const keySelection = useEditor((s) => s.keySelection)
  const mode = useEditor((s) => s.graphMode)
  const fps = useEditor((s) => s.project.fps) || 30
  const anySelected = useEditor((s) => s.selection.length > 0)
  const focus = useEditor(graphFocusOf)
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const legendRef = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(TOP_MIN)
  // Сетка — светлыми линиями по тёмному или тёмными по светлому; смена темы перерисовывает холст
  const ink = useTheme((s) => s.theme) === 'light' ? '0,0,0' : '255,255,255'
  const [yView, setYView] = useState({ zoom: 1, pan: 0 })
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [, redraw] = useState(0)
  const drag = useRef<Drag | null>(null)
  /** Шкалы на время перетаскивания: график не прыгает под мышью */
  const frozen = useRef<GraphScales | null>(null)
  const lastHint = useRef('')

  const yViewRef = useRef(yView)
  yViewRef.current = yView
  const viewRef = useRef({ top })
  viewRef.current.top = top
  const curvesKey = `${mode}|${data.curves.map((c) => c.id).join()}`
  useEffect(() => setYView({ zoom: 1, pan: 0 }), [curvesKey])

  const scales = frozen.current ?? buildScales(data.curves, mode, fps)
  const view: GraphView = { x0: T_PAD - scrollX, pps, W: viewW, H: height, top, bottom: BOTTOM, zoom: yView.zoom, pan: yView.pan }
  const clips = useEditor((s) => s.clips)
  const scene: GraphScene = buildScene(data.curves, scales, view, mode, fps, keySelection, clips)
  const sceneRef = useRef(scene)
  sceneRef.current = scene
  if (import.meta.env.DEV) (window as unknown as { __graphView: unknown }).__graphView = { scene, view, scales }

  // ---------- рисование ----------
  useLayoutEffect(() => {
    const need = Math.max(TOP_MIN, (legendRef.current?.offsetHeight ?? 0) + 14)
    if (need !== top) setTop(need)
    const cv = canvasRef.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = Math.max(1, Math.round(viewW * dpr))
    const H = Math.max(1, Math.round(height * dpr))
    if (cv.width !== W) cv.width = W
    if (cv.height !== H) cv.height = H
    const ctx = cv.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, viewW, height)
    // За концом ролика — как на линейке
    const xEnd = view.x0 + duration * pps
    if (xEnd < viewW) {
      ctx.fillStyle = ink === '0,0,0' ? 'rgba(0,0,0,0.06)' : 'rgba(0,0,0,0.3)'
      ctx.fillRect(Math.max(0, xEnd), 0, viewW - Math.max(0, xEnd), height)
    }
    // Окна объектов: где значения действуют
    const seen = new Set<string>()
    for (const c of data.curves) {
      const clip = c.prop.clip
      if (seen.has(clip.id)) continue
      seen.add(clip.id)
      const [xa, xb] = windowX(clip, fps, view)
      const a = Math.max(0, xa)
      const b = Math.min(viewW, xb)
      if (b <= a) continue
      ctx.fillStyle = clip.color
      ctx.globalAlpha = 0.045
      ctx.fillRect(a, 0, b - a, height)
      ctx.globalAlpha = 0.28
      if (xa >= 0) ctx.fillRect(xa, 0, 1, height)
      if (xb <= viewW) ctx.fillRect(xb - 1, 0, 1, height)
      ctx.globalAlpha = 1
    }
    // Сетка времени — те же деления, что на линейке
    for (const t of ticks) {
      if (!t.major) continue
      const x = Math.round(t.x - scrollX) + 0.5
      if (x < 0 || x > viewW) continue
      ctx.fillStyle = `rgba(${ink},0.045)`
      ctx.fillRect(x - 0.5, 0, 1, height)
    }
    // Сетка значений: у общей шкалы — с подписями
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textBaseline = 'bottom'
    // Подписи справа: слева стоят первые ключи, а за концом ролика обычно пусто
    ctx.textAlign = 'right'
    if (scales.shared) {
      for (const t of yTicks(scales.shared, view)) {
        const y = Math.round(yOf(scales.shared, t.v, view)) + 0.5
        ctx.fillStyle = t.v === 0 ? `rgba(${ink},0.14)` : `rgba(${ink},0.045)`
        ctx.fillRect(0, y - 0.5, viewW, 1)
        ctx.fillStyle = 'rgba(160,160,178,0.85)'
        ctx.fillText(t.label, viewW - 6, y - 1)
      }
    } else if (data.curves.length) {
      const rows = 4
      ctx.fillStyle = `rgba(${ink},0.045)`
      for (let i = 0; i <= rows; i++) ctx.fillRect(0, Math.round(top + ((height - top - BOTTOM) * i) / rows), viewW, 1)
    }
    // Кривые — в окне своего объекта
    for (const c of data.curves) {
      const sc = scales.byProp.get(c.prop.id)
      if (!sc) continue
      const [xa, xb] = windowX(c.prop.clip, fps, view)
      ctx.save()
      ctx.beginPath()
      ctx.rect(xa, 0, xb - xa, height)
      ctx.clip()
      const behavior = hasBehaviors(c.prop.clip.props[c.prop.path])
      ctx.globalAlpha = behavior ? 0.25 : 1
      traceCurve(ctx, c, sc, view, mode, fps)
      ctx.strokeStyle = c.color
      ctx.lineWidth = 1.5
      ctx.lineJoin = 'round'
      ctx.stroke()
      if (behavior) {
        ctx.globalAlpha = 1
        ctx.beginPath()
        const a = Math.max(0, xa), b = Math.min(viewW, xb)
        const n = Math.max(1, Math.ceil((b - a) / 1.5))
        for (let i = 0; i <= n; i++) {
          const x = a + (b - a) * i / n
          const y = yOf(sc, curveAt(c, frameOfX(c.prop.clip, x, fps, view), mode, fps), view)
          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }
        ctx.stroke()
      }
      ctx.restore()
    }
    // Ручки выделенных ключей
    for (const h of scene.handles) {
      ctx.strokeStyle = h.curve.color
      ctx.globalAlpha = 0.65
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(h.ox, h.oy)
      ctx.lineTo(h.x, h.y)
      ctx.stroke()
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.arc(h.x, h.y, HANDLE_R, 0, Math.PI * 2)
      ctx.fillStyle = themeColor('panel')
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
    // Ключи: цвет — чей ключ, форма — тип, выделение — обводка. Частые ключи мельче: не закрывают кривую
    const spans = new Map<string, { a: number; b: number; n: number }>()
    for (const k of scene.keys) {
      const s = spans.get(k.curve.id)
      if (s) {
        s.b = k.x
        s.n++
      } else spans.set(k.curve.id, { a: k.x, b: k.x, n: 1 })
    }
    const radius = (k: KeyPoint) => {
      const s = spans.get(k.curve.id)!
      const gap = s.n > 1 ? (s.b - s.a) / (s.n - 1) : Infinity
      return gap < 7 ? 2.5 : gap < 13 ? 3.5 : KEY_R
    }
    for (const k of scene.keys) if (!k.selected) drawKey(ctx, k, dpr, radius(k))
    for (const k of scene.keys) if (k.selected) drawKey(ctx, k, dpr, Math.max(3.5, radius(k)))
  })

  // ---------- мышь ----------
  const local = (e: { clientX: number; clientY: number }) => {
    const r = rootRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const tip = (e: { clientX: number; clientY: number }, text: string) => {
    lastHint.current = text
    onHint(text ? { x: e.clientX, y: e.clientY, text } : null)
  }

  const fmt = (c: GraphCurve, v: number) => {
    const sc = scales.byProp.get(c.prop.id)
    return sc ? `${formatNumber(v * sc.mul, Math.min(sc.digits, 2))}${sc.unit}` : ''
  }

  const curveName = (c: GraphCurve) => `${c.prop.label}${c.axis ? ` ${c.axis}` : ''}`

  const keyHint = (k: KeyPoint) => {
    const { clip, path } = k.curve.prop
    const v = mode === 'value' ? curveValue(k.key.v, k.curve.comps) : keySpeeds(clip, path, clip.props[path].keys, k.i, fps).out
    return `${curveName(k.curve)}: ${fmt(k.curve, v)} · ${formatTC(keyTime(clip, k.key.f, fps), fps)}`
  }

  const beginKey = (k: KeyPoint, e: RPointerEvent, clipsNow: Clip[]) => {
    const s = st()
    let ids = s.keySelection
    let onClick: (() => void) | null = null
    if (e.shiftKey) {
      const next = new Set(ids)
      if (next.has(k.key.id)) next.delete(k.key.id)
      else next.add(k.key.id)
      ids = next
      useEditor.setState({ keySelection: next })
      if (!next.has(k.key.id)) return
    } else if (ids.has(k.key.id)) {
      onClick = () => useEditor.setState({ keySelection: new Set([k.key.id]) })
    } else {
      ids = new Set([k.key.id])
      useEditor.setState({ keySelection: ids })
    }
    const clip = k.curve.prop.clip
    ids = matchingSelectedKeys(clipsNow, ids, s.selection, fps)
    drag.current = { kind: 'keys', cx0: e.clientX, cy0: e.clientY, base: clipsNow, ids, grabF: globalFrame(clip, k.key.f, fps), grabT: keyTime(clip, k.key.f, fps), keyId: k.key.id, curve: k.curve, moved: false, onClick }
  }

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    onMenu(null)
    if (e.button !== 0) return
    const { x, y } = local(e)
    const hit = hitScene(sceneRef.current, x, y)
    e.currentTarget.setPointerCapture(e.pointerId)
    frozen.current = scales
    const s = st()
    if (hit?.handle) {
      const h = hit.handle
      const { clip, path } = h.curve.prop
      let base = s.clips
      // ⌥ на ручке связывает ручки ключа через скорость или разрывает связь
      if (e.altKey) {
        const keys = toggleSmooth(clip.props[path].keys, h.i, h.side, deltaOf(clip, path))
        base = s.clips.map((c) => (c.id === clip.id ? withProp(c, path, { ...c.props[path], keys }) : c))
        useEditor.setState({ clips: base })
      }
      drag.current = { kind: 'handle', base, clipId: clip.id, path, i: h.i, side: h.side, curve: h.curve, y0: y }
      return
    }
    if (hit?.key) {
      beginKey(hit.key, e, s.clips)
      return
    }
    if (e.metaKey || e.ctrlKey) {
      // ⌘ + клик по кривой — новый ключ; анимация не меняется
      const c = hitCurve(data.curves, scales, view, mode, fps, x, y)
      const id = c && insertKeyOnCurve(c.curve.prop.clip.id, c.curve.prop.path, c.f)
      if (c && id) {
        const after = st().clips
        const clip = after.find((k) => k.id === c.curve.prop.clip.id)!
        const key = clip.props[c.curve.prop.path].keys.find((k) => k.id === id)!
        useEditor.setState({ keySelection: new Set([id]) })
        drag.current = { kind: 'keys', cx0: e.clientX, cy0: e.clientY, base: after, ids: new Set([id]), grabF: globalFrame(clip, key.f, fps), grabT: keyTime(clip, key.f, fps), keyId: id, curve: c.curve, moved: false, onClick: null }
      }
      return
    }
    drag.current = { kind: 'band', x0: x, y0: y, base: e.shiftKey ? s.keySelection : new Set(), moved: false }
  }

  const onKeysMove = (d: Extract<Drag, { kind: 'keys' }>, e: RPointerEvent) => {
    const dx = e.clientX - d.cx0
    const dy = e.clientY - d.cy0
    if (!d.moved && Math.hypot(dx, dy) < 3) return
    d.moved = true
    const s = st()
    // Shift — только по большей оси
    const timeMain = Math.abs(dx) >= Math.abs(dy)
    const useTime = !e.shiftKey || timeMain
    const useValue = mode === 'value' && (!e.shiftKey || !timeMain)
    let out = d.base
    let delta = 0
    if (useTime) {
      let t = d.grabT + dx / pps
      if (s.snapping && Math.abs(t - frameStart(s.time, fps)) * pps < 8) t = frameStart(s.time, fps)
      const r = moveKeys(d.base, d.ids, Math.round(t * fps) - d.grabF, fps)
      out = r.clips
      delta = r.delta
    }
    if (useValue && dy) out = shiftValues(out, d.ids, d.curve, dy, scales, view)
    useEditor.setState({ clips: out, keySelection: d.ids })
    const clip = out.find((c) => c.id === d.curve.prop.clip.id)
    const key = clip?.props[d.curve.prop.path].keys.find((k) => k.id === d.keyId)
    if (key) tip(e, `${mode === 'value' ? `${curveName(d.curve)}: ${fmt(d.curve, curveValue(key.v, d.curve.comps))} · ` : ''}${formatTC((d.grabF + delta) / fps, fps)}`)
    if (useTime) onEdge(e.clientX)
  }

  const onHandleMove = (d: Extract<Drag, { kind: 'handle' }>, e: RPointerEvent) => {
    const { x, y } = local(e)
    const clip = d.base.find((c) => c.id === d.clipId)
    const sc = scales.byProp.get(d.curve.prop.id)
    if (!clip || !sc) return
    const keys = clip.props[d.path].keys
    const a = keys[d.side === 'out' ? d.i : d.i - 1]
    const b = keys[d.side === 'out' ? d.i + 1 : d.i]
    const T = b.f - a.f
    const h = asHandles(a.ease)
    const raw = (frameOfX(clip, x, fps, view) - a.f) / T
    const fx = d.side === 'out' ? Math.min(1, Math.max(MIN_INFLUENCE, raw)) : Math.min(1 - MIN_INFLUENCE, Math.max(0, raw))
    let fy = d.side === 'out' ? h.y1 : h.y2
    // Shift — только влияние: ручка идёт по горизонтали
    const py = e.shiftKey ? d.y0 : y
    const delta = deltaOf(clip, d.path)
    if (mode === 'value') {
      const va = curveValue(a.v, d.curve.comps)
      const dv = curveValue(b.v, d.curve.comps) - va
      if (dv) fy = (valueOfY(sc, py, view) - va) / dv
    } else {
      const D = delta(a, b)
      if (D) {
        const speed = (valueOfY(sc, py, view) * T) / fps / D
        fy = d.side === 'out' ? speed * fx : 1 - speed * (1 - fx)
      }
    }
    const next = moveHandle(keys, d.i, d.side, fx, fy, delta)
    useEditor.setState({ clips: d.base.map((c) => (c.id === d.clipId ? withProp(c, d.path, { ...c.props[d.path], keys: next }) : c)) })
    const influence = d.side === 'out' ? fx : 1 - fx
    const speedNow = (delta(a, b) / (T / fps)) * (d.side === 'out' ? fy / fx : (1 - fy) / (1 - fx))
    tip(e, `Влияние ${formatNumber(influence * 100, 1)}% · скорость ${formatNumber(speedNow * sc.mul, 1)}${speedUnit(d.curve.prop.def)}`)
  }

  const onBandMove = (d: Extract<Drag, { kind: 'band' }>, e: RPointerEvent) => {
    const { x, y } = local(e)
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 3) return
    d.moved = true
    setBand({ x0: d.x0, y0: d.y0, x1: x, y1: y })
    const [ax, bx] = [Math.min(d.x0, x), Math.max(d.x0, x)]
    const [ay, by] = [Math.min(d.y0, y), Math.max(d.y0, y)]
    const next = new Set(d.base)
    for (const k of sceneRef.current.keys) if (!k.locked && k.x >= ax && k.x <= bx && k.y >= ay && k.y <= by) next.add(k.key.id)
    useEditor.setState({ keySelection: next })
  }

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    const d = drag.current
    if (d?.kind === 'keys') return onKeysMove(d, e)
    if (d?.kind === 'handle') return onHandleMove(d, e)
    if (d?.kind === 'band') return onBandMove(d, e)
    const { x, y } = local(e)
    const hit = hitScene(sceneRef.current, x, y)
    e.currentTarget.style.cursor = hit?.handle ? 'grab' : hit?.key ? 'move' : (e.metaKey || e.ctrlKey) && hitCurve(data.curves, scales, view, mode, fps, x, y) ? 'copy' : 'default'
    const text = hit?.key ? keyHint(hit.key) : hit?.handle ? 'Ручка: тянуть · ⌥ — связать или разорвать · Shift — только влияние' : ''
    if (text !== lastHint.current) tip(e, text)
  }

  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    const d = drag.current
    drag.current = null
    frozen.current = null
    tip(e, '')
    setBand(null)
    if (d?.kind === 'keys' && !d.moved) d.onClick?.()
    if (d?.kind === 'band' && !d.moved && !e.shiftKey) useEditor.setState({ keySelection: new Set() })
    redraw((n) => n + 1)
  }

  const onContext = (e: RMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const { x, y } = local(e)
    const hit = hitScene(sceneRef.current, x, y)
    if (!hit?.key) return
    if (!st().keySelection.has(hit.key.key.id)) useEditor.setState({ keySelection: new Set([hit.key.key.id]) })
    onMenu({ x: e.clientX, y: e.clientY, items: keyMenu() })
  }

  const onDouble = (e: RMouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    const { x, y } = local(e)
    const hit = hitScene(sceneRef.current, x, y)
    if (hit?.key) onPopover([hit.key.key.id], e.clientX, e.clientY)
    else setYView({ zoom: 1, pan: 0 })
  }

  // ⌥ + колесо — масштаб значений вокруг курсора; колесо при увеличении — сдвиг. ⌘ + колесо — время, как на дорожках
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      const r = el.getBoundingClientRect()
      const graphTop = viewRef.current.top
      const h = el.clientHeight - graphTop - BOTTOM
      if (e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        const m = 1 - (e.clientY - r.top - graphTop) / h
        setYView((v) => {
          const zoom = Math.min(200, Math.max(0.2, v.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.012)))
          // Точка под курсором остаётся на месте
          const n = (m - 0.5) / v.zoom + 0.5 + v.pan
          return { zoom, pan: n - 0.5 - (m - 0.5) / zoom }
        })
        return
      }
      // Просто колесо сдвигает значения, только если они увеличены; иначе листает колонку свойств
      const cur = yViewRef.current
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || (cur.zoom === 1 && cur.pan === 0)) return
      e.preventDefault()
      setYView((v) => ({ ...v, pan: v.pan - e.deltaY / h / v.zoom }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const toggleChip = (id: string, add: boolean) => {
    const cur = focus ?? []
    if (add) setGraphFocus(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])
    else setGraphFocus(cur.length === 1 && cur[0] === id ? null : [id])
  }

  const fitted = yView.zoom === 1 && yView.pan === 0
  return (
    <div
      ref={rootRef}
      data-graph=""
      className="relative touch-none overflow-hidden bg-field/40 select-none"
      style={{ width: viewW, height }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => {
        if (drag.current || !lastHint.current) return
        lastHint.current = ''
        onHint(null)
      }}
      onContextMenu={onContext}
      onDoubleClick={onDouble}
    >
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0" style={{ width: viewW, height }} />
      {data.curves.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-8 text-center text-[12px] text-dim">
          {anySelected ? 'У выделенного объекта нет ключей: включи секундомер у свойства или добавь пресет анимации' : 'Выдели объект с анимацией или клик по названию свойства — здесь появятся его графики'}
        </div>
      )}
      {/* Легенда: что на графике. Клик — только это свойство, Shift — добавить или убрать */}
      <div ref={legendRef} className="pointer-events-none absolute inset-x-1.5 top-1.5 flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1">
          {data.props.map((p) => {
            const on = data.shown.has(p.id)
            const list = data.curves.filter((c) => c.prop.id === p.id)
            return (
              <button
                key={p.id}
                type="button"
                data-chip={p.id}
                title="Клик — только это свойство, ещё раз — все · Shift — добавить или убрать"
                className={cx(
                  'pointer-events-auto flex h-[20px] items-center gap-1 bg-panel/85 px-1.5 text-[10.5px] whitespace-nowrap ring-1 backdrop-blur-sm transition-colors',
                  on ? 'text-fg/90 ring-line-strong' : 'text-dim ring-line hover:text-fg',
                )}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => toggleChip(p.id, e.shiftKey)}
              >
                {on && list.some((c) => c.axis)
                  ? list.map((c) => (
                      <span key={c.id} className="font-mono font-semibold" style={{ color: c.color }}>
                        {c.axis}
                      </span>
                    ))
                  : <span className="h-[7px] w-[7px]" style={{ background: on ? list[0]?.color : 'var(--color-line-strong)' }} />}
                <span>{p.label}</span>
              </button>
            )
          })}
        </div>
        {/* Кнопки не берут фокус: Пробел дальше — воспроизведение */}
        <div className="pointer-events-auto flex shrink-0 items-center gap-1" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
          <button
            type="button"
            title="Вписать графики по высоте. ⌥ + колесо — масштаб значений, двойной клик по пустому месту — вписать"
            disabled={fitted}
            className="flex h-[26px] w-[26px] items-center justify-center bg-panel/85 text-muted ring-1 ring-line transition-colors enabled:hover:text-fg disabled:opacity-40"
            onClick={() => setYView({ zoom: 1, pan: 0 })}
          >
            <ScanLine size={13} />
          </button>
          <div className="w-[158px]">
            <Segmented
              size="sm"
              value={mode}
              onChange={(graphMode) => useEditor.setState({ graphMode })}
              options={[
                { value: 'value', label: 'Значение', title: 'График значения' },
                { value: 'speed', label: 'Скорость', title: 'График скорости: ручки задают скорость и влияние' },
              ]}
            />
          </div>
        </div>
      </div>
      {band && (
        <div
          data-selection-band="" className="pointer-events-none absolute z-30 border border-white/70 bg-white/10 light:border-accent light:bg-accent-soft"
          style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }}
        />
      )}
    </div>
  )
}

function drawKey(ctx: CanvasRenderingContext2D, k: KeyPoint, dpr: number, r: number) {
  const x = Math.round(k.x * dpr) / dpr
  const y = Math.round(k.y * dpr) / dpr
  ctx.globalAlpha = k.dim ? 0.45 : 1
  shapePath(ctx, k.shape, x, y, r)
  ctx.fillStyle = k.curve.prop.clip.color
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.lineJoin = 'round'
  ctx.strokeStyle = k.selected ? '#ffffff' : 'rgba(0,0,0,0.75)'
  ctx.lineWidth = k.selected ? 1.6 : 1
  ctx.stroke()
}
