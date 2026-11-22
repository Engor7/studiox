/// Рамки трека на холсте (как трекер AE): внутренний квадрат — что отслеживать, внешний пунктир — где искать.
/// Тянешь внутри — рамка встаёт на деталь на этом кадре (отсюда считают «Вперёд» и «Назад»), уголки меняют размер.
/// Траектория — точки по кадрам файла, потерянные — пустые. Рамки и точки в плоскости видео: идут за ним в перспективе.
import { useEffect, useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { aimUnder } from '../../lib/cameraFocus'
import { holdHistory } from '../../lib/history'
import { frameOf, fromStage, toStage, type OverlayView } from '../../lib/layerOverlay'
import { activeTrack, attachCandidates, attachToTrack, boxesAt, currentFrame, moveTrackBox, resizeTrackBox, useTracking } from '../../lib/tracking'
import { fileFrame, trackStatus } from '../../lib/trackKeys'
import type { ClipBox } from '../../lib/project'
import type { VideoClip } from '../../lib/types'

type P2 = [number, number]
const COLORS = ['#ffd24a', '#5ee0ff']
const SHADOW = { filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9))' }

interface Drag { kind: 'move' | 'inner' | 'outer'; i: number; p0: P2; at0: P2; r0: number; R0: number }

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
  const nul = activeTrack(clips, selection, active)
  useEffect(() => {
    if (!pick) return
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); useTracking.setState({ pick: null }) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [pick])
  useEffect(() => () => { release.current?.(); release.current = null }, [nul?.id])
  useEffect(() => { if (pick && pick !== nul?.id) useTracking.setState({ pick: null }) }, [pick, nul?.id])
  const video = nul && clips.find((c): c is VideoClip => c.id === nul.tracker.clipId && c.kind === 'video')
  const asset = video && assets[video.assetId]
  if (hidden || !nul || !video || !asset || asset.kind !== 'video' || !view) return null
  const frame = frameOf(video, boxes, project)
  if (!frame) return null

  if (pick === nul.id) {
    const ok = new Set(attachCandidates(clips, nul.id).map((c) => c.id))
    return <div data-track-picker="" className="pointer-events-auto absolute inset-0 z-30" style={{ cursor: 'crosshair' }} onPointerDown={(e) => {
      if (e.button !== 0) return
      e.preventDefault(); e.stopPropagation()
      const p = toProject(e)
      const id = aimUnder(boxes.filter((b) => ok.has(b.id) || b.path.some((x) => ok.has(x))), clips, view.pose, view.project, p.x, p.y)
      const target = id && (ok.has(id) ? id : boxes.find((b) => b.id === id)?.path.find((x) => ok.has(x)))
      if (target) attachToTrack(nul.id, [target])
      useTracking.setState({ pick: null })
    }} />
  }

  const cur = currentFrame(video, asset, time)
  const W = asset.width, H = asset.height, short = Math.min(W, H)
  const fw = frame.x1 - frame.x0, fh = frame.y1 - frame.y0
  const local = (p: P2): P2 => [frame.x0 + p[0] * fw, frame.y0 + p[1] * fh]
  const S = (p: P2): P2 | null => {
    const q = toStage(frame, view, ...local(p))
    return q ? [q[0] * k, q[1] * k] : null
  }
  const fileAt = (e: { clientX: number; clientY: number }): P2 | null => {
    const q = toProject(e)
    const l = fromStage(frame, view, q.x, q.y)
    return l ? [(l[0] - frame.x0) / fw, (l[1] - frame.y0) / fh] : null
  }
  const shown = cur ? boxesAt(nul.tracker, cur.t) : null
  const busy = !!run
  const label = shown && S([shown.p[0][0] - nul.tracker.boxes[0].R * short / W, shown.p[0][1] - nul.tracker.boxes[0].R * short / H])

  // Траектория каждой рамки: посчитанные кадры — точки, потерянные — пустые точки на прямой между соседними посчитанными
  const status = trackStatus(nul.tracker, asset.frameTimes)
  const goodList = nul.tracker.samples.filter((s) => s.q > 0).map((s) => ({ i: fileFrame(asset.frameTimes, s.t), p: s.p })).sort((a, b) => a.i - b.i)
  const trails = nul.tracker.boxes.map((_, j) => {
    const dots: { s: P2; lost: boolean; i: number }[] = []
    let gi = 0
    status.forEach((st, i) => {
      if (st === 'none') return
      while (gi < goodList.length && goodList[gi].i < i) gi++
      const here = goodList[gi]?.i === i ? goodList[gi] : null
      let p: P2
      if (st === 'good' && here) p = here.p[j]
      else {
        const a = goodList[gi - 1], n = goodList[gi]
        p = a && n ? [a.p[j][0] + (n.p[j][0] - a.p[j][0]) * (i - a.i) / (n.i - a.i), a.p[j][1] + (n.p[j][1] - a.p[j][1]) * (i - a.i) / (n.i - a.i)] : (a ?? n)?.p[j] ?? [0.5, 0.5]
      }
      const sp = S(p)
      if (sp) dots.push({ s: sp, lost: !(st === 'good' && here), i })
    })
    return dots
  })

  const down = (e: RPointerEvent<SVGElement>, kind: Drag['kind'], i: number) => {
    if (e.button !== 0 || busy || !shown) return
    const p = fileAt(e)
    if (!p) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    release.current?.()
    release.current = holdHistory()
    const b = nul.tracker.boxes[i]
    drag.current = { kind, i, p0: p, at0: shown.p[i], r0: b.r, R0: b.R }
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current, p = d && fileAt(e)
    if (!d || !p) return
    if (d.kind === 'move') moveTrackBox(nul.id, d.i, [d.at0[0] + p[0] - d.p0[0], d.at0[1] + p[1] - d.p0[1]])
    else {
      // Квадрат в пикселях файла: размер — по дальней оси от центра
      const half = Math.max(Math.abs(p[0] - d.at0[0]) * W, Math.abs(p[1] - d.at0[1]) * H) / short
      resizeTrackBox(nul.id, d.i, d.kind === 'inner' ? { r: half, R: Math.max(d.R0, half * 1.2) } : { R: half })
    }
  }
  const end = () => { drag.current = null; release.current?.(); release.current = null }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const poly = (pts: (P2 | null)[]) => pts.every(Boolean) ? (pts as P2[]).map((p) => p.join(',')).join(' ') : null
  const square = (c: P2, r: number) => {
    const rx = r * short / W, ry = r * short / H
    return [S([c[0] - rx, c[1] - ry]), S([c[0] + rx, c[1] - ry]), S([c[0] + rx, c[1] + ry]), S([c[0] - rx, c[1] + ry])]
  }

  return <svg data-track-overlay={nul.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {trails.map((dots, j) => dots.length > 1 && <g key={j} data-track-path={j}>
      {runs(dots).map((r, k) => <g key={k}>
        <polyline points={r.pts} fill="none" stroke="#111" strokeOpacity={0.45} strokeWidth={3} />
        <polyline points={r.pts} fill="none" stroke={COLORS[j]} strokeOpacity={r.lost ? 0.8 : 0.55} strokeWidth={1} strokeDasharray={r.lost ? '3 3' : undefined} />
      </g>)}
      {dots.map((d) => d.lost
        ? <circle key={d.i} data-track-dot="lost" cx={d.s[0]} cy={d.s[1]} r={3.2} fill="rgba(0,0,0,0.35)" stroke={COLORS[j]} strokeWidth={1.3} style={SHADOW} />
        : <circle key={d.i} data-track-dot="good" cx={d.s[0]} cy={d.s[1]} r={1.7} fill={COLORS[j]} style={SHADOW} />)}
    </g>)}
    {shown && nul.tracker.boxes.map((b, i) => {
      const c = shown.p[i]
      const inner = square(c, b.r), outer = square(c, b.R)
      const pi = poly(inner), po = poly(outer), center = S(c)
      if (!pi || !po || !center) return null
      const color = COLORS[i] ?? COLORS[0]
      return <g key={i} data-track-box={i} data-track-hold={shown.hold ? '' : undefined} style={SHADOW} opacity={shown.hold ? 0.7 : 1}>
        <polygon points={po} fill="none" stroke={color} strokeWidth={1} strokeDasharray="5 4" />
        <polygon data-track-inner={i} points={pi} fill="rgba(0,0,0,0.001)" stroke={color} strokeWidth={1.5} pointerEvents="all" style={{ cursor: busy ? 'default' : 'move' }} onPointerDown={(e) => down(e, 'move', i)} {...handlers}>
          <title>Тяни на деталь · отсюда считают «Вперёд» и «Назад»</title>
        </polygon>
        <path d={`M${center[0] - 4} ${center[1]}H${center[0] + 4}M${center[0]} ${center[1] - 4}V${center[1] + 4}`} stroke={color} strokeWidth={1.2} />
        {nul.tracker.boxes.length > 1 && <text x={inner[0]![0] + 3} y={inner[0]![1] - 4} fill={color} fontSize={10} fontWeight={600}>{i + 1}</text>}
        {!busy && inner.map((q, j) => q && <rect key={`i${j}`} data-track-corner={`inner-${i}`} x={q[0] - 3.5} y={q[1] - 3.5} width={7} height={7} fill={color} pointerEvents="all" style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => down(e, 'inner', i)} {...handlers}><title>Размер образца</title></rect>)}
        {!busy && outer.map((q, j) => q && <rect key={`o${j}`} data-track-corner={`outer-${i}`} x={q[0] - 3} y={q[1] - 3} width={6} height={6} fill="#111" stroke={color} strokeWidth={1} pointerEvents="all" style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => down(e, 'outer', i)} {...handlers}><title>Где искать</title></rect>)}
      </g>
    })}
    {run?.nullId === nul.id && label && <text data-track-run-label="" x={label[0]} y={label[1] - 7} fill="#fff" fontSize={11} fontWeight={600} style={SHADOW}>Кадр {run.frame} из {run.total}</text>}
  </svg>
}

/** Отрезки траектории: посчитанные подряд — сплошные, через потерянные — пунктир. Соседние отрезки делят крайнюю точку. */
function runs(dots: { s: P2; lost: boolean }[]) {
  const out: { pts: P2[]; lost: boolean }[] = []
  for (let i = 1; i < dots.length; i++) {
    const lost = dots[i - 1].lost || dots[i].lost, last = out[out.length - 1]
    if (last && last.lost === lost) last.pts.push(dots[i].s)
    else out.push({ pts: [dots[i - 1].s, dots[i].s], lost })
  }
  return out.map((r) => ({ pts: r.pts.map((p) => p.join(',')).join(' '), lost: r.lost }))
}
