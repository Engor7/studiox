/// «Терминал»: шелл пользователя у dev-сервера (scripts/terminal-plugin.ts), в нём любой агент монтирует командами
/// редактора (lib/commands.ts) через сервер MCP. Терминал — вкладка «Чат» правой панели; эта вкладка браузера выполняет команды агентов.
import { create } from 'zustand'
import { describeCommands, EDITOR_GUIDE, runCommand } from './commands'

export interface AgentTerm {
  /** Есть dev-сервер с терминалом */
  available: boolean
  /** Терминал открыли в другой вкладке: эта больше не хозяйка */
  away: boolean
}

const hot = import.meta.hot

export const useAgentTerm = create<AgentTerm>(() => ({
  available: !!hot,
  away: false,
}))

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
