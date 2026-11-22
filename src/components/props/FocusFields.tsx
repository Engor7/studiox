/// Слой «Фокус камеры» в инспекторе: готовые виды, «На что» (объект с пипеткой или расстояние), «Перевести сюда»,
/// сила размытия и форма боке. Числа — обычные свойства с секундомером и ключами.
import { useState } from 'react'
import { Crosshair } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { numAt } from '../../lib/anim'
import { aimOf, applyFocusLook, BOKEH_SHAPES, FOCUS_LOOKS, focusAt, PULL_DUR, PULL_EASES, pullFocus, setFocusTarget } from '../../lib/cameraFocus'
import { sameEase } from '../../lib/ease'
import { renderTime } from '../../lib/timecode'
import { effectiveLocked } from '../../lib/tree'
import type { BokehShape, Clip, Ease, FocusClip } from '../../lib/types'
import { NumberField } from '../ui/NumberField'
import { Button, Disclosure, FieldRow, Select, cx } from '../ui/controls'
import { PropLine } from './PropControls'

const setUi = (patch: Partial<{ pick: boolean; show: boolean }>) => useEditor.setState(s => ({ focusUi: { ...s.focusUi, ...patch } }))

/** Во что можно навести фокус: карусели, папки и слои с картинкой; карточки карусели — через саму карусель. */
export function focusTargets(clips: Clip[]): Clip[] {
  const inCarousel = (c: Clip): boolean => {
    for (let p = c.parent ? clips.find(k => k.id === c.parent) : undefined; p; p = p.parent ? clips.find(k => k.id === p!.parent) : undefined) if (p.kind === 'group' && p.carousel) return true
    return false
  }
  return clips.filter(c => (c.kind === 'video' || c.kind === 'image' || c.kind === 'text' || c.kind === 'shape' || c.kind === 'line' || c.kind === 'group') && !inCarousel(c))
}

const nameOf = (c: Clip) => c.kind === 'group' && c.carousel ? `Карусель · ${c.name}` : c.name

/** «На что»: в инспекторе и в строке свойства на таймлайне. Объект, которого ещё нет в списке слоя, туда дописывается. */
export function FocusTarget({ clip, value, disabled, compact }: { clip: FocusClip; value: number; disabled?: boolean; compact?: boolean }) {
  const clips = useEditor(s => s.clips), pick = useEditor(s => s.focusUi.pick), targets = focusTargets(clips)
  const id = aimOf(clips, clip, value)
  return <span className="flex shrink-0 items-center gap-1" data-focus-target-field="" onPointerDown={e => e.stopPropagation()}>
    <Select data-focus-target="" aria-label="На что" disabled={disabled} className={compact ? 'w-[120px]' : 'w-[150px]'} value={id ?? ''} onChange={e => {
      const s = useEditor.getState(), t = renderTime(s.time, s.project.fps || 30)
      setFocusTarget(clip.id, e.target.value || null, e.target.value ? undefined : focusAt(s.project, s.clips, clip, t).z)
    }}>
      <option value="">Расстояние</option>
      {targets.map(c => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}
    </Select>
    {!compact && <button type="button" data-focus-pick="" aria-pressed={pick} disabled={disabled} title="Выбрать на холсте: кликни по объекту (Esc — отмена)"
      className={cx('flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md ring-1', pick ? 'bg-accent/20 text-accent ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg')}
      onClick={() => setUi({ pick: !pick })}><Crosshair size={13} /></button>}
  </span>
}

/** Значок формы боке. */
function ShapeIcon({ shape }: { shape: BokehShape }) {
  const c = 'currentColor'
  switch (shape) {
    case 'soft': return <svg viewBox="-10 -10 20 20" width={18} height={18}><defs><radialGradient id="bk-soft"><stop offset="0" stopColor={c} stopOpacity="0.9" /><stop offset="1" stopColor={c} stopOpacity="0" /></radialGradient></defs><circle r="9" fill="url(#bk-soft)" /></svg>
    case 'disc': return <svg viewBox="-10 -10 20 20" width={18} height={18}><circle r="7" fill={c} /></svg>
    case 'hex': return <svg viewBox="-10 -10 20 20" width={18} height={18}><polygon points="7,0 3.5,6.06 -3.5,6.06 -7,0 -3.5,-6.06 3.5,-6.06" fill={c} /></svg>
    case 'oval': return <svg viewBox="-10 -10 20 20" width={18} height={18}><ellipse rx="4.6" ry="8.5" fill={c} /></svg>
    case 'ring': return <svg viewBox="-10 -10 20 20" width={18} height={18}><circle r="6" fill="none" stroke={c} strokeWidth="2.6" /></svg>
    case 'star': return <svg viewBox="-10 -10 20 20" width={18} height={18}><polygon points={Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 3.4 : 8; return `${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r).toFixed(2)}` }).join(' ')} fill={c} /></svg>
    case 'heart': return <svg viewBox="-10 -10 20 20" width={18} height={18}><path d="M0 7 C-9 0 -7 -8 0 -3.5 C7 -8 9 0 0 7 Z" fill={c} /></svg>
  }
}

