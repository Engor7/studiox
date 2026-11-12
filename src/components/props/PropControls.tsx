/// Строка свойства — одна на таймлайн и инспектор: значение (тянешь — меняется, клик — ввод), секундомер, ◀ ◆ ▶.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Diamond, Link2, Timer, Unlink2 } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { editFrame, evalProp, visibleKeys } from '../../lib/anim'
import { gotoKey, linkScale, selectPropKeys } from '../../lib/keys'
import { patchSelectedClips, resetSelectedProp, toggleSelectedAnim, toggleSelectedKey, writeSelectedProp } from '../../lib/selectionActions'
import { colorToHex, displayOf, formatNumber, hexToColor, parseNumber, propDef, propTitle, vecAxes, type PropDef } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Color, Value, Vec3 } from '../../lib/types'
import { BehaviorButton } from './BehaviorButton'
import { cx } from '../ui/controls'

const clampTo = (d: PropDef, v: number) => {
  let x = v
  if (d.min !== undefined) x = Math.max(d.min, x)
  if (d.max !== undefined) x = Math.min(d.max, x)
  return x
}

/** Значение свойства на кадре плейхеда. Подписка на время — только если свойство анимировано. */
export function usePropValue(clip: Clip, path: string): Value {
  const fps = useEditor((s) => s.project.fps) || 30
  const prop = clip.props[path]
  const f = useEditor((s) => (prop?.keys.length ? editFrame(clip, s.time, fps) : 0))
  if (!prop) return 0
  const v = evalProp(prop, f)
  // Кривая с заходом за край (Back, Elastic) не показывает значения вне диапазона свойства: рендер их тоже не применяет
  const d = propDef(path, clip.kind)
  if (!d || !prop.keys.length) return v
  return typeof v === 'number' ? clampTo(d, v) : d.type === 'vec3' ? ((v as Vec3).map((x) => clampTo(d, x)) as Vec3) : v
}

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
}) {
  const [editing, setEditing] = useState<string | null>(autoEdit ? formatNumber(value * mul, Math.max(digits, 3)).replace('−', '-') : null)
  const drag = useRef<{ x0: number; v0: number; moved: boolean } | null>(null)
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))
  const text = `${formatNumber(value * mul, digits)}${unit}`

  const commit = (raw: string) => {
    const v = parseNumber(raw)
    if (v !== null) onChange(clamp(v / mul))
    setEditing(null)
  }

  if (editing !== null) {
    return (
      <input
        autoFocus
        value={editing}
        onChange={(e) => setEditing(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setEditing(null)
        }}
        className={cx('min-w-0 rounded-[3px] bg-bg px-0.5 text-right font-mono text-[11px] text-fg tabular-nums ring-1 ring-accent/70 outline-none', className)}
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
      onPointerDown={(e: RPointerEvent<HTMLSpanElement>) => {
        if (disabled || e.button !== 0) return
        e.stopPropagation()
        drag.current = { x0: e.clientX, v0: value, moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const dx = e.clientX - d.x0
        if (!d.moved && Math.abs(dx) < 2) return
        d.moved = true
        const k = (e.shiftKey ? 10 : 1) * (e.metaKey || e.ctrlKey ? 0.1 : 1)
        onChange(clamp(d.v0 + dx * step * k))
      }}
      onPointerUp={() => {
        const d = drag.current
        drag.current = null
        if (d && !d.moved) setEditing(formatNumber(value * mul, Math.max(digits, 3)).replace('−', '-'))
      }}
      onPointerCancel={() => (drag.current = null)}
    >
      {text}
    </span>
  )
}

/** Цвет: образец, клик — системная палитра. Прозрачность цвета при выборе сохраняется. */
export function ColorValue({ value, onChange, disabled, showHex, alpha }: { value: Color; onChange: (c: Color, components?: number[]) => void; disabled?: boolean; showHex?: boolean; alpha?: boolean }) {
  const hex = colorToHex(value)
  return (
    <div className="flex items-center gap-1.5">
      <label className={cx('flex items-center gap-1.5', disabled ? 'pointer-events-none opacity-50' : 'cursor-pointer')} title="Выбрать цвет">
        <input
          type="color"
          className="swatch-sm"
          // Горячие клавиши работают и после выбора цвета, пока фокус ещё на образце
          data-hotkeys=""
          value={hex}
          disabled={disabled}
          onChange={(e) => onChange(hexToColor(e.target.value, value[3]), [0, 1, 2])}
          onPointerDown={(e) => e.stopPropagation()}
        />
        {showHex && <span className="font-mono text-[10.5px] text-muted uppercase">{hex}</span>}
      </label>
      {alpha && <span data-color-alpha=""><NumberField value={value[3]} min={0} max={1} step={0.005} mul={100} unit="%" digits={0} disabled={disabled} title="Непрозрачность цвета · тяни или введи процент" onChange={(a) => onChange([value[0], value[1], value[2], a], [3])} /></span>}
    </div>
  )
}

/** Поля значения по типу свойства. */
export function ValueFields({ d, clip, value, onChange, disabled, showHex, autoEdit }: { d: PropDef; clip: Clip; value: Value; onChange: (v: Value, components?: number[]) => void; disabled?: boolean; showHex?: boolean; autoEdit?: boolean }) {
  const { mul, unit, digits } = displayOf(d)
  // Контур правится на холсте пером
  if (d.type === 'path') return null
  if (d.type === 'color') return <ColorValue value={value as Color} onChange={onChange} disabled={disabled} showHex={showHex} alpha={d.alpha} />
  if (d.type === 'toggle') {
    const on = (value as number) >= 0.5
    return (
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        title={on ? 'Включено' : 'Выключено'}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onChange(on ? 0 : 1)}
        className={cx('relative h-[14px] w-[24px] shrink-0 rounded-full transition-colors', on ? 'bg-accent' : 'bg-hover ring-1 ring-line-strong')}
      >
        <span className={cx('absolute top-[2px] left-[2px] h-[10px] w-[10px] rounded-full bg-white transition-transform', on && 'translate-x-[10px]')} />
      </button>
    )
  }
  if (d.type === 'select') {
    const width = d.fx?.type === 'ascii' && d.group ? 'w-[120px]'
      : d.path.endsWith('.vShape') || d.fx?.type === 'ascii' ? 'w-[140px]' : 'w-[108px]'
    return (
      <div className="relative mr-0.5 shrink-0">
        <select
          value={value as number}
          disabled={disabled}
          aria-label={d.label}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => onChange(Number(e.target.value))}
          className={cx('block h-[22px] appearance-none rounded-md bg-bg pr-5 pl-1.5 text-[11.5px] ring-1 ring-line outline-none hover:ring-line-strong focus:ring-accent/60 disabled:opacity-40', width)}
        >
          {d.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 text-dim" />
      </div>
    )
  }
  if (d.type === 'vec3') {
    const v = value as Vec3
    const axes = vecAxes(d)
    return (
      <div className="flex items-center gap-1">
        {axes.map((i) => (
          <NumberField
            key={i}
            autoEdit={autoEdit && i === axes[0]}
            value={v[i]}
            step={d.step}
            mul={mul}
            unit={unit}
            digits={digits}
            min={d.min}
            max={d.max}
            disabled={disabled}
            title={`${(d.letters ?? 'XYZ')[i]} — тяни, чтобы изменить (Shift — быстрее, ⌘ — точнее) · клик — ввести число`}
            onChange={(next) => {
              if (d.path === 'scale' && clip.scaleLock) return onChange(linkScale(v, i, next), [i])
              const out: Vec3 = [...v]
              out[i] = next
              onChange(out, [i])
            }}
          />
        ))}
      </div>
    )
  }
  return <NumberField autoEdit={autoEdit} value={value as number} step={d.step} mul={mul} unit={unit} digits={digits} min={d.min} max={d.max} disabled={disabled} onChange={(next) => onChange(clampTo(d, next))} />
}

