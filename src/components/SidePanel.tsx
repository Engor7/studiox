/// Правая панель без вкладок (просьба 2026-12-06): настройки выделенного слоя, а без выделения — настройки холста.
/// Ширина — перетаскиванием левого края.
import { selectedClip, useEditor } from '../store/editor'
import { dragWidth, setSideWidth, useSidePanel } from '../lib/sidePanel'
import { CanvasSettings } from './CanvasSettings'
import { Inspector } from './Inspector'

export function SidePanel() {
  const clip = useEditor(selectedClip)
  const width = useSidePanel((s) => s.width)
  return (
    <aside data-inspector-panel="" style={{ width }} className="relative flex shrink-0 flex-col border-l border-line bg-panel">
      {/* Как в левой панели: последняя линия у самого таймлайна уходит под рамку, без двойной черты */}
      <div className="min-h-0 flex-1 overflow-clip">
        <div data-inspector-scroll="" className="scroll-thin h-[calc(100%_+_2px)] overflow-y-auto">
          <Inspector />
          {!clip && <CanvasSettings />}
        </div>
      </div>
      <div data-side-resize="" onPointerDown={(e) => dragWidth(e, width, -1, setSideWidth)} className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize" title="Ширина панели" />
    </aside>
  )
}
