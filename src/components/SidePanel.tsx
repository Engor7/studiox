/// Правая панель без вкладок (просьба 2026-12-06): настройки выделенного слоя. Настройки холста — окно под кнопкой в шапке.
/// Ширина — перетаскиванием левого края.
import { dragWidth, setSideWidth, useSidePanel } from '../lib/sidePanel'
import { Inspector } from './Inspector'

export function SidePanel() {
  const width = useSidePanel((s) => s.width)
  return (
    <aside data-inspector-panel="" style={{ width }} className="relative flex shrink-0 flex-col">
      {/* Отдельный блок (просьба 2026-12-07): скруглены углы у щели слева, справа край окна. Разделы отделены линией снизу,
          у последнего её нет */}
      <div data-inspector-scroll="" className="scroll-thin min-h-0 flex-1 overflow-y-auto rounded-l-md bg-panel [&>:last-child]:border-b-0">
        <Inspector />
      </div>
      <div data-side-resize="" onPointerDown={(e) => dragWidth(e, width, -1, setSideWidth)} className="absolute inset-y-0 -left-1.5 z-10 w-2 cursor-col-resize" title="Ширина панели" />
    </aside>
  )
}
