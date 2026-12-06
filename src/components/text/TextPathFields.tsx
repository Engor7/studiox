/// Одна форма строки, её геометрия и два независимых раскрытия: расположение и движение.
import { bindTextLine, drawTextPath, runTextPath, setTextPath, setTextRunEnd, stopTextPath, textRunDuration } from '../../lib/textPathActions'
import { useEditor } from '../../store/editor'
import { patchSelectedClips } from '../../lib/selectionActions'
import { effectiveLocked } from '../../lib/tree'
import type { TextClip } from '../../lib/types'
import { ringSubject } from '../../render/textRing'
import { textCurve3 } from '../../lib/textCurve'
import { NumberField, PropLine } from '../props/PropControls'
import { Disclosure, FieldRow, Select, Toggle } from '../ui/controls'
import { TbCurrentLocation, TbVectorBezier, TbVectorSpline } from '../ui/icons'

const FORMS = [['none', 'Прямая'], ['arc', 'Дуга'], ['circle', 'Круг'], ['wave', 'Волна'], ['own', 'Своя линия'], ['layer', 'Текст по линии'], ['ring', 'Кольцо 3D']] as const

export function TextPathFields({ clip }: { clip: TextClip }) {
  const clips = useEditor(s => s.clips), fps = useEditor(s => s.project.fps), time = useEditor(s => s.time), project = useEditor(s => s.project)
  const kind = clip.textPath ?? 'none', locked = effectiveLocked(clips, clip)
  const subject = kind === 'ring' ? ringSubject(clip, clips, c => !c.hidden && c.start < clip.start + clip.duration && c.start + c.duration > clip.start) : null
  const set = (patch: Partial<TextClip>) => patchSelectedClips(clip.id, c => c.kind === 'text' ? patch : null)
  const prop = (path: string, label?: string) => <PropLine key={path} clipId={clip.id} path={path} label={label} variant="inspector" />
  const curve = kind === 'own' || kind === 'layer'
  const path = clip.props.tpPath
  const ready = kind === 'own' ? (path?.v as number[])?.length >= 12 || path?.keys.some(k => (k.v as number[]).length >= 12) : kind === 'layer' && !!clip.pathLine
  const moving = (clip.props.tpShift?.keys.length ?? 0) > 1
  // Линия в пространстве: буквы стоят на ней в 3D, вырез рядом закрывает то, что за ним
  const deep = kind === 'layer' && !!textCurve3(clip, time, fps, clips, project)
  const deepSubject = deep ? ringSubject(clip, clips, c => !c.hidden && c.start < clip.start + clip.duration && c.start + c.duration > clip.start) : null
  return <fieldset data-text-path={kind} disabled={locked} className="min-w-0 border-t border-line pt-2">
    <FieldRow label="Форма строки">
      <Select data-text-path-kind="" aria-label="Форма строки" value={kind} className="w-[168px]" onChange={e => setTextPath(clip.id, e.target.value as TextClip['textPath'])}>
        {FORMS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
    </FieldRow>
    {kind !== 'none' && <div key={kind} data-text-path-settings={kind} className="mt-2 min-w-0 space-y-1">
      {kind === 'layer' && <FieldRow label="Линия">
        <Select data-text-path-source="" aria-label="Линия для текста" className="w-[140px]" value={clip.pathLine ?? ''} onChange={e => bindTextLine(clip.id, e.target.value || null)}>
          <option value="">Выбрать…</option>{clips.filter(c => c.kind === 'line').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <button type="button" data-text-path-pick="" title="Выбрать линию на холсте" disabled={!clips.some(c => c.kind === 'line')} className="flex h-6 w-6 items-center justify-center rounded text-muted enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30" onClick={() => useEditor.setState({ textCurveTool: { clipId: clip.id, mode: 'pick' } })}><TbCurrentLocation size={13} /></button>
      </FieldRow>}
      {kind === 'own' && <>
        <div className="flex gap-1 pb-1">
          <button type="button" data-text-path-pen="" className="flex h-7 flex-1 items-center justify-center gap-1 rounded bg-raised px-2 text-[11px] text-fg ring-1 ring-line hover:bg-hover" onClick={() => drawTextPath(clip.id)}><TbVectorBezier size={12} />Нарисовать линию</button>
          <button type="button" data-text-path-edit="" disabled={!ready} className="flex h-7 items-center gap-1 rounded px-2 text-[11px] text-muted enabled:hover:bg-hover disabled:opacity-30" onClick={() => useEditor.setState({ textCurveTool: { clipId: clip.id, mode: 'edit' }, lineEdit: null })}><TbVectorSpline size={12} />Точки</button>
        </div>
      </>}
      {kind === 'arc' && prop('tpBend')}
      {(kind === 'circle' || kind === 'ring') && prop('tpRadius')}
      {kind === 'wave' && <>{prop('tpHeight')}{prop('tpWavelength')}</>}
      {kind === 'ring' && prop('tpTilt')}
      <FieldRow label="Линия проходит"><Select data-text-path-anchor="" aria-label="Привязка букв к линии" className="w-[168px]" value={clip.pathAnchor} onChange={e => set({ pathAnchor: e.target.value as TextClip['pathAnchor'] })}><option value="baseline">По основанию</option><option value="center">По центру</option><option value="top">По верху</option><option value="bottom">По низу</option></Select></FieldRow>
      <FieldRow label="Ориентация"><Select data-text-path-orient="" aria-label="Ориентация букв" className="w-[168px]" value={clip.pathReverse ? 'reverse' : clip.pathUpright ? 'upright' : 'tangent'} onChange={e => set({ pathUpright: e.target.value === 'upright', pathReverse: e.target.value === 'reverse' })}><option value="tangent">Вдоль линии</option>{kind !== 'ring' && <option value="upright">{deep ? 'Стоят прямо' : 'Вертикально'}</option>}<option value="reverse">Наоборот</option></Select></FieldRow>
      {deep && <p data-text-deep="" className="pb-1 text-[10.5px] leading-snug text-dim">{`Линия в пространстве: буквы стоят на ней в 3D.${deepSubject ? ` Вырезанный объект «${deepSubject.name}» закрывает буквы за ним.` : ''}`}</p>}
      {curve && <button type="button" data-text-path-run="" disabled={!ready} className="my-2 flex h-7 w-full items-center justify-center rounded bg-raised px-2 text-[11px] text-fg ring-1 ring-line enabled:hover:bg-hover disabled:opacity-30" onClick={() => moving ? stopTextPath(clip.id) : runTextPath(clip.id)}>{moving ? 'Убрать движение' : 'Запустить по линии'}</button>}
      <Disclosure title="Расположение" defaultOpen={false}>
        {prop('tpOffset')}
        {kind === 'layer' && prop('tpTwist')}
        {kind === 'circle' && <>
          {prop('tpStart', 'Начальный угол')}
          <Toggle row label="По всему кругу" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
          <FieldRow label="Сторона"><Select data-text-path-side="" aria-label="Сторона круга" className="w-[140px]" value={clip.pathInside ? 'inside' : 'outside'} onChange={e => set({ pathInside: e.target.value === 'inside' })}><option value="outside">Снаружи</option><option value="inside">Внутри</option></Select></FieldRow>
        </>}
        {kind === 'arc' && <>
          <Toggle row label="Задать длину дуги" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
          {clip.pathFit && prop('tpLength')}
        </>}
        {curve && <>
          {kind === 'own' && prop('tpPath', 'Форма линии')}
          <Toggle row label="Растянуть по линии" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
          {kind === 'own' && <Toggle row label="Замкнуть линию" checked={clip.pathClosed} onChange={pathClosed => set({ pathClosed })} />}
          {!moving && <FieldRow label="За концами"><Select data-text-path-ends="" aria-label="Текст за концами линии" className="w-[158px]" value={clip.pathEnds} onChange={e => set({ pathEnds: e.target.value as TextClip['pathEnds'] })}><option value="hide">Скрывать</option><option value="extend">Продолжать прямо</option></Select></FieldRow>}
        </>}
        {kind === 'ring' && <>{prop('tpRotation')}<Toggle row label="По всему кругу" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} /></>}
      </Disclosure>
      <Disclosure key={moving ? 'moving' : 'still'} title="Движение" defaultOpen={moving}>
        {curve && <>
          <FieldRow label="Завершение"><Select data-text-run-end="" aria-label="Завершение движения текста" className="w-[168px]" value={clip.pathRunEnd ?? 'exit'} onChange={e => setTextRunEnd(clip.id, e.target.value as TextClip['pathRunEnd'])}><option value="stop">Остановиться</option><option value="exit">Скрыться в конце</option><option value="fly">Улететь и скрыться</option></Select></FieldRow>
          {moving && <FieldRow label="Длительность"><span data-text-run-duration=""><NumberField value={textRunDuration(clip, fps)} min={1 / fps} max={clip.duration} step={1 / fps} digits={2} unit="с" onChange={value => runTextPath(clip.id, value)} /></span></FieldRow>}
        </>}
        {prop('tpShift', 'Позиция на линии')}
        {kind === 'wave' && prop('tpSpeed', 'Скорость волны')}
        {kind === 'ring' && prop('tpSpin', 'Скорость вращения')}
      </Disclosure>
      {kind === 'ring' && <div data-text-ring=""><Disclosure title="Глубина и перекрытие" defaultOpen={false}>
        <FieldRow label="Задняя половина"><Select data-ring-back="" aria-label="Задняя половина" className="w-[140px]" value={clip.ringBack} onChange={e => set({ ringBack: e.target.value as TextClip['ringBack'] })}><option value="dim">Тусклее</option><option value="show">Как есть</option><option value="hide">Скрыть</option></Select></FieldRow>
        {clip.ringBack === 'dim' && prop('tpBackOpacity')}
        <p data-ring-subject="" className="text-[10.5px] leading-snug text-dim">{subject ? `Вырезанный объект «${subject.name}» закрывает буквы, которые за ним по глубине. Порядок слоёв не важен.` : 'Вырежи объект у видео или фото — кольцо пойдёт вокруг него: задние буквы скроются за ним.'}</p>
      </Disclosure></div>}
    </div>}
  </fieldset>
}
