import { AlignStartVertical, AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, AlignHorizontalSpaceBetween, AlignVerticalSpaceBetween, Columns3, Rows3, LayoutGrid, FolderPlus, GalleryHorizontalEnd } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { alignCandidates, alignFolder, type AlignReference } from '../../lib/align'
import { alignSelected } from '../../lib/alignActions'
import { arrangeSelected } from '../../lib/layoutActions'
import { groupSelection } from '../../lib/groups'
import { carouselFromSelection, makeCarousel } from '../../lib/carousel/actions'
import { Segmented } from '../ui/controls'

const BUTTONS = [
  ['left', 'По левому краю', AlignStartVertical], ['centerX', 'По центру по горизонтали', AlignCenterVertical], ['right', 'По правому краю', AlignEndVertical],
  ['top', 'По верхнему краю', AlignStartHorizontal], ['centerY', 'По центру по вертикали', AlignCenterHorizontal], ['bottom', 'По нижнему краю', AlignEndHorizontal],
  ['distributeX', 'Распределить по горизонтали', AlignHorizontalSpaceBetween], ['distributeY', 'Распределить по вертикали', AlignVerticalSpaceBetween],
] as const
const ARRANGE = [['row', 'В ряд', Columns3], ['column', 'В колонку', Rows3], ['grid', 'Сеткой', LayoutGrid]] as const

export function AlignPanel() {
  const clips = useEditor(s => s.clips)
  const selection = useEditor(s => s.selection)
  const time = useEditor(s => s.time)
  const free = useEditor(s => s.space.mode !== 'frame')
  const preference = useEditor(s => s.alignReference)
  const candidates = alignCandidates(clips, selection, time)
  const folder = alignFolder(clips, selection)
  const fallback = selection.length > 1 ? 'selection' : 'frame'
  const unavailable = (preference === 'folder' && !folder) || (preference === 'selection' && selection.length < 2)
  const reference = unavailable ? fallback : preference ?? fallback
  const only = selection.length === 1 ? clips.find(c => c.id === selection[0]) : undefined
  const carouselSelected = only?.kind === 'group' && !!only.carousel
  const plainFolder = only?.kind === 'group' && !only.carousel && !only.subtitles
  const canArrange = carouselSelected || !free && candidates.length >= 2
  const canGroup = selection.length > 1 || plainFolder
  // У слоя «Фокус камеры» нет рамки: выравнивать нечего
  if (only?.kind === 'focus') return null
  return <div className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-1 border-b border-line px-4 py-2">
    <div data-align-panel="" role="group" aria-label="Выравнивание" className="col-start-1 col-span-2 row-start-1 grid grid-cols-subgrid gap-y-1">
      <div className="col-start-1 row-start-1 flex items-center">
        {BUTTONS.map(([command, label, Icon], i) => {
          const reason = free ? 'В виде «Камера»' : !candidates.length ? 'Нет доступных слоёв с рамкой' : i >= 6 && candidates.length < 3 ? 'Выдели не менее трёх слоёв с рамкой' : ''
          const title = reason ? `${label} — ${reason}` : label
          return <span key={command} className={i === 6 ? 'ml-1 border-l border-line pl-1' : ''} title={title}>
            <button type="button" data-align={command} title={title} aria-label={title} disabled={!!reason}
              onMouseDown={e => e.preventDefault()} onClick={() => alignSelected(command, reference)}
              className="flex h-6 w-[22px] items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30">
              <Icon size={14} />
            </button>
          </span>
        })}
      </div>
      {/* Относительно чего выравнивать — вкладки во всю ширину панели (просьба 2026-12-05), а не список */}
      <div data-align-reference="" role="group" aria-label="Относительно" className="col-span-2 row-start-2 mt-1">
        <Segmented<AlignReference> size="sm" value={reference} onChange={v => useEditor.setState({ alignReference: v })} options={[
          { value: 'frame', label: 'Кадр', title: 'Относительно кадра' },
          { value: 'selection', label: 'Выделение', title: selection.length < 2 ? 'Выдели не менее двух слоёв' : 'Относительно рамки выделения', disabled: selection.length < 2 },
          { value: 'folder', label: 'Папка', title: folder ? 'Относительно папки' : 'Нет общей папки у выделенных', disabled: !folder },
        ]} />
      </div>
    </div>
    <div role="group" aria-label="Раскладка" className="col-start-2 row-start-1 flex items-center self-start border-l border-line pl-1">
      {ARRANGE.map(([kind, label, Icon]) => <button key={kind} type="button" data-arrange={kind} title={label} aria-label={label} disabled={!canArrange || carouselSelected && kind === 'grid'}
        onMouseDown={e => e.preventDefault()} onClick={() => arrangeSelected(kind)}
        className="flex h-6 w-[22px] items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30"><Icon size={14} /></button>)}
      <span className="mx-0.5 h-4 border-l border-line" />
      <button type="button" data-group-selection="" title="Папка (⌘G)" aria-label="Папка" disabled={selection.length < 2}
        onMouseDown={e => e.preventDefault()} onClick={() => groupSelection()}
        className="flex h-6 w-[22px] items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30"><FolderPlus size={14} /></button>
      <button type="button" data-carousel-create="" title={plainFolder ? 'Сделать каруселью' : 'Карусель из выделенного'} aria-label="Карусель" disabled={!canGroup}
        onMouseDown={e => e.preventDefault()} onClick={() => plainFolder ? makeCarousel(only.id) : carouselFromSelection()}
        className="flex h-6 w-[22px] items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30"><GalleryHorizontalEnd size={14} /></button>
    </div>
  </div>
}
