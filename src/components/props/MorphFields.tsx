/// Превращение двух одновременно видимых слоёв.
import type { CSSProperties } from 'react'
import { TbMorph, TbPlay, TbPause, TbTrash } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { finishes, morphOffset, morphRange, morphTargets, styleHints, styles, type Morph } from '../../lib/morph'
import { setMorph } from '../../lib/morphActions'
import { playback } from '../../lib/playback'
import { trackIndexOf } from '../../lib/tracks'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { FieldRow, Section, Select, Segmented, Disclosure, SEG, SEG_ON, SEG_OFF, cx } from '../ui/controls'
import { NumberField, PropLine } from './PropControls'

function MorphPreview({ from, to, fps }: { from: number; to: number; fps: number }) {
  const playing = useEditor(s => s.playing)
  const frame = useEditor(s => Math.floor(s.time * fps + .001))
  const value = Math.max(from, Math.min(to, frame))
  const seek = (f: number) => {
    playback.pause()
    playback.seek(f / fps)
  }
  return <div className="flex items-center gap-2 text-[11px] text-muted">
    <button type="button" data-morph-jump="start" onClick={() => seek(from)} title="Перейти к началу" className="hover:text-fg">К началу</button>
    <input type="range" className="range min-w-0 flex-1" data-morph-scrub aria-label="Кадр перехода" min={from} max={to} value={value}
      style={{ '--p': `${100 * (value - from) / Math.max(1, to - from)}%` } as CSSProperties} onChange={e => seek(Number(e.target.value))} />
    <button type="button" data-morph-jump="end" onClick={() => seek(to)} title="Перейти к концу" className="hover:text-fg">К концу</button>
    <button type="button" data-morph-play aria-label={playing ? 'Пауза' : 'Посмотреть переход'} title={playing ? 'Пауза' : 'Посмотреть только этот переход'}
      className="flex h-7 w-8 items-center justify-center bg-raised text-fg hover:bg-hover"
      onClick={() => playing ? playback.pause() : playback.playRange(from / fps, to / fps)}>
      {playing ? <TbPause size={15} /> : <TbPlay size={15} />}
    </button>
  </div>
}

