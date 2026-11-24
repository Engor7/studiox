/// Ассистенты монтажа: чат в редакторе ↔ агент в фоне (Claude Code, Codex) ↔ команды редактора через MCP.
/// Работают по подписке пользователя, без ключа API. Только у dev-сервера: у собранного редактора бэкенда нет.
/// Вкладка с открытым чатом — «хозяйка»: команды агента выполняются в ней (src/lib/agentChat.ts).
/// Каждый агент — переводчик своего потока событий в общий вид (AgentEvent): чат показывает всех одинаково.
/// Новый агент — запись в AGENTS: как запустить ход и как понять его поток.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type { Plugin, WebSocketClient } from 'vite'

/** Кто он здесь. Лежит AGENTS.md и CLAUDE.md в рабочей папке агента и идёт в системный промпт Claude. Подробности редактора — editor_guide. */
const PROMPT = `Ты — ассистент монтажа в видеоредакторе StudioX, встроенный чат рядом с таймлайном. Пользователь монтирует короткие ролики (рилсы) и моушн-графику.
- Работай только инструментами MCP studiox: они меняют открытый проект, пользователь видит правки сразу и может отменить (⌘Z). Файлы, терминал и интернет не нужны и не используются.
- В начале разговора вызови editor_guide: там устройство редактора, единицы и приёмы. Перед правками — project_info.
- Списки эффектов, анимаций, шрифтов, звуков — только из catalog и sound_list: они полные и свежие, имена не угадывай.
- После заметной правки смотри результат frame_png и исправляй, если плохо (текст вылез, закрывает лицо, нечитаем).
- Общайся по-русски, коротко и по делу: что сделал и что посмотреть. Не пересказывай вызовы инструментов — их видно в чате.
- Чего нельзя сделать командами (импорт своих файлов, экспорт, вырезание объекта, трекинг, карусели, счётчик, 3D) — скажи, где это в интерфейсе.
- Просьба неясна или есть несколько разумных вариантов оформления — сделай лучший и предложи альтернативу одной строкой, а не спрашивай заранее.`

/** Событие разговора в общем виде: его хранит журнал и показывает чат */
export type AgentEvent =
  | { type: 'user-text'; text: string }
  /** Текст ответа: key — блок; append — кусок потока, иначе весь текст блока */
  | { type: 'text'; key: string; text: string; append?: boolean }
  | { type: 'tool-start'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool-end'; id: string; ok: boolean; text: string; image?: string }
  | { type: 'done'; error?: string }
  | { type: 'agent-error'; text: string }

interface Mcp { url: string; token: string; script: string }

interface Runner {
  write?: (text: string) => void
  /** Процесс жив и примет следующий ход */
  alive?: () => boolean
  stop: () => void
  kill: () => void
}

interface AgentDef {
  id: string
  name: string
  /** Программа в PATH */
  bin: string
  install: string
  /** Один ход разговора: text — сообщение пользователя. Сессию агент помнит сам (session). */
  run: (ctx: { text: string; mcp: Mcp; cwd: string; session: { id: string | null }; emit: (e: AgentEvent) => void; done: (error?: string) => void }) => Runner
  /** Держит один процесс на разговор (Claude) — следующий ход пишется в него же */
  persistent?: boolean
}

type Raw = Record<string, unknown>

/** Строки JSON из потока процесса */
function lines(p: ChildProcess, on: (m: Raw) => void) {
  let buf = ''
  p.stdout?.on('data', (d: Buffer) => {
    buf += d.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith('{')) continue
      try {
        on(JSON.parse(line))
      } catch {
        // не JSON — служебная строка
      }
    }
  })
}

const PREFIX = 'mcp__studiox__'
type Block = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean; content?: unknown; source?: { media_type: string; data: string }; data?: string; mimeType?: string }

