/// Кривая выделенных ключей: тип ключа и библиотека готовых кривых с превью. Применяются одним кликом.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, Spline, X } from 'lucide-react'
import { notify, useEditor } from '../../store/editor'
import type { KeyType } from '../../lib/curves'
import { EASE_FAMILIES, EASE_SIDES, EASY_EASE, FAMILY_TITLE, THUMB_OVER, easeName, easePath, evalEase, familyEase, sameEase, type KeyShape } from '../../lib/ease'
import { applyEaseToKeys, deleteEasePreset, saveEasePreset, selectedEase, selectedShape, setKeyType, visibleSelection } from '../../lib/keys'
import type { Ease } from '../../lib/types'
import { Section, cx } from '../ui/controls'

const THUMB_W = 64
const THUMB_H = 26

/** Значок типа: те же формы, что на таймлайне */
function ShapeIcon({ shape }: { shape: KeyShape }) {
  const d = shape === 'diamond' ? 'M6 1L11 6L6 11L1 6Z' : shape === 'square' ? 'M2 2H10V10H2Z' : 'M2 1.2H10L7 6L10 10.8H2L5 6Z'
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" className="shrink-0">
      <path d={d} fill="currentColor" />
    </svg>
  )
}

function TypeBtn({ children, title, active, onClick }: { children: ReactNode; title: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx(
        'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 py-1.5 text-[11px] font-medium whitespace-nowrap ring-1 transition-colors',
        active ? 'bg-hover text-fg ring-line-strong' : 'bg-raised text-muted ring-line hover:bg-hover hover:text-fg',
      )}
    >
      {children}
    </button>
  )
}

/** Миниатюра кривой. Полосы — уровни начала и конца: видно заход за край. */
function CurveSvg({ ease, w = THUMB_W, h = THUMB_H }: { ease: Ease; w?: number; h?: number }) {
  const over = THUMB_OVER
  const lvl = (v: number) => h - ((v + over) / (1 + 2 * over)) * h
  return (
    <svg width="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block" style={{ height: h }}>
      <path d={`M0 ${lvl(0)}H${w}M0 ${lvl(1)}H${w}`} stroke="currentColor" strokeOpacity="0.14" strokeWidth="1" fill="none" vectorEffect="non-scaling-stroke" />
      <path d={easePath(ease, w, h, over)} stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Thumb({ ease, title, active, onHover, onClick, name }: { ease: Ease; title: string; active: boolean; onHover: (e: Ease | null) => void; onClick: () => void; name?: string }) {
  return (
    <button
      type="button"
      data-ease={name}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => onHover(ease)}
      onMouseLeave={() => onHover(null)}
      onClick={onClick}
      className={cx('min-w-0 rounded-[5px] bg-bg px-[3px] py-[2px] ring-1 transition-colors', active ? 'text-accent ring-accent/70' : 'text-fg/65 ring-line hover:text-fg hover:ring-line-strong')}
    >
      <CurveSvg ease={ease} />
    </button>
  )
}

/** Превью: кривая с бегущей точкой и движение значения, с той же кривой. */
function Preview({ ease, running }: { ease: Ease | null; running: boolean }) {
  const dotRef = useRef<SVGCircleElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const W = 92
  const H = 54
  const over = THUMB_OVER
  useEffect(() => {
    const place = (p: number) => {
      const e = ease ? evalEase(ease, p) : p
      const v = ease?.kind === 'hold' && p >= 1 ? 1 : e
      dotRef.current?.setAttribute('cx', String(p * W))
      dotRef.current?.setAttribute('cy', String(H - ((v + over) / (1 + 2 * over)) * H))
      if (barRef.current) barRef.current.style.left = `${v * 100}%`
    }
    place(1)
    if (!running || !ease) return
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const t = ((now - t0) / 1500) % 1
      place(Math.min(1, t / 0.75))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ease, running])
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-bg p-2 ring-1 ring-line">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0 overflow-visible text-fg/85">
        <path d={`M0 ${H - (over / (1 + 2 * over)) * H}H${W}M0 ${H - ((1 + over) / (1 + 2 * over)) * H}H${W}`} stroke="currentColor" strokeOpacity="0.14" fill="none" />
        {ease && <path d={easePath(ease, W, H, over)} stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinejoin="round" />}
        <circle ref={dotRef} r="3" className="fill-accent" />
      </svg>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11.5px] font-medium text-fg/90">{ease ? easeName(ease) : 'Разные кривые'}</div>
        <div className="relative mx-1 mt-2.5 h-px bg-line-strong">
          <div ref={barRef} className="absolute top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-[2.5px] bg-accent" />
        </div>
      </div>
    </div>
  )
}

