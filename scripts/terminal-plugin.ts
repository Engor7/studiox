/// Терминал в редакторе: настоящий шелл пользователя у dev-сервера (node-pty), вкладка показывает его в xterm.js.
/// В нём запускают любого агента. Команды редактора — сервер MCP studiox (scripts/studiox-mcp.mjs): у claude и codex
/// он подключён обёртками шелла, другому агенту — строкой `node …/scripts/studiox-mcp.mjs`. Только dev-сервер: у сборки бэкенда нет.
/// Вкладка с открытым терминалом — «хозяйка»: команды агентов выполняются в ней (src/lib/agentTerminal.ts).
import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type { Plugin, WebSocketClient } from 'vite'
import type { IPty } from 'node-pty'
import headless from '@xterm/headless'
import serialize from '@xterm/addon-serialize'

/** Кто он здесь. Лежит AGENTS.md, CLAUDE.md, GEMINI.md в рабочей папке терминала. Подробности редактора — editor_guide. */
const PROMPT = `Ты — ассистент монтажа в видеоредакторе StudioX. Тебя запустили во вкладке «Чат» рядом с таймлайном. Пользователь монтирует ролики и моушн-графику.
- Монтируй инструментами MCP studiox: они меняют открытый проект, пользователь видит правки сразу и может отменить (⌘Z). Файлы проекта на диске не трогай.
- В начале разговора вызови editor_guide. Это актуальная инструкция открытой версии, в ней команды и приёмы монтажа. Перед правками вызови project_info и учти выделение пользователя.
- Проверяй возможности по инструментам MCP, даже если в старом разговоре они были недоступны. Имена бери из catalog, font_search и sound_list. Свойства и значения конкретного слоя смотри в clip_props и clip_get.
- После заметной правки проверь frame_png. Для движения посмотри несколько кадров до, во время и после события. Исправь нечитаемый текст, перекрытия, обрывы и пустые кадры.
- Общайся по-русски, коротко и по делу: что сделал и что посмотреть.
- Если нужен ручной шаг из раздела «ТОЛЬКО В ИНТЕРФЕЙСЕ» в editor_guide, сделай доступную часть и коротко объясни, где нажать.
- Просьба неясна или есть несколько разумных вариантов оформления — сделай лучший и предложи альтернативу одной строкой, а не спрашивай заранее.`

const WORK = join(homedir(), '.studiox', 'agent')
/** Адрес и ключ dev-сервера: по ним сервер MCP находит редактор, кто бы его ни запустил */
const SERVER_FILE = join(WORK, 'server.json')
const SCROLLBACK = 5000

const require = createRequire(import.meta.url)

