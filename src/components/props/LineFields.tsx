/// Открытый контур — линия со стилями и наконечниками; замкнутый — фигура с заливкой, обводкой и правкой точек.
/// Строки — из реестра, с теми же секундомерами. Стиль ставит значения свойств; наведение показывает его прорисовкой на холсте.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { TbArrowsLeftRight } from '../ui/icons'
import { useEditor, type FxPreview } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { isDynamic } from '../../lib/behaviors'
import { drawsLine, makeAnim } from '../../lib/enterExit'
import { setFxPreview } from '../../lib/effects'
import { lineShape } from '../../lib/linePath'
import { pathD } from '../../lib/lineShapes'
import { applyLineStyle, LINE_STYLES, lineStyleActive, lineStylePreview, styleValues, type LineStyleId } from '../../lib/lineStyles'
import { patchSelectedClips } from '../../lib/selectionActions'
import { batchHistory } from '../../lib/history'
import { PENS } from '../../lib/inkHeads'
import { LINE_HEADS, type LineHead } from '../../lib/lineHeads'
import { setLineClosed, setLineDrawIn, setLinePin, setLinePoints, setLineSmooth } from '../../lib/lineDraw'
import { pinnedPathAt } from '../../lib/linePins'
import { allTracks, trackColor } from '../../lib/tracking'
import { TbCurrentLocation } from '../ui/icons'
import { lineDepthAt } from '../../lib/line3d'
import { NumberField } from '../ui/NumberField'
import { isPathShape } from '../../lib/vectorShape'
import type { BezierPath } from '../../lib/bezier'
import type { LineClip } from '../../lib/types'
import { PropLine } from './PropControls'
import { PaintFields } from './PaintFields'
import { cx, Disclosure, FieldRow, Select, Toggle } from '../ui/controls'

const TAPER = ['widthStart', 'widthEnd', 'widthTaper']
const WAVE = ['waveAmp', 'waveLength', 'waveSpeed', 'waveEase']
const TRIM = ['strokeStart', 'strokeEnd', 'strokeOffset']
const SHORT: Record<string, string> = { widthStart: 'В начале', widthEnd: 'В конце', widthTaper: 'К концам', headStartSize: 'Размер в начале', headEndSize: 'Размер в конце', lineDepth: 'Глубина точек' }

