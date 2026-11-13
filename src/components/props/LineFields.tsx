/// Раздел «Линия»: сверху стили, под ними толщина, цвет и концы; сужение, волна и прорисовка свёрнуты.
/// Строки — из реестра, с теми же секундомерами. Стиль ставит значения свойств; наведение показывает его прорисовкой на холсте.
import { useEffect, useId, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { isDynamic } from '../../lib/behaviors'
import { makeAnim } from '../../lib/enterExit'
import { setFxPreview } from '../../lib/effects'
import { lineShape } from '../../lib/linePath'
import { pathD } from '../../lib/lineShapes'
import { applyLineStyle, LINE_STYLES, lineStyleActive, lineStylePreview, styleValues, type LineStyleId } from '../../lib/lineStyles'
import { patchSelectedClips } from '../../lib/selectionActions'
import type { BezierPath } from '../../lib/bezier'
import type { LineClip } from '../../lib/types'
import { PropLine } from './PropControls'
import { PaintFields } from './PaintFields'
import { cx, Disclosure, FieldRow, Select } from '../ui/controls'

const TAPER = ['widthStart', 'widthEnd', 'widthTaper']
const WAVE = ['waveAmp', 'waveLength', 'waveSpeed', 'waveEase']
const TRIM = ['strokeStart', 'strokeEnd', 'strokeOffset']
const SHORT: Record<string, string> = { widthStart: 'В начале', widthEnd: 'В конце', widthTaper: 'К концам' }

export function LineFields({ clip }: { clip: LineClip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const rows = (paths: string[]) => paths.map((path) => <div key={path} className="h-[28px]"><PropLine clipId={clip.id} path={path} variant="inspector" label={SHORT[path]} /></div>)
  const used = (paths: string[], neutral: Record<string, number>) => paths.some((path) => clip.props[path]?.v !== neutral[path] || isDynamic(clip.props[path]))
  return (
    <div data-line-fields="" className="min-w-0">
      <LineStyles clip={clip} locked={locked} />
      {rows(['strokeWidth'])}
      <PaintFields clip={clip} />
      <FieldRow property label="Концы">
        <Select data-line-cap="" aria-label="Концы линии" value={clip.cap} disabled={locked} onChange={(e) => patchSelectedClips(clip.id, (c) => c.kind === 'line' ? { cap: e.target.value } as Partial<LineClip> : null)} className="w-[124px]">
          <option value="round">Скруглённые</option><option value="flat">Плоские</option>
        </Select>
      </FieldRow>
      <Disclosure title="Сужение" defaultOpen={used(TAPER, { widthStart: 1, widthEnd: 1, widthTaper: 0 })}>{rows(TAPER)}</Disclosure>
      <Disclosure title="Волна" defaultOpen={used(['waveAmp'], { waveAmp: 0 }) || WAVE.some((path) => isDynamic(clip.props[path]))}>{rows(WAVE)}</Disclosure>
      <Disclosure title="Прорисовка" defaultOpen={used(TRIM, { strokeStart: 0, strokeEnd: 1, strokeOffset: 0 })}>{rows(TRIM)}</Disclosure>
    </div>
  )
}

/** Шесть стилей плитками. Наведение — линия на холсте в этом стиле прорисовывается по кругу, в проект ничего не пишется. */
function LineStyles({ clip, locked }: { clip: LineClip; locked: boolean }) {
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const fps = project.fps || 30
  const hover = useRef<{ raf: number; id: LineStyleId } | null>(null)
  const stop = () => {
    if (!hover.current) return
    cancelAnimationFrame(hover.current.raf)
    hover.current = null
    setFxPreview(null)
    if (useEditor.getState().animPreview?.clipId === clip.id) useEditor.setState({ animPreview: null })
  }
  useEffect(() => stop, [clip.id])
  const start = (id: LineStyleId) => {
    stop()
    if (locked) return
    const s = useEditor.getState()
    setFxPreview(lineStylePreview(clip, id, s.time, fps, s.project))
    // Прорисовка по кругу: 1 с рисуется, полсекунды видна целиком
    const animation = makeAnim('draw', Math.round(fps)), t0 = performance.now()
    const tick = () => {
      const phase = ((performance.now() - t0) / 1500) % 1
      useEditor.setState({ animPreview: { clipId: clip.id, edge: 'enter', animation, progress: Math.min(1, phase / (2 / 3)) } })
      if (hover.current) hover.current.raf = requestAnimationFrame(tick)
    }
    hover.current = { raf: 0, id }
    tick()
  }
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
      className={cx('flex min-w-0 flex-col items-center gap-0.5 rounded-md bg-bg px-1 pt-1 pb-1 ring-1 transition-colors disabled:opacity-40', active ? 'text-accent ring-accent/75' : 'text-muted ring-line enabled:hover:text-fg enabled:hover:ring-line-strong')}>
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
