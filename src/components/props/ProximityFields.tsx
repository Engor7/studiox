/// «Анимации» папки или нескольких объектов. У каждого отклика своё обычное свойство с ключами.
import type { CSSProperties } from 'react'
import { useEditor } from '../../store/editor'
import { keyTime } from '../../lib/anim'
import { playback } from '../../lib/playback'
import { canReact, reactions, type Proximity, type Reaction } from '../../lib/proximity'
import { createProximity, setProximity, sources } from '../../lib/proximityActions'
import { trackIndexOf } from '../../lib/tracks'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, GroupClip } from '../../lib/types'
import { Button, Disclosure, FieldRow, Section, Segmented, Select, Toggle } from '../ui/controls'
import { TbCircleDot, TbEye, TbEyeOff, TbPause, TbPlay, TbTrash, TbWave, TbX } from '../ui/icons'
import { openEffectPicker } from '../EffectPicker'
import { EffectStack } from './EffectsPanel'
import { NumberField, PropLine } from './PropControls'

const modes = [
  { value: 'wave', label: 'Волна', title: 'Волна через весь кадр' },
  { value: 'circle', label: 'Круг', title: 'Волна от точки' },
  { value: 'layer', label: 'От слоя', title: 'При приближении другого слоя' },
] as const

export function ProximityFields({ clip }: { clip: Clip }) {
  const clips = useEditor(s => s.clips)
  const ids = useEditor(s => s.selection)
  const group = ids.length === 1 && clip.kind === 'group' ? clip : undefined
  if (!group && (ids.length < 2 || clips.some(c => ids.includes(c.id) && ((!canReact(c) && c.kind !== 'group') || effectiveLocked(clips, c))))) return null
  const p = group?.proximity
  const locked = effectiveLocked(clips, clip)
  const Eye = p?.enabled ? TbEye : TbEyeOff
  return <Section title="Влияние" icon={<TbWave size={16} />} right={group && p &&
    <div className="flex items-center gap-1">
      <button type="button" className="grid size-6 place-items-center text-muted hover:text-fg" data-prox-toggle disabled={locked}
        title={p.enabled ? 'Выключить влияние' : 'Включить влияние'} aria-pressed={p.enabled}
        onClick={() => setProximity(group, { enabled: !p.enabled })}><Eye size={16} /></button>
      <button type="button" className="grid size-6 place-items-center text-muted hover:text-fg" data-prox-delete disabled={locked}
        title="Удалить влияние" onClick={() => setProximity(group, null)}><TbTrash size={14} /></button>
    </div>}>
    <fieldset className="min-w-0 space-y-2" disabled={locked} data-proximity="">
      {group && p ? <Controls group={group} p={p} /> : <>
        {!group && <div className="text-[11.5px] text-muted">Объединить в папку и применить</div>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="panel" data-prox-add="wave" onClick={() => createProximity('wave', group)}><TbWave size={15} />Волна</Button>
          <Button variant="panel" data-prox-add="layer" onClick={() => createProximity('layer', group)}><TbCircleDot size={15} />Приближение</Button>
        </div>
      </>}
    </fieldset>
  </Section>
}

function Controls({ group, p }: { group: GroupClip; p: Proximity }) {
  const clips = useEditor(s => s.clips)
  const choices = p.mode === 'layer' ? sources(clips, group) : []
  const patch = (options: Partial<Proximity>) => setProximity(group, options)
  const prop = (key: string) => <PropLine clipId={group.id} variant="inspector" path={'prox.' + key} />
  const more = (Object.keys(reactions) as Reaction[]).filter(k => !p.changes.includes(k))
  return <>
    <Segmented size="sm" options={[...modes]} value={p.mode} onChange={mode => patch({ mode })} />
    {p.mode === 'layer' ? (
      <FieldRow label="Источник">
        <Select className="w-[150px]" aria-label="Источник влияния" data-prox-source value={p.track ?? ''}
          onChange={e => patch({ track: e.target.value || null })}>
          <option value="">{choices.length ? 'Выберите слой' : 'Нет слоёв рядом'}</option>
          {p.track && !choices.some(c => c.track === p.track) && <option disabled value={p.track}>Слой недоступен</option>}
          {choices.map(c => <option key={c.track} value={c.track}>{trackIndexOf(clips, c.id) + 1} · {c.name}</option>)}
        </Select>
      </FieldRow>
    ) : <>
      <Timing group={group} />
      {p.mode === 'wave' ? prop('angle') : prop('center')}
    </>}
    {prop('radius')}
    <div className="space-y-1 border-t border-line pt-2">
      <div className="pb-1 text-[12px] font-medium text-muted">Что меняется</div>
      {p.changes.map(k => <div key={k} className="flex items-start gap-1">
        <div className="min-w-0 flex-1">{prop(k)}</div>
        <button type="button" title={'Убрать · ' + reactions[k]} data-prox-remove={k} className="grid h-7 w-4 shrink-0 place-items-center text-dim hover:text-fg"
          onClick={() => patch({ changes: p.changes.filter(x => x !== k) })}><TbX size={13} /></button>
      </div>)}
      <Select data-prox-change aria-label="Добавить свойство" className="w-full" value=""
        onChange={e => e.target.value === 'effect' ? openEffectPicker({ clipId: group.id, proximity: true })
          : patch({ changes: [...p.changes, e.target.value as Reaction] })}>
        <option value="" disabled>＋ Добавить свойство</option>
        {more.map(k => <option key={k} value={k}>{reactions[k]}</option>)}
        <option value="effect">Эффект…</option>
      </Select>
      <EffectStack clip={group} list={group.effects.filter(e => e.proximity)} />
    </div>
    <Disclosure flat title="Настройки влияния" defaultOpen={false}>
      {prop('amount')}
      {prop('soft')}
      {p.mode !== 'layer' && <>
        <Toggle row data={{ 'data-prox-keep': '' }} label="Сохранить после волны" checked={p.keep} onChange={keep => patch({ keep })} />
        {prop('progress')}
      </>}
    </Disclosure>
  </>
}

function Timing({ group }: { group: GroupClip }) {
  const fps = useEditor(s => s.project.fps) || 30
  const playing = useEditor(s => s.playing)
  const frame = useEditor(s => Math.floor(s.time * fps + .001))
  const keys = group.props['prox.progress'].keys
  if (keys.length < 2) return null
  const start = keyTime(group, keys[0].f, fps), end = keyTime(group, keys.at(-1)!.f, fps)
  const length = end - start
  const last = group.start + group.duration - 1 / fps
  const cut = start < group.start - .001 || end > last + .001
  const from = Math.round(Math.max(group.start, start) * fps), to = Math.round(Math.min(last, end) * fps)
  if (from >= to) return null
  const at = Math.max(from, Math.min(to, frame))
  return <div data-prox-timing className="space-y-1">
    <div className="flex items-center gap-2">
      <button type="button" className="grid size-7 shrink-0 place-items-center bg-raised text-fg hover:bg-hover" data-prox-play
        title={playing ? 'Пауза' : 'Посмотреть волну'} onClick={() => playing ? playback.pause() : playback.playRange(from/fps, to/fps)}>
        {playing ? <TbPause size={15} /> : <TbPlay size={15} />}
      </button>
      <input type="range" className="range min-w-0 flex-1" data-prox-scrub aria-label="Кадр волны" min={from} max={to} value={at}
        style={{ '--p': 100 * (at - from) / (to - from) + '%' } as CSSProperties}
        onChange={e => { playback.pause(); playback.seek(Number(e.target.value) / fps) }} />
    </div>
    <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-1 [&_[data-field-row]]:h-auto [&_[data-field-row]]:flex-col [&_[data-field-row]>*]:self-start [&_[data-numfield]]:px-0">
      <FieldRow label="Начало"><NumberField value={start} step={1/fps} digits={3} min={group.start} max={last - length} unit=" с"
        disabled={cut} onChange={v => setProximity(group, {}, v)} /></FieldRow>
      <FieldRow label="Длительность"><NumberField value={length} step={1/fps} digits={3} min={(keys.length - 1)/fps} max={last - start} unit=" с"
        disabled={cut} onChange={v => setProximity(group, {}, start, v)} /></FieldRow>
    </div>
  </div>
}
