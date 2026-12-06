/// Выравнивание и расстановка над настройками слоя (2026-12-06): два раздела вместо строки из тринадцати кнопок.
/// «Выравнивание» — строка «Относительно», затем края, центры и распределение группами. «Расстановка» — только когда
/// есть что расставлять: ряд, колонка, сетка, отступы и размеры выделенного, папка и карусель из выделенного.
import { Fragment, type ReactNode } from 'react'
import { useEditor } from '../../store/editor'
import { alignCandidates, alignFolder, type AlignReference } from '../../lib/align'
import { alignSelected } from '../../lib/alignActions'
import { arrangeSelected } from '../../lib/layoutActions'
import { groupSelection } from '../../lib/groups'
import { carouselFromSelection } from '../../lib/carousel/actions'
import { Button, cx, FieldRow, Section, Segmented } from '../ui/controls'
import { TbLayoutAlignBoxes, TbCarousel, TbDistributeX, TbDistributeY, TbFolderPlus, TbLayoutAlignBottom, TbLayoutAlignCenter, TbLayoutAlignLeft, TbLayoutAlignMiddle, TbLayoutAlignRight, TbLayoutAlignTop, TbLayoutColumns, TbLayoutGrid, TbLayoutRows } from '../ui/icons'
import { SelectionLayoutPanel } from './SelectionLayoutPanel'

type Align = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'distributeX' | 'distributeY'
type Icon = (p: { size?: number; strokeWidth?: number }) => ReactNode

// Три группы: по горизонтали, по вертикали, распределить
const GROUPS: [Align, string, Icon][][] = [
  [['left', 'По левому краю', TbLayoutAlignLeft], ['centerX', 'По центру по горизонтали', TbLayoutAlignCenter], ['right', 'По правому краю', TbLayoutAlignRight]],
  [['top', 'По верхнему краю', TbLayoutAlignTop], ['centerY', 'По центру по вертикали', TbLayoutAlignMiddle], ['bottom', 'По нижнему краю', TbLayoutAlignBottom]],
  [['distributeX', 'Распределить по горизонтали', TbDistributeX], ['distributeY', 'Распределить по вертикали', TbDistributeY]],
]
const ARRANGE = [['row', 'В ряд', TbLayoutColumns], ['column', 'В колонку', TbLayoutRows], ['grid', 'Сеткой', TbLayoutGrid]] as const

/** Кнопки одной группы — рядом, без рамки (просьба 2026-12-06); группы разделяет тонкая черта GroupDivider */
export function IconGroup({ children, label }: { children: ReactNode; label?: string }) {
  return <div role="group" aria-label={label} className="flex items-center gap-0.5">{children}</div>
}

const GroupDivider = () => <span aria-hidden="true" className="h-4 w-px shrink-0 bg-line" />

/** При наведении светлеет только иконка, без подложки (просьба 2026-12-06) */
export function IconButton({ title, disabled, onClick, children, data, small }: { title: string; disabled?: boolean; onClick: () => void; children: ReactNode; data?: Record<string, string>; small?: boolean }) {
  // Подсказка и у недоступной кнопки: обёртка ловит наведение, которое disabled-кнопка не получает
  return <span title={title} className="flex">
    <button type="button" {...data} title={title} aria-label={title} disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={onClick}
      className={cx('flex items-center justify-center text-muted', small ? 'h-6 w-7' : 'h-7 w-8', 'transition-colors enabled:hover:text-fg disabled:opacity-30')}>{children}</button>
  </span>
}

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
  const canArrange = carouselSelected || !free && candidates.length >= 2
  const several = selection.length > 1
  // У слоя «Фокус камеры» нет рамки: выравнивать нечего
  if (only?.kind === 'focus') return null
  const reason = (i: number) => free ? 'В виде «Камера»' : !candidates.length ? 'Нет доступных слоёв с рамкой' : i === 2 && candidates.length < 3 ? 'Выдели не менее трёх слоёв с рамкой' : ''
  return <>
    <Section title="Выравнивание" icon={<TbLayoutAlignBoxes size={16} strokeWidth={1.75} />}>
      {/* Относительно чего — своей строкой над кнопками, как «Align Layers to» в After Effects (просьба 2026-12-06) */}
      <FieldRow label="Относительно">
        <div data-align-reference="" role="group" aria-label="Относительно" className="w-[180px]">
          <Segmented<AlignReference> size="xs" value={reference} onChange={v => useEditor.setState({ alignReference: v })} options={[
            { value: 'frame', label: 'Кадр', title: 'Относительно кадра' },
            { value: 'selection', label: 'Выделение', title: several ? 'Относительно рамки выделения' : 'Выдели не менее двух слоёв', disabled: !several },
            { value: 'folder', label: 'Папка', title: folder ? 'Относительно папки' : 'Нет общей папки у выделенных', disabled: !folder },
          ]} />
        </div>
      </FieldRow>
      {/* Края крайних иконок — ровно по подписи «Относительно» слева и по вкладкам справа: у иконки 16 px в кнопке 32 px
          рисунок начинается в 10 px от края кнопки (8 px поля + 2,7 px внутри рисунка − полтолщины линии) */}
      <div data-align-panel="" role="group" aria-label="Выравнивание" className="-mx-[10px] flex items-center justify-between">
        {GROUPS.map((group, i) => <Fragment key={i}>
          {i > 0 && <GroupDivider />}
          <IconGroup>
            {group.map(([command, label, Icon]) => {
              const why = reason(i), title = why ? `${label} — ${why}` : label
              return <IconButton key={command} title={title} disabled={!!why} data={{ 'data-align': command }} onClick={() => alignSelected(command, reference)}><Icon size={16} strokeWidth={1.75} /></IconButton>
            })}
          </IconGroup>
        </Fragment>)}
      </div>
    </Section>
    {(canArrange || several) && <Section title="Расстановка" icon={<TbLayoutGrid size={16} strokeWidth={1.75} />}>
      {canArrange && <FieldRow label="Расставить">
        {/* Правый край рисунка последней иконки — по правому краю значений (кнопка 28 px, иконка 15 px) */}
        <div className="-mr-[8.5px]"><IconGroup label="Раскладка">
          {ARRANGE.map(([kind, label, Icon]) => <IconButton key={kind} small title={label} data={{ 'data-arrange': kind }} disabled={carouselSelected && kind === 'grid'} onClick={() => arrangeSelected(kind)}><Icon size={15} strokeWidth={1.75} /></IconButton>)}
        </IconGroup></div>
      </FieldRow>}
      <SelectionLayoutPanel />
      {several && <div className="grid grid-cols-2 gap-2">
        <Button variant="panel" data-group-selection="" title="Сложить выделенное в папку (⌘G)" onClick={() => groupSelection()}><TbFolderPlus size={15} strokeWidth={1.75} />В папку</Button>
        <Button variant="panel" data-carousel-create="" title="Карусель из выделенного: карточки встанут на путь — ряд, дугу, кольцо, спираль…" onClick={() => carouselFromSelection()}><TbCarousel size={15} strokeWidth={1.75} />Карусель</Button>
      </div>}
    </Section>}
  </>
}
