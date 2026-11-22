/// «Фокус камеры» в меню «Кадр»: главный выключатель, на что фокус (объект с пипеткой или расстояние), перевод фокуса,
/// сила и готовые виды. Пока тянут ползунок — на холсте подсвечено резкое. Каждое действие — шаг отмены.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown, Crosshair, X } from 'lucide-react'
import { useEditor } from '../store/editor'
import { playback } from '../lib/playback'
import { addPull, aimAt, applyFocusLook, enableFocus, FOCUS_LOOKS, PULL_DUR, PULL_EASES, focusAt, removePull, setAim } from '../lib/cameraFocus'
import { sameEase } from '../lib/ease'
import { holdHistory } from '../lib/history'
import { stageBoxes } from '../lib/layerOverlay'
import { renderTime } from '../lib/timecode'
import type { CameraFocus, Clip, Ease } from '../lib/types'
import { NumberField } from './ui/NumberField'
import { Button, Disclosure, FieldRow, Segmented, Select, cx } from './ui/controls'

const setUi = (patch: Partial<{ open: boolean; pick: boolean; peak: boolean }>) => useEditor.setState(s => ({ focusUi: { ...s.focusUi, ...patch } }))
let remembered = false

/** Во что можно навести фокус: карусели, папки и слои с картинкой; карточки карусели — через саму карусель. */
export function focusTargets(clips: Clip[]): Clip[] {
  const inCarousel = (c: Clip): boolean => {
    for (let p = c.parent ? clips.find(k => k.id === c.parent) : undefined; p; p = p.parent ? clips.find(k => k.id === p!.parent) : undefined) if (p.kind === 'group' && p.carousel) return true
    return false
  }
  return clips.filter(c => (c.kind === 'video' || c.kind === 'image' || c.kind === 'text' || c.kind === 'shape' || c.kind === 'line' || c.kind === 'group') && !inCarousel(c))
}

const nameOf = (c: Clip) => c.kind === 'group' && c.carousel ? `Карусель · ${c.name}` : c.name

