/// Мелкие детали таймлайна: горизонтальная полоса, плейхед, кнопки.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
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
          data-timeline-thumb=""
          className="absolute top-1/2 h-[6px] -translate-y-1/2 rounded-full bg-(--tl-thumb) transition-colors group-hover/hbar:bg-(--tl-thumb-hover) group-active/hbar:bg-muted"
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
      {/* На 1 px ниже: через нижнюю границу линейки, иначе линия плейхеда прерывается на стыке с дорожками */}
      <div className="pointer-events-none absolute top-0 -bottom-px z-[15] -ml-px w-0.5 bg-fg" style={{ left: x }}>
        {/* Головка — закладка у верхнего края линейки, как в монтажках: прямоугольник со скруглённым верхом и остриё вниз,
            переходящее в линию. Рисунок, а не повёрнутый квадрат: остриё точно на оси плейхеда при любом масштабе экрана */}
        <svg data-playhead-head="" className="absolute top-0 -left-[5px] text-fg" width="12" height="16" viewBox="0 0 12 16">
          <path d="M0 2.5A2.5 2.5 0 0 1 2.5 0h7A2.5 2.5 0 0 1 12 2.5V9.2a1.5 1.5 0 0 1-.44 1.06L6.7 15.1a1 1 0 0 1-1.4 0L.44 10.26A1.5 1.5 0 0 1 0 9.2Z" fill="currentColor" />
        </svg>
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
  const page = useRef<{ time: number; from: number; to: number | null; last: number; pps: number; width: number } | null>(null)
  // Листаем по часам воспроизведения. При паузе, ручной прокрутке или смене масштаба старую цель забываем.
  useLayoutEffect(() => {
    const sc = scrollRef.current
    if (!sc) return
    const speed = ppsRef.current
    const x = T_PAD + time * speed
    const left = sc.scrollLeft
    if (!playing || x < left || x > left + viewW) {
      page.current = null
      if (x < left || x > left + viewW - 4) sc.scrollLeft = Math.max(0, x - (playing ? 24 : viewW / 2))
      return
    }
    const move = page.current
    if (move && move.last === left && move.pps === speed && move.width === viewW && time >= move.time) {
      const elapsed = time - move.time
      if (move.to === null) {
        // Когда окно короче секунды, плавно разгоняем дорожки до скорости плейхеда
        // и дальше ведём их непрерывно, иначе страницы мелькали бы несколько раз в секунду.
        const distance = elapsed * speed
        const ramp = viewW * 0.16
        sc.scrollLeft = move.from + (distance < ramp ? distance * distance / (2 * ramp) : distance - ramp / 2)
      } else {
        const t = Math.min(1, elapsed / Math.min(0.42, 0.25 * viewW / speed))
        sc.scrollLeft = move.from + (move.to - move.from) * t * t * (3 - 2 * t)
        if (t === 1) page.current = null
      }
      move.last = sc.scrollLeft
      return
    }
    page.current = null
    // Небольшой запас справа даёт плейхеду время на плавный разгон прокрутки.
    const follow = speed >= viewW
    const margin = follow ? viewW * 0.28 : Math.min(viewW * 0.25, 24 + speed * 0.09)
    if (x < left + viewW - margin) return
    const to = Math.min(sc.scrollWidth - sc.clientWidth, x - viewW * 0.1)
    if (to <= left) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) sc.scrollLeft = to
    else page.current = { time, from: left, to: follow ? null : to, last: left, pps: speed, width: viewW }
  }, [time, playing, viewW, scrollRef])
  return (
    <>
      {showFrame && <div data-playhead-frame="tracks" className="pointer-events-none absolute top-0 bottom-0 z-[4] bg-fg/[0.06]" style={{ left: T_PAD + frameStart(time, fps) * pps, width: frameW }} />}
      <div data-playhead="" className="pointer-events-none absolute top-0 bottom-0 z-10 -ml-px w-0.5 bg-fg" style={{ left: T_PAD + time * pps }} />
    </>
  )
}

export function IconBtn({ children, onClick, title, disabled, active, tone, ...attrs }: { children: ReactNode; onClick: () => void; title: string; disabled?: boolean; active?: boolean; tone?: 'violet' | 'orange' | 'gold' | 'cyan' | 'blue' | 'mint' | 'coral' }) {
  return (
    <button
      {...attrs}
      type="button"
      title={title}
      disabled={disabled}
      aria-pressed={active}
      data-tone={tone}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      className={cx(
        'flex h-8 w-8 items-center justify-center transition disabled:opacity-30 disabled:hover:bg-transparent',
        tone ? 'state-icon text-muted' : cx('hover:bg-raised hover:text-fg', active ? 'text-accent' : 'text-muted'),
      )}
    >
      {children}
    </button>
  )
}

export function RangeBtn({ children, onClick, title, primary }: { children: ReactNode; onClick: () => void; title: string; primary?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      className={cx(
        'inline-flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-semibold transition',
        primary ? 'bg-accent text-white hover:brightness-110' : 'bg-raised text-fg ring-1 ring-line hover:bg-hover',
      )}
    >
      {children}
    </button>
  )
}
