/// «Терминал» вместо чата: настоящий шелл пользователя в колонке слева. Агенты (claude, codex — обёртками, любой другой —
/// строкой MCP) монтируют открытый проект командами редактора. Здесь без настоящих агентов: шелл, клавиши, снимок экрана
/// после перезагрузки, ширина, выход и «Заново», и вся цепочка команды MCP → dev-сервер → вкладка → правка проекта.
/// С 2026-12-06 терминал — вкладка «Чат» левой панели рядом с «Эффектами» (2026-12-05 был во вкладке правой панели).
/// Настоящие claude и codex в терминале — e2e/agent-terminal.mjs (минуты, не в smoke).
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ok, section, smoke } from './smoke.mjs'

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/studiox-mcp.mjs')
// Подставные claude и codex: разбирают аргументы обёрток шелла так же, как настоящие, запускают сервер MCP из них
// и ставят текст. Настоящие агенты — e2e/agent-terminal.mjs (минуты, не в smoke)
const FAKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../studioX-tmp/fake-agents')
const FAKE_AGENT = `#!/usr/bin/env node
const { spawn } = require('node:child_process')
const path = require('node:path')
const a = process.argv.slice(2)
const who = path.basename(process.argv[1])
let s
// Без разрешения команд редактора агент спрашивал бы «разрешить?» на каждую
if (who === 'claude') {
  if (a[a.indexOf('--allowedTools') + 1] !== 'mcp__studiox') { console.log('claude-mcp-fail нет --allowedTools mcp__studiox'); process.exit() }
  s = JSON.parse(a[a.indexOf('--mcp-config') + 1]).mcpServers.studiox
} else {
  const c = {}
  a.forEach((v, i) => { if (a[i - 1] === '-c') { const k = v.indexOf('='); c[v.slice(0, k)] = v.slice(k + 1) } })
  const env = {}
  if (c['mcp_servers.studiox.default_tools_approval_mode'] !== '"approve"') { console.log('codex-mcp-fail команды требуют подтверждения'); process.exit() }
  for (const m of c['mcp_servers.studiox.env'].matchAll(/(\\w+)="([^"]*)"/g)) env[m[1]] = m[2]
  s = { command: JSON.parse(c['mcp_servers.studiox.command']), args: JSON.parse(c['mcp_servers.studiox.args']), env }
}
// Codex не передаёт серверу окружение шелла — только своё из конфига
const env = who === 'claude' ? { ...process.env, ...s.env } : { PATH: process.env.PATH, HOME: process.env.HOME, ...s.env }
const p = spawn(s.command, s.args, { env, stdio: ['pipe', 'pipe', 'inherit'] })
p.on('error', (e) => console.log(who + '-mcp-fail ' + e.message))
p.on('exit', (code) => code && console.log(who + '-mcp-fail exit ' + code))
// Список инструментов и кадр больше одного блока stdout. Проверяем всю выдачу глазами клиента MCP.
const input = require('node:readline').createInterface({ input: p.stdout })
const send = (id, method, params = {}) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n')
const call = (id, name, args) => send(id, 'tools/call', { name, arguments: args })
let guide, layer
input.on('line', line => {
  const { id, result } = JSON.parse(line)
  try {
    if (!result || result.isError) throw Error(line.slice(0, 160))
    if (id === 1) {
      guide = result.instructions
      return send(2, 'tools/list')
    }
    if (id === 2) {
      const tools = result.tools.map(t => t.name)
      const digest = require('node:crypto').createHash('sha256').update(JSON.stringify(result.tools)).digest('hex')
      if (digest !== process.env.STUDIOX_SCHEMA) throw Error('схемы команд отличаются от открытого редактора')
      const missing = ['counter_set', 'track_run', 'model_set', 'carousel_create', 'line_add', 'subtitle_create', 'subtitle_edit', 'paint_set', 'effect_set', 'clip_reveal', 'playback_set', 'background_add'].filter(n => !tools.includes(n))
      if (!guide.includes('bgSunburst') || !result.tools.find(t => t.name === 'background_add')?.inputSchema.properties.values) throw Error('нет инструкции и параметров Sunburst')
      if (missing.length || tools.some(n => n !== 'editor_guide' && !guide.includes(n))) throw Error('список команд и инструкция разошлись ' + missing)
      return call(3, 'editor_guide', {})
    }
    if (id === 3) {
      if (guide !== result.content[0].text) throw Error('устаревшая инструкция')
      return call(4, 'text_add', { text: a[a.length - 1], fontSize: 106, position: [540, who === 'claude' ? 940 : 1180] })
    }
    if (id === 4) {
      layer = JSON.parse(result.content[0].text)
      return call(5, 'paint_set', { id: layer.id, side: 'fill', mode: 'linear' })
    }
    if (id === 5) {
      if (JSON.parse(result.content[0].text).stops.length !== 2) throw Error('нет градиента')
      return call(6, 'frame_png', { time: 0 })
    }
    const [image, meta] = result.content
    if (image.type !== 'image' || image.mimeType !== 'image/png' || !image.data.startsWith('iVBOR') || JSON.parse(meta.text).height !== 512) throw Error('нет кадра')
    console.log(who + '-mcp-ok')
  } catch (e) { console.log(who + '-mcp-fail ' + e.message) }
  p.kill()
})
send(1, 'initialize', { protocolVersion: '2025-06-18' })
`
mkdirSync(FAKE, { recursive: true })
for (const f of ['claude', 'codex']) {
  writeFileSync(path.join(FAKE, f), FAKE_AGENT)
  chmodSync(path.join(FAKE, f), 0o755)
}

