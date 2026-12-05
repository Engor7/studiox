/// Окно выбора эффекта по ⌘E / Ctrl+E (просьба 2026-12-06): у выделенного слоя посреди экрана окно со списком
/// эффектов, сверху поиск, фокус сразу в нём. ↑↓ и Enter, клик — добавить выделенным, Esc и клик мимо — закрыть.
/// Без выделения и у заблокированного слоя окно не открывается, вместо него подсказка.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const picker = page.locator('[data-fx-picker]')
  const fxOf = (id) => h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => e.type), id)
  const typeOf = (name) => h.ev((name) => window.__fx.EFFECTS.find((d) => d.name === name)?.type, name)
  const notice = () => h.ev(() => window.__editor.getState().notice?.text ?? '')
  const focused = () => h.ev(() => document.activeElement?.hasAttribute('data-fx-picker-search') ?? false)
  const active = () => page.locator('[data-fx-active]').getAttribute('data-fx-pick')
  const names = () => page.locator('[data-fx-pick]').evaluateAll((els) => els.map((e) => e.dataset.fxPick))

  await h.reset([1080, 1920], 30)
  const a = await h.shape([0.9, 0.3, 0.2, 1], [500, 500])
  const b = await h.shape([0.2, 0.5, 0.9, 1], [300, 300])

  section('без выделения окна нет')
  await h.select([])
  await page.keyboard.press('Meta+KeyE')
  await h.wait(150)
  ok((await picker.count()) === 0, 'без выделения окно не открылось')
  ok((await notice()).includes('Выдели слой'), `подсказка: ${await notice()}`)

  section('⌘E: окно посреди экрана, фокус в поиске')
  await h.select(a)
  await page.keyboard.press('Meta+KeyE')
  await picker.waitFor()
  ok(await focused(), 'фокус сразу в поле поиска')
  const vp = page.viewportSize()
  const box = await picker.getByRole('dialog').boundingBox()
  ok(Math.abs(box.x + box.width / 2 - vp.width / 2) <= 1 && Math.abs(box.y + box.height / 2 - vp.height / 2) <= 1, `окно по центру: ${Math.round(box.x + box.width / 2)},${Math.round(box.y + box.height / 2)} при ${vp.width / 2},${vp.height / 2}`)
  // У фигуры своя обводка, а стабилизация только у видео: их нет и во вкладке «Эффекты»
  const all = await h.ev(() => window.__fx.EFFECTS.filter((d) => d.type !== 'outline' && d.type !== 'stabilize').map((d) => d.name).sort().join())
  ok((await names()).sort().join() === all, `в окне все эффекты для фигуры: ${(await names()).length}`)
  ok((await active()) === (await names())[0], 'первый пункт выбран сразу')
  await h.shot('v3-effect-picker-open')

  section('поиск, стрелки, Enter')
  await page.keyboard.type('размыт')
  const found = await names()
  ok(found.length >= 2 && found.every((n) => /размыт/i.test(n)), `поиск «размыт»: ${found.join(', ')}`)
  ok((await active()) === found[0], 'после ввода выбран первый найденный')
  await page.keyboard.press('ArrowDown')
  ok((await active()) === found[1], `↓ — второй: ${await active()}`)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  ok((await active()) === found.at(-1), `↑ с первого — последний: ${await active()}`)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await h.shot('v3-effect-picker-search')
  await page.keyboard.press('Enter')
  await h.wait(150)
  ok((await picker.count()) === 0, 'Enter закрыл окно')
  ok(JSON.stringify(await fxOf(a)) === JSON.stringify([await typeOf(found[1])]), `добавлен выбранный «${found[1]}»: ${await fxOf(a)}`)
  ok((await page.locator('[data-effects-panel] [data-section="Эффекты"]').innerText()).includes(found[1]), 'эффект виден среди применённых в левой панели')
  await h.undo()
  ok((await fxOf(a)).length === 0, 'одна отмена убирает эффект')

  section('Ctrl+E и клик мышью, несколько выделенных')
  await h.select([a, b])
  await page.keyboard.press('Control+KeyE')
  await picker.waitFor()
  ok(await focused(), 'Ctrl+E тоже открывает, фокус в поиске')
  await page.keyboard.type('обесцв')
  const gray = (await names())[0]
  await page.locator(`[data-fx-pick="${gray}"]`).click()
  await h.wait(150)
  ok((await picker.count()) === 0, 'клик по эффекту закрыл окно')
  const fa = await fxOf(a), fb = await fxOf(b)
  ok(fa.length === 1 && fa[0] === (await typeOf(gray)) && JSON.stringify(fa) === JSON.stringify(fb), `«${gray}» добавлен обоим: ${fa} / ${fb}`)
  ok(JSON.stringify(await h.ev(() => window.__editor.getState().selection)) === JSON.stringify([a, b]), 'выделение не изменилось')
  await h.undo()

  section('закрыть без добавления')
  await h.select(a)
  for (const [how, close] of [
    ['Esc', () => page.keyboard.press('Escape')],
    ['⌘E ещё раз', () => page.keyboard.press('Meta+KeyE')],
    ['клик мимо окна', () => page.mouse.click(20, vp.height / 2)],
  ]) {
    await page.keyboard.press('Meta+KeyE')
    await picker.waitFor()
    await page.keyboard.type('а')
    await close()
    await h.wait(150)
    ok((await picker.count()) === 0 && (await fxOf(a)).length === 0, `${how}: окно закрыто, эффектов нет`)
  }
  ok(JSON.stringify(await h.ev(() => window.__editor.getState().selection)) === JSON.stringify([a]), 'Esc в окне не снял выделение слоя')
  await page.keyboard.press('Meta+KeyE')
  await picker.waitFor()
  ok((await page.locator('[data-fx-picker-search]').inputValue()) === '', 'при новом открытии поиск пустой')
  await page.keyboard.type('zzzz')
  ok((await page.locator('[data-fx-pick]').count()) === 0 && (await picker.innerText()).includes('Ничего не нашлось'), 'ничего не нашлось')
  await page.keyboard.press('Enter')
  ok((await picker.count()) === 1 && (await fxOf(a)).length === 0, 'Enter без пунктов ничего не делает')
  await page.keyboard.press('Escape')

  section('заблокированный слой')
  await h.patch(b, { locked: true })
  await h.select(b)
  await page.keyboard.press('Meta+KeyE')
  await h.wait(150)
  ok((await picker.count()) === 0, 'у заблокированного окно не открылось')
  ok((await notice()).includes('заблокирован'), `подсказка: ${await notice()}`)
  await h.patch(b, { locked: false })

  section('в списке горячих клавиш')
  await h.ev(async () => (await import('/src/components/HotkeysDialog.tsx')).openHotkeys())
  ok((await page.locator('[data-hotkeys-list]').innerText()).includes('⌘E'), '⌘E есть в окне «Горячие клавиши»')
  await page.keyboard.press('Escape')
})