export function LineFields({ clip }: { clip: LineClip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const shape = isPathShape(clip)
  const rows = (paths: string[]) => paths.map((path) => <div key={path} className="h-[28px]"><PropLine clipId={clip.id} path={path} variant="inspector" label={shape && path === 'linePath' ? 'Контур' : SHORT[path]} /></div>)
  const used = (paths: string[], neutral: Record<string, number>) => paths.some((path) => clip.props[path]?.v !== neutral[path] || isDynamic(clip.props[path]))
  const close = <div data-line-closed=""><Toggle row label="Замкнуть" checked={clip.path.closed} disabled={locked} onChange={v => setLineClosed(clip.id, v)} /></div>
  return (
    <div data-line-fields={shape ? undefined : ''} data-path-shape-fields={shape ? '' : undefined} className="min-w-0">
      <PointFields clip={clip} locked={locked} />
      {shape ? <PaintFields clip={clip} /> : <><LineStyles clip={clip} locked={locked} />{rows(['strokeWidth'])}
        <div data-line-draw-in="" title="Выключи — линия видна сразу целиком, без анимации"><Toggle row label="Прорисовка при появлении" checked={!!clip.enter && drawsLine(clip.enter)} disabled={locked} onChange={(v) => setLineDrawIn(clip.id, v)} /></div>
        {close}</>}
      <Disclosure title="Контур" defaultOpen={false}>
        {rows(['linePath', 'lineDepth'])}
        <button type="button" data-line-edit="" className="h-7 px-2 text-xs text-muted hover:text-fg" onClick={() => useEditor.setState({ lineEdit: clip.id, textCurveTool: null })}>Править точки</button>
        {shape && close}
        {shape && clip.stroke && <SmoothRow clip={clip} locked={locked} />}
      </Disclosure>
      {!shape && <>
        {clip.stroke && <SmoothRow clip={clip} locked={locked} />}
        <PaintFields clip={clip} />
        <FieldRow property label="Концы">
          <Select data-line-cap="" aria-label="Концы линии" value={clip.cap} disabled={locked} onChange={(e) => patchSelectedClips(clip.id, (c) => c.kind === 'line' ? { cap: e.target.value } as Partial<LineClip> : null)} className="w-[124px]">
            <option value="round">Скруглённые</option><option value="flat">Плоские</option>
          </Select>
        </FieldRow>
        <FieldRow property label="Наконечники">
          <HeadPicker clip={clip} end="start" locked={locked} />
          <button type="button" data-line-heads-swap="" title="Поменять наконечники местами" aria-label="Поменять наконечники местами" disabled={locked || clip.heads.start === clip.heads.end}
            onMouseDown={(e) => e.preventDefault()} onClick={() => swapHeads(clip.id)}
            className="flex h-[24px] w-[18px] items-center justify-center text-dim transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30"><TbArrowsLeftRight size={12} /></button>
          <HeadPicker clip={clip} end="end" locked={locked} />
        </FieldRow>
        {clip.heads.start !== 'none' && rows(['headStartSize'])}
        {clip.heads.end !== 'none' && rows(['headEndSize'])}
        {(clip.heads.start !== 'none' || clip.heads.end !== 'none') && <FieldRow property label="Появление">
          <Select data-line-heads-reveal="" aria-label="Когда появляются наконечники" title="Вместе с линией наконечник движется за её концом. В конце прорисовки рукописные стрелки рисуются штрихом, остальные выскакивают" value={clip.headsReveal} disabled={locked}
            onChange={(e) => { const v = e.target.value as LineClip['headsReveal']; batchHistory(() => patchSelectedClips(clip.id, (c) => c.kind === 'line' && c.headsReveal !== v ? { headsReveal: v } as Partial<LineClip> : null)) }} className="w-[150px]">
            <option value="ride">Вместе с линией</option><option value="end">В конце прорисовки</option>
          </Select>
        </FieldRow>}
        <Disclosure title="Сужение" defaultOpen={used(TAPER, { widthStart: 1, widthEnd: 1, widthTaper: 0 })}>{rows(TAPER)}</Disclosure>
      </>}
      {(!shape || used(['waveAmp'], { waveAmp: 0 }) || WAVE.some((path) => isDynamic(clip.props[path]))) && <Disclosure title="Волна" defaultOpen={!shape && (used(['waveAmp'], { waveAmp: 0 }) || WAVE.some((path) => isDynamic(clip.props[path])))}>{rows(WAVE)}</Disclosure>}
      {!shape && <Disclosure title="Прорисовка" defaultOpen={used(TRIM, { strokeStart: 0, strokeEnd: 1, strokeOffset: 0 })}>{rows(TRIM)}</Disclosure>}
      <Disclosure title="Пунктир" defaultOpen={used(['dashLength'], { dashLength: 0 })}>{rows(['dashLength', 'dashGap'])}</Disclosure>
    </div>
  )
}

/**
 * Точки, выбранные на холсте: где они в пространстве слоя. Несколько точек — числа первой, ввод ставит всем.
 * Z — глубина: больше — дальше от камеры. Пока точки не выбраны — как выбрать и как включить стрелки.
 */
function PointFields({ clip, locked }: { clip: LineClip; locked: boolean }) {
  const editing = useEditor((s) => s.lineEdit === clip.id)
  const points = useEditor((s) => s.linePoints)
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const clips = useEditor((s) => s.clips)
  const fps = project.fps || 30
  if (!editing) return null
  const path = pinnedPathAt(clips, clip, time, fps, project), n = path.points.length
  const sel = points.filter((i) => i < n)
  const z = lineDepthAt(clip, time, fps, n)
  if (!sel.length) return <p data-line-points-hint="" className="pb-2 text-[10.5px] leading-snug text-dim">
    {clip.tool3d ? 'Выбери точку на холсте: у неё появятся стрелки X Y Z, здесь — точные числа. Z — глубина: больше — дальше.' : 'Выбери точку на холсте — здесь её точные X Y Z. Включи 3D у слоя: у точки появятся стрелки, Z уводит её в глубину.'}
    {allTracks(clips).length > 0 && ' Точку можно привязать к точке слежения — она поедет за объектом.'}
  </p>
  const i = sel[0], q: [number, number, number] = [path.points[i].p[0], path.points[i].p[1], z[i]]
  return <div data-line-points={sel.join(',')}>
    <FieldRow label={sel.length > 1 ? `Точки: ${sel.length}` : `Точка ${i + 1}`}>
      {q.map((v, axis) => <span key={axis} data-line-point-axis={'xyz'[axis]}><NumberField value={v} step={1} digits={1} disabled={locked} title={`${'XYZ'[axis]} точки — тяни или введи число${axis === 2 ? '. Больше — дальше от камеры' : ''}`}
        onChange={(next) => setLinePoints(clip.id, sel, axis === 0 ? { x: next } : axis === 1 ? { y: next } : { z: next })} /></span>)}
    </FieldRow>
    <PinField clip={clip} sel={sel} locked={locked} />
  </div>
}

/**
 * «Следовать за» у выбранных точек: точка едет за точкой слежения из видео проекта, с этого кадра без прыжка.
 * Строки нет, пока в проекте нет точек слежения.
 */
function PinField({ clip, sel, locked }: { clip: LineClip; sel: number[]; locked: boolean }) {
  const clips = useEditor((s) => s.clips)
  const tracks = allTracks(clips).filter((p) => p.video.id !== clip.id)
  const pins = sel.map((i) => clip.pins.find((p) => p.point === i))
  if (!tracks.length && !pins.some(Boolean)) return null
  const key = (p?: { videoId: string; trackId: string }) => p ? `${p.videoId}|${p.trackId}` : ''
  // Разные привязки у выбранных точек — в списке пусто, выбор ставит одну всем
  const value = pins.every((p) => key(p) === key(pins[0])) ? key(pins[0]) : 'mixed'
  const on = tracks.find((p) => key({ videoId: p.id, trackId: p.track.id }) === value)
  return <div data-line-pin-field="">
    <FieldRow label="Следовать за">
      <span className="flex min-w-0 items-center gap-1.5">
        {on && <TbCurrentLocation size={12} className="shrink-0" style={{ color: trackColor(on.video.tracks.indexOf(on.track)) }} />}
        <Select data-line-pin-select="" aria-label="Точка линии следует за точкой слежения" title="Точка едет за объектом с этого кадра; остальные точки стоят" disabled={locked} className="w-[170px]" value={value}
          onChange={(e) => {
            if (e.target.value === 'mixed') return
            const [videoId, trackId] = e.target.value.split('|')
            setLinePin(clip.id, sel, e.target.value ? { videoId, trackId } : null)
          }}>
          {value === 'mixed' && <option value="mixed">Разные</option>}
          <option value="">Нет</option>
          {tracks.map((p) => <option key={key({ videoId: p.id, trackId: p.track.id })} value={key({ videoId: p.id, trackId: p.track.id })}>{p.track.name} · {p.video.name}</option>)}
        </Select>
      </span>
    </FieldRow>
  </div>
}

/** Просмотр на холсте при наведении: значения поверх слоя и его прорисовка по кругу (1 с рисуется, полсекунды видна). В проект ничего не пишется. */
function useLinePreview(clip: LineClip, locked: boolean) {
  const raf = useRef<number | null>(null)
  const stop = () => {
    if (raf.current === null) return
    cancelAnimationFrame(raf.current)
    raf.current = null
    setFxPreview(null)
    if (useEditor.getState().animPreview?.clipId === clip.id) useEditor.setState({ animPreview: null })
  }
  useEffect(() => stop, [clip.id])
  const start = (preview: FxPreview) => {
    stop()
    if (locked) return
    setFxPreview(preview)
    const animation = makeAnim('draw', Math.round(useEditor.getState().project.fps || 30)), t0 = performance.now()
    const tick = () => {
      const phase = ((performance.now() - t0) / 1500) % 1
      useEditor.setState({ animPreview: { clipId: clip.id, edge: 'enter', animation, progress: Math.min(1, phase / (2 / 3)) } })
      if (raf.current !== null) raf.current = requestAnimationFrame(tick)
    }
    raf.current = 0
    tick()
  }
  return { start, stop }
}

/** Шесть стилей плитками. Наведение — линия на холсте в этом стиле прорисовывается по кругу, в проект ничего не пишется. */
function LineStyles({ clip, locked }: { clip: LineClip; locked: boolean }) {
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const fps = project.fps || 30
  const { start: show, stop } = useLinePreview(clip, locked)
  const start = (id: LineStyleId) => { const s = useEditor.getState(); show(lineStylePreview(clip, id, s.time, fps, s.project)) }
  return (
    <div data-line-styles="" role="group" aria-label="Стиль линии" className="mb-2 grid grid-cols-3 gap-1.5" onMouseLeave={stop}>
      {LINE_STYLES.map((st) => (
        <StyleTile key={st.id} id={st.id} name={st.name} title={st.title} active={lineStyleActive(clip, st.id, time, fps, project)} disabled={locked}
          onEnter={() => start(st.id)} onLeave={stop} onClick={() => { stop(); applyLineStyle(clip.id, st.id) }} />
      ))}
    </div>
  )
}

/** Образец: S-кривая миниатюры, посчитанная той же геометрией, что и слой. */
const SAMPLE: BezierPath = { points: [{ p: [-23, 6], i: [0, 0], o: [17, -15] }, { p: [23, -6], i: [-17, 15], o: [0, 0] }], closed: false }
const SAMPLE_D = pathD(SAMPLE, (q) => [q[0] + 28, q[1] + 15])

/** Контур линии стиля: точки с полутолщиной → многоугольник и круглые концы. */
function styleOutline(id: LineStyleId) {
  const v = styleValues(id, { width: 1, height: 1 })
  const wavy = id === 'wavy'
  const sh = lineShape(SAMPLE, { width: wavy ? 4.2 : 6.5, widthStart: v.widthStart ?? 1, widthEnd: v.widthEnd ?? 1, taper: v.widthTaper ?? 0, amp: wavy ? 3.4 : 0, waveLength: 12, phase: 0, ease: 0.25 }, 0.5)
  const left: string[] = [], right: string[] = []
  const at = (i: number) => [sh.pts[i * 4] + 28, sh.pts[i * 4 + 1] + 15, sh.pts[i * 4 + 2]]
  for (let i = 0; i < sh.n; i++) {
    const [x, y, r] = at(i), [ax, ay] = at(Math.max(0, i - 1)), [bx, by] = at(Math.min(sh.n - 1, i + 1))
    const l = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / l, ny = (bx - ax) / l
    left.push(`${(x + nx * r).toFixed(2)},${(y + ny * r).toFixed(2)}`)
    right.unshift(`${(x - nx * r).toFixed(2)},${(y - ny * r).toFixed(2)}`)
  }
  const ends = [at(0), at(sh.n - 1)].filter(([, , r]) => r > 0.3)
  return { points: [...left, ...right].join(' '), ends }
}

const OUTLINES = Object.fromEntries(LINE_STYLES.map((s) => [s.id, styleOutline(s.id)])) as Record<LineStyleId, ReturnType<typeof styleOutline>>

function StyleTile({ id, name, title, active, disabled, onEnter, onLeave, onClick }: { id: LineStyleId; name: string; title: string; active: boolean; disabled: boolean; onEnter: () => void; onLeave: () => void; onClick: () => void }) {
  const uid = useId()
  const reveal = useRef<SVGPathElement>(null)
  const play = useRef<Animation | null>(null)
  const o = OUTLINES[id]
  useEffect(() => () => play.current?.cancel(), [])
  const enter = () => {
    onEnter()
    play.current?.cancel()
    play.current = reveal.current?.animate([{ strokeDashoffset: 1, offset: 0 }, { strokeDashoffset: 0, offset: 2 / 3 }, { strokeDashoffset: 0, offset: 1 }], { duration: 1500, iterations: Infinity }) ?? null
  }
  const leave = () => { play.current?.cancel(); play.current = null; onLeave() }
  const fill = id === 'gradient' ? `url(#${uid}g)` : 'currentColor'
  return (
    <button type="button" data-line-style={id} aria-pressed={active} title={title} disabled={disabled} onClick={onClick} onMouseEnter={enter} onMouseLeave={leave} onFocus={enter} onBlur={leave}
      className={cx('flex min-w-0 flex-col items-center gap-0.5 bg-field px-1 pt-1 pb-1 ring-1 transition-colors disabled:opacity-40', active ? 'text-accent ring-accent/75' : 'text-muted ring-line enabled:hover:text-fg enabled:hover:ring-line-strong')}>
      <svg viewBox="0 0 56 30" className="h-[30px] w-[56px]" aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}g`} x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#4d8cff" /><stop offset="1" stopColor="#ff4f9e" /></linearGradient>
          <mask id={`${uid}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="56" height="30">
            <path ref={reveal} d={SAMPLE_D} pathLength={1} strokeDasharray="1 1" fill="none" stroke="#fff" strokeWidth={16} strokeLinecap="round" />
          </mask>
        </defs>
        <g mask={`url(#${uid}m)`} fill={fill}>
          <polygon points={o.points} />
          {o.ends.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}
        </g>
      </svg>
      <span className="max-w-full truncate text-[10px]">{name}</span>
    </button>
  )
}

