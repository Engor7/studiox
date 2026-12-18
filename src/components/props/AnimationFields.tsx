/// Шесть быстрых кнопок, полная библиотека и независимые настройки подхода и завершения.
import { useEffect, useRef, useState } from 'react'
import { TbLogin, TbLogout, TbMinus, TbPlus, TbTrash } from '../ui/icons'
import { ANIM_NEUTRAL, TEXT_ANIM_PRESETS, animFrames, drawsLine, findAnimPreset, layerPresets, type AnimEdge, type ClipAnim } from '../../lib/enterExit'
import { applySelectedAnimation, changeSelectedAnimation, type AnimationPatch } from '../../lib/animationActions'
import { useEditor } from '../../store/editor'
import type { Clip } from '../../lib/types'
import { NumberField } from './PropControls'
import { Button, FieldRow, Section, Select, Segmented, Disclosure, Toggle, cx, SEG, SEG_ON, SEG_OFF } from '../ui/controls'
import { AnimationThumb } from './AnimationThumb'
import { AnimationLibrary, type AnimationScope } from './AnimationLibrary'
import { AnimationTiming } from './AnimationTiming'
import { ColorValue } from '../ui/ColorPopover'
import { colorToHex, hexToColor } from '../../lib/props'

const DEFAULT_COLORS = ['#ff3cf2', '#7b5cff', '#00e5ff']
const COLOR_MODES = [{ value: 'none', label: 'Нет' }, { value: 'solid', label: 'Один' }, { value: 'units', label: 'По очереди' }, { value: 'gradient', label: 'Градиент' }, { value: 'flow', label: 'Перелив' }] as const

/** Цвет анимации текста: палитра смешивается с цветом букв по каналу «Цвет», в конце буквы своего цвета. */
function TextColors({ a, change }: { a: ClipAnim; change: (patch: AnimationPatch) => void }) {
  const tx = a.text!, colors = tx.colors ?? [], mode = colors.length ? tx.colorMode ?? 'solid' : 'none'
  const shown = mode === 'solid' ? colors.slice(0, 1) : colors
  const set = (next: string[]) => change({ text: { colors: next } })
  const pick = (value: string) => {
    if (value === 'none') return change({ text: { colors: undefined, colorMode: undefined } })
    // Палитра без канала «Цвет» ничего не покажет: при включении буквы начинают целиком в цвете.
    const tinted = [a.from, ...(a.via ?? []).map(v => v.pose)].some(p => (p.tint ?? 0) > 0)
    const next = colors.length ? colors : DEFAULT_COLORS.slice(0, value === 'solid' ? 1 : 3)
    change({ text: { colors: value !== 'solid' && next.length < 2 ? [...next, DEFAULT_COLORS[1]] : next, colorMode: value as NonNullable<typeof tx.colorMode> }, ...(tinted ? {} : { from: { tint: 1 } }) })
  }
  return <div data-text-colors={mode}>
    <FieldRow label="Цвет"><Select data-text-color-mode aria-label="Цвет анимации" value={mode} onChange={e=>pick(e.target.value)} className="w-[150px]">{COLOR_MODES.map(m=><option key={m.value} value={m.value}>{m.label}</option>)}</Select></FieldRow>
    {mode !== 'none' && <div data-text-palette className="mt-1 flex flex-wrap items-center justify-end gap-0.5">
      {shown.map((hex,i)=><span key={i} data-text-palette-color={i}><ColorValue value={hexToColor(hex)} showHex={false} onChange={c=>set(colors.map((v,k)=>k===i?colorToHex(c):v))} /></span>)}
      {mode !== 'solid' && colors.length > 2 && <button type="button" data-text-palette-remove title="Убрать последний цвет" onClick={()=>set(colors.slice(0,-1))} className="p-1 text-muted hover:bg-hover hover:text-fg"><TbMinus size={12} /></button>}
      {mode !== 'solid' && colors.length < 5 && <button type="button" data-text-palette-add title="Добавить цвет" onClick={()=>set([...colors, DEFAULT_COLORS[colors.length % 3]])} className="p-1 text-muted hover:bg-hover hover:text-fg"><TbPlus size={12} /></button>}
    </div>}
  </div>
}

