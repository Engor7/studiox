/// Правая панель без вкладок (просьба 2026-12-06): настройки выделенного слоя. Настройки холста — окно под кнопкой в шапке.
/// Ширина — перетаскиванием левого края. В раскладке «Холст справа» панель стоит между левой панелью и холстом и занимает
/// всё место между ними: её ширину задают они.
import { dragWidth, setSideWidth, useSidePanel } from '../lib/sidePanel'
import { Inspector } from './Inspector'

export function SidePanel() {
  const width = useSidePanel((s) => s.width)
  const tall = useSidePanel((s) => s.layout === 'tall')
  return (
    <aside data-inspector-panel="" style={tall ? undefined : { width }} className="relative flex shrink-0 flex-col [grid-area:side]">
      {/* Отдельный блок через щель (просьба 2026-12-07), углы прямые (просьба 2026-12-08).
          Разделы отделены линией снизу, у последнего её нет */}
      <div data-inspector-scroll="" className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-panel [&>:last-child]:border-b-0">
        <Inspector />
      </div>
      {!tall && <div data-side-resize="" onPointerDown={(e) => dragWidth(e, width, -1, setSideWidth)} className="absolute inset-y-0 -left-1.5 z-10 w-2 cursor-col-resize" title="Ширина панели" />}
    </aside>
  )
}