export function FocusFields({ clip }: { clip: FocusClip }) {
  const clips = useEditor(s => s.clips), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps) || 30, selection = useEditor(s => s.selection)
  const show = useEditor(s => s.focusUi.show), locked = useEditor(s => effectiveLocked(s.clips, clip))
  const t = renderTime(time, fps), distance = Math.round(numAt(clip, 'focus.target', t, fps)) === 0
  const line = (path: string) => <PropLine clipId={clip.id} path={path} variant="inspector" />
  const lookOn = (id: string) => {
    const l = FOCUS_LOOKS.find(x => x.id === id)!
    return clip.bokehShape === l.shape && Object.entries(l.v).every(([p, v]) => Math.abs(numAt(clip, p, t, fps) - v) < 1e-6)
  }
  return <fieldset disabled={locked} data-focus-fields="" className="min-w-0">
    <div className="mb-2 grid grid-cols-4 gap-1">
      {FOCUS_LOOKS.map(l => <button key={l.id} type="button" data-focus-look={l.id} aria-pressed={lookOn(l.id)} title={l.title}
        className={cx('rounded-md py-1 text-[11.5px] ring-1 transition-colors', lookOn(l.id) ? 'bg-raised text-fg ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg')}
        onClick={() => applyFocusLook(clip.id, l.id)}>{l.name}</button>)}
    </div>
    {line('focus.target')}
    {distance && line('focus.distance')}
    <Pull clip={clip} clips={clips} t={t} selection={selection} />
    {line('focus.blur')}
    {line('focus.zone')}
    <FieldRow label="Боке">
      <div data-bokeh-shapes="" className="flex gap-0.5">
        {BOKEH_SHAPES.map(b => <button key={b.id} type="button" data-bokeh-shape={b.id} aria-pressed={clip.bokehShape === b.id} title={b.name}
          className={cx('flex h-[24px] w-[24px] items-center justify-center rounded-md ring-1 transition-colors', clip.bokehShape === b.id ? 'bg-raised text-fg ring-accent/70' : 'text-muted ring-transparent hover:text-fg')}
          onClick={() => useEditor.getState().updateClip(clip.id, { bokehShape: b.id } as Partial<FocusClip>)}><ShapeIcon shape={b.id} /></button>)}
      </div>
    </FieldRow>
    {clip.bokehShape !== 'soft' && line('focus.bokeh')}
    <Disclosure title="Ещё" defaultOpen={false}>
      {line('focus.near')}
      {line('focus.chroma')}
    </Disclosure>
    <FieldRow label="Показать резкое" title="Подсветить на холсте то, что в фокусе. В экспорт не попадает">
      <button type="button" role="switch" data-focus-peak="" aria-checked={show} onClick={() => setUi({ show: !show })}
        className={cx('relative h-[14px] w-[24px] shrink-0 rounded-full transition-colors', show ? 'bg-accent' : 'bg-hover ring-1 ring-line-strong')}>
        <span className={cx('absolute top-[2px] left-[2px] h-[10px] w-[10px] rounded-full bg-white transition-transform', show && 'translate-x-[10px]')} />
      </button>
    </FieldRow>
  </fieldset>
}

/** «Перевести сюда»: с текущего кадра за «Переход» фокус уходит на выбранный объект — два ключа «На что». */
function Pull({ clip, clips, t, selection }: { clip: FocusClip; clips: Clip[]; t: number; selection: string[] }) {
  const [dur, setDur] = useState(PULL_DUR)
  const [ease, setEase] = useState<Ease>(PULL_EASES[0].ease)
  const [chosen, setChosen] = useState<string | null>(null)
  const targets = focusTargets(clips), now = focusAt(useEditor.getState().project, clips, clip, t)
  const own = selection.find(id => id !== clip.id && targets.some(c => c.id === id))
  const to = chosen && targets.some(c => c.id === chosen) ? chosen : own ?? targets.find(c => c.id !== now.target)?.id ?? null
  return <div data-focus-pulls="" className="my-1 rounded-md bg-bg/60 p-1.5 ring-1 ring-line">
    <div className="flex items-center gap-1.5">
      <Select data-focus-pull-target="" aria-label="Куда перевести" className="min-w-0 flex-1" value={to ?? ''} onChange={e => setChosen(e.target.value)}>
        {targets.map(c => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}
      </Select>
      <Button data-focus-pull="" disabled={!to} title="С текущего кадра фокус за «Переход» уходит на выбранный объект: два ключа «На что»" className="!px-2 !py-1 !text-[11.5px]"
        onClick={() => to && pullFocus(clip.id, to, t, dur, ease)}>Перевести сюда</Button>
    </div>
    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted">
      <span>Переход</span>
      <span data-focus-dur=""><NumberField value={dur} min={0.04} max={10} step={0.05} digits={2} unit=" с" className="w-[56px]" onChange={setDur} /></span>
      <div className="ml-auto flex gap-0.5" data-focus-ease="">
        {PULL_EASES.map(e => <button key={e.name} type="button" aria-pressed={sameEase(ease, e.ease)} onClick={() => setEase(e.ease)}
          className={cx('rounded px-1.5 py-[1px]', sameEase(ease, e.ease) ? 'bg-raised text-fg ring-1 ring-line-strong' : 'hover:text-fg')}>{e.name}</button>)}
      </div>
    </div>
  </div>
}
