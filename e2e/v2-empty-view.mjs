// Переключение вида без объектов и после удаления последнего слоя — настоящими кнопками и клавишами.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 945 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const mode = () => ev(() => window.__editor.getState().space.mode)
const count = () => ev(() => window.__editor.getState().clips.length)
const button = (id) => page.locator(`[data-view-btn="${id}"]`)
const view = async (mode) => {
  await button(mode).click()
  await page.waitForFunction((mode) => window.__editor.getState().space.mode === mode, mode)
}

try {
  await ev(() => {
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], selection: [], subjects: [], rowView: {}, keySelection: new Set(), range: null, space: { ...S.getState().space, mode: 'frame', orbitSet: false } })
    S.getState().setProject({ width: 1920, height: 1080, quality: 1, fps: 30, background: '#10101a' })
    window.__playback.seek(0)
  })

  section('Пустой таймлайн: вход и выход мышью и клавиатурой')
  ok(await count() === 0, 'проект без слоёв')
  ok(await button('frame').isVisible() && await button('free').isVisible(), 'оба вида доступны на пустом таймлайне')
  await view('free')
  ok(await mode() === 'free', 'кнопка включает свободный вид без объектов')
  ok(await button('frame').isVisible(), 'из свободного вида виден выход в камеру')
  const orbit = await ev(() => window.__editor.getState().space.orbit)
  await shot('v2-empty-view-free')
  await view('frame')
  ok(await mode() === 'frame' && await count() === 0, 'кнопка возвращает к камере без добавления объекта')
  ok(await button('zoom-fit').isVisible(), 'в камере доступны обычные настройки масштаба')
  await shot('v2-empty-view-frame')
  await view('free')
  ok(JSON.stringify(await ev(() => window.__editor.getState().space.orbit)) === JSON.stringify(orbit), 'повторный вход сохраняет ракурс пустой сцены')
  await page.keyboard.press('Backquote')
  ok(await mode() === 'frame', 'клавиша ё возвращает к камере без слоёв')
  await page.keyboard.press('Backquote')
  ok(await mode() === 'free', 'клавиша ё включает свободный вид без слоёв')
  await view('frame')

  section('Удаление последнего объекта в свободном виде')
  await page.locator('[data-shape-tools] button').first().click()
  await page.waitForFunction(() => window.__editor.getState().clips.length === 1)
  const id = await ev(() => window.__editor.getState().clips[0].id)
  ok(await ev((id) => window.__editor.getState().selection.includes(id), id), 'добавленная мышью фигура выделена')
  await view('free')
  await shot('v2-empty-view-layer')
  await page.keyboard.press('Backspace')
  await page.waitForFunction(() => window.__editor.getState().clips.length === 0)
  ok(await mode() === 'free', 'удаление последнего объекта сохраняет выбранный вид')
  ok(await button('frame').isVisible(), 'после удаления последнего объекта кнопка камеры остаётся')
  await shot('v2-empty-view-deleted')
  await view('frame')
  ok(await mode() === 'frame', 'после удаления последнего объекта можно выйти мышью')
  await page.keyboard.press('Meta+z')
  await page.waitForFunction(() => window.__editor.getState().clips.length === 1)
  ok(await ev((id) => window.__editor.getState().clips[0].id === id, id), 'переключение вида не мешает отменить удаление')

  section('Слои без картинки и уменьшенное окно')
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: [], selection: [] })
    S.getState().addClip(window.__project.newLightClip(S.getState().project, 0, 'ambient', { duration: 5 }))
  })
  ok(await button('frame').isVisible() && await button('free').isVisible(), 'переключатель доступен, когда в проекте только свет')
  await view('free')
  await view('frame')
  ok(await mode() === 'frame' && await count() === 1, 'оба вида работают со слоем света без объекта')
  await ev(() => window.__editor.setState({ clips: [], selection: [] }))
  await page.setViewportSize({ width: 1280, height: 800 })
  await view('free')
  const box = await button('frame').boundingBox()
  ok(box.x >= 0 && box.x + box.width <= 1280, 'в окне 1280 px кнопка камеры целиком видна')
  await shot('v2-empty-view-small')
  await view('frame')
  ok(await mode() === 'frame', 'в уменьшенном окне выход из пустого свободного вида работает')
  ok(errors.length === 0, 'нет ошибок в консоли')
} finally {
  await app.close()
}
finish()
