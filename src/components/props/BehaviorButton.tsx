import { parentPath } from '../../lib/propAxes'
/// Поведения числа: готовый вариант одним кликом, редкие параметры внутри всплывающего окна.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TbEye, TbEyeOff, TbRefresh, TbTrash, TbX } from '../ui/icons'
import { addSelectedBehavior, changeSelectedBehavior, removeSelectedBehavior, reseedSelectedBehavior } from '../../lib/effectSelection'
import { BEHAVIORS, bhPath } from '../../lib/behaviorDefs'
import { applyBehaviors } from '../../lib/behaviors'
import { evalProp, valueAt } from '../../lib/anim'
import { propDef } from '../../lib/props'
import type { BehaviorType, Clip } from '../../lib/types'
import { Select, cx } from '../ui/controls'
import { PropLine } from './PropControls'

const choices = (c: Clip, path: string): { type: BehaviorType; label: string; random?: boolean }[] => {
  const d = propDef(path, c.kind)
  const all: { type: BehaviorType; label: string; random?: boolean }[] = [
    { type: 'flicker', label: 'Лампочка' }, { type: 'pulse', label: path === 'opacity' ? 'Ровное мерцание' : parentPath(path) === 'scale' ? 'Пульс масштаба' : 'Пульс' },
    { type: 'wiggle', label: parentPath(path) === 'position' ? 'Хаос на месте' : 'Хаос' }, { type: 'spin', label: parentPath(path) === 'rotation' || d?.type === 'angle' ? 'Вращение' : 'Рост значения' },
  ]
  if (parentPath(path) === 'rotation' || d?.type === 'angle') all.unshift(all.splice(3, 1)[0])
  if (parentPath(path) === 'position') all.unshift(all.splice(2, 1)[0])
  if (parentPath(path) === 'scale') all.unshift(all.splice(1, 1)[0])
  if (c.props[path].keys.length >= 2) all.push({ type: 'loop', label: 'Повтор ключей' }, { type: 'loop', label: 'Случайные повторы', random: true })
  return all
}

