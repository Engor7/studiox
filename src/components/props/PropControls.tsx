/// Строка свойства — одна на таймлайн и инспектор: значение (тянешь — меняется, клик — ввод), секундомер, ◀ ◆ ▶.
import { ColorDice } from '../ui/ColorDice'
import { effectColors } from '../../lib/randomColors'
import { useEffect, type ReactNode } from 'react'
import { TbChevronLeft, TbChevronRight, TbStopwatch, TbKeyframe, TbLink, TbPaperclip, TbUnlink } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { baseAt, editFrame, visibleKeys } from '../../lib/anim'
import { axisOf, axisPath, parentPath } from '../../lib/propAxes'
import { toggleSelectedAxes } from '../../lib/splitAxes'
import { gotoKey, linkScale, selectPropKeys } from '../../lib/keys'
import { patchSelectedClips, resetSelectedProp, toggleSelectedAnim, toggleSelectedKey, writeSelectedProp } from '../../lib/selectionActions'
import { displayOf, propDef, propTitle, vecAxes, type PropDef } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Color, Value, Vec3 } from '../../lib/types'
import { NumberField } from '../ui/NumberField'
import { ColorValue } from '../ui/ColorPopover'
export { NumberField } from '../ui/NumberField'
export { ColorValue } from '../ui/ColorPopover'
import { BehaviorButton } from './BehaviorButton'
import { FocusTarget } from './FocusFields'
import { Select, cx } from '../ui/controls'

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
  const animated = prop?.split || !!prop?.keys.length
  const f = useEditor((s) => (animated ? editFrame(clip, s.time, fps) : 0))
  if (!prop) return 0
  const v = baseAt(clip, path, f)
  // Кривая с заходом за край (Back, Elastic) не показывает значения вне диапазона свойства: рендер их тоже не применяет
  const d = propDef(path, clip.kind)
  if (!d || !animated) return v
  return typeof v === 'number' ? clampTo(d, v) : d.type === 'vec3' ? ((v as Vec3).map((x) => clampTo(d, x)) as Vec3) : v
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
  if (d.path === 'focus.target' && clip.kind === 'focus') return <FocusTarget clip={clip} value={value as number} disabled={disabled} compact={!showHex} />
  if (d.type === 'select') {
    const width = d.fx?.type === 'rim' && d.path.endsWith('.placement') ? 'w-[140px]'
      : d.fx?.type === 'ascii' && d.group ? 'w-[120px]'
      : d.path.endsWith('.vShape') || d.fx?.type === 'ascii' ? 'w-[140px]' : 'w-[120px]'
    return (
      <div className="shrink-0">
        <Select
          value={value as number}
          disabled={disabled}
          aria-label={d.label}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => onChange(Number(e.target.value))}
          className={width}
        >
          {d.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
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
  return <NumberField autoEdit={autoEdit} value={value as number} step={d.step} mul={mul} unit={unit} digits={digits} min={d.min} max={d.max} log={d.log} disabled={disabled} onChange={(next) => onChange(clampTo(d, next))} />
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
      className={cx('flex h-[18px] shrink-0 items-center justify-center transition-colors disabled:cursor-default disabled:opacity-25', narrow ? 'w-[12px]' : 'w-[15px]', active ? 'text-accent' : 'text-dim enabled:hover:text-fg')}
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
      <TbStopwatch size={13} strokeWidth={on ? 2.4 : 1.8} />
    </Mini>
  )
}

/** ◀ ◆ ▶: к предыдущему ключу, поставить или убрать ключ, к следующему. */
export function KeyNav({ clip, path, disabled, compact }: { clip: Clip; path: string; disabled?: boolean; compact?: boolean }) {
  const fps = useEditor((s) => s.project.fps) || 30
  const prop = clip.props[path]
  const animated = !!prop?.keys.length
  const frame = useEditor((s) => (animated ? editFrame(clip, s.time, fps) : 0))
  if (!prop || !animated) return compact ? null : <span className="w-[45px] shrink-0" />
  const keys = visibleKeys(prop, clip, fps)
  const on = keys.some((k) => k.f === frame)
  const hasPrev = keys.some((k) => k.f < frame)
  const hasNext = keys.some((k) => k.f > frame)
  return (
    <div className={cx('flex shrink-0 items-center justify-center', compact ? 'w-[36px]' : 'w-[45px]')}>
      <Mini title="К предыдущему ключу" narrow={compact} disabled={!hasPrev} onClick={() => gotoKey(clip.id, path, -1)}>
        <TbChevronLeft size={12} />
      </Mini>
      <Mini title={on ? 'Убрать ключ' : 'Поставить ключ'} narrow={compact} active={on} disabled={disabled} onClick={() => toggleSelectedKey(clip.id, path)}>
        <TbKeyframe size={10} strokeWidth={2.2} fill={on ? 'currentColor' : 'none'} />
      </Mini>
      <Mini title="К следующему ключу" narrow={compact} disabled={!hasNext} onClick={() => gotoKey(clip.id, path, 1)}>
        <TbChevronRight size={12} />
      </Mini>
    </div>
  )
}

/**
 * Строка свойства. variant: timeline — в колонке таймлайна, inspector — в панели справа.
 * label — своя подпись вместо названия свойства, compact — без места под ключи, пока их нет: для узких ячеек.
 */
export function PropLine({ clipId, path, variant, indent = 0, titled, label, compact, children }: { children?: ReactNode; clipId: string; path: string; variant: 'timeline' | 'inspector'; indent?: number; titled?: boolean; label?: string; compact?: boolean }) {
  const clip = useEditor((s) => s.clips.find((c) => c.id === clipId))
  if (!clip || !clip.props[path]) return null
  const d = propDef(path, clip.kind)
  return <>
    <PropLineBody clip={clip} path={path} variant={variant} indent={indent} titled={titled} label={label} compact={compact} children={children} />
    {variant === 'inspector' && clip.props[path].split && d && vecAxes(d).map(i => <PropLineBody key={i} clip={clip} path={axisPath(path, i)} variant={variant} indent={indent + 16} compact={compact} />)}
  </>
}

