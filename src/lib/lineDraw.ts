/// Новая линия: готовой формой, пером и от руки; правка точек выделенной линии на холсте.
/// Новая линия ложится в плоскость кадра (Z = 0), её позиция — середина рамки пути. Плейхед остаётся на месте.
/// Всё рисование пером — один шаг отмены: история держится от первой точки до конца.
import { mapVector } from './vectorMap'
import { notify, useEditor } from '../store/editor'
import { fromFlat, insertPoint, STRIDE, toFlat, type BezierPath, type P2 } from './bezier'
import { deleteClips } from './cuts'
import { batchHistory, holdHistory } from './history'
import { centered, fitFreehand, lineForm, type LineFormId } from './lineShapes'
import { patchSelectedClips } from './selectionActions'
import { newLineClip } from './project'
import { playback } from './playback'
import { frameStart } from './timecode'
import type { LayerFrame } from './layerOverlay'
import { partAt, trackOwner, trackParts } from './sameFile'
import type { LineClip, LinePin, PathValue, Vec3 } from './types'
import { pinShifts, pinsAfterInsert, pinsAfterRemove, shiftFlat } from './linePins'
import { makeAnim } from './enterExit'
import { setAnimation } from './animationActions'
import { selectedClips } from './selection'
import { linePathAt, mapContour } from './contour'
import { writeProp } from './keys'
import { paintAt } from './paint'
import { lineName } from './vectorShape'
import { cubic3At, cubics3, lineDepthAt } from './line3d'

const st = () => useEditor.getState()
const lineOf = (id: string | null | undefined) => {
  const c = id ? st().clips.find((x) => x.id === id) : undefined
  return c?.kind === 'line' ? c : null
}
const startTime = () => frameStart(st().time, st().project.fps || 30)

/** Появление новой линии: прорисовкой с плейхеда или сразу целиком — как выбрано в меню линии. */
const enterOf = (): Partial<LineClip> => st().lineDrawIn ? {} : { enter: null }

/** Кнопка «Линия»: S-кривая через кадр. */
export function addLine() {
  const s = st()
  s.addClip(newLineClip(s.project, startTime(), enterOf()))
}

/** Прорисовка при появлении у выделенных линий: включить (за секунду) или убрать — линия видна сразу. Один шаг отмены. */
export function setLineDrawIn(clipId: string, on: boolean) {
  const fps = st().project.fps || 30
  batchHistory(() => {
    for (const c of selectedClips(clipId)) if (c.kind === 'line') setAnimation(c.id, 'enter', on ? makeAnim('draw', Math.round(fps)) : null)
  })
}

/** Плоскость рисования новой линии: кадр, (0, 0) — его середина. */
export function drawFrame(project: { width: number; height: number }): LayerFrame {
  const w = project.width / 2, h = project.height / 2
  return { m4: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, w, h, 0, 1], x0: -w, y0: -h, x1: w, y1: h }
}

/** Линия по пути в плоскости рисования: путь — вокруг своей середины, позиция — туда, где его нарисовали. */
function placed(path: BezierPath): Partial<LineClip> & { position: Vec3 } {
  const P = st().project, c = centered(path)
  return { path: c.path, position: [P.width / 2 + c.center[0], P.height / 2 + c.center[1], 0] }
}

export function addLineForm(id: LineFormId) {
  const s = st(), P = s.project
  s.addClip(newLineClip(P, startTime(), { path: lineForm(id, P.width, P.height), ...enterOf() }))
}

let release: (() => void) | null = null

/** Перо или от руки: выделение снимается, следующая линия ляжет поверх всех слоёв. */
export function startLineTool(kind: 'pen' | 'free') {
  endLineTool()
  if (st().playing) playback.pause()
  st().select(null)
  useEditor.setState({ lineTool: { kind, clipId: null }, lineEdit: null, maskSel: null, fxEdit: null, paintEdit: null })
  notify(kind === 'pen' ? 'Перо: клик — точка, тяни — изгиб, клик по первой точке — замкнуть · Enter — готово' : 'От руки: веди мышью по холсту · Esc — отмена')
}

