import { useEffect, useId, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import { TbChevronDown } from './icons'
import { setSectionOpen, useSectionsOpen } from '../../lib/sectionsOpen'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

// Переключатели и вкладки (просьбы 2026-12-06, 2026-12-08): подложка без обводки. Выбранное — сплошная плашка светлее подложки:
// в тёмной теме того же холодного оттенка с белым текстом (белые плашки спорили с кадром, 2026-12-14), в светлой — белая на серой
// подложке (чёрная там «лютая хуйня», просьба 2026-12-09). Невыбранное — приглушённый текст,
// под мышью светлеют только значок или текст, фон не меняется (просьба 2026-12-08).
/** Подложка ряда: радиус 6 px, кнопки 4 px при отступе 2 px (просьба 2026-12-09). */
export const SEG = 'rounded-[6px] bg-seg p-0.5 [&>button]:rounded-[4px]'
/** Подложка в строке свойства: тот же вид */
export const SEG_SM = SEG
export const SEG_ON = 'bg-seg-on text-seg-on-fg'
export const SEG_OFF = 'text-muted enabled:hover:text-fg disabled:text-dim'

/** Кнопка-значок шапки и колонки инструментов (2026-12-14): значок светлее приглушённого текста — действие доступно, а не
 *  выключено; под мышью и с открытым окном — подложка и белый значок, недоступная — полупрозрачная */
export const toolBtn = (open = false) => cx('relative flex h-8 w-8 shrink-0 items-center justify-center transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-35', open ? 'bg-hover text-fg' : 'text-icon')

/// Пустые слоты нужны только для выравнивания с соседними анимируемыми параметрами.
export function FieldRow({ label, children, title, htmlFor, property = false }: { label: string; children: ReactNode; title?: string; htmlFor?: string; property?: boolean }) {
  const Label = htmlFor ? 'label' : 'span'
  return <div data-field-row={label} data-field-align={property ? 'property' : undefined} className="prop-row h-[28px] text-[12px]" title={title}>
    {property && <><span className="prop-slot" /><span className="prop-slot" /></>}
    <Label data-prop-label="" title={label} htmlFor={htmlFor} className={cx('min-w-0 flex-1 truncate text-fg/90', property && 'prop-label')}>{label}</Label>
    <div data-prop-value="" className="flex min-w-0 shrink-0 items-center justify-end gap-1">{children}</div>
  </div>
}

/** Подзаголовок смешанной группы стоит в колонке подписей её параметров. */
export function FieldHeading({ children }: { children: ReactNode }) {
  return <div data-field-heading="" data-field-align="property" className="prop-row h-[28px] text-[12px] font-medium text-muted">
    <span className="prop-slot" /><span className="prop-slot" />
    <span data-prop-label="" className="prop-label">{children}</span>
  </div>
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <span data-select="" className={cx('relative inline-flex min-w-0 shrink-0', className)}>
    <select {...props} className="h-[24px] w-full min-w-0 appearance-none truncate bg-field pr-6 pl-1.5 text-[11.5px] text-fg ring-1 ring-line outline-none hover:ring-line-strong focus-visible:ring-accent/60 disabled:opacity-40" />
    <TbChevronDown size={12} className="pointer-events-none absolute top-1/2 right-[6px] -translate-y-1/2 text-dim" />
  </span>
}

/** Линия принадлежит всему содержимому, поэтому не прерывается у вложенных групп. */
export function Disclosure({ title, defaultOpen = true, children, open: controlled, onOpenChange, header, flat = false }: {
  title: string; defaultOpen?: boolean; children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void
  header?: (toggle: () => void, open: boolean) => ReactNode
  /** Группа среди обычных полей без секундомеров (вкладка «Анимации»): линия сверху, название от края, стрелка справа, без отступа */
  flat?: boolean
}) {
  const [localOpen, setOpen] = useState(defaultOpen)
  const open = controlled ?? localOpen
  const toggle = () => { setOpen(!open); onOpenChange?.(!open) }
  if (flat) return (
    <div data-subgroup={title} data-disclosure={title} data-disclosure-flat="" className="border-t border-line">
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={toggle} aria-expanded={open} className="flex h-9 w-full items-center gap-2 text-left text-[12px] font-medium text-muted select-none hover:text-fg">
        <span data-prop-label="" className="min-w-0 flex-1 truncate">{title}</span>
        <TbChevronDown data-disclosure-arrow="" size={14} className={cx('shrink-0 text-dim transition-transform duration-100', !open && '-rotate-90')} />
      </button>
      {open && <div data-disclosure-content="" className="space-y-2 pb-3">{children}</div>}
    </div>
  )
  return (
    <div data-subgroup={title} data-disclosure={title}>
      {header ? header(toggle, open) : <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={toggle} aria-expanded={open} className="prop-row h-[28px] w-full text-left text-[12px] text-muted select-none hover:text-fg">
        {/* Стрелка — в колонке секундомера, название — в колонке подписей свойств */}
        <TbChevronDown data-disclosure-arrow="" size={12} className={cx('mx-[1.5px] shrink-0 text-dim transition-transform duration-100', !open && '-rotate-90')} />
        <span className="prop-slot" />
        <span data-prop-label="" className="prop-label">{title}</span>
      </button>}
      {open && <div data-disclosure-content="" className="relative flow-root ml-[7px] border-l border-line pl-3">{children}</div>}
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
  labels = false,
  count,
}: {
  title: string
  icon?: ReactNode
  children: ReactNode
  right?: ReactNode
  defaultOpen?: boolean
  reveal?: object | null
  /** Поля раздела стоят среди свойств с секундомером: подписи обычных полей — в их колонке (CSS [data-label-column]) */
  labels?: boolean
  /** Сколько элементов в разделе (масок); 0 и пусто не показываются */
  count?: number
}) {
  // Свёрнутость общая для всех слоёв и запоминается в браузере по названию раздела
  const open = useSectionsOpen(s => s.open[title]) ?? defaultOpen
  const setOpen = (v: boolean) => setSectionOpen(title, v)
  useEffect(() => { if (reveal) setSectionOpen(title, true) }, [reveal, title])
  return (
    <section data-section={title} className="border-b border-line">
      {/* Заголовок как у блоков левой панели: высота строки вкладок, шрифт вкладок, иконка приглушена */}
      <div className="group/section flex h-10 items-center gap-2 px-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-full min-w-0 flex-1 items-center gap-2 text-left text-[12.5px] font-medium text-fg"
        >
          {icon && <span className="flex w-4 shrink-0 justify-center text-muted transition-colors group-hover/section:text-fg">{icon}</span>}
          <span className="truncate">{title}</span>
          {!!count && <span data-section-count={count} className="text-[11px] font-normal text-dim tabular-nums">{count}</span>}
        </button>
        {/* Кнопки раздела — между названием и стрелкой: стрелка у всех разделов на одном месте */}
        {right}
        <button type="button" onClick={() => setOpen(!open)} aria-label={open ? 'Свернуть' : 'Развернуть'} className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center text-dim transition-colors hover:text-fg">
          <TbChevronDown size={14} className={cx('transition-transform', !open && '-rotate-90')} />
        </button>
      </div>
      {open && children && <div data-label-column={labels ? '' : undefined} className="space-y-2 px-4 pb-4">{children}</div>}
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
    <label data-slider="" className={cx('block', disabled && 'opacity-50')} title={hint}>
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
  row,
  disabled,
  data,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
  row?: boolean
  disabled?: boolean
  /** data-атрибуты самого переключателя (для проверок) */
  data?: Record<string, string>
}) {
  const id = useId()
  const control = <button
        {...data}
        id={row ? id : undefined}
        type="button"
        role="switch"
        disabled={disabled}
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors disabled:cursor-default disabled:opacity-35',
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
  if (row) return <div><FieldRow label={label} htmlFor={id}>{control}</FieldRow>{hint && <p data-field-hint="" className="text-[11px] leading-snug text-dim">{hint}</p>}</div>
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <span className="flex-1">
        <span className="block text-[12.5px] text-fg/90">{label}</span>
        {hint && <span className="block text-[11px] leading-snug text-dim">{hint}</span>}
      </span>
      {control}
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
  options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]
  onChange: (v: T) => void
  /** xs — внутри строки свойства (28 px): по высоте как список, соседние строки не слипаются */
  size?: 'xs' | 'sm' | 'md'
}) {
  return (
    <div className={cx('flex', size === 'xs' ? SEG_SM : SEG)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          data-value={o.value}
          aria-pressed={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex flex-1 items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-colors disabled:cursor-default',
            size === 'xs' ? 'px-1.5 py-[1px] text-[11px] leading-[18px]' : size === 'sm' ? 'px-2 py-1 text-[11.5px]' : 'px-2.5 py-1.5 text-[12px]',
            value === o.value ? SEG_ON : SEG_OFF,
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
  ...attrs
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'panel'
  disabled?: boolean
  className?: string
  title?: string
  type?: 'button' | 'submit'
  autoFocus?: boolean
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick' | 'type' | 'className' | 'title' | 'disabled'> & { ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      {...attrs}
      type={type}
      title={title}
      autoFocus={autoFocus}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        // panel — действие в боковой панели: тонкая рамка, приглушённый текст, одна высота у всех (2026-12-06)
        variant === 'panel' ? 'h-8 gap-1.5 px-3 text-[12px] font-medium text-soft ring-1 ring-line enabled:hover:bg-hover enabled:hover:text-fg' : 'gap-2 px-3 py-2 text-[12.5px] font-semibold',
        variant === 'primary' && 'bg-primary text-white enabled:hover:bg-primary-hover enabled:active:bg-primary',
        variant === 'secondary' && 'bg-raised text-fg hover:bg-hover',
        variant === 'ghost' && 'text-muted hover:bg-raised hover:text-fg',
        variant === 'danger' && 'bg-raised text-danger hover:bg-danger/12',
        className,
      )}
    >
      {children}
    </button>
  )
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
    <div data-progress-bar="" className="relative h-1.5 overflow-hidden rounded-[3px] bg-line">
      <div
        data-progress-fill=""
        className="absolute inset-y-0 left-0 bg-pending transition-[width] duration-200"
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
      />
      {indeterminate && <div className="shimmer absolute inset-0" />}
    </div>
  )
}