function PropLineBody({ clip, path, variant, indent, titled, label, compact, children }: { children?: ReactNode; clip: Clip; path: string; variant: 'timeline' | 'inspector'; indent: number; titled?: boolean; label?: string; compact?: boolean }) {
  let d = propDef(path, clip.kind)
  if (path.startsWith('bh:')) {
    const owner = Object.entries(clip.props).find(([, p]) => p.behaviors?.some((b) => path.startsWith(`bh:${b.type}:${b.id}.`)))
    const od = owner && propDef(owner[0], clip.kind)
    if (d && path.endsWith('.amount') && (od?.type === 'percent' || owner && parentPath(owner[0]) === 'scale')) d = { ...d, type: 'percent', step: 0.01 }
    if (d && path.startsWith('bh:spin:') && od?.type !== 'angle' && owner && parentPath(owner[0]) !== 'rotation') d = { ...d, unit: ' /с' }
  }
  const value = usePropValue(clip, path)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  if (!d) return null
  const scale = path === 'scale'
  const twoRows = variant === 'timeline' && compact && path.startsWith('crop')
  // Выбор из списка и устройство узла (импульс реверба) не анимируются
  const fixed = d.type === 'select' && !d.keyed || !!d.fixed
  const split = !!clip.props[path].split
  const axis = axisOf(path)
  const effect = variant === 'inspector' && d.type === 'color' && d.fx && clip.effects.find(e => e.id === d.fx!.id)
  const palette = effect ? effectColors(clip, effect) : []
  return (
    <div data-prop={path} className={cx('group/prop min-w-0 items-center gap-x-1', twoRows ? 'grid grid-cols-[15px_15px_minmax(0,1fr)_36px] grid-rows-2' : 'prop-row', variant === 'inspector' ? 'h-[28px] text-[12px]' : 'h-full pr-1 text-[11px]')} style={{ paddingLeft: indent + (variant === 'timeline' && axis ? 12 : 0) }}>
      {fixed || split ? <span className="w-[15px] shrink-0" /> : <Stopwatch clip={clip} path={path} disabled={locked} />}
      <span className="prop-slot">{!split && <BehaviorButton clip={clip} path={path} disabled={locked} />}</span>
      <span
        data-prop-label=""
        className={cx('prop-label min-w-0 flex-1 truncate select-none', twoRows && 'col-span-2', variant === 'inspector' ? 'text-fg/90' : 'cursor-default text-fg/75 hover:text-fg')}
        title={variant === 'timeline' ? `${d.label} — клик выделяет все ключи свойства (Shift — добавить) · двойной клик — сбросить` : 'Двойной клик — сбросить'}
        onClick={variant === 'timeline' ? (e) => selectPropKeys(clip.id, path, e.shiftKey) : undefined}
        onDoubleClick={() => !locked && d.type !== 'path' && resetSelectedProp(clip.id, path)}
      >
        {label ?? (titled ? propTitle(d) : d.label)}
      </span>
      {variant === 'inspector' && !fixed && !split && <KeyNav clip={clip} path={path} disabled={locked} compact />}
      {scale && (
        <Mini
          title={clip.scaleLock ? 'Пропорции связаны — разорвать' : 'Связать пропорции'}
          active={clip.scaleLock}
          disabled={locked}
          onClick={() => patchSelectedClips(clip.id, c => c.props.scale ? { scaleLock: !clip.scaleLock } : null)}
        >
          {clip.scaleLock ? <TbLink size={11} /> : <TbUnlink size={11} />}
        </Mini>
      )}
      <div data-prop-value="" className={cx('flex shrink-0 items-center justify-end gap-1', twoRows && 'col-span-3')}>
        {/* Скрепка перед числами, а не после: правый край чисел у всех строк панели один */}
        {d.type === 'vec3' && <button type="button" data-split-axes={path} aria-pressed={split} aria-label={split ? 'Соединить оси' : 'Разделить по осям'} title={split ? 'Соединить оси' : 'Оси вместе — разделить по осям'} disabled={locked}
          onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.preventDefault()} onClick={() => toggleSelectedAxes(clip.id, path)}
          className={cx('flex h-[18px] w-[15px] shrink-0 items-center justify-center disabled:opacity-25', split ? 'text-accent' : 'text-dim opacity-0 group-hover/prop:opacity-100 focus-visible:opacity-100 hover:text-fg')}><TbPaperclip size={12} /></button>}
        {palette[0] === path && <ColorDice clip={clip} paths={palette} disabled={locked} />}
        {children ?? <ValueFields d={d} clip={clip} value={value} disabled={locked} showHex={variant === 'inspector'} onChange={(v, components) => writeSelectedProp(clip.id, path, v, components)} />}
      </div>
      {variant === 'timeline' && (fixed ? <span className="w-[45px] shrink-0" /> : <KeyNav clip={clip} path={path} disabled={locked} compact={compact} />)}
    </div>
  )
}

/** Закрыть всплывающее окно по клику снаружи и по Esc. */
export function useDismiss(ref: { current: HTMLElement | null }, onClose: () => void) {
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if ((e.target as Element).closest('[data-color-popover]')) return
      if (!ref.current?.contains(e.target as Node)) {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.closest('[data-color-popover]')) active.blur()
        onClose()
      }
    }
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || document.querySelector('[data-color-popover]')) return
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
