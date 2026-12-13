/// Выбранная маска на холсте. Прямоугольник и эллипс: тянуть внутри — двигать, углы и стороны — размер (⇧ — пропорции, ⌥ — от центра),
/// ручка за краем — растушёвка. Линейная: линия через весь слой, тянуть — сдвиг, ручка на линии — поворот, стрелка — видимая сторона,
/// пунктир — ширина растушёвки, его тоже можно тянуть. Контур — перо. Всё через плоскость слоя, поэтому работает и у 3D-слоёв.
import { useEffect, useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { valueAt } from '../../lib/anim'
import { pointCount, polyline, type P2 } from '../../lib/bezier'
import { writeProp } from '../../lib/keys'
import { maskOwner } from '../../lib/layerMasks'
import { frameOf, fromStage, inFrame, stageScale, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { editStroke, appendPathPoint, insertPathPoint, removeMask, removePathPoints, selectMask, updateMask } from '../../lib/maskEdit'
import type { ClipBox } from '../../lib/project'
import { maskPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, LayerMask, PathValue, Vec3 } from '../../lib/types'
import { BrushMaskOverlay } from './BrushMaskOverlay'
import { StrokeOverlay } from './StrokeOverlay'
import { PathOverlay } from './PathOverlay'
import { DepthMaskPickOverlay } from './DepthPickOverlay'

/** Цвет масок на холсте: заметен и на светлом, и на тёмном, рядом с ним тёмная подложка. */
export const MASK_COLOR = '#ffd23f'
/** Ручка растушёвки — на столько экранных пикселей дальше внешнего пунктира */
const STEM = 18
/** Ручка поворота линейной маски — на столько экранных пикселей от центра */
const ARM = 64

type Drag =
  | { kind: 'move'; c0: Vec3; p0: P2; along?: P2 }
  | { kind: 'size'; c0: Vec3; h0: P2; sx: number; sy: number; l0: P2 }
  | { kind: 'feather'; dir: P2; edge: number; gap: number }
  | { kind: 'rotate'; rot0: number; a0: number; b: P2 }
  | { kind: 'band'; b: P2; n: P2 }

const rotOf = (deg: number): [number, number] => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]

/** Контур прямоугольника со скруглением или эллипса в осях маски. */
function outline(kind: 'rect' | 'ellipse', hx: number, hy: number, r: number): P2[] {
  if (hx <= 0 || hy <= 0) return []
  if (kind === 'ellipse') return Array.from({ length: 72 }, (_, i) => [hx * Math.cos((i / 72) * 2 * Math.PI), hy * Math.sin((i / 72) * 2 * Math.PI)])
  const rr = Math.min(Math.max(0, r), hx, hy)
  const out: P2[] = []
  const corners: [number, number, number][] = [
    [hx - rr, -hy + rr, -90],
    [hx - rr, hy - rr, 0],
    [-hx + rr, hy - rr, 90],
    [-hx + rr, -hy + rr, 180],
  ]
  for (const [cx, cy, a] of corners) {
    for (let i = 0; i <= 8; i++) {
      const t = ((a + (i / 8) * 90) * Math.PI) / 180
      out.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)])
    }
  }
  return out
}

/** Отрезок прямой b + s·t внутри рамки слоя. */
function clipLine(b: P2, t: P2, f: LayerFrame): [number, number] | null {
  let lo = -Infinity
  let hi = Infinity
  for (const [p, d, a, z] of [
    [b[0], t[0], f.x0, f.x1],
    [b[1], t[1], f.y0, f.y1],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (p < a || p > z) return null
      continue
    }
    const s0 = (a - p) / d
    const s1 = (z - p) / d
    lo = Math.max(lo, Math.min(s0, s1))
    hi = Math.min(hi, Math.max(s0, s1))
  }
  return lo < hi ? [lo, hi] : null
}

