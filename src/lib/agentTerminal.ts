/// «Терминал»: шелл пользователя у dev-сервера (scripts/terminal-plugin.ts), в нём любой агент монтирует командами
/// редактора (lib/commands.ts) через сервер MCP. Эта вкладка показывает терминал и выполняет команды агентов.
import { create } from 'zustand'
import { describeCommands, EDITOR_GUIDE, runCommand } from './commands'

export interface AgentTerm {
  open: boolean
  /** Есть dev-сервер с терминалом */
  available: boolean
  /** Ширина колонки, px */
  width: number
  /** Терминал открыли в другой вкладке: эта больше не хозяйка */
  away: boolean
}

const OPEN_KEY = 'studiox.agentOpen'
const WIDTH_KEY = 'studiox.termWidth'
export const TERM_WIDTH = { min: 320, max: 1000, def: 520 }
const hot = import.meta.hot

export const useAgentTerm = create<AgentTerm>(() => ({
  open: !!hot && localStorage.getItem(OPEN_KEY) === '1',
  available: !!hot,
  width: Math.max(TERM_WIDTH.min, Math.min(TERM_WIDTH.max, Number(localStorage.getItem(WIDTH_KEY)) || TERM_WIDTH.def)),
  away: false,
}))

export function toggleTerminal(open = !useAgentTerm.getState().open) {
  localStorage.setItem(OPEN_KEY, open ? '1' : '0')
  useAgentTerm.setState({ open })
}

export function setTermWidth(w: number) {
  const width = Math.round(Math.max(TERM_WIDTH.min, Math.min(TERM_WIDTH.max, w)))
  localStorage.setItem(WIDTH_KEY, String(width))
  useAgentTerm.setState({ width })
}

/** Связь окна терминала с шеллом: снимок экрана при подключении, потом поток */
export interface TermLink {
  sync: (data: string) => void
  out: (data: string) => void
}
let link: TermLink | null = null

/** Окно терминала подключилось: эта вкладка — хозяйка, шелл присылает снимок экрана */
export function attachTerm(l: TermLink, size: { cols: number; rows: number }) {
  link = l
  useAgentTerm.setState({ away: false })
  hot?.send('studiox:term-hello', size)
  return () => {
    if (link === l) link = null
  }
}
export const termInput = (data: string) => hot?.send('studiox:term-in', { data })
export const termResize = (size: { cols: number; rows: number }) => hot?.send('studiox:term-resize', size)
export const termRestart = () => hot?.send('studiox:term-restart', {})

if (hot) {
  hot.on('studiox:term-sync', (d: { data: string }) => link?.sync(d.data))
  hot.on('studiox:term-out', (d: { data: string }) => link?.out(d.data))
  hot.on('studiox:term-away', () => useAgentTerm.setState({ away: true }))
  // Команда агента: выполняется здесь, в открытом проекте
  hot.on('studiox:cmd', async (d: { id: number; name: string; args: Record<string, unknown> }) => {
    try {
      const result = d.name === '__describe' ? { tools: describeCommands(), guide: EDITOR_GUIDE } : await runCommand(d.name, d.args)
      hot.send('studiox:cmd-result', { id: d.id, ok: true, result })
    } catch (e) {
      hot.send('studiox:cmd-result', { id: d.id, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  })
}
