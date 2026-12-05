/// Левая панель (просьбы 2026-12-05, 2026-12-06), вкладки:
/// «Эффекты» — сверху применённые к выделенному слою, под ними список всех эффектов, откуда их добавляют;
/// «Анимации» — появление и исчезновение выделенного слоя (просьба 2026-12-06, раньше раздел правой панели);
/// «Чат» — терминал агентов (только с dev-сервером). Ширина — правым краем.
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import { selectedClip, useEditor } from '../store/editor'
import { setFxCollapsed, useFxCollapsed } from '../lib/fxCollapsed'
import { hasImage, isObject } from '../lib/props'
import { useAgentTerm } from '../lib/agentTerminal'
import { isAudioFx } from '../lib/audioFx/types'
import { dragWidth, setLeftTab, setLeftWidth, useSidePanel, type LeftTab } from '../lib/sidePanel'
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
  const tab = stored === 'chat' && !chat ? 'effects' : stored
  const tabs: LeftTab[] = chat ? ['effects', 'anim', 'chat'] : ['effects', 'anim']

  return (
    <section data-effects-panel="" style={{ width }} className="relative flex shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            data-side-tab={t}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setLeftTab(t)}
            className={cx('rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors', tab === t ? 'bg-raised text-fg' : 'text-muted hover:text-fg')}
          >
            {LABELS[t]}
          </button>
        ))}
        {tab === 'chat' && <div className="ml-auto"><TermRestartButton /></div>}
      </div>
      {tab === 'chat' ? <AgentTerminal /> : (
        // Прокрутка на 2 px выше рамки (запас на дробные пиксели прокрутки): нижняя линия последнего блока у самого таймлайна уходит под рамку,
        // иначе вместе с границей таймлайна выходят две линии. Когда блок короче панели, линия видна
        // clip, а не hidden: hidden-обёртку браузер сам прокручивает к полю в фокусе, и линия выглядывает
        <div className="min-h-0 flex-1 overflow-clip">
          {tab === 'anim' ? (
            <div data-anim-scroll="" className="scroll-thin h-[calc(100%_+_2px)] overflow-y-auto">
              <Animations />
            </div>
          ) : (
            <div data-effects-scroll="" className="scroll-thin h-[calc(100%_+_2px)] overflow-y-auto">
              <Applied />
              <EffectsBrowser />
            </div>
          )}
        </div>
      )}
      <div data-fx-column-resize="" onPointerDown={(e) => dragWidth(e, width, 1, setLeftWidth)} className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize" title="Ширина панели" />
    </section>
  )
}

/** Появление и исчезновение выделенного слоя; у слоёв без картинки в кадре (Null, Маска, звук…) и без выделения — пусто */
function Animations() {
  const clip = useEditor(selectedClip)
  if (!clip || !isObject(clip) || clip.kind === 'null' || clip.kind === 'mask') return null
  return (
    <div key={clip.id} data-section="Анимация" className="border-b border-line p-4">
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
      <span className="text-[12px] font-semibold tracking-[0.08em] text-muted uppercase">На слое</span>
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
          {anyOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
        </button>
      )}
    </div>
  )
}