export function MaskOverlay({ boxes, k, toProject, view, free, area = false }: { boxes: ClipBox[]; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; view: OverlayView | null; free: boolean; area?: boolean }) {
  const maskSel = useEditor((s) => s.maskSel)
  const mainId = useEditor((s) => s.selection[s.selection.length - 1])
  const clip = useEditor((s) => s.clips.find((c) => c.id === (area ? s.selection[s.selection.length - 1] : s.maskSel?.clipId)))
  const locked = useEditor((s) => !!clip && effectiveLocked(s.clips, clip))
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps) || 30
  const project = useEditor((s) => s.project)
  const playing = useEditor((s) => s.playing)
  const areaMask = area && clip?.kind === 'adjust' && clip.area ? clip.masks.find((m) => m.area && m.enabled) : null
  const own = clip && mainId === clip.id ? maskOwner(clip, area ? areaMask?.id ?? '' : maskSel?.maskId ?? '') : null
  const frame = clip && own && view && !(free && inFrame(clip, !!own.effectId)) ? frameOf(clip, boxes, project, !!own.effectId) : null
  const drag = useRef<Drag | null>(null)
  const live = useRef({ clip, mask: own?.mask })
  live.current = { clip, mask: own?.mask }

  // Esc — закончить правку маски, Delete — удалить её, а не слой. У контура клавиши свои, в пере
  const keys = !area && !!own && own.mask.kind !== 'path' && (own.mask.kind !== 'draw' || maskSel?.tool === 'hand')
  useEffect(() => {
    if (!keys) return
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest('input, textarea, select')) return
      const { clip: c, mask: m } = live.current
      if (!c || !m) return
      if (e.code === 'Escape') selectMask(c.id, null)
      else if (e.code === 'Delete' || e.code === 'Backspace') removeMask(c.id, m.id)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [keys])

  if (!clip || !own || !frame || !view || playing || locked) return null
  const mask = own.mask
  const t = renderTime(time, fps)
  const val = <V,>(key: string) => valueAt(clip, maskPath(mask.id, key), t, fps) as V
  const set = (key: string, v: number | number[]) => writeProp(clip.id, maskPath(mask.id, key), v)
  const S = (x: number, y: number): P2 | null => {
    const q = toStage(frame, view, x, y)
    return q ? [q[0] * k, q[1] * k] : null
  }
  const local = (e: { clientX: number; clientY: number }): P2 | null => {
    const q = toProject(e)
    return fromStage(frame, view, q.x, q.y)
  }
  const capture = (e: RPointerEvent<Element>) => {
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const handlers = { onPointerMove: (e: RPointerEvent<Element>) => move(e), onPointerUp: () => (drag.current = null), onPointerCancel: () => (drag.current = null) }

  if (mask.kind === 'draw') return <svg key={mask.id} data-mask-overlay="draw" className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {maskSel?.tool === 'hand'
      ? <StrokeOverlay id={clip.id} maskId={mask.id} local={local} screen={S} scale={p => stageScale(frame, view, ...p) * k} width={val<number>('width')} />
      : pathEditor(clip, mask, val<PathValue>('path'), S, local, maskSel?.tool === 'pen')}
  </svg>

  if (mask.kind === 'brush') return <BrushMaskOverlay key={`${clip.id}:${mask.id}`} clip={clip} mask={mask} frame={frame} view={view} k={k} feather={val<number>('feather')} toProject={toProject} />

  if (mask.kind === 'depth') return <DepthMaskPickOverlay key={`${clip.id}:${mask.id}`} clip={clip} mask={mask} frame={frame} view={view} toProject={toProject} time={time} fps={fps} />

  if (mask.kind === 'path') return <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" data-mask-overlay={mask.kind}>{pathEditor(clip, mask, val<PathValue>('path'), S, local)}</svg>

  const center = val<Vec3>('center')
  const rot = val<number>('rotation')
  const [cs, sn] = rotOf(rot)
  const L = (u: number, v: number): P2 => [center[0] + u * cs - v * sn, center[1] + u * sn + v * cs]
  const toLocal = (p: P2): P2 => {
    const dx = p[0] - center[0]
    const dy = p[1] - center[1]
    return [dx * cs + dy * sn, -dx * sn + dy * cs]
  }
  /** Экранных пикселей на единицу слоя у центра маски */
  const unit = stageScale(frame, view, center[0], center[1]) * k
  const feather = Math.max(0, val<number>('feather'))
  const expand = val<number>('expand')
  const poly = (pts: P2[], close = true) => {
    const s = pts.map(([u, v]) => S(...L(u, v))).filter((q): q is P2 => !!q)
    return s.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + (close && s.length ? 'Z' : '')
  }

  function move(e: RPointerEvent<Element>) {
    const d = drag.current
    const p = d && local(e)
    if (!d || !p) return
    if (d.kind === 'move') {
      const dx = p[0] - d.p0[0]
      const dy = p[1] - d.p0[1]
      // Линейная двигается поперёк своей линии: вдоль неё ничего не меняется
      const m = d.along ? dx * d.along[0] + dy * d.along[1] : 0
      set('center', d.along ? [d.c0[0] + d.along[0] * m, d.c0[1] + d.along[1] * m, 0] : [d.c0[0] + dx, d.c0[1] + dy, 0])
      return
    }
    if (d.kind === 'size') {
      // Оси маски — на момент нажатия: меняются центр и размер, поворот нет
      const dx = p[0] - d.c0[0]
      const dy = p[1] - d.c0[1]
      const grab: P2 = [d.sx * d.h0[0], d.sy * d.h0[1]]
      // Ручка стороны меняет только свою ось
      const N: P2 = [d.sx ? grab[0] + dx * cs + dy * sn - d.l0[0] : 0, d.sy ? grab[1] - dx * sn + dy * cs - d.l0[1] : 0]
      // ⌥ — от центра: противоположная сторона зеркальна, иначе стоит на месте
      const F = (): P2 => (e.altKey ? [-N[0], -N[1]] : [-grab[0], -grab[1]])
      let k = 1
      if (e.shiftKey) {
        // Пропорции: проекция на диагональ от неподвижной точки
        const f0: P2 = e.altKey ? [0, 0] : [-grab[0], -grab[1]]
        const ax = grab[0] - f0[0]
        const ay = grab[1] - f0[1]
        k = ((N[0] - f0[0]) * ax + (N[1] - f0[1]) * ay) / Math.max(1e-9, ax * ax + ay * ay)
        N[0] = d.sx ? f0[0] + ax * k : 0
        N[1] = d.sy ? f0[1] + ay * k : 0
      }
      const f = F()
      const hx = d.sx ? Math.abs(N[0] - f[0]) / 2 : d.h0[0] * Math.abs(k)
      const hy = d.sy ? Math.abs(N[1] - f[1]) / 2 : d.h0[1] * Math.abs(k)
      const mu = (N[0] + f[0]) / 2
      const mv = (N[1] + f[1]) / 2
      set('size', [hx * 2, hy * 2, 0])
      set('center', [d.c0[0] + mu * cs - mv * sn, d.c0[1] + mu * sn + mv * cs, 0])
      return
    }
    if (d.kind === 'feather') {
      const q = toLocal(p)
      const out = q[0] * d.dir[0] + q[1] * d.dir[1]
      set('feather', Math.max(0, Math.round((out - d.edge - d.gap) * 2 * 10) / 10))
      return
    }
    if (d.kind === 'rotate') {
      const a = (Math.atan2(p[1] - d.b[1], p[0] - d.b[0]) * 180) / Math.PI
      let r = d.rot0 + (((a - d.a0 + 540) % 360) - 180)
      if (e.shiftKey) r = Math.round(r / 15) * 15
      set('rotation', Math.round(r * 10) / 10)
      return
    }
    const off = Math.abs((p[0] - d.b[0]) * d.n[0] + (p[1] - d.b[1]) * d.n[1])
    set('feather', Math.round(off * 2 * 10) / 10)
  }

  const startMove = (e: RPointerEvent<Element>, along?: P2) => {
    if (e.button !== 0) return
    capture(e)
    const p = local(e)
    if (p) drag.current = { kind: 'move', c0: center, p0: p, along }
  }

  if (mask.kind === 'linear') {
    const n: P2 = [cs, sn]
    const dir: P2 = [-sn, cs]
    // Граница с учётом расширения: расширение отодвигает её в невидимую сторону
    const b: P2 = [center[0] - n[0] * expand, center[1] - n[1] * expand]
    const span = clipLine(b, dir, frame) ?? [-(frame.x1 - frame.x0) / 2, (frame.x1 - frame.x0) / 2]
    const seg = (o: number) => {
      const r = clipLine([b[0] + n[0] * o, b[1] + n[1] * o], dir, frame)
      if (!r) return null
      const a = S(b[0] + n[0] * o + dir[0] * r[0], b[1] + n[1] * o + dir[1] * r[0])
      const z = S(b[0] + n[0] * o + dir[0] * r[1], b[1] + n[1] * o + dir[1] * r[1])
      return a && z ? `M${a[0]} ${a[1]}L${z[0]} ${z[1]}` : null
    }
    const main = (() => {
      const a = S(b[0] + dir[0] * span[0], b[1] + dir[1] * span[0])
      const z = S(b[0] + dir[0] * span[1], b[1] + dir[1] * span[1])
      return a && z ? `M${a[0]} ${a[1]}L${z[0]} ${z[1]}` : ''
    })()
    const bs = S(b[0], b[1])
    const tip = S(b[0] + (n[0] * 34) / unit, b[1] + (n[1] * 34) / unit)
    const knob = S(b[0] + (dir[0] * ARM) / unit, b[1] + (dir[1] * ARM) / unit)
    const bands = feather > 0 ? [seg(feather / 2), seg(-feather / 2)] : []
    const head = (() => {
      if (!bs || !tip) return ''
      const ax = tip[0] - bs[0]
      const ay = tip[1] - bs[1]
      const m = Math.hypot(ax, ay) || 1
      const ux = ax / m
      const uy = ay / m
      return `M${tip[0] - ux * 7 - uy * 4.5} ${tip[1] - uy * 7 + ux * 4.5}L${tip[0]} ${tip[1]}L${tip[0] - ux * 7 + uy * 4.5} ${tip[1] - uy * 7 - ux * 4.5}`
    })()
    return (
      <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" data-mask-overlay="linear">
        {bands.map((d, i) =>
          d ? (
            <g key={i}>
              <path d={d} stroke={MASK_COLOR} strokeWidth={1} strokeDasharray="5 4" fill="none" />
              <path data-mask-band={i} d={d} stroke="transparent" strokeWidth={10} fill="none" pointerEvents="stroke" style={{ cursor: 'ns-resize' }} onPointerDown={(e) => { if (e.button !== 0) return; capture(e); drag.current = { kind: 'band', b, n } }} {...handlers}>
                <title>Тяни — ширина растушёвки</title>
              </path>
            </g>
          ) : null,
        )}
        <path d={main} stroke="#000" strokeOpacity={0.55} strokeWidth={3} fill="none" />
        <path d={main} stroke={MASK_COLOR} strokeWidth={1.5} fill="none" />
        <path data-mask-line="" d={main} stroke="transparent" strokeWidth={12} fill="none" pointerEvents="stroke" style={{ cursor: 'move' }} onPointerDown={(e) => startMove(e, n)} {...handlers}>
          <title>Тяни — сдвинуть границу</title>
        </path>
        {bs && tip && (
          <g pointerEvents="none">
            <path d={`M${bs[0]} ${bs[1]}L${tip[0]} ${tip[1]}${head}`} stroke="#000" strokeOpacity={0.55} strokeWidth={3.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <path data-mask-arrow="" d={`M${bs[0]} ${bs[1]}L${tip[0]} ${tip[1]}${head}`} stroke={MASK_COLOR} strokeWidth={1.75} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        )}
        {knob && (
          <circle data-mask-rotate="" cx={knob[0]} cy={knob[1]} r={5} fill="#111" stroke={MASK_COLOR} strokeWidth={1.5} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(e) => {
            if (e.button !== 0) return
            capture(e)
            const p = local(e)
            if (p) drag.current = { kind: 'rotate', rot0: rot, a0: (Math.atan2(p[1] - b[1], p[0] - b[0]) * 180) / Math.PI, b }
          }} {...handlers}>
            <title>Тяни — повернуть (⇧ — шагом 15°)</title>
          </circle>
        )}
      </svg>
    )
  }

  // Прямоугольник и эллипс
  const size = val<Vec3>('size')
  const hx = Math.max(0, size[0]) / 2
  const hy = Math.max(0, size[1]) / 2
  const round = mask.kind === 'rect' ? val<number>('roundness') : 0
  const ring = (o: number) => poly(outline(mask.kind as 'rect' | 'ellipse', hx + o, hy + o, round + o))
  const edge = ring(expand)
  const corners: [number, number][] = [
    [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
  ]
  const gap = STEM / unit
  const fOut = hx + expand + feather / 2
  const stemA = S(...L(hx + expand, 0))
  const stemB = S(...L(fOut + gap, 0))
  const cursorOf = (sx: number, sy: number) => {
    const a = (((Math.atan2(sy * cs + sx * sn, sx * cs - sy * sn) * 180) / Math.PI + 360 + 22.5) % 180) | 0
    return a < 45 ? 'ew-resize' : a < 90 ? 'nwse-resize' : a < 135 ? 'ns-resize' : 'nesw-resize'
  }
  return (
    <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" data-mask-overlay={mask.kind} data-area-overlay={area ? '' : undefined}>
      {feather > 0 && (
        <g pointerEvents="none" fill="none" stroke={MASK_COLOR} strokeWidth={1} strokeDasharray="5 4" strokeOpacity={0.85}>
          <path d={ring(expand + feather / 2)} />
          <path d={ring(expand - feather / 2)} />
        </g>
      )}
      <path d={edge} fill="none" stroke="#000" strokeOpacity={0.55} strokeWidth={3} />
      <path data-mask-body="" d={edge} fill="transparent" stroke={MASK_COLOR} strokeWidth={1.5} pointerEvents="all" style={{ cursor: 'move' }} onPointerDown={(e) => startMove(e)} {...handlers}>
        <title>{area ? 'Тяни — двигать область' : 'Тяни — двигать маску · Esc — закончить · Delete — удалить маску'}</title>
      </path>
      {stemA && stemB && (
        <g>
          <line x1={stemA[0]} y1={stemA[1]} x2={stemB[0]} y2={stemB[1]} stroke={MASK_COLOR} strokeWidth={1} strokeOpacity={0.8} pointerEvents="none" />
          <circle data-mask-feather="" cx={stemB[0]} cy={stemB[1]} r={4.5} fill="#111" stroke={MASK_COLOR} strokeWidth={1.5} pointerEvents="all" style={{ cursor: cursorOf(1, 0) }} onPointerDown={(e) => {
            if (e.button !== 0) return
            capture(e)
            drag.current = { kind: 'feather', dir: [1, 0], edge: hx + expand, gap }
          }} {...handlers}>
            <title>Тяни — растушёвка</title>
          </circle>
        </g>
      )}
      {corners.map(([sx, sy]) => {
        const q = S(...L(sx * hx, sy * hy))
        if (!q) return null
        return (
          <rect
            key={`${sx}${sy}`}
            data-mask-handle={`${sx},${sy}`}
            x={q[0] - 4.5}
            y={q[1] - 4.5}
            width={9}
            height={9}
            fill="#fff"
            stroke={MASK_COLOR}
            strokeWidth={1.5}
            pointerEvents="all"
            style={{ cursor: cursorOf(sx, sy) }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              capture(e)
              const p = local(e)
              if (!p) return
              const dx = p[0] - center[0]
              const dy = p[1] - center[1]
              drag.current = { kind: 'size', c0: center, h0: [hx, hy], sx, sy, l0: [dx * cs + dy * sn, -dx * sn + dy * cs] }
            }}
            {...handlers}
          >
            <title>Тяни — размер (⇧ — пропорции, ⌥ — от центра)</title>
          </rect>
        )
      })}
    </svg>
  )
}

