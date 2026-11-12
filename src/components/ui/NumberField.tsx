import { useState } from 'react'
import { formatNumber, parseNumber } from '../../lib/props'
import { usePointerDrag } from './usePointerDrag'
import { cx } from './controls'

/**
 * Число: тянешь мышью — меняется (Shift — ×10, ⌘ — ×0,1), клик или Tab — ввод с клавиатуры,
 * Enter — принять, Esc — отменить.
 */
export function NumberField({
  value,
  onChange,
  step = 1,
  mul = 1,
  unit = '',
  digits = 1,
  min,
  max,
  disabled,
  title,
  className,
  autoEdit,
  onPaste,
  strict = false,
  log = false,
}: {
  value: number
  onChange: (v: number) => void
  step?: number
  mul?: number
  unit?: string
  digits?: number
  min?: number
  max?: number
  disabled?: boolean
  title?: string
  className?: string
  /** Сразу в режиме ввода */
  autoEdit?: boolean
  onPaste?: (text: string) => boolean
  strict?: boolean
  /** Тянуть по октавам: 60 пикселей — октава. Для частот: шаг в герцах внизу шкалы слишком крупный, вверху — мелкий */
  log?: boolean
}) {
  const [editing, setEditing] = useState<string | null>(autoEdit ? formatNumber(value * mul, Math.max(digits, 3)).replace('−', '-') : null)
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))
  const text = `${formatNumber(value * mul, digits)}${unit}`

  const drag = usePointerDrag({
    start: point => disabled ? null : { x0: point.clientX, v0: value },
    move: (point, d) => {
      const k = (point.shiftKey ? 10 : 1) * (point.metaKey || point.ctrlKey ? 0.1 : 1)
      const dx = point.clientX - d.x0
      onChange(clamp(log && d.v0 > 0 ? d.v0 * Math.pow(2, (dx * k) / 60) : d.v0 + dx * step * k))
    },
    end: (_, d, moved, cancelled) => {
      if (!moved && !cancelled) setEditing(formatNumber(d.v0 * mul, Math.max(digits, 3)).replace('−', '-'))
    },
  })

  const commit = (raw: string) => {
    const v = parseNumber(raw)
    if (v === null && strict) return
    if (v !== null) onChange(clamp(v / mul))
    setEditing(null)
  }

  if (editing !== null) {
    return (
      <input
        autoFocus
        value={editing}
        aria-invalid={strict && parseNumber(editing) === null}
        onChange={(e) => setEditing(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.target.value)}
        onPaste={(e) => { if (onPaste?.(e.clipboardData.getData('text'))) { e.preventDefault(); setEditing(null) } }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.code === 'Enter') e.currentTarget.blur()
          if (e.code === 'Escape') setEditing(null)
        }}
        className={cx('min-w-0 rounded-[3px] bg-bg px-0.5 text-right font-mono text-[11px] text-fg tabular-nums ring-1 outline-none', strict && parseNumber(editing) === null ? 'ring-red-400' : 'ring-accent/70', className)}
        style={{ width: `${Math.max(5, editing.length + 1)}ch` }}
      />
    )
  }
  return (
    <span
      role="spinbutton"
      tabIndex={disabled ? -1 : 0}
      data-numfield=""
      title={title ?? 'Тяни — изменить (Shift — быстрее, ⌘ — точнее) · клик — ввести число'}
      className={cx(
        'inline-block touch-none rounded-[3px] px-0.5 text-right font-mono text-[11px] whitespace-nowrap tabular-nums select-none',
        disabled ? 'cursor-default text-dim' : 'cursor-ew-resize text-[#7db4ff] hover:bg-white/5 focus-visible:outline-1 focus-visible:outline-accent',
        className,
      )}
      onMouseDown={(e) => e.preventDefault()}
      onFocus={() => !disabled && setEditing(formatNumber(value * mul, Math.max(digits, 3)).replace('−', '-'))}
      {...drag}
    >
      {text}
    </span>
  )
}

