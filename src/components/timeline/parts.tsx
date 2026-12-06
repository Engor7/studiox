/// Мелкие детали таймлайна: горизонтальная полоса, плейхед, кнопки.
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react'
import { useEditor } from '../../store/editor'
import { frameStart } from '../../lib/timecode'
import { HBAR_H, T_PAD } from './layout'
import { cx } from '../ui/controls'

/**
 * Горизонтальная прокрутка — как в монтажках: нижняя строка таймлайна. Под колонкой «Слои» — пустая ячейка
 * (граница между колонками не прерывается), под дорожками — полоса, в углу — место вертикальной полосы.
 * Тянуть ползунок; клик мимо него — перейти туда.
 */
export function HScrollbar({ scrollRef, scrollX, viewW, contentW, labelW }: { scrollRef: RefObject<HTMLDivElement | null>; scrollX: number; viewW: number; contentW: number; labelW: number }) {
  const drag = useRef<{ x0: number; s0: number } | null>(null)
  const max = contentW - viewW
  const thumbW = Math.max(32, (viewW * viewW) / contentW)
  // Сколько пикселей прокрутки на пиксель ползунка
  const k = max / Math.max(1, viewW - thumbW)
  const left = Math.max(0, Math.min(viewW - thumbW, scrollX / k))
  const scrollTo = (x: number) => {
    const sc = scrollRef.current
    if (sc) sc.scrollLeft = Math.max(0, Math.min(max, x))
  }
  return (
    <div className="absolute inset-x-0 bottom-0 z-40 flex border-t border-line bg-panel" style={{ height: HBAR_H }}>
      <div className="shrink-0 border-r border-line" style={{ width: labelW }} />
      <div
        className="group/hbar relative shrink-0 touch-none"
        style={{ width: viewW }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const r = e.currentTarget.getBoundingClientRect()
          const x = e.clientX - r.left
          // Мимо ползунка — сразу туда (серединой ползунка под курсор), и дальше можно тянуть
          if (x < left || x > left + thumbW) scrollTo((x - thumbW / 2) * k)
          drag.current = { x0: e.clientX, s0: scrollRef.current?.scrollLeft ?? 0 }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d) scrollTo(d.s0 + (e.clientX - d.x0) * k)
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <div
          className="absolute top-1/2 h-[6px] -translate-y-1/2 rounded-full bg-white/25 transition-colors group-hover/hbar:bg-white/40 group-active/hbar:bg-white/55"
          style={{ left, width: thumbW }}
        />
      </div>
    </div>
  )
}

export function PlayheadHead({ pps, frameW, showFrame }: { pps: number; frameW: number; showFrame: boolean }) {
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps) || 30
  const x = T_PAD + time * pps
  return (
    <>
      {showFrame && (
        <div data-playhead-frame="ruler" className="pointer-events-none absolute inset-y-0 z-[5] bg-fg/20" style={{ left: T_PAD + frameStart(time, fps) * pps, width: frameW }} />
      )}
      <div className="pointer-events-none absolute top-0 bottom-0 z-[15] -ml-px w-0.5 bg-fg" style={{ left: x }}>
        <div className="absolute -bottom-1 -left-[4px] h-2.5 w-2.5 rotate-45 rounded-[2px] bg-fg" />
      </div>
    </>
  )
}

export function PlayheadLine({ pps, frameW, showFrame, scrollRef, viewW }: { pps: number; frameW: number; showFrame: boolean; scrollRef: RefObject<HTMLDivElement | null>; viewW: number }) {
  const time = useEditor((s) => s.time)
  const playing = useEditor((s) => s.playing)
  const fps = useEditor((s) => s.project.fps) || 30
  const ppsRef = useRef(pps)
  ppsRef.current = pps
  // Плейхед уехал за край — листаем дорожки за ним (при воспроизведении — страницами)
  useEffect(() => {
    const sc = scrollRef.current
    if (!sc) return
    const x = T_PAD + time * ppsRef.current
    const left = sc.scrollLeft
    if (playing) {
      if (x > left + viewW - 24 || x < left) sc.scrollLeft = Math.max(0, x - 24)
    } else if (x < left || x > left + viewW - 4) sc.scrollLeft = Math.max(0, x - viewW / 2)
  }, [time, playing, viewW, scrollRef])
  return (
    <>
      {showFrame && <div data-playhead-frame="tracks" className="pointer-events-none absolute top-0 bottom-0 z-[4] bg-fg/[0.06]" style={{ left: T_PAD + frameStart(time, fps) * pps, width: frameW }} />}
      <div data-playhead="" className="pointer-events-none absolute top-0 bottom-0 z-10 -ml-px w-0.5 bg-fg" style={{ left: T_PAD + time * pps }} />
    </>
  )
}

export function IconBtn({ children, onClick, title, disabled, active, ...attrs }: { children: ReactNode; onClick: () => void; title: string; disabled?: boolean; active?: boolean }) {
  return (
    <button
      {...attrs}
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      className={cx(
        'flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-raised hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent',
        active ? 'text-accent' : 'text-muted',
      )}
    >
      {children}
    </button>
  )
}

export function ToolBtn({ children, onClick, title, active }: { children: ReactNode; onClick: () => void; title: string; active: boolean }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      aria-pressed={active}
      className={cx('flex h-8 w-8 items-center justify-center rounded-lg transition-colors', active ? 'bg-white/[0.1] text-fg' : 'text-muted hover:text-fg')}
    >
      {children}
    </button>
  )
}

/**
 * Переключатель из нескольких кнопок (просьба 2026-12-06, отсюда новый вид переключателей): общая подложка
 * без обводки и без внутреннего отступа, выбранная кнопка заполняет её край в край и светлее. Без рамки в рамке и тени.
 */
export function ToolGroup({ children }: { children: ReactNode }) {
  return <div className="flex items-center rounded-lg bg-white/[0.04]">{children}</div>
}

export function RangeBtn({ children, onClick, title, primary }: { children: ReactNode; onClick: () => void; title: string; primary?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-semibold transition',
        primary ? 'bg-accent text-white hover:brightness-110' : 'bg-raised text-fg ring-1 ring-line hover:bg-hover',
      )}
    >
      {children}
    </button>
  )
}

export function AddBtn({ children, onClick, title, ...attrs }: { children: ReactNode; onClick: (e?: ReactMouseEvent<HTMLButtonElement>) => void; title: string }) {
  return (
    <button
      {...attrs}
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      className="inline-flex items-center gap-1.5 rounded-md bg-raised px-2.5 py-1.5 text-[11.5px] font-semibold text-fg ring-1 ring-line transition hover:bg-hover"
    >
      {children}
    </button>
  )
}
