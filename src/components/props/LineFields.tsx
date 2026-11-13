/// Раздел «Линия»: толщина, цвет, видимая часть, концы и свёрнутая волна. Строки — из реестра, с теми же секундомерами.
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { isDynamic } from '../../lib/behaviors'
import { patchSelectedClips } from '../../lib/selectionActions'
import type { LineClip } from '../../lib/types'
import { PropLine } from './PropControls'
import { PaintFields } from './PaintFields'
import { Disclosure, FieldRow, Select } from '../ui/controls'

const WAVE = ['waveAmp', 'waveLength', 'waveSpeed', 'waveEase']

export function LineFields({ clip }: { clip: LineClip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const rows = (paths: string[]) => paths.map((path) => <div key={path} className="h-[28px]"><PropLine clipId={clip.id} path={path} variant="inspector" /></div>)
  const waving = clip.props.waveAmp?.v !== 0 || WAVE.some((path) => isDynamic(clip.props[path]))
  return (
    <div data-line-fields="" className="min-w-0">
      {rows(['strokeWidth', 'widthStart', 'widthEnd'])}
      <PaintFields clip={clip} />
      {rows(['strokeStart', 'strokeEnd', 'strokeOffset'])}
      <FieldRow property label="Концы">
        <Select data-line-cap="" aria-label="Концы линии" value={clip.cap} disabled={locked} onChange={(e) => patchSelectedClips(clip.id, (c) => c.kind === 'line' ? { cap: e.target.value } as Partial<LineClip> : null)} className="w-[124px]">
          <option value="round">Скруглённые</option><option value="flat">Плоские</option>
        </Select>
      </FieldRow>
      <Disclosure title="Волна" defaultOpen={waving}>{rows(WAVE)}</Disclosure>
    </div>
  )
}
