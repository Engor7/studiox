/// Шесть быстрых кнопок, полная библиотека и независимые настройки подхода и завершения.
import { useEffect, useRef, useState } from 'react'
import { TbChevronDown, TbLayoutGrid, TbMinus, TbPlus } from '../ui/icons'
import { ANIM_NEUTRAL, TEXT_ANIM_PRESETS, animFrames, drawsLine, findAnimPreset, layerPresets, type AnimEdge, type ClipAnim } from '../../lib/enterExit'
import { applySelectedAnimation, changeSelectedAnimation, type AnimationPatch } from '../../lib/animationActions'
import { useEditor } from '../../store/editor'
import type { Clip } from '../../lib/types'
import { NumberField } from './PropControls'
import { FieldRow, Select, Segmented, Disclosure, cx } from '../ui/controls'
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
      {mode !== 'solid' && colors.length > 2 && <button type="button" data-text-palette-remove title="Убрать последний цвет" onClick={()=>set(colors.slice(0,-1))} className="rounded p-1 text-muted hover:bg-hover hover:text-fg"><TbMinus size={12} /></button>}
      {mode !== 'solid' && colors.length < 5 && <button type="button" data-text-palette-add title="Добавить цвет" onClick={()=>set([...colors, DEFAULT_COLORS[colors.length % 3]])} className="rounded p-1 text-muted hover:bg-hover hover:text-fg"><TbPlus size={12} /></button>}
    </div>}
  </div>
}