export function MorphFields({ clip }: { clip: Clip }) {
  const clips = useEditor(s => s.clips)
  const fps = useEditor(s => s.project.fps) || 30
  if (!clip.props.morphProgress) return null
  const m = clip.morph
  const choices = morphTargets(clips, clip, fps)
  const target = choices.find(c => c.track === m?.track)
  const keys = clip.props.morphProgress.keys
  const offset = morphOffset(clip, fps)
  const from = (keys[0]?.f ?? clip.animIn) + offset
  const start = from / fps
  const duration = keys.length > 1 ? (keys[keys.length - 1].f - keys[0].f) / fps : .8
  const { first, last } = morphRange(clips, clip, target ?? clip, fps)
  const to = from + Math.round(duration * fps)
  const latest = Math.max(first, last - Math.round(duration * fps))
  const seconds = (f: number) => Number((f / fps).toFixed(3)).toLocaleString('ru-RU') + ' с'
  const prop = (path: string, label?: string) => <PropLine label={label} clipId={clip.id} variant="inspector" path={path} />
  const options = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map(value => ({ value, label: labels[value] }))
  const locked = effectiveLocked(clips, clip)
  const name = (c: Clip) => `${trackIndexOf(clips, c.id) + 1} · ${c.name}`
  const incoming = clips.find(c => c.morph?.track === clip.track && c.parent === clip.parent && c.start < clip.start + clip.duration && c.start + c.duration > clip.start)
  return <Section title="Превращение" icon={<TbMorph size={15} />} right={m &&
    <button type="button" data-morph-remove title="Убрать переход" aria-label="Убрать переход" disabled={locked}
      onClick={() => setMorph(clip, null)} className="text-muted hover:text-fg"><TbTrash size={15} /></button>}>
    <fieldset disabled={locked} className="min-w-0 space-y-2" data-morph>
      {incoming && <button type="button" data-morph-previous className="block w-full truncate text-left text-[11px] text-muted hover:text-fg"
        onClick={() => useEditor.getState().setSelection([incoming.id])}>← Предыдущий переход · {incoming.name}</button>}
      <FieldRow label="Из слоя"><span className="block w-[155px] truncate pl-1.5 text-[11.5px] text-muted" title={clip.name}>{name(clip)}</span></FieldRow>
      <FieldRow label="В слой">
        <Select disabled={!m && !choices.length} data-morph-target aria-label="В какой слой превратить" className="w-[155px]" value={target?.id ?? (m ? 'missing' : '')}
          onChange={e => setMorph(clip, choices.find(c => c.id === e.target.value) ?? null)}>
          <option value="">{m ? 'Убрать переход' : choices.length ? 'Выберите слой' : 'Нет доступных слоёв'}</option>
          {m && !target && <option disabled value="missing">Слой недоступен</option>}
          {choices.map(c => <option key={c.id} value={c.id}>{name(c)}</option>)}
        </Select>
      </FieldRow>
      {!target && <p className="text-[11px] leading-4 text-muted">{choices.length ? 'Переход начнётся у курсора в пределах перекрытия.' : 'Нужен свободный слой в той же папке на другой дорожке. Оставьте хотя бы два общих кадра с учётом соседних переходов.'}</p>}
      {m && target && <>
        <div className="space-y-1 border-y border-line py-2">
          <div className="grid grid-cols-3 gap-1 [&_[data-field-row]]:h-auto [&_[data-field-row]]:flex-col [&_[data-field-row]>*]:self-start [&_[data-numfield]]:px-0">
            <FieldRow label="Начало">
              <NumberField value={start} step={1/fps} min={first/fps} max={latest/fps} disabled={first === latest}
                title={first === latest ? `Начало фиксировано — ${seconds(first)}` : `Сдвинуть переход целиком от ${seconds(first)} до ${seconds(latest)}`}
                digits={3} unit=" с" onChange={v => setMorph(clip, target, {}, v)} />
            </FieldRow>
            <FieldRow label="Конец">
              <NumberField value={to/fps} step={1/fps} min={(from+1)/fps} max={last/fps}
                title={`Изменить конец до ${seconds(last)}, сохраняя начало`} digits={3} unit=" с"
                onChange={v => setMorph(clip, target, {}, start, v-start)} />
            </FieldRow>
            <FieldRow label="Длительность">
              <NumberField value={duration} step={1/fps} min={1/fps} max={Math.max(1, last-from)/fps}
                digits={3} unit=" с" onChange={v => setMorph(clip, target, {}, start, v)} />
            </FieldRow>
          </div>
          <MorphPreview from={from} to={to} fps={fps} />
        </div>
        <div className="text-xs text-muted">Стиль перехода</div>
        <div className={cx(SEG, 'grid grid-cols-4')} data-morph-styles>
          {options<Morph['style']>(styles).map(({value, label}) =>
            <button type="button" key={value} data-morph-style={value} aria-pressed={value === m.style} title={styleHints[value]}
              className={cx('h-7 text-[11.5px] font-medium', value === m.style ? SEG_ON : SEG_OFF)}
              onClick={() => setMorph(clip, target, { style: value })}>{label}</button>)}
        </div>
        <div className="text-xs text-muted">Завершение</div>
        <Segmented size="sm" options={options<Morph['finish']>(finishes)} value={m.finish} onChange={finish => setMorph(clip, target, { finish })} />
        <Disclosure title="Тонкая настройка" flat defaultOpen={false}>
          {prop('morphForce', 'Сила перехода')}
          {prop('morphStart')}
          {m.finish !== 'smooth' && prop('morphEnd')}
          {prop('morphArc')}
          {prop('morphLight')}
          {prop('morphProgress', 'Ход перехода')}
        </Disclosure>
        {(target.morph || morphTargets(clips, target, fps).some(c => c.track !== clip.track)) && <button type="button" data-morph-next className="block w-full truncate text-left text-[11.5px] text-muted hover:text-fg"
          title="Выделить следующий слой" onClick={() => useEditor.getState().setSelection([target.id])}>
          {target.morph ? 'Следующий переход' : 'Продолжить цепочку'} → {target.name}
        </button>}
      </>}
    </fieldset>
  </Section>
}
