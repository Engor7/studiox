/// Две строки окраски; точки и прорисовка появляются только по стрелке.
import { useRef, useState } from 'react'
import { ChevronRight, Eye, EyeOff } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { usePointerDrag } from '../ui/usePointerDrag'
import { paintAt, paintOf, paintPath, solidPath, type PaintClip, type PaintSide } from '../../lib/paint'
import { addPaintStop, removePaintStop, setPaintMode, setPaintOn } from '../../lib/paintActions'
import { patchSelectedClips, writeSelectedProp } from '../../lib/selectionActions'
import { colorToCss } from '../../lib/props'
import type { Color, PaintMode } from '../../lib/types'
import { ColorValue, KeyNav, NumberField, PropLine, Stopwatch, usePropValue } from './PropControls'
import { Disclosure, FieldRow, Select, cx } from '../ui/controls'

export function PaintFields({ clip }: { clip: PaintClip }) {
  return <div data-paints=""><PaintRow clip={clip} side="fill" /><PaintRow clip={clip} side="stroke" /></div>
}

function PaintRow({ clip, side }: { clip: PaintClip; side: PaintSide }) {
  const p = paintOf(clip, side), label = side === 'fill' ? 'Заливка' : 'Обводка'
  const section = `inspector:${clip.id}:paint:${side}`
  const open = useEditor(s => s.sectionOpen[section] ?? false)
  const locked = useEditor(s => effectiveLocked(s.clips, clip))
  const [selected, select] = useState<string | null>(null)
  const stopId = p.stops.find(s => s.id === selected)?.id ?? p.stops[0]?.id
  const path = p.mode !== 'solid' && stopId ? paintPath(side, 'color', stopId) : solidPath(clip, side)
  const color = usePropValue(clip, path) as Color
  const width = usePropValue(clip, 'strokeWidth') as number
  const enabled = p.on && (side === 'fill' || width > 0 || clip.props.strokeWidth.keys.length > 0 || !!clip.props.strokeWidth.behaviors?.length)
  const line = (path: string, label: string) => <div className="h-[28px]"><PropLine clipId={clip.id} path={path} variant="inspector" label={label} compact /></div>
  return <div data-paint={side}><Disclosure title={label} open={open} onOpenChange={value => useEditor.setState(s => ({ sectionOpen: { ...s.sectionOpen, [section]: value } }))} header={(toggle, expanded) => <div data-paint-row={side} data-prop={path} className="prop-row h-[28px] text-[12px]">
      <Stopwatch clip={clip} path={path} disabled={locked} />
      <button type="button" data-paint-expand={side} aria-expanded={expanded} title={`${expanded ? 'Свернуть' : 'Настройки'}: ${label.toLowerCase()}`} onClick={toggle} className="flex h-[22px] w-[15px] shrink-0 items-center justify-center rounded text-dim hover:bg-hover hover:text-fg"><ChevronRight data-disclosure-arrow="" size={12} className={cx('transition-transform', expanded && 'rotate-90')} /></button>
      <span data-prop-label="" className="prop-label min-w-0 flex-1 truncate text-fg/90">{label}</span>
      <KeyNav clip={clip} path={path} compact disabled={locked} />
      <div data-prop-value="" className="flex shrink-0 items-center gap-1">
      <ColorValue value={color} alpha disabled={locked} onChange={(v, components) => writeSelectedProp(clip.id, path, v, components)} />
      {side === 'stroke' && <span data-paint-width="" data-prop="strokeWidth"><NumberField value={width} min={0} max={clip.kind === 'text' ? 500 : 2000} step={0.5} digits={1} disabled={locked} title="Толщина обводки" onChange={v => writeSelectedProp(clip.id, 'strokeWidth', v)} /></span>}
      <button type="button" data-paint-on={side} aria-pressed={enabled} title={`${enabled ? 'Выключить' : 'Включить'} ${side === 'fill' ? 'заливку' : 'обводку'}`} disabled={locked} onClick={() => setPaintOn(clip.id, side, !enabled)} className={cx('flex h-[22px] w-[20px] shrink-0 items-center justify-center rounded hover:bg-hover disabled:opacity-40', enabled ? 'text-muted' : 'text-dim')}>{enabled ? <Eye size={13} /> : <EyeOff size={13} />}</button>
      </div>
    </div>} >
    <div data-paint-details={side} className="py-1">
      <FieldRow label="Тип">
        <Select data-paint-mode={side} aria-label={`Тип: ${label}`} value={p.mode} disabled={locked} onChange={e => setPaintMode(clip.id, side, e.target.value as PaintMode)} className="w-[124px]">
          <option value="solid">Сплошной</option><option value="linear">Линейный</option><option value="radial">Радиальный</option><option value="conic">Угловой</option>
        </Select>
      </FieldRow>
      {p.mode !== 'solid' && <>
        <GradientBar clip={clip} side={side} selected={stopId!} onSelect={select} disabled={locked} />
        {line(paintPath(side, 'pos', stopId), 'Позиция точки')}
        {(p.mode === 'linear' || p.mode === 'conic') && line(paintPath(side, 'angle'), 'Угол')}
        {p.mode !== 'linear' && line(paintPath(side, 'center'), 'Центр')}
        {p.mode !== 'conic' && line(paintPath(side, 'scale'), 'Масштаб')}
      </>}
      {side === 'stroke' && <>
        <div className="pt-2 pb-1 text-[10px] font-medium tracking-wide text-dim uppercase">Прорисовка</div>
        {line('strokeStart', 'Начало')}{line('strokeEnd', 'Конец')}{line('strokeOffset', 'Сдвиг')}
        <FieldRow label="Направление">
          <Select data-stroke-dir="" aria-label="Направление прорисовки" value={clip.strokeDir} disabled={locked} onChange={e => patchSelectedClips(clip.id, c => c.kind === 'shape' || c.kind === 'text' ? { strokeDir: e.target.value } as Partial<PaintClip> : null)} className="w-[124px]"><option value="path">По контуру</option><option value="x">Слева направо</option></Select>
        </FieldRow>
      </>}
    </div>
  </Disclosure></div>
}

