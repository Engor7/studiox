/// Линейка таймлайна и головка плейхеда (просьба 2026-12-07): риски свисают от верхнего края, подпись справа от крупной;
/// головка — закладка у самого верха линейки, остриё на оси плейхеда, линия без разрыва на стыке с дорожками.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  await page.locator('button[title^="Фигура"]').first().click()
  await h.wait(300)
  const ruler = page.locator('[data-timeline-ruler]')
  const r = await ruler.boundingBox()
  const pps = Number(await ruler.getAttribute('data-timeline-ruler'))

  section('Клик по линейке — головка там же, у верхнего края')
  await page.mouse.click(r.x + 10 + 1.5 * pps, r.y + r.height / 2)
  await page.mouse.move(r.x + r.width / 2, r.y - 200)
  const time = await h.ev(() => window.__editor.getState().time)
  ok(Math.abs(time - 1.5) < 0.05, `плейхед на 1,5 с: ${time.toFixed(3)}`)
  const head = await page.locator('[data-playhead-head]').boundingBox()
  const line = await page.locator('[data-playhead]').boundingBox()
  // Допуск 0,5 px: координаты в браузере округляются до половины пикселя
  ok(Math.abs(head.x + head.width / 2 - (line.x + line.width / 2)) <= 0.5, `остриё на оси линии дорожек: ${(head.x + head.width / 2).toFixed(2)} и ${(line.x + line.width / 2).toFixed(2)}`)
  ok(Math.abs(head.y - r.y) <= 0.5, `головка у верхнего края линейки: ${head.y} и ${r.y}`)
  ok(head.height < r.height, `головка не во всю высоту линейки: ${head.height} < ${r.height}`)

  section('Линия плейхеда сплошная через нижнюю границу линейки')
  // Линия в линейке доходит до низа её рамки (с границей 1 px), линия дорожек начинается не ниже: щели нет
  const inRuler = await page.locator('[data-playhead-head]').locator('..').boundingBox()
  ok(inRuler.y + inRuler.height >= r.y + r.height - 0.01, `линия в линейке до низа границы: ${inRuler.y + inRuler.height} и ${r.y + r.height}`)
  ok(line.y <= r.y + r.height, `линия дорожек начинается не ниже линейки: ${line.y}`)

  section('Риски от верхнего края, подписи справа от крупных')
  const ticks = await h.ev(() => [...document.querySelectorAll('[data-ruler-tick]')].map(e => {
    const b = e.getBoundingClientRect(), s = e.querySelector('span')?.getBoundingClientRect()
    return { level: Number(e.dataset.rulerTick), top: b.top, h: b.height, x: b.left, label: s ? { left: s.left, top: s.top, bottom: s.bottom } : null }
  }))
  ok(ticks.length > 20 && ticks.every(t => Math.abs(t.top - r.y) <= 0.5), `все ${ticks.length} рисок начинаются у верхнего края`)
  const by = l => ticks.filter(t => t.level === l)
  ok(by(2).length >= 3 && by(0).length >= 10, `есть крупные (${by(2).length}) и мелкие (${by(0).length})`)
  const hMax = Math.max(...by(0).map(t => t.h)), hMid = by(1).length ? Math.min(...by(1).map(t => t.h)) : null, hBig = Math.min(...by(2).map(t => t.h))
  ok(hMax < hBig && (hMid === null || (hMax < hMid && hMid < hBig)), `крупная длиннее средней, средняя длиннее мелкой: ${hBig} > ${hMid} > ${hMax}`)
  ok(hBig < r.height / 2, `крупная риска короче половины линейки: ${hBig}`)
  ok(by(2).every(t => t.label && t.label.left > t.x && t.label.top >= r.y + hBig / 2 && t.label.bottom <= r.y + r.height), 'подпись правее своей риски и в пределах линейки')
  await h.shot('v3-ruler')

  section('Светлая тема')
  await h.ev(() => (document.documentElement.dataset.theme = 'light'))
  await h.wait(200)
  const fill = await h.ev(() => getComputedStyle(document.querySelector('[data-playhead-head]')).color)
  const lineBg = await h.ev(() => getComputedStyle(document.querySelector('[data-playhead]')).backgroundColor)
  ok(fill === lineBg, `головка цветом линии: ${fill}`)
  await h.shot('v3-ruler-light')
})