await smoke(async (h) => {
  const page = h.page
  const screen = () => page.locator('[data-term-screen] .xterm-rows').innerText()
  const until = async (re, what, timeout = 15000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      if (re.test(await screen())) return true
      await h.wait(100)
    }
    ok(false, `не дождался в терминале: ${what}\n${(await screen()).slice(-600)}`)
    return false
  }
  // Печать — с клавиатуры, как пользователь: фокус в терминале, Enter отправляет
  const run = async (cmd) => {
    await page.locator('[data-term-screen]').click()
    await page.keyboard.type(cmd)
    await page.keyboard.press('Enter')
  }

  await h.reset([1080, 1920], 30)

  section('открыть вкладкой «Чат»')
  await page.locator('[data-side-tab="chat"]').click()
  ok(await page.locator('[data-agent-term]').isVisible(), 'терминал во вкладке «Чат» левой панели')
  const corner = async () => {
    const b = await page.locator('[data-term-restart]').boundingBox()
    const t = await page.locator('[data-agent-term]').boundingBox()
    return t.x + t.width - (b.x + b.width) <= 8 && b.y - t.y <= 8 && b.y >= t.y
  }
  ok(await corner(), '«Заново» — значок в правом верхнем углу терминала')
  ok(!(await page.locator('[role=tablist]').locator('..').locator('[data-term-restart]').count()), 'на строке вкладок «Заново» нет')
  const inTerm = () => h.ev(() => !!document.activeElement?.closest('[data-term-screen]'))
  await until(/→|[$%#❯>]\s*$/m, 'первое приглашение без перезапуска')
  ok(!(await inTerm()), 'до первого клика клавиатура остаётся у редактора')
  await page.locator('[data-term-screen]').click()
  await page.keyboard.type('echo ')
  await page.keyboard.insertText('проверка ввода')
  await page.keyboard.press('Enter')
  ok(await until(/^проверка ввода/m, 'первый ввод до кнопки «Заново»'), 'латиница, пробел и кириллица при первом открытии')
  await h.shot('agent-term-first')
  await page.locator('[data-term-restart]').click()
  await until(/→|[$%#❯>]\s*$/m, 'приглашение шелла')
  await h.wait(500)
  ok(!(await inTerm()), 'открытый терминал сам фокус не берёт: клавиши у редактора')
  await page.locator('[data-term-screen]').click()
  ok(await inTerm(), 'клик в терминал — фокус в нём')
  ok(!/Терминал StudioX|сервер MCP|studiox-mcp/.test(await screen()), 'служебного приветствия нет: сразу обычный шелл')

  section('обычный шелл')
  const playing0 = await h.ev(() => window.__editor.getState().playing)
  await run('echo ok-$((6*7)) a b c')
  await until(/^ok-42 a b c/m, 'вывод echo')
  ok((await h.ev(() => window.__editor.getState().playing)) === playing0, 'пробелы и буквы в терминале не трогают редактор: воспроизведение не включилось')
  await run('pwd')
  await until(/\.studiox\/agent\s*$/m, 'рабочая папка ~/.studiox/agent')
  await run('whence -w claude codex')
  ok(await until(/claude: function[\s\S]*codex: function/, 'обёртки claude и codex'), 'claude и codex в шелле — обёртки с сервером MCP studiox')
  await run(`echo envc-$(env | grep -cE '^(CLAUDECODE|CLAUDE_CODE_|NODE_ENV)')`)
  ok(await until(/^envc-0/m, 'окружение шелла'), 'в окружении шелла нет переменных Claude Code и Vite от dev-сервера')
  await run('ls AGENTS.md CLAUDE.md GEMINI.md && echo files-ok')
  ok(await until(/^files-ok/m, 'инструкции агентам'), 'в рабочей папке инструкции для агентов: AGENTS.md, CLAUDE.md, GEMINI.md')
  await run('cmp AGENTS.md CLAUDE.md && cmp AGENTS.md GEMINI.md && grep -q editor_guide AGENTS.md && ! grep -q "Чего нельзя сделать командами" AGENTS.md && echo guide-ok')
  ok(await until(/^guide-ok/m, 'единая инструкция'), 'все три агента получают ссылку на актуальную инструкцию без старых исключений')

  section('команда MCP из терминала меняет проект')
  const n0 = await h.ev(() => window.__editor.getState().clips.length)
  // Как любой агент, запущенный в терминале: сервер MCP находит этот dev-сервер по STUDIOX_URL и STUDIOX_TOKEN шелла
  await run(`printf '%s\\n' '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"text_add","arguments":{"text":"ИЗ ТЕРМИНАЛА","fontSize":86,"position":[540,700]}}}' | node ${SCRIPT} | head -c 120; echo`)
  await until(/"id":7,"result"/, 'ответ сервера MCP')
  await page.waitForFunction((n) => window.__editor.getState().clips.length > n, n0, { timeout: 10000 })
  const added = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').map((c) => c.text))
  ok(added.includes('ИЗ ТЕРМИНАЛА'), `текст от команды на таймлайне: ${added.join(' | ')}`)

  section('обёртки claude и codex подключают сервер MCP этого dev-сервера')
  const schema = await h.ev(() => JSON.stringify(window.__commands.describeCommands()))
  const digest = createHash('sha256').update(schema).digest('hex')
  // Раньше путь к серверу MCP лежал в общих файлах шелла: их переписал dev-сервер временной копии проекта, копию
  // удалили — claude в «Чате» получал «Connection closed» и не видел проект
  for (const who of ['claude', 'codex']) {
    const n = await h.ev(() => window.__editor.getState().clips.length)
    await run(`STUDIOX_SCHEMA=${digest} PATH=${FAKE}:$PATH ${who} 'ОТ ${who.toUpperCase()}'`)
    ok(await until(new RegExp(`^${who}-mcp-(ok|fail.*)`, 'm'), `ответ ${who}`) && new RegExp(`^${who}-mcp-ok`, 'm').test(await screen()), `${who} из терминала запускает сервер MCP и зовёт команду`)
    await page.waitForFunction((n) => window.__editor.getState().clips.length > n, n, { timeout: 10000 }).catch(() => {})
    const texts = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').map((c) => c.text))
    ok(texts.includes(`ОТ ${who.toUpperCase()}`), `текст от ${who} на таймлайне`)
    const paint = await h.ev(text => window.__editor.getState().clips.find(c => c.text === text)?.fillPaint, `ОТ ${who.toUpperCase()}`)
    ok(paint?.mode === 'linear' && paint.stops.length === 2, `${who} применил градиент командой MCP`)
  }
  rmSync(FAKE, { recursive: true, force: true })
  await page.locator('[data-term-screen]').click()
  await h.shot('agent-term-1')

  section('ширина панели перетаскиванием правого края')
  const colsOf = async (tag) => {
    await run(`echo ${tag}-$(tput cols)`)
    await until(new RegExp(`^${tag}-\\d+`, 'm'), `число колонок (${tag})`)
    return Number((await screen()).match(new RegExp(`^${tag}-(\\d+)`, 'm'))[1])
  }
  const c0 = await colsOf('cols0')
  const w0 = (await page.locator('[data-agent-term]').boundingBox()).width
  const bar = await page.locator('[data-fx-column-resize]').boundingBox()
  await page.mouse.move(bar.x + bar.width / 2, bar.y + 300)
  await page.mouse.down()
  // Панель слева: шире — тянуть край вправо
  await page.mouse.move(bar.x + bar.width / 2 + 120, bar.y + 300, { steps: 8 })
  await page.mouse.move(bar.x + bar.width / 2 + 240, bar.y + 300, { steps: 8 })
  await page.mouse.up()
  await h.wait(400)
  const w1 = (await page.locator('[data-agent-term]').boundingBox()).width
  const c1 = await colsOf('cols1')
  ok(Math.abs(w1 - w0 - 240) <= 2, `терминал шире на 240 px: ${w0} → ${w1}`)
  // Ширина знака SF Mono 12 px ≈ 7,2 px: 240 px — около 33 колонок
  ok(c1 - c0 >= 28 && c1 - c0 <= 38, `шелл узнал новую ширину: колонок ${c0} → ${c1}`)

  section('после перезагрузки страницы — тот же шелл и экран')
  await run('export SX_MARK=mark-$((40+2)); echo $SX_MARK')
  await until(/^mark-42/m, 'метка')
  await page.reload()
  await page.waitForSelector('[data-term-screen] .xterm-rows')
  ok(await until(/^mark-42/m, 'снимок экрана после перезагрузки'), 'экран терминала на месте после перезагрузки')
  ok(Math.abs((await page.locator('[data-agent-term]').boundingBox()).width - w1) <= 1, 'вкладка «Чат» и ширина панели запомнились')
  await run('echo again-$SX_MARK')
  ok(await until(/^again-mark-42/m, 'переменная шелла'), 'шелл тот же: переменная, заданная до перезагрузки, жива')

  section('выход и «Заново»')
  await run('exit')
  await until(/Шелл завершён\. Enter — открыть новый/, 'сообщение о завершении шелла')
  await page.keyboard.press('Enter')
  await h.wait(1200)
  await run('echo new-${SX_MARK:-none}')
  ok(await until(/^new-none/m, 'новый шелл'), 'Enter после выхода открыл новый шелл (переменной прежнего нет)')
  await page.locator('[data-term-restart]').click()
  await h.wait(800)
  await until(/→|[$%#❯>]\s*$/m, 'приглашение после «Заново»')
  ok(!(await inTerm()), '«Заново» фокус в терминал не переводит')
  // Фокус остаётся на кнопке «Заново»: Пробел — воспроизведение редактора, а не второй перезапуск шелла
  await run('echo still-$((6*7))')
  await until(/^still-42/m, 'вывод перед пробелом')
  await page.locator('[data-term-restart]').focus()
  const play0 = await h.ev(() => window.__editor.getState().playing)
  await page.keyboard.press('Space')
  await h.wait(600)
  const play1 = await h.ev(() => window.__editor.getState().playing)
  ok(play1 !== play0 && /^still-42/m.test(await screen()), 'Пробел на кнопке «Заново» — воспроизведение, шелл не перезапущен')
  if (play1 !== play0) await page.keyboard.press('Space')
  ok(!/new-none|mark-42/.test(await screen()), '«Заново» — чистый экран и новый шелл')

  section('другая вкладка и обратно')
  await run('echo keep-$((6*7))')
  await until(/^keep-42/m, 'вывод до скрытия')
  await page.locator('[data-side-tab="effects"]').click()
  ok(!(await page.locator('[data-agent-term]').count()), 'вкладка «Эффекты» прячет терминал')
  await page.locator('[data-side-tab="chat"]').click()
  ok(await until(/^keep-42/m, 'тот же экран после возврата'), 'вернулся в «Чат» — шелл и экран прежние')
  ok(!(await inTerm()), 'переход во вкладку «Чат» фокус в терминал не переводит')
  const area = page.locator('[data-agent-term]')
  await area.click({ position: { x: 4, y: 80 } })
  ok(await inTerm(), 'поле слева от сетки тоже принимает клик для ввода')
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await h.wait(300)
  await page.keyboard.type('echo restored-$((6*7))')
  await page.keyboard.press('Enter')
  ok(await until(/^restored-42/m, 'ввод после восстановления') && /^keep-42/m.test(await screen()), 'после восстановления вкладки ввод работает и прежний шелл сохранён')
  await h.shot('agent-term-2')

  section('Обрыв ввода без события закрытия WebSocket')
  await run('export SX_CONNECTED=37; echo ready-$SX_CONNECTED')
  await until(/^ready-37/m, 'готовность к проверке доставки')
  // Одно нажатие теряется без закрытия сокета. Остальной трафик идёт через настоящий сервер.
  await h.ev(() => {
    const send = WebSocket.prototype.send
    WebSocket.prototype.send = function (data) {
      const message = typeof data === 'string' ? JSON.parse(data) : null
      if (message?.event === 'studiox:term-in' && message.data.data === 'x') {
        WebSocket.prototype.send = send
        window.missedInput = message.data.id
        return
      }
      return send.call(this, data)
    }
  })
  await page.keyboard.type('xy')
  ok(await h.ev(() => Number.isInteger(window.missedInput)), 'в канале потеряна именно буква x')
  ok(await until(/→\s*y\s*$/m, 'следующая буква y'), 'следующая клавиша доходит до шелла')
  const retry = page.locator('[data-term-reconnect]')
  await retry.waitFor({ timeout: 8000 })
  ok(!await inTerm() && await retry.innerText() === 'Подключиться снова', 'потерю ввода видно без закрытия соединения')
  await h.shot('agent-term-disconnected')
  await retry.click()
  await until(/→\s*y\s*$/m, 'снимок с принятой буквой')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('echo session-$SX_CONNECTED')
  await page.keyboard.press('Enter')
  ok(await until(/^session-37/m, 'восстановление ввода') && await inTerm(), 'тот же сеанс, фокус и ввод без повтора потерянной буквы')

  section('Страница и терминал через оба адреса localhost')
  const url = new URL(page.url())
  for (const host of ['127.0.0.1', '[::1]']) {
    url.hostname = host
    const first = await page.goto(url.href)
    const reload = await page.reload()
    ok(first.ok() && reload.ok(), host + ' — первая загрузка и обновление страницы')
    await page.locator('[data-side-tab="chat"]').click()
    await until(/^session-37/m, 'снимок терминала через ' + host)
    await run('echo loopback-$SX_CONNECTED-$((2+3))')
    ok(await until(/^loopback-37-5/m, 'ввод через ' + host), host + ' — тот же шелл принимает ввод')
    await run('clear')
    await h.wait(200)
    await run('echo session-$SX_CONNECTED')
    await until(/^session-37/m, 'контрольная строка после очистки')
  }
})