function PresetMini({ type, time, clip, path, random }: { type: BehaviorType; time: number; clip: Clip; path: string; random?: boolean }) {
  const data = useMemo(() => {
    const behavior = { type, id: 'preview', enabled: true, seed: 1, mode: type === 'spin' && parentPath(path) !== 'rotation' ? 'x' : BEHAVIORS[type].modes?.[0][0] }
    const props = { ...clip.props, [path]: { ...clip.props[path], behaviors: [behavior] } }
    const percent = propDef(path, clip.kind)?.type === 'percent' || parentPath(path) === 'scale'
    for (const param of BEHAVIORS[type].params) props[bhPath(behavior, param.key)] = { v: param.key === 'amount' ? percent ? 0.15 : 30 : random && param.key === 'pause' ? 0.5 : random && param.key === 'random' ? 1 : param.def, keys: [] }
    const c = { ...clip, props }
    const values = Array.from({ length: 61 }, (_, i) => {
      const v = applyBehaviors(c, path, i, 30, evalProp(clip.props[path], i))
      return typeof v === 'number' ? v : v[parentPath(path) === 'rotation' ? 2 : 0]
    })
    const lo = Math.min(...values), span = Math.max(1e-6, Math.max(...values) - lo)
    return values.map(v => 17 - 14 * (v - lo) / span)
  }, [type, clip, path, random])
  const x = (time % 2) * 30, i = Math.floor(x), y = data[i] + (data[Math.min(60, i + 1)] - data[i]) * (x - i)
  return <svg width="60" height="20" viewBox="0 0 60 20" className="text-accent/70"><polyline points={data.map((y, x) => `${x},${y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="1" /><circle cx={x} cy={y} r="2" fill="currentColor" /></svg>
}

export function BehaviorButton({ clip, path, disabled }: { clip: Clip; path: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [time, setTime] = useState(0)
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); setOpen(false) } }
    const timer = window.setInterval(() => setTime(performance.now() / 1000), 80)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { clearInterval(timer); window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [open])
  // Настоящая высота содержимого, а не прикидка: прикидка 235 + 190 на поведение у нижнего края закрывала кнопку,
  // а с поведениями уводила окно вверх, отрывая от кнопки
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el) return
    // scrollHeight без рамки: добавляем её, иначе окно сверху заходит на зазор
    const measure = () => setHeight(el.scrollHeight + el.offsetHeight - el.clientHeight)
    measure()
    const ro = new ResizeObserver(measure)
    for (const child of Array.from(el.children)) ro.observe(child)
    return () => ro.disconnect()
  }, [open, clip.props[path]?.behaviors?.length])
  const d = propDef(path, clip.kind)
  if (clip.props[path]?.split || !d || d.fixed || path.startsWith('bh:') || ['select', 'toggle', 'color', 'path'].includes(d.type)) return null
  const behaviors = clip.props[path]?.behaviors ?? []
  const active = behaviors.some(b => b.enabled)
  const box = button.current?.getBoundingClientRect()
  // Вплотную к кнопке: снизу, если помещается, иначе сверху; не помещается нигде — туда, где больше места, с прокруткой внутри
  const room = { below: window.innerHeight - 12 - ((box?.bottom ?? 100) + 6), above: (box?.top ?? 100) - 6 - 12 }
  const down = height <= room.below || room.below >= room.above
  const maxHeight = Math.max(120, down ? room.below : room.above)
  const top = down ? (box?.bottom ?? 100) + 6 : (box?.top ?? 100) - 6 - Math.min(height, maxHeight)
  // Без поведений значок не шумит в каждой строке (просьба 2026-12-08): виден под мышью на строке, с поведениями и открытым окном
  return <>
    <button ref={button} type="button" data-behavior-button={path} data-tone="violet" data-active={active} aria-label={`Поведения: ${d.label}`} title="Поведения" disabled={disabled} aria-expanded={open}
      onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}
      className={cx('state-icon flex h-[18px] w-[15px] shrink-0 items-center justify-center text-[16px] leading-none disabled:opacity-25', behaviors.length ? 'text-dim' : open ? 'text-fg' : 'text-dim opacity-0 focus-visible:opacity-100 group-hover/prop:opacity-100')}><svg width="11" height="9" viewBox="0 0 13 13" preserveAspectRatio="none" aria-hidden="true"><path d="M.5 6.5C2.5 -1 4 -1 6.5 6.5S10.5 14 12.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>
    {open && createPortal(<div ref={panel} data-behavior-panel={path} role="dialog" aria-label={`Поведения: ${d.label}`} onPointerDown={(e) => e.stopPropagation()}
      className="pop fixed z-[95] w-[326px] overflow-y-auto p-3" style={{ top, left: Math.min(window.innerWidth - 334, Math.max(8, (box?.left ?? 0) - 12)), maxHeight, visibility: height ? undefined : 'hidden' }}>
      <div className="mb-2 flex items-center justify-between text-[12px] font-medium"><span>{d.label} · Поведения</span><button aria-label="Закрыть поведения" onClick={() => setOpen(false)} className="text-dim hover:text-fg"><TbX size={14} /></button></div>
      <div className="grid grid-cols-2 gap-1.5">
        {choices(clip, path).map((item) => <button key={item.label} data-behavior-add={item.label} onClick={() => addSelectedBehavior(clip.id, path, item.type, item.random)} className="flex min-h-[48px] flex-col items-start justify-between bg-field px-2 py-1.5 text-left text-[11px] text-muted ring-1 ring-line hover:text-fg hover:ring-accent/50"><span>{item.label}</span><PresetMini type={item.type} time={time} clip={clip} path={path} random={item.random} /></button>)}
      </div>
      {behaviors.map((b, i) => <div key={b.id} data-behavior={b.id} className="mt-3 border-t border-line pt-2">
        <div className="mb-1 flex items-center gap-2 text-[12px]"><span className="flex-1 text-fg">{i + 1}. {b.type === 'spin' && parentPath(path) !== 'rotation' && d.type !== 'angle' ? 'Рост значения' : BEHAVIORS[b.type].name}</span>
          <button title={b.enabled ? 'Выключить поведение' : 'Включить поведение'} data-behavior-eye="" onClick={() => changeSelectedBehavior(clip.id, path, b.id, { enabled: !b.enabled })} className="text-muted hover:text-fg">{b.enabled ? <TbEye size={13} /> : <TbEyeOff size={13} />}</button>
          <button title="Удалить поведение" data-behavior-remove="" onClick={() => removeSelectedBehavior(clip.id, path, b.id)} className="text-dim hover:text-fg"><TbTrash size={13} /></button>
        </div>
        {BEHAVIORS[b.type].modes && (b.type !== 'spin' || d.type === 'vec3') && <Select data-behavior-mode="" aria-label="Вид поведения" value={b.mode} onChange={(e) => changeSelectedBehavior(clip.id, path, b.id, { mode: e.target.value })} className="mb-1 w-full">{BEHAVIORS[b.type].modes!.filter(([value]) => b.type !== 'spin' || d.dims !== 2 || value !== 'z').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}
        <div className={cx(!b.enabled && 'opacity-45')}>{BEHAVIORS[b.type].params.map((param) => <div key={param.key} className="h-[28px]"><PropLine clipId={clip.id} path={bhPath(b, param.key)} variant="inspector" compact /></div>)}</div>
        {['loop', 'flicker', 'wiggle'].includes(b.type) && <button data-behavior-seed="" title={`Зерно: ${b.seed}`} onClick={() => reseedSelectedBehavior(clip.id, path, b.id)} className="mt-1 flex items-center gap-1.5 text-[11px] text-muted hover:text-fg"><TbRefresh size={11} />Новое зерно</button>}
      </div>)}
      <p className="mt-2 text-[10px] leading-relaxed text-dim">Поле свойства показывает базу. Результат — на холсте и в графике. Поведения применяются сверху вниз.</p>
    </div>, document.body)}
  </>
}

export function BehaviorStrip({ clips, path, fps, pps, left, width }: { clips: Clip[]; path: string; fps: number; pps: number; left: number; width: number }) {
  return <svg data-behavior-strip={path} className="pointer-events-none absolute top-0 h-full" style={{ left, width }}>
    {clips.filter((c) => c.props[path]?.behaviors?.length).map((c) => {
      const a = Math.max(left, 10 + c.start * pps), b = Math.min(left + width, 10 + (c.start + c.duration) * pps)
      if (b <= a) return null
      const n = Math.min(800, Math.max(2, Math.ceil((b - a) / 3)))
      const values = Array.from({ length: n + 1 }, (_, i) => {
        const x = a + (b - a) * i / n
        const v = valueAt(c, path, (x - 10) / pps, fps)
        return { x: x - left, v: typeof v === 'number' ? v : v[parentPath(path) === 'rotation' ? 2 : 0] }
      })
      const lo = Math.min(...values.map((x) => x.v)), span = Math.max(1e-6, Math.max(...values.map((x) => x.v)) - lo)
      return <g key={c.id} fill="none" stroke={c.color || 'var(--color-accent)'}><path d={`M${a-left},20H${b-left}`} opacity="0.12" strokeWidth="5" /><polyline points={values.map(({ x, v }) => `${x},${22 - 4 * (v - lo) / span}`).join(' ')} strokeWidth="0.8" opacity="0.65" /></g>
    })}
  </svg>
}