// ---------- Наконечники ----------

const NO_VALUES = {}

function setHead(clipId: string, end: 'start' | 'end', head: LineHead) {
  batchHistory(() => patchSelectedClips(clipId, (c) => (c.kind === 'line' && c.heads[end] !== head ? { heads: { ...c.heads, [end]: head } } as Partial<LineClip> : null)))
}

/** Начало и конец меняются местами вместе с размерами и их ключами. */
function swapHeads(clipId: string) {
  batchHistory(() => patchSelectedClips(clipId, (c) => c.kind === 'line'
    ? { heads: { start: c.heads.end, end: c.heads.start }, props: { ...c.props, headStartSize: c.props.headEndSize, headEndSize: c.props.headStartSize } } as Partial<LineClip>
    : null))
}

/** Миниатюра наконечника: линия и наконечник справа; у начала — зеркально. */
// Миниатюра из того же штриха, включая зазор между линией и наконечником.
const penIcons = Object.fromEntries(Object.entries(PENS).map(([id, model]) => {
  const scale = Math.min(18 / model.along, 6.6 / Math.max(...model.points.map(p => Math.abs(p[1]))))
  const points = model.points.map(([x, y]) => `${28 + x * scale},${8 + y * scale}`).join(' ')
  return [id, <g strokeWidth={1.2} strokeLinecap="round" fill="none">
    <line x1={2} y1={8} x2={28 - model.cut * scale} y2={8} />
    <polyline points={points} strokeLinejoin="round" />
  </g>]
})) as Record<keyof typeof PENS, React.ReactNode>

