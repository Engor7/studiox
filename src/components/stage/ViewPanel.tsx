/// Кнопки вида в верхней шапке. Камера — то, что пойдёт в экспорт; свободный — со стороны, чтобы увидеть, как всё устроено.
import type { ReactNode } from 'react'
import { Grid3x3, Maximize } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { setSpaceView } from '../../lib/nav'
import { isObject } from '../../lib/props'
import { fitStage, scalePercent, zoomStage100 } from '../../lib/stageView'
import { cx } from '../ui/controls'
import { CameraViewIcon, FreeViewIcon } from '../ui/ToolIcons'

function Btn({ on, title, onClick, children, testId, label }: { on?: boolean; title: string; onClick: () => void; children: ReactNode; testId: string; label?: string }) {
  return (
    <button
      type="button"
      data-view-btn={testId}
      aria-label={label}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx('flex h-[26px] items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors', on ? 'bg-hover text-fg ring-1 ring-line-strong' : 'text-muted hover:text-fg')}
    >
      {children}
    </button>
  )
}

export function ViewPanel() {
  const free = useEditor((s) => s.space.mode === 'free')
  const tool3d = useEditor((s) => s.selection.length === 1 && s.clips.some((c) => c.id === s.selection[0] && isObject(c) && c.tool3d))
  const axes = useEditor((s) => s.gizmoSpace)
  const guides = useEditor((s) => s.showGuides)
  const scale = useEditor((s) => s.stageView.scale)
  const fit = useEditor((s) => s.stageFit)
  const project = useEditor((s) => s.project)
  const set = useEditor.setState
  const pct = Math.round(scalePercent(scale ?? fit, project) * 100)
  return (
    <div data-view-panel="" className="flex shrink-0 items-center gap-2">
      <div className="flex items-center gap-0.5 rounded-lg bg-raised p-0.5 ring-1 ring-line">
        {/* Иконки вместо надписей (просьба 2026-12-06), название — в подписи и подсказке */}
        <Btn testId="frame" label="Камера" on={!free} title="Камера — то, что пойдёт в экспорт (` или ё)" onClick={() => setSpaceView('frame')}>
          <CameraViewIcon size={16} />
        </Btn>
        <Btn testId="free" label="Свободный" on={free} title="Свободный — со стороны: как всё устроено в пространстве (` или ё). Пробел или ⌥ + тянуть — вращать вид, с ⇧ — двигать, щипок — приблизить, D — показать выделенное" onClick={() => setSpaceView('free')}>
          <FreeViewIcon size={16} />
        </Btn>
      </div>
      {free ? (
        <div className="flex items-center gap-1">
          <Btn testId="axes" title="Стрелки и кольца: по осям слоя или мира (L)" onClick={() => set({ gizmoSpace: axes === 'local' ? 'world' : 'local' })}>
            {axes === 'local' ? 'Оси слоя' : 'Оси мира'}
          </Btn>
          <Btn testId="guides" on={guides} title="Сетка пола и значок осей: в экспорт не попадают" onClick={() => set({ showGuides: !guides })}>
            <Grid3x3 size={14} />
          </Btn>
        </div>
      ) : (
        <div className="flex items-center gap-0.5">
          {tool3d && <Btn testId="axes" title="Стрелки и кольца: по осям слоя или мира (L)" onClick={() => set({ gizmoSpace: axes === 'local' ? 'world' : 'local' })}>
            {axes === 'local' ? 'Оси слоя' : 'Оси мира'}
          </Btn>}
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
