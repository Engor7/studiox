/// Точка слежения на холсте: одна рамка — что отслеживать (где искать — само, не рисуется). Тянешь внутри — рамка
/// встаёт на объект на этом кадре (отсюда считают «Вперёд» и «Назад»), уголки — размер. После расчёта рамка растёт
/// и поворачивается вместе с объектом. Путь — одна тонкая плавная линия, где точка потеряна — пунктир. Другие точки
/// видео — кружки: клик делает точку выбранной. Пипетка «Привязать слой» — клик по слою на холсте.
import { useEffect, useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { aimUnder } from '../../lib/cameraFocus'
import { holdHistory } from '../../lib/history'
import { frameOf, fromStage, toStage, type OverlayView } from '../../lib/layerOverlay'
import { activeTrackOf, boxAt, currentFrame, followCandidates, moveTrackBox, resizeTrackBox, setActiveTrack, setFollow, trackColor, useTracking } from '../../lib/tracking'
import { videoPartAt } from '../../lib/sameFile'
import { trackAt, trackPath } from '../../lib/trackData'
import type { ClipBox } from '../../lib/project'

type P2 = [number, number]
const SHADOW = { filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9))' }

interface Drag { kind: 'move' | 'size'; p0: P2; at0: P2; scale: number }

export function TrackOverlay({ boxes, k, toProject, view, hidden }: { boxes: ClipBox[]; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; view: OverlayView | null; hidden: boolean }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const assets = useEditor((s) => s.assets)
  const active = useTracking((s) => s.active)
  const run = useTracking((s) => s.run)
  const pick = useTracking((s) => s.pick)
  const drag = useRef<Drag | null>(null)
  const release = useRef<(() => void) | null>(null)
  const picked = clips.find((c) => c.id === selection[selection.length - 1])
  // Составной клип: рамка — у его видео, что сейчас в кадре (точки у частей одного файла общие)
  const sel = videoPartAt(clips, picked, time) ?? picked
  const video = sel?.kind === 'video' && sel.tracks.length ? sel : undefined
  const track = video && activeTrackOf(video, active)
  useEffect(() => {
    if (!pick) return
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); useTracking.setState({ pick: null }) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [pick])
  useEffect(() => () => { release.current?.(); release.current = null }, [track?.id])
  useEffect(() => { if (pick && pick.videoId !== video?.id) useTracking.setState({ pick: null }) }, [pick, video?.id])
  const asset = video && assets[video.assetId]
  if (hidden || !video || !track || !asset || asset.kind !== 'video' || !view) return null
  const frame = frameOf(video, boxes, project)
  if (!frame) return null

  if (pick?.videoId === video.id) {
    const ok = new Set(followCandidates(clips, video.id).map((c) => c.id))
    return <div data-track-picker="" className="pointer-events-auto absolute inset-0 z-30" style={{ cursor: 'crosshair' }} onPointerDown={(e) => {
      if (e.button !== 0) return
      e.preventDefault(); e.stopPropagation()
      const p = toProject(e)
      const id = aimUnder(boxes.filter((b) => ok.has(b.id) || b.path.some((x) => ok.has(x))), clips, view.pose, view.project, p.x, p.y)
      const target = id && (ok.has(id) ? id : boxes.find((b) => b.id === id)?.path.find((x) => ok.has(x)))
      if (target) setFollow([target], { videoId: video.id, trackId: pick.trackId })
      useTracking.setState({ pick: null })
    }} />
  }

  const cur = currentFrame(video, asset, time)
  const W = track.w, H = track.h, short = Math.min(W, H)
  const fw = frame.x1 - frame.x0, fh = frame.y1 - frame.y0
  const S = (p: P2): P2 | null => {
    const q = toStage(frame, view, frame.x0 + p[0] * fw, frame.y0 + p[1] * fh)
    return q ? [q[0] * k, q[1] * k] : null
  }
  const fileAt = (e: { clientX: number; clientY: number }): P2 | null => {
    const q = toProject(e)
    const l = fromStage(frame, view, q.x, q.y)
    return l ? [(l[0] - frame.x0) / fw, (l[1] - frame.y0) / fh] : null
  }
  const shown = cur ? boxAt(track, cur.t) : null
  const busy = !!run
  const color = trackColor(video.tracks.indexOf(track))
  // Рамка с масштабом и поворотом точки: углы в пикселях файла → доли кадра
  const scale = shown ? Math.hypot(shown.a, shown.b) : 1
  const corners = shown ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const h = track.r * short
    const x = shown.x * W + shown.a * u * h - shown.b * v * h, y = shown.y * H + shown.b * u * h + shown.a * v * h
    return S([x / W, y / H])
  }) : []
  const center = shown && S([shown.x, shown.y])
  const poly = corners.every(Boolean) ? (corners as P2[]).map((p) => p.join(',')).join(' ') : null

  // Путь — плавная линия по сглаженным местам; разрыв (потеряна) — пунктир между краями
  const path = trackPath(track)
  const solid: string[] = [], gaps: string[] = []
  let seg: P2[] = []
  let prev: P2 | null = null
  for (const p of path) {
    if (!p) { if (seg.length > 1) solid.push(seg.map((q) => q.join(',')).join(' ')); seg = []; continue }
    const q = S([p.x, p.y])
    if (!q) continue
    if (!seg.length && prev) gaps.push(`${prev.join(',')} ${q.join(',')}`)
    seg.push(q)
    prev = q
  }
  if (seg.length > 1) solid.push(seg.map((q) => q.join(',')).join(' '))

  const down = (e: RPointerEvent<SVGElement>, kind: Drag['kind']) => {
    if (e.button !== 0 || busy || !shown) return
    const p = fileAt(e)
    if (!p) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    release.current?.()
    release.current = holdHistory()
    drag.current = { kind, p0: p, at0: [shown.x, shown.y], scale }
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current, p = d && fileAt(e)
    if (!d || !p) return
    if (d.kind === 'move') moveTrackBox(video.id, track.id, [d.at0[0] + p[0] - d.p0[0], d.at0[1] + p[1] - d.p0[1]])
    // Квадрат в пикселях файла: размер — по дальней оси от центра, без масштаба точки
    else resizeTrackBox(video.id, track.id, Math.max(Math.abs(p[0] - d.at0[0]) * W, Math.abs(p[1] - d.at0[1]) * H) / short / d.scale)
  }
  const end = () => { drag.current = null; release.current?.(); release.current = null }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const others = video.tracks.filter((t) => t !== track).map((t) => {
    const p = cur && trackAt(t, cur.t)
    return { t, s: p && S([p.x, p.y]), color: trackColor(video.tracks.indexOf(t)) }
  })
  const top = corners.length ? (corners.filter(Boolean) as P2[]).reduce((a, b) => (b[1] < a[1] ? b : a)) : null

  return <svg data-track-overlay={track.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <g data-track-path="" style={SHADOW}>
      {solid.map((pts, i) => <polyline key={i} points={pts} fill="none" stroke={color} strokeOpacity={0.7} strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />)}
      {gaps.map((pts, i) => <polyline key={`g${i}`} data-track-gap="" points={pts} fill="none" stroke={color} strokeOpacity={0.7} strokeWidth={1.25} strokeDasharray="3 4" />)}
    </g>
    {others.map(({ t, s, color: c }) => s && <g key={t.id} data-track-other={t.id} style={{ ...SHADOW, cursor: 'pointer' }} pointerEvents="all"
      onPointerDown={(e) => { e.stopPropagation(); setActiveTrack(video, t.id) }}>
      <circle cx={s[0]} cy={s[1]} r={5} fill="rgba(0,0,0,0.35)" stroke={c} strokeWidth={1.5} />
      <title>{t.name} — выбрать</title>
    </g>)}
    {shown && poly && center && <g data-track-box="" data-track-hold={shown.hold ? '' : undefined} style={SHADOW}>
      <polygon points={poly} fill="rgba(0,0,0,0.001)" stroke={color} strokeWidth={1.5} strokeDasharray={shown.hold ? '4 3' : undefined} pointerEvents="all"
        style={{ cursor: busy ? 'default' : 'move' }} onPointerDown={(e) => down(e, 'move')} {...handlers}>
        <title>Тяни на объект · отсюда считают «Вперёд» и «Назад»</title>
      </polygon>
      <circle cx={center[0]} cy={center[1]} r={2.2} fill={color} />
      {!busy && corners.map((q, j) => q && <rect key={j} data-track-corner={j} x={q[0] - 3.5} y={q[1] - 3.5} width={7} height={7} rx={1.5} fill={color} pointerEvents="all"
        style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => down(e, 'size')} {...handlers}><title>Размер рамки</title></rect>)}
      {top && <g data-track-label="" transform={`translate(${top[0]} ${top[1] - 10})`}>
        <rect x={-4} y={-11} width={(run?.trackId === track.id ? 92 : track.name.length * 6.4 + 8)} height={15} rx={4} fill={color} />
        <text x={0} y={0} fill="#111" fontSize={10.5} fontWeight={600}>{run?.trackId === track.id ? `Кадр ${run.frame} из ${run.total}` : track.name}</text>
      </g>}
    </g>}
  </svg>
}