/** node-pty 1.1 ставит spawn-helper без права запуска (pnpm не даёт ему поправить): без него шелл не стартует */
function fixSpawnHelper() {
  const root = dirname(require.resolve('node-pty/package.json'))
  for (const p of [join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper'), join(root, 'build', 'Release', 'spawn-helper')]) {
    if (!existsSync(p)) continue
    try {
      accessSync(p, constants.X_OK)
    } catch {
      chmodSync(p, 0o755)
    }
  }
}

/** Шелл zsh с обёртками claude и codex: свои .zshenv/.zprofile/.zshrc подключают файлы пользователя и добавляют сервер MCP.
 *  Путей в файлах нет — всё из окружения шелла (env): их пишет любой dev-сервер, и проверочный из временной копии
 *  проекта, а адрес сервера MCP у каждого шелла свой. Раньше пути были в файлах: копию удалили — агенты без MCP */
function writeZsh(dir: string) {
  mkdirSync(dir, { recursive: true })
  // История шелла жила в прежней папке (её перепишет dev-сервер старого коммита — туда больше не смотрим)
  const oldHistory = join(WORK, 'zsh', '.zsh_history')
  if (!existsSync(join(dir, '.zsh_history')) && existsSync(oldHistory)) copyFileSync(oldHistory, join(dir, '.zsh_history'))
  const pass = (f: string) => `_studiox=$ZDOTDIR\nZDOTDIR=\${STUDIOX_USER_ZDOTDIR:-$HOME}\n[[ -f $ZDOTDIR/${f} ]] && source $ZDOTDIR/${f}\nZDOTDIR=$_studiox\n`
  writeFileSync(join(dir, '.zshenv'), pass('.zshenv'))
  writeFileSync(join(dir, '.zprofile'), pass('.zprofile'))
  // После .zshrc ZDOTDIR снова пользователя: .zlogin и вложенные шеллы — его обычные
  writeFileSync(join(dir, '.zshrc'), [
    'ZDOTDIR=${STUDIOX_USER_ZDOTDIR:-$HOME}',
    '[[ -f $ZDOTDIR/.zshrc ]] && source $ZDOTDIR/.zshrc',
    'unset _studiox STUDIOX_USER_ZDOTDIR',
    // Claude Code принимает конфиг MCP строкой JSON
    'claude() { command claude --mcp-config "$STUDIOX_CLAUDE_MCP" --allowedTools mcp__studiox "$@" }',
    // Codex не передаёт серверу MCP окружение шелла: адрес и ключ своего dev-сервера — явно, в момент запуска.
    // Команды редактора без вопроса «разрешить?» на каждую, как --allowedTools у claude: правки отменяются ⌘Z
    'codex() { command codex -c "mcp_servers.studiox.command=$STUDIOX_CODEX_COMMAND" -c "mcp_servers.studiox.args=$STUDIOX_CODEX_ARGS" -c \'mcp_servers.studiox.default_tools_approval_mode="approve"\' -c "mcp_servers.studiox.env={STUDIOX_URL=\\"$STUDIOX_URL\\",STUDIOX_TOKEN=\\"$STUDIOX_TOKEN\\"}" "$@" }',
    '',
  ].join('\n'))
}

export function terminalPlugin(): Plugin {
  return {
    name: 'studiox-terminal',
    apply: 'serve',
    configureServer(server) {
      const token = randomUUID()
      const script = fileURLToPath(new URL('./studiox-mcp.mjs', import.meta.url))
      const node = process.execPath
      const shell = process.env.SHELL || '/bin/zsh'
      const zsh = basename(shell) === 'zsh'
      const zdot = join(WORK, 'shell')
      mkdirSync(WORK, { recursive: true })
      // Codex читает AGENTS.md, Claude Code — CLAUDE.md, Gemini — GEMINI.md из рабочей папки
      for (const f of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']) writeFileSync(join(WORK, f), `${PROMPT}\n`)
      if (zsh) writeZsh(zdot)
      const url = () => `http://localhost:${(server.httpServer?.address() as AddressInfo | null)?.port ?? 5174}`
      // Для агентов, запущенных вне терминала: последний запущенный dev-сервер
      server.httpServer?.on('listening', () => writeFileSync(SERVER_FILE, JSON.stringify({ url: url(), token }) + '\n', { mode: 0o600 }))

      let owner: WebSocketClient | null = null
      let pty: IPty | null = null
      let dead = false
      let size = { cols: 80, rows: 24 }
      // Зеркало экрана: вкладка после перезагрузки получает его снимок, а не пустой терминал
      const mirror = new headless.Terminal({ cols: size.cols, rows: size.rows, scrollback: SCROLLBACK, allowProposedApi: true })
      const snap = new serialize.SerializeAddon()
      mirror.loadAddon(snap)
      // Пока снимок готовится, живой поток копится: иначе он придёт раньше снимка и затрётся им
      let queue: string[] | null = null

      const out = (data: string) => {
        mirror.write(data)
        if (queue) queue.push(data)
        else owner?.send('studiox:term-out', { data })
      }
      const sync = () => {
        const to = owner
        const pending: string[] = []
        queue = pending
        mirror.write('', () => {
          if (queue !== pending || to !== owner) return
          to?.send('studiox:term-sync', { data: snap.serialize({ scrollback: SCROLLBACK }) })
          for (const d of pending) to?.send('studiox:term-out', { data: d })
          queue = null
        })
      }

      const dim = (s: string) => `\x1b[2m${s}\x1b[0m\r\n`

      function spawn() {
        fixSpawnHelper()
        // Между первым hello и вводом нельзя уступать управление с пустым pty.
        const { spawn: start } = require('node-pty') as typeof import('node-pty')
        // Адрес и ключ — этого dev-сервера: server.json перепишет другой запущенный (на другом порту)
        const env: Record<string, string> = {
          ...(process.env as Record<string, string>), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'StudioX', STUDIOX_URL: url(), STUDIOX_TOKEN: token,
          // Сервер MCP этого dev-сервера для обёрток claude и codex (TOML-строки пишутся как JSON)
          STUDIOX_CLAUDE_MCP: JSON.stringify({ mcpServers: { studiox: { command: node, args: [script], env: { STUDIOX_URL: url(), STUDIOX_TOKEN: token } } } }),
          STUDIOX_CODEX_COMMAND: JSON.stringify(node),
          STUDIOX_CODEX_ARGS: JSON.stringify([script]),
        }
        // Не от dev-сервера: если его запустил Claude Code, claude в терминале счёл бы себя вложенным (без истории
        // разговоров); NODE_ENV задаёт Vite. Свои CLAUDE_CODE_* пользователь задаст снова в .zshrc
        for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k === 'NODE_ENV' || k.startsWith('CLAUDE_CODE_')) delete env[k]
        if (zsh) Object.assign(env, { STUDIOX_USER_ZDOTDIR: process.env.ZDOTDIR || homedir(), ZDOTDIR: zdot })
        const p = start(shell, ['-l'], { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd: WORK, env })
        pty = p
        dead = false
        p.onData(data => { if (p === pty) out(data) })
        p.onExit(() => {
          // Шелл перезапущен кнопкой — старый уходит молча
          if (pty !== p) return
          dead = true
          out(`\r\n${dim('[Шелл завершён. Enter — открыть новый]')}`)
        })
      }

      const resize = (d: { cols?: number; rows?: number }) => {
        const cols = Math.max(20, Math.min(500, Math.round(Number(d?.cols) || 0)))
        const rows = Math.max(5, Math.min(300, Math.round(Number(d?.rows) || 0)))
        if (!d?.cols || !d?.rows || (cols === size.cols && rows === size.rows)) return
        size = { cols, rows }
        mirror.resize(cols, rows)
        if (!dead) pty?.resize(cols, rows)
      }

      const connect = (client: WebSocketClient, size?: { cols: number; rows: number }) => {
        if (owner && owner !== client) owner.send('studiox:term-away', {})
        owner = client
        try {
          if (size) resize(size)
          if (!pty) spawn()
          sync()
        } catch (error) {
          server.config.logger.error(`StudioX: не удалось открыть терминал. ${String(error)}`)
          client.send('studiox:term-error', {})
        }
      }
      server.ws.on('studiox:term-hello', (d: { cols: number; rows: number }, client: WebSocketClient) => connect(client, d))
      server.ws.on('studiox:term-in', (d: { data: string; id: number }, client: WebSocketClient) => {
        if (client !== owner) return client.send('studiox:term-away', {})
        if (!pty) return client.send('studiox:term-error', {})
        const data = String(d?.data ?? '')
        if (!dead) pty.write(data)
        else if (data.includes('\r')) {
          out('\r\n')
          pty = null
          return connect(client)
        }
        // Ввод бывает без эха, например в приглашении пароля. Подтверждаем приём без передачи текста.
        client.send('studiox:term-ack', { id: d.id })
      })
      server.ws.on('studiox:term-resize', (d: { cols: number; rows: number }, client: WebSocketClient) => {
        if (client === owner) resize(d)
      })
      server.ws.on('studiox:term-restart', (_d: unknown, client: WebSocketClient) => {
        if (client !== owner) return client.send('studiox:term-away', {})
        const old = pty
        pty = null
        old?.kill()
        mirror.reset()
        connect(client)
      })

      const pending = new Map<number, (r: { ok: boolean; result?: unknown; error?: string }) => void>()
      let seq = 0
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
        if (req.method !== 'POST' || req.headers['x-studiox-token'] !== token) return reply(403, { ok: false, error: 'Нет доступа: dev-сервер StudioX перезапущен или это чужой ключ' })
        let body = ''
        req.on('data', (c: Buffer) => (body += c))
        req.on('end', () => {
          let cmd: { name: string; args: unknown }
          try {
            cmd = JSON.parse(body)
          } catch {
            return reply(400, { ok: false, error: 'Плохой запрос' })
          }
          if (!owner) return reply(200, { ok: false, error: 'Редактор StudioX не открыт: открой вкладку с редактором и в ней «Чат»' })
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

      server.httpServer?.on('close', () => {
        const p = pty
        pty = null
        p?.kill()
      })
    },
  }
}