function GradientBar({ clip, side, selected, onSelect, disabled }: { clip: PaintClip; side: PaintSide; selected: string; onSelect: (id: string) => void; disabled: boolean }) {
  const p = paintOf(clip, side)
  const time = useEditor(s => p.stops.some(stop => ['color', 'pos'].some(k => clip.props[paintPath(side, k, stop.id)]?.keys.length)) ? s.time : 0)
  const fps = useEditor(s => s.project.fps)
  const at = paintAt(clip, side, time, fps)
  const track = useRef<HTMLDivElement>(null)
  const [removing, setRemoving] = useState(false)
  const position = (x: number) => { const r = track.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)) }
  const css = at.stops.map(s => `${colorToCss(s.color)} ${s.pos * 100}%`).join(',')
  return <div className="px-2 pt-2 pb-3">
    <div ref={track} data-gradient-track={side} title="Клик — добавить точку · тяни точку — сдвинуть · вытянуть вниз — удалить" className="relative h-[20px] touch-none rounded-md ring-1 ring-line-strong" style={{ background: `linear-gradient(90deg, ${css}), repeating-conic-gradient(#888 0% 25%,#444 0% 50%) 0 0 / 8px 8px` }} onPointerDown={e => {
      if (disabled || e.button !== 0 || e.target !== e.currentTarget) return
      const id = addPaintStop(clip.id, side, position(e.clientX))
      if (id) onSelect(id)
    }}>
      {p.stops.map(stop => <GradientStop key={stop.id} clip={clip} side={side} id={stop.id} selected={selected === stop.id} removing={selected === stop.id && removing} disabled={disabled}
          onSelect={() => onSelect(stop.id)} position={position} onRemoving={setRemoving} count={p.stops.length} />
      )}
    </div>
  </div>
}

function GradientStop({ clip, side, id, selected, removing, disabled, onSelect, position, onRemoving, count }: { clip: PaintClip; side: PaintSide; id: string; selected: boolean; removing: boolean; disabled: boolean; onSelect: () => void; position: (x: number) => number; onRemoving: (v: boolean) => void; count: number }) {
  const color = usePropValue(clip, paintPath(side, 'color', id)) as Color
  const pos = usePropValue(clip, paintPath(side, 'pos', id)) as number
  const drag = usePointerDrag({
    start: point => { if (disabled) return null; onSelect(); return { y: point.clientY } },
    move: (point, d) => {
      const del = point.clientY - d.y > 28
      onRemoving(del)
      if (!del) writeSelectedProp(clip.id, paintPath(side, 'pos', id), position(point.clientX))
    },
    end: (point, d, _, cancelled) => {
      if (!cancelled && point.clientY - d.y > 28 && count > 2) removePaintStop(clip.id, side, id)
      onRemoving(false)
    },
  })
  return <button type="button" data-paint-stop={id} aria-label="Точка градиента" aria-pressed={selected} disabled={disabled} {...drag} className={cx('absolute top-[14px] h-[14px] w-[12px] -translate-x-1/2 touch-none rounded-[3px] border-2 shadow-sm', selected ? 'z-10 border-accent' : 'border-fg/70', removing && 'opacity-30')} style={{ left: `${pos * 100}%`, background: colorToCss(color) }} />
}
