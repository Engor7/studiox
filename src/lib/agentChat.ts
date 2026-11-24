/// Чат «Ассистент»: разговор с агентом (Claude Code, Codex), который монтирует командами редактора (lib/commands.ts).
/// Сам агент живёт у dev-сервера (scripts/agent-plugin.ts); эта вкладка показывает разговор и выполняет его команды.
import { create } from 'zustand'
import { COMMANDS, describeCommands, EDITOR_GUIDE, runCommand } from './commands'

export type ChatPart =
  | { kind: 'text'; key: string; text: string }
  /** Вызов команды: run — идёт, ok — готово, error — ошибка; note — коротко о результате, image — кадр */
  | { kind: 'tool'; id: string; name: string; input: Record<string, unknown>; status: 'run' | 'ok' | 'error'; note: string; image: string | null }

export interface ChatMsg {
  role: 'user' | 'assistant'
  parts: ChatPart[]
  error?: boolean
}

export interface AgentInfo {
  id: string
  name: string
  installed: boolean
  /** Как установить, если нет */
  install: string
}

export interface AgentChat {
  open: boolean
  /** Есть dev-сервер с агентами */
  available: boolean
  agents: AgentInfo[]
  /** Выбранный ассистент: у каждого свой разговор */
  agent: string
  messages: ChatMsg[]
  busy: boolean
}

const OPEN_KEY = 'studiox.agentOpen'
const hot = import.meta.hot

export const useAgentChat = create<AgentChat>(() => ({
  open: !!hot && localStorage.getItem(OPEN_KEY) === '1',
  available: !!hot,
  agents: [],
  agent: '',
  messages: [],
  busy: false,
}))

const ag = () => useAgentChat.getState()

export function toggleAgent(open = !ag().open) {
  localStorage.setItem(OPEN_KEY, open ? '1' : '0')
  useAgentChat.setState({ open })
  if (open) hot?.send('studiox:agent-hello', {})
}

export function sendToAgent(text: string) {
  if (!text.trim() || !hot) return
  hot.send('studiox:agent-send', { text })
}
export const stopAgent = () => hot?.send('studiox:agent-stop', {})
export const resetAgent = () => hot?.send('studiox:agent-reset', {})
/** Другой ассистент: его разговор, прежний остаётся у прежнего */
export const pickAgent = (agent: string) => hot?.send('studiox:agent-pick', { agent })

// ---------------- события разговора ----------------

