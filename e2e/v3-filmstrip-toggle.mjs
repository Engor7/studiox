// Кнопка «Кадры на клипах» в панели таймлайна (рядом с подсветкой строки): выключает миниатюры кадров у видео и картинок,
// кэш миниатюр освобождается, пока видео раскладывается — ничего не распаковывается и клипы не перерисовываются.
// Режим запоминается между запусками; включение возвращает кадры.
import path from 'node:path'
import { FIX, finish, ok, open, section } from './lib.mjs'

const video = path.join(FIX, 'filmstrip-hue.mp4')
const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, errors, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const btn = page.locator('[data-filmstrip-button]')

/** Доля непрозрачных точек в полосе кадров клипа (верхняя часть холста клипа). */
const filled = () =>
  ev(() => {
    const c = window.__editor.getState().clips.find((x) => x.kind === 'video')
    const cv = [...document.querySelectorAll(`[data-clip="${c.id}"] canvas`)].find((x) => x.height > 20)
    if (!cv) return -1
    const row = cv.getContext('2d').getImageData(0, Math.floor(cv.height * 0.2), cv.width, 1).data
    let n = 0
    for (let i = 3; i < row.length; i += 4) if (row[i] > 200) n++
    return n / (row.length / 4)
  })
const cache = () => ev(() => window.__strip.cache.size)

section('Кадры показаны по умолчанию')
ok((await btn.getAttribute('aria-pressed')) === 'true', 'кнопка включена у нового пользователя')
await page.locator('input[type=file]').first().setInputFiles(video)
await page.waitForFunction(() => window.__editor.getState().clips.length >= 1 && !window.__editor.getState().importing)
await page.waitForFunction(() => window.__strip.cache.size > 5, null, { timeout: 15000 })
await page.waitForTimeout(500)
const before = await filled()
await shot('v3-filmstrip-toggle-on', true)
ok(before > 0.9, `полоса кадров заполнена: ${(before * 100).toFixed(0)}%`)

section('Выключить мышью')
await btn.click()
await page.waitForTimeout(300)
ok((await btn.getAttribute('aria-pressed')) === 'false', 'кнопка выключена')
const off = await filled()
ok(off < 0.05, `кадров на клипе нет: непрозрачно ${(off * 100).toFixed(1)}%`)
ok((await cache()) === 0, 'кэш миниатюр освобождён')
// Видео ещё раскладывается: новые кадры приходят, но миниатюры не делаются и клипы не перерисовываются
const v0 = await ev(() => window.__strip.getVersion())
const r0 = await ev((id) => window.__thumbs.ready(id), await ev(() => Object.keys(window.__editor.getState().assets)[0]))
await page.waitForTimeout(1500)
const r1 = await ev((id) => window.__thumbs.ready(id), await ev(() => Object.keys(window.__editor.getState().assets)[0]))
ok((await cache()) === 0 && (await ev(() => window.__strip.getVersion())) === v0, `за 1,5 с ни одной миниатюры и перерисовки (кадров перемотки разложено ${r0} → ${r1})`)
await page.mouse.move(700, 900)
await shot('v3-filmstrip-toggle-off', true)
await page.locator('[data-filmstrip-button]').screenshot({ path: 'e2e/out/v3-filmstrip-toggle-btn-off.png' })

section('Запоминается после перезапуска')
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__strip)
await page.waitForFunction(() => window.__editor.getState().clips.length >= 1 && !window.__editor.getState().importing, null, { timeout: 30000 })
await page.waitForTimeout(1500)
ok((await btn.getAttribute('aria-pressed')) === 'false', 'после перезагрузки кнопка выключена')
ok((await filled()) < 0.05 && (await cache()) === 0, 'после перезагрузки кадров нет и кэш пуст')

section('Включить обратно')
await btn.click()
await page.waitForFunction(() => window.__strip.cache.size > 5, null, { timeout: 15000 })
await page.waitForTimeout(500)
const back = await filled()
await page.mouse.move(700, 900)
await shot('v3-filmstrip-toggle-back', true)
await page.locator('[data-filmstrip-button]').screenshot({ path: 'e2e/out/v3-filmstrip-toggle-btn-on.png' })
ok((await btn.getAttribute('aria-pressed')) === 'true' && back > 0.9, `кадры вернулись: ${(back * 100).toFixed(0)}%`)

ok(errors.length === 0, 'нет ошибок в консоли')
await app.close()
finish()
