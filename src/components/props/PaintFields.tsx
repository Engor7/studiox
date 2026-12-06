/// Две строки окраски; точки и прорисовка появляются только по стрелке.
import { useCallback, useRef, useState } from 'react'
import { TbArrowsLeftRight, TbChartPie, TbChevronRight, TbCircleDot, TbEye, TbEyeOff, TbSquare, TbSquareHalf, TbVectorSpline } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { usePointerDrag } from '../ui/usePointerDrag'
import { paintAt, paintModes, paintOf, paintPath, solidPath, type PaintClip, type PaintSide } from '../../lib/paint'
import { addPaintStop, removePaintStop, reversePaintStops, setPaintMode, setPaintOn } from '../../lib/paintActions'
import { patchSelectedClips, writeSelectedProp } from '../../lib/selectionActions'
import { colorToCss } from '../../lib/props'
import type { Color, PaintMode } from '../../lib/types'
import { isPathShape } from '../../lib/vectorShape'
import { ColorValue, KeyNav, NumberField, PropLine, Stopwatch, usePropValue } from './PropControls'
import { Disclosure, FieldHeading, FieldRow, Select, cx } from '../ui/controls'

const names = { solid: 'Сплошной', linear: 'Линейный', radial: 'Радиальный', conic: 'Угловой', along: 'Вдоль линии' }
const icons = { solid: TbSquare, linear: TbSquareHalf, radial: TbCircleDot, conic: TbChartPie, along: TbVectorSpline }
const gradientCss = (stops: { color: Color; pos: number }[]) => `linear-gradient(90deg, ${stops.map(s => `${colorToCss(s.color)} ${s.pos * 100}%`).join(',')}), repeating-conic-gradient(#888 0% 25%,#444 0% 50%) 0 0 / 8px 8px`

export function PaintFields({ clip }: { clip: PaintClip }) {
  return <div data-paints="">{(clip.kind !== 'line' || clip.path.closed) && <PaintRow clip={clip} side="fill" />}<PaintRow clip={clip} side="stroke" /></div>
}

