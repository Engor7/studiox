/// Шесть быстрых кнопок, полная библиотека и независимые настройки подхода и завершения.
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Grid2X2 } from 'lucide-react'
import { ANIM_NEUTRAL, ANIM_PRESETS, TEXT_ANIM_PRESETS, animFrames, type AnimEdge, type ClipAnim } from '../../lib/enterExit'
import { applySelectedAnimation, changeSelectedAnimation, type AnimationPatch } from '../../lib/animationActions'
import { useEditor } from '../../store/editor'
import type { Clip } from '../../lib/types'
import { NumberField } from './PropControls'
import { Segmented, SubGroup, cx } from '../ui/controls'
import { AnimationThumb } from './AnimationThumb'
import { AnimationLibrary, type AnimationScope } from './AnimationLibrary'
import { AnimationTiming } from './AnimationTiming'

function AnimationCard({ clip, edge }: { clip: Clip; edge: AnimEdge }) {
  const fps = useEditor(s => s.project.fps) || 30
  const [library, setLibrary] = useState(false), anchor = useRef<HTMLButtonElement>(null)
  const a = clip[edge], preset = [...TEXT_ANIM_PRESETS, ...ANIM_PRESETS].find(p => p.id === a?.preset)
  const [scope, setScope] = useState<AnimationScope>(clip.kind === 'text' && (!a || a.text) ? 'text' : 'layer')
  useEffect(() => { setScope(clip.kind === 'text' && (!a || a.text) ? 'text' : 'layer') }, [clip.kind, a?.preset, !!a?.text])
  const source = scope === 'text' ? TEXT_ANIM_PRESETS : ANIM_PRESETS
  const lengths = animFrames(clip, fps), frames = lengths[edge === 'enter' ? 0 : 1]
  const max = Math.max(0, Math.round(clip.duration * fps) - 1 - lengths[edge === 'enter' ? 1 : 0])
  const change = (patch: AnimationPatch) => changeSelectedAnimation(clip.id, edge, patch)
  const from = (key: keyof ClipAnim['from'], value: number) => change({ from: { [key]: value } })
  const fields = (rows: readonly (readonly [keyof ClipAnim['from'], string, number, string, number, number, number])[]) => rows.map(([key,label,mul,unit,min,max,step]) => a && <div key={key} data-anim-param={key} className="flex h-7 items-center justify-between gap-1 text-[11px] text-muted"><span>{label}</span><NumberField value={a.from[key] ?? ANIM_NEUTRAL[key]} mul={mul} unit={unit} digits={key==='blur'?1:0} min={min} max={max} step={step} onChange={v=>from(key,v)} /></div>)
  return <div data-animation={edge} className="rounded-lg bg-raised p-2.5 ring-1 ring-line">
    <div className="mb-2.5 flex items-center justify-between gap-2"><div className="min-w-0"><span className="text-[12px] font-medium text-fg">{edge==='enter'?'Появление':'Исчезновение'}</span>{a && <div data-anim-selected className="mt-0.5 truncate text-[11px] text-accent">{a.text ? 'Текст · ' : clip.kind === 'text' ? 'Слой · ' : ''}{preset?.name ?? 'Своя анимация'}</div>}</div>
      <button type="button" data-anim-none aria-pressed={!a} onClick={()=>applySelectedAnimation(clip.id,edge,null)} className={cx('rounded px-2 py-0.5 text-[11px]',a?'text-muted hover:bg-hover hover:text-fg':'bg-accent/15 text-accent')}>Нет</button>
    </div>
    {clip.kind === 'text' && <div data-anim-scopes className="mb-3 flex gap-1 rounded-lg bg-bg p-1 ring-1 ring-line" role="tablist" aria-label="Что анимировать">{([{id:'text',name:'Текст',count:TEXT_ANIM_PRESETS.length},{id:'layer',name:'Весь слой',count:ANIM_PRESETS.length}] as const).map(v=><button key={v.id} type="button" role="tab" data-anim-scope={v.id} aria-selected={scope===v.id} onClick={()=>{useEditor.setState({animPreview:null});setScope(v.id);setLibrary(false)}} className={cx('flex h-7 flex-1 items-center justify-center gap-2 rounded-md text-[11px] transition-colors',scope===v.id?'bg-raised text-fg ring-1 ring-line-strong':'text-muted hover:text-fg')}><span>{v.name}</span><span className="font-mono text-[9px] text-dim">{v.count}</span></button>)}</div>}
    <div data-text-presets={scope==='text'?'':undefined} className="grid grid-cols-3 gap-1.5">{source.slice(0,6).map(p=><AnimationThumb key={p.id} clip={clip} edge={edge} preset={p} active={a?.preset===p.id} onClick={()=>applySelectedAnimation(clip.id,edge,p.id)} />)}</div>
    <button ref={anchor} type="button" data-anim-library-open aria-expanded={library} onMouseDown={e=>e.preventDefault()} onClick={()=>setLibrary(!library)} className="mt-2 flex h-7 w-full items-center gap-2 rounded-md bg-bg/60 px-2 text-[11px] text-muted ring-1 ring-line transition-colors hover:bg-hover hover:text-fg hover:ring-line-strong"><Grid2X2 size={12} /><span className="flex-1 text-left">{scope==='text'?'Все анимации текста':'Все анимации слоя'}</span><span className="font-mono text-[10px] text-dim">{source.length}</span><ChevronDown size={12} /></button>
    {a && <div className="mt-3">
      <div data-anim-duration className="flex items-center justify-between gap-2 text-[11.5px]"><span>Длительность</span><NumberField value={frames/fps} step={1/fps} min={max>0?1/fps:0} max={max/fps} digits={2} unit=" с" title={`${frames} кадр. · потяни указатель на клипе`} onChange={v=>change({frames:Math.round(v*fps)})} /></div>
      {a.text && <div data-text-settings className="mt-2.5 space-y-2 border-t border-line pt-2.5">
        <div className="flex items-center justify-between gap-2 text-[11px]"><span>Единица</span><div className="w-[190px]"><Segmented value={a.text.unit} options={[{value:'char',label:'Буква'},{value:'word',label:'Слово'},{value:'line',label:'Строка'}]} onChange={unit=>change({text:{unit:unit as NonNullable<ClipAnim['text']>['unit']}})} /></div></div>
        <div className="flex items-center justify-between gap-2 text-[11px]"><span>Порядок</span><select data-text-order aria-label="Порядок текста" value={a.text.order} onChange={e=>change({text:{order:e.target.value as NonNullable<ClipAnim['text']>['order']}})} className="h-6 w-[150px] rounded bg-bg px-1.5 text-[11px] ring-1 ring-line outline-none"><option value="start">С начала</option><option value="end">С конца</option><option value="center">Из центра</option><option value="random">Случайно</option></select></div>
        <div data-text-overlap className="flex h-6 items-center justify-between text-[11px]"><span>Нахлёст</span><NumberField value={a.text.overlap} mul={100} min={0} max={1} step={0.01} digits={0} unit="%" onChange={overlap=>change({text:{overlap}})} /></div>
        <div className="flex items-center justify-between gap-2 text-[11px]"><span>Рисунок</span><select data-text-pattern aria-label="Рисунок движения" value={a.text.pattern??'uniform'} onChange={e=>change({text:{pattern:e.target.value==='uniform'?undefined:e.target.value as 'alternate'|'fan'|'scatter'}})} className="h-6 w-[150px] rounded bg-bg px-1.5 text-[11px] ring-1 ring-line outline-none"><option value="uniform">Ровно</option><option value="alternate">Чередование</option><option value="fan">Веер</option><option value="scatter">Россыпь</option></select></div>
        <label className="flex items-center justify-between text-[11px] text-muted">Шторка строки<input data-text-clip type="checkbox" checked={a.text.clip} onChange={e=>change({text:{clip:e.target.checked}})} className="accent-accent" /></label>
      </div>}
      <AnimationTiming a={a} onChange={change} />
      <SubGroup title="Параметры" defaultOpen={false}>
        {a.preset==='slide' && <div className="my-1"><Segmented value={Math.abs(a.from.x)>=Math.abs(a.from.y)?(a.from.x<0?'left':'right'):(a.from.y<0?'up':'down')} options={[{value:'left',label:'←'},{value:'right',label:'→'},{value:'up',label:'↑'},{value:'down',label:'↓'}]} onChange={v=>{const d=Math.max(0.01,Math.abs(a.from.x),Math.abs(a.from.y));change({from:{x:v==='left'?-d:v==='right'?d:0,y:v==='up'?-d:v==='down'?d:0}})}} /></div>}
        {fields([['opacity','Непрозрачность',100,'%',0,1,0.01],['x','Сдвиг X',100,'%',-4,4,0.01],['y','Сдвиг Y',100,'%',-4,4,0.01],['scale','Масштаб',100,'%',0.001,10,0.01],['rotate','Поворот Z',1,'°',-3600,3600,1],['blur','Размытие',1,'',0,500,0.5]])}
        {a.text && <SubGroup title="Форма" defaultOpen={false}>{fields([['scaleX','Ширина',100,'%',0.001,10,0.01],['scaleY','Высота',100,'%',0.001,10,0.01]])}</SubGroup>}
        {!a.text && <SubGroup title="Объём и форма" defaultOpen={preset?.group==='3d' || !!a.from.z || !!a.from.rotateX || !!a.from.rotateY || (a.from.scaleX??1)!==1 || (a.from.scaleY??1)!==1}>
          {fields([['z','Глубина Z',100,'%',-4,4,0.01],['rotateX','Поворот X',1,'°',-3600,3600,1],['rotateY','Поворот Y',1,'°',-3600,3600,1],['scaleX','Ширина',100,'%',0.001,10,0.01],['scaleY','Высота',100,'%',0.001,10,0.01]])}
        </SubGroup>}
      </SubGroup>
    </div>}
    {library && <AnimationLibrary key={scope} scope={scope} clip={clip} edge={edge} anchor={anchor} onClose={()=>setLibrary(false)} />}
  </div>
}

export function AnimationFields({ clip }: { clip: Clip }) {
  return <div className="space-y-3"><AnimationCard key={`${clip.id}:enter`} clip={clip} edge="enter" /><AnimationCard key={`${clip.id}:exit`} clip={clip} edge="exit" /></div>
}
