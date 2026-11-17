// C2: фоны «Точки» и «Соты»: ноль, повтор, виды, волна движется, меню «Фон», стыки линий.
import { background, presetsDiffer } from './bg.mjs'
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Точки')
  await h.reset()
  const dots = await background(h, 'bgDots', [0.06, 0.07, 0.1, 1])
  await presetsDiffer(h, dots)
  await dots.preset('Дышащие пятна')
  await h.moves(0, 20, 'у «Точек» волна со скоростью движется')
  await h.stable(20)
  await dots.preset('Полутон')
  await h.png('v3-c2-dots')

  section('Соты')
  await h.reset()
  const cells = await background(h, 'bgCells', [0.06, 0.07, 0.1, 1])
  await presetsDiffer(h, cells)
  await cells.preset('Соты с огоньками')
  await h.stable(20)
  await h.png('v3-c2-cells', 20)
  await cells.preset('Треугольники')
  await h.png('v3-c2-tri')

  section('Меню «Фон»')
  await h.page.locator('[data-add-background]').click()
  const names = await Promise.all(['Точки', 'Соты'].map((t) => h.page.getByText(t, { exact: true }).first().isVisible()))
  ok(names.every(Boolean), `в меню «Фон» есть «Точки» и «Соты»: ${names}`)
  await h.page.keyboard.press('Escape')
  await h.reloadKeeps(20)
})
