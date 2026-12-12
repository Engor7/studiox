/// Спираль и ряд заполняются с края. Главная остаётся на месте и ждёт своей очереди.
import { smoke, ok, section } from './smoke.mjs'
import { cards, exportMatches } from './carousel-photos.mjs'

await smoke(async h => {
  const page = h.page
  await h.select(await cards(h, 13, [540, 800]))
  await page.locator('[data-carousel-create]').click()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  const preset = async id => {
    if (!await page.locator('[data-carousel-library]').count()) await page.locator('[data-carousel-presets]').click()
    await page.locator(`[data-carousel-preset="${id}"]`).click()
    await page.mouse.move(10, 10)
    await page.locator('[data-carousel-presets]').click()
  }
  const effect = async side => {
    await page.locator(`[data-carousel-phase="${side}"]`).click()
    await page.locator(`[data-carousel-effect="${side}"]`).selectOption('trace')
    await h.set(group, side === 'enter' ? 'car.inDur' : 'car.outDur', 2)
  }
  const sequence = page.locator('[data-carousel-sequence=enter]')
  const frames = [4, 10, 16, 22, 24, 28, 36, 44, 52, 60]
  const verify = async (label, ascending, exit = false) => {
    const r = await h.ev(({ group, exit }) => {
      const s = window.__editor.getState(), P = s.project, g = s.clips.find(c => c.id === group)
      const at = f => window.__carousel.carouselPlaces(s.clips, g, f / P.fps, P.fps, P).cards
      const full = at(exit ? 179 : 60), times = Array(full.length).fill(-1)
      let fixed = true
      for (let i = 0; i <= 60; i++) {
        for (const c of at(exit ? 179 + i : i)) {
          if (times[c.index] < 0 && (exit ? c.opacity === 0 : c.opacity > 0)) times[c.index] = i
          const target = full[c.index]
          if (c.p.some((x, j) => Math.abs(x - target.p[j]) > 1e-6) || JSON.stringify(c.axes) !== JSON.stringify(target.axes)) fixed = false
        }
      }
      return { times, fixed, path: full.toSorted((a, b) => a.s - b.s).map(c => c.index), main: full.toSorted((a, b) => Math.abs(a.d) - Math.abs(b.d))[0].index }
    }, { group, exit })
    const order = ascending ? r.path : r.path.reverse()
    // Задержка 80% от 60 кадров, 12 промежутков по 4 кадра. На уходе до полного погасания нужно 12 кадров.
    ok(order.length === 13 && order.every((id, i) => r.times[id] === (exit ? 12 : 1) + i * 4), label + ' по местам без пропусков, кадры по строкам ' + r.times.join())
    ok(r.fixed, label + ' без вращения и сдвига')
    if (!exit) ok(r.times[r.main] === 25, label + ' главная появляется седьмой на кадре 25')
  }
  section('Спираль с постоянной прокруткой')
  await preset('spiral')
  await effect('enter')
  ok(await sequence.inputValue() === 'down', 'по умолчанию спираль заполняется сверху вниз')
  await verify('Спираль сверху вниз', false)
  await page.locator('[data-carousel-motion]').screenshot({ path: 'e2e/out/carousel-spiral-order.png' })
  await h.strip('carousel-spiral-down', frames, { cols: 5, width: 215 })
  await sequence.selectOption('up')
  await verify('Спираль снизу вверх', true)
  await sequence.selectOption('start')
  await verify('Спираль с начала', true)
  await sequence.selectOption('end')
  await verify('Спираль с конца', false)
  await sequence.selectOption('down')
  await effect('exit')
  await page.locator('[data-carousel-sequence=exit]').selectOption('up')
  await verify('Уход по спирали снизу вверх', true, true)
  ok(await exportMatches(h, [10, 24, 28, 42, 211]), 'появление и уход по спирали совпадают с экспортом до байта')
  await h.reloadKeeps(28)
  await h.select(group)
  await h.ev(() => window.__playback.seek(0))
  section('Вертикальный ряд')
  await preset('column')
  await page.locator('[data-carousel-phase=enter]').click()
  await verify('Ряд сверху вниз', true)
  await h.strip('carousel-column-down', frames, { cols: 5, width: 185 })
  await verify('Уход снизу вверх', false, true)
  await h.set(group, 'car.dir', -90)
  await verify('Обратный ряд сверху вниз', false)
})
