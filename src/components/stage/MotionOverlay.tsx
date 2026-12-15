/// Поверх холста: значок опорной точки и траектория выделенных слоёв. В экспорт не попадает по построению: это SVG страницы.
import { useMemo, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { matchingSelectedKeys } from '../../lib/selection'
import { renderTime } from '../../lib/timecode'
import { keyMenu, ContextMenu, type MenuItem } from '../timeline/menus'
import { KeyPopover } from '../timeline/KeyPopover'
import { TRAIL_COLOR } from './technicalMarks'
import { buildPath, handleWorld, handlesLinked, moveAnchor, movePathHandle, shiftPathKeys, type PathGeometry, type PathHandle, type PathKeyPoint, type PathSide, type PathView } from '../../lib/path'
import { rayAt, rayPlane, toScreen, v3 } from '../../lib/space'
import type { KeyShape } from '../../lib/ease'
import { applyDir, applyMat4, invMat4 } from '../../lib/transform'
import type { ClipBox } from '../../lib/project'
import type { Clip, Vec3 } from '../../lib/types'

/** Прилипание опорной точки к центру, углам и серединам сторон слоя, экранные пиксели */
const ANCHOR_SNAP = 8
const KEY_R = 5

type Drag =
  | { kind: 'anchor'; id: string; base: Clip; gx: number; gy: number; box: ClipBox; px: number; py: number; moved: boolean }
  | { kind: 'key'; base: Clip[]; ids: ReadonlySet<string>; sx: number; sy: number; moved: boolean; onClick: (() => void) | null }
  | { kind: 'handle'; base: Clip[]; clipId: string; i: number; side: PathSide; linked: boolean; w0: Vec3; sx: number; sy: number }

function shapeD(shape: KeyShape, x: number, y: number, r: number) {
  if (shape === 'diamond') return `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`
  if (shape === 'square') {
    const a = r * 0.78
    return `M${x - a} ${y - a}H${x + a}V${y + a}H${x - a}Z`
  }
  const a = r * 0.84
  const b = r * 0.2
  const h = r * 0.92
  return `M${x - a} ${y - h}L${x + a} ${y - h}L${x + b} ${y}L${x + a} ${y + h}L${x - a} ${y + h}L${x - b} ${y}Z`
}

/** Значок лежит поверх рамки выбранного слоя: всё, кроме перетаскивания самого значка, должно работать как на рамке. */
export interface StagePass {
  down: (e: RPointerEvent<SVGElement>) => void
  move: (e: RPointerEvent<Element>) => void
  up: (e: RPointerEvent<Element>) => void
  /** Клик без движения: выбрать то, что видно сверху */
  click: (e: RPointerEvent<Element>) => void
  dive: (e: RMouseEvent) => void
}

export function MotionOverlay({
  boxes,
  k,
  unit,
  toProject,
  pass,
  view,
}: {
  view: PathView | null
  boxes: ClipBox[]
  /** Экранных пикселей на пиксель проекта */
  k: number
  /** Пикселей проекта на экранный пиксель */
  unit: number
  toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }
  pass: StagePass
}) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const technical = useEditor((s) => s.technicalView)
  const editingFx = useEditor((s) => s.space.mode === 'frame' && !s.playing && !!s.fxEdit && s.fxEdit.clipId === s.selection[s.selection.length - 1])
  const keySelection = useEditor((s) => s.keySelection)
  const fps = useEditor((s) => s.project.fps) || 30
  const drag = useRef<Drag | null>(null)
  const [popover, setPopover] = useState<{ ids: string[]; x: number; y: number } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)

  const paths = useMemo(() => {
    const out: PathGeometry[] = []
    if (!view) return out
    for (const id of selection) {
      const c = clips.find((x) => x.id === id)
      const g = c && buildPath(clips, c, fps, keySelection, view)
      if (g) out.push(g)
    }
    return out
    // Вид — по значению: объект новый на каждый кадр, а сам вид чаще всего тот же
  }, [clips, selection, keySelection, fps, view ? JSON.stringify(view.pose) : ''])

  const draw = useMemo(
    () =>
      paths.map((g) => ({
        id: g.clip.id,
        color: g.clip.color,
        line: g.line.map((run) => run.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * k).toFixed(1)} ${(y * k).toFixed(1)}`).join('')).join(''),
        dots: g.dots.map((d) => `M${(d.x * k).toFixed(1)} ${(d.y * k).toFixed(1)}h0`).join(''),
      })),
    [paths, k],
  )

  const capture = (e: RPointerEvent<SVGElement>) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onAnchorDown = (e: RPointerEvent<SVGElement>, box: ClipBox) => {
    if (e.button !== 0) return
    // С ⌘ и Shift — как на рамке слоя: перебор и выделение
    if (e.metaKey || e.ctrlKey || e.shiftKey) return pass.down(e)
    const s = useEditor.getState()
    const c = s.clips.find((x) => x.id === box.id)
    if (!c) return
    capture(e)
    const q = toProject(e)
    drag.current = { kind: 'anchor', id: c.id, base: c, gx: q.x - box.pivot[0], gy: q.y - box.pivot[1], box, px: e.clientX, py: e.clientY, moved: false }
  }

  const onKeyDown = (e: RPointerEvent<SVGElement>, p: PathKeyPoint) => {
    e.stopPropagation()
    setMenu(null)
    if (e.button !== 0) return
    const s = useEditor.getState()
    capture(e)
    let ids = s.keySelection
    let onClick: (() => void) | null = null
    if (e.shiftKey) {
      const next = new Set(ids)
      if (next.has(p.key.id)) next.delete(p.key.id)
      else next.add(p.key.id)
      ids = next
      useEditor.setState({ keySelection: next })
      if (!next.has(p.key.id)) return
    } else if (ids.has(p.key.id)) {
      onClick = () => useEditor.setState({ keySelection: new Set([p.key.id]) })
    } else {
      ids = new Set([p.key.id])
      useEditor.setState({ keySelection: ids })
    }
    const q = toProject(e)
    ids = matchingSelectedKeys(s.clips, ids, s.selection, fps)
    drag.current = { kind: 'key', base: s.clips, ids, sx: q.x, sy: q.y, moved: false, onClick }
  }

  const onHandleDown = (e: RPointerEvent<SVGElement>, h: PathHandle) => {
    if (e.button !== 0) return
    capture(e)
    const s = useEditor.getState()
    const c = s.clips.find((x) => x.id === h.clipId)
    if (!c) return
    const q = toProject(e)
    // ⌥ — только эта ручка; разорванные ручки и так независимы
    const linked = !e.altKey && handlesLinked(c.props.position.keys, h.i)
    drag.current = { kind: 'handle', base: s.clips, clipId: h.clipId, i: h.i, side: h.side, linked, w0: handleWorld(s.clips, c, h.i, h.side, fps, useEditor.getState().project), sx: q.x, sy: q.y }
  }

  /** Как точка мира едет за указателем: в плоскости экрана на своей глубине. */
  const follow = (sx0: number, sy0: number, sx: number, sy: number) => (w: Vec3): Vec3 => {
    if (!view) return w
    const { pose, project } = view
    const a = rayPlane(rayAt(pose, sx0, sy0, project), w, pose.forward)
    const b = rayPlane(rayAt(pose, sx, sy, project), w, pose.forward)
    return a && b ? v3.add(w, v3.sub(b, a)) : w
  }

  /** Точка на плоскости слоя под указателем: по лучу. */
  const localOn = (box: ClipBox, x: number, y: number): [number, number] | null => {
    const inv = invMat4(box.m4)
    if (!inv || !view) return null
    const n = applyDir(box.m4, 0, 0, 1)
    const hit = rayPlane(rayAt(view.pose, x, y, view.project), applyMat4(box.m4, box.anchor[0], box.anchor[1], 0), v3.norm(n))
    if (!hit) return null
    const l = applyMat4(inv, hit[0], hit[1], hit[2])
    return [l[0], l[1]]
  }

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return pass.move(e)
    const s = useEditor.getState()
    const q = toProject(e)
    if (d.kind === 'anchor') {
      if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 3) return
      d.moved = true
      // Точка слоя под указателем — на том положении слоя, что было при нажатии
      let wx = q.x - d.gx
      let wy = q.y - d.gy
      if (s.snapping && view) {
        const { x0, x1, y0, y1 } = d.box
        const r = ANCHOR_SNAP * unit
        let best = r * r
        for (const lx of [x0, (x0 + x1) / 2, x1]) {
          for (const ly of [y0, (y0 + y1) / 2, y1]) {
            const c = toScreen(view.pose, applyMat4(d.box.m4, lx, ly, 0), view.project)
            const dist = (c.x - wx) ** 2 + (c.y - wy) ** 2
            if (dist < best) {
              best = dist
              wx = c.x
              wy = c.y
            }
          }
        }
      }
      const l = localOn(d.box, wx, wy)
      if (!l) return
      const next = moveAnchor(d.base, l[0], l[1], renderTime(s.time, fps), fps, !e.altKey, s.clips, s.project)
      useEditor.setState({ clips: s.clips.map((c) => (c.id === d.id ? next : c)) })
      return
    }
    if (d.kind === 'key') {
      let dx = q.x - d.sx
      let dy = q.y - d.sy
      if (!d.moved && Math.hypot(dx, dy) < 3 * unit) return
      d.moved = true
      // Shift — только по одной оси
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      useEditor.setState({ clips: shiftPathKeys(d.base, d.ids, follow(d.sx, d.sy, d.sx + dx, d.sy + dy), fps, useEditor.getState().project), keySelection: d.ids })
      return
    }
    const w = follow(d.sx, d.sy, q.x, q.y)(d.w0)
    useEditor.setState({ clips: movePathHandle(d.base, d.clipId, d.i, d.side, w, d.linked && !e.altKey, fps, useEditor.getState().project) })
  }

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return pass.up(e)
    if (d.kind === 'key' && !d.moved) d.onClick?.()
    if (d.kind === 'anchor' && !d.moved) pass.click(e)
  }

  // Значок — у одного выделенного объекта: при нескольких слой берут за середину, а значки мешали бы
  const single = selection.length === 1 ? boxes.find((x) => x.id === selection[0]) : undefined
  // У виньетки свой крестик центра: второй значок рядом принимали бы за ещё одну ручку формы.
  // У видео с точками слежения на холсте рамка точки: крестик опорной точки рядом с ней путал бы
  const tracking = clips.some((c) => c.id === single?.id && c.kind === 'video' && c.tracks.length > 0)
  const anchors = single && !editingFx && !tracking ? [single] : []

  if (!anchors.length && !paths.length) return null
  return (
    <>
      <svg data-motion="" className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        {draw.map((p) => (
          <g key={p.id} data-path={p.id} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={technical ? 0.28 : 1}>
            <path d={p.line} stroke="rgba(0,0,0,0.55)" strokeWidth={3} />
            <path d={p.line} stroke={technical ? TRAIL_COLOR : p.color} strokeWidth={1.25} />
            {/* В техническом просмотре метки времени уже рисует canvas. Ключи и ручки остаются рабочими. */}
            {!technical && <>
              <path d={p.dots} stroke="rgba(0,0,0,0.6)" strokeWidth={4.5} />
              <path d={p.dots} stroke="#fff" strokeWidth={2.5} />
            </>}
          </g>
        ))}
        {paths.map((g) =>
          g.handles.map((h) => (
            <g key={`${g.clip.id}:${h.i}:${h.side}`}>
              <line x1={h.ox * k} y1={h.oy * k} x2={h.x * k} y2={h.y * k} stroke={g.clip.color} strokeWidth={1} strokeOpacity={h.ghost ? 0.45 : 0.85} strokeDasharray={h.ghost ? '3 3' : undefined} />
              <circle
                data-path-handle={`${h.i}:${h.side}`}
                data-ghost={h.ghost ? '' : undefined}
                cx={h.x * k}
                cy={h.y * k}
                r={4}
                fill={h.ghost ? 'rgba(17,17,22,0.75)' : '#111116'}
                stroke={g.clip.color}
                strokeWidth={1.5}
                strokeOpacity={h.ghost ? 0.7 : 1}
                pointerEvents="all"
                style={{ cursor: 'grab' }}
                onPointerDown={(e) => onHandleDown(e, h)}
              >
                <title>Ручка траектории: тяни — путь изгибается, скорость та же · ⌥ — только эта ручка</title>
              </circle>
            </g>
          )),
        )}
        {paths.map((g) =>
          g.keys.map((p) => (
            <path
              key={p.key.id}
              data-path-key={p.key.id}
              d={shapeD(p.shape, p.x * k, p.y * k, KEY_R)}
              fill={g.clip.color}
              stroke={p.selected ? '#fff' : 'rgba(0,0,0,0.75)'}
              strokeWidth={p.selected ? 1.6 : 1}
              strokeLinejoin="round"
              pointerEvents="all"
              style={{ cursor: 'move' }}
              onPointerDown={(e) => onKeyDown(e, p)}
              onDoubleClick={(e) => {
                e.stopPropagation()
                setPopover({ ids: [p.key.id], x: e.clientX, y: e.clientY })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                if (!useEditor.getState().keySelection.has(p.key.id)) useEditor.setState({ keySelection: new Set([p.key.id]) })
                setMenu({ x: e.clientX, y: e.clientY, items: keyMenu() })
              }}
            >
              <title>Ключ позиции: тяни — двигать на холсте (Shift — по оси) · двойной клик — точное значение · правый клик — тип</title>
            </path>
          )),
        )}
        {anchors.map((b) => {
          const x = b.pivot[0] * k
          const y = b.pivot[1] * k
          return (
            <g key={b.id} data-anchor={b.id} pointerEvents="all" style={{ cursor: 'move' }} onPointerDown={(e) => onAnchorDown(e, b)} onDoubleClick={pass.dive}>
              <title>Опорная точка: тяни — слой останется на месте · ⌥ — без компенсации · прилипает к центру и углам слоя</title>
              {/* Зона захвата маленькая: слой чаще всего берут как раз за середину */}
              <circle cx={x} cy={y} r={7} fill="transparent" />
              <path d={`M${x - 8} ${y}H${x + 8}M${x} ${y - 8}V${y + 8}`} stroke="rgba(0,0,0,0.7)" strokeWidth={3} strokeLinecap="round" />
              <circle cx={x} cy={y} r={5} fill="none" stroke="rgba(0,0,0,0.7)" strokeWidth={3} />
              <path d={`M${x - 8} ${y}H${x + 8}M${x} ${y - 8}V${y + 8}`} stroke="#fff" strokeWidth={1.25} strokeLinecap="round" />
              <circle cx={x} cy={y} r={5} fill="none" stroke="#fff" strokeWidth={1.25} />
            </g>
          )
        })}
      </svg>
      {popover && <KeyPopover ids={popover.ids} x={popover.x} y={popover.y} onClose={() => setPopover(null)} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  )
}
