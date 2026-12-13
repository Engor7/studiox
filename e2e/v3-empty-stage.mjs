/// Подсказка на пустом холсте (вид по образцу пользователя 2026-12-14: три блока-окна, цветные значки, подпись).
/// Для шахматки проверяем более светлую клетку.
import { finish, fixtures, ok, open, OUT } from './lib.mjs'

const app = await open({ dsf: 1 })
const { page, shot, errors } = app
const hint = page.locator('[data-empty-stage]')
for (const background of ['#000000', '#ffffff', '#767676', '#777777', '#ff0000', '#0000ff', 'transparent', '#cfcfcf']) {
  await page.evaluate(background => window.__editor.getState().setProject({ background }), background)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const color = await hint.evaluate(el => getComputedStyle(el).color)
  const rgb = background === 'transparent' ? '#2b2b33' : background
  const channels = rgb.slice(1).match(/../g).map(hex => parseInt(hex, 16))
  const luminance = values => {
    const [r, g, b] = values.map(value => {
      const x = value / 255
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const opacity = await hint.locator('[data-empty-hint]').evaluate(el => Number(getComputedStyle(el).opacity))
  const ink = color === 'rgb(0, 0, 0)' ? 0 : color === 'rgb(255, 255, 255)' ? 255 : NaN
  const paper = luminance(channels)
  const text = luminance(channels.map(c => Math.round(c * (1 - opacity) + ink * opacity)))
  const contrast = (Math.max(paper, text) + 0.05) / (Math.min(paper, text) + 0.05)
  ok(contrast >= 4.5, `${background} — ${color}, контраст подсказки ${contrast.toFixed(2)}`)
  if (background === '#cfcfcf') ok(opacity === 0.8, 'на светло-сером фоне строка про перетаскивание приглушена')
  if (background === '#000000') ok(opacity === 0.55, 'на чёрном строка про перетаскивание тише заголовка, как на образце')
  ok(await hint.locator('[data-empty-card]').count() === 3 && await hint.locator('[data-empty-icon]').count() === 6, 'три блока и шесть значков: файлы, видео, фото, музыка, 3D, SVG')
  ok(await hint.locator('[data-empty-card] *').count() === 0, 'блоки пустые: полосы заголовка с точками нет')
  await hint.screenshot({ path: `${OUT}/empty-${background.replace('#', '')}.png` })
}
// Значки дугой: соседние на равном расстоянии (±2 px), все выше середины блоков
const centers = await hint.locator('[data-empty-icon]').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }))
const steps = centers.slice(1).map((c, i) => Math.hypot(c[0] - centers[i][0], c[1] - centers[i][1]))
ok(steps.every(d => Math.abs(d - steps[0]) <= 2), `значки на равном расстоянии друг от друга: ${steps.map(d => d.toFixed(1))}`)
const cards = await hint.locator('[data-empty-card]').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return r.y + r.height / 2 }))
const middle = cards.reduce((a, b) => a + b) / cards.length
ok(centers.every(c => c[1] < middle), 'все значки выше середины блоков')
await hint.hover()
await shot('empty-panel')
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), hint.click({ position: { x: 15, y: 15 } })])
await chooser.setFiles(fixtures().image)
await hint.waitFor({ state: 'detached' })
ok(await page.evaluate(() => window.__editor.getState().clips[0]?.kind === 'image'), 'клик у края добавил картинку, подсказка скрыта')
ok(!errors.length, 'нет ошибок в консоли')
await app.close()
finish()
