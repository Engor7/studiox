import { useEffect, useState } from 'react'
import { useEditor } from '../../store/editor'
import { alignCandidates, boxBounds } from '../../lib/align'
import { changeSelectionLayout, resizeSelected } from '../../lib/layout'
import { stageBoxes } from '../../lib/layerOverlay'
import type { LayoutKind } from '../../lib/types'
import { Button, FieldRow, Select } from '../ui/controls'
import { NumberField } from './PropControls'

export function SelectionLayoutPanel() {
  const clips = useEditor(s => s.clips)
  const selection = useEditor(s => s.selection)
  const time = useEditor(s => s.time)
  const options = useEditor(s => s.selectionLayout)
  const free = useEditor(s => s.space.mode !== 'frame')
  const [size, setSize] = useState({ width: 0, height: 0 })
  const candidates = alignCandidates(clips, selection, time)
  const active = selection.length === options.ids.length && selection.every(id => options.ids.includes(id))
  const kind = active ? options.kind : null
  useEffect(() => {
    let next = 0
    const frame = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => {
        const bounds = stageBoxes().filter(b => candidates.some(c => c.id === b.id)).map(boxBounds)
        setSize({ width: Math.max(0, ...bounds.map(b => b.x1 - b.x0)), height: Math.max(0, ...bounds.map(b => b.y1 - b.y0)) })
      })
    })
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(next) }
  }, [clips, selection, time])
  if (candidates.length < 2) return null
  return <div data-selection-layout="" className="space-y-1 border-b border-line px-4 py-3">
    <FieldRow label="Раскладка">
      <Select data-selection-layout-kind="" aria-label="Раскладка выделения" className="w-[160px]" value={kind ?? ''} disabled={free}
        onChange={e => void changeSelectionLayout({ kind: (e.target.value || null) as LayoutKind | null })}>
        <option value="">Свободно</option><option value="row">Ряд</option><option value="column">Колонка</option><option value="grid">Сетка</option>
      </Select>
    </FieldRow>
    <FieldRow label={kind === 'grid' ? 'Между столбцами' : 'Отступ'}>
      <span data-selection-layout-gap=""><NumberField value={options.gap} step={1} digits={1} min={-2000} max={4000} disabled={free}
        onChange={gap => void changeSelectionLayout({ gap })} /></span>
    </FieldRow>
    {kind === 'grid' && <>
      <FieldRow label="Между рядами"><span data-selection-layout-gap-y=""><NumberField value={options.gapY} step={1} digits={1} min={-2000} max={4000} disabled={free}
        onChange={gapY => void changeSelectionLayout({ gapY })} /></span></FieldRow>
      <FieldRow label="Столбцов"><span data-selection-layout-cols=""><NumberField value={options.cols} step={1} digits={0} min={1} max={50} disabled={free}
        onChange={cols => void changeSelectionLayout({ cols: Math.round(cols) })} /></span></FieldRow>
    </>}
    <FieldRow label="Размер элементов">
      <span className="text-[10px] text-dim">Ш</span><span data-selection-layout-width=""><NumberField value={size.width} step={1} digits={1} min={1} disabled={free || !size.width}
        title="Максимальная ширина · ввод задаёт ширину каждому с сохранением пропорций" onChange={value => void resizeSelected('width', value)} /></span>
      <span className="ml-1 text-[10px] text-dim">В</span><span data-selection-layout-height=""><NumberField value={size.height} step={1} digits={1} min={1} disabled={free || !size.height}
        title="Максимальная высота · ввод задаёт высоту каждому с сохранением пропорций" onChange={value => void resizeSelected('height', value)} /></span>
    </FieldRow>
    <Button data-selection-layout-fit="" disabled={free || !size.width} className="w-full !py-1.5 !text-[11.5px]" title="Одинаковая ширина по самому широкому элементу · пропорции сохраняются"
      onClick={() => void resizeSelected('width')}>Один размер</Button>
  </div>
}
