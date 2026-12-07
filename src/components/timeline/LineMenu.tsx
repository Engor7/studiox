/// Инструмент «Линия» в шапке (2026-12-05): нажатие — новая линия, зажатие (или правый клик) — окно: перо, от руки и готовые формы. Наведи на форму — миниатюра прорисовывается, как появится линия.
/// «Появление прорисовкой» — для всех новых линий, запоминается: выключено — линия сразу целиком, без анимации.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { PenTool, Pencil } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { addLine, addLineForm, startLineTool } from '../../lib/lineDraw'
import { LINE_FORMS, lineForm, pathD, type LineFormId } from '../../lib/lineShapes'
import { cx } from '../ui/controls'
import { LineIcon } from '../ui/ToolIcons'
import { toolPopup, underButton, useHoldPress } from '../ui/holdPress'

const W = 300

export function LineTool() {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const press = useHoldPress(() => { setOpen(false); addLine() }, () => setOpen(true))
  return <>
    <button ref={anchor} type="button" data-line-button="" aria-label="Линия" aria-haspopup="dialog" aria-expanded={open}
      title="Линия — нажми: плавная кривая; зажми: перо, от руки, готовые формы и появление прорисовкой"
      {...press} onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.code === 'Enter' || e.code === 'Space') e.stopPropagation()
        if (e.code === 'ArrowDown') { e.preventDefault(); setOpen(true) }
      }}
      className={cx('flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-raised hover:text-fg', open ? 'bg-raised text-fg' : 'text-muted')}>
      <LineIcon />
    </button>
    {open && <LineMenu anchor={anchor} onClose={() => setOpen(false)} />}
  </>
}

function LineMenu({ anchor, onClose }: { anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const el = anchor.current, h = panel.current?.offsetHeight ?? 0
      if (!el) return
      const r = el.getBoundingClientRect()
      // В колонке инструментов — сбоку от кнопки; в шапке — под ней, а если внизу не помещается — над ней
      if (el.closest('[data-tool-rail]')) return setAt(toolPopup(el, W, h))
      const down = window.innerHeight - r.bottom - 14 >= h
      setAt({ left: underButton(r, W), top: down ? r.bottom + 6 : Math.max(8, r.top - 6 - h) })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { e.stopImmediatePropagation(); onClose() }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [anchor, onClose])
  const smooth = useEditor((s) => s.freehandSmooth)
  const drawIn = useEditor((s) => s.lineDrawIn)
  const run = (fn: () => void) => { onClose(); fn() }
  const tool = (kind: 'pen' | 'free', Icon: typeof PenTool, name: string, hint: string) =>
    <button type="button" data-line-tool={kind} title={hint} onClick={() => run(() => startLineTool(kind))}
      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-muted ring-1 ring-line transition hover:bg-raised hover:text-fg">
      <Icon size={16} strokeWidth={1.6} className="shrink-0" />
      <span className="min-w-0"><span className="block text-[11.5px] font-semibold text-fg">{name}</span><span className="block truncate text-[10px] text-dim">{hint}</span></span>
    </button>
  return createPortal(
    <div ref={panel} data-line-menu="" role="dialog" aria-label="Линия" className="fixed z-[60] rounded-lg bg-panel p-2 shadow-[0_16px_40px_-8px_var(--color-shade)] ring-1 ring-line-strong"
      style={{ left: at?.left ?? -9999, top: at?.top ?? -9999, width: W }}>
      <div className="flex gap-1.5">
        {tool('pen', PenTool, 'Перо', 'Точки и изгибы')}
        {tool('free', Pencil, 'От руки', 'Веди мышью')}
      </div>
      <label data-freehand-smooth="" className="mt-2 flex h-6 items-center gap-2 px-1" title="Плавность рисования от руки: больше — ровнее линия, меньше — точнее за рукой">
        <span className="shrink-0 text-[10.5px] text-muted">Плавность от руки</span>
        <input type="range" aria-label="Плавность от руки" className="range min-w-0 flex-1 focus:outline-none" min={0} max={1} step={0.05} value={smooth}
          style={{ '--p': `${smooth * 100}%` } as CSSProperties} onChange={(e) => useEditor.setState({ freehandSmooth: Number(e.target.value) })} />
        <span className="w-[30px] shrink-0 text-right font-mono text-[10px] text-dim tabular-nums">{Math.round(smooth * 100)}%</span>
      </label>
      <label data-line-draw-default="" className="mt-1 flex h-6 cursor-pointer items-center gap-2 px-1" title="Новая линия рисуется с плейхеда за секунду. Выключи — появится сразу целиком, без анимации">
        <span className="flex-1 text-[10.5px] text-muted">Появление прорисовкой</span>
        <button type="button" role="switch" aria-checked={drawIn} aria-label="Появление прорисовкой" onClick={() => useEditor.setState({ lineDrawIn: !drawIn })}
          className={cx('relative h-4 w-7 shrink-0 rounded-full transition-colors', drawIn ? 'bg-accent' : 'bg-line-strong')}>
          <span className={cx('absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform', drawIn && 'translate-x-3')} />
        </button>
      </label>
      <div className="mt-2.5 mb-1.5 px-0.5 text-[10px] font-semibold tracking-wide text-dim uppercase">Готовые формы</div>
      <div data-line-forms="" className="grid grid-cols-4 gap-1">
        {LINE_FORMS.map((f) => <FormTile key={f.id} id={f.id} name={f.name} drawIn={drawIn} onClick={() => run(() => addLineForm(f.id))} />)}
      </div>
    </div>, document.body,
  )
}

/** Миниатюра 64 × 40; форма считается для кадра побольше, чтобы занять её почти целиком (формы вписываются в 72% × 60% кадра) */
const TW = 64, TH = 40, FW = TW / 0.72 * 0.9, FH = TH / 0.6 * 0.85

/** Миниатюра формы: та же формула, что у слоя, в кадре миниатюры. Наведение — прорисовка по кругу. */
function FormTile({ id, name, drawIn, onClick }: { id: LineFormId; name: string; drawIn: boolean; onClick: () => void }) {
  const stroke = useRef<SVGPathElement>(null)
  const play = useRef<Animation | null>(null)
  const d = pathD(lineForm(id, FW, FH), (q) => [q[0] + TW / 2, q[1] + TH / 2])
  useEffect(() => () => play.current?.cancel(), [])
  const enter = () => {
    play.current?.cancel()
    play.current = stroke.current?.animate([{ strokeDashoffset: 1, offset: 0 }, { strokeDashoffset: 0, offset: 0.72 }, { strokeDashoffset: 0, offset: 1 }], { duration: 1500, iterations: Infinity, easing: 'cubic-bezier(.45,0,.25,1)' }) ?? null
  }
  const leave = () => { play.current?.cancel(); play.current = null }
  return <button type="button" data-line-form={id} title={`${name}: новая линия${drawIn ? ' с прорисовкой' : ''}`} onClick={onClick} onMouseEnter={enter} onMouseLeave={leave} onFocus={enter} onBlur={leave}
    className="flex flex-col items-center gap-1 rounded-md bg-bg px-1 pt-1.5 pb-1 text-muted ring-1 ring-line/60 transition hover:text-fg hover:ring-line-strong">
    <svg viewBox={`-4 -4 ${TW + 8} ${TH + 8}`} className="h-[34px] w-[54px]" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} strokeWidth={1.6} opacity={0.2} />
      <path ref={stroke} d={d} pathLength={1} strokeDasharray="1 1" strokeWidth={2.6} />
    </svg>
    <span className="max-w-full truncate text-[10px]">{name}</span>
  </button>
}
