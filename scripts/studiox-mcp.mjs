#!/usr/bin/env node
/// Сервер MCP StudioX (stdio): Claude Code или Codex зовут команды редактора, сервер передаёт их через dev-сервер Vite
/// в открытую вкладку (src/lib/agentBridge.ts) и возвращает ответ. Кадры (frame_png) — картинками: модель их видит.
/// Запускает его сам агент: STUDIOX_URL — адрес dev-сервера, STUDIOX_TOKEN — ключ этого запуска dev-сервера.
import readline from 'node:readline'

const URL_ = process.env.STUDIOX_URL || 'http://localhost:5174'
const TOKEN = process.env.STUDIOX_TOKEN || ''

async function call(name, args = {}) {
  let r
  try {
    r = await fetch(`${URL_}/__studiox/cmd`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studiox-token': TOKEN }, body: JSON.stringify({ name, args }) })
  } catch {
    throw new Error(`Редактор StudioX недоступен: запущен ли pnpm dev (${URL_})?`)
  }
  const out = await r.json()
  if (!out.ok) throw new Error(out.error || 'Ошибка редактора')
  return out.result
}

let described = null
const describe = async () => (described ??= await call('__describe'))

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n')
const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
const error = (id, message) => send({ jsonrpc: '2.0', id, error: { code: -32000, message } })

async function handle(m) {
  if (m.method === 'initialize') {
    let instructions = ''
    try {
      instructions = (await describe()).guide
    } catch {}
    return reply(m.id, { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'studiox', version: '1.0.0' }, ...(instructions ? { instructions } : {}) })
  }
  if (m.method === 'tools/list') {
    const d = await describe()
    return reply(m.id, { tools: d.tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema })) })
  }
  if (m.method === 'tools/call') {
    const { name, arguments: args } = m.params
    try {
      const result = await call(name, args ?? {})
      // Кадр — картинкой, остальное ответа — текстом
      if (result && typeof result === 'object' && typeof result.png === 'string') {
        const { png, ...rest } = result
        return reply(m.id, { content: [{ type: 'image', data: png, mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(rest) }] })
      }
      return reply(m.id, { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] })
    } catch (e) {
      return reply(m.id, { content: [{ type: 'text', text: e.message }], isError: true })
    }
  }
  if (m.method === 'ping') return reply(m.id, {})
  if (m.id !== undefined) error(m.id, `Метод ${m.method} не поддержан`)
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let m
  try {
    m = JSON.parse(line)
  } catch {
    return
  }
  handle(m).catch((e) => m.id !== undefined && error(m.id, e.message))
})