export function HeadIcon({ head, flip = false, className }: { head: LineHead; flip?: boolean; className?: string }) {
  const line = (x: number) => <line x1={3} y1={8} x2={x} y2={8} strokeWidth={2} strokeLinecap="round" />
  const glyph: Record<LineHead, React.ReactNode> = {
    none: line(27),
    arrow: <>{line(19)}<polygon points="28,8 17,1.8 17,14.2" stroke="none" /></>,
    sharp: <>{line(20)}<polygon points="28.5,8 16,1.5 20,8 16,14.5" stroke="none" /></>,
    open: <>{line(27)}<polyline points="20.5,1.8 27,8 20.5,14.2" fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></>,
    flick: <>{line(26)}<path stroke="none" d="M14 1Q21 2 27 7Q29 8 26 9Q21 11 17 15Q18 11 24 8Q21 5 14 1" /></>,
    brush: <>{line(26)}<path stroke="none" d="M19 1Q23 4 27 6.5Q30 9 25 10Q19 12 15 12Q18 10 23 8Q19 5 19 1" /></>,
    loop: <>{line(26)}<path stroke="none" fillRule="evenodd" d="M14 3Q23 1 28 8C17 22 11 13 22 7C15 14 19 16 25 8Q22 4 14 3" /></>,
    ...penIcons,
    bar: <>{line(25.5)}<line x1={25.5} y1={2} x2={25.5} y2={14} strokeWidth={2} strokeLinecap="round" /></>,
    dot: <>{line(22)}<circle cx={23} cy={8} r={4.6} stroke="none" /></>,
    ring: <>{line(18.5)}<circle cx={23.2} cy={8} r={4.4} fill="none" strokeWidth={1.7} /></>,
    target: <>{line(17)}<circle cx={23} cy={8} r={5.4} fill="none" strokeWidth={1.3} /><circle cx={23} cy={8} r={2.4} stroke="none" /></>,
    diamond: <>{line(22)}<polygon points="29,8 22.5,2.6 16,8 22.5,13.4" stroke="none" /></>,
    square: <>{line(20)}<rect x={18.5} y={3} width={10} height={10} rx={2} stroke="none" /></>,
  }
  return <svg viewBox="0 0 30 16" className={className} fill="currentColor" stroke="currentColor" aria-hidden="true">
    <g transform={flip ? 'rotate(180 15 8)' : undefined}>{glyph[head]}</g>
  </svg>
}