function Mini({ children, title, onClick, disabled, active, narrow }: { children: ReactNode; title: string; onClick?: () => void; disabled?: boolean; active?: boolean; narrow?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.preventDefault()}
      className={cx('flex h-[18px] shrink-0 items-center justify-center rounded-[3px] transition-colors disabled:cursor-default disabled:opacity-25', narrow ? 'w-[12px]' : 'w-[15px]', active ? 'text-accent' : 'text-dim enabled:hover:text-fg')}
    >
      {children}
    </button>
  )
}

/** Секундомер: включает анимацию и ставит ключ в позиции плейхеда, выключение удаляет ключи. */
export function Stopwatch({ clip, path, disabled }: { clip: Clip; path: string; disabled?: boolean }) {
  const on = !!clip.props[path]?.keys.length
  return (
    <Mini
      title={on ? 'Выключить анимацию: ключи удалятся, останется текущее значение' : 'Включить анимацию: ключ в позиции плейхеда'}
      active={on}
      disabled={disabled}
      onClick={() => toggleSelectedAnim(clip.id, path)}
    >
      <Timer size={13} strokeWidth={on ? 2.4 : 1.8} />
    </Mini>
  )
}

/** ◀ ◆ ▶: к предыдущему ключу, поставить или убрать ключ, к следующему. */
export function KeyNav({ clip, path, disabled, compact }: { clip: Clip; path: string; disabled?: boolean; compact?: boolean }) {
  const fps = useEditor((s) => s.project.fps) || 30
  const prop = clip.props[path]
  const animated = !!prop?.keys.length
  const frame = useEditor((s) => (animated ? editFrame(clip, s.time, fps) : 0))
  if (!prop || !animated) return compact ? null : <div className="w-[45px] shrink-0" />
  const keys = visibleKeys(prop, clip, fps)
  const on = keys.some((k) => k.f === frame)
  const hasPrev = keys.some((k) => k.f < frame)
  const hasNext = keys.some((k) => k.f > frame)
  return (
    <div className={cx('flex shrink-0 items-center justify-center', compact ? 'w-[36px]' : 'w-[45px]')}>
      <Mini title="К предыдущему ключу" narrow={compact} disabled={!hasPrev} onClick={() => gotoKey(clip.id, path, -1)}>
        <ChevronLeft size={12} />
      </Mini>
      <Mini title={on ? 'Убрать ключ' : 'Поставить ключ'} narrow={compact} active={on} disabled={disabled} onClick={() => toggleSelectedKey(clip.id, path)}>
        <Diamond size={10} strokeWidth={2.2} fill={on ? 'currentColor' : 'none'} />
      </Mini>
      <Mini title="К следующему ключу" narrow={compact} disabled={!hasNext} onClick={() => gotoKey(clip.id, path, 1)}>
        <ChevronRight size={12} />
      </Mini>
    </div>
  )
}

