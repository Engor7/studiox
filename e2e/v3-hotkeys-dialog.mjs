/// Горячие клавиши — окно из «Меню» в шапке (просьба 2026-12-05): меню называется «Меню», списка в правой панели нет,
/// окно с группами клавиш, сквозь него клавиши редактора не работают, закрывается Esc, крестиком и кликом мимо.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const dialog = page.locator('[role="dialog"][aria-label="Горячие клавиши"]')
  const openFromMenu = async () => {
    await page.getByRole('button', { name: 'Меню', exact: true }).click()
    await page.getByText('Горячие клавиши', { exact: true }).click()
    await dialog.waitFor()
  }

  await h.reset([1080, 1920], 30)

  section('меню и правая панель')
  ok((await page.getByRole('button', { name: 'Файл', exact: true }).count()) === 0, 'кнопки «Файл» в шапке нет')
  await page.getByRole('button', { name: 'Меню', exact: true }).click()
  // У выпадающего меню нет своей пометки: берём всплывшую панель с пунктами проекта
  const items = await page.locator('body > div.fixed', { hasText: 'Место на диске' }).last().innerText()
  ok(/Новый[\s\S]*Открыть[\s\S]*Сохранить[\s\S]*Экспорт[\s\S]*Место на диске[\s\S]*Горячие клавиши/.test(items), `в «Меню» прежние пункты и последним «Горячие клавиши»: ${items.replace(/\s+/g, ' ')}`)
  await h.shot('v3-hotkeys-menu')
  await page.keyboard.press('Escape')
  ok(!(await page.locator('[data-inspector-panel]').innerText()).includes('Горячие клавиши'), 'в правой панели списка горячих клавиш нет')

  section('окно')
  await openFromMenu()
  const text = await dialog.innerText()
  for (const g of ['Проект', 'Воспроизведение', 'Монтаж', 'Слои', 'Таймлайн', 'Свойства и ключи', 'Редактор кривых', 'Холст', '3D и вид']) {
    ok(text.toUpperCase().includes(g.toUpperCase()), `группа «${g}»`)
  }
  ok(text.includes('⌘B') && text.includes('разрезать по плейхеду') && text.includes('F9 · ⇧F9 · ⌘⇧F9'), 'клавиши с описаниями на месте')
  const list = await page.locator('[data-hotkeys-list]').evaluate((el) => ({ h: el.clientHeight, w: el.clientWidth, sw: el.scrollWidth, vh: innerHeight }))
  ok(list.h <= list.vh * 0.72 + 1, `список не выше 72% окна: ${list.h} из ${list.vh}`)
  ok(list.sw <= list.w, `прокрутки вбок нет: ширина содержимого ${list.sw} при ${list.w}`)
  // Колонка клавиш одной ширины во всех группах: описания начинаются ровно
  const lefts = await page.locator('[data-hotkeys-list] > div').evaluateAll((cols) => cols.map((c) => [...new Set([...c.querySelectorAll('section span.text-muted')].map((e) => Math.round(e.getBoundingClientRect().left)))]))
  ok(lefts.every((l) => l.length === 1), `в каждой колонке описания с одного края: ${JSON.stringify(lefts)}`)
  await h.shot('v3-hotkeys-dialog')

  section('сквозь окно клавиши редактора не работают')
  const playing0 = await h.ev(() => window.__editor.getState().playing)
  const tool0 = await h.ev(() => window.__editor.getState().tool)
  await page.keyboard.press('Space')
  await page.keyboard.press('KeyB')
  await h.wait(200)
  ok((await h.ev(() => window.__editor.getState().playing)) === playing0, 'Пробел не включил воспроизведение')
  ok((await h.ev(() => window.__editor.getState().tool)) === tool0, 'B не переключил лезвие')

  section('закрыть')
  await page.keyboard.press('Escape')
  ok((await dialog.count()) === 0, 'Esc закрывает окно')
  await openFromMenu()
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  ok((await dialog.count()) === 0, 'крестик закрывает окно')
  await openFromMenu()
  await page.mouse.click(20, page.viewportSize().height - 20)
  ok((await dialog.count()) === 0, 'клик мимо закрывает окно')
  await page.keyboard.press('KeyB')
  ok((await h.ev(() => window.__editor.getState().tool)) === 'blade', 'после закрытия клавиши снова у редактора: B — лезвие')
  await page.keyboard.press('KeyV')
}, { viewport: { width: 1512, height: 945 } })
