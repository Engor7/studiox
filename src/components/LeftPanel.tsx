/// Левая панель (просьбы 2026-12-05, 2026-12-06), вкладки:
/// «Эффекты» — сверху применённые к выделенному слою, под ними список всех эффектов, откуда их добавляют;
/// «Анимации» — появление и исчезновение выделенного слоя (просьба 2026-12-06, раньше раздел правой панели);
/// «Чат» — терминал агентов (только с dev-сервером). Ширина — правым краем.
import { useRef } from 'react'
import { TbFold, TbSelector } from './ui/icons'
import { selectedClip, useEditor } from '../store/editor'
import { setFxCollapsed, useFxCollapsed } from '../lib/fxCollapsed'
import { hasImage, isObject } from '../lib/props'
import { useAgentTerm } from '../lib/agentTerminal'
import { isAudioFx } from '../lib/audioFx/types'
import { dragWidth, LEFT_WIDTH, setLeftTab, setLeftWidth, setSplit, SIDE_WIDTH, SPLIT, useSidePanel, type LeftTab } from '../lib/sidePanel'
import { AgentTerminal, TermRestartButton } from './AgentTerminal'
import { EffectsBrowser } from './EffectsBrowser'
import { EffectsPanel } from './props/EffectsPanel'
import { AnimationFields } from './props/AnimationFields'
import { cx } from './ui/controls'

const LABELS: Record<LeftTab, string> = { effects: 'Эффекты', anim: 'Анимации', chat: 'Чат' }

export function LeftPanel() {
  const chat = useAgentTerm((s) => s.available)
  const stored = useSidePanel((s) => s.tab)
  const width = useSidePanel((s) => s.leftWidth)
  const tall = useSidePanel((s) => s.layout === 'tall')
  const ref = useRef<HTMLElement>(null)
  const tab = stored === 'chat' && !chat ? 'effects' : stored
  const tabs: LeftTab[] = chat ? ['effects', 'anim', 'chat'] : ['effects', 'anim']

  return (
    <section ref={ref} data-effects-panel="" style={tall ? undefined : { width }} className="@container relative flex shrink-0 flex-col [grid-area:left]">
      {/* Отдельный блок (просьба 2026-12-07): скруглены углы у щели справа, слева край окна. Обрезка — у внутреннего, чтобы ручка
          ширины в щели не обрезалась */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-r-md bg-panel">
      {/* Текстовые вкладки (просьба 2026-12-08): общий фон панели, выбранная отличается только цветом текста */}
      <div className="flex h-9 shrink-0 items-stretch border-b border-line pl-4 pr-2">
        <div role="tablist" className="flex shrink-0 gap-5">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              data-side-tab={t}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setLeftTab(t)}
              className={cx('whitespace-nowrap text-[12.5px] font-medium transition-colors', tab === t ? 'text-fg' : 'text-muted hover:text-fg')}
            >
              {LABELS[t]}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end pl-2">{tab === 'chat' && <TermRestartButton />}</div>
      </div>
      {/* У последнего блока линии снизу нет, как в правой панели */}
      {tab === 'chat' ? <AgentTerminal /> : tab === 'anim' ? (
        <div data-anim-scroll="" className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <Animations />
        </div>
      ) : (
        <div data-effects-scroll="" className="scroll-thin min-h-0 flex-1 overflow-y-auto [&>:last-child]:border-b-0">
          <Applied />
          <EffectsBrowser />
        </div>
      )}
      </div>
      {tall ? (
        // «Холст справа»: край между панелями меняет их доли, двойной клик — поровну (просьба 2026-12-07)
        <div
          data-fx-column-resize=""
          onPointerDown={(e) => {
            const own = ref.current?.offsetWidth ?? 0
            const both = own + (document.querySelector<HTMLElement>('[data-inspector-panel]')?.offsetWidth ?? 0)
            // Доля — в пределах минимумов обеих панелей: иначе запомнится то, чего сетка всё равно не покажет
            if (both) dragWidth(e, own, 1, (w) => setSplit(Math.max(LEFT_WIDTH.min, Math.min(both - SIDE_WIDTH.min, w)) / both))
          }}
          onDoubleClick={() => setSplit(SPLIT.def)}
          className="absolute inset-y-0 -right-1.5 z-10 w-2 cursor-col-resize"
          title="Ширина панелей · двойной клик — поровну"
        />
      ) : (
        <div data-fx-column-resize="" onPointerDown={(e) => dragWidth(e, width, 1, setLeftWidth)} className="absolute inset-y-0 -right-1.5 z-10 w-2 cursor-col-resize" title="Ширина панели" />
      )}
    </section>
  )
}

/** Появление и исчезновение выделенного слоя; у слоёв без картинки в кадре (Null, Маска, звук…) и без выделения — пусто */
function Animations() {
  const clip = useEditor(selectedClip)
  if (!clip || !isObject(clip) || clip.kind === 'null' || clip.kind === 'mask') return null
  return (
    // Два раздела, как в правой панели; у последнего линии снизу нет
    <div key={clip.id} data-section="Анимация" className="[&>[data-animation]:last-child>section]:border-b-0">
      <AnimationFields clip={clip} />
    </div>
  )
}

/** Эффекты выделенного слоя (и карточка счётчика у текста); нет их — ничего, сразу список */
function Applied() {
  const clip = useEditor(selectedClip)
  if (!clip || !hasImage(clip)) return null
  if (!clip.effects.some((e) => !isAudioFx(e.type)) && !(clip.kind === 'text' && clip.counter)) return null
  return (
    <div key={clip.id} data-section="Эффекты" className="border-b border-line">
      <CollapseAll ids={clip.effects.filter((e) => !isAudioFx(e.type)).map((e) => e.id)} />
      <div className="px-4 pb-4">
        {clip.kind === 'model' ? (
          <div data-model-fx-hint title="С эффектами модель рисуется отдельно и не пересекается с другими слоями по глубине">
            <EffectsPanel clip={clip} />
          </div>
        ) : <EffectsPanel clip={clip} />}
      </div>
    </div>
  )
}

/** Строка над применёнными: «Свернуть все» — если хоть один раскрыт, иначе «Развернуть все» */
function CollapseAll({ ids }: { ids: string[] }) {
  const anyOpen = useFxCollapsed((s) => ids.some((id) => !s.ids[id]))
  const label = anyOpen ? 'Свернуть все' : 'Развернуть все'
  return (
    <div className="flex h-10 items-center px-4">
      <span className="text-[12.5px] font-medium text-muted">На слое</span>
      {ids.length > 0 && (
        <button
          type="button"
          data-fx-collapse-all={anyOpen ? 'collapse' : 'expand'}
          aria-label={label}
          title={label}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setFxCollapsed(ids, anyOpen)}
          className="-mr-1.5 ml-auto flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          {anyOpen ? <TbFold size={14} /> : <TbSelector size={14} />}
        </button>
      )}
    </div>
  )
}