export function CameraFocusSection() {
  const focus = useEditor(s => s.project.focus), clips = useEditor(s => s.clips), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const pick = useEditor(s => s.focusUi.pick), selection = useEditor(s => s.selection)
  const [open, setOpen] = useState(remembered)
  useEffect(() => { remembered = open; setUi({ open }) }, [open])
  useEffect(() => () => { setUi({ open: false, pick: false, peak: false }) }, [])
  const t = renderTime(time, fps), aim = aimAt(focus, t), targets = focusTargets(clips)
  const set = (patch: Partial<CameraFocus>) => useEditor.getState().setProject({ focus: { ...useEditor.getState().project.focus, ...patch } })
  const mode = aim.target ? 'object' : 'distance'
  const header = (toggle: () => void, expanded: boolean) => <div className="prop-row h-[28px] w-full text-[11.5px]">
    <button type="button" data-camera-focus-head="" aria-expanded={expanded} onMouseDown={e => e.preventDefault()} onClick={toggle} className="flex min-w-0 flex-1 items-center text-left text-muted select-none hover:text-fg">
      <ChevronDown data-disclosure-arrow="" size={12} className={cx('mx-[1.5px] shrink-0 text-dim transition-transform duration-100', !expanded && '-rotate-90')} />
      <span className="prop-label">Фокус камеры</span>
    </button>
    <Switch on={focus.on} onChange={on => { enableFocus(on, stageBoxes()); if (on) setOpen(true) }} />
  </div>
  return <div data-camera-focus="" data-focus-on={focus.on ? '1' : '0'}>
    <Disclosure title="Фокус камеры" open={open} onOpenChange={setOpen} header={header}>
      <div className="mb-1.5 grid grid-cols-3 gap-1 pt-1">
        {FOCUS_LOOKS.map(l => {
          const on = focus.on && (['blur', 'zone', 'balance', 'bokeh'] as const).every(k => Math.abs(focus[k] - l.v[k]) < 1e-6)
          return <button key={l.id} type="button" data-focus-look={l.id} aria-pressed={on} title={l.title}
            className={cx('rounded-md py-1 text-[11.5px] ring-1 transition-colors', on ? 'bg-raised text-fg ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg')}
            onClick={() => { if (!focus.on) enableFocus(true, stageBoxes()); applyFocusLook(l.id) }}>{l.name}</button>
        })}
      </div>
      <fieldset disabled={!focus.on} className={cx(!focus.on && 'opacity-45')}>
        <FieldRow label="На что">
          <span data-focus-mode="">
            <Segmented size="xs" value={mode} options={[{ value: 'object', label: 'На объект' }, { value: 'distance', label: 'На расстояние' }]}
              onChange={v => {
                if (v === mode) return
                const now = focusAt(useEditor.getState().project, clips, t)
                setAim(t, v === 'distance' ? { target: null, distance: Math.round(now.z) } : { target: lastTarget(focus, targets) })
              }} />
          </span>
        </FieldRow>
        {mode === 'object' ? <FieldRow label="Объект">
          <Select data-focus-target="" className="w-[150px]" value={aim.target ?? ''} onChange={e => setAim(t, { target: e.target.value || null })}>
            {!targets.some(c => c.id === aim.target) && <option value={aim.target ?? ''}>—</option>}
            {targets.map(c => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}
          </Select>
          <PickButton on={pick} />
        </FieldRow> : <FieldRow label="Расстояние" title="Глубина фокуса: 0 — плоскость кадра, больше — дальше от камеры">
          <span data-focus-distance=""><NumberField value={aim.distance} step={1} digits={0} unit=" Z" onChange={v => setAim(t, { distance: v })} /></span>
          <PickButton on={pick} />
        </FieldRow>}
        <Pull focus={focus} t={t} targets={targets} selection={selection} clips={clips} />
        <Strength label="Размытие" k="blur" value={focus.blur} title="Сила размытия всего, что не в фокусе, — как «f» у объектива" set={set} />
        <Strength label="Зона резкости" k="zone" value={focus.zone} title="Какая глубина вокруг фокуса остаётся резкой" set={set} />
        <Disclosure title="Ещё" defaultOpen={false}>
          <Strength label="Ближе сильнее" k="balance" value={focus.balance} min={-1} title="Больше нуля — передний план размыт сильнее заднего, меньше — слабее" set={set} />
          <Strength label="Боке" k="bokeh" value={focus.bokeh} title="Пятна размытия: мягкие или с чётким краем, как у объектива" set={set} />
        </Disclosure>
      </fieldset>
    </Disclosure>
  </div>
}

/** Прежняя цель для «На объект»: последняя из переводов, иначе крупнейший объект сцены. */
function lastTarget(f: CameraFocus, targets: Clip[]): string | null {
  const ids = [f.target, ...f.pulls.map(p => p.target)].filter((id): id is string => !!id && targets.some(c => c.id === id))
  return ids.at(-1) ?? targets[0]?.id ?? null
}

function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" data-focus-switch="" aria-checked={on} title={on ? 'Фокус камеры включён: выключить' : 'Включить фокус камеры'}
    onClick={() => onChange(!on)} className={cx('relative h-4 w-7 shrink-0 rounded-full transition-colors', on ? 'bg-accent' : 'bg-line-strong')}>
    <span className={cx('absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform', on && 'translate-x-3')} />
  </button>
}

function PickButton({ on }: { on: boolean }) {
  return <button type="button" data-focus-pick="" aria-pressed={on} title="Выбрать на холсте: кликни по объекту (Esc — отмена)"
    className={cx('flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md ring-1', on ? 'bg-accent/20 text-accent ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg')}
    onClick={() => setUi({ pick: !on })}><Crosshair size={13} /></button>
}

/** Ползунок силы: пока тянут — подсветка резкого на холсте, весь жест — один шаг отмены. */
function Strength({ label, k, value, min = 0, title, set }: { label: string; k: 'blur' | 'zone' | 'balance' | 'bokeh'; value: number; min?: number; title: string; set: (p: Partial<CameraFocus>) => void }) {
  const pct = (value - min) / (1 - min) * 100
  const hold = () => {
    const release = holdHistory()
    setUi({ peak: true })
    const up = () => { release(); setUi({ peak: false }); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true) }
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
  }
  return <FieldRow label={label} title={title}>
    <span className="flex w-[170px] items-center gap-2" data-focus-strength={k} onPointerDown={hold}>
      <input type="range" aria-label={label} min={min} max={1} step={0.005} value={value} className="range min-w-0 flex-1 focus:outline-none" style={{ '--p': `${pct}%` } as CSSProperties}
        onChange={e => set({ [k]: Number(e.target.value) })} />
      <NumberField value={value} mul={100} min={min} max={1} step={0.01} digits={0} unit="%" className="w-[46px]" onChange={v => set({ [k]: v })} />
    </span>
  </FieldRow>
}