/** Контур пером: значение кадра, точки — во все ключи. */
function pathEditor(clip: Clip, mask: LayerMask, value: PathValue, S: (x: number, y: number) => P2 | null, local: (e: { clientX: number; clientY: number }) => P2 | null, drawing?: boolean) {
  const edit = (fn: (id: string, mid: string) => void) => editStroke(clip.id, mask.id, (c, m) => fn(c.id, m.id))
  return (
    <g>
      <PathOverlay
        value={value}
        closed={!!mask.closed}
        drawing={drawing}
        color={MASK_COLOR}
        toScreen={S}
        fromPointer={local}
        onChange={(v) => edit((id, mid) => writeProp(id, maskPath(mid, 'path'), v))}
        onAppend={(x, y) => edit((id, mid) => appendPathPoint(id, mid, x, y))}
        onInsert={(s, u) => editStroke(clip.id, mask.id, (c, m) => {
          const points = c.props[maskPath(m.id, 'path')].v as PathValue
          if (m.closed || pointCount(points) > s + 1) insertPathPoint(c.id, m.id, s, u)
        })}
        onRemove={(idx) => edit((id, mid) => removePathPoints(id, mid, idx))}
        onClose={() => mask.kind === 'draw' ? selectMask(clip.id, null) : updateMask(clip.id, mask.id, { closed: true })}
        onFinish={() => {
          if (mask.kind === 'draw') return selectMask(clip.id, null)
          // Маска действует замкнутой: три точки и больше — замкнуть, меньше — такой маски нет
          if (pointCount(value) >= 3) updateMask(clip.id, mask.id, { closed: true })
          else removeMask(clip.id, mask.id)
        }}
        onExit={() => selectMask(clip.id, null)}
        onDelete={() => removeMask(clip.id, mask.id)}
      />
    </g>
  )
}

