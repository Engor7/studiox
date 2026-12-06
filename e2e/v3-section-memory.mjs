/// Свёрнутые разделы панелей запоминаются для всех слоёв и после перезагрузки (2026-12-06):
/// свернул «Выравнивание» у одной фигуры — оно свёрнуто у другой фигуры, у фото и после перезагрузки; раскрыл — раскрыто везде.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const page = h.page
  const head = title => page.locator(`[data-section="${title}"] > div > button[aria-expanded]`).first()
  const isOpen = async title => (await head(title).getAttribute('aria-expanded')) === 'true'
  const body = title => page.locator(`[data-section="${title}"] > div`).nth(1)

  await h.reset([1920, 1080])
  const a = await h.shape([0.9, 0.3, 0.2, 1], [400, 400])
  const b = await h.shape([0.2, 0.5, 0.9, 1], [300, 300])
  const photo = await h.photo()

  section('Свернул у одного слоя — свёрнуто у всех')
  await h.select(a); await h.wait()
  ok(await isOpen('Выравнивание') && await isOpen('Трансформ'), 'по умолчанию разделы раскрыты')
  await head('Выравнивание').click(); await head('Трансформ').click(); await h.wait()
  ok(!(await isOpen('Выравнивание')) && !(await body('Выравнивание').count()) && !(await isOpen('Трансформ')), 'свернул «Выравнивание» и «Трансформ»: содержимого нет')
  await h.select(b); await h.wait()
  ok(!(await isOpen('Выравнивание')) && !(await isOpen('Трансформ')) && await isOpen('Фигура'), 'у другой фигуры те же свёрнуты, «Фигура» раскрыта')
  await h.select(photo); await h.wait()
  ok(!(await isOpen('Выравнивание')) && !(await isOpen('Трансформ')), 'у фото тоже свёрнуты')
  await h.shot('v3-section-memory-photo')

  section('Вкладка «Анимации» слева — так же')
  await page.locator('[data-side-tab="anim"]').click(); await h.wait()
  await head('Появление').click(); await h.wait()
  await h.select(a); await h.wait()
  ok(!(await isOpen('Появление')) && await isOpen('Исчезновение'), 'свёрнутое «Появление» осталось свёрнутым у другого слоя')

  section('После перезагрузки')
  await h.ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor)
  await h.select(b); await h.wait()
  await head('Трансформ').waitFor()
  ok(!(await isOpen('Выравнивание')) && !(await isOpen('Трансформ')) && await isOpen('Фигура'), 'после перезагрузки свёрнуты те же разделы')
  ok(!(await isOpen('Появление')), '«Появление» во вкладке «Анимации» тоже свёрнуто')

  section('Раскрыл — раскрыто везде')
  await head('Выравнивание').click(); await h.wait()
  await h.select(photo); await h.wait()
  ok(await isOpen('Выравнивание') && !(await isOpen('Трансформ')), 'у фото «Выравнивание» снова раскрыто, «Трансформ» свёрнут')
  await h.shot('v3-section-memory-open')
})
