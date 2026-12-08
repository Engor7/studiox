/// Кнопки вида в верхней шапке. Камера — то, что пойдёт в экспорт; свободный — со стороны, чтобы увидеть, как всё устроено.
import type { ReactNode } from 'react'
import { Grid3x3, Maximize } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { setSpaceView } from '../../lib/nav'
import { fitStage, scalePercent, zoomStage100 } from '../../lib/stageView'
import { cx, SEG, SEG_OFF, SEG_ON } from '../ui/controls'
import { CameraViewIcon, FreeViewIcon } from '../ui/ToolIcons'
import { ToolBtn, ToolGroup } from '../ui/ToolGroup'

function Btn({ on, title, onClick, children, testId, label }: { on?: boolean; title: string; onClick: () => void; children: ReactNode; testId: string; label?: string }) {
  return (
    <button
      type="button"
      data-view-btn={testId}
      aria-label={label}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx('flex h-7 items-center justify-center gap-1.5 px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors', on ? SEG_ON : SEG_OFF)}
    >
      {children}
    </button>
  )
}

export function ViewPanel() {
  const free = useEditor((s) => s.space.mode === 'free')
  const guides = useEditor((s) => s.showGuides)
  const scale = useEditor((s) => s.stageView.scale)
  const fit = useEditor((s) => s.stageFit)
  const project = useEditor((s) => s.project)
  const set = useEditor.setState
  const pct = Math.round(scalePercent(scale ?? fit, project) * 100)
  return (
    <div data-view-panel="" className="flex shrink-0 items-center gap-2">
      {/* Иконки вместо надписей (просьба 2026-12-06), название — в подписи и подсказке; вид переключателя — как «выделение / лезвие» */}
      <ToolGroup>
        <ToolBtn data-view-btn="frame" aria-label="Камера" active={!free} title="Камера — то, что пойдёт в экспорт (` или ё)" onClick={() => setSpaceView('frame')}>
          <CameraViewIcon size={16} />
        </ToolBtn>
        <ToolBtn data-view-btn="free" aria-label="Свободный" active={free} title="Свободный — со стороны: как всё устроено в пространстве (` или ё). Пробел или ⌥ + тянуть — вращать вид, с ⇧ — двигать, щипок — приблизить, D — показать выделенное" onClick={() => setSpaceView('free')}>
          <FreeViewIcon size={16} />
        </ToolBtn>
      </ToolGroup>
      {free ? (
        // Сетка — просто иконка без подложки (просьба 2026-12-06): включена — белая (в светлой теме тёмная), выключена — полупрозрачная
        <button
          type="button"
          data-view-btn="guides"
          aria-pressed={guides}
          aria-label="Сетка пола"
          title={`Сетка пола и значок осей: ${guides ? 'скрыть' : 'показать'}. В экспорт не попадают`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => set({ showGuides: !guides })}
          className={cx('flex h-8 w-8 items-center justify-center transition-[color,opacity] duration-150', guides ? 'text-white light:text-fg' : 'text-white light:text-fg opacity-30 hover:opacity-60')}
        >
          <Grid3x3 size={18} />
        </button>
      ) : (
        // Масштаб — таким же переключателем и той же высоты, что «Камера / Свободный» слева (просьба 2026-12-08)
        <div data-zoom-group="" className={cx('flex items-center gap-0.5', SEG)}>
          <Btn testId="zoom-fit" on={scale === null} title="Масштаб холста, клик — вписать (⌘0). Щипок или ⌘ + колесо — крупнее и мельче, Пробел + тянуть — двигать. В экспорт не попадает" onClick={fitStage}>
            <Maximize size={12} />
            <span className="tabular-nums">{pct}%</span>
          </Btn>
          <Btn testId="zoom-100" on={scale !== null && pct === 100} title="Пиксель в пиксель: 100% (⇧1)" onClick={zoomStage100}>
            100%
          </Btn>
        </div>
      )}
    </div>
  )
}
