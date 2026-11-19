/// Формы строки и их главные параметры рядом с текстом; тонкая настройка свёрнута.
import { setTextPath } from '../../lib/textPathActions'
import { patchSelectedClips } from '../../lib/selectionActions'
import type { TextClip } from '../../lib/types'
import { PropLine } from '../props/PropControls'
import { Disclosure, FieldRow, Segmented, Toggle } from '../ui/controls'

const icons = { none: 'M2 12h22', arc: 'M2 17Q13 0 24 17', circle: 'M13 2a10 10 0 1 1-.01 0', wave: 'M1 12Q7 0 13 12T25 12' }
export function TextPathFields({ clip }: { clip: TextClip }) {
  const kind = clip.textPath ?? 'none'
  const set = (patch: Partial<TextClip>) => patchSelectedClips(clip.id, c => c.kind === 'text' ? patch : null)
  const prop = (path: string) => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />
  return <div data-text-path={kind}>
    <FieldRow label="Линия">
      <Segmented value={kind} size="sm" onChange={v => setTextPath(clip.id, v)} options={([
        ['none', 'Прямо'], ['arc', 'Дуга'], ['circle', 'Круг'], ['wave', 'Волна'],
      ] as const).map(([value, title]) => ({ value, title, label: <svg width="26" height="20" viewBox="0 0 26 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d={icons[value]} /></svg> }))} />
    </FieldRow>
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
    {kind !== 'none' && <Disclosure title="По линии" defaultOpen={false}>
      {prop('tpShift')}
      {kind === 'arc' && <>
        <Toggle row label="Растянуть по линии" checked={clip.pathFit} onChange={pathFit => set({ pathFit })} />
        {clip.pathFit && prop('tpLength')}
      </>}
    </Disclosure>}
  </div>
}
