/// Чат «Ассистент» целиком: настоящие Claude Code и Codex по подписке монтируют открытый проект через команды редактора.
/// Не входит в smoke: идёт минуты и тратит запросы Claude. Запуск: node e2e/agent-chat.mjs | tail -30
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const ask = async (text, timeout = 600000) => {
    await page.locator('[data-agent-input]').fill(text)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__agentChat.useAgentChat.getState().busy, null, { timeout: 30000 })
    await page.waitForFunction(() => !window.__agentChat.useAgentChat.getState().busy, null, { timeout })
    await h.wait(300)
  }
  const tools = () => h.ev(() => window.__agentChat.useAgentChat.getState().messages.flatMap((m) => m.parts.filter((p) => p.kind === 'tool').map((p) => `${p.name}:${p.status}`)))
  const dur = () => h.ev(() => window.__project.projectDuration(window.__editor.getState().clips))

  await h.reset([1080, 1920], 30)
  await h.media(path.join(FIX, 'speech/rough-ru.mp4'))
  await h.wait(300)
  if (!(await page.locator('[data-agent-chat]').count())) await page.locator('[data-agent-toggle]').click()
  // Прошлый разговор приходит от dev-сервера не сразу: дождаться и начать новый
  await h.wait(800)
  if (await page.locator('[data-agent-reset]:not([disabled])').count()) await page.locator('[data-agent-reset]').click()
  await page.waitForFunction(() => !window.__agentChat.useAgentChat.getState().messages.length)
  ok(await page.locator('[data-agent-chat]').isVisible(), 'чат открыт кнопкой «Ассистент»')

  section('черновой монтаж по просьбе')
  const d0 = await dur()
  await ask('Убери из видео паузы, «эээ» и неудачный дубль фразы. Потом коротко скажи, что сделал.')
  const t1 = await tools()
  const d1 = await dur()
  ok(t1.some((t) => /^(roughcut_apply|cut_ranges):ok/.test(t)), `агент монтировал: ${t1.join(', ')}`)
  ok(d1 < d0 - 2, `ролик короче: ${d0.toFixed(2)} → ${d1.toFixed(2)} с`)
  await h.shot('agent-chat-1')

  section('оформление по просьбе')
  await ask('Сделай в начале крупный заголовок «Как снять ролик на телефон» с красивым появлением, чтобы влезал в кадр. Посмотри кадр.')
  const t2 = await tools()
  const texts = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').map((c) => c.text))
  ok(texts.length >= 1, `текст на таймлайне: ${texts.join(' | ')}`)
  ok(t2.some((t) => t === 'frame_png:ok'), 'агент посмотрел кадр')
  ok((await page.locator('[data-agent-tool="frame_png"] img').count()) > 0, 'кадр виден в чате миниатюрой')
  await h.shot('agent-chat-2')

  section('отмена')
  // Каждая правка агента — один шаг: отменить столько, сколько правок было во втором ответе
  const edits = await h.ev((n) => {
    const names = new Set(window.__commands.COMMANDS.filter((c) => c.edits).map((c) => c.name))
    return window.__agentChat.useAgentChat.getState().messages.at(-1).parts.filter((p) => p.kind === 'tool' && p.status === 'ok' && names.has(p.name)).length
  })
  await page.locator('[data-agent-input]').blur()
  await h.undo(edits)
  await h.wait(200)
  const after = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').length)
  ok(after === 0 && Math.abs((await dur()) - d1) < 1e-6, `${edits} отмен — оформление снято, монтаж остался: текстов ${after}, ролик ${(await dur()).toFixed(2)} с`)

  section('Codex: звуки')
  const installed = await h.ev(() => window.__agentChat.useAgentChat.getState().agents.filter((a) => a.installed).map((a) => a.id))
  if (installed.includes('codex')) {
    const claudeMsgs = await h.ev(() => window.__agentChat.useAgentChat.getState().messages.length)
    await page.locator('[data-agent-id="codex"]').click()
    await page.waitForFunction(() => window.__agentChat.useAgentChat.getState().agent === 'codex')
    await h.wait(300)
    if (await page.locator('[data-agent-reset]:not([disabled])').count()) await page.locator('[data-agent-reset]').click()
    await page.waitForFunction(() => !window.__agentChat.useAgentChat.getState().messages.length)
    const a0 = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'audio').length)
    await ask('Поставь из библиотеки звуков удар на самое начало ролика и тихую музыку на весь ролик с затуханием в конце. Коротко скажи, что поставил.')
    const t3 = await tools()
    const a1 = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'audio').map((c) => `${c.name} ${c.start.toFixed(2)}–${(c.start + c.duration).toFixed(2)}`))
    ok(t3.some((t) => t === 'sound_add:ok') && a1.length >= a0 + 2, `Codex поставил звуки: ${a1.join(', ')} (${t3.join(', ')})`)
    await h.shot('agent-chat-codex')
    await page.locator('[data-agent-id="claude"]').click()
    await page.waitForFunction(() => window.__agentChat.useAgentChat.getState().agent === 'claude')
    await h.wait(300)
    const back = await h.ev(() => window.__agentChat.useAgentChat.getState().messages.length)
    ok(back === claudeMsgs, `разговор с Claude на месте после переключения: сообщений ${back}`)
  }
})
