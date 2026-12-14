/// Свои карточки цветовых эффектов: список луков с просмотром при наведении, редактор кривых, ряд секторов оттенка.
import { Pipette } from 'lucide-react'
import { HslPicker } from './HslPicker'
import { playback } from '../../lib/playback'
import { checkpoint } from '../../lib/history'
import { valueAt } from '../../lib/anim'
import { formatColor } from '../../lib/color'
import { isDynamic } from '../../lib/behaviors'
import { useRef, useState, type FC, type ReactNode, type PointerEvent as RPointerEvent } from 'react'
import { TbCheck, TbChevronDown } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { setFxPreview } from '../../lib/effects'
import { patchSelectedEffectData } from '../../lib/effectSelection'
import { writeSelectedProp } from '../../lib/selectionActions'
import { LOOKS } from '../../lib/looks'
import { fxPath } from '../../lib/props'
import { CURVE_CHANNELS, isDiagonal, MIN_GAP, splineFn, type CurveChannel, type CurvePoint, type CurvesData } from '../../lib/toneCurve'
import { effectiveLocked } from '../../lib/tree'
import { AsciiCard } from './AsciiCard'
import { StabBody } from './StabBody'
import { LumenBody } from './LumenBody'
import { ChromaKeyBody } from './ChromaKeyBody'
import { HSL_SECTORS, hslKeys } from '../../render/effects/hsl'
import type { Clip, Color, Effect } from '../../lib/types'
import { ContextMenu, type MenuItem } from '../timeline/menus'
import { FieldRow, cx, SEG_SM, SEG_ON, SEG_OFF } from '../ui/controls'
import { PropLine } from './PropControls'

interface BodyProps {
  clip: Clip
  effect: Effect
  children?: ReactNode
}

const useLocked = (clip: Clip) => useEditor((s) => effectiveLocked(s.clips, clip))

function Row({ clip, path, label }: { clip: Clip; path: string; label?: string }) {
  return (
    <div className="h-[28px]">
      <PropLine clipId={clip.id} path={path} variant="inspector" label={label} />
    </div>
  )
}

// ---------------- лук ----------------

function LookBody({ clip, effect }: BodyProps) {
  const path = fxPath('lut', effect.id, 'look')
  const current = Math.round((clip.props[path]?.v as number) ?? 0)
  const locked = useLocked(clip)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const items: MenuItem[] = LOOKS.map((l, i) => ({
    label: l.label,
    icon: i === current ? <TbCheck size={13} /> : undefined,
    onHover: (on) => setFxPreview(on ? { clipId: clip.id, values: { [path]: i } } : null),
    onClick: () => writeSelectedProp(clip.id, path, i),
  }))
  const close = () => {
    setFxPreview(null)
    setMenu(null)
  }
  return (
    <>
      <div data-prop={path}><FieldRow label="Пресет">
        <button
          type="button"
          data-look-open=""
          disabled={locked}
          title="Выбрать пресет: при наведении виден на холсте"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ x: r.left, y: r.bottom + 4 })
          }}
          className="relative flex h-[24px] w-[150px] shrink-0 items-center bg-field pr-6 pl-1.5 text-left text-[11.5px] ring-1 ring-line outline-none hover:ring-line-strong focus-visible:ring-accent/60 disabled:opacity-40"
        >
          <span className="truncate">{LOOKS[current]?.label}</span>
          <TbChevronDown size={12} className="pointer-events-none absolute top-1/2 right-[6px] -translate-y-1/2 text-dim" />
        </button>
      </FieldRow></div>
      <Row clip={clip} path={fxPath('lut', effect.id, 'amount')} />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={close} />}
    </>
  )
}

// ---------------- кривые ----------------

const CURVE_NAME: Record<CurveChannel, string> = { rgb: 'Общая', r: 'R', g: 'G', b: 'B' }
const CURVE_COLOR: Record<CurveChannel, string> = { rgb: '#e6e6ea', r: '#ff6666', g: '#55d475', b: '#669fff' }
const GRID = [0.25, 0.5, 0.75]
/** Точка хватается в этом радиусе, пиксели */
const GRAB_PX = 10
/** Дальше этого от края области точка удаляется, пиксели */
const REMOVE_PX = 24

const curveLine = (pts: CurvePoint[]) => {
  const f = splineFn(pts)
  let out = ''
  for (let i = 0; i <= 128; i++) {
    const x = i / 128
    out += `${x},${1 - Math.min(1, Math.max(0, f(x)))} `
  }
  return out
}

