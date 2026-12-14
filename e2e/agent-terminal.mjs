/// «Терминал» с настоящими агентами: в шелле редактора запускаются claude и codex (по подписке) и монтируют открытый
/// проект командами редактора. Не входит в smoke: идёт минуты и тратит запросы. Запуск: node e2e/agent-terminal.mjs | tail -30
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const screen = () => page.locator('[data-term-screen] .xterm-rows').innerText()
  const type = async (text) => {
    await page.locator('[data-term-screen]').click()
    await page.keyboard.type(text, { delay: 5 })
    await h.wait(300)
    await page.keyboard.press('Enter')
  }
  /** Ждать, пока на экране появится re; попутно соглашаться с вопросами первого запуска (доверие папке) */
  const until = async (re, what, timeout = 60000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const s = await screen()
      if (re.test(s)) return true
      if (/trust (the files in )?this folder|Do you trust|Yes, (I trust|proceed)|allow Codex to work in this folder/i.test(s)) {
        await page.keyboard.press('Enter')
        await h.wait(1500)
      }
      await h.wait(300)
    }
    ok(false, `не дождался в терминале: ${what}\n${(await screen()).slice(-800)}`)
    return false
  }
  /** В узком «Чате» Claude обрезает «esc to interrupt» до «esc to interru…».
   *  Во время анализа речи проект долго не меняется. Ждём и самой правки, и завершения хода. */
  const settle = async (changed, timeout = 600000) => {
    const end = Date.now() + timeout
    let last = ''
    let calm = 0
    await h.wait(3000)
    while (Date.now() < end) {
      const now = await h.ev(() => JSON.stringify(window.__editor.getState().clips))
      const busy = /esc to int|Working|Thinking|Calling studiox|↓ [\d,.]+ tokens/i.test(await screen())
      calm = !busy && now === last && await changed() ? calm + 1 : 0
      if (calm >= 6) return
      last = now
      await h.wait(500)
    }
    ok(false, 'агент не закончил за 10 минут')
  }
  const dur = () => h.ev(() => window.__project.projectDuration(window.__editor.getState().clips))

  await h.reset([1080, 1920], 30)
  await h.media(path.join(FIX, 'speech/rough-ru.mp4'))
  await h.wait(300)
  await page.locator('[data-side-tab="chat"]').click()
  await page.locator('[data-term-restart]').click()
  await until(/→/, 'шелл')

  section('Claude в терминале: черновой монтаж')
  await type('claude')
  await until(/for shortcuts|\? for|Try "|>\s/, 'Claude Code готов к вводу')
  await h.wait(1500)
  const d0 = await dur()
  await type('Убери из видео паузы, «эээ» и неудачный дубль фразы. Потом коротко скажи, что сделал.')
  await settle(async () => (await dur()) < d0 - 2)
  const d1 = await dur()
  ok(d1 < d0 - 2, `ролик короче: ${d0.toFixed(2)} → ${d1.toFixed(2)} с`)
  await h.shot('agent-term-claude-1')

  section('Claude: оформление')
  await type('Сделай в начале крупный заголовок «Как снять ролик на телефон» с красивым появлением, чтобы влезал в кадр. Посмотри кадр.')
  await settle(() => h.ev(() => window.__editor.getState().clips.some(c => c.kind === 'text')))
  const texts = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').map((c) => c.text))
  ok(texts.length >= 1, `текст на таймлайне: ${texts.join(' | ')}`)
  ok(Math.abs((await dur()) - d1) < 0.5, 'оформление не сломало монтаж')
  await h.shot('agent-term-claude-2')

  section('Codex в терминале: звуки')
  // Выйти из Claude Code: две Ctrl+C
  await page.keyboard.press('Control+C')
  await h.wait(300)
  await page.keyboard.press('Control+C')
  if (!await until(/→\s*$/m, 'шелл после выхода из Claude', 20000)) return
  // В библиотеке остались только звуковые эффекты. Музыка — материал проекта, пока без слоя на таймлайне.
  const music = await h.media(path.join(FIX, '16-music.wav'))
  const assetId = (await h.clip(music)).assetId
  await h.ev(id => window.__commands.runCommand('clip_delete', { ids: [id] }), music)
  await type('clear; codex')
  await until(/To get started|context left|›|for shortcuts/i, 'Codex готов к вводу', 90000)
  await h.wait(1500)
  const a0 = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'audio').length)
  await type('Поставь из библиотеки звуков удар на самое начало ролика и тихую музыку из материала проекта 16-music.wav на весь ролик с затуханием в конце. Если трек короткий, повтори. Коротко скажи, что поставил.')
  await settle(async () => await h.ev(() => window.__editor.getState().clips.filter(c => c.kind === 'audio').length) >= a0 + 2)
  const a1 = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'audio').map((c) => `${c.name} ${c.start.toFixed(2)}–${(c.start + c.duration).toFixed(2)}`))
  ok(a1.length >= a0 + 2, `Codex поставил звуки: ${a1.join(', ')}`)
  const mix = await h.ev(id => {
    const s = window.__editor.getState()
    const audio = s.clips.filter(c => c.kind === 'audio' && !c.muted)
    const track = audio.filter(c => c.assetId === id).sort((a, b) => a.start - b.start)
    const last = track.at(-1)
    return {
      hit: audio.some(c => s.assets[c.assetId]?.lib && c.start === 0),
      end: last && last.start + last.duration,
      fades: last && (last.fadeOut > 0 || last.props.volume.keys.at(-1)?.v === 0),
      connected: track.every((c, i) => c.start <= (i ? track[i - 1].start + track[i - 1].duration : 0) + 1 / s.project.fps),
    }
  }, assetId)
  ok(mix.hit && mix.connected && mix.fades && Math.abs(mix.end - d1) <= 1 / 30, 'удар на старте и музыка из материала до последнего кадра с затуханием')
  await h.shot('agent-term-codex')
  await page.keyboard.press('Control+C')
  await h.wait(300)
  await page.keyboard.press('Control+C')
})
