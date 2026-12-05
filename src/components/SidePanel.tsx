/// Правая панель: вкладки «Чат», «Слой», «Эффекты». Ширина — перетаскиванием левого края, общая для всех вкладок.
import { useAgentTerm } from '../lib/agentTerminal'
import { dragWidth, setSideTab, setSideWidth, useSidePanel, type SideTab } from '../lib/sidePanel'
import { AgentTerminal, TermRestartButton } from './AgentTerminal'
import { EffectsBrowser } from './EffectsBrowser'
import { Inspector } from './Inspector'
import { cx } from './ui/controls'

const LABELS: Record<SideTab, string> = { chat: 'Чат', layer: 'Слой', effects: 'Эффекты' }

export function SidePanel() {
  const chat = useAgentTerm((s) => s.available)
  const stored = useSidePanel((s) => s.tab)
  const width = useSidePanel((s) => s.width)
  // Без dev-сервера терминала нет: и вкладки «Чат» тоже
  const tab = stored === 'chat' && !chat ? 'layer' : stored
  const tabs: SideTab[] = chat ? ['chat', 'layer', 'effects'] : ['layer', 'effects']

  return (
    <aside data-inspector-panel="" style={{ width }} className="relative flex shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            data-side-tab={t}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setSideTab(t)}
            className={cx('rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors', tab === t ? 'bg-raised text-fg' : 'text-muted hover:text-fg')}
          >
            {LABELS[t]}
          </button>
        ))}
        {tab === 'chat' && <div className="ml-auto"><TermRestartButton /></div>}
      </div>
      {tab === 'chat' && <AgentTerminal />}
      {tab === 'layer' && (
        <div data-inspector-scroll="" className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <Inspector />
        </div>
      )}
      {tab === 'effects' && <EffectsBrowser />}
      <div data-side-resize="" onPointerDown={(e) => dragWidth(e, width, -1, setSideWidth)} className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize" title="Ширина панели" />
    </aside>
  )
}
