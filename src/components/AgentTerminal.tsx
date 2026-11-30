import { useEffect, useRef } from 'react'
import { RotateCcw, SquareTerminal, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { attachTerm, setTermWidth, termInput, termResize, termRestart, toggleTerminal, useAgentTerm } from '../lib/agentTerminal'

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
 * «Терминал»: колонка слева от холста. Обычный шелл, в нём запускают любого агента (claude, codex…) — он монтирует
 * открытый проект командами редактора, правки видны сразу и отменяются ⌘Z. Ширина — перетаскиванием правого края.
 */
export function AgentTerminal() {
  const open = useAgentTerm((s) => s.open)
  const available = useAgentTerm((s) => s.available)
  const width = useAgentTerm((s) => s.width)
  const away = useAgentTerm((s) => s.away)
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const attach = useRef<() => void>(() => {})

  useEffect(() => {
    const el = box.current
    if (!open || !available || !el) return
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
    term.current = t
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
    t.focus()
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
      term.current = null
    }
  }, [open, available])

  if (!open) return null
  const drag = (e: React.PointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX
    const w0 = width
    const move = (m: PointerEvent) => setTermWidth(w0 + m.clientX - x0)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <aside data-agent-term="" style={{ width }} className="relative flex shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <SquareTerminal size={14} className="text-accent" />
        <span className="text-[12.5px] font-semibold">Терминал</span>
        <button type="button" data-term-restart="" onClick={() => {
          termRestart()
          term.current?.focus()
        }} disabled={!available}
          className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted hover:bg-hover hover:text-fg disabled:opacity-0" title="Закрыть шелл и открыть новый: запущенный в нём агент остановится, правки в проекте останутся">
          <RotateCcw size={12} /> Заново
        </button>
        <button type="button" onClick={() => toggleTerminal(false)} className="text-muted hover:text-fg" title="Скрыть терминал: шелл и агент в нём продолжают работать">
          <X size={15} />
        </button>
      </div>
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
      <div data-term-resize="" onPointerDown={drag} className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize" title="Ширина терминала" />
    </aside>
  )
}
