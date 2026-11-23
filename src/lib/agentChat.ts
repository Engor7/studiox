/// Чат «Ассистент»: разговор с Claude Code, который монтирует командами редактора (lib/commands.ts).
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

export interface AgentChat {
  open: boolean
  /** Есть dev-сервер с агентом */
  available: boolean
  messages: ChatMsg[]
  busy: boolean
}

const OPEN_KEY = 'studiox.agentOpen'
const hot = import.meta.hot

export const useAgentChat = create<AgentChat>(() => ({
  open: !!hot && localStorage.getItem(OPEN_KEY) === '1',
  available: !!hot,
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

// ---------------- разбор потока Claude Code ----------------

const PREFIX = 'mcp__studiox__'
export const toolTitle = (name: string) => COMMANDS.find((c) => c.name === name)?.title ?? name

/** Где в сообщении модели какой блок: номер блока потока = номер блока в сообщении */
let current = ''
const blockCount = new Map<string, number>()

type Block = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean; content?: unknown }

const num = (v: unknown) => (typeof v === 'number' ? v.toFixed(1).replace('.', ',') : '')

/** Коротко о результате команды — для строки в чате */
function noteOf(name: string, input: Record<string, unknown>, text: string): string {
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
    case 'shape_add': case 'background_add': case 'clip_move': case 'clip_animate': return `${String(r.name ?? '')}${out}`
    case 'clip_set': return `${String(input.path)}${out}`
    case 'clip_keys': return `${String(input.path)} · ключей ${String(r.keys)}`
    case 'effect_add': return String(input.type ?? '')
    case 'frame_png': return `${num(r.time)} с`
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

function upsertText(key: string, text: string, append: boolean) {
  updateLast((m) => {
    const i = m.parts.findIndex((p) => p.kind === 'text' && p.key === key)
    if (i < 0) return { ...m, parts: [...m.parts, { kind: 'text', key, text }] }
    const p = m.parts[i] as Extract<ChatPart, { kind: 'text' }>
    return { ...m, parts: m.parts.map((x, j) => (j === i ? { ...p, text: append ? p.text + text : text } : x)) }
  })
}

function patchTool(id: string, patch: Partial<Extract<ChatPart, { kind: 'tool' }>>) {
  useAgentChat.setState((s) => ({
    messages: s.messages.map((m) => (m.parts.some((p) => p.kind === 'tool' && p.id === id) ? { ...m, parts: m.parts.map((p) => (p.kind === 'tool' && p.id === id ? { ...p, ...patch } : p)) } : m)),
  }))
}

function findTool(id: string) {
  for (const m of ag().messages) for (const p of m.parts) if (p.kind === 'tool' && p.id === id) return p
  return null
}

/** Одно событие разговора (живое или из журнала при открытии) */
function apply(e: Record<string, unknown>) {
  const type = e.type
  if (type === 'user-text') {
    useAgentChat.setState((s) => ({ messages: [...s.messages, { role: 'user', parts: [{ kind: 'text', key: `u${s.messages.length}`, text: String(e.text) }] }] }))
  } else if (type === 'stream_event') {
    const ev = e.event as { type: string; message?: { id: string }; index?: number; delta?: { type: string; text?: string } }
    if (ev.type === 'message_start' && ev.message) current = ev.message.id
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) upsertText(`${current}:${ev.index}`, ev.delta.text, true)
  } else if (type === 'assistant') {
    const msg = e.message as { id: string; content: Block[] }
    let k = blockCount.get(msg.id) ?? 0
    for (const b of msg.content) {
      if (b.type === 'text' && b.text) upsertText(`${msg.id}:${k}`, b.text, false)
      if (b.type === 'tool_use' && b.id && !findTool(b.id)) {
        const name = (b.name ?? '').replace(PREFIX, '')
        updateLast((m) => ({ ...m, parts: [...m.parts, { kind: 'tool', id: b.id!, name, input: b.input ?? {}, status: 'run', note: '', image: null }] }))
      }
      k++
    }
    blockCount.set(msg.id, k)
  } else if (type === 'user') {
    const msg = e.message as { content: Block[] | string }
    if (!Array.isArray(msg.content)) return
    for (const b of msg.content) {
      if (b.type !== 'tool_result' || !b.tool_use_id) continue
      const tool = findTool(b.tool_use_id)
      if (!tool) continue
      const items = Array.isArray(b.content) ? (b.content as Block[]) : [{ type: 'text', text: String(b.content ?? '') }]
      const text = items.filter((x) => x.type === 'text').map((x) => x.text).join('\n')
      const img = items.find((x) => x.type === 'image') as { source?: { media_type: string; data: string }; data?: string; mimeType?: string } | undefined
      const image = img ? (img.source ? `data:${img.source.media_type};base64,${img.source.data}` : `data:${img.mimeType};base64,${img.data}`) : null
      patchTool(b.tool_use_id, { status: b.is_error ? 'error' : 'ok', note: b.is_error ? text.slice(0, 300) : noteOf(tool.name, tool.input, text), image })
    }
  } else if (type === 'result') {
    // Остановлено «Стопом» — ничего не пишем; другая ошибка — строкой
    const r = e as { subtype?: string; is_error?: boolean; result?: string }
    if (r.is_error && r.subtype === 'success' && r.result) updateLast((m) => ({ ...m, error: true, parts: [...m.parts, { kind: 'text', key: `err${Date.now()}`, text: r.result! }] }))
    // Недоделанные вызовы после «Стопа» — не крутятся вечно
    useAgentChat.setState((s) => ({ messages: s.messages.map((m) => ({ ...m, parts: m.parts.map((p) => (p.kind === 'tool' && p.status === 'run' ? { ...p, status: 'error', note: 'остановлено' } : p)) })) }))
  } else if (type === 'agent-error') {
    useAgentChat.setState((s) => ({ messages: [...s.messages, { role: 'assistant', error: true, parts: [{ kind: 'text', key: `e${s.messages.length}`, text: String(e.text) }] }] }))
  }
}

// ---------------- связь с dev-сервером ----------------

if (hot) {
  hot.on('studiox:agent-sync', (d: { log: Record<string, unknown>[]; busy: boolean }) => {
    blockCount.clear()
    useAgentChat.setState({ messages: [], busy: d.busy })
    for (const e of d.log) apply(e)
  })
  hot.on('studiox:agent-event', (e: Record<string, unknown>) => apply(e))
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
