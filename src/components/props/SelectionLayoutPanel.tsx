/// Панель выделения без папки: отступы раскладки, выравнивание в строке, «Один размер» и размер всего выделенного.
import { useEffect, useState, type ReactNode } from 'react'
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Link2, Unlink2 } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { alignCandidates, boxBounds, unionBounds, type Bounds } from '../../lib/align'
import { activeLayout, changeSelectionLayout, resizeSelectionBox, sameSize, type SameSize } from '../../lib/layoutActions'
import { stageBoxes } from '../../lib/layerOverlay'
import type { ArrangeAlign } from '../../lib/layout'
import { FieldRow, Segmented } from '../ui/controls'
import { NumberField } from './PropControls'

const SAME: [SameSize, string, string][] = [
  ['width', 'Ширина', 'Одна ширина у всех — средняя · пропорции сохраняются'],
  ['height', 'Высота', 'Одна высота у всех — средняя · пропорции сохраняются'],
  ['fit', 'В ячейку', 'Вписать каждый в одну ячейку — средняя ширина × средняя высота'],
]

export function SelectionLayoutPanel() {
  const clips = useEditor(s => s.clips)
  const selection = useEditor(s => s.selection)
  const time = useEditor(s => s.time)
  const options = useEditor(s => s.selectionLayout)
  const free = useEditor(s => s.space.mode !== 'frame')
  const [box, setBox] = useState<Bounds | null>(null)
  const [lock, setLock] = useState(true)
  const candidates = alignCandidates(clips, selection, time)
  const active = activeLayout({ selection, selectionLayout: options })
  useEffect(() => {
    // Рамки приходят от холста после отрисовки
    let next = 0
    const frame = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => setBox(unionBounds(stageBoxes().filter(b => candidates.some(c => c.id === b.id)).map(boxBounds))))
    })
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(next) }
  }, [clips, selection, time])
  if (candidates.length < 2) return null
  const W = box ? box.x1 - box.x0 : 0, H = box ? box.y1 - box.y0 : 0
  const column = active?.kind === 'column', grid = active?.kind === 'grid'
  const aligns: { value: ArrangeAlign; label: ReactNode; title: string }[] = column
    ? [{ value: 'start', label: <AlignStartVertical size={13} />, title: 'По левому краю' }, { value: 'center', label: <AlignCenterVertical size={13} />, title: 'По центру' }, { value: 'end', label: <AlignEndVertical size={13} />, title: 'По правому краю' }]
    : [{ value: 'start', label: <AlignStartHorizontal size={13} />, title: 'По верху' }, { value: 'center', label: <AlignCenterHorizontal size={13} />, title: 'По центру' }, { value: 'end', label: <AlignEndHorizontal size={13} />, title: 'По низу' }]
  return <fieldset data-selection-layout="" disabled={free} className="space-y-1 border-b border-line px-4 py-3">
    {active && <>
      <FieldRow label={grid ? 'Между столбцами' : 'Отступ'}>
        <span data-selection-layout-gap=""><NumberField value={active.gap} step={1} digits={0} min={-2000} max={4000} unit="px" disabled={free}
          onChange={gap => changeSelectionLayout({ gap })} /></span>
      </FieldRow>
      {grid && <>
        <FieldRow label="Между рядами"><span data-selection-layout-gap-y=""><NumberField value={active.gapY} step={1} digits={0} min={-2000} max={4000} unit="px" disabled={free}
          onChange={gapY => changeSelectionLayout({ gapY })} /></span></FieldRow>
        <FieldRow label="Столбцов"><span data-selection-layout-cols=""><NumberField value={active.cols} step={1} digits={0} min={1} max={50} disabled={free}
          onChange={cols => changeSelectionLayout({ cols: Math.round(cols) })} /></span></FieldRow>
      </>}
      <FieldRow label="Выровнять">
        <span data-selection-layout-align={active.align}><Segmented size="xs" value={active.align} options={aligns} onChange={align => changeSelectionLayout({ align })} /></span>
      </FieldRow>
    </>}
    <FieldRow label="Один размер">
      <div className="flex rounded-md bg-bg p-[2px] ring-1 ring-line">
        {SAME.map(([mode, label, title]) => <button key={mode} type="button" data-same-size={mode} title={title} disabled={free || !W}
          onMouseDown={e => e.preventDefault()} onClick={() => void sameSize(mode)}
          className="rounded-[4px] px-1.5 py-[1px] text-[11px] leading-[18px] font-medium whitespace-nowrap text-muted transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-40">{label}</button>)}
      </div>
    </FieldRow>
    <FieldRow label="Размер">
      <span className="text-[10px] text-dim">Ш</span>
      <span data-selection-size-width=""><NumberField value={W} step={1} digits={0} min={1} unit="px" disabled={free || !W} title="Ширина всего выделенного"
        onChange={w => resizeSelectionBox(w, lock ? H * w / W : H)} /></span>
      <button type="button" data-selection-size-lock={lock ? 'on' : 'off'} title={lock ? 'Пропорции связаны — разорвать' : 'Связать пропорции'}
        onMouseDown={e => e.preventDefault()} onClick={() => setLock(!lock)}
        className={`flex h-[18px] w-[15px] items-center justify-center rounded-[3px] transition-colors ${lock ? 'text-accent' : 'text-dim hover:text-fg'}`}>
        {lock ? <Link2 size={11} /> : <Unlink2 size={11} />}
      </button>
      <span className="text-[10px] text-dim">В</span>
      <span data-selection-size-height=""><NumberField value={H} step={1} digits={0} min={1} unit="px" disabled={free || !H} title="Высота всего выделенного"
        onChange={h => resizeSelectionBox(lock ? W * h / H : W, h)} /></span>
    </FieldRow>
  </fieldset>
}