/** Новая точка пера в конец. Первая создаёт слой. */
export function penAppend(x: number, y: number) {
  const tool = st().lineTool
  if (!tool) return
  const c = lineOf(tool.clipId)
  if (!c) {
    release ??= holdHistory()
    const line = newLineClip(st().project, startTime(), { path: { points: [{ p: [x, y], i: [0, 0], o: [0, 0] }], closed: false }, ...enterOf() })
    useEditor.setState({ lineTool: { ...tool, clipId: line.id } })
    st().addClip(line)
    return
  }
  st().updateClip(c.id, { path: { ...c.path, points: [...c.path.points, { p: [x, y], i: [0, 0], o: [0, 0] }] } } as Partial<LineClip>)
}

/** ⌘Z во время рисования пером: убрать последнюю точку; убрали единственную — слоя нет, перо остаётся. */
export function penUndo() {
  const tool = st().lineTool, c = lineOf(tool?.clipId)
  if (!tool || !c) return
  if (c.path.points.length > 1) return st().updateClip(c.id, { path: { points: c.path.points.slice(0, -1), closed: false } } as Partial<LineClip>)
  deleteClips([c.id], false)
  useEditor.setState({ lineTool: { ...tool, clipId: null } })
}

/** Закончить рисование: меньше двух точек — линии нет, иначе путь встаёт вокруг своей середины. */
export function endLineTool() {
  const tool = st().lineTool
  if (!tool) return
  const c = lineOf(tool.clipId)
  if (c && c.path.points.length < 2) deleteClips([c.id], false)
  else if (c) {
    const { path, center } = centered(c.path)
    st().updateClip(c.id, { path, ...(c.fillOn && path.closed ? { enter: null } : {}), props: mapVector(c, 'position', v => [v[0] + center[0], v[1] + center[1], v[2]], v => v).props } as Partial<LineClip>)
  }
  useEditor.setState({ lineTool: null })
}

// Рисование пером — один шаг истории. Закончилось как угодно (готово, отмена, другой проект) — шаг закрывается
useEditor.subscribe((s, prev) => {
  if (!prev.lineTool || s.lineTool) return
  release?.()
  release = null
})

/**
 * Штрих от руки (точки в плоскости рисования) → линия с плавностью amount; unit — единиц плоскости на экранный пиксель.
 * Исходный штрих остаётся у линии: по нему потом меняется плавность готовой линии.
 */
export function addStrokeLine(raw: P2[], amount: number, unit: number) {
  const first = fitFreehand(raw, amount, unit)
  if (first.points.length < 2) return null
  const { position } = placed(first)
  const P = st().project, cx = position[0] - P.width / 2, cy = position[1] - P.height / 2
  // Штрих — в координатах слоя вокруг середины пути, сотые доли пикселя; путь строится уже из него,
  // поэтому та же плавность потом даёт тот же путь до последнего знака
  const pts = raw.flatMap(([x, y]) => [Math.round((x - cx) * 100) / 100, Math.round((y - cy) * 100) / 100])
  const closed = raw.length > 5 && Math.hypot(raw.at(-1)![0] - raw[0][0], raw.at(-1)![1] - raw[0][1]) <= 12 * unit && raw.reduce((d, p, i) => d + (i ? Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) : 0), 0) > 60 * unit
  const path = strokePath(pairs(pts), amount, unit, closed)
  const line = newLineClip(P, startTime(), { path, fillOn: closed, ...(closed ? { enter: null } : enterOf()), stroke: { pts, smooth: amount, unit } }, { position })
  useEditor.setState({ lineTool: null })
  st().addClip(line)
  return line.id
}

const pairs = (v: number[]) => Array.from({ length: v.length >> 1 }, (_, i): P2 => [v[2 * i], v[2 * i + 1]])

function strokePath(raw: P2[], amount: number, unit: number, closed: boolean) {
  const path = fitFreehand(closed ? [...raw.slice(0, -1), raw[0]] : raw, amount, unit)
  if (!closed || path.points.length < 3) return path
  const last = path.points.pop()!
  path.points[0].i = last.i
  path.closed = true
  return path
}

/** Замыкание готового контура сохраняет его краску при повторном открытии. */
export function setLineClosed(id: string, closed: boolean) {
  batchHistory(() => patchSelectedClips(id, c => {
    if (c.kind !== 'line' || c.path.closed === closed) return null
    const next = closed ? mapContour(c, 'linePath', v => v.map((x, i) => i === 2 || i === 3 || i === v.length - 2 || i === v.length - 1 ? 0 : x)) as LineClip : c
    return { ...next, name: lineName(c, closed), path: { ...next.path, closed } }
  }))
}