/** Ответ инструмента (MCP-содержимое): текст и первая картинка */
function contentOf(content: unknown): { text: string; image?: string } {
  const items = Array.isArray(content) ? (content as Block[]) : [{ type: 'text', text: String(content ?? '') }]
  const text = items.filter((x) => x.type === 'text').map((x) => x.text).join('\n')
  const img = items.find((x) => x.type === 'image')
  const image = img ? (img.source ? `data:${img.source.media_type};base64,${img.source.data}` : `data:${img.mimeType ?? 'image/png'};base64,${img.data}`) : undefined
  return { text, ...(image ? { image } : {}) }
}

const AGENTS: AgentDef[] = [
  {
    id: 'claude',
    name: 'Claude',
    bin: 'claude',
    install: 'Установи Claude Code (claude.com/claude-code) и войди: claude, затем /login.',
    persistent: true,
    run({ mcp, cwd, session, emit, done }) {
      const config = { mcpServers: { studiox: { command: process.execPath, args: [mcp.script], env: { STUDIOX_URL: mcp.url, STUDIOX_TOKEN: mcp.token } } } }
      // Процесс упал — новый продолжает тот же разговор
      const p = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        '--mcp-config', JSON.stringify(config), '--strict-mcp-config', '--allowedTools', 'mcp__studiox', '--tools', '', '--append-system-prompt', PROMPT,
        ...(session.id ? ['--resume', session.id] : [])], { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
      // Номер блока потока = номер блока в сообщении (считая размышления): по нему живой текст заменяется окончательным
      let current = ''
      const count = new Map<string, number>()
      const tools = new Set<string>()
      lines(p, (m) => {
        if (m.type === 'system' && m.subtype === 'init' && m.session_id) session.id = String(m.session_id)
        else if (m.type === 'stream_event') {
          const ev = m.event as { type: string; message?: { id: string }; index?: number; delta?: { type: string; text?: string } }
          if (ev.type === 'message_start' && ev.message) current = ev.message.id
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) emit({ type: 'text', key: `${current}:${ev.index}`, text: ev.delta.text, append: true })
        } else if (m.type === 'assistant') {
          const msg = m.message as { id: string; content: Block[] }
          let k = count.get(msg.id) ?? 0
          for (const b of msg.content) {
            if (b.type === 'text' && b.text) emit({ type: 'text', key: `${msg.id}:${k}`, text: b.text })
            if (b.type === 'tool_use' && b.id && !tools.has(b.id)) {
              tools.add(b.id)
              emit({ type: 'tool-start', id: b.id, name: (b.name ?? '').replace(PREFIX, ''), input: b.input ?? {} })
            }
            k++
          }
          count.set(msg.id, k)
        } else if (m.type === 'user') {
          const msg = m.message as { content: Block[] | string }
          if (Array.isArray(msg.content)) for (const b of msg.content) if (b.type === 'tool_result' && b.tool_use_id) emit({ type: 'tool-end', id: b.tool_use_id, ok: !b.is_error, ...contentOf(b.content) })
        } else if (m.type === 'result') {
          // Остановлено «Стопом» — не ошибка
          done(m.is_error && m.subtype === 'success' ? String(m.result ?? 'Ошибка') : undefined)
        }
      })
      return {
        write: (text) => p.stdin?.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n'),
        stop: () => p.stdin?.write(JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } }) + '\n'),
        kill: () => p.kill(),
        alive: () => p.exitCode === null && p.signalCode === null,
        ...watch(p, emit, done),
      }
    },
  },
  {
    id: 'codex',
    name: 'Codex',
    bin: 'codex',
    install: 'Установи Codex CLI (npm i -g @openai/codex) и войди: codex login.',
    run({ text, mcp, cwd, session, emit, done }) {
      const conf = ['-c', `mcp_servers.studiox.command=${JSON.stringify(process.execPath)}`, '-c', `mcp_servers.studiox.args=[${JSON.stringify(mcp.script)}]`,
        '-c', `mcp_servers.studiox.env={STUDIOX_URL=${JSON.stringify(mcp.url)},STUDIOX_TOKEN=${JSON.stringify(mcp.token)}}`]
      // Песочница «только чтение» в пустой рабочей папке: команды терминала ничего не испортят, монтаж — через MCP
      const base = ['--json', '--skip-git-repo-check', '-s', 'read-only', ...conf]
      const args = session.id ? ['exec', 'resume', ...base, session.id, text] : ['exec', ...base, '-C', cwd, text]
      const p = spawn('codex', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      lines(p, (m) => {
        const item = m.item as { id: string; type: string; text?: string; tool?: string; arguments?: Record<string, unknown>; result?: { content?: unknown } | null; error?: { message?: string } | null; command?: string; aggregated_output?: string; exit_code?: number } | undefined
        if (m.type === 'thread.started') session.id = String(m.thread_id)
        else if (m.type === 'item.started' && item?.type === 'mcp_tool_call') emit({ type: 'tool-start', id: item.id, name: item.tool ?? '', input: item.arguments ?? {} })
        else if (m.type === 'item.started' && item?.type === 'command_execution') emit({ type: 'tool-start', id: item.id, name: 'shell', input: { command: item.command } })
        else if (m.type === 'item.completed' && item) {
          if (item.type === 'agent_message' && item.text) emit({ type: 'text', key: item.id, text: item.text })
          if (item.type === 'mcp_tool_call') emit({ type: 'tool-end', id: item.id, ok: !item.error, ...(item.error ? { text: item.error.message ?? 'Ошибка' } : contentOf(item.result?.content)) })
          if (item.type === 'command_execution') emit({ type: 'tool-end', id: item.id, ok: item.exit_code === 0, text: (item.aggregated_output ?? '').slice(0, 300) })
        } else if (m.type === 'turn.completed') done()
        else if (m.type === 'turn.failed') done(String((m.error as { message?: string })?.message ?? 'Ход не удался'))
      })
      return { stop: () => p.kill('SIGINT'), kill: () => p.kill(), ...watch(p, emit, done) }
    },
  },
]

