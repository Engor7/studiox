/// Ассистент монтажа: чат в редакторе ↔ Claude Code в фоне (claude -p, поток JSON) ↔ команды редактора через MCP.
/// Работает по подписке пользователя, без ключа API. Только у dev-сервера: у собранного редактора бэкенда нет.
/// Вкладка с открытым чатом — «хозяйка»: команды агента выполняются в ней (src/lib/agentBridge.ts).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type { Plugin, WebSocketClient } from 'vite'

/** Поверх системного промпта Claude Code: кто он здесь. Подробности редактора — инструкция сервера MCP (EDITOR_GUIDE). */
const PROMPT = `Ты — ассистент монтажа в видеоредакторе StudioX, встроенный чат рядом с таймлайном. Пользователь монтирует короткие ролики (рилсы) и моушн-графику.
- Работай только инструментами studiox: они меняют открытый проект, пользователь видит правки сразу и может отменить (⌘Z). Файлов, терминала и интернета у тебя нет.
- Не знаешь, как устроен редактор, — сначала editor_guide. Перед правками — project_info.
- После заметной правки смотри результат frame_png и исправляй, если плохо (текст вылез, закрывает лицо, нечитаем).
- Общайся по-русски, коротко и по делу: что сделал и что посмотреть. Не пересказывай вызовы инструментов — их видно в чате.
- Чего нельзя сделать командами (импорт файлов, экспорт, вырезание объекта, трекинг, карусели, счётчик, 3D) — скажи, где это в интерфейсе.
- Просьба неясна или есть несколько разумных вариантов оформления — сделай лучший и предложи альтернативу одной строкой, а не спрашивай заранее.`

type Json = unknown

export function agentPlugin(): Plugin {
  return {
    name: 'studiox-agent',
    apply: 'serve',
    configureServer(server) {
      const token = randomUUID()
      const mcp = fileURLToPath(new URL('./studiox-mcp.mjs', import.meta.url))
      const work = join(homedir(), '.studiox', 'agent')
      mkdirSync(work, { recursive: true })

      let owner: WebSocketClient | null = null
      let proc: ChildProcessWithoutNullStreams | null = null
      let busy = false
      let stderr = ''
      /** Разговор для повторного показа после перезагрузки вкладки: без кусков потока */
      let log: Json[] = []
      let seq = 0
      const pending = new Map<number, (r: { ok: boolean; result?: Json; error?: string }) => void>()

      const emit = (e: Json, keep = true) => {
        if (keep) log.push(e)
        owner?.send('studiox:agent-event', e)
      }
      const setBusy = (v: boolean) => {
        busy = v
        owner?.send('studiox:agent-busy', { busy })
      }
      const url = () => {
        const a = server.httpServer?.address() as AddressInfo | null
        return `http://localhost:${a?.port ?? 5174}`
      }

      function start() {
        const config = { mcpServers: { studiox: { command: process.execPath, args: [mcp], env: { STUDIOX_URL: url(), STUDIOX_TOKEN: token } } } }
        const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
          '--mcp-config', JSON.stringify(config), '--strict-mcp-config', '--allowedTools', 'mcp__studiox', '--tools', '', '--append-system-prompt', PROMPT]
        stderr = ''
        const p = spawn('claude', args, { cwd: work, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })
        proc = p
        let buf = ''
        p.stdout.on('data', (d: Buffer) => {
          buf += d.toString()
          let i
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i)
            buf = buf.slice(i + 1)
            if (!line.trim()) continue
            let m: { type?: string; subtype?: string }
            try {
              m = JSON.parse(line)
            } catch {
              continue
            }
            if (m.type === 'stream_event') emit(m, false)
            else if (m.type === 'assistant' || m.type === 'user') emit(m)
            else if (m.type === 'result') {
              emit(m)
              setBusy(false)
            }
          }
        })
        p.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)))
        p.on('error', (e: NodeJS.ErrnoException) => {
          emit({ type: 'agent-error', text: e.code === 'ENOENT' ? 'Не найден Claude Code (команда claude). Установи его и войди в аккаунт: claude, затем /login.' : `Claude Code не запустился: ${e.message}` })
          if (proc === p) proc = null
          setBusy(false)
        })
        p.on('exit', (code) => {
          if (proc !== p) return
          proc = null
          if (busy) {
            emit({ type: 'agent-error', text: `Claude Code завершился (код ${code}). ${stderr.trim().split('\n').slice(-3).join(' ')}`.trim() })
            setBusy(false)
          }
        })
      }

      const write = (m: Json) => proc?.stdin.write(JSON.stringify(m) + '\n')

      server.ws.on('studiox:agent-hello', (_d: Json, client: WebSocketClient) => {
        owner = client
        client.send('studiox:agent-sync', { log, busy })
      })
      server.ws.on('studiox:agent-send', (d: { text: string }, client: WebSocketClient) => {
        owner = client
        const text = String(d?.text ?? '').trim()
        if (!text) return
        if (!proc) start()
        emit({ type: 'user-text', text })
        setBusy(true)
        write({ type: 'user', message: { role: 'user', content: text } })
      })
      server.ws.on('studiox:agent-stop', () => {
        if (proc && busy) write({ type: 'control_request', request_id: `stop-${++seq}`, request: { subtype: 'interrupt' } })
      })
      server.ws.on('studiox:agent-reset', (_d: Json, client: WebSocketClient) => {
        owner = client
        proc?.kill()
        proc = null
        log = []
        setBusy(false)
        client.send('studiox:agent-sync', { log, busy })
      })
      server.ws.on('studiox:cmd-result', (d: { id: number; ok: boolean; result?: Json; error?: string }) => {
        pending.get(d.id)?.(d)
        pending.delete(d.id)
      })

      // Команда от сервера MCP → вкладка-хозяйка → ответ. Ключ запуска: чужая страница в браузере сюда не достучится.
      server.middlewares.use('/__studiox/cmd', (req, res) => {
        const done = (status: number, body: Json) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(body))
        }
        if (req.method !== 'POST' || req.headers['x-studiox-token'] !== token) return done(403, { ok: false, error: 'Нет доступа' })
        let body = ''
        req.on('data', (c: Buffer) => (body += c))
        req.on('end', () => {
          let cmd: { name: string; args: Json }
          try {
            cmd = JSON.parse(body)
          } catch {
            return done(400, { ok: false, error: 'Плохой запрос' })
          }
          if (!owner) return done(200, { ok: false, error: 'Редактор StudioX не открыт: открой вкладку с редактором и чат «Ассистент»' })
          const id = ++seq
          const timer = setTimeout(() => {
            pending.delete(id)
            done(200, { ok: false, error: 'Редактор не ответил за 15 минут' })
          }, 15 * 60 * 1000)
          pending.set(id, (r) => {
            clearTimeout(timer)
            done(200, r)
          })
          owner.send('studiox:cmd', { id, name: cmd.name, args: cmd.args ?? {} })
        })
      })

      server.httpServer?.on('close', () => proc?.kill())
    },
  }
}