/** Плавность готовой линии от руки — у всех выделенных линий со штрихом: путь заново из исходного штриха. */
export function setLineSmooth(clipId: string, amount: number) {
  patchSelectedClips(clipId, (c) => {
    if (c.kind !== 'line' || !c.stroke) return null
    const path = strokePath(pairs(c.stroke.pts), amount, c.stroke.unit, c.path.closed)
    // Число точек меняется: глубина по точкам к новому пути не подходит, линия снова плоская
    // Привязки держатся за концы: середина у нового пути другая
    const last = c.path.points.length - 1
    const pins = c.pins.flatMap((p) => p.point === 0 ? [p] : p.point === last ? [{ ...p, point: path.points.length - 1 }] : [])
    return path.points.length < 2 ? null : { path, pins, props: { ...c.props, linePath: { v: [], keys: [] }, lineDepth: { v: [], keys: [] } }, stroke: { ...c.stroke, smooth: amount } } as Partial<LineClip>
  })
}

// ---------- Правка точек выделенной линии ----------

/** Сдвиг привязанных точек под плейхедом: холст и числа показывают точки с ним, в линию пишется без него. */
function shiftsNow(c: LineClip, n: number) {
  const s = st()
  return pinShifts(s.clips, c, s.time, s.project.fps || 30, s.project, n)
}

/** Правка на холсте: v — точки, как они показаны. */
export function setShownLinePath(id: string, v: PathValue) {
  const c = lineOf(id)
  if (c) setLinePath(id, shiftFlat(v, shiftsNow(c, v.length / STRIDE), -1))
}

/**
 * Выбранные точки едут за точкой слежения (target) или отвязываются (null) — без прыжка: точка остаётся, где показана
 * под плейхедом, сдвиг считается от этого кадра. Один шаг отмены.
 */
export function setLinePin(id: string, indices: number[], target: { videoId: string; trackId: string } | null) {
  const c = lineOf(id)
  if (!c || !indices.length) return
  const s = st(), fps = s.project.fps || 30, t = frameStart(s.time, fps) + 1e-6
  const flat = toFlat(linePathAt(c, s.time, fps)), n = flat.length / STRIDE
  // Видео или составной клип: точка общая у частей одного файла, момент привязки — в части, что сейчас в кадре
  const parts = target ? trackParts(s.clips, target.videoId, target.trackId) : []
  const v = parts.length ? partAt(parts, t) : undefined
  if (target && !v) return
  const shown = shiftFlat(flat, shiftsNow(c, n), 1)
  const keep = c.pins.filter((p) => !indices.includes(p.point))
  const added: LinePin[] = v && target ? indices.filter((i) => i < n).map((point) => ({ point, videoId: trackOwner(s.clips, v), trackId: target.trackId, at: v.srcIn + (t - v.start) })) : []
  const pins = [...keep, ...added].sort((a, b) => a.point - b.point)
  const base = shiftFlat(shown, pinShifts(s.clips, { ...c, pins }, s.time, fps, s.project, n), -1)
  batchHistory(() => {
    st().updateClip(id, { pins } as Partial<LineClip>)
    // Привязка с этого кадра даёт нулевой сдвиг: точки переписываются, только если старая привязка их уже сдвинула
    if (base.some((x, i) => Math.abs(x - flat[i]) > 1e-6)) setLinePath(id, base)
  })
}

/** Правка точек: исходный штрих к правленой линии больше не подходит — плавность у неё пропадает. */
export function setLinePath(id: string, v: PathValue, closed?: boolean) {
  const c = lineOf(id)
  if (!c) return
  if (st().lineTool?.clipId === id) {
    if (closed && !c.path.closed) {
      const color = paintAt(c, 'stroke', st().time, st().project.fps).color
      writeProp(id, 'fill', color.map((x, i) => i < 3 ? x + (1 - x) * 0.18 : x) as typeof color)
    }
    return st().updateClip(id, { path: fromFlat(v, closed ?? c.path.closed), name: lineName(c, closed), stroke: null, ...(closed && !c.path.closed ? { fillOn: true } : {}) } as Partial<LineClip>)
  }
  batchHistory(() => {
    writeProp(id, 'linePath', v)
    st().updateClip(id, { path: fromFlat(v, closed ?? c.path.closed), name: lineName(c, closed), stroke: null } as Partial<LineClip>)
  })
}