/** Общий вид событий всех агентов (scripts/agent-plugin.ts → AgentEvent) */
type AgentEvent =
  | { type: 'user-text'; text: string }
  | { type: 'text'; key: string; text: string; append?: boolean }
  | { type: 'tool-start'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool-end'; id: string; ok: boolean; text: string; image?: string }
  | { type: 'done'; error?: string }
  | { type: 'agent-error'; text: string }

export const toolTitle = (name: string) => (name === 'shell' ? 'Команда терминала' : COMMANDS.find((c) => c.name === name)?.title ?? name)

const num = (v: unknown) => (typeof v === 'number' ? v.toFixed(1).replace('.', ',') : '')

/** Коротко о результате команды — для строки в чате */
function noteOf(name: string, input: Record<string, unknown>, text: string): string {
  if (name === 'shell') return String(input.command ?? '').slice(0, 80)
  let r: Record<string, unknown> | null = null
  try {
    const v = JSON.parse(text)
    r = v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return ''
  }
  if (!r) return ''
  const out = r.outside ? ' · вылез за кадр' : ''
  switch (name) {
    case 'project_info': return `${(r.layers as unknown[]).length} сл. · ${num(r.duration)} с`
    case 'transcript_get': return `${(r.words as unknown[]).length} слов`
    case 'cut_ranges': case 'roughcut_apply': return `вырезано ${num(r.seconds)} с · ролик ${num(r.duration)} с`
    case 'roughcut_plan': return `${(r.cuts as unknown[]).length} кусков · ${num(r.seconds)} с`
    case 'text_add': return `«${String(r.text ?? '').replace(/\n/g, ' ')}»${out}`
    case 'shape_add': case 'background_add': case 'clip_move': case 'clip_animate': case 'sound_add': case 'sound_look': return `${String(r.name ?? '')}${out}`
    case 'sound_list': return r.categories ? `${(r.categories as unknown[]).length} категорий` : `${String(r.category)} · ${String(r.total)}`
    case 'clip_set': return `${String(input.path)}${out}`
    case 'clip_keys': return `${String(input.path)} · ключей ${String(r.keys)}`
    case 'effect_add': return String(input.type ?? '')
    case 'frame_png': return `${num(r.time)} с`
    case 'catalog': return String(input.what ?? '')
    default: return out.slice(3)
  }
}

function lastAssistant(s: ChatMsg[]): ChatMsg[] {
  const last = s[s.length - 1]
  return last?.role === 'assistant' ? s : [...s, { role: 'assistant', parts: [] }]
}

function updateLast(fn: (m: ChatMsg) => ChatMsg) {
  useAgentChat.setState((s) => {
    const list = lastAssistant(s.messages)
    return { messages: [...list.slice(0, -1), fn(list[list.length - 1])] }
  })
}

function findTool(id: string) {
  for (const m of ag().messages) for (const p of m.parts) if (p.kind === 'tool' && p.id === id) return p
  return null
}

/** Одно событие разговора (живое или из журнала при открытии) */
function apply(e: AgentEvent) {
  if (e.type === 'user-text') {
    useAgentChat.setState((s) => ({ messages: [...s.messages, { role: 'user', parts: [{ kind: 'text', key: `u${s.messages.length}`, text: e.text }] }] }))
  } else if (e.type === 'text') {
    updateLast((m) => {
      const i = m.parts.findIndex((p) => p.kind === 'text' && p.key === e.key)
      if (i < 0) return { ...m, parts: [...m.parts, { kind: 'text', key: e.key, text: e.text }] }
      const p = m.parts[i] as Extract<ChatPart, { kind: 'text' }>
      return { ...m, parts: m.parts.map((x, j) => (j === i ? { ...p, text: e.append ? p.text + e.text : e.text } : x)) }
    })
  } else if (e.type === 'tool-start') {
    if (findTool(e.id)) return
    updateLast((m) => ({ ...m, parts: [...m.parts, { kind: 'tool', id: e.id, name: e.name, input: e.input, status: 'run', note: '', image: null }] }))
  } else if (e.type === 'tool-end') {
    const tool = findTool(e.id)
    if (!tool) return
    const patch = { status: e.ok ? 'ok' : 'error', note: e.ok ? noteOf(tool.name, tool.input, e.text) : e.text.slice(0, 300), image: e.image ?? null } as const
    useAgentChat.setState((s) => ({
      messages: s.messages.map((m) => (m.parts.includes(tool) ? { ...m, parts: m.parts.map((p) => (p === tool ? { ...p, ...patch } : p)) } : m)),
    }))
  } else if (e.type === 'done') {
    if (e.error) updateLast((m) => ({ ...m, error: true, parts: [...m.parts, { kind: 'text', key: `err${Date.now()}`, text: e.error! }] }))
    // Недоделанные вызовы после «Стопа» — не крутятся вечно
    useAgentChat.setState((s) => ({ messages: s.messages.map((m) => ({ ...m, parts: m.parts.map((p) => (p.kind === 'tool' && p.status === 'run' ? { ...p, status: 'error', note: 'остановлено' } : p)) })) }))
  } else if (e.type === 'agent-error') {
    useAgentChat.setState((s) => ({ messages: [...s.messages, { role: 'assistant', error: true, parts: [{ kind: 'text', key: `e${s.messages.length}`, text: e.text }] }] }))
  }
}

// ---------------- связь с dev-сервером ----------------

if (hot) {
  hot.on('studiox:agent-sync', (d: { agents: AgentInfo[]; agent: string; log: AgentEvent[]; busy: boolean }) => {
    useAgentChat.setState({ agents: d.agents, agent: d.agent, messages: [], busy: d.busy })
    for (const e of d.log) apply(e)
  })
  hot.on('studiox:agent-event', (e: AgentEvent) => apply(e))
  hot.on('studiox:agent-busy', (d: { busy: boolean }) => useAgentChat.setState({ busy: d.busy }))
  // Команда агента: выполняется здесь, в открытом проекте
  hot.on('studiox:cmd', async (d: { id: number; name: string; args: Record<string, unknown> }) => {
    try {
      const result = d.name === '__describe' ? { tools: describeCommands(), guide: EDITOR_GUIDE } : await runCommand(d.name, d.args)
      hot.send('studiox:cmd-result', { id: d.id, ok: true, result })
    } catch (e) {
      hot.send('studiox:cmd-result', { id: d.id, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  })
  if (ag().open) hot.send('studiox:agent-hello', {})
}
