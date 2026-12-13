/// Палитра таймлайна, вложенных меню и диалога рендера в обеих темах.
import { FIX, ok, section, smoke } from './smoke.mjs'

const rgb = css => css.match(/[\d.]+/g).slice(0, 3).map(Number)
const luminance = p => p.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)

await smoke(async (h) => {
  const { page } = h
  await h.reset([1280, 720])
  const audio = await h.media(`${FIX}/16-music.wav`)
  const video = await h.media(`${FIX}/s2-speech-video.mp4`)
  await h.patch(video, { start: 4, duration: 4 })
  const photo = await h.photo()
  await h.set(photo, 'scale', [1.4, 1.4, 1])
  await h.add('Adjust', { start: 1, duration: 4 })
  await h.add('Shape', { start: 3, duration: 2 })
  await h.add('Line', { start: 2, duration: 2 })
  const title = await h.text('Побережье', {}, { start: 0.5, duration: 2.5 })
  await h.add('Group', { start: 3.5, duration: 3 })
  await h.add('Focus', { start: 1, duration: 2 })
  await h.select([])
  const grip = await page.locator('[data-timeline-resize]').boundingBox()
  await page.mouse.move(600, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(600, grip.y - 120, { steps: 8 })
  await page.mouse.up()
  await page.locator('[data-filmstrip-button]').click()
  const menu = page.getByRole('button', { name: 'Меню', exact: true })
  for (const [theme, label] of [['dark', 'Тёмная'], ['light', 'Светлая']]) {
    section(label)
    const clip = page.locator(`[data-clip="${title}"]`)
    await clip.click({ position: { x: 45, y: 10 } })
    await page.mouse.move(600, 20)
    await h.wait(300)
    const dark = theme === 'dark'
    const ring = await clip.evaluate(el => getComputedStyle(el, '::after').boxShadow)
    // В светлой теме рамка — насыщенный средний розовый, не почти чёрный (просьба 2026-12-14)
    ok(ring === `rgb(${dark ? '254, 197, 219' : '182, 54, 118'}) 0px 0px 0px 2px inset`, `рамка выделения текста — 2 px своего оттенка: ${ring}`)

    // Читаем фактические крайние строки волны в обход сглаживания вдоль огибающей.
    const wave = () => page.locator(`[data-clip="${audio}"] canvas`).evaluate(cv => {
      const ctx = cv.getContext('2d')
      const at = y => [...ctx.getImageData(20, y, 1, 1).data.slice(0, 3)]
      return [at(0), at(cv.height - 1)]
    })
    const [base, peaks] = await wave()
    ok(contrast(base, peaks) >= 3 && (luminance(peaks) > luminance(base)) === dark, `волна контрастнее 3:1 и верной полярности: ${base} / ${peaks}`)
    const fills = await page.locator('[data-clip]').evaluateAll(els => els.map(el => getComputedStyle(el).getPropertyValue('--clip').trim()))
    ok(new Set(fills).size === 9, 'девять видов слоёв различаются цветом')
    ok(fills.every(c => contrast(c.slice(1).match(/../g).map(x => parseInt(x, 16)), [255, 255, 255]) >= 3), 'белые значки на всех заливках имеют контраст от 3:1')
    const palette = await h.ev(() => {
      const root = getComputedStyle(document.documentElement)
      return [...root].filter(key => key.startsWith('--color-kind-') && !key.endsWith('-hi') && !key.endsWith('-ring'))
        .map(key => root.getPropertyValue(key).trim().slice(1).match(/../g).map(x => parseInt(x, 16)))
    })
    // Виды разнесены по цветовому кругу (просьба 2026-12-14: розовый вернуть, однообразия нет), жёлтых и коричневых нет
    // (просьба 2026-12-08), насыщенность умеренная — дважды «чуть нежнее». Тон и насыщенность — OKLCH, у серой папки тона нет
    const lch = palette.map(([r, g, b]) => {
      const [R, G, B] = [r, g, b].map(c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
      const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
      const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
      return { C: Math.hypot(A, Bb), h: (Math.atan2(Bb, A) * 180 / Math.PI + 360) % 360 }
    })
    const hues = lch.filter(c => c.C > 0.06).map(c => c.h).sort((a, b) => a - b)
    const gap = Math.min(...hues.map((h, i) => ((hues[(i + 1) % hues.length] - h) + 360) % 360))
    ok(palette.length === 13 && hues.length === 12 && gap >= 12, `12 цветных видов разнесены по кругу не ближе 12°: ${gap.toFixed(1)}°`)
    ok(hues.some(h => h > 340 || h < 10), 'среди заливок есть розовая')
    ok(hues.every(h => h < 60 || h > 120), `жёлтых и коричневых заливок нет: ${hues.map(h => h.toFixed(0))}`)
    ok(lch.every(c => c.C <= 0.16), `цвета нежные, C не выше 0,16: ${lch.map(c => c.C.toFixed(2))}`)
    await h.shot(`v3-ui-palette-${theme}`)
    // Звук видео рисуется ниже миниатюр или узкой полоски. Находим пики по всей ширине:
    // у речи в произвольной точке может быть пауза, а край огибающей сглаживается.
    for (const film of [false, true]) {
      if (film) {
        await page.locator('[data-filmstrip-button]').click()
        await page.mouse.move(600, 20)
        await h.wait(300)
      }
      const [waveBg, waveFg] = await page.locator(`[data-clip="${video}"] canvas`).evaluate(cv => {
        const ctx = cv.getContext('2d')
        const top = cv.height - 20 * (cv.height / cv.clientHeight)
        const bg = [...ctx.getImageData(0, top, 1, 1).data]
        const row = ctx.getImageData(0, cv.height - 1, cv.width, 1).data
        let peak = 0
        for (let x = 4; x < row.length; x += 4) if (row[x] > row[peak]) peak = x
        return [bg, [...row.slice(peak, peak + 4)]]
      })
      const want = dark ? [[52, 93, 154, 255], [195, 216, 255, 255]] : [[52, 93, 154, 255], [180, 222, 252, 255]]
      ok(JSON.stringify([waveBg, waveFg]) === JSON.stringify(want), `звук видео ${film ? 'с кадрами' : 'без кадров'}: ${waveFg} на ${waveBg}`)
      ok(contrast(waveBg.slice(0, 3), waveFg.slice(0, 3)) >= 4, 'контраст светлой волны на синей полосе от 4:1')
    }
    await h.shot(`v3-ui-palette-${theme}-film`)
    await page.locator('[data-filmstrip-button]').click()
    const mute = page.locator(`[data-layer-name="${audio}"]`).locator('..').locator('[data-row-switch="mute"]')
    await mute.click()
    await page.mouse.move(600, 20)
    await h.wait(200)
    const [mutedBase, mutedPeaks] = await wave()
    ok([mutedBase, mutedPeaks].every(c => Math.max(...c) - Math.min(...c) < 20) && contrast(mutedBase, mutedPeaks) >= 3, 'при отключении звука волна нейтральная с контрастом от 3:1')
    ok(await page.locator('[data-muted-label]').innerText() === 'без звука', 'на дорожке видна отметка «без звука»')
    await h.shot(`v3-ui-palette-${theme}-muted`)
    await mute.click()
    await page.locator('[data-font-trigger]').first().click()
    await page.locator('[data-font-source="builtin"]').click()
    await h.wait(200)
    const source = page.locator('[data-font-source="builtin"]')
    ok(await source.evaluate(el => getComputedStyle(el).borderRadius === '4px' && getComputedStyle(el.parentElement).borderRadius === '6px'), 'у источников шрифта те же вложенные углы 6 и 4 px')
    await h.shot(`v3-ui-palette-${theme}-fonts`)
    await page.keyboard.press('Escape')

    await menu.click()
    await page.getByText('Тема', { exact: true }).hover()
    const light = page.getByText('Светлая', { exact: true })
    await light.waitFor()
    await h.wait(200)
    const panes = await page.locator('.pop').evaluateAll(els => els.map(el => getComputedStyle(el).borderRadius))
    ok(panes.length === 2 && panes.every(r => r === '8px'), 'у обоих уровней меню скругление 8 px')
    const shortcut = await page.getByText('⌘O', { exact: true }).evaluate(el => [getComputedStyle(el).color, getComputedStyle(el.closest('.pop')).backgroundColor])
    ok(contrast(...shortcut.map(rgb)) >= 4.5, 'подсказка горячей клавиши читается с контрастом от 4,5:1')
    await h.shot(`v3-ui-palette-${theme}-menu`)
    await page.keyboard.press('Escape')
    await menu.click()
    await page.getByText('Рендер…', { exact: true }).click()
    await h.wait(250)
    const dialog = page.locator('[data-export-dialog]')
    ok(await dialog.evaluate(el => getComputedStyle(el).borderRadius === '10px'), 'у модального окна скругление 10 px')
    const action = dialog.getByRole('button', { name: 'Начать рендер' })
    for (const hover of [false, true]) {
      if (hover) { await action.hover(); await h.wait(200) }
      const colors = await action.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])
      ok(contrast(...colors.map(rgb)) >= 4.5, `главная кнопка ${hover ? 'при наведении' : 'в покое'}: контраст от 4,5:1`)
    }
    await h.shot(`v3-ui-palette-${theme}-render`)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    const row = await clip.boundingBox()
    await page.mouse.move(row.x - 25, row.y + 4)
    await page.mouse.down()
    await page.mouse.move(row.x + 65, row.y + row.height - 3, { steps: 6 })
    const border = await page.locator('[data-selection-band]').evaluate(el => {
      const ctx = new OffscreenCanvas(1, 1).getContext('2d')
      ctx.fillStyle = getComputedStyle(el).borderColor
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    })
    // 70 % непрозрачности — 178,5 уровня, округление в canvas.
    const expected = dark ? [255, 255, 255, 178.5] : [47, 116, 232, 255]
    ok(border.every((v, i) => Math.abs(v - expected[i]) <= 0.5), `рамка выделения на фоне таймлайна: ${border}`)
    await h.shot(`v3-ui-palette-${theme}-band`)
    await page.mouse.up()

    const zoom = page.getByLabel('Масштаб таймлайна', { exact: true })
    await zoom.click({ position: { x: 30, y: 9 } })
    const thumb = page.locator('[data-timeline-thumb]')
    const bg = await thumb.evaluate(el => getComputedStyle(el).backgroundColor)
    ok(rgb(bg).join() === (dark ? '255,255,255' : '19,30,50'), `цвет ползунка прокрутки: ${bg}`)
    const r = await thumb.boundingBox()
    await page.mouse.move(r.x + 15, r.y + 3)
    await page.mouse.down()
    await page.mouse.move(r.x + 115, r.y + 3, { steps: 8 })
    await page.mouse.up()
    await page.mouse.move(600, 20)
    await h.wait(250)
    ok(Math.abs((await thumb.boundingBox()).x - r.x - 100) <= 1, 'ползунок переместился на 100 px с округлением до пикселя')
    await h.shot(`v3-ui-palette-${theme}-zoom`)
    await zoom.dblclick()
    if (dark) {
      await menu.click()
      await page.getByText('Тема', { exact: true }).hover()
      await light.click()
      await h.wait(200)
    }
  }
})