export function insertLinePoint(id: string, s: number, u: number) {
  const c = lineOf(id)
  if (!c) return
  if (st().lineTool?.clipId === id) return setLinePath(id, insertPoint(toFlat(c.path), s, u))
  // Глубина новой точки — там, где она на кривой в пространстве: изгиб почти не меняется
  const path = linePathAt(c, st().time, st().project.fps)
  const pins = pinsAfterInsert(c.pins, s)
  let insert = (v: PathValue) => insertPoint(v, s, u)
  if (c.pins.length && !c.props.linePath?.keys.length) {
    // Точка встаёт на показанную кривую, там, где по ней кликнули, а не на свою кривую без сдвига
    const shown = insertPoint(shiftFlat(toFlat(path), shiftsNow(c, path.points.length), 1), s, u)
    const base = shiftFlat(shown, shiftsNow({ ...c, pins }, shown.length / STRIDE), -1)
    insert = () => base
  }
  const depth = (z: number[]) => {
    const full = path.points.map((_, i) => z[i] ?? 0)
    const seg = cubics3(path, full)[s]
    return seg ? [...full.slice(0, s + 1), cubic3At(seg, u)[2], ...full.slice(s + 1)] : full
  }
  const next = { ...mapContour(c, 'linePath', insert), pins } as LineClip
  st().updateClip(id, (c.props.lineDepth?.v as number[] | undefined)?.length ? mapContour(next, 'lineDepth', depth) : next)
}

/** Убрать точки. Осталось меньше min — убрать линию, как пустой контур в редакторах графики; пока рисуешь пером, хватает одной. */
export function removeLinePoints(id: string, indices: number[], min = 2) {
  const c = lineOf(id)
  if (!c) return
  const path = linePathAt(c, st().time, st().project.fps), keep = path.points.map((_, i) => i).filter((i) => !indices.includes(i))
  if (keep.length < min) {
    useEditor.setState({ lineEdit: null })
    return deleteClips([id], false)
  }
  if (st().lineTool?.clipId === id) return setLinePath(id, keep.flatMap(i => toFlat(path).slice(i * STRIDE, i * STRIDE + STRIDE)), path.closed && keep.length > 2)
  const next = { ...mapContour(c, 'linePath', flat => keep.flatMap(i => flat.slice(i * STRIDE, i * STRIDE + STRIDE))), pins: pinsAfterRemove(c.pins, indices) } as LineClip
  st().updateClip(id, (c.props.lineDepth?.v as number[] | undefined)?.length ? mapContour(next, 'lineDepth', z => keep.map(i => z[i] ?? 0)) : next)
}

/**
 * Точные X Y Z выбранных точек: в текущем кадре, с ключами по секундомеру. axis — какая ось, value — значение,
 * delta — сдвиг от исходных (для стрелок на холсте). Одна правка — один шаг отмены.
 */
export function setLinePoints(id: string, indices: number[], change: { x?: number; y?: number; z?: number } | { dx: number; dy: number; dz: number }, base?: { v: PathValue; z: number[] }) {
  const c = lineOf(id)
  if (!c || !indices.length) return
  const s = st(), fps = s.project.fps || 30
  const own = toFlat(linePathAt(c, s.time, fps)), n = own.length / STRIDE, zNow = lineDepthAt(c, s.time, fps, n)
  // X Y и стрелки — у точки, как она показана: у привязанной со сдвигом за объектом
  const sh = shiftsNow(c, n), now = shiftFlat(own, sh, 1)
  if (base && base.v.length !== now.length) return
  const v = [...(base?.v ?? now)], nz = [...(base?.z ?? zNow)]
  for (const i of indices) {
    if (i >= n) continue
    if ('dx' in change) {
      v[i * STRIDE] += change.dx
      v[i * STRIDE + 1] += change.dy
      nz[i] += change.dz
    } else {
      if (change.x !== undefined) v[i * STRIDE] = change.x
      if (change.y !== undefined) v[i * STRIDE + 1] = change.y
      if (change.z !== undefined) nz[i] = change.z
    }
  }
  batchHistory(() => {
    if (v.some((x, i) => x !== now[i])) setLinePath(id, shiftFlat(v, sh, -1))
    if (nz.some((x, i) => x !== zNow[i])) writeProp(id, 'lineDepth', nz)
  })
}