/** Процесс упал или не запустился: ход не должен висеть */
function watch(p: ChildProcess, emit: (e: AgentEvent) => void, done: (error?: string) => void): Partial<Runner> {
  let stderr = ''
  p.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-3000)))
  p.on('error', (e: NodeJS.ErrnoException) => done(e.code === 'ENOENT' ? 'Программа агента не найдена' : `Агент не запустился: ${e.message}`))
  p.on('exit', (code, signal) => {
    if (signal === 'SIGINT' || signal === 'SIGTERM') return done()
    const tail = stderr.split('\n').filter((l) => l.trim() && !/^WARNING|Reading additional input/.test(l)).slice(-3).join(' ')
    done(code ? `Агент завершился (код ${code}). ${tail}`.trim() : undefined)
  })
  void emit
  return {}
}

function installed(bin: string) {
  try {
    execFileSync('/bin/sh', ['-lc', `command -v ${bin}`], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** Разговор с одним агентом */
interface Chat {
  log: AgentEvent[]
  busy: boolean
  session: { id: string | null }
  runner: Runner | null
}

export function agentPlugin(): Plugin {
  return {
    name: 'studiox-agent',
    apply: 'serve',
    configureServer(server) {
      const token = randomUUID()
      const script = fileURLToPath(new URL('./studiox-mcp.mjs', import.meta.url))
      const work = join(homedir(), '.studiox', 'agent')
      mkdirSync(work, { recursive: true })
      // Codex читает AGENTS.md, Claude Code — CLAUDE.md из рабочей папки
      for (const f of ['AGENTS.md', 'CLAUDE.md']) writeFileSync(join(work, f), `${PROMPT}\n`)
      const list = AGENTS.map((a) => ({ id: a.id, name: a.name, installed: installed(a.bin), install: a.install }))

      let owner: WebSocketClient | null = null
      let agent = list.find((a) => a.installed)?.id ?? 'claude'
      const chats = new Map<string, Chat>(AGENTS.map((a) => [a.id, { log: [], busy: false, session: { id: null }, runner: null }]))
      let seq = 0
      const pending = new Map<number, (r: { ok: boolean; result?: unknown; error?: string }) => void>()

      const sync = (to = owner) => {
        const c = chats.get(agent)!
        to?.send('studiox:agent-sync', { agents: list, agent, log: c.log, busy: c.busy })
      }
      const url = () => `http://localhost:${(server.httpServer?.address() as AddressInfo | null)?.port ?? 5174}`

      function turn(id: string, text: string) {
        const def = AGENTS.find((a) => a.id === id)!
        const chat = chats.get(id)!
        const emit = (e: AgentEvent) => {
          // Кусок потока не хранится: окончательный текст блока придёт целиком
          if (!(e.type === 'text' && e.append)) chat.log.push(e)
          if (agent === id) owner?.send('studiox:agent-event', e)
        }
        let finished = false
        const done = (error?: string) => {
          if (finished && !def.persistent) return
          finished = true
          if (!chat.busy) return
          chat.busy = false
          emit({ type: 'done', ...(error ? { error } : {}) })
          if (agent === id) owner?.send('studiox:agent-busy', { busy: false })
        }
        emit({ type: 'user-text', text })
        chat.busy = true
        if (agent === id) owner?.send('studiox:agent-busy', { busy: true })
        if (!list.find((a) => a.id === id)!.installed) return done(`${def.name} не установлен. ${def.install}`)
        const ctx = { text, mcp: { url: url(), token, script }, cwd: work, session: chat.session, emit, done }
        if (def.persistent) {
          if (!chat.runner?.alive?.()) chat.runner = def.run(ctx)
          finished = false
          chat.runner.write?.(text)
        } else {
          chat.runner = def.run(ctx)
        }
      }

      server.ws.on('studiox:agent-hello', (_d: unknown, client: WebSocketClient) => {
        owner = client
        sync(client)
      })
      server.ws.on('studiox:agent-pick', (d: { agent: string }, client: WebSocketClient) => {
        owner = client
        if (chats.has(d?.agent)) agent = d.agent
        sync(client)
      })
      server.ws.on('studiox:agent-send', (d: { text: string }, client: WebSocketClient) => {
        owner = client
        const text = String(d?.text ?? '').trim()
        if (text && !chats.get(agent)!.busy) turn(agent, text)
      })
      server.ws.on('studiox:agent-stop', () => {
        const c = chats.get(agent)!
        if (c.busy) c.runner?.stop()
      })
      server.ws.on('studiox:agent-reset', (_d: unknown, client: WebSocketClient) => {
        owner = client
        const c = chats.get(agent)!
        c.runner?.kill()
        chats.set(agent, { log: [], busy: false, session: { id: null }, runner: null })
        sync(client)
      })
      server.ws.on('studiox:cmd-result', (d: { id: number; ok: boolean; result?: unknown; error?: string }) => {
        pending.get(d.id)?.(d)
        pending.delete(d.id)
      })

      // Команда от сервера MCP → вкладка-хозяйка → ответ. Ключ запуска: чужая страница в браузере сюда не достучится.
      server.middlewares.use('/__studiox/cmd', (req, res) => {
        const reply = (status: number, body: unknown) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(body))
        }
        if (req.method !== 'POST' || req.headers['x-studiox-token'] !== token) return reply(403, { ok: false, error: 'Нет доступа' })
        let body = ''
        req.on('data', (c: Buffer) => (body += c))
        req.on('end', () => {
          let cmd: { name: string; args: unknown }
          try {
            cmd = JSON.parse(body)
          } catch {
            return reply(400, { ok: false, error: 'Плохой запрос' })
          }
          if (!owner) return reply(200, { ok: false, error: 'Редактор StudioX не открыт: открой вкладку с редактором и чат «Ассистент»' })
          const id = ++seq
          const timer = setTimeout(() => {
            pending.delete(id)
            reply(200, { ok: false, error: 'Редактор не ответил за 15 минут' })
          }, 15 * 60 * 1000)
          pending.set(id, (r) => {
            clearTimeout(timer)
            reply(200, r)
          })
          owner.send('studiox:cmd', { id, name: cmd.name, args: cmd.args ?? {} })
        })
      })

      server.httpServer?.on('close', () => chats.forEach((c) => c.runner?.kill()))
    },
  }
}