function AnimationCard({ clip, edge }: { clip: Clip; edge: AnimEdge }) {
  const fps = useEditor(s => s.project.fps) || 30
  const project = useEditor(s => s.project)
  const [library, setLibrary] = useState(false), anchor = useRef<HTMLButtonElement>(null)
  const a = clip[edge], preset = findAnimPreset(a?.preset)
  const [scope, setScope] = useState<AnimationScope>(clip.kind === 'text' && (!a || a.text) ? 'text' : 'layer')
  useEffect(() => { setScope(clip.kind === 'text' && (!a || a.text) ? 'text' : 'layer') }, [clip.kind, a?.preset, !!a?.text])
  const source = scope === 'text' ? TEXT_ANIM_PRESETS : layerPresets(clip, edge)
  const lengths = animFrames(clip, fps), frames = lengths[edge === 'enter' ? 0 : 1]
  const max = Math.max(0, Math.round(clip.duration * fps) - 1 - lengths[edge === 'enter' ? 1 : 0])
  const change = (patch: AnimationPatch) => changeSelectedAnimation(clip.id, edge, patch)
  const from = (key: keyof ClipAnim['from'], value: number) => change({ from: { [key]: value } })
  const fields = (rows: readonly (readonly [keyof ClipAnim['from'], string, number, string, number, number, number])[]) => rows.map(([key,label,mul,unit,min,max,step]) => a && <div key={key} data-anim-param={key} ><FieldRow label={label}><NumberField value={a.from[key] ?? ANIM_NEUTRAL[key]} mul={mul} unit={unit} digits={key==='blur'?1:0} min={min} max={max} step={step} onChange={v=>from(key,v)} /></FieldRow></div>)
  return <div data-animation={edge} className="rounded-lg bg-raised p-2.5 ring-1 ring-line">
    <div className="mb-2.5 flex items-center justify-between gap-2"><div className="min-w-0"><span className="text-[12px] font-medium text-fg">{edge==='enter'?'Появление':'Исчезновение'}</span>{a && <div data-anim-selected className="mt-0.5 truncate text-[11px] text-accent">{a.text ? 'Текст · ' : clip.kind === 'text' ? 'Слой · ' : ''}{preset?.name ?? 'Своя анимация'}</div>}</div>
      <button type="button" data-anim-none aria-pressed={!a} onClick={()=>applySelectedAnimation(clip.id,edge,null)} className={cx('rounded px-2 py-0.5 text-[11px]',a?'text-muted hover:bg-hover hover:text-fg':'bg-accent/15 text-accent')}>Нет</button>
    </div>
    {clip.kind === 'text' && <div data-anim-scopes className="mb-3 flex gap-1 rounded-lg bg-bg p-1 ring-1 ring-line" role="tablist" aria-label="Что анимировать">{([{id:'text',name:'Текст',count:TEXT_ANIM_PRESETS.length},{id:'layer',name:'Весь слой',count:layerPresets(clip,edge).length}] as const).map(v=><button key={v.id} type="button" role="tab" data-anim-scope={v.id} aria-selected={scope===v.id} onClick={()=>{useEditor.setState({animPreview:null});setScope(v.id);setLibrary(false)}} className={cx('flex h-7 flex-1 items-center justify-center gap-2 rounded-md text-[11px] transition-colors',scope===v.id?'bg-raised text-fg ring-1 ring-line-strong':'text-muted hover:text-fg')}><span>{v.name}</span><span className="font-mono text-[9px] text-dim">{v.count}</span></button>)}</div>}
    <div data-text-presets={scope==='text'?'':undefined} className="grid grid-cols-3 gap-1.5">{source.slice(0,6).map(p=><AnimationThumb key={p.id} clip={clip} edge={edge} preset={p} active={a?.preset===p.id} onClick={()=>applySelectedAnimation(clip.id,edge,p.id)} />)}</div>
    <button ref={anchor} type="button" data-anim-library-open aria-expanded={library} onMouseDown={e=>e.preventDefault()} onClick={()=>setLibrary(!library)} className="mt-2 flex h-7 w-full items-center gap-2 rounded-md bg-bg/60 px-2 text-[11px] text-muted ring-1 ring-line transition-colors hover:bg-hover hover:text-fg hover:ring-line-strong"><TbLayoutGrid size={12} /><span className="flex-1 text-left">{scope==='text'?'Все анимации текста':'Все анимации слоя'}</span><span className="font-mono text-[10px] text-dim">{source.length}</span><TbChevronDown size={12} /></button>
    {a && <div className="mt-3">
      <div data-anim-duration><FieldRow label="Длительность"><NumberField value={frames/fps} step={1/fps} min={max>0?1/fps:0} max={max/fps} digits={2} unit=" с" title={`${frames} кадр. · потяни указатель на клипе`} onChange={v=>change({frames:Math.round(v*fps)})} /></FieldRow></div>
      <FieldRow label={edge === 'enter' ? 'Откуда' : 'Куда'}><Select data-anim-origin-mode aria-label={edge === 'enter' ? 'Откуда' : 'Куда'} value={a.origin ? 'point' : 'preset'} onChange={e=>change({origin:e.target.value === 'point' ? {x:project.width/2,y:project.height/2} : undefined})} className="w-[150px]"><option value="preset">Как в пресете</option><option value="point">Из точки</option></Select></FieldRow>
      {a.origin && <div data-anim-origin-fields>
        <FieldRow label="Точка"><div className="flex items-center gap-1">{(['x','y'] as const).map(axis=><div key={axis} data-anim-origin-axis={axis} className="flex items-center gap-1"><span className="text-[10px] uppercase text-dim">{axis}</span><NumberField value={a.origin![axis]} step={1} digits={1} onChange={v=>change({origin:{[axis]:v}})} /></div>)}</div></FieldRow>
        <div data-anim-bend><FieldRow label="Изгиб"><NumberField value={a.bend ?? 0} mul={100} min={-1} max={1} step={0.01} digits={0} unit="%" onChange={bend=>change({bend})} /></FieldRow></div>
        <div className="mb-2 text-[10px] text-dim">Тяни точку на холсте</div>
      </div>}
      {a.text && <div data-text-settings className="mt-2.5 space-y-2 border-t border-line pt-2.5">
        <FieldRow label="Единица"><div className="w-[170px]"><Segmented value={a.text.unit} options={[{value:'char',label:'Буква'},{value:'word',label:'Слово'},{value:'line',label:'Строка'}]} onChange={unit=>change({text:{unit:unit as NonNullable<ClipAnim['text']>['unit']}})} /></div></FieldRow>
        {edge === 'enter' && clip.kind === 'text' && clip.words?.length && a.text.unit === 'word' && <>
          <FieldRow label="Время слов"><Select data-text-timing value={a.text.timing ?? 'even'} onChange={e=>change({text:{timing:e.target.value === 'speech' ? 'speech' : undefined}})} className="w-[150px]"><option value="even">Ровно</option><option value="speech">По речи</option></Select></FieldRow>
          {a.text.timing === 'speech' && <FieldRow label="На слово"><NumberField value={a.text.wordDuration ?? 0.15} min={0.01} max={1} step={0.01} digits={2} unit=" с" onChange={wordDuration=>change({text:{wordDuration}})} /></FieldRow>}
        </>}
        <FieldRow label="Порядок"><Select data-text-order aria-label="Порядок текста" value={a.text.order} onChange={e=>change({text:{order:e.target.value as NonNullable<ClipAnim['text']>['order']}})} className="w-[150px]"><option value="start">С начала</option><option value="end">С конца</option><option value="center">Из центра</option><option value="edges">С краёв</option><option value="random">Случайно</option></Select></FieldRow>
        <div data-text-overlap><FieldRow label="Нахлёст"><NumberField value={a.text.overlap} mul={100} min={0} max={1} step={0.01} digits={0} unit="%" onChange={overlap=>change({text:{overlap}})} /></FieldRow></div>
        <FieldRow label="Рисунок"><Select data-text-pattern aria-label="Рисунок движения" value={a.text.pattern??'uniform'} onChange={e=>change({text:{pattern:e.target.value==='uniform'?undefined:e.target.value as 'alternate'|'fan'|'scatter'}})} className="w-[150px]"><option value="uniform">Ровно</option><option value="alternate">Чередование</option><option value="fan">Веер</option><option value="scatter">Россыпь</option></Select></FieldRow>
        <FieldRow label="Шторка строки"><input data-text-clip type="checkbox" checked={a.text.clip} onChange={e=>change({text:{clip:e.target.checked}})} className="accent-accent" /></FieldRow>
        <TextColors a={a} change={change} />
      </div>}
      <AnimationTiming a={a} onChange={change} />
      <Disclosure title="Параметры" defaultOpen={false}>
        {a.preset==='slide' && <div className="my-1"><Segmented value={Math.abs(a.from.x)>=Math.abs(a.from.y)?(a.from.x<0?'left':'right'):(a.from.y<0?'up':'down')} options={[{value:'left',label:'←'},{value:'right',label:'→'},{value:'up',label:'↑'},{value:'down',label:'↓'}]} onChange={v=>{const d=Math.max(0.01,Math.abs(a.from.x),Math.abs(a.from.y));change({from:{x:v==='left'?-d:v==='right'?d:0,y:v==='up'?-d:v==='down'?d:0}})}} /></div>}
        {clip.kind === 'line' && drawsLine(a) && fields([['drawStart','Начало',100,'%',0,1,0.01],['drawEnd','Конец',100,'%',0,1,0.01]])}
        {fields([['opacity','Непрозрачность',100,'%',0,1,0.01],['x','Сдвиг X',100,'%',-4,4,0.01],['y','Сдвиг Y',100,'%',-4,4,0.01],['scale','Масштаб',100,'%',0.001,10,0.01],['rotate','Поворот Z',1,'°',-3600,3600,1],['blur','Размытие',1,'',0,500,0.5]])}
        {a.text && <Disclosure title="Объём и форма" defaultOpen={!!a.from.rotateX || !!a.from.rotateY || !!a.from.skew}>{fields([['rotateX','Переворот X',1,'°',-3600,3600,1],['rotateY','Переворот Y',1,'°',-3600,3600,1],['skew','Наклон',1,'°',-80,80,1],['scaleX','Ширина',100,'%',0.001,10,0.01],['scaleY','Высота',100,'%',0.001,10,0.01]])}</Disclosure>}
        {a.text && <Disclosure title="Цвет и глитч" defaultOpen={!!a.from.tint || !!a.from.glow || !!a.from.split || !!a.from.scramble || !!a.from.jitter}>{fields([['tint','Доля цвета',100,'%',0,1,0.01],['glow','Свечение',100,'%',0,4,0.01],['split','Расслоение',100,'%',0,2,0.01],['scramble','Перебор знаков',100,'%',0,1,0.01],['jitter','Рывки',100,'%',0,4,0.01]])}</Disclosure>}
        {!a.text && <Disclosure title="Объём и форма" defaultOpen={preset?.group==='3d' || !!a.from.z || !!a.from.rotateX || !!a.from.rotateY || (a.from.scaleX??1)!==1 || (a.from.scaleY??1)!==1}>
          {fields([['z','Глубина Z',100,'%',-4,4,0.01],['rotateX','Поворот X',1,'°',-3600,3600,1],['rotateY','Поворот Y',1,'°',-3600,3600,1],['scaleX','Ширина',100,'%',0.001,10,0.01],['scaleY','Высота',100,'%',0.001,10,0.01]])}
        </Disclosure>}
        {!a.text && <Disclosure title="Пластичность" defaultOpen={preset?.group==='jelly' || !!a.from.squash || !!a.from.sway || !!a.from.twist || !!a.from.liquid}>
          {fields([['squash','Сжатие',100,'%',-1,1,0.01],['sway','Изгиб',100,'%',-1.5,1.5,0.01],['twist','Закрутка',1,'°',-720,720,1],['liquid','Волны',100,'%',0,1.5,0.01]])}
        </Disclosure>}
      </Disclosure>
    </div>}
    {library && <AnimationLibrary key={scope} scope={scope} clip={clip} edge={edge} anchor={anchor} onClose={()=>setLibrary(false)} />}
  </div>
}

export function AnimationFields({ clip }: { clip: Clip }) {
  return <div className="space-y-3"><AnimationCard key={`${clip.id}:enter`} clip={clip} edge="enter" /><AnimationCard key={`${clip.id}:exit`} clip={clip} edge="exit" /></div>
}