/** «Перевести сюда»: на текущем кадре фокус за «Переход» секунд уходит на выбранный объект. Ниже — переводы проекта. */
function Pull({ focus, t, targets, selection, clips }: { focus: CameraFocus; t: number; targets: Clip[]; selection: string[]; clips: Clip[] }) {
  const [dur, setDur] = useState(PULL_DUR)
  const [ease, setEase] = useState<Ease>(PULL_EASES[0].ease)
  const current = aimAt(focus, t).target
  // По умолчанию — выделенное на холсте (карточка — её карусель), иначе первый объект, на котором фокуса сейчас нет
  const own = selection.length === 1 ? targets.find(c => c.id === selection[0] || c.kind === 'group' && c.carousel && isInside(clips, selection[0], c.id)) : undefined
  const [chosen, setChosen] = useState<string | null>(null)
  const to = chosen && targets.some(c => c.id === chosen) ? chosen : own?.id ?? targets.find(c => c.id !== current)?.id ?? null
  const label = (id: string | null) => id ? (targets.find(c => c.id === id) ? nameOf(targets.find(c => c.id === id)!) : '—') : 'расстояние'
  return <div data-focus-pulls="" className="my-1 rounded-md bg-bg/60 p-1.5 ring-1 ring-line">
    <div className="flex items-center gap-1.5">
      <Select data-focus-pull-target="" className="min-w-0 flex-1" value={to ?? ''} onChange={e => setChosen(e.target.value)}>
        {targets.map(c => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}
      </Select>
      <Button data-focus-pull="" disabled={!to} title="С текущего кадра фокус за «Переход» уходит на выбранный объект" className="!px-2 !py-1 !text-[11.5px]"
        onClick={() => to && addPull(t, { target: to, distance: focusAt(useEditor.getState().project, clips, t).z, at: [0.5, 0.5] }, dur, ease)}>Перевести сюда</Button>
    </div>
    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted">
      <span>Переход</span>
      <span data-focus-dur=""><NumberField value={dur} min={0} max={10} step={0.05} digits={2} unit=" с" className="w-[56px]" onChange={setDur} /></span>
      <div className="ml-auto flex gap-0.5" data-focus-ease="">
        {PULL_EASES.map(e => <button key={e.name} type="button" aria-pressed={sameEase(ease, e.ease)} onClick={() => setEase(e.ease)}
          className={cx('rounded px-1.5 py-[1px]', sameEase(ease, e.ease) ? 'bg-raised text-fg ring-1 ring-line-strong' : 'hover:text-fg')}>{e.name}</button>)}
      </div>
    </div>
    {focus.pulls.length > 0 && <ul className="mt-1 space-y-0.5 border-t border-line pt-1">
      {focus.pulls.map(p => <Row key={p.id} id={p.id}>
        <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-fg" title="Перейти к переводу" onClick={() => playback.seek(p.t)}>
          <span className="font-mono tabular-nums">{p.t.toFixed(2)} с</span> → {label(p.target)} <span className="text-dim">· {p.dur.toFixed(2)} с</span>
        </button>
        <button type="button" data-focus-pull-remove={p.id} title="Убрать перевод" className="text-dim hover:text-fg" onClick={() => removePull(p.id)}><X size={12} /></button>
      </Row>)}
    </ul>}
  </div>
}

const Row = ({ id, children }: { id: string; children: ReactNode }) => <li data-focus-pull-row={id} className="flex items-center gap-1 text-[11px] text-muted">{children}</li>

const isInside = (clips: Clip[], id: string, group: string) => {
  for (let c = clips.find(k => k.id === id); c?.parent; c = clips.find(k => k.id === c!.parent)) if (c.parent === group) return true
  return false
}