/** Письмо от руки: ритм руки, сколько сохнут свежие чернила и направление стирания. */
function PenFields({ a, edge, change }: { a: ClipAnim; edge: AnimEdge; change: (patch: AnimationPatch) => void }) {
  const pen = a.text!.write!, wet = (a.from.tint ?? 0) > 0 && !!a.text!.colors?.length || (a.from.glow ?? 0) > 0
  const set = (patch: Partial<typeof pen>) => change({ text: { write: { ...pen, ...patch } } })
  return <div data-pen-settings className="space-y-2">
    <div data-pen-rhythm title="0% — ровный ход. Больше — рука тормозит на изгибах и делает паузы между росчерками и словами"><FieldRow label="Живость"><NumberField value={pen.rhythm} mul={100} min={0} max={1} step={0.01} digits={0} unit="%" onChange={rhythm => set({ rhythm })} /></FieldRow></div>
    {wet && <div data-pen-trail title="Сколько пути пера чернила остаются цветными, в размерах шрифта"><FieldRow label="След"><NumberField value={pen.trail ?? 3} min={0.1} max={40} step={0.1} digits={1} onChange={trail => set({ trail })} /></FieldRow></div>}
    {edge === 'exit' && <Toggle row label="Стирать с начала" data={{ 'data-pen-wipe': '' }} checked={!!pen.wipe} onChange={wipe => set({ wipe: wipe || undefined })} />}
  </div>
}

