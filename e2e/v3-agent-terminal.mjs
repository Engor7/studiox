/// «Терминал» вместо чата: настоящий шелл пользователя в колонке слева. Агенты (claude, codex — обёртками, любой другой —
/// строкой MCP) монтируют открытый проект командами редактора. Здесь без настоящих агентов: шелл, клавиши, снимок экрана
/// после перезагрузки, ширина, выход и «Заново», и вся цепочка команды MCP → dev-сервер → вкладка → правка проекта.
/// С 2026-12-06 терминал — вкладка «Чат» левой панели рядом с «Эффектами» (2026-12-05 был во вкладке правой панели).
/// Настоящие claude и codex в терминале — e2e/agent-terminal.mjs (минуты, не в smoke).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ok, section, smoke } from './smoke.mjs'

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/studiox-mcp.mjs')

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
  await page.locator('[data-term-restart]').click()
  await until(/→|[$%#❯>]\s*$/m, 'приглашение шелла')
  await h.wait(500)
  const inTerm = () => h.ev(() => !!document.activeElement?.closest('[data-term-screen]'))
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

  section('команда MCP из терминала меняет проект')
  const n0 = await h.ev(() => window.__editor.getState().clips.length)
  // Как любой агент, запущенный в терминале: сервер MCP находит этот dev-сервер по STUDIOX_URL и STUDIOX_TOKEN шелла
  await run(`printf '%s\\n' '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"text_add","arguments":{"text":"ИЗ ТЕРМИНАЛА"}}}' | node ${SCRIPT} | head -c 120; echo`)
  await until(/"id":7,"result"/, 'ответ сервера MCP')
  await page.waitForFunction((n) => window.__editor.getState().clips.length > n, n0, { timeout: 10000 })
  const added = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').map((c) => c.text))
  ok(added.includes('ИЗ ТЕРМИНАЛА'), `текст от команды на таймлайне: ${added.join(' | ')}`)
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
  await h.shot('agent-term-2')
})
