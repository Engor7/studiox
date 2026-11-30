#!/usr/bin/env node
/// Сервер MCP StudioX (stdio): агент зовёт команды редактора, сервер передаёт их через dev-сервер Vite
/// в открытую вкладку (src/lib/agentTerminal.ts) и возвращает ответ. Кадры (frame_png) — картинками: модель их видит.
/// Адрес и ключ dev-сервера — STUDIOX_URL и STUDIOX_TOKEN, а без них — ~/.studiox/agent/server.json, который пишет
/// dev-сервер при запуске: так сервер подключается к любому агенту одной строкой «node studiox-mcp.mjs».
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import readline from 'node:readline'

/** Читается при каждом вызове: dev-сервер мог перезапуститься с новым ключом */
function server() {
  if (process.env.STUDIOX_URL && process.env.STUDIOX_TOKEN) return { url: process.env.STUDIOX_URL, token: process.env.STUDIOX_TOKEN }
  try {
    return JSON.parse(readFileSync(join(homedir(), '.studiox', 'agent', 'server.json'), 'utf8'))
  } catch {
    return { url: 'http://localhost:5174', token: '' }
  }
}

async function call(name, args = {}) {
  const { url, token } = server()
  let r
  try {
    r = await fetch(`${url}/__studiox/cmd`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studiox-token': token }, body: JSON.stringify({ name, args }) })
  } catch {
    throw new Error(`Редактор StudioX недоступен: запущен ли pnpm dev (${url})?`)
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
