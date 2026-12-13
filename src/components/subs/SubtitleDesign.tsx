/// Общие настройки папки и черновика: значения копируются фразам, история остаётся одним действием.
import { useState } from 'react'
import { baseAt, setPropValue, editFrame } from '../../lib/anim'
import { useSubEditor } from '../../lib/subtitleEditor'
import { useEditor } from '../../store/editor'
import { displayOf, layoutOf, phraseStyle, placementOf } from '../../lib/subtitles'
import { appearanceOf } from '../../lib/subtitleStyles'
import { fontDef } from '../../lib/fonts'
import { AccentFields } from '../text/TitlePairs'
import { FontPicker } from '../text/FontPicker'
import { newTextClip } from '../../lib/project'
import { propDef } from '../../lib/props'
import { effectDef } from '../../render/effects'
import type { GroupClip, SubtitleDisplay, SubtitleDoc, SubtitleLayout, SubtitlePlacement, Value } from '../../lib/types'
import { Button, Disclosure, FieldRow, Select, Toggle } from '../ui/controls'
import { NumberField } from '../props/PropControls'
import { DraftProp } from './SubtitleSettings'
import { SubtitleLibrary } from './SubtitleLibrary'
import { ColorValue } from '../ui/ColorPopover'

export function SubtitleDesign({ doc, onChange, clip }: { doc: SubtitleDoc; onChange: (patch: Partial<SubtitleDisplay>) => void; clip?: GroupClip }) {
  const project = useEditor(s => s.project)
  const overlay = useEditor(s => s.overlay)
  const [library, setLibrary] = useState(false)
  const d = displayOf(doc), l = layoutOf(doc), a = appearanceOf(doc), p = d.placement ?? { ...placementOf(project), ...(overlay.safeOn ? { zone: overlay.zone } : {}) }
  const time = useSubEditor(s => s.time)
  const style = phraseStyle(project)
  const draft = newTextClip(project, 0, { duration: 3600, ...style.fields, ...a }, style.values)
  // Фабрика сначала применяет values: шаблон всегда идёт последним.
  draft.props = { ...draft.props, ...d.props }
  const prop = (path: string, label?: string) => { const def = propDef(path, 'text'); return def ? <DraftProp key={path} clip={draft} d={{ ...def, ...(label ? { label } : {}) }} onChange={c => onChange({ props: { ...d.props, [path]: c.props[path] } })} /> : null }
  const value = (path: string, v: Value) => onChange({ props: { ...d.props, [path]: setPropValue(draft, path, v, time, project.fps).props[path] } })
  const layout = (patch: Partial<SubtitleLayout>) => onChange({ layout: { ...l, ...patch } })
  const position = (patch: Partial<SubtitlePlacement>) => onChange({ placement: { ...p, ...patch } })
  const effect = (type: string, on: boolean) => {
    const id = type === 'subtitlePlate' ? 'sub-plate' : 'sub-shadow'
    const props = { ...d.props }, exists = a.effects.some(e => e.id === id)
    if (!exists && on) for (const f of effectDef(type)!.params) props[`fx:${type}:${id}.${f.key}`] = { v: f.def, keys: [] }
    onChange({ appearance: { ...a, effects: exists ? a.effects.map(e => e.id === id ? { ...e, enabled: on } : e) : on ? [...a.effects, { id, type, enabled: true }] : a.effects }, props })
  }
  return <div data-sub-design className="space-y-2">
    <Button className="w-full" onClick={() => setLibrary(true)}><span data-sub-styles>Библиотека стилей</span></Button>
    {library && <SubtitleLibrary doc={doc} folderId={clip?.id} onChange={onChange} onClose={() => setLibrary(false)} />}
    <Disclosure title="Разбивка" defaultOpen={false}>
      <div data-sub-layout>
        <FieldRow label="Слов во фразе"><NumberField value={d.maxWords} min={1} max={10} step={1} digits={0} onChange={n => onChange({ maxWords: Math.round(n), layout: l })} /></FieldRow>
        <FieldRow label="Строк"><Select data-sub-lines className="w-[130px]" value={l.lines} onChange={e => layout({ lines: Number(e.target.value) as 1 | 2 })}><option value={1}>Одна</option><option value={2}>Две</option></Select></FieldRow>
        <FieldRow label="Знаков в строке"><NumberField value={l.chars} min={12} max={60} step={1} digits={0} onChange={chars => layout({ chars: Math.round(chars) })} /></FieldRow>
        <Disclosure title="Новая фраза" defaultOpen={false}>
          <FieldRow label="Пауза дольше"><NumberField value={l.pause} min={0.2} max={2} step={0.05} digits={2} unit=" с" onChange={pause => layout({ pause })} /></FieldRow>
          <Toggle row label="В конце предложения" checked={l.sentences} onChange={sentences => layout({ sentences })} />
          <Toggle row label="На запятой" checked={l.commas} onChange={commas => layout({ commas })} />
        </Disclosure>
        <FieldRow label="Знаки"><Select data-sub-punctuation className="w-[175px]" value={l.punctuation} onChange={e => layout({ punctuation: e.target.value as SubtitleLayout['punctuation'] })}><option value="keep">Как есть</option><option value="none">Без знаков</option><option value="commas">Без точек и запятых</option></Select></FieldRow>
        <FieldRow label="Регистр"><Select data-sub-casing className="w-[130px]" value={l.casing} onChange={e => layout({ casing: e.target.value as SubtitleLayout['casing'] })}><option value="keep">Как есть</option><option value="upper">ПРОПИСНЫЕ</option><option value="lower">строчные</option></Select></FieldRow>
        <Toggle row label="Убрать слова-паразиты" checked={l.fillers} onChange={fillers => layout({ fillers })} />
      </div>
    </Disclosure>
    <Disclosure title="Вид" defaultOpen={false}>
      <div data-sub-appearance>
        <FieldRow label="Шрифт"><div data-sub-font className="w-[170px]"><FontPicker className="w-full" value={a.fontFamily} onPick={f => onChange({ appearance: { ...a, fontFamily: f.family, fontWeight: f.weights.includes(a.fontWeight) ? a.fontWeight : f.weights.at(-1)! } })} /></div></FieldRow>
        <FieldRow label="Начертание"><Select data-sub-weight className="w-[130px]" value={a.fontWeight} onChange={e => onChange({ appearance: { ...a, fontWeight: Number(e.target.value) } })}>{fontDef(a.fontFamily).weights.map(w => <option key={w} value={w}>{w}</option>)}</Select></FieldRow>
        <DraftProp clip={draft} d={{ ...propDef('fontSize', 'text')!, mul: 100 / project.height, unit: '%', step: project.height * 0.0005, digits: 2 }} onChange={c => onChange({ props: { ...d.props, fontSize: c.props.fontSize } })} />
        {prop('letterSpacing')}{prop('lineHeight')}
        <AccentFields accent={l.lines === 2 ? a.accent ?? null : null} change={accent => onChange({ appearance: { ...a, accent }, layout: { ...l, lines: 2 } })} prop={prop} />
        <DraftProp clip={draft} d={propDef('textColor', 'text')!} onChange={c => onChange({ props: { ...d.props, textColor: c.props.textColor } })}><ColorValue alpha value={baseAt(draft, 'textColor', editFrame(draft, time, project.fps)) as [number, number, number, number]} onChange={c => value('textColor', c)} header={<FieldRow label="Тип"><Select data-sub-paint className="w-[130px]" value={a.fillPaint.mode} onChange={e => {
          const mode = e.target.value as 'solid' | 'linear', props = { ...d.props }
          if (mode === 'linear') for (const [path, v] of Object.entries({ 'paint:fill:sub-a.color': draft.props.textColor.v, 'paint:fill:sub-a.pos': 0, 'paint:fill:sub-b.color': [1, 0.4, 0.6, 1], 'paint:fill:sub-b.pos': 1, 'paint:fill.angle': 90, 'paint:fill.center': [0.5, 0.5, 0], 'paint:fill.scale': 1 })) props[path] ??= { v: v as Value, keys: [] }
          onChange({ appearance: { ...a, fillPaint: { on: true, mode, stops: mode === 'linear' ? [{ id: 'sub-a' }, { id: 'sub-b' }] : [] } }, props })
        }}><option value="solid">Сплошной</option><option value="linear">Градиент</option></Select></FieldRow>} /></DraftProp>
        {a.fillPaint.mode !== 'solid' && <Disclosure title="Градиент" defaultOpen>{a.fillPaint.stops.map(s => prop(`paint:fill:${s.id}.color`, 'Цвет точки'))}{prop('paint:fill.angle', 'Угол')}</Disclosure>}
        {prop('strokeWidth')}{prop('strokeColor')}
        <Disclosure title="Тень" defaultOpen={false}><Toggle row label="Тень" checked={a.effects.some(e => e.type === 'dropShadow' && e.enabled)} onChange={v => effect('dropShadow', v)} />{a.effects.some(e => e.type === 'dropShadow' && e.enabled) && ['color', 'opacity', 'distance', 'softness'].map(key => prop(`fx:dropShadow:sub-shadow.${key}`))}</Disclosure>
        <Disclosure title="Плашка фразы" defaultOpen={false}><Toggle row label="Плашка" checked={a.effects.some(e => e.type === 'subtitlePlate' && e.enabled)} onChange={v => effect('subtitlePlate', v)} />{a.effects.some(e => e.type === 'subtitlePlate' && e.enabled) && ['color', 'radius', 'padX', 'padY'].map(key => prop(`fx:subtitlePlate:sub-plate.${key}`))}</Disclosure>
      </div>
    </Disclosure>
    <Disclosure title="Положение" defaultOpen={false}>
      <div data-sub-placement>
        <FieldRow label="По вертикали"><Select data-sub-edge className="w-[130px]" value={p.edge} onChange={e => position({ edge: e.target.value as SubtitlePlacement['edge'] })}><option value="bottom">Низ</option><option value="center">Центр</option><option value="top">Верх</option></Select></FieldRow>
        <FieldRow label="Сдвиг"><NumberField value={p.offset} mul={100} unit="%" min={-1} max={1} step={0.001} digits={1} onChange={offset => position({ offset })} /></FieldRow>
        <FieldRow label="Ширина строки"><NumberField value={p.width} mul={100} unit="%" min={0.1} max={1} step={0.01} digits={0} onChange={width => position({ width })} /></FieldRow>
        <FieldRow label="Безопасная зона"><Select data-sub-zone className="w-[130px]" value={p.zone} onChange={e => position({ zone: e.target.value as SubtitlePlacement['zone'] })}><option value="reels">Reels</option><option value="tiktok">TikTok</option><option value="shorts">Shorts</option><option value="titles">Титры 90%</option><option value="all">Все</option></Select></FieldRow>
      </div>
    </Disclosure>
  </div>
}
