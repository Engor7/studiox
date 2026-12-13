/// Превращение двух одновременно видимых слоёв.
import { TbMorph } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { finishes, morphOffset, morphRange, morphTargets, styles, type Morph } from '../../lib/morph'
import { setMorph } from '../../lib/morphActions'
import { playback } from '../../lib/playback'
import { trackIndexOf } from '../../lib/tracks'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { FieldRow, Section, Select, Segmented, Disclosure } from '../ui/controls'
import { NumberField, PropLine } from './PropControls'

export function MorphFields({ clip }: { clip: Clip }) {
  const clips = useEditor(s => s.clips)
  const fps = useEditor(s => s.project.fps) || 30
  if (!clip.props.morphProgress) return null
  const m = clip.morph
  const choices = morphTargets(clips, clip, fps)
  const target = choices.find(c => c.track === m?.track)
  const keys = clip.props.morphProgress.keys
  const offset = morphOffset(clip, fps)
  const start = ((keys[0]?.f ?? clip.animIn) + offset) / fps
  const duration = keys.length > 1 ? (keys[keys.length - 1].f - keys[0].f) / fps : .8
  const { first, last } = morphRange(clips, clip, target ?? clip, fps)
  const latest = Math.max(first, last - Math.round(duration * fps))
  const seconds = (f: number) => Number((f / fps).toFixed(3)).toLocaleString('ru-RU') + ' с'
  const prop = (path: string) => <PropLine clipId={clip.id} variant="inspector" path={path} />
  const options = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map(value => ({ value, label: labels[value] }))
  return <Section title="Превращение" icon={<TbMorph size={15} />}>
    <fieldset disabled={effectiveLocked(clips, clip)} className="min-w-0 space-y-2" data-morph>
      <FieldRow label="В слой">
        <Select disabled={!m && !choices.length} data-morph-target aria-label="В какой слой превратить" className="w-[155px]" value={target?.id ?? (m ? 'missing' : '')}
          onChange={e => setMorph(clip, choices.find(c => c.id === e.target.value) ?? null)}>
          <option value="">{m ? 'Убрать переход' : choices.length ? 'Выберите слой' : 'Нет доступных слоёв'}</option>
          {m && !target && <option disabled value="missing">Слой недоступен</option>}
          {choices.map(c => <option key={c.id} value={c.id}>{trackIndexOf(clips, c.id) + 1} · {c.name}</option>)}
        </Select>
      </FieldRow>
      {!target && <p className="text-[11px] leading-4 text-muted">{choices.length ? 'Переход начнётся у курсора в пределах перекрытия.' : 'Нужен свободный слой в той же папке на другой дорожке. Оставьте хотя бы два общих кадра с учётом соседних переходов.'}</p>}
      {m && target && <>
        <Segmented size="sm" options={options<Morph['style']>(styles)} value={m.style} onChange={style => setMorph(clip, target, { style })} />
        <FieldRow label="Начало"><NumberField value={start} step={1/fps} min={first/fps} max={latest/fps} disabled={first === latest} title={first === latest ? `Начало фиксировано — ${seconds(first)}` : `Допустимое начало от ${seconds(first)} до ${seconds(latest)}`} digits={2} unit=" с" onChange={v => setMorph(clip, target, {}, v)} /></FieldRow>
        <FieldRow label="Длительность"><NumberField value={duration} step={1/fps} min={1/fps} max={Math.max(1, last - Math.round(start * fps))/fps} digits={2} unit=" с" onChange={v => setMorph(clip, target, {}, start, v)} /></FieldRow>
        <button type="button" data-morph-play className="h-7 w-full bg-raised text-xs text-fg hover:bg-hover" onClick={() => { playback.pause(); playback.seek(start); playback.play() }}>▶ С начала перехода</button>
        {prop('morphForce')}
        {prop('morphStart')}
        <Segmented size="sm" options={options<Morph['finish']>(finishes)} value={m.finish} onChange={finish => setMorph(clip, target, { finish })} />
        {m.finish !== 'smooth' && prop('morphEnd')}
        <Disclosure title="Тонкая настройка" defaultOpen={false}>
          {prop('morphArc')}
          {prop('morphLight')}
          {prop('morphProgress')}
        </Disclosure>
      </>}
    </fieldset>
  </Section>
}
