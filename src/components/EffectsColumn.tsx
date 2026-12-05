/// Колонка «Эффекты» слева от холста (просьба 2026-12-05): всегда на месте, в ней эффекты, применённые к выделенному слою.
/// Нет эффектов — пусто. Добавляют их из вкладки «Эффекты» справа (или из меню клипа на таймлайне). Ширина — правым краем.
import { selectedClip, useEditor } from '../store/editor'
import { hasImage } from '../lib/props'
import { dragWidth, setLeftWidth, useSidePanel } from '../lib/sidePanel'
import { EffectsPanel } from './props/EffectsPanel'

export function EffectsColumn() {
  const clip = useEditor(selectedClip)
  const width = useSidePanel((s) => s.leftWidth)
  return (
    <section data-effects-panel="" style={{ width }} className="relative flex shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center border-b border-line px-4 text-[12px] font-semibold tracking-[0.08em] text-muted uppercase">Эффекты</div>
      <div data-effects-scroll="" className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {clip && hasImage(clip) && (
          <div key={clip.id} data-section="Эффекты" className="p-4">
            {clip.kind === 'model' ? (
              <div data-model-fx-hint title="С эффектами модель рисуется отдельно и не пересекается с другими слоями по глубине">
                <EffectsPanel clip={clip} />
              </div>
            ) : <EffectsPanel clip={clip} />}
          </div>
        )}
      </div>
      <div data-fx-column-resize="" onPointerDown={(e) => dragWidth(e, width, 1, setLeftWidth)} className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize" title="Ширина колонки" />
    </section>
  )
}
