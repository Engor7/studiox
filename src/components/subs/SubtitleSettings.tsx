/// Одна карточка показа и подсветки в окне и у папки. В окне значения и ключи остаются в черновике.
import { TbChevronLeft, TbChevronRight, TbStopwatch, TbKeyframe } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { baseAt, editFrame, keyTime, setPropValue, toggleKeyAt, toggleStopwatch } from '../../lib/anim'
import { makeAnim, ANIM_PRESETS, TEXT_ANIM_PRESETS } from '../../lib/enterExit'
import { WORD_DEFS, type PropDef } from '../../lib/props'
import { newTextClip } from '../../lib/project'
import { displayOf, highlighting, SUB_MODES } from '../../lib/subtitles'
import { seekSub, useSubEditor } from '../../lib/subtitleEditor'
import type { Clip, GroupClip, SubtitleDisplay, SubtitleDoc, TextClip } from '../../lib/types'
import { Disclosure, FieldRow, Select, cx } from '../ui/controls'
import { SubtitleDesign } from './SubtitleDesign'
import { NumberField, PropLine, ValueFields } from '../props/PropControls'

export function HighlightFields({ clip, row }: { clip?: Clip; row?: (d: PropDef) => React.ReactNode }) {
  const field = (path: string) => {
    const d = WORD_DEFS.find(d => d.path === path)!
    return row ? row(d) : <PropLine key={path} clipId={clip!.id} path={path} variant="inspector" />
  }
  const on = (path: string) => !clip || Number(clip.props[path]?.v) >= 0.5 || !!clip.props[path]?.keys.length
  return <div data-word-highlight>
    {field('wordHighlight')}
    {field('wordBackground')}
    {on('wordBackground') && <>{field('wordBackgroundColor')}<Disclosure title="Форма подложки" defaultOpen={false}>{['wordRadius', 'wordPadX', 'wordPadY'].map(field)}</Disclosure></>}
    {field('wordColorOn')}
    {on('wordColorOn') && field('wordColor')}
    {field('wordScale')}
    {field('wordTransition')}
    <Disclosure title="Остальные слова" defaultOpen={false}>{field('wordPast')}{field('wordFuture')}</Disclosure>
  </div>
}

export function SubtitleSettings({ doc, onChange, clip }: { doc: SubtitleDoc; onChange: (patch: Partial<SubtitleDisplay>) => void; clip?: GroupClip }) {
  const project = useEditor(s => s.project)
  const display = displayOf(doc)
  const draft = newTextClip(project, 0, { duration: 3600, props: Object.fromEntries(WORD_DEFS.map(d => [d.path, display.props[d.path] ?? { v: d.def, keys: [] }])) as TextClip['props'] })
  const set = (c: TextClip) => onChange({ props: { ...display.props, ...Object.fromEntries(Object.entries(c.props).filter(([path, p]) => p !== draft.props[path])) } })
  return <div data-sub-settings className="space-y-2">
    <FieldRow label="Показ"><Select data-sub-mode value={display.mode} onChange={e => onChange({ mode: e.target.value as SubtitleDisplay['mode'] })} className="w-[190px]">{SUB_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</Select></FieldRow>
    <SubtitleDesign doc={doc} onChange={onChange} clip={clip} />
    {highlighting(display.mode) && <>
      <Disclosure title="Подсветка слова" defaultOpen={false}>
        <HighlightFields clip={clip ?? draft} row={clip ? undefined : d => <DraftProp key={d.path} clip={draft} d={d} onChange={set} />} />
      </Disclosure>
    </>}
    <Disclosure title="Анимация" defaultOpen={false}>
      {(['enter', 'exit'] as const).map(edge => {
        const a = display[edge]
        const change = (patch: Partial<NonNullable<typeof a>>) => a && onChange({ [edge]: { ...a, ...patch } })
        return <div key={edge} data-sub-animation={edge} className="space-y-1">
          <FieldRow label={edge === 'enter' ? 'Появление' : 'Исчезновение'}><Select className="w-[150px]" value={a?.preset ?? ''} onChange={e => {
            const a = e.target.value ? makeAnim(e.target.value, Math.round(project.fps * 0.3)) : null
            if (a?.text) a.text = { ...a.text, unit: 'word', ...(edge === 'enter' ? { timing: 'speech', wordDuration: 0.15 } : {}) }
            onChange({ [edge]: a })
          }}><option value="">Нет</option><optgroup label="По словам">{TEXT_ANIM_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup><optgroup label="Вся фраза">{ANIM_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup></Select></FieldRow>
          {a?.text && edge === 'enter' && <>
            <FieldRow label="Время слов"><Select data-sub-timing className="w-[150px]" value={a.text.timing ?? 'even'} onChange={e => change({ text: { ...a.text!, timing: e.target.value === 'speech' ? 'speech' : undefined } })}><option value="even">Ровно</option><option value="speech">По речи</option></Select></FieldRow>
            {a.text.timing === 'speech' && <FieldRow label="На слово"><NumberField value={a.text.wordDuration ?? 0.15} min={0.01} max={1} step={0.01} digits={2} unit=" с" onChange={wordDuration => change({ text: { ...a.text!, wordDuration } })} /></FieldRow>}
          </>}
          {a && a.text?.timing !== 'speech' && <FieldRow label="Длительность"><NumberField value={a.frames / project.fps} min={1 / project.fps} max={2} step={1 / project.fps} digits={2} unit=" с" onChange={v => change({ frames: Math.round(v * project.fps) })} /></FieldRow>}
        </div>
      })}
    </Disclosure>
  </div>
}

export function DraftProp({ clip, d, onChange, children }: { clip: TextClip; d: PropDef; onChange: (c: TextClip) => void; children?: React.ReactNode }) {
  const fps = useEditor(s => s.project.fps) || 30
  const time = useSubEditor(s => s.time)
  const p = clip.props[d.path], f = editFrame(clip, time, fps)
  const keyed = !!p.keys.length
  const button = 'flex h-[18px] w-[15px] shrink-0 items-center justify-center rounded-[3px] text-dim hover:text-fg'
  return <div data-sub-prop={d.path} className="prop-row h-[28px] gap-x-1 text-[12px]">
    <button type="button" className={cx(button, keyed && 'text-accent')} title="Анимация свойства" onClick={() => onChange(toggleStopwatch(clip, d.path, time, fps))}><TbStopwatch size={13} /></button>
    <span className="prop-slot" />
    <span className="min-w-0 flex-1 truncate">{d.label}</span>
    {keyed && <div className="flex">
      <button type="button" className={button} title="К предыдущему ключу" onClick={() => { const k = p.keys.filter(k => k.f < f).at(-1); if (k) seekSub(keyTime(clip, k.f, fps)) }}><TbChevronLeft size={12} /></button>
      <button type="button" className={cx(button, p.keys.some(k => k.f === f) && 'text-accent')} title="Поставить или убрать ключ" onClick={() => onChange(toggleKeyAt(clip, d.path, time, fps))}><TbKeyframe size={10} /></button>
      <button type="button" className={button} title="К следующему ключу" onClick={() => { const k = p.keys.find(k => k.f > f); if (k) seekSub(keyTime(clip, k.f, fps)) }}><TbChevronRight size={12} /></button>
    </div>}
    {children ?? <ValueFields d={d} clip={clip} value={baseAt(clip, d.path, f)} showHex onChange={v => onChange(setPropValue(clip, d.path, v, time, fps))} />}
  </div>
}
