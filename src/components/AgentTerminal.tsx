import { useEffect, useRef } from 'react'
import { RotateCcw } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { attachTerm, termInput, termResize, termRestart, useAgentTerm } from '../lib/agentTerminal'

const THEME = {
  background: '#111116',
  foreground: '#ededf2',
  cursor: '#ededf2',
  cursorAccent: '#111116',
  selectionBackground: '#ff4d6d40',
  black: '#26262f', red: '#ff5f73', green: '#3ddc97', yellow: '#ffb547', blue: '#6aa8ff', magenta: '#c792ff', cyan: '#5fd7e0', white: '#c9c9d4',
  brightBlack: '#5d5d6b', brightRed: '#ff8494', brightGreen: '#6ff0b5', brightYellow: '#ffcd7a', brightBlue: '#94c0ff', brightMagenta: '#dab3ff', brightCyan: '#8ce6ec', brightWhite: '#ffffff',
}

/**
 * «Чат»: вкладка правой панели с терминалом. Обычный шелл, в нём запускают любого агента (claude, codex…) — он монтирует
 * открытый проект командами редактора, правки видны сразу и отменяются ⌘Z. Шелл живёт и при другой вкладке.
 */
export function AgentTerminal() {
  const available = useAgentTerm((s) => s.available)
  const away = useAgentTerm((s) => s.away)
  const box = useRef<HTMLDivElement>(null)
  const attach = useRef<() => void>(() => {})

  useEffect(() => {
    const el = box.current
    if (!available || !el) return
    const t = new Terminal({
      fontFamily: '"SF Mono", Menlo, Monaco, monospace',
      fontSize: 12,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      theme: THEME,
    })
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.loadAddon(new WebLinksAddon((_e, url) => window.open(url, '_blank', 'noopener')))
    t.open(el)
    fit.fit()
    // Shift+Enter — новая строка в запросе агента (как Option+Enter), а не отправка
    t.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && e.code === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        termInput('\x1b\r')
        return false
      }
      return true
    })
    const input = t.onData(termInput)
    let detach = () => {}
    attach.current = () => {
      detach()
      const sync = (d: string) => {
        t.reset()
        t.write(d)
      }
      detach = attachTerm({ sync, out: (d) => t.write(d) }, { cols: t.cols, rows: t.rows })
    }
    attach.current()
    // Фокус сам не берём (просьба 2026-11-30): только клик в терминал, иначе клавиши редактора уходят в шелл
    // Картинка из буфера: агенты (Claude Code, Codex) сами берут её из буфера по Ctrl+V — шелл на этом же компьютере
    const paste = (e: ClipboardEvent) => {
      const d = e.clipboardData
      if (!d || d.getData('text/plain') || ![...d.items].some((i) => i.type.startsWith('image/'))) return
      e.preventDefault()
      e.stopPropagation()
      termInput('\x16')
    }
    el.addEventListener('paste', paste, true)
    let raf = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const { cols, rows } = t
        fit.fit()
        if (t.cols !== cols || t.rows !== rows) termResize({ cols: t.cols, rows: t.rows })
      })
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('paste', paste, true)
      input.dispose()
      detach()
      t.dispose()
    }
  }, [available])

  return (
    <div data-agent-term="" className="flex min-h-0 flex-1 flex-col">
      {available ? (
        <div className="relative min-h-0 flex-1 py-1.5 pl-2.5">
          <div ref={box} data-term-screen="" className="h-full w-full" />
          {away && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-panel/90 text-[12px] text-muted">
              Терминал открыт в другой вкладке
              <button type="button" onClick={() => attach.current()} className="rounded-md bg-raised px-2.5 py-1 text-fg ring-1 ring-line hover:bg-hover">Открыть здесь</button>
            </div>
          )}
        </div>
      ) : (
        <p className="p-3 text-[12px] leading-relaxed text-dim">Терминал работает, когда редактор запущен через <code className="text-fg/80">pnpm dev</code>.</p>
      )}
    </div>
  )
}

/** «Заново» на строке вкладок, пока открыт «Чат» */
export function TermRestartButton() {
  const available = useAgentTerm((s) => s.available)
  return (
    <button type="button" data-term-restart="" onClick={termRestart} disabled={!available}
      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted hover:bg-hover hover:text-fg disabled:opacity-0" title="Закрыть шелл и открыть новый: запущенный в нём агент остановится, правки в проекте останутся">
      <RotateCcw size={12} /> Заново
    </button>
  )
}
