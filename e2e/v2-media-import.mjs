// Пачки настоящих файлов: единое время, выделение, отмена, ошибки и смена проекта во время чтения.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { finish, FIX, fixtures, ok, open, section } from './lib.mjs'

const { image, video } = fixtures()
const images = ['import-one.png', 'import-two.png', 'import-three.png'].map(name => {
  const file = path.join(FIX, name)
  fs.copyFileSync(image, file)
  return file
})
const audio = path.join(FIX, 'import-tone.wav')
if (!fs.existsSync(audio)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', audio])
const broken = path.join(FIX, 'broken.png')
fs.writeFileSync(broken, 'broken image')
const app = await open({ viewport: { width: 1512, height: 1050 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const state = () => ev(() => {
  const s = window.__editor.getState()
  return { clips: s.clips, selection: s.selection, importing: s.importing, error: s.importError, assets: Object.keys(s.assets), fps: s.project.fps }
})
const reset = async (time = 0, existing = false) => ev(async ({ time, existing }) => {
  const { detachProject } = await import('/src/lib/persist/session.ts')
  detachProject()
  const S = window.__editor, P = window.__project
  S.setState({ opening: false, time, zoom: 70, project: { ...P.DEFAULT_PROJECT, fps: 25, fpsAuto: false } })
  if (existing) S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 12, name: 'Прежний слой' }))
  window.__history.resetHistory()
}, { time, existing })
const pick = async files => {
  await page.locator('input[type=file]').first().setInputFiles(files)
  await page.waitForFunction(() => !window.__editor.getState().importing)
}
const selectedAll = s => s.selection.length === s.clips.length && s.clips.every(c => s.selection.includes(c.id))
const armGate = () => ev(() => {
  const decode = window.createImageBitmap.bind(window)
  window.__decodeOriginal = decode
  window.__importEntered = false
  window.createImageBitmap = async (...args) => {
    const bitmap = await decode(...args)
    if (args[0]?.name?.startsWith('slow-')) {
      window.__importEntered = true
      await new Promise(resolve => { window.__releaseImport = resolve })
      window.__delayedBitmap = bitmap
    }
    return bitmap
  }
})
const releaseGate = () => ev(() => {
  window.createImageBitmap = window.__decodeOriginal
  window.__releaseImport()
})
const slowImage = path.join(FIX, 'slow-picture.png')
fs.copyFileSync(image, slowImage)
const newSlowImage = path.join(FIX, 'slow-current.png')
fs.copyFileSync(image, newSlowImage)

try {
  section('Три картинки в пустом проекте при ненулевом плейхеде')
  await reset(2.24)
  await pick(images)
  let s = await state()
  ok(s.clips.length === 3 && s.clips.every(c => c.start === 0), 'вся первая пачка начинается с нуля')
  ok(s.clips.every(c => c.duration === 3), 'у всех картинок единая длительность 3 секунды')
  ok(s.clips.every(c => c.props.scale.v.join() === '1,1,1'), 'первая пачка сохраняет прежний масштаб первой картинки у всех изображений')
  ok(selectedAll(s), 'сразу выделены все три картинки')
  ok(new Set(s.clips.map(c => c.track)).size === 3, 'каждая картинка на своей строке')
  const rects = await page.locator('[data-clip]').evaluateAll(list => list.map(el => {
    const r = el.getBoundingClientRect()
    return { x: r.x, width: r.width }
  }))
  ok(rects.length === 3 && rects.every(r => r.x === rects[0].x && r.width === rects[0].width), 'настоящие блоки таймлайна начинаются вместе и равны по ширине')
  await shot('media-import-empty')
  await ev(() => window.__history.undo())
  ok((await state()).clips.length === 0, 'одна отмена убирает всю пачку')
  await ev(() => window.__history.redo())
  ok(JSON.stringify((await state()).clips) === JSON.stringify(s.clips), 'один повтор возвращает всю пачку с теми же полями')

  section('Настоящее перетаскивание файлов в заполненный проект')
  await reset(4.02, true)
  const cdp = await page.context().newCDPSession(page)
  const drag = { x: 650, y: 250, data: { items: [], files: images, dragOperationsMask: 1 } }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...drag })
  await page.waitForFunction(() => window.__editor.getState().clips.length === 4 && !window.__editor.getState().importing)
  s = await state()
  const added = s.clips.filter(c => c.kind === 'image')
  ok(added.every(c => c.start === 4 && c.duration === 3), 'drop: одна позиция на сетке 25 к/с и одна длительность')
  ok(s.selection.length === 3 && added.every(c => s.selection.includes(c.id)), 'выделена только новая пачка, прежний слой исключён')
  ok(added.map(c => c.name).join('|') === 'import-one|import-two|import-three', 'порядок файлов сохранён')
  await shot('media-import-existing')
  await ev(() => window.__history.undo())
  ok((await state()).clips.length === 1, 'drop отменяется одним шагом и сохраняет прежний слой')

  section('Медленное чтение и следующий импорт во время первого')
  await reset(3.16, true)
  await armGate()
  await page.locator('input[type=file]').first().setInputFiles([slowImage, images[1]])
  await page.waitForFunction(() => window.__importEntered)
  await ev(() => {
    const S = window.__editor
    S.setState({ time: 8 })
    S.getState().updateClip(S.getState().clips[0].id, { name: 'Правка во время чтения' })
  })
  await page.waitForTimeout(350)
  ok((await state()).clips.length === 1, 'недочитанная пачка не появляется частями')
  await page.locator('input[type=file]').first().setInputFiles(images[2])
  await releaseGate()
  await page.waitForFunction(() => window.__editor.getState().clips.length === 4 && !window.__editor.getState().importing)
  s = await state()
  ok(s.clips.filter(c => ['slow-picture', 'import-two'].includes(c.name)).every(c => c.start === 3.16), 'время первой пачки зафиксировано до чтения файлов')
  ok(s.clips.find(c => c.name === 'import-three')?.start === 8, 'следующая пачка получает собственное время вызова')
  ok(s.clips.map(c => c.name).join('|') === 'Правка во время чтения|slow-picture|import-two|import-three', 'перекрывающиеся импорты добавляются в порядке вызова')
  ok(s.selection.length === 1 && s.clips.find(c => c.id === s.selection[0])?.name === 'import-three', 'последняя пачка получает выделение')
  await ev(() => window.__history.undo())
  ok((await state()).clips.length === 3, 'последняя пачка отменяется отдельно')
  await ev(() => window.__history.undo())
  s = await state()
  ok(s.clips.length === 1 && s.clips[0].name === 'Правка во время чтения', 'первая пачка отменяется целиком, посторонняя правка сохранена')
  await ev(() => window.__history.undo())
  ok((await state()).clips[0]?.name === 'Прежний слой', 'правка во время чтения тоже остаётся отдельным шагом')

  section('Повреждённый файл между исправными')
  await reset()
  await pick([images[0], broken, images[2]])
  s = await state()
  ok(s.clips.length === 2 && s.clips.every(c => c.start === 0 && c.duration === 3), 'ошибка одного файла не мешает оставшимся')
  ok(selectedAll(s), 'выделены все успешно добавленные файлы')
  ok(s.error?.includes('broken.png'), 'ошибка называет повреждённый файл')
  await ev(() => window.__history.undo())
  ok((await state()).clips.length === 0, 'успешные файлы после ошибки отменяются одним шагом')
  await pick([broken])
  ok((await state()).clips.length === 0 && !(await state()).importing, 'полностью неудачный импорт не создаёт слоёв и завершает ожидание')
  await pick(images)
  ok(selectedAll(await state()) && !(await state()).error, 'следующий успешный импорт работает и убирает старую ошибку')

  section('Видео, звук и картинки в одной пачке')
  await reset(2)
  await ev(() => window.__editor.setState(s => ({ project: { ...s.project, fpsAuto: true } })))
  await pick([video, images[0], audio, images[1]])
  s = await state()
  ok(s.clips.length === 4 && s.clips.every(c => c.start === 0), 'смешанная первая пачка начинается вместе')
  ok(s.clips.filter(c => c.kind === 'image').every(c => c.duration === 3), 'картинки одинаковой длины и рядом с видео/звуком')
  ok(s.clips.find(c => c.kind === 'video')?.duration === 6 && s.clips.find(c => c.kind === 'audio')?.duration === 2, 'видео и звук сохраняют настоящую длительность')
  ok(s.fps === 30 && selectedAll(s), 'авточастота первого видео и общее выделение сохранены')
  await ev(() => window.__history.undo())
  ok((await state()).clips.length === 0 && (await state()).fps === 25, 'смешанная пачка и авточастота отменяются одним шагом')
  await ev(() => window.__history.redo())
  ok(JSON.stringify((await state()).clips) === JSON.stringify(s.clips), 'повтор возвращает весь смешанный импорт')
  await ev(() => window.__editor.getState().setSelection(window.__editor.getState().clips.map(c => c.id)))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !window.__editor.getState().opening)
  const restored = await state()
  ok(restored.clips.length === 4 && restored.clips.every(c => c.start === 0 && c.duration === s.clips.find(before => before.id === c.id)?.duration) && selectedAll(restored), 'время, длительности и общее выделение сохраняются после перезагрузки')

  section('Смешанная пачка внутри папки')
  await reset(1)
  const groupId = await ev(() => {
    const s = window.__editor.getState(), P = window.__project
    const group = P.newGroupClip(s.project, 0, { duration: 1 })
    s.addClip(group)
    s.addClip(P.newShapeClip(s.project, 0, { parent: group.id, duration: 1 }))
    window.__history.resetHistory()
    return group.id
  })
  await pick([images[0], audio, images[1], images[2]])
  s = await state()
  ok(s.clips.filter(c => c.kind === 'image').every(c => c.parent === groupId && c.start === 1 && c.duration === 3), 'звук между картинками не меняет папку, время и длительность картинок')
  ok(s.selection.length === 4 && s.clips.find(c => c.id === groupId)?.duration === 4, 'новая пачка выделена целиком, папка выросла до конца картинок')

  section('Смена проекта посреди чтения')
  await reset()
  await armGate()
  await page.locator('input[type=file]').first().setInputFiles([images[0], slowImage])
  await page.waitForFunction(() => window.__importEntered)
  await reset()
  await ev(() => { window.__releaseOld = window.__releaseImport; window.__importEntered = false })
  await page.locator('input[type=file]').first().setInputFiles(newSlowImage)
  await page.waitForFunction(() => window.__importEntered)
  await ev(() => window.__releaseOld())
  await page.waitForTimeout(150)
  ok((await state()).importing && !(await state()).clips.length, 'завершение старого импорта не выключает ожидание нового')
  ok(await ev(() => window.__delayedBitmap.width === 0), 'bitmap отменённого импорта освобождён')
  await releaseGate()
  await page.waitForFunction(() => !window.__editor.getState().importing)
  s = await state()
  ok(s.clips.length === 1 && s.clips[0].name === 'slow-current' && s.assets.length === 1, 'старый импорт не попадает в новый проект и не добавляет материалы')
  ok(s.selection.length === 1 && !s.importing && !s.error, 'старый импорт не сбрасывает выделение и состояние нового')
  await page.setViewportSize({ width: 1000, height: 780 })
  await pick(images)
  await shot('media-import-narrow')
  ok(errors.length === 0, 'в консоли нет ошибок')
} finally {
  await app.close()
  finish()
}