/**
 * Строка свойства. variant: timeline — в колонке таймлайна, inspector — в панели справа.
 * label — своя подпись вместо названия свойства, compact — без места под ключи, пока их нет: для узких ячеек.
 */
export function PropLine({ clipId, path, variant, indent = 0, owner, titled, label, compact }: { clipId: string; path: string; variant: 'timeline' | 'inspector'; indent?: number; owner?: string; titled?: boolean; label?: string; compact?: boolean }) {
  const clip = useEditor((s) => s.clips.find((c) => c.id === clipId))
  if (!clip || !clip.props[path]) return null
  return <PropLineBody clip={clip} path={path} variant={variant} indent={indent} owner={owner} titled={titled} label={label} compact={compact} />
}

function PropLineBody({ clip, path, variant, indent, owner, titled, label, compact }: { clip: Clip; path: string; variant: 'timeline' | 'inspector'; indent: number; owner?: string; titled?: boolean; label?: string; compact?: boolean }) {
  let d = propDef(path, clip.kind)
  if (path.startsWith('bh:')) {
    const owner = Object.entries(clip.props).find(([, p]) => p.behaviors?.some((b) => path.startsWith(`bh:${b.type}:${b.id}.`)))
    const od = owner && propDef(owner[0], clip.kind)
    if (d && path.endsWith('.amount') && (od?.type === 'percent' || owner?.[0] === 'scale')) d = { ...d, type: 'percent', step: 0.01 }
    if (d && path.startsWith('bh:spin:') && od?.type !== 'angle' && owner?.[0] !== 'rotation') d = { ...d, unit: ' /с' }
  }
  const value = usePropValue(clip, path)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  if (!d) return null
  const scale = path === 'scale'
  const twoRows = compact && path.startsWith('crop')
  // Выбор из списка не анимируется
  const fixed = d.type === 'select'
  return (
    <div data-prop={path} className={cx('h-full min-w-0 items-center gap-x-1', twoRows ? 'grid grid-cols-[15px_15px_minmax(0,1fr)_36px] grid-rows-2' : 'flex', variant === 'inspector' ? 'text-[12px]' : 'pr-1 text-[11px]')} style={{ paddingLeft: indent }}>
      {fixed ? <span className="w-[15px] shrink-0" /> : <Stopwatch clip={clip} path={path} disabled={locked} />}
      <BehaviorButton clip={clip} path={path} disabled={locked} />
      <span
        className={cx('min-w-0 flex-1 truncate select-none', twoRows && 'col-span-2', variant === 'inspector' ? 'text-fg/90' : 'cursor-default text-fg/75 hover:text-fg')}
        title={variant === 'timeline' ? `${d.label} — клик выделяет все ключи свойства (Shift — добавить) · двойной клик — сбросить` : 'Двойной клик — сбросить'}
        onClick={variant === 'timeline' ? (e) => selectPropKeys(clip.id, path, e.shiftKey) : undefined}
        onDoubleClick={() => !locked && d.type !== 'path' && resetSelectedProp(clip.id, path)}
      >
        {owner && <span className="text-muted">{owner} · </span>}
        {label ?? (titled ? propTitle(d) : d.label)}
      </span>
      {scale && (
        <Mini
          title={clip.scaleLock ? 'Пропорции связаны — разорвать' : 'Связать пропорции'}
          active={clip.scaleLock}
          disabled={locked}
          onClick={() => patchSelectedClips(clip.id, c => c.props.scale ? { scaleLock: !clip.scaleLock } : null)}
        >
          {clip.scaleLock ? <Link2 size={11} /> : <Unlink2 size={11} />}
        </Mini>
      )}
      <div className={cx('flex shrink-0 items-center justify-end', twoRows && 'col-span-3')}>
        <ValueFields d={d} clip={clip} value={value} disabled={locked} showHex={variant === 'inspector'} onChange={(v, components) => writeSelectedProp(clip.id, path, v, components)} />
      </div>
      {fixed ? <span className="w-[45px] shrink-0" /> : <KeyNav clip={clip} path={path} disabled={locked} compact={compact} />}
    </div>
  )
}

/** Закрыть всплывающее окно по клику снаружи и по Esc. */
export function useDismiss(ref: { current: HTMLElement | null }, onClose: () => void) {
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [ref, onClose])
}