function CurvesBody({ clip, effect }: BodyProps) {
  const data = effect.data as CurvesData
  const [ch, setCh] = useState<CurveChannel>('rgb')
  const [held, setHeld] = useState(-1)
  const locked = useLocked(clip)
  const drag = useRef<{ pts: CurvePoint[]; index: number } | null>(null)
  const pts = data[ch]

  const write = (next: CurvePoint[]) => patchSelectedEffectData(clip.id, effect.id, { [ch]: next })

  /** Точка под указателем, -1 — мимо. */
  const pointAt = (r: DOMRect, px: number, py: number) => {
    let found = -1
    let best = GRAB_PX
    pts.forEach((p, i) => {
      const d = Math.hypot(p[0] * r.width - px, (1 - p[1]) * r.height - py)
      if (d <= best) {
        best = d
        found = i
      }
    })
    return found
  }

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || locked) return
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left
    const py = e.clientY - r.top
    let index = pointAt(r, px, py)
    let next = pts
    if (index < 0) {
      const x = Math.min(1, Math.max(0, px / r.width))
      const y = Math.min(1, Math.max(0, 1 - py / r.height))
      const after = pts.findIndex((p) => p[0] > x)
      const pos = after < 0 ? pts.length : after
      // Вплотную к соседней точке новую не поставить: берём соседнюю
      if (pos > 0 && x - pts[pos - 1][0] < MIN_GAP) index = pos - 1
      else if (pos < pts.length && pts[pos][0] - x < MIN_GAP) index = pos
      else {
        index = pos
        next = [...pts.slice(0, pos), [x, y], ...pts.slice(pos)]
        write(next)
      }
    }
    drag.current = { pts: next, index }
    setHeld(index)
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const g = drag.current
    if (!g) return
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left
    const py = e.clientY - r.top
    const { index } = g
    const inner = index > 0 && index < g.pts.length - 1
    // Вынесенная за край точка убрана, пока её не вернули обратно
    if (inner && (px < -REMOVE_PX || py < -REMOVE_PX || px > r.width + REMOVE_PX || py > r.height + REMOVE_PX)) {
      setHeld(-1)
      write(g.pts.filter((_, i) => i !== index))
      return
    }
    const lo = index > 0 ? g.pts[index - 1][0] + MIN_GAP : 0
    const hi = index < g.pts.length - 1 ? g.pts[index + 1][0] - MIN_GAP : 1
    const x = Math.min(hi, Math.max(lo, px / r.width))
    const y = Math.min(1, Math.max(0, 1 - py / r.height))
    g.pts = g.pts.map((p, i): CurvePoint => (i === index ? [x, y] : p))
    setHeld(index)
    write(g.pts)
  }

  const onUp = () => {
    drag.current = null
    setHeld(-1)
  }

  return (
    <>
      <div className={cx('mb-1.5 flex gap-0.5', SEG_SM)} role="tablist">
        {CURVE_CHANNELS.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            data-curve-tab={c}
            aria-selected={ch === c}
            title={`${c === 'rgb' ? 'Общая кривая' : `Кривая канала ${CURVE_NAME[c]}`} · двойной клик — сбросить`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setCh(c)}
            onDoubleClick={() => !locked && patchSelectedEffectData(clip.id, effect.id, { [c]: [[0, 0], [1, 1]] })}
            className={cx('flex h-[20px] flex-1 items-center justify-center gap-1 text-[11px] select-none', ch === c ? SEG_ON : SEG_OFF)}
          >
            {CURVE_NAME[c]}
            {!isDiagonal(data[c]) && <span className="h-1 w-1 rounded-full" style={{ background: CURVE_COLOR[c] }} />}
          </button>
        ))}
      </div>
      <svg
        data-curve-area=""
        className={cx('mb-1 block h-[168px] w-full touch-none overflow-visible bg-field ring-1 ring-line', locked ? 'cursor-default opacity-60' : 'cursor-crosshair')}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={(e) => {
          if (locked) return
          const r = e.currentTarget.getBoundingClientRect()
          const i = pointAt(r, e.clientX - r.left, e.clientY - r.top)
          if (i > 0 && i < pts.length - 1) write(pts.filter((_, n) => n !== i))
        }}
      >
        {GRID.map((g) => (
          <g key={g} stroke="var(--color-line)" strokeWidth={1}>
            <line x1={`${g * 100}%`} x2={`${g * 100}%`} y1="0" y2="100%" />
            <line y1={`${g * 100}%`} y2={`${g * 100}%`} x1="0" x2="100%" />
          </g>
        ))}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" width="100%" height="100%" fill="none">
          <line x1="0" y1="1" x2="1" y2="0" stroke="var(--color-line-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {CURVE_CHANNELS.filter((c) => c !== ch && !isDiagonal(data[c])).map((c) => (
            <polyline key={c} points={curveLine(data[c])} stroke={CURVE_COLOR[c]} strokeOpacity={0.4} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          <polyline data-curve-line="" points={curveLine(pts)} stroke={CURVE_COLOR[ch]} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </svg>
        {pts.map((p, i) => (
          <circle key={i} data-curve-point={i} cx={`${p[0] * 100}%`} cy={`${(1 - p[1]) * 100}%`} r={held === i ? 4.5 : 3.5} fill={held === i ? CURVE_COLOR[ch] : 'var(--color-bg)'} stroke={CURVE_COLOR[ch]} strokeWidth={1.5} />
        ))}
      </svg>
      <Row clip={clip} path={fxPath('curves', effect.id, 'amount')} />
    </>
  )
}

