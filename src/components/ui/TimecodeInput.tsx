import { useRef, useState, type KeyboardEvent } from 'react'
import { TC_HELP, formatTC, parseTC, snapToFrame } from '../../lib/timecode'
import { cx } from './controls'

/**
 * Таймкод «м:сс:кк» с вводом руками. Enter / уход с поля — применить, Esc — отменить,
 * ↑/↓ — ±1 кадр (Shift — ±10). Значение всегда на границе кадра.
 */
export function TimecodeInput({
  value,
  fps,
  onChange,
  min = 0,
  max = Infinity,
  title,
  className,
  disabled,
  bare,
  frameDigits = 2,
}: {
  value: number
  fps: number
  onChange: (t: number) => void
  min?: number
  max?: number
  title?: string
  className?: string
  disabled?: boolean
  /** Без рамки и подложки, с запасом под весь ролик: рамка появляется при наведении и вводе (время на панели таймлайна) */
  bare?: boolean
  frameDigits?: number
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  /** Фокус мышью: выделяем всё сразу, а отпускание кнопки не должно снять выделение */
  const justFocused = useRef(false)
  const shown = formatTC(value, fps, frameDigits)
  // Минуты растут с длиной ролика, а при 120 к/с кадры доходят до 119 даже у короткого клипа.
  const digits = bare ? formatTC(max, fps, frameDigits).length : 0
  const clamp = (t: number) => Math.min(max, Math.max(min, snapToFrame(t, fps)))

  const commit = () => {
    if (draft === null) return
    const t = parseTC(draft, fps, value)
    setDraft(null)
    if (t === null) {
      setBad(true)
      setTimeout(() => setBad(false), 700)
      return
    }
    const v = clamp(t)
    if (Math.abs(v - value) > 1e-6) onChange(v)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      commit()
      e.currentTarget.blur()
    } else if (e.key === 'Escape') {
      setDraft(null)
      e.currentTarget.blur()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const step = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)
      const v = clamp(snapToFrame(value, fps) + step / fps)
      setDraft(null)
      if (Math.abs(v - value) > 1e-6) onChange(v)
    }
  }

  return (
    <input
      value={draft ?? shown}
      style={bare ? { width: `calc(${digits}ch + 0.75rem)` } : undefined}
      disabled={disabled}
      spellCheck={false}
      title={title ? `${title}\n${TC_HELP}` : TC_HELP}
      onFocus={(e) => {
        setDraft(shown)
        e.target.select()
        justFocused.current = true
      }}
      onMouseUp={(e) => {
        if (!justFocused.current) return
        justFocused.current = false
        e.preventDefault()
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={onKey}
      className={cx(
        'px-1.5 py-1 font-mono text-[11.5px] tabular-nums ring-1 outline-none transition disabled:opacity-40',
        bare ? 'bg-transparent text-right focus:bg-field' : 'w-[78px] bg-field text-center',
        bad ? 'ring-accent' : bare ? 'ring-transparent hover:ring-line focus:ring-accent/70' : 'ring-line hover:ring-line-strong focus:ring-accent/70',
        className,
      )}
    />
  )
}
