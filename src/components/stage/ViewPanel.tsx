/// Блок справа, над инспектором: как смотреть на сцену. Камера — то, что пойдёт в экспорт; свободный — со стороны, чтобы увидеть, как всё устроено.
import type { ReactNode } from 'react'
import { Grid3x3, Maximize, Video } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { setSpaceView, toggleDriveCamera } from '../../lib/nav'
import { isObject } from '../../lib/props'
import { fitStage, scalePercent, zoomStage100 } from '../../lib/stageView'
import { cx } from '../ui/controls'

function Btn({ on, title, onClick, children, testId, grow }: { on?: boolean; title: string; onClick: () => void; children: ReactNode; testId: string; grow?: boolean }) {
  return (
    <button
      type="button"
      data-view-btn={testId}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx('flex h-[26px] items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors', grow && 'flex-1', on ? 'bg-hover text-fg ring-1 ring-line-strong' : 'text-muted hover:text-fg')}
    >
      {children}
    </button>
  )
}

export function ViewPanel() {
  const any = useEditor((s) => s.clips.some(isObject))
  const free = useEditor((s) => s.space.mode === 'free')
  const axes = useEditor((s) => s.gizmoSpace)
  const drive = useEditor((s) => s.driveCamera)
  const guides = useEditor((s) => s.showGuides)
  const scale = useEditor((s) => s.stageView.scale)
  const fit = useEditor((s) => s.stageFit)
  if (!any) return null
  const set = useEditor.setState
  const pct = Math.round(scalePercent(scale ?? fit) * 100)
  return (
    <div data-view-panel="" className="shrink-0 space-y-1.5 border-b border-line px-4 py-2.5">
      <div className="flex items-center gap-0.5 rounded-lg bg-raised p-0.5 ring-1 ring-line">
        <Btn testId="frame" grow on={!free} title="Через камеру: то, что пойдёт в экспорт (` или ё)" onClick={() => setSpaceView('frame')}>
          Камера
        </Btn>
        <Btn testId="free" grow on={free} title="Со стороны: как всё устроено в пространстве (` или ё)" onClick={() => setSpaceView('free')}>
          Свободный
        </Btn>
      </div>
      {free ? (
        <>
          <div className="flex items-center gap-1">
            <Btn testId="axes" title="Стрелки и кольца: по осям слоя или мира (L)" onClick={() => set({ gizmoSpace: axes === 'local' ? 'world' : 'local' })}>
              {axes === 'local' ? 'Оси слоя' : 'Оси мира'}
            </Btn>
            <Btn testId="guides" on={guides} title="Сетка пола и значок осей: в экспорт не попадают" onClick={() => set({ showGuides: !guides })}>
              <Grid3x3 size={14} />
            </Btn>
          </div>
          <p className="text-[10.5px] leading-snug text-dim">⌥ + тянуть — вращать вид, ⌥⇧ — двигать, щипок — приблизить, F — показать выделенное.</p>
        </>
      ) : (
        <div className="flex items-center gap-1">
          <Btn testId="drive" on={drive} title="Вести камеру: навигация двигает камеру, с ключами и историей" onClick={toggleDriveCamera}>
            <Video size={14} /> Вести камеру
          </Btn>
          <div className="ml-auto flex items-center gap-0.5">
            <Btn testId="zoom-fit" on={scale === null} title="Масштаб холста, клик — вписать (⌘0). Щипок или ⌘ + колесо — крупнее и мельче, Пробел + тянуть — двигать. В экспорт не попадает" onClick={fitStage}>
              <Maximize size={12} />
              <span className="tabular-nums">{pct}%</span>
            </Btn>
            <Btn testId="zoom-100" on={scale !== null && pct === 100} title="Пиксель в пиксель: 100% (⇧1)" onClick={zoomStage100}>
              100%
            </Btn>
          </div>
        </div>
      )}
      {!free && drive && <p className="text-[10.5px] leading-snug text-dim">⌥ + тянуть — камера облетает цель, ⌥⇧ — едет вбок, щипок — вперёд и назад. С секундомером ставятся ключи.</p>}
    </div>
  )
}