const nameOf = (h: LineHead) => LINE_HEADS.find((x) => x.id === h)?.name ?? ''

/** Кнопка с миниатюрой текущего наконечника и сетка вариантов. Наведение на вариант показывает его на холсте прорисовкой. */
function HeadPicker({ clip, end, locked }: { clip: LineClip; end: 'start' | 'end'; locked: boolean }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const where = end === 'start' ? 'в начале' : 'в конце'
  const head = clip.heads[end]
  return <>
    <button ref={anchor} type="button" data-line-head={end} data-head={head} disabled={locked} aria-haspopup="dialog" aria-expanded={open}
      title={`Наконечник ${where}: ${nameOf(head).toLowerCase()}`} aria-label={`Наконечник ${where}`}
      onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}
      className={cx('flex h-[24px] w-[52px] items-center justify-center bg-field ring-1 transition-colors disabled:opacity-40', open ? 'text-fg ring-accent/60' : 'text-muted ring-line enabled:hover:text-fg enabled:hover:ring-line-strong')}>
      <HeadIcon head={head} flip={end === 'start'} className="h-[16px] w-[30px]" />
    </button>
    {open && <HeadMenu clip={clip} end={end} anchor={anchor} locked={locked} onClose={() => setOpen(false)} />}
  </>
}