// ---------------- цвет по диапазонам ----------------

const HSL_LABELS = ['Оттенок', 'Насыщенность', 'Яркость']

function HslBody({ clip, effect }: BodyProps) {
  const [sector, setSector] = useState(0)
  const [picking, setPicking] = useState(false)
  const locked = useLocked(clip)
  const pathOf = (key: string) => fxPath('hsl', effect.id, key)
  const sample = useEditor(s => formatColor(valueAt<Color>(clip, pathOf('sample'), s.time, s.project.fps, [0, 0, 0, 1])))
  const sectors = [...HSL_SECTORS, { label: 'Образец ' + sample, hue: 0 }]
  return (
    <>
      {picking && !locked && <HslPicker id={clip.id} effect={effect.id} close={color => {
        setPicking(false)
        if (!color) return
        checkpoint()
        writeSelectedProp(clip.id, pathOf('sample'), color)
        checkpoint()
        setSector(8)
      }} />}
      <div className="flex items-center gap-2 px-1 pt-1 pb-2">
        <div className="flex flex-1 items-center justify-between" role="radiogroup" aria-label="Диапазон цвета">
          {sectors.map((s, i) => {
            if (i === 8 && sample === '#000000' && sector !== 8) return null
            const changed = hslKeys(i).some((k) => {
              const p = clip.props[pathOf(k)]
              return !!p && (isDynamic(p) || p.v !== 0)
            })
            return (
              <button
                key={i}
                type="button"
                role="radio"
                data-hsl-sector={i}
                aria-checked={sector === i}
                aria-label={s.label}
                title={s.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setSector(i)}
                style={{ background: i === 8 ? sample : `hsl(${s.hue} 85% 55%)` }}
                className={cx('flex h-[18px] w-[18px] shrink-0 items-center justify-center transition-shadow', sector === i ? 'ring-2 ring-fg ring-offset-2 ring-offset-raised' : 'hover:ring-1 hover:ring-fg/60 hover:ring-offset-1 hover:ring-offset-raised')}
              >
                {changed && <span data-hsl-changed="" className="h-[6px] w-[6px] rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.55)]" />}
              </button>
            )
          })}
        </div>
        <button type="button" data-hsl-pick="" data-pick-toggle="" aria-pressed={picking} disabled={locked}
          title="Пипетка — выбрать цвет на слое · Esc — отменить" aria-label="Выбрать цвет на слое"
          className={cx('flex size-6 shrink-0 items-center justify-center rounded hover:bg-hover disabled:opacity-40', picking ? 'text-accent' : 'text-muted hover:text-fg')}
          onMouseDown={e => e.preventDefault()} onClick={() => {
            playback.pause()
            setPicking(!picking)
          }}>
          <Pipette size={16} />
        </button>
      </div>
      {picking && <div className="pb-1 text-center text-[11px] text-muted">Нажмите на цвет слоя · Esc — отменить</div>}
      {sector === 8 && <>
        <Row clip={clip} path={pathOf('sample')} />
        <Row clip={clip} path={pathOf('width')} />
      </>}
      {hslKeys(sector).map((k, j) => (
        <Row key={k} clip={clip} path={pathOf(k)} label={HSL_LABELS[j]} />
      ))}
    </>
  )
}

/** Эффекты со своей карточкой: остальные строятся из описания параметров. */
export const FX_BODY: Record<string, FC<BodyProps>> = { lut: LookBody, curves: CurvesBody, hsl: HslBody, ascii: AsciiCard, stabilize: StabBody, lumen: LumenBody, chromaKey: ChromaKeyBody }