function Library() {
  const clips = useEditor((s) => s.clips)
  const keySelection = useEditor((s) => s.keySelection)
  const presets = useEditor((s) => s.easePresets)
  const [hover, setHover] = useState<Ease | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const ids = visibleSelection(clips, keySelection)
  const current = selectedEase(clips, ids)
  const shape = selectedShape(clips, ids)
  const apply = (e: Ease) => applyEaseToKeys(e)
  const type = (t: KeyType) => setKeyType(t)
  // Сохранить можно кривую, которой ещё нет в библиотеке: Безье или кусок точной функции
  const savable = !!current && !sameEase(current, EASY_EASE) && (current.kind === 'bezier' || (current.kind === 'fn' && (current.a !== undefined || current.b !== undefined))) && !presets.some((p) => sameEase(p.ease, current))
  const commitName = () => {
    if (!current || naming === null) return
    saveEasePreset(naming.trim() || `Кривая ${presets.length + 1}`, current)
    setNaming(null)
    notify('Кривая сохранена в библиотеке')
  }
  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        <TypeBtn active={shape === 'diamond'} title="Обе стороны ключа прямые. Значок — ромб" onClick={() => type('linear')}>
          <ShapeIcon shape="diamond" /> Линейная
        </TypeBtn>
        <TypeBtn active={shape === 'hourglass'} title="Значение проходит ключ без рывка, ручки связаны. Значок — песочные часы" onClick={() => type('smooth')}>
          <ShapeIcon shape="hourglass" /> Плавная
        </TypeBtn>
        <TypeBtn active={shape === 'square'} title="Значение держится до следующего ключа. Значок — квадрат" onClick={() => type('hold')}>
          <ShapeIcon shape="square" /> Удержание
        </TypeBtn>
      </div>
      <div className="flex gap-1">
        <TypeBtn title="Easy Ease: скорость на ключе 0, влияние 33% (F9)" onClick={() => type('easy')}>
          Easy Ease
        </TypeBtn>
        <TypeBtn title="Только вход в ключ (⇧F9)" onClick={() => type('easyIn')}>
          Easy In
        </TypeBtn>
        <TypeBtn title="Только выход из ключа (⌘⇧F9)" onClick={() => type('easyOut')}>
          Easy Out
        </TypeBtn>
      </div>
      <Preview ease={hover ?? current} running={!!hover} />
      <div className="grid grid-cols-[42px_1fr_1fr_1fr] items-center gap-x-1 gap-y-[3px]">
        <span />
        {EASE_SIDES.map((s) => (
          <span key={s.side} className="text-center text-[10px] font-medium text-dim" title={s.title}>
            {s.label}
          </span>
        ))}
        {EASE_FAMILIES.map((family) => (
          <div key={family} className="contents">
            <span className="truncate text-[10.5px] text-muted" title={FAMILY_TITLE[family]}>
              {family}
            </span>
            {EASE_SIDES.map(({ side, title }) => {
              const e = familyEase(family, side)
              return (
                <Thumb
                  key={side}
                  name={e.fn}
                  ease={e}
                  active={!!current && sameEase(current, e)}
                  title={`${easeName(e)} — ${title}, ${FAMILY_TITLE[family]}`}
                  onHover={setHover}
                  onClick={() => apply(e)}
                />
              )
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between pt-1">
        <span className="text-[11px] text-muted">Мои кривые</span>
        {naming === null ? (
          <button
            type="button"
            disabled={!savable}
            data-save-ease=""
            title={savable ? 'Сохранить кривую выделенных ключей' : 'Выдели ключи со своей кривой: её форма правится в редакторе кривых'}
            className="flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted transition-colors enabled:hover:text-fg disabled:opacity-35"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setNaming('')}
          >
            <Plus size={12} /> Сохранить
          </button>
        ) : (
          <input
            autoFocus
            value={naming}
            placeholder="Название"
            onChange={(e) => setNaming(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') setNaming(null)
            }}
            className="w-[140px] rounded-[4px] bg-bg px-1.5 py-0.5 text-[11px] text-fg ring-1 ring-accent/70 outline-none"
          />
        )}
      </div>
      {presets.length > 0 ? (
        <div className="grid grid-cols-3 gap-1">
          {presets.map((p) => (
            <div key={p.id} className="group relative min-w-0">
              <Thumb name={p.name} ease={p.ease} active={!!current && sameEase(current, p.ease)} title={p.name} onHover={setHover} onClick={() => apply(p.ease)} />
              <div className="mt-0.5 truncate text-center text-[10px] text-dim">{p.name}</div>
              <button
                type="button"
                title="Удалить из библиотеки"
                className="absolute -top-1 -right-1 hidden h-[14px] w-[14px] items-center justify-center rounded-full bg-raised text-muted ring-1 ring-line-strong group-hover:flex hover:text-fg"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => deleteEasePreset(p.id)}
              >
                <X size={9} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[10.5px] leading-snug text-dim">Настрой кривую в редакторе (⇧F3) и сохрани: она появится здесь.</p>
      )}
    </div>
  )
}

/** Раздел инспектора: виден, пока выделены ключи. Состояние раскрытия при этом не теряется. */
export function EaseSection() {
  const count = useEditor((s) => s.keySelection.size)
  return (
    <div data-ease-section="" className={count ? '' : 'hidden'}>
      <Section title="Кривая ключей" icon={<Spline size={14} />}>
        <Library />
      </Section>
    </div>
  )
}