/** Контур маски на холсте в экранных пикселях: прямоугольник и эллипс с расширением, линейная — линия через слой, контур — кривая. */
function outlineD(clip: Clip, mask: LayerMask, frame: LayerFrame, S: (x: number, y: number) => P2 | null, t: number, fps: number): string {
  const val = <V,>(key: string) => valueAt(clip, maskPath(mask.id, key), t, fps) as V
  const line = (pts: P2[], close: boolean) => {
    const s = pts.map(([x, y]) => S(x, y)).filter((q): q is P2 => !!q)
    return s.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + (close && s.length ? 'Z' : '')
  }
  // У маски по глубине нет линии: её край — край предметов в кадре
  if (mask.kind === 'depth') return ''
  if (mask.kind === 'brush') return (mask.strokes ?? []).map(s => line(Array.from({ length: s.pts.length / 2 }, (_, i) => [s.pts[i * 2], s.pts[i * 2 + 1]]), false)).join('')
  if (mask.kind === 'draw') return line(polyline(val<PathValue>('path'), false), false)
  if (mask.kind === 'path') return mask.closed ? line(polyline(val<PathValue>('path'), true, 24), true) : ''
  const c = val<Vec3>('center')
  const [cs, sn] = rotOf(val<number>('rotation'))
  const e = val<number>('expand')
  if (mask.kind === 'linear') {
    const b: P2 = [c[0] - cs * e, c[1] - sn * e]
    const dir: P2 = [-sn, cs]
    const r = clipLine(b, dir, frame)
    return r ? line([[b[0] + dir[0] * r[0], b[1] + dir[1] * r[0]], [b[0] + dir[0] * r[1], b[1] + dir[1] * r[1]]], false) : ''
  }
  const size = val<Vec3>('size')
  const pts = outline(mask.kind, size[0] / 2 + e, size[1] / 2 + e, (mask.kind === 'rect' ? val<number>('roundness') : 0) + e)
  return line(pts.map(([u, v]) => [c[0] + u * cs - v * sn, c[1] + u * sn + v * cs]), true)
}