function PaintRow({ clip, side }: { clip: PaintClip; side: PaintSide }) {
  const vector = clip.kind === 'line', line = vector && !isPathShape(clip)
  const p = paintOf(clip, side), label = side === 'fill' ? 'Заливка' : line ? 'Цвет' : 'Обводка'
  const section = `inspector:${clip.id}:paint:${side}`
  const open = useEditor(s => s.sectionOpen[section] ?? false)
  const locked = useEditor(s => effectiveLocked(s.clips, clip))
  const [selected, select] = useState<string | null>(null)
  const stopId = p.stops.find(s => s.id === selected)?.id ?? p.stops[0]?.id
  const path = p.mode !== 'solid' && stopId ? paintPath(side, 'color', stopId) : solidPath(clip, side)
  const color = usePropValue(clip, path) as Color
  const time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const at = paintAt(clip, side, time, fps), gradient = p.mode !== 'solid'
  const onOpenChange = useCallback((open: boolean) => {
    const current = useEditor.getState().paintEdit
    if (open) useEditor.setState({ paintEdit: { clipId: clip.id, side } })
    else if (current?.clipId === clip.id && current.side === side) useEditor.setState({ paintEdit: null })
  }, [clip.id, side])
  const stopPos = usePropValue(clip, paintPath(side, 'pos', stopId)) as number
  const width = usePropValue(clip, 'strokeWidth') as number
  const enabled = p.on && (side === 'fill' || width > 0 || clip.props.strokeWidth.keys.length > 0 || !!clip.props.strokeWidth.behaviors?.length)
  const row = (path: string, label: string) => <div className="h-[28px]"><PropLine clipId={clip.id} path={path} variant="inspector" label={label} compact /></div>
  const header = <div data-paint-picker={side} className="space-y-2.5 border-b border-line pb-2.5">
    <div className="flex gap-1" role="group" aria-label="Тип окраски">
      {paintModes(clip, side).map(mode => [mode, icons[mode]] as const).map(([mode, Icon]) => <button key={mode} type="button" data-paint-type={mode} title={names[mode]} aria-label={names[mode]} aria-pressed={p.mode === mode} onClick={() => setPaintMode(clip.id, side, mode)} className={cx('flex h-7 flex-1 items-center justify-center rounded border', p.mode === mode ? 'border-accent/60 bg-accent/15 text-accent' : 'border-transparent text-muted hover:bg-hover')}><Icon size={17} /></button>)}
    </div>
    {gradient && <>
      <GradientBar clip={clip} side={side} selected={stopId!} onSelect={select} disabled={locked} />
      <div className="flex items-center justify-between text-[11px] text-muted">
        <button type="button" data-gradient-reverse="" title="Развернуть градиент" onClick={() => reversePaintStops(clip.id, side)} className="flex h-6 items-center gap-1.5 rounded px-1 hover:bg-hover"><TbArrowsLeftRight size={13} />Развернуть</button>
        <span data-gradient-position=""><NumberField value={stopPos} min={0} max={1} mul={100} unit="%" step={0.005} digits={1} title="Позиция выбранной точки" onChange={v => writeSelectedProp(clip.id, paintPath(side, 'pos', stopId), v)} /></span>
      </div>
    </>}
  </div>
  const picker = (main: boolean) => <ColorValue value={color} alpha disabled={locked} header={header} onOpenChange={onOpenChange}
    hideAlpha={main && gradient} label={main && gradient ? names[p.mode] : undefined} background={main && gradient ? gradientCss(at.stops) : undefined}
    onChange={(v, components) => writeSelectedProp(clip.id, path, v, components)} />
  return <div data-paint={side} className="pl-[19px]"><Disclosure title={label} open={open} onOpenChange={value => useEditor.setState(s => ({ sectionOpen: { ...s.sectionOpen, [section]: value } }))} header={(toggle, expanded) => <div data-paint-row={side} data-prop={path} className="prop-row relative h-[28px] text-[12px]">
      {!gradient && <span className="absolute top-0 -left-[19px] flex h-[28px] items-center"><Stopwatch clip={clip} path={path} disabled={locked} /></span>}
      <button type="button" data-paint-expand={side} aria-expanded={expanded} title={`${expanded ? 'Свернуть' : 'Настройки'}: ${label.toLowerCase()}`} onClick={toggle} className="flex h-[22px] w-[15px] shrink-0 items-center justify-center rounded text-dim hover:bg-hover hover:text-fg"><TbChevronRight data-disclosure-arrow="" size={12} className={cx('transition-transform', expanded && 'rotate-90')} /></button>
      <span data-prop-label="" className="prop-label min-w-0 flex-1 truncate text-fg/90">{label}</span>
      {!gradient && <KeyNav clip={clip} path={path} compact disabled={locked} />}
      <div data-prop-value="" className="flex shrink-0 items-center gap-1">
      {picker(true)}
      {side === 'stroke' && !line && <span data-paint-width="" data-prop="strokeWidth"><NumberField value={width} min={0} max={clip.kind === 'text' ? 500 : 2000} step={0.5} digits={1} disabled={locked} title="Толщина обводки" onChange={v => writeSelectedProp(clip.id, 'strokeWidth', v)} /></span>}
      {(!line || side === 'fill') && <button type="button" data-paint-on={side} aria-pressed={enabled} title={`${enabled ? 'Выключить' : 'Включить'} ${side === 'fill' ? 'заливку' : 'обводку'}`} disabled={locked} onClick={() => setPaintOn(clip.id, side, !enabled)} className={cx('flex h-[22px] w-[20px] shrink-0 items-center justify-center rounded hover:bg-hover disabled:opacity-40', enabled ? 'text-muted' : 'text-dim')}>{enabled ? <TbEye size={13} /> : <TbEyeOff size={13} />}</button>}
      </div>
    </div>} >
    <div data-paint-details={side} className="py-1">
      <FieldRow property label="Тип">
        <Select data-paint-mode={side} aria-label={`Тип: ${label}`} value={p.mode} disabled={locked} onChange={e => setPaintMode(clip.id, side, e.target.value as PaintMode)} className="w-[124px]">
          {paintModes(clip, side).map(mode => <option key={mode} value={mode}>{names[mode]}</option>)}
        </Select>
      </FieldRow>
      {p.mode !== 'solid' && <>
        <GradientBar clip={clip} side={side} selected={stopId!} onSelect={select} disabled={locked} />
        <div className="h-[28px]"><PropLine clipId={clip.id} path={path} variant="inspector" label="Цвет точки" compact>{picker(false)}</PropLine></div>
        {row(paintPath(side, 'pos', stopId), 'Позиция точки')}
        {(p.mode === 'linear' || p.mode === 'conic') && row(paintPath(side, 'angle'), 'Угол')}
        {p.mode !== 'along' && row(paintPath(side, 'center'), 'Центр')}
        {p.mode !== 'conic' && p.mode !== 'along' && row(paintPath(side, 'scale'), 'Масштаб')}
      </>}
      {side === 'stroke' && !line && <>
        <FieldHeading>Прорисовка</FieldHeading>
        {row('strokeStart', 'Начало')}{row('strokeEnd', 'Конец')}{row('strokeOffset', 'Сдвиг')}
        {!vector && <FieldRow property label="Направление">
          <Select data-stroke-dir="" aria-label="Направление прорисовки" value={clip.strokeDir} disabled={locked} onChange={e => patchSelectedClips(clip.id, c => c.kind === 'shape' || c.kind === 'text' ? { strokeDir: e.target.value } as Partial<typeof c> : null)} className="w-[124px]"><option value="path">По контуру</option><option value="sequence">По очереди</option><option value="x">Слева направо</option></Select>
        </FieldRow>}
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
  const position = (x: number) => { const r = track.current!.getBoundingClientRect(); return (x - r.left) / r.width }
  return <div data-gradient-bar="" className="pt-3 pb-8">
    <div ref={track} data-gradient-track={side} title="Клик — добавить точку · тяни точку — сдвинуть · вытянуть вниз — удалить" className="relative h-[20px] touch-none rounded ring-1 ring-line-strong" style={{ background: gradientCss(at.stops) }} onPointerDown={e => {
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
    start: point => { if (disabled) return null; onSelect(); return { y: point.clientY, offset: position(point.clientX) - pos } },
    move: (point, d) => {
      const del = point.clientY - d.y > 28
      onRemoving(del)
      if (!del) writeSelectedProp(clip.id, paintPath(side, 'pos', id), Math.min(1, Math.max(0, position(point.clientX) - d.offset)))
    },
    end: (point, d, _, cancelled) => {
      if (!cancelled && point.clientY - d.y > 28 && count > 2) removePaintStop(clip.id, side, id)
      onRemoving(false)
    },
  })
  return <button type="button" data-paint-stop={id} aria-label="Точка градиента" aria-pressed={selected} disabled={disabled} {...drag} onPointerDown={e => { e.currentTarget.focus(); drag.onPointerDown(e) }} onKeyDown={e => { if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); e.stopPropagation(); removePaintStop(clip.id, side, id) } }} className={cx('absolute top-[24px] h-[18px] w-[14px] -translate-x-1/2 touch-none rounded-[3px] border-2 shadow-[0_0_0_1px_#101014] outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-panel', selected ? 'z-10 border-white' : 'border-white/40', removing && 'opacity-30')} style={{ left: `clamp(7px, ${pos * 100}%, calc(100% - 7px))`, background: colorToCss(color) }} />
}
