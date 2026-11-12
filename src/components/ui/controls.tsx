import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

/** Подзаголовок внутри раздела или карточки: редкие настройки сворачиваются на месте. */
export function SubGroup({ title, defaultOpen = true, children }: { title: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div data-subgroup={title}>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-[24px] w-full items-center gap-1 text-left text-[11px] text-muted select-none hover:text-fg">
        <ChevronDown size={12} className={cx('shrink-0 text-dim transition-transform duration-100', !open && '-rotate-90')} />
        {title}
      </button>
      {open && <div className="pl-3">{children}</div>}
    </div>
  )
}

export function Section({
  title,
  icon,
  children,
  right,
  defaultOpen = true,
  reveal,
}: {
  title: string
  icon?: ReactNode
  children: ReactNode
  right?: ReactNode
  defaultOpen?: boolean
  reveal?: object | null
}) {
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => { if (reveal) setOpen(true) }, [reveal])
  return (
    <section data-section={title} className="border-b border-line">
      <div className="flex items-center gap-2 px-4 py-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex flex-1 items-center gap-2 text-left text-[12px] font-semibold uppercase tracking-[0.08em] text-muted hover:text-fg"
        >
          {icon && <span className="text-accent">{icon}</span>}
          {title}
          {!right && <ChevronDown size={14} className={cx('ml-auto transition-transform', !open && '-rotate-90')} />}
        </button>
        {/* Кнопки раздела — между названием и стрелкой: стрелка у всех разделов на одном месте */}
        {right}
        {right && (
          <button type="button" onClick={() => setOpen(!open)} aria-label={open ? 'Свернуть' : 'Развернуть'} className="text-muted hover:text-fg">
            <ChevronDown size={14} className={cx('transition-transform', !open && '-rotate-90')} />
          </button>
        )}
      </div>
      {open && children && <div className="space-y-3 px-4 pb-4">{children}</div>}
    </section>
  )
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format,
  hint,
  disabled,
  defaultValue,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
  hint?: string
  disabled?: boolean
  defaultValue?: number
}) {
  const pct = ((value - min) / (max - min)) * 100
  return (
    <label className={cx('block', disabled && 'opacity-50')} title={hint}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[12.5px] text-fg/90">{label}</span>
        <span
          className="cursor-default font-mono text-[11px] tabular-nums text-muted"
          onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
          title={defaultValue !== undefined ? 'Двойной клик — сбросить' : undefined}
        >
          {format ? format(value) : value.toFixed(2)}
        </span>
      </div>
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ '--p': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
      />
      {hint && <p className="mt-0.5 text-[11px] leading-snug text-dim">{hint}</p>}
    </label>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <span className="flex-1">
        <span className="block text-[12.5px] text-fg/90">{label}</span>
        {hint && <span className="block text-[11px] leading-snug text-dim">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors',
          checked ? 'bg-accent' : 'bg-line-strong',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-4',
          )}
        />
      </button>
    </label>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  size?: 'sm' | 'md'
}) {
  return (
    <div className="flex rounded-lg bg-raised p-0.5 ring-1 ring-line">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex flex-1 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors',
            size === 'sm' ? 'px-2 py-1 text-[11.5px]' : 'px-2.5 py-1.5 text-[12px]',
            value === o.value ? 'bg-hover text-fg shadow-sm ring-1 ring-line-strong' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Button({
  children,
  onClick,
  variant = 'secondary',
  disabled,
  className,
  title,
  type = 'button',
  autoFocus,
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  disabled?: boolean
  className?: string
  title?: string
  type?: 'button' | 'submit'
  autoFocus?: boolean
}) {
  return (
    <button
      type={type}
      title={title}
      autoFocus={autoFocus}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'primary' && 'bg-accent text-white shadow-[0_6px_24px_-8px_var(--color-accent)] hover:brightness-110 active:brightness-95',
        variant === 'secondary' && 'bg-raised text-fg ring-1 ring-line hover:bg-hover',
        variant === 'ghost' && 'text-muted hover:bg-raised hover:text-fg',
        variant === 'danger' && 'bg-raised text-accent ring-1 ring-line hover:bg-accent-soft',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function ColorField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <label className="flex items-center gap-2">
      {/* Текста в поле нет: ⌘Z и остальные клавиши работают и после выбора цвета */}
      <input type="color" data-hotkeys="" className="swatch" value={toHex(value)} onChange={(e) => onChange(e.target.value)} />
      {label && <span className="text-[12.5px] text-fg/90">{label}</span>}
      <span className="ml-auto font-mono text-[11px] uppercase text-muted">{toHex(value)}</span>
    </label>
  )
}

function toHex(c: string) {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = c.match(/\d+/g)
  if (!m) return '#000000'
  return `#${m.slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`
}

export function Dots({ value, max = 4, color = 'bg-accent' }: { value: number; max?: number; color?: string }) {
  return (
    <span className="inline-flex gap-0.5">
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={cx('h-1.5 w-1.5 rounded-full', i < value ? color : 'bg-line-strong')} />
      ))}
    </span>
  )
}

export function ProgressBar({ value, indeterminate }: { value: number; indeterminate?: boolean }) {
  return (
    <div className="relative h-1.5 overflow-hidden rounded-full bg-line">
      <div
        className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-200"
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
      />
      {indeterminate && <div className="shimmer absolute inset-0" />}
    </div>
  )
}
