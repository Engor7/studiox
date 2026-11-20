/// Перо на холсте: точки и ручки контура из кривых Безье. Общий для маски и линии: о слое знает только через перевод координат.
/// Рисуя: клик — точка, тяни — ручки, ⌥ — только выходная ручка, клик по первой точке замыкает, Enter или Esc — закончить.
/// Правка: тяни точку (⇧ — несколько), тяни ручку (⌥ — отдельно от второй), клик по линии — новая точка, ⌥+клик по точке — без ручек, Delete — убрать, Enter — готово.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { fromFlat, nearest, pointCount, polyline, STRIDE, type P2 } from '../../lib/bezier'
import { cubic3At, cubics3, hasDepth, pointSlopes } from '../../lib/line3d'
import type { PathValue } from '../../lib/types'

export interface PathOverlayProps {
  value: PathValue
  closed: boolean
  /** Контур ещё рисуется: клик по холсту ставит точку. По умолчанию — пока не замкнут, как у маски; у линии открытый контур бывает готовым */
  drawing?: boolean
  /** Точка контура → экранные пиксели холста; null — за камерой */
  toScreen: (x: number, y: number) => P2 | null
  /** Указатель → точка контура */
  fromPointer: (e: { clientX: number; clientY: number }) => P2 | null
  color: string
  /** Новое значение текущего кадра: правка точек и ручек */
  onChange: (v: PathValue) => void
  /** Новая точка в конец, пока контур рисуется: во все ключи */
  onAppend: (x: number, y: number) => void
  /** Новая точка на отрезке: во все ключи, форма не меняется */
  onInsert: (s: number, u: number) => void
  onRemove: (indices: number[]) => void
  /** Клик по первой точке */
  onClose: () => void
  /** Enter или Esc, пока рисуется */
  onFinish: () => void
  /** Esc, когда точки не выбраны: закончить правку */
  onExit: () => void
  /** Delete, когда точки не выбраны: убрать весь контур */
  onDelete: () => void
  /** Глубина точек линии: тогда точки, ручки и кривая на своих местах в пространстве */
  depth?: number[]
  toScreen3?: (x: number, y: number, z: number) => P2 | null
  /** Указатель → точка в плоскости слоя, сдвинутой на глубину z: точку тянут на её глубине */
  fromPointerAt?: (e: { clientX: number; clientY: number }, z: number) => P2 | null
  /** Выбор точек снаружи: по нему стрелки и точные числа */
  selected?: number[]
  onSelect?: (indices: number[]) => void
}

const R = 4.5
/** Ручки короче этого на экране считаются нулевыми: клик без движения ставит угловую точку */
const MIN_HANDLE = 2

type Drag =
  | { kind: 'points'; base: PathValue; idx: number[]; p0: P2; moved: boolean; click: (() => void) | null; z: number }
  | { kind: 'handle'; base: PathValue; i: number; side: 'i' | 'o'; linked: boolean }
  | { kind: 'pull'; base: PathValue; i: number; p0: P2; free: boolean }

const at = (v: PathValue, i: number, o: number): P2 => [v[i * STRIDE + o], v[i * STRIDE + o + 1]]

/** Ручки точки на одной прямой в разные стороны: правка одной поворачивает вторую. */
function collinear(v: PathValue, i: number) {
  const [ix, iy] = at(v, i, 2)
  const [ox, oy] = at(v, i, 4)
  const a = Math.hypot(ix, iy)
  const b = Math.hypot(ox, oy)
  if (a < 1e-6 || b < 1e-6) return false
  return (ix * ox + iy * oy) / (a * b) < -0.9994
}

