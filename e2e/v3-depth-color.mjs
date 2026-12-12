/// Цвет на дальней границе меняет RGB, сохраняя исходное покрытие пикселя.
import { smoke, ok, section } from './smoke.mjs'
import { cards, exportMatches } from './carousel-photos.mjs'

await smoke(async h => {
  const page = h.page
  const background = color => h.ev(background => window.__editor.getState().setProject({ background }), color)
  section('Цвет фона на кольце')
  await h.select(await cards(h, 12, [840, 500]))
  await background('#e52c31')
  await page.locator('[data-carousel-create]').click()
  await page.locator('[data-carousel-preset=ringTop]').click()
  await page.mouse.move(10, 10)
  await page.locator('[data-carousel-presets]').click()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  const block = page.locator('[data-depth-block]').first()
  const button = block.locator('[data-disclosure="Глубина"] > button')
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
  const number = async (path, value) => {
    const row = block.locator(`[data-prop="${path}"]`)
    await row.locator('[data-numfield]').click()
    await row.locator('input').fill(String(value))
    await row.locator('input').press('Enter')
  }
  await number('depth.dark', 100)
  await h.snap('black')
  const color = block.locator('[data-prop="depth.farColor"]')
  await color.locator('[data-color-trigger]').click()
  const pop = page.locator('[data-color-popover]')
  await pop.waitFor()
  ok(!await pop.locator('[data-color-opacity]').count(), 'у цвета вдали нет управления прозрачностью')
  await pop.getByRole('button', { name: /Цвет проекта #e52c31/i }).first().click()
  await page.keyboard.press('Escape')
  const props = (await h.clip(group)).props
  ok(props['depth.dark'].v === 1 && props['depth.farColor'].v.map(v => Math.round(v * 255)).join() === '229,44,49,255', 'выбрали фон проекта при силе 100%')
  await h.snap('red')
  const diff = await h.ev(() => {
    const a = window.__snaps.black.data, b = window.__snaps.red.data
    let max = 0, error = 0
    for (let i = 0; i < a.length; i += 4) {
      const r = b[i] - a[i]
      max = Math.max(max, r)
      error = Math.max(error, Math.abs(b[i+1] - a[i+1] - r * 44 / 229), Math.abs(b[i+2] - a[i+2] - r * 49 / 229))
    }
    return { max, error }
  })
  // Разность двух 8-битных снимков и пересчёт из красного канала дают до двух уровней округления.
  ok(diff.max >= 228 && diff.error < 2, 'у дальней кромки полный цвет, по всей ленте пропорции RGB сохранены ' + JSON.stringify(diff))
  await page.keyboard.press('Meta+z')
  await h.snap('undo')
  await h.same('black', 'undo', 'одна отмена возвращает чёрное затемнение')
  await page.keyboard.press('Meta+Shift+z')
  await h.snap('redo')
  await h.same('red', 'redo', 'повтор восстанавливает цвет')
  await number('depth.colorEnd', 60)
  ok((await h.clip(group)).props['depth.colorEnd'].v === 0.6, 'полный цвет с 60% глубины')
  await block.screenshot({ path: 'e2e/out/depth-color-panel.png' })
  await h.snap('early')
  const hidden = await h.ev(() => {
    const a = window.__snaps.black.data, b = window.__snaps.red.data, c = window.__snaps.early.data
    let total = 0, wrong = 0
    for (let i = 0; i < a.length; i += 4) {
      // Прирост красного при смене чёрного на красный равен доле глубины × 229.
      // Берём сплошную внутреннюю часть ленты, исключаем края со сглаживанием.
      if (b[i] - a[i] < 0.61 * 229 || a[i] > 100) continue
      total++
      if ([229, 44, 49].some((v, k) => Math.abs(c[i + k] - v) > 1)) wrong++
    }
    return { total, wrong }
  })
  ok(hidden.total > 0 && !hidden.wrong, 'задняя часть кольца сливается с фоном ' + JSON.stringify(hidden))
  await h.strip('depth-color-ring', [0, 10, 20, 30, 40, 50], { cols: 3, width: 360 })
  ok(await exportMatches(h, [0, 15, 30]), 'цвет движущейся ленты совпадает с экспортом до байта')
  await h.reloadKeeps(15)

  section('Синяя плоскость на зелёном фоне')
  await h.reset([480, 320])
  await background('#00ff00')
  const shape = await h.shape([0, 0, 1, 1], [200, 200])
  await h.patch(shape, { depthRange: [0, 100] })
  const check = async (label, rgb, frame = 0) => {
    await h.snap('plane', frame)
    const px = await h.px('plane', 0.5, 0.5)
    ok(rgb.every((v, i) => Math.abs(v - px[i]) <= 1), label + ' RGB ' + px.slice(0, 3).join())
  }
  await h.set(shape, 'position', [240, 160, 100])
  await h.snap('neutral')
  await h.set(shape, 'depth.farColor', [1, 0, 0, 1])
  await h.snap('zero')
  await h.same('neutral', 'zero', 'при нулевой силе цвет не меняет кадр')
  await h.set(shape, 'depth.dark', 0.0001)
  await check('почти нулевая сила', [0, 0, 255])
  await h.set(shape, 'depth.dark', 1)
  for (const z of [0, 25, 50, 75, 100]) {
    await h.set(shape, 'position', [240, 160, z])
    await check('глубина ' + z + '%, зелёный фон не просвечивает', [255 * z / 100, 0, 255 * (1 - z / 100)])
  }
  await h.set(shape, 'depth.colorEnd', 0.6)
  for (const z of [30, 60, 75, 100]) {
    await h.set(shape, 'position', [240, 160, z])
    const t = Math.min(1, z / 60)
    await check('граница 60%, глубина ' + z + '%', [255 * t, 0, 255 * (1 - t)])
  }
  await h.set(shape, 'depth.dark', 0.4)
  await check('сила цвета ограничивает примесь за границей', [102, 0, 153])
  await h.set(shape, 'depth.dark', 1)
  await h.set(shape, 'position', [240, 160, 30])
  await h.keys(shape, 'depth.colorEnd', [[0, 1], [30, 0.2]])
  await check('ключи границы от 100% до 20%, в середине 60%', [127.5, 0, 127.5], 15)
  await h.set(shape, 'position', [240, 160, 100])
  await h.set(shape, 'opacity', 0.5)
  await check('исходная непрозрачность слоя 50% сохраняется', [127.5, 127.5, 0])
  await h.set(shape, 'opacity', 1)
  await h.keys(shape, 'depth.farColor', [[0, [1, 0, 0, 1]], [30, [1, 1, 1, 1]]])
  await check('середина между красным и белым ключами', [255, 127.5, 127.5], 15)
  await h.set(shape, 'depth.fog', 0.5)
  await check('туман по-прежнему может уменьшать непрозрачность независимо от цвета', [127.5, 127.5, 0])
  await h.set(shape, 'depth.fog', 0)
  await h.set(shape, 'depth.farColor', [1, 0, 0, 1])
  await h.keys(shape, 'position', [[0, [0, 160, 70]], [30, [480, 160, 70]]])
  await h.ev(() => window.__editor.getState().setProject({ motionBlur: true, shutterAngle: 360, trailFrames: 0 }))
  await h.patch(shape, { motionBlur: true })
  await check('с движением и смазом цвет в центре остаётся красным', [255, 0, 0], 15)
  const edge = await h.ev(() => {
    const { data, W, H } = window.__snaps.plane
    const row = data.slice(W * H * 2, W * H * 2 + W * 4)
    return Array.from({ length: W }, (_, i) => row.slice(i * 4, i * 4 + 3)).filter(([r, g]) => r > 1 && g > 1)
  })
  ok(edge.length > 2 && edge.every(([, , b]) => b === 0), 'на смазанном краю только смесь красного с зелёной подложкой')
})
