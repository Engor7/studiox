/// Линия на холсте: рисование пером и от руки, правка точек выделенной линии (двойной клик по ней) и тонкий путь выделенной линии.
/// Путь виден и там, где линия ещё не прорисована: новая линия появляется прорисовкой, а плейхед стоит в её начале.
/// Новая линия рисуется в плоскости кадра, правка идёт в плоскости самого слоя: повёрнутая в 3D линия правится в перспективе.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { polyline, toFlat, type P2 } from '../../lib/bezier'
import { deleteClips } from '../../lib/cuts'
import { frameOf, fromStage, stageScale, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { addStrokeLine, drawFrame, endLineTool, insertLinePoint, penAppend, penUndo, removeLinePoints, setLinePath, setLinePoints, setShownLinePath } from '../../lib/lineDraw'
import { cubic3At, cubics3, hasDepth, lineDepthAt } from '../../lib/line3d'
import { rayAt, rayPlane, toScreen, v3 } from '../../lib/space'
import { applyDir, applyMat4, invMat4 } from '../../lib/transform'
import { PointGizmo } from './PointGizmo'
import type { ClipBox } from '../../lib/project'
import { effectiveLocked } from '../../lib/tree'
import type { LineClip } from '../../lib/types'
import { freehandParams, smoothStroke } from '../../lib/lineShapes'
import { PathOverlay } from './PathOverlay'
import { pinnedPathAt } from '../../lib/linePins'
import { allTracks, trackColor } from '../../lib/tracking'

const COLOR = 'var(--color-accent)'

type Pointer = { clientX: number; clientY: number }

export function LineOverlay({ boxes, k, unit, camera, toProject, view }: { boxes: ClipBox[]; k: number; unit: number; camera: boolean; toProject: (e: Pointer) => { x: number; y: number }; view: OverlayView | null }) {
  const tool = useEditor((s) => s.lineTool)
  const edit = useEditor((s) => s.lineEdit)
  const id = useEditor((s) => s.lineTool ? s.lineTool.clipId : s.selection.length === 1 ? s.selection[0] : null)
  const clip = useEditor((s) => s.clips.find((c) => c.id === id))
  const locked = useEditor((s) => !!clip && effectiveLocked(s.clips, clip))
  const project = useEditor((s) => s.project)
  const playing = useEditor((s) => s.playing)
  const time = useEditor((s) => s.time)
  const points = useEditor((s) => s.linePoints)
  const clips = useEditor((s) => s.clips)

  // Выделили другое — рисование заканчивается, правка точек тоже
  useEffect(() => useEditor.subscribe((s, prev) => {
    if (s.selection === prev.selection && s.clips === prev.clips) return
    const main = s.selection[s.selection.length - 1]
    if (s.lineTool && s.selection.length && main !== s.lineTool.clipId) endLineTool()
    if (s.lineEdit && (s.selection.length !== 1 || main !== s.lineEdit)) useEditor.setState({ lineEdit: null })
    if (!s.lineEdit && s.linePoints.length) useEditor.setState({ linePoints: [] })
  }), [])

  // ⌘Z пером убирает последнюю точку, Esc от руки — отмена. Enter и Esc пера ловит само перо
  const drawing = !!tool
  useEffect(() => {
    if (!drawing) return
    const key = (e: KeyboardEvent) => {
      const t = useEditor.getState().lineTool
      if (!t || (e.target as HTMLElement | null)?.closest('input, textarea, select')) return
      const undo = e.code === 'KeyZ' && (e.metaKey || e.ctrlKey) && t.kind === 'pen'
      if (!undo && !(e.code === 'Escape' && t.kind === 'free')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!undo) endLineTool()
      else if (!e.shiftKey) penUndo()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [drawing])

  if (!view) return null
  const svg = (mode: string, children: React.ReactNode) => <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" data-line-overlay={mode}>{children}</svg>
  const screen = (frame: LayerFrame) => (x: number, y: number): P2 | null => {
    const q = toStage(frame, view, x, y)
    return q ? [q[0] * k, q[1] * k] : null
  }
  const local = (frame: LayerFrame) => (e: Pointer): P2 | null => {
    const q = toProject(e)
    return fromStage(frame, view, q.x, q.y)
  }
  // Точки, как они показаны: привязанные — со сдвигом за объектом
  const line = clip?.kind === 'line' ? { ...clip, path: pinnedPathAt(clips, clip, time, project.fps, project) } : null

  if (tool?.kind === 'free') return svg('free', <FreeStroke frame={drawFrame(project)} view={view} k={k} toScreen={screen(drawFrame(project))} fromPointer={local(drawFrame(project))} />)

  if (tool?.kind === 'pen') {
    const frame = drawFrame(project)
    return svg('pen', <PathOverlay value={line ? toFlat(line.path) : []} closed={line?.path.closed ?? false} drawing color={COLOR} toScreen={screen(frame)} fromPointer={local(frame)}
      onChange={(v) => line && setLinePath(line.id, v)}
      onAppend={penAppend}
      onInsert={(s, u) => line && insertLinePoint(line.id, s, u)}
      onRemove={(idx) => line && removeLinePoints(line.id, idx, 1)}
      onClose={() => { if (line) setLinePath(line.id, toFlat(line.path), true); endLineTool() }}
      onFinish={endLineTool}
      onExit={endLineTool}
      onDelete={() => { if (line) deleteClips([line.id], false); endLineTool() }} />)
  }

  if (!line || playing || locked) return null
  const box = boxes.find((b) => b.id === line.id && !b.group)
  const base = frameOf(line, boxes, project)
  if (!base || !box) return null
  // Линия с глубиной: рамка смотрит на камеру, а точки живут в плоскости самого слоя
  const frame = { ...base, m4: box.layer ?? base.m4 }
  const z = lineDepthAt(line, time, project.fps || 30, line.path.points.length)
  const screen3 = (x: number, y: number, zz: number): P2 | null => {
    const q = toScreen(view.pose, applyMat4(frame.m4, x, y, zz), view.project)
    return q.depth > 1e-3 ? [q.x * k, q.y * k] : null
  }
  /** Указатель на плоскость слоя, сдвинутую на глубину точки. */
  const at = (e: Pointer, zz: number): P2 | null => {
    const inv = invMat4(frame.m4)
    const q = toProject(e)
    const hit = inv && rayPlane(rayAt(view.pose, q.x, q.y, view.project), applyMat4(frame.m4, 0, 0, zz), v3.norm(applyDir(frame.m4, 0, 0, 1)))
    if (!hit || !inv) return null
    const l = applyMat4(inv, ...hit)
    return [l[0], l[1]]
  }
  if (edit === line.id) {
    const sel = points.filter((i) => i < line.path.points.length)
    return svg('edit', <>
      <PathOverlay value={toFlat(line.path)} closed={line.path.closed} drawing={false} color={COLOR} toScreen={screen(frame)} fromPointer={local(frame)}
      depth={z} toScreen3={screen3} fromPointerAt={at} selected={sel} onSelect={(v) => useEditor.setState({ linePoints: v })}
      onChange={(v) => setShownLinePath(line.id, v)}
      onAppend={() => {}}
      onInsert={(s, u) => insertLinePoint(line.id, s, u)}
      onRemove={(idx) => removeLinePoints(line.id, idx)}
      onClose={() => {}}
      onFinish={() => {}}
      onExit={() => useEditor.setState({ lineEdit: null })}
      onDelete={() => { useEditor.setState({ lineEdit: null }); deleteClips([line.id], false) }} />
      {line.tool3d && sel.length > 0 && <PointGizmo m4={frame.m4} value={toFlat(line.path)} depth={z} selected={sel} camera={camera} pose={view.pose} size={view.project} k={k} unit={unit} toProject={toProject}
        onMove={(delta, start) => setLinePoints(line.id, sel, delta, start)} />}
      <Pins line={line} z={z} toScreen={screen3} />
    </>)
  }
  return svg('guide', <><Guide line={line} z={z} toScreen={screen3} /><Pins line={line} z={z} toScreen={screen3} /></>)
}

/** Точки, что едут за точкой слежения: кольцо цвета точки слежения вокруг ручки. Мышь не ловит. */
function Pins({ line, z, toScreen }: { line: LineClip; z: number[]; toScreen: (x: number, y: number, z: number) => P2 | null }) {
  const clips = useEditor((s) => s.clips)
  const tracks = allTracks(clips)
  return <>{line.pins.map((pin) => {
    const q = line.path.points[pin.point], at = q && toScreen(q.p[0], q.p[1], z[pin.point] ?? 0)
    const k = tracks.findIndex((x) => x.video.id === pin.videoId && x.track.id === pin.trackId)
    if (!at || k < 0) return null
    const color = trackColor(tracks[k].video.tracks.indexOf(tracks[k].track))
    return <circle key={pin.point} data-line-pin={pin.point} cx={at[0]} cy={at[1]} r={9} fill="none" stroke={color} strokeWidth={1.5} pointerEvents="none" />
  })}</>
}

/** Тонкий путь выделенной линии, как контур выделенного слоя-фигуры в AE. Мышь не ловит. */
function Guide({ line, z, toScreen }: { line: LineClip; z: number[]; toScreen: (x: number, y: number, z: number) => P2 | null }) {
  const pts = (hasDepth(z) ? cubics3(line.path, z).flatMap((c, s) => Array.from({ length: s ? 24 : 25 }, (_, k) => cubic3At(c, (k + (s ? 1 : 0)) / 24)))
    : polyline(toFlat(line.path), line.path.closed, 24).map((q) => [q[0], q[1], 0])).map((q) => toScreen(q[0], q[1], q[2])).filter((q): q is P2 => !!q)
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + (line.path.closed && pts.length ? 'Z' : '')
  return <path data-line-guide={line.id} d={d} fill="none" stroke={COLOR} strokeWidth={1.25} strokeLinejoin="round" pointerEvents="none" />
}

/** Штрих от руки: точки в плоскости рисования, на экране — уже сглаженный тонкий след; отпустил — линия из него. */
export function FreeStroke({ frame, view, k, toScreen, fromPointer, onStroke, exact = false }: { frame: LayerFrame; view: OverlayView; k: number; toScreen: (x: number, y: number) => P2 | null; fromPointer: (e: Pointer) => P2 | null; onStroke?: (pts: P2[], unit: number) => void; exact?: boolean }) {
  const [pts, setPts] = useState<P2[] | null>(null)
  const stroke = useRef<{ pts: P2[]; last: P2; length: number; unit: number } | null>(null)
  const amount = useEditor((s) => s.freehandSmooth)
  const smooth = (s: { pts: P2[]; unit: number }) => { const f = freehandParams(amount); return smoothStroke(s.pts, f.sigma * s.unit, f.step * s.unit) }
  const down = (e: RPointerEvent<SVGRectElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = fromPointer(e)
    if (!q) return
    // Плавность задана в экранных пикселях: в единицы плоскости — там, где начат штрих
    stroke.current = { pts: [q], last: [e.clientX, e.clientY], length: 0, unit: 1 / (k * stageScale(frame, view, q[0], q[1])) }
    setPts([q])
  }
  const move = (e: RPointerEvent<SVGRectElement>) => {
    const s = stroke.current
    if (!s) return
    const all = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const ev of all.length ? all : [e.nativeEvent]) {
      const d = Math.hypot(ev.clientX - s.last[0], ev.clientY - s.last[1])
      if (d < 1.5) continue
      const q = fromPointer(ev)
      if (!q) continue
      s.pts.push(q)
      s.last = [ev.clientX, ev.clientY]
      s.length += d
    }
    setPts(exact ? s.pts.slice() : smooth(s))
  }
  const up = () => {
    const s = stroke.current
    stroke.current = null
    setPts(null)
    // Случайный клик линии не создаёт
    if (s && s.pts.length >= 2 && s.length >= 6) {
      if (onStroke) onStroke(s.pts, s.unit)
      else addStrokeLine(s.pts, amount, s.unit)
    }
  }
  const trail = (pts ?? []).map((q) => toScreen(q[0], q[1])).filter((q): q is P2 => !!q)
  return <>
    <rect data-line-canvas="" x={-1e4} y={-1e4} width={2e4} height={2e4} fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    {trail.length > 1 && <polyline data-line-trail="" points={trail.map((q) => q.join(',')).join(' ')} fill="none" stroke={COLOR} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />}
  </>
}