export function PathOverlay(p: PathOverlayProps) {
  const { value, closed, toScreen, color } = p
  const n = pointCount(value)
  const drawing = p.drawing ?? !closed
  const [own, setOwn] = useState<number[]>([])
  const sel = p.selected ?? own
  const setSel = (v: number[]) => (props.current.onSelect ? props.current.onSelect(v) : setOwn(v))
  const zs = Array.from({ length: n }, (_, i) => p.depth?.[i] ?? 0)
  const deep = !!p.toScreen3 && hasDepth(zs)
  const scr = (x: number, y: number, z: number) => (p.toScreen3 ? p.toScreen3(x, y, z) : toScreen(x, y))
  const ptr = (e: { clientX: number; clientY: number }, z: number) => (p.fromPointerAt ? p.fromPointerAt(e, z) : p.fromPointer(e))
  const drag = useRef<Drag | null>(null)
  const props = useRef(p)
  props.current = p
  const selRef = useRef(sel)
  selRef.current = sel

  // Выбранные точки за пределами контура (убрали, отменили) — забыть
  useEffect(() => {
    if (sel.some((i) => i >= n)) setSel(sel.filter((i) => i < n))
  }, [n, sel])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return
      const q = props.current
      const s = selRef.current
      // Правка контура важнее остальных клавиш: Delete не удаляет слой, Esc не снимает выделение
      const stop = () => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Escape') && (q.drawing ?? !q.closed)) {
        stop()
        q.onFinish()
      } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        // Правка готова: правки уже в слое, Enter их принимает и выходит, как Esc без выбранных точек
        stop()
        setSel([])
        q.onExit()
      } else if (e.code === 'Delete' || e.code === 'Backspace') {
        stop()
        if (s.length) q.onRemove(s)
        else q.onDelete()
        setSel([])
      } else if (e.code === 'Escape') {
        stop()
        if (s.length) setSel([])
        else q.onExit()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])

  const capture = (e: RPointerEvent<Element>) => {
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointDown = (e: RPointerEvent<SVGElement>, i: number) => {
    if (e.button !== 0) return
    capture(e)
    if (drawing && i === 0 && n >= 3) return p.onClose()
    const l = ptr(e, zs[i])
    if (!l) return
    // ⌥: вытянуть из точки новые ручки; клик без движения убирает их
    if (e.altKey) {
      drag.current = { kind: 'pull', base: value, i, p0: l, free: false }
      setSel([i])
      return
    }
    let idx = sel
    let click: (() => void) | null = null
    if (e.shiftKey) {
      idx = sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i]
      setSel(idx)
      if (!idx.includes(i)) return
    } else if (sel.includes(i)) click = () => setSel([i])
    else {
      idx = [i]
      setSel(idx)
    }
    drag.current = { kind: 'points', base: value, idx, p0: l, moved: false, click, z: zs[i] }
  }

  const onHandleDown = (e: RPointerEvent<SVGElement>, i: number, side: 'i' | 'o') => {
    if (e.button !== 0) return
    capture(e)
    drag.current = { kind: 'handle', base: value, i, side, linked: !e.altKey && collinear(value, i) }
  }

  /** Рисуя: клик мимо точек — новая точка в конец, тянешь — её ручки. */
  const onCanvasDown = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    capture(e)
    const l = p.fromPointer(e)
    if (!l) return
    p.onAppend(l[0], l[1])
    setSel([n])
    drag.current = { kind: 'pull', base: [...value, l[0], l[1], 0, 0, 0, 0], i: n, p0: l, free: e.altKey }
  }

  /** Клик по линии: новая точка на отрезке, её можно сразу тянуть. */
  const onLineDown = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    capture(e)
    const hit = deep ? nearestOnScreen(e) : (() => { const l = p.fromPointer(e); return l && nearest(value, closed, l[0], l[1]) })()
    if (!hit) return
    p.onInsert(hit.s, hit.u)
    const i = hit.s + 1
    const z = deep ? cubic3At(cubics3(fromFlat(value, closed), zs)[hit.s], hit.u)[2] : 0
    const l = ptr(e, z)
    if (!l) return
    setSel([i])
    drag.current = { kind: 'points', base: [], idx: [i], p0: l, moved: false, click: null, z }
  }

  /** Ближайшая к указателю точка кривой на экране: у линии с глубиной плоскости слоя нет. */
  const nearestOnScreen = (e: RPointerEvent<SVGElement>) => {
    const b = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect()
    const x = e.clientX - b.left, y = e.clientY - b.top
    let best: { s: number; u: number; d: number } | null = null
    cubics3(fromFlat(value, closed), zs).forEach((c, s) => {
      for (let k = 0; k <= 64; k++) {
        const q = cubic3At(c, k / 64), w = scr(q[0], q[1], q[2])
        const d = w ? Math.hypot(w[0] - x, w[1] - y) : Infinity
        if (!best || d < best.d) best = { s, u: k / 64, d }
      }
    })
    return best as { s: number; u: number; d: number } | null
  }

  /** Тянешь внутри замкнутого контура — весь контур. */
  const onFillDown = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0 || drawing) return
    capture(e)
    const z = zs.reduce((a, v) => a + v, 0) / Math.max(1, n)
    const l = ptr(e, z)
    if (!l) return
    setSel([])
    drag.current = { kind: 'points', base: value, idx: Array.from({ length: n }, (_, i) => i), p0: l, moved: false, click: null, z }
  }

  const onMove = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current
    if (!d) return
    const l = ptr(e, d.kind === 'points' ? d.z : zs[d.i])
    if (!l) return
    if (d.kind === 'points') {
      // Точка, поставленная кликом по линии, тянется от того значения, что уже с ней
      if (!d.base.length) d.base = props.current.value
      d.moved = true
      const dx = l[0] - d.p0[0]
      const dy = l[1] - d.p0[1]
      const v = [...d.base]
      for (const i of d.idx) {
        v[i * STRIDE] += dx
        v[i * STRIDE + 1] += dy
      }
      p.onChange(v)
      return
    }
    if (d.kind === 'handle') {
      const v = [...d.base]
      const k = d.i * STRIDE
      const [px, py] = at(d.base, d.i, 0)
      const hx = l[0] - px
      const hy = l[1] - py
      const own = k + (d.side === 'i' ? 2 : 4)
      const other = k + (d.side === 'i' ? 4 : 2)
      v[own] = hx
      v[own + 1] = hy
      if (d.linked) {
        // Вторая ручка — на той же прямой, своей длины
        const len = Math.hypot(d.base[other], d.base[other + 1])
        const m = Math.hypot(hx, hy) || 1
        v[other] = (-hx / m) * len
        v[other + 1] = (-hy / m) * len
      }
      p.onChange(v)
      return
    }
    // Вытянуть ручки: выходная к указателю, входная напротив; ⌥ — только выходная
    const v = [...d.base]
    const k = d.i * STRIDE
    const ox = l[0] - v[k]
    const oy = l[1] - v[k + 1]
    const s = scr(v[k], v[k + 1], zs[d.i])
    const s2 = scr(l[0], l[1], zs[d.i])
    if (!s || !s2 || Math.hypot(s2[0] - s[0], s2[1] - s[1]) < MIN_HANDLE) return
    v[k + 4] = ox
    v[k + 5] = oy
    if (!d.free) {
      v[k + 2] = -ox
      v[k + 3] = -oy
    }
    p.onChange(v)
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind === 'points' && !d.moved) d.click?.()
    // ⌥+клик по точке без движения: угловая точка без ручек
    if (d.kind === 'pull' && !drawing && props.current.value === d.base) {
      const v = [...d.base]
      v.splice(d.i * STRIDE + 2, 4, 0, 0, 0, 0)
      p.onChange(v)
    }
  }

  const pts: (P2 | null)[] = Array.from({ length: n }, (_, i) => scr(value[i * STRIDE], value[i * STRIDE + 1], zs[i]))
  const line = (deep ? cubics3(fromFlat(value, closed), zs).flatMap((c, s) => Array.from({ length: s ? 32 : 33 }, (_, k) => cubic3At(c, (k + (s ? 1 : 0)) / 32))).map((q) => scr(q[0], q[1], q[2]))
    : polyline(value, closed, 32).map((q) => toScreen(q[0], q[1])))
    .filter((q): q is P2 => !!q)
  const slopes = deep ? pointSlopes(fromFlat(value, closed), zs) : null
  const d = line.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + (closed && line.length ? 'Z' : '')
  const handles = sel.filter((i) => i < n).flatMap((i) => {
    const q = pts[i]
    if (!q) return []
    return (['i', 'o'] as const).flatMap((side) => {
      const [hx, hy] = at(value, i, side === 'i' ? 2 : 4)
      if (Math.hypot(hx, hy) < 1e-6) return []
      // Ручка по глубине считается сама: показываем её там, куда она тянет кривую
      const hz = zs[i] + (slopes ? (side === 'i' ? -1 : 1) * slopes[i] * Math.hypot(hx, hy) : 0)
      const h = scr(value[i * STRIDE] + hx, value[i * STRIDE + 1] + hy, hz)
      return h ? [{ i, side, q, h }] : []
    })
  })

  const handlers = { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp }
  return (
    <g data-path-overlay={drawing ? 'drawing' : 'edit'}>
      {drawing && <rect data-pen-canvas="" x={-1e4} y={-1e4} width={2e4} height={2e4} fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={onCanvasDown} {...handlers} />}
      {closed && n >= 2 && <path data-path-fill="" d={d} fill="transparent" pointerEvents="fill" style={{ cursor: 'move' }} onPointerDown={onFillDown} {...handlers} />}
      <path d={d} fill="none" stroke="#000" strokeOpacity={0.55} strokeWidth={3} pointerEvents="none" />
      <path d={d} fill="none" stroke={color} strokeWidth={1.25} pointerEvents="none" />
      {n >= 2 && <path data-path-line="" d={d} fill="none" stroke="transparent" strokeWidth={10} pointerEvents="stroke" style={{ cursor: 'copy' }} onPointerDown={onLineDown} {...handlers} />}
      {handles.map(({ i, side, q, h }) => (
        <g key={`${i}${side}`}>
          <line x1={q[0]} y1={q[1]} x2={h[0]} y2={h[1]} stroke={color} strokeWidth={1} pointerEvents="none" />
          <circle data-path-handle={`${i}${side}`} cx={h[0]} cy={h[1]} r={3.5} fill={color} stroke="#000" strokeOpacity={0.6} pointerEvents="all" style={{ cursor: 'pointer' }} onPointerDown={(e) => onHandleDown(e, i, side)} {...handlers} />
        </g>
      ))}
      {pts.map((q, i) =>
        q ? (
          <rect
            key={i}
            data-path-point={i}
            x={q[0] - R}
            y={q[1] - R}
            width={R * 2}
            height={R * 2}
            fill={sel.includes(i) ? color : '#111'}
            stroke={color === '#fff' && sel.includes(i) ? '#111' : color}
            strokeWidth={1.25}
            pointerEvents="all"
            style={{ cursor: drawing && i === 0 && n >= 3 ? 'cell' : 'pointer' }}
            onPointerDown={(e) => onPointDown(e, i)}
            {...handlers}
          >
            <title>{drawing && i === 0 && n >= 3 ? 'Клик — замкнуть контур' : 'Тяни — двигать, ⇧ — выбрать несколько, ⌥ — ручки'}</title>
          </rect>
        ) : null,
      )}
    </g>
  )
}