/**
 * Что ещё видно у выбранного слоя: его остальные маски тонкой линией (клик — править эту маску)
 * и пунктиром — источник маски по слою, чтобы было понятно, откуда окно.
 */
export function MaskOutlines({ boxes, k, view, free }: { boxes: ClipBox[]; k: number; view: OverlayView | null; free: boolean }) {
  const showMatteOutline = useEditor(s => s.showMatteOutline)
  const clips = useEditor((s) => s.clips)
  const mainId = useEditor((s) => s.selection[s.selection.length - 1])
  const maskSel = useEditor((s) => s.maskSel)
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps) || 30
  const project = useEditor((s) => s.project)
  const playing = useEditor((s) => s.playing)
  const clip = clips.find((c) => c.id === mainId)
  if (!clip || !view || playing) return null
  const t = renderTime(time, fps)
  const screen = (f: LayerFrame) => (x: number, y: number): P2 | null => {
    const q = toStage(f, view, x, y)
    return q ? [q[0] * k, q[1] * k] : null
  }
  const own = !(free && inFrame(clip)) ? frameOf(clip, boxes, project) : null
  const others = own ? clip.masks.filter((m) => !m.area && m.enabled && (m.kind !== 'draw' || !!maskSel?.tool) && m.id !== (maskSel?.clipId === clip.id ? maskSel.maskId : null)) : []
  // Источник маски по слою: у слоя «Маска» — его маски, у остальных — рамка
  const m = !free && showMatteOutline && clip.matteFrom
  const src = m ? clips.find((c) => c.track === m.track && t >= c.start && t < c.start + c.duration) : undefined
  const srcFrame = src ? frameOf(src, boxes, project) : null
  const srcBox = src && src.kind !== 'mask' ? boxes.find((b) => b.id === src.id) : undefined
  if (!others.length && !srcFrame && !srcBox) return null
  return (
    <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" data-mask-outlines="">
      {own &&
        others.map((mask) => {
          const d = outlineD(clip, mask, own, screen(own), t, fps)
          return d ? (
            <g key={mask.id}>
              <path d={d} fill="none" stroke={MASK_COLOR} strokeOpacity={0.7} strokeWidth={1} />
              <path data-mask-outline={mask.id} d={d} fill="none" stroke="transparent" strokeWidth={9} pointerEvents="stroke" style={{ cursor: 'pointer' }} onPointerDown={(e) => {
                if (e.button !== 0) return
                e.stopPropagation()
                selectMask(clip.id, mask.id)
              }}>
                <title>Клик — править эту маску</title>
              </path>
            </g>
          ) : null
        })}
      {src?.kind === 'mask' && srcFrame &&
        src.masks.filter((x) => x.enabled).map((mask) => (
          <path key={mask.id} data-matte-outline={mask.id} d={outlineD(src, mask, srcFrame, screen(srcFrame), t, fps)} fill="none" stroke={src.color || MASK_COLOR} strokeWidth={1} strokeDasharray="4 3" />
        ))}
      {srcBox && <polygon data-matte-outline={src!.id} points={srcBox.quad.map(([x, y]) => `${x * k},${y * k}`).join(' ')} fill="none" stroke={src!.color || MASK_COLOR} strokeWidth={1} strokeDasharray="4 3" />}
    </svg>
  )
}
