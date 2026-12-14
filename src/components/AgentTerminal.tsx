import { useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { attachTerm, termInput, termResize, termRestart, useAgentTerm } from '../lib/agentTerminal'
import { themeColor, useTheme, type Theme } from '../lib/theme'

const DARK = {
  foreground: '#d0d6e0',
  cursor: '#f4f5f7',
  selectionBackground: '#3d8bff40',
  black: '#262626', red: '#ff5f73', green: '#3ddc97', yellow: '#ffb547', blue: '#6aa8ff', magenta: '#c792ff', cyan: '#5fd7e0', white: '#c9c9d4',
  brightBlack: '#5b5f66', brightRed: '#ff8494', brightGreen: '#6ff0b5', brightYellow: '#ffcd7a', brightBlue: '#94c0ff', brightMagenta: '#dab3ff', brightCyan: '#8ce6ec', brightWhite: '#ffffff',
}
/** Светлая тема: фон панели, цвета темнее — читаются на светлом; «белый» у светлых терминалов принято делать тёмным */
const LIGHT = {
  foreground: '#141414',
  cursor: '#141414',
  selectionBackground: '#2f74e833',
  black: '#141414', red: '#d42f49', green: '#11895a', yellow: '#9a6400', blue: '#2563c9', magenta: '#8743cf', cyan: '#0c7f8a', white: '#5f5f6c',
  brightBlack: '#8a8a96', brightRed: '#e2475f', brightGreen: '#16a06a', brightYellow: '#b57800', brightBlue: '#3b7be0', brightMagenta: '#9d5ae2', brightCyan: '#139aa6', brightWhite: '#2a2a33',
}
const THEMES: Record<Theme, typeof DARK> = { dark: DARK, light: LIGHT }

function terminalTheme(theme: Theme) {
  const background = themeColor('panel')
  return { ...THEMES[theme], background, cursorAccent: background }
}

/** Свои цвета шелла и агентов (подсказка, 256 цветов) рассчитаны на тёмный фон: на светлом xterm сам затемняет бледные до читаемых */
const CONTRAST: Record<Theme, number> = { dark: 1, light: 4.5 }

/**
 * «Чат»: вкладка левой панели с терминалом. Обычный шелл, в нём запускают любого агента (claude, codex…) — он монтирует
 * открытый проект командами редактора, правки видны сразу и отменяются ⌘Z. Шелл живёт и при другой вкладке.
 */
export function AgentTerminal() {
  const available = useAgentTerm((s) => s.available)
  const away = useAgentTerm((s) => s.away)
  const [problem, setProblem] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const attach = useRef<() => void>(() => {})
  const term = useRef<Terminal | null>(null)
  const theme = useTheme((s) => s.theme)

  useEffect(() => {
    const el = box.current
    if (!available || !el) return
    const t = new Terminal({
      fontFamily: '"SF Mono", Menlo, Monaco, monospace',
      fontSize: 12,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorInactiveStyle: 'none',
      scrollback: 5000,
      theme: terminalTheme(useTheme.getState().theme),
      minimumContrastRatio: CONTRAST[useTheme.getState().theme],
    })
    term.current = t
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.loadAddon(new WebLinksAddon((_e, url) => window.open(url, '_blank', 'noopener')))
    t.open(el)
    fit.fit()
    let timer: number | undefined
    let blocked = false
    const ack = () => {
      window.clearTimeout(timer)
      timer = undefined
    }
    const fail = (message: string) => {
      ack()
      blocked = true
      t.blur()
      setProblem(message)
    }
    const disconnected = () => fail('Нет связи с терминалом')
    const error = () => fail('Не удалось запустить терминал')
    const waitForReply = () => {
      timer ??= window.setTimeout(disconnected, 5000)
    }
    const send = (data: string) => {
      if (blocked || useAgentTerm.getState().away) return
      waitForReply()
      termInput(data)
    }
    // Shift+Enter — новая строка в запросе агента (как Option+Enter), а не отправка
    t.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && e.code === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        send('\x1b\r')
        return false
      }
      return true
    })
    const input = t.onData(send)
    let detach = () => {}
    attach.current = () => {
      detach()
      ack()
      blocked = false
      setProblem('')
      waitForReply()
      const sync = (d: string) => {
        ack()
        blocked = false
        setProblem('')
        t.reset()
        t.write(d)
      }
      detach = attachTerm({ sync, out: (d) => t.write(d), ack, error }, { cols: t.cols, rows: t.rows })
    }
    attach.current()
    // Возврат из кэша страницы или обновление модулей может оставить старый экран без канала ввода.
    // Запрашиваем снимок того же шелла. Не перехватываем терминал у другой вкладки.
    const reconnect = () => {
      if (!useAgentTerm.getState().away) attach.current()
    }
    const show = (e: PageTransitionEvent) => { if (e.persisted) reconnect() }
    window.addEventListener('pageshow', show)
    import.meta.hot?.on('vite:afterUpdate', reconnect)
    import.meta.hot?.on('vite:ws:disconnect', disconnected)
    // Фокус сам не берём (просьба 2026-11-30): только клик в терминал, иначе клавиши редактора уходят в шелл
    // Картинка из буфера: агенты (Claude Code, Codex) сами берут её из буфера по Ctrl+V — шелл на этом же компьютере
    const paste = (e: ClipboardEvent) => {
      const d = e.clipboardData
      if (!d || d.getData('text/plain') || ![...d.items].some((i) => i.type.startsWith('image/'))) return
      e.preventDefault()
      e.stopPropagation()
      send('\x16')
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
      window.clearTimeout(timer)
      window.removeEventListener('pageshow', show)
      import.meta.hot?.off('vite:afterUpdate', reconnect)
      import.meta.hot?.off('vite:ws:disconnect', disconnected)
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('paste', paste, true)
      input.dispose()
      detach()
      t.dispose()
      term.current = null
    }
  }, [available])

  useEffect(() => {
    if (!term.current) return
    term.current.options.theme = terminalTheme(theme)
    term.current.options.minimumContrastRatio = CONTRAST[theme]
  }, [theme])

  return (
    <div data-agent-term="" className="flex min-h-0 flex-1 flex-col">
      {available ? (
        <div className="group relative min-h-0 flex-1 py-1.5 pl-2.5 pr-6"
          onClick={e => {
            // xterm сам обрабатывает сетку символов. Свободное место и поля тоже принадлежат «Чату».
            if (!away && !problem && !(e.target as Element).closest('button, a')) term.current?.focus()
          }}>
          <div ref={box} data-term-screen="" className="h-full w-full" />
          {/* «Заново» — в углу самого терминала (просьба 2026-12-09), а не на строке вкладок; под него полоса
              справа (pr-6) — буквы терминала до значка не доходят */}
          <button type="button" data-term-restart="" aria-label="Заново" onClick={termRestart}
            className="absolute right-0.5 top-1.5 flex size-5 items-center justify-center text-muted opacity-50 transition-opacity hover:bg-hover hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
            title="Заново: закрыть шелл и открыть новый. Запущенный в нём агент остановится, правки в проекте останутся">
            <RotateCcw size={13} />
          </button>
          {(away || problem) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-panel/90 text-[12px] text-muted">
              {away ? 'Терминал открыт в другой вкладке' : problem}
              <button type="button" data-term-reconnect="" onClick={() => { attach.current(); term.current?.focus() }}
                className="bg-raised px-2.5 py-1 text-fg ring-1 ring-line hover:bg-hover">
                {away ? 'Открыть здесь' : 'Подключиться снова'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="p-3 text-[12px] leading-relaxed text-dim">Терминал работает, когда редактор запущен через <code className="text-fg/80">pnpm dev</code>.</p>
      )}
    </div>
  )
}
