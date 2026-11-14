/// 06g по уточнению пользователя: проверяем существующую фигуру как маску, без преобразования типа слоя.
import path from 'node:path'
import { finish, fixtures, importFile, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const select = (ids) => ev((ids) => window.__editor.getState().setSelection(ids), ids)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], assets: {}, selection: [], rowView: {}, sectionOpen: {}, maskSel: null, fxEdit: null, range: null })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const shape = (id) => ev(async (id) => {
  const { addLibraryShape } = await import('/src/lib/shapeLibrary.ts')
  const S = window.__editor
  S.getState().setSelection([])
  await addLibraryShape(id)
  const c = S.getState().clips.find((c) => c.kind === 'shape')
  S.getState().updateClip(c.id, { duration: 1, props: { ...c.props, size: { v: [256.4, 256.4, 0], keys: [] }, fill: { v: [1, 0, 0, 1], keys: [] }, strokeWidth: { v: 0, keys: [] } } })
  return c.id
}, id)
const samples = (n = 0, pts = [[320, 180], [20, 20]]) => ev(async ({ n, pts }) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  return pts.map(([x, y]) => Array.from(data.slice(((H - 1 - y) * W + x) * 4, ((H - 1 - y) * W + x) * 4 + 4)))
}, { n, pts })
const hash = () => ev(async () => {
  const { data } = await window.__frame.framePixels(0)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
})
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const black = (p) => same(p, [0, 0, 0, 255])
const menu = async (target, source) => {
  await select([target, source])
  await ev(() => window.__history.checkpoint())
  await page.locator(`[data-clip="${source}"]`).click({ button: 'right' })
  await page.getByText('Верхний как маску для нижнего', { exact: true }).click()
}

try {
  section('Фото в звезде: настоящее меню двух слоёв')
  await reset()
  await importFile(page, path.resolve('e2e/fixtures/photo.jpg'), 1)
  const photo = await ev(() => window.__editor.getState().clips[0].id)
  const original = await samples()
  ok(!black(original[0]), 'настоящее фото загружено, центр содержит изображение')
  const star = await shape('star')
  await menu(photo, star)
  const starClip = await clip(star)
  ok((await clip(photo)).matteFrom?.track === starClip.track && starClip.kind === 'shape', 'меню назначает звезду маской фото, источник остаётся фигурой')
  const masked = await samples()
  ok(same(masked[0], original[0]) && black(masked[1]), 'внутри звезды пиксель фото до байта, снаружи чёрный фон, красная фигура скрыта')
  await select([photo])
  await shot('v2-06g-photo-star')
  await ev(() => window.__history.undo())
  ok(!(await clip(photo)).matteFrom && (await clip(star)).kind === 'shape', 'одна отмена снимает маску и сохраняет фигуру')
  await ev(() => window.__history.redo())
  ok((await clip(photo)).matteFrom?.track === starClip.track && same(await samples(), masked), 'повтор восстанавливает связь и точные пиксели')

  section('Настоящий SVG с отверстиями: выбор «По слою»')
  await reset()
  await importFile(page, path.resolve('e2e/fixtures/photo.jpg'), 1)
  const ringPhoto = await ev(() => window.__editor.getState().clips[0].id)
  const points = [0, 40, 60, 75, 90, 105, 120, 132].map((r) => [320 + r, 180])
  const ringOriginal = await samples(0, points)
  const rings = await shape('8350cf17ef1df1')
  const ringTrack = (await clip(rings)).track
  await select([ringPhoto])
  const source = page.locator('[data-matte-source]')
  await source.selectOption(ringTrack)
  ok((await clip(ringPhoto)).matteFrom?.track === ringTrack && await source.inputValue() === ringTrack, 'выбор фигуры в «Маски → По слою» назначает маску')
  const ringMasked = await samples(0, points)
  ok([0, 1, 3, 5, 7].every((i) => black(ringMasked[i])), 'реальный SVG: пустой центр, два промежутка и наружность показывают фон')
  ok([2, 4, 6].every((i) => !black(ringOriginal[i]) && same(ringMasked[i], ringOriginal[i])), 'три кольца показывают исходные пиксели фото до байта')
  await shot('v2-06g-photo-rings')
  const before = await hash()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length === 2)
  ok((await clip(ringPhoto)).matteFrom?.track === ringTrack && (await clip(rings)).geom.id === '8350cf17ef1df1', 'перезагрузка сохраняет связь и самодостаточный контур фигуры')
  ok(await hash() === before, 'фото в SVG-маске после перезагрузки совпадает до байта')
  await page.locator('[data-matte-source]').selectOption('')
  ok(!(await clip(ringPhoto)).matteFrom && same(await samples(0, points.slice(0, 1)), ringOriginal.slice(0, 1)), '«Нет» снимает маску и возвращает фото в отверстии')

  section('Настоящее видео в фигуре')
  await reset()
  await importFile(page, fixtures().video, 1)
  const video = await ev(() => window.__editor.getState().clips[0].id)
  const videoOriginal = await samples(15)
  const videoStar = await shape('star')
  await menu(video, videoStar)
  const videoMasked = await samples(15)
  ok((await clip(video)).matteFrom?.track === (await clip(videoStar)).track && !black(videoOriginal[0]) && same(videoMasked[0], videoOriginal[0]) && black(videoMasked[1]), 'настоящий кадр видео 15: внутри исходный пиксель, снаружи фон')
  await ev(() => window.__playback.seek(0.5))
  await select([video])
  await shot('v2-06g-video-star')
  ok(errors.length === 0, `нет ошибок консоли Chrome/Metal${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await app.close()
}
finish()