function AnimationCard({ clip, edge }: { clip: Clip; edge: AnimEdge }) {
  const fps = useEditor(s => s.project.fps) || 30
  const project = useEditor(s => s.project)
  const [library, setLibrary] = useState(false), anchor = useRef<HTMLButtonElement>(null)
  const a = clip[edge], preset = findAnimPreset(a?.preset)
  const model = clip.kind === 'model'
  const [scope, setScope] = useState<AnimationScope>(clip.kind === 'text' && (!a || a.text) ? 'text' : 'layer')
  useEffect(() => { setScope(clip.kind === 'text' && (!a || a.text) ? 'text' : 'layer') }, [clip.kind, a?.preset, !!a?.text])
  const source = scope === 'text' ? TEXT_ANIM_PRESETS : layerPresets(clip, edge)
  const lengths = animFrames(clip, fps), frames = lengths[edge === 'enter' ? 0 : 1]
  const max = Math.max(0, Math.round(clip.duration * fps) - 1 - lengths[edge === 'enter' ? 1 : 0])
  const change = (patch: AnimationPatch) => changeSelectedAnimation(clip.id, edge, patch)
  const from = (key: keyof ClipAnim['from'], value: number) => change({ from: { [key]: value } })
  const fields = (rows: readonly (readonly [keyof ClipAnim['from'], string, number, string, number, number, number])[]) => rows.map(([key,label,mul,unit,min,max,step]) => a && <div key={key} data-anim-param={key} ><FieldRow label={label}><NumberField value={a.from[key] ?? ANIM_NEUTRAL[key]} mul={mul} unit={unit} digits={key==='blur'?1:0} min={min} max={max} step={step} onChange={v=>from(key,v)} /></FieldRow></div>)
  const name = a ? `${a.text ? 'Текст · ' : clip.kind === 'text' ? 'Слой · ' : ''}${preset?.name ?? 'Своя анимация'}` : ''
  const Icon = edge === 'enter' ? TbLogin : TbLogout
  // Раздел как в правой панели: заголовок с иконкой; справа название применённой и корзина — только когда анимация есть, без «Нет»
  return <div data-animation={edge}>
    <Section title={edge === 'enter' ? 'Появление' : 'Исчезновение'} icon={<Icon size={16} strokeWidth={1.75} />} right={a
      && <span className="flex min-w-0 items-center gap-1"><span data-anim-selected className="min-w-0 truncate text-[11px] text-muted">{name}</span>
          <button type="button" data-anim-none title="Убрать анимацию" aria-label="Убрать анимацию" onClick={() => applySelectedAnimation(clip.id, edge, null)} className="flex h-6 w-6 shrink-0 items-center justify-center text-dim transition-colors hover:bg-hover hover:text-fg"><TbTrash size={14} /></button></span>}>
      {clip.kind === 'text' && <div data-anim-scopes className={cx('flex gap-0.5', SEG)} role="tablist" aria-label="Что анимировать">{([{ id: 'text', name: 'Текст', count: TEXT_ANIM_PRESETS.length }, { id: 'layer', name: 'Весь слой', count: layerPresets(clip, edge).length }] as const).map(v =>
        <button key={v.id} type="button" role="tab" data-anim-scope={v.id} aria-selected={scope === v.id} onClick={() => { useEditor.setState({ animPreview: null }); setScope(v.id); setLibrary(false) }}
          className={cx('flex flex-1 items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium transition-colors', scope === v.id ? SEG_ON : SEG_OFF)}>{v.name}<span className="text-[10.5px] font-normal text-dim tabular-nums">{v.count}</span></button>)}</div>}
      <div data-text-presets={scope === 'text' ? '' : undefined} className="grid grid-cols-3 gap-1.5">{source.slice(0, 6).map(p => <AnimationThumb key={p.id} clip={clip} edge={edge} preset={p} active={a?.preset === p.id} onClick={() => applySelectedAnimation(clip.id, edge, p.id)} />)}</div>
      <Button ref={anchor} variant="panel" className="w-full" data-anim-library-open="" aria-expanded={library} onMouseDown={e => e.preventDefault()} onClick={() => setLibrary(!library)}>
        {scope === 'text' ? 'Все анимации текста' : model ? 'Все анимации 3D-модели' : 'Все анимации слоя'}<span className="text-[11px] font-normal text-dim tabular-nums">{source.length}</span>
      </Button>
      {a && <>
        <div data-anim-duration className="border-t border-line pt-2"><FieldRow label="Длительность"><NumberField value={frames / fps} step={1 / fps} min={max > 0 ? 1 / fps : 0} max={max / fps} digits={2} unit=" с" title={`${frames} кадр. · потяни указатель на клипе`} onChange={v => change({ frames: Math.round(v * fps) })} /></FieldRow></div>
        <FieldRow label={edge === 'enter' ? 'Откуда' : 'Куда'}><Select data-anim-origin-mode aria-label={edge === 'enter' ? 'Откуда' : 'Куда'} value={a.origin ? 'point' : 'preset'} onChange={e => change({ origin: e.target.value === 'point' ? { x: project.width / 2, y: project.height / 2 } : undefined })} className="w-[150px]"><option value="preset">Как в пресете</option><option value="point">Из точки</option></Select></FieldRow>
        {a.origin && <div data-anim-origin-fields className="space-y-2">
          <FieldRow label="Точка"><div className="flex items-center gap-2">{(['x', 'y'] as const).map(axis => <div key={axis} data-anim-origin-axis={axis} className="flex items-center gap-1"><span className="text-[10.5px] text-dim">{axis.toUpperCase()}</span><NumberField value={a.origin![axis]} step={1} digits={1} onChange={v => change({ origin: { [axis]: v } })} /></div>)}</div></FieldRow>
          <div data-anim-bend><FieldRow label="Изгиб"><NumberField value={a.bend ?? 0} mul={100} min={-1} max={1} step={0.01} digits={0} unit="%" onChange={bend => change({ bend })} /></FieldRow></div>
          <p data-field-hint="" className="text-[11px] text-dim">Точку можно тянуть на холсте</p>
        </div>}
        <AnimationTiming a={a} onChange={change} />
        {a.text?.write && <PenFields a={a} edge={edge} change={change} />}
        {a.text && <Disclosure flat title="Текст по частям">
          <div data-text-settings className="space-y-2">
            <FieldRow label="Единица"><div className="w-[170px]"><Segmented size="xs" value={a.text.unit} options={[{ value: 'char', label: 'Буква' }, { value: 'word', label: 'Слово' }, { value: 'line', label: 'Строка' }]} onChange={unit => change({ text: { unit: unit as NonNullable<ClipAnim['text']>['unit'] } })} /></div></FieldRow>
            {edge === 'enter' && clip.kind === 'text' && clip.words?.length && a.text.unit === 'word' && <>
              <FieldRow label="Время слов"><Select data-text-timing value={a.text.timing ?? 'even'} onChange={e => change({ text: { timing: e.target.value === 'speech' ? 'speech' : undefined } })} className="w-[150px]"><option value="even">Ровно</option><option value="speech">По речи</option></Select></FieldRow>
              {a.text.timing === 'speech' && <FieldRow label="На слово"><NumberField value={a.text.wordDuration ?? 0.15} min={0.01} max={1} step={0.01} digits={2} unit=" с" onChange={wordDuration => change({ text: { wordDuration } })} /></FieldRow>}
            </>}
            <FieldRow label="Порядок"><Select data-text-order aria-label="Порядок текста" value={a.text.order} onChange={e => change({ text: { order: e.target.value as NonNullable<ClipAnim['text']>['order'] } })} className="w-[150px]"><option value="start">С начала</option><option value="end">С конца</option><option value="center">Из центра</option><option value="edges">С краёв</option><option value="random">Случайно</option></Select></FieldRow>
            <div data-text-overlap><FieldRow label="Нахлёст"><NumberField value={a.text.overlap} mul={100} min={0} max={1} step={0.01} digits={0} unit="%" onChange={overlap => change({ text: { overlap } })} /></FieldRow></div>
            <FieldRow label="Рисунок"><Select data-text-pattern aria-label="Рисунок движения" value={a.text.pattern ?? 'uniform'} onChange={e => change({ text: { pattern: e.target.value === 'uniform' ? undefined : e.target.value as 'alternate' | 'fan' | 'scatter' } })} className="w-[150px]"><option value="uniform">Ровно</option><option value="alternate">Чередование</option><option value="fan">Веер</option><option value="scatter">Россыпь</option></Select></FieldRow>
            <Toggle row label="Шторка строки" data={{ "data-text-clip": "" }} checked={a.text.clip} onChange={clip => change({ text: { clip } })} />
            <TextColors a={a} change={change} />
          </div>
        </Disclosure>}
        {/* Группы параметров рядом, без вложенности: «Параметры» — основное, остальные — объём, форма, цвет */}
        <Disclosure flat title="Параметры" defaultOpen={false}>
          {a.preset === 'slide' && <FieldRow label="Направление"><div className="w-[150px]"><Segmented size="xs" value={Math.abs(a.from.x) >= Math.abs(a.from.y) ? (a.from.x < 0 ? 'left' : 'right') : (a.from.y < 0 ? 'up' : 'down')} options={[{ value: 'left', label: '←' }, { value: 'right', label: '→' }, { value: 'up', label: '↑' }, { value: 'down', label: '↓' }]} onChange={v => { const d = Math.max(0.01, Math.abs(a.from.x), Math.abs(a.from.y)); change({ from: { x: v === 'left' ? -d : v === 'right' ? d : 0, y: v === 'up' ? -d : v === 'down' ? d : 0 } }) }} /></div></FieldRow>}
          {clip.kind === 'line' && drawsLine(a) && fields([['drawStart', 'Начало', 100, '%', 0, 1, 0.01], ['drawEnd', 'Конец', 100, '%', 0, 1, 0.01]])}
          {fields([['opacity', 'Непрозрачность', 100, '%', 0, 1, 0.01], ['x', 'Сдвиг X', 100, '%', -4, 4, 0.01], ['y', 'Сдвиг Y', 100, '%', -4, 4, 0.01], ['scale', 'Масштаб', 100, '%', 0.001, 10, 0.01], ['rotate', 'Поворот Z', 1, '°', -3600, 3600, 1]])}
          {!model && fields([['blur', 'Размытие', 1, '', 0, 500, 0.5]])}
        </Disclosure>
        {a.text && <Disclosure flat title="Объём и форма" defaultOpen={!!a.from.rotateX || !!a.from.rotateY || !!a.from.skew}>{fields([['rotateX', 'Переворот X', 1, '°', -3600, 3600, 1], ['rotateY', 'Переворот Y', 1, '°', -3600, 3600, 1], ['skew', 'Наклон', 1, '°', -80, 80, 1], ['scaleX', 'Ширина', 100, '%', 0.001, 10, 0.01], ['scaleY', 'Высота', 100, '%', 0.001, 10, 0.01]])}</Disclosure>}
        {a.text && <Disclosure flat title="Цвет и глитч" defaultOpen={!!a.from.tint || !!a.from.glow || !!a.from.split || !!a.from.scramble || !!a.from.jitter}>{fields([['tint', 'Доля цвета', 100, '%', 0, 1, 0.01], ['glow', 'Свечение', 100, '%', 0, 4, 0.01], ['split', 'Расслоение', 100, '%', 0, 2, 0.01], ...(a.text.write ? [] : [['scramble', 'Перебор знаков', 100, '%', 0, 1, 0.01] as const]), ['jitter', 'Рывки', 100, '%', 0, 4, 0.01]])}</Disclosure>}
        {!a.text && <Disclosure flat title="Объём и форма" defaultOpen={preset?.group === '3d' || !!a.from.z || !!a.from.rotateX || !!a.from.rotateY || (a.from.scaleX ?? 1) !== 1 || (a.from.scaleY ?? 1) !== 1}>
          {fields([['z', 'Глубина Z', 100, '%', -4, 4, 0.01], ['rotateX', 'Поворот X', 1, '°', -3600, 3600, 1], ['rotateY', 'Поворот Y', 1, '°', -3600, 3600, 1]])}
          {!model && fields([['scaleX', 'Ширина', 100, '%', 0.001, 10, 0.01], ['scaleY', 'Высота', 100, '%', 0.001, 10, 0.01]])}
        </Disclosure>}
        {!a.text && !model && <Disclosure flat title="Пластичность" defaultOpen={preset?.group === 'jelly' || !!a.from.squash || !!a.from.sway || !!a.from.twist || !!a.from.liquid}>
          {fields([['squash', 'Сжатие', 100, '%', -1, 1, 0.01], ['sway', 'Изгиб', 100, '%', -1.5, 1.5, 0.01], ['twist', 'Закрутка', 1, '°', -720, 720, 1], ['liquid', 'Волны', 100, '%', 0, 1.5, 0.01]])}
        </Disclosure>}
      </>}
    </Section>
    {library && <AnimationLibrary key={scope} scope={scope} clip={clip} edge={edge} anchor={anchor} onClose={() => setLibrary(false)} />}
  </div>
}

export function AnimationFields({ clip }: { clip: Clip }) {
  return <><AnimationCard key={`${clip.id}:enter`} clip={clip} edge="enter" /><AnimationCard key={`${clip.id}:exit`} clip={clip} edge="exit" /></>
}
