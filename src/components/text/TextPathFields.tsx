/// Формы строки и их главные параметры рядом с текстом; тонкая настройка свёрнута.
import { bindTextLine, drawTextPath, ringSubject, runTextPath, setRingBehind, setTextPath } from '../../lib/textPathActions'
import { useEditor } from '../../store/editor'
import { patchSelectedClips } from '../../lib/selectionActions'
import type { TextClip } from '../../lib/types'
import { PropLine } from '../props/PropControls'
import { Disclosure, FieldRow, Segmented, Select, Toggle } from '../ui/controls'
import { Crosshair, PenTool, Spline } from 'lucide-react'

const icons = { none: 'M2 12h22', arc: 'M2 17Q13 0 24 17', circle: 'M13 2a10 10 0 1 1-.01 0', wave: 'M1 12Q7 0 13 12T25 12' }
export function TextPathFields({ clip }: { clip: TextClip }) {
  const clips = useEditor(s => s.clips)
  const kind = clip.textPath ?? 'none'
  const set = (patch: Partial<TextClip>) => patchSelectedClips(clip.id, c => c.kind === 'text' ? patch : null)
  const prop = (path: string) => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />
  return <div data-text-path={kind}>
    <FieldRow label="Линия">
      <Segmented value={kind} size="sm" onChange={v => setTextPath(clip.id, v)} options={([
        ['none', 'Прямо'], ['arc', 'Дуга'], ['circle', 'Круг'], ['wave', 'Волна'],
      ] as const).map(([value, title]) => ({ value, title, label: <svg width="26" height="20" viewBox="0 0 26 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d={icons[value]} /></svg> }))} />
    </FieldRow>
    <div className="flex justify-end gap-1 pb-1">
      <button type="button" data-text-path-own="" title="Своя" aria-pressed={kind === 'own'} className="flex h-6 items-center gap-1 rounded px-2 text-[11px] text-muted hover:bg-hover aria-pressed:bg-hover aria-pressed:text-fg" onClick={() => setTextPath(clip.id, 'own')}><Spline size={12} />Своя</button>
      <button type="button" data-text-path-layer="" title="По слою" aria-pressed={kind === 'layer'} className="flex h-6 items-center gap-1 rounded px-2 text-[11px] text-muted hover:bg-hover aria-pressed:bg-hover aria-pressed:text-fg" onClick={() => setTextPath(clip.id, 'layer')}>По слою</button>
      <button type="button" data-text-path-ring="" title="Кольцо 3D" aria-pressed={kind === 'ring'} className="h-6 rounded px-2 text-[11px] text-muted hover:bg-hover aria-pressed:bg-hover aria-pressed:text-fg" onClick={() => setTextPath(clip.id, 'ring')}>Кольцо 3D</button>
    </div>
    {kind === 'own' && <>
      {prop('tpPath')}
      <Toggle row label="Буквы прямо" checked={clip.pathUpright} onChange={pathUpright => set({ pathUpright })} />
      <div className="flex justify-end gap-1">
        <button type="button" data-text-path-edit="" className="h-7 px-2 text-[11px] text-muted hover:text-fg" onClick={() => useEditor.setState({ textCurveTool: { clipId: clip.id, mode: 'edit' } })}>Править точки</button>
        <button type="button" data-text-path-pen="" className="flex h-7 items-center gap-1 px-2 text-[11px] text-muted hover:text-fg" onClick={() => drawTextPath(clip.id)}><PenTool size={12} />Нарисовать</button>
      </div>
    </>}
    {kind === 'layer' && <FieldRow label="Слой-линия">
      <Select data-text-path-source="" aria-label="Слой-линия" className="w-[140px]" value={clip.pathLine ?? ''} onChange={e => bindTextLine(clip.id, e.target.value || null)}>
        <option value="">Выбрать…</option>{clips.filter(c => c.kind === 'line').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <button type="button" data-text-path-pick="" title="Выбрать линию на холсте" className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg" onClick={() => useEditor.setState({ textCurveTool: { clipId: clip.id, mode: 'pick' } })}><Crosshair size={13} /></button>
    </FieldRow>}
    {kind === 'arc' && prop('tpBend')}
    {kind === 'circle' && <>
      {prop('tpRadius')}{prop('tpStart')}
      <Toggle row label="По всему кругу" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
      <FieldRow label="Буквы"><Segmented size="sm" value={clip.pathInside ? 'inside' : 'outside'} onChange={v => set({ pathInside: v === 'inside' })} options={[{ value: 'outside', label: 'Снаружи' }, { value: 'inside', label: 'Внутри' }]} /></FieldRow>
    </>}
    {kind === 'wave' && <>
      {['tpHeight', 'tpWavelength', 'tpSpeed'].map(prop)}
      <Toggle row label="Буквы прямо" checked={clip.pathUpright} onChange={pathUpright => set({ pathUpright })} />
    </>}
    {kind === 'ring' && <div data-text-ring="">
      {['tpRadius', 'tpTilt', 'tpSpin', 'tpRotation'].map(prop)}
      <Toggle row label="По всему кругу" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
      <FieldRow label="Задняя половина"><Select data-ring-back="" aria-label="Задняя половина" className="w-[140px]" value={clip.ringBack} onChange={e => set({ ringBack: e.target.value as TextClip['ringBack'] })}><option value="dim">Тусклее</option><option value="show">Как есть</option><option value="hide">Скрыть</option></Select></FieldRow>
      {clip.ringBack === 'dim' && prop('tpBackOpacity')}
      <div title={ringSubject(clip, clips) ? undefined : 'Сначала вырежи объект у видео'}><Toggle row label="Позади объекта" checked={!!clip.ringBehind} disabled={!ringSubject(clip, clips)} onChange={v => setRingBehind(clip.id, v)} /></div>
    </div>}
    {(kind === 'own' || kind === 'layer') && <button type="button" data-text-path-run="" className="my-1 ml-auto block h-7 rounded bg-hover px-3 text-xs text-fg hover:bg-line" onClick={() => runTextPath(clip.id)}>Бегущая строка</button>}
    {kind !== 'none' && <Disclosure title="По линии" defaultOpen={false}>
      {prop('tpShift')}
      {(kind === 'own' || kind === 'layer') && <>
        <Toggle row label="Растянуть по линии" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
        <FieldRow label="За концами"><Select data-text-path-ends="" aria-label="За концами" className="w-[158px]" value={clip.pathEnds} onChange={e => set({ pathEnds: e.target.value as TextClip['pathEnds'] })}><option value="hide">Скрыть</option><option value="extend">Продолжать прямо</option></Select></FieldRow>
      </>}
      {kind === 'arc' && <>
        <Toggle row label="Растянуть по линии" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
        {clip.pathFit && prop('tpLength')}
      </>}
    </Disclosure>}
  </div>
}