function HeadMenu({ clip, end, anchor, locked, onClose }: { clip: LineClip; end: 'start' | 'end'; anchor: RefObject<HTMLButtonElement | null>; locked: boolean; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const [hovered, setHovered] = useState<LineHead | null>(null)
  const { start, stop } = useLinePreview(clip, locked)
  const close = () => { stop(); onClose() }
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect(), w = panel.current?.offsetWidth ?? 0, h = panel.current?.offsetHeight ?? 0
    if (!r) return
    const down = window.innerHeight - r.bottom - 12 >= h
    setAt({ left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), top: down ? r.bottom + 6 : Math.max(8, r.top - 6 - h) })
  }, [anchor])
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); close() } }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  })
  const current = clip.heads[end]
  const preview = (h: LineHead) => { setHovered(h); start({ clipId: clip.id, values: NO_VALUES, patch: { heads: { ...clip.heads, [end]: h } } as Partial<LineClip> }) }
  return createPortal(
    <div ref={panel} data-line-head-menu={end} role="dialog" aria-label={`Наконечник ${end === 'start' ? 'в начале' : 'в конце'}`}
      className="pop fixed z-[60] w-[236px] p-2"
      style={{ left: at?.left ?? -9999, top: at?.top ?? -9999 }} onMouseLeave={() => { setHovered(null); stop() }}>
      <div className="grid grid-cols-5 gap-1">
        {LINE_HEADS.map((h) => (
          <button key={h.id} type="button" data-line-head-option={h.id} aria-pressed={current === h.id} title={h.name} aria-label={h.name}
            onMouseEnter={() => preview(h.id)} onFocus={() => preview(h.id)} onClick={() => { setHead(clip.id, end, h.id); close() }}
            className={cx('flex h-[34px] items-center justify-center bg-field ring-1 transition-colors', current === h.id ? 'text-accent ring-accent/75' : 'text-muted ring-line/60 hover:text-fg hover:ring-line-strong')}>
            <HeadIcon head={h.id} flip={end === 'start'} className="h-[18px] w-[34px]" />
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex h-[16px] items-center justify-between px-0.5 text-[10.5px]">
        <span data-line-head-name="" className="text-fg/90">{nameOf(hovered ?? current)}</span>
        <span className="text-dim">{end === 'start' ? 'Начало линии' : 'Конец линии'}</span>
      </div>
    </div>, document.body,
  )
}

/** Плавность готовой линии от руки: путь заново из исходного штриха. Один жест ползунка — один шаг отмены. */
function SmoothRow({ clip, locked }: { clip: LineClip; locked: boolean }) {
  const v = clip.stroke?.smooth ?? 0.5
  return <FieldRow property label="Плавность">
    <span data-line-smooth="" className="flex w-[150px] items-center gap-2" title="Плавность линии, нарисованной от руки: больше — ровнее, меньше — точнее за рукой">
      <input type="range" aria-label="Плавность линии от руки" className="range min-w-0 flex-1 focus:outline-none" min={0} max={1} step={0.05} value={v} disabled={locked}
        style={{ '--p': `${v * 100}%` } as CSSProperties} onChange={(e) => setLineSmooth(clip.id, Number(e.target.value))} onPointerUp={(e) => e.currentTarget.blur()} />
      <span className="w-[30px] shrink-0 text-right font-mono text-[11px] text-num tabular-nums">{Math.round(v * 100)}%</span>
    </span>
  </FieldRow>
}
