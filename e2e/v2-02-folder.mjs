// Этап 02: проект в папке. Папка на диске заменена каталогом OPFS, окно выбора и разрешения браузера — заглушками.
// Сохранить, новый проект, открыть: состояние и кадр те же, материалы в media/. Повторное сохранение не копирует файлы.
// Вопрос о несохранённом, поиск потерянных файлов, проверка документа, разрешения, название, шапка.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const altDir = path.join(FIX, 'alt')
fs.mkdirSync(altDir, { recursive: true })
const altImage = path.join(altDir, 'image.png')
const smallVideo = path.join(altDir, 'small.mp4')
if (!fs.existsSync(altImage)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x22cc66:size=320x320', '-frames:v', '1', altImage])
if (!fs.existsSync(smallVideo)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=270x480:rate=30:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', smallVideo])

// Другое содержимое при тех же размере файла и числе кадров: у проекта те же id, а файлы другие. mp4 добирается служебным блоком free, png — хвостом после конца данных
const padTo = (src, dst, size, mp4) => {
  const b = fs.readFileSync(src)
  const extra = size - b.length
  if (extra < (mp4 ? 8 : 0)) throw new Error(`Файл ${src} больше образца на ${-extra} байт`)
  const tail = Buffer.alloc(extra)
  if (mp4) {
    tail.writeUInt32BE(extra, 0)
    tail.write('free', 4, 'latin1')
  }
  fs.writeFileSync(dst, Buffer.concat([b, tail]))
}
const altVideoRaw = path.join(altDir, 'other-raw.mp4')
if (!fs.existsSync(altVideoRaw)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'smptebars=size=540x960:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=6', '-c:v', 'libx264', '-crf', '38', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', altVideoRaw])
const altVideo = path.join(OUT, 'v2-02-other.mp4')
const altImageSame = path.join(OUT, 'v2-02-other.png')
padTo(altVideoRaw, altVideo, fs.statSync(video).size, true)
padTo(altImage, altImageSame, fs.statSync(image).size, false)

const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

const app = await open({ viewport: { width: 1512, height: 945 } })
const { ctx, page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms) => page.waitForTimeout(ms)

// Заглушки браузера: окно выбора берёт путь из localStorage, разрешение — тоже
const stubs = () => {
  window.__dirAt = async (path) => {
    let d = await navigator.storage.getDirectory()
    for (const p of path) d = await d.getDirectoryHandle(p, { create: true })
    return d
  }
  window.showDirectoryPicker = async () => {
    const path = JSON.parse(localStorage.getItem('e2e-pick') ?? 'null')
    if (!path) throw new DOMException('Отмена', 'AbortError')
    return window.__dirAt(path)
  }
  const query = FileSystemHandle.prototype.queryPermission
  FileSystemHandle.prototype.queryPermission = function (d) {
    return Promise.resolve(localStorage.getItem('e2e-perm') ?? query.call(this, d))
  }
  FileSystemHandle.prototype.requestPermission = async function () {
    localStorage.setItem('e2e-asks', String(Number(localStorage.getItem('e2e-asks') ?? 0) + 1))
    const answer = localStorage.getItem('e2e-answer') ?? 'granted'
    if (answer === 'granted') localStorage.removeItem('e2e-perm')
    return answer
  }
}
await ctx.addInitScript(stubs)
await ev(stubs)

const ready = () => page.waitForFunction(() => !!window.__editor && !!window.__folder && !!window.__persist && !!window.__frame && !!document.querySelector('header'), undefined, { timeout: 30000 })
const reload = async () => {
  await page.reload()
  await ready()
}
/** Действие, после которого страница запускается заново. */
const restarts = async (action) => {
  await ev(() => {
    window.__old = true
  })
  await action()
  await page.waitForFunction(() => !window.__old && !!window.__editor && !!window.__folder && !!document.querySelector('header'), undefined, { timeout: 30000 })
}
/** Действие, после которого проект открывается на этой же странице. */
const opens = async (action) => {
  const s0 = await ev(() => {
    window.__samePage = true
    return window.__editor.getState().session
  })
  await action()
  await page.waitForFunction((s0) => window.__editor.getState().session > s0 && !window.__editor.getState().opening, s0, { timeout: 30000 })
  if (!(await ev(() => window.__samePage === true))) ok(false, 'страница перезапустилась, а не должна: браузер отзовёт доступ к папке')
}
const setPick = (p) => ev((p) => localStorage.setItem('e2e-pick', JSON.stringify(p)), p)
const menu = async (label) => {
  await page.locator('header button:has-text("Файл")').click()
  await page.locator(`body > div button:has-text("${label}")`).click()
}
const dot = () => page.locator('[data-unsaved-dot]').count()
const nameOf = () => ev(() => window.__editor.getState().projectName)
const notice = () => ev(() => window.__editor.getState().notice?.text ?? '')
const savedNow = () => page.waitForFunction(() => !window.__editor.getState().saving && !window.__editor.getState().unsaved, undefined, { timeout: 20000 })

const listAt = (p) =>
  ev(async (p) => {
    const r = await navigator.storage.getDirectory()
    let d = r
    try {
      for (const x of p) d = await d.getDirectoryHandle(x)
    } catch {
      return null
    }
    const out = []
    for await (const k of d.keys()) out.push(k)
    return out.sort()
  }, p)
const fileAt = (p) =>
  ev(async (p) => {
    let d = await navigator.storage.getDirectory()
    for (const x of p.slice(0, -1)) d = await d.getDirectoryHandle(x)
    const f = await (await d.getFileHandle(p.at(-1))).getFile()
    const hash = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
    return { size: f.size, modified: f.lastModified, sha: [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('') }
  }, p)
const docAt = (p) =>
  ev(async (p) => {
    let d = await navigator.storage.getDirectory()
    for (const x of p) d = await d.getDirectoryHandle(x)
    return JSON.parse(await (await (await d.getFileHandle('project.studiox')).getFile()).text())
  }, p)
const writeDocAt = (p, text) =>
  ev(async ({ p, text }) => {
    let d = await navigator.storage.getDirectory()
    for (const x of p) d = await d.getDirectoryHandle(x, { create: true })
    const w = await (await d.getFileHandle('project.studiox', { create: true })).createWritable()
    await w.write(text)
    await w.close()
  }, { p, text })
const removeAt = (p) =>
  ev(async (p) => {
    let d = await navigator.storage.getDirectory()
    for (const x of p.slice(0, -1)) d = await d.getDirectoryHandle(x)
    await d.removeEntry(p.at(-1), { recursive: true })
  }, p)

const stateOf = () =>
  ev(() => {
    const s = window.__editor.getState()
    const sort = (x) => (Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])])) : x)
    const assets = Object.values(s.assets).map(({ file, url, bitmap, frameTimes, ...a }) => ({ ...a, fileName: file?.name, size: file?.size, mime: file?.type, modified: file?.lastModified, times: frameTimes && [...frameTimes] }))
    return JSON.stringify(sort(JSON.parse(JSON.stringify({ name: s.projectName, project: s.project, clips: s.clips, subjects: s.subjects, assets, time: s.time, selection: s.selection, keySelection: [...s.keySelection], rowView: s.rowView, sectionOpen: s.sectionOpen, zoom: s.zoom, stageView: s.stageView, space: s.space, graphOpen: s.graphOpen, labelWidth: s.labelWidth, range: s.range, snapping: s.snapping }))))
  })
const firstDiff = (a, b) => {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return `…${a.slice(Math.max(0, i - 60), i + 60)}… против …${b.slice(Math.max(0, i - 60), i + 60)}…`
}
const frameHashes = (frames) =>
  ev(async (frames) => {
    await document.fonts.ready
    const out = []
    for (const n of frames) {
      const { data } = await window.__frame.framePixels(n)
      const h = await crypto.subtle.digest('SHA-256', data)
      out.push([...new Uint8Array(h).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(''))
    }
    return out
  }, frames)
const maskDigest = (id) =>
  ev(async (id) => {
    const out = {}
    for (const layer of ['coarse', 'fine']) {
      const all = window.__masks.packedAll(id, layer)
      const rows = []
      for (const f of [...all.keys()].sort((a, b) => a - b)) {
        const d = all.get(f)
        rows.push(d === null ? `${f}:0` : `${f}:${new Uint8Array(await crypto.subtle.digest('SHA-256', d)).slice(0, 4).join('.')}`)
      }
      out[layer] = rows.join(',')
    }
    return out
  }, id)
const copiesDone = (ids) =>
  page.waitForFunction(
    async (ids) => {
      const r = await navigator.storage.getDirectory()
      const d = await r.getDirectoryHandle('media')
      const have = []
      for await (const k of d.keys()) have.push(k)
      return window.__editor.getState().mediaCopying === 0 && ids.every((id) => have.includes(id))
    },
    ids,
    { timeout: 20000 },
  )

const FOLDER = ['e2e', 'Мой ролик']
const FRAMES = [0, 15, 45, 60, 100]

// ---------------------------------------------------------------------------------------------
section('Шапка пустого проекта')
{
  ok((await nameOf()) === 'Без названия', 'название по умолчанию')
  ok((await dot()) === 0, 'точки нет: терять нечего')
  ok((await page.title()).startsWith('Без названия'), `заголовок вкладки: ${await page.title()}`)
  await page.locator('header button:has-text("Файл")').click()
  await wait(80)
  ok(await page.locator('body > div button:has-text("Новый")').isDisabled(), 'у пустого проекта «Новый» неактивен')
  ok((await page.locator('body > div button:has-text("Сохранить как")').count()) === 1, 'в меню «Сохранить как»')
  await shot('v2-02-menu-empty')
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await page.locator('body > div button:has-text("Открыть")').count()) === 0, 'Esc закрывает меню')
  ok((await page.locator('header button:has-text("Новый")').count()) === 0, 'отдельной кнопки «Новый» больше нет')
}

// ---------------------------------------------------------------------------------------------
section('Название: клик — переименовать')
{
  await page.locator('[data-project-name]').click()
  const input = page.locator('header input[aria-label="Название проекта"]')
  await input.waitFor()
  await shot('v2-02-rename')
  await page.keyboard.type('Черновик SPT')
  await page.keyboard.press('Escape')
  ok((await nameOf()) === 'Без названия', 'Esc отменяет')
  ok(Object.keys(await ev(() => window.__editor.getState().rowView)).length === 0, 'буквы в поле не срабатывают как горячие клавиши')
  await page.locator('[data-project-name]').click()
  await input.waitFor()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  ok((await nameOf()) === 'Без названия', 'пустое название не применяется')
  await page.locator('[data-project-name]').click()
  await input.waitFor()
  await page.keyboard.type('Мой ролик')
  await page.keyboard.press('Enter')
  ok((await nameOf()) === 'Мой ролик', 'название изменено, текст был выделен целиком')
  ok((await ev(() => window.__editor.getState().canUndo)) === false, 'переименование не попадает в отмену')
}

// ---------------------------------------------------------------------------------------------
section('Сцена: видео, картинка, текст, фигура с ключами и эффектом, группа, вырез')
await importFile(page, video, 1)
await importFile(page, image, 2)
const scene = await ev(async () => {
  const S = window.__editor
  const k = window.__keys
  const pick = () => S.getState().selection.at(-1)
  S.getState().updateClip(S.getState().clips[0].id, { name: 'Видео' })
  S.getState().updateClip(S.getState().clips[1].id, { name: 'Картинка', duration: 6 })
  S.getState().addText({ name: 'Заголовок', text: 'Привет, мир', duration: 6 })
  const text = pick()
  S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name: 'Фигура', duration: 6 }))
  const shape = pick()
  window.__playback.seek(0)
  k.toggleAnim(shape, 'position')
  k.writeProp(shape, 'position', [200, 300, 0])
  window.__playback.seek(1)
  k.writeProp(shape, 'position', [800, 1400, 120])
  window.__effects.addEffect(shape, 'dropShadow')
  S.getState().setSelection([text, shape])
  const group = window.__groups.groupSelection()
  S.getState().updateClip(group, { name: 'Группа' })
  // Вырез на видео: маски синтетические, модели здесь не качаются
  const a = Object.values(S.getState().assets).find((x) => x.kind === 'video')
  const v = S.getState().clips.find((c) => c.kind === 'video')
  const pack = async (fill) => {
    const px = new Uint8Array(a.maskW * a.maskH)
    for (let y = 0; y < a.maskH; y++) for (let x = 0; x < a.maskW; x++) px[y * a.maskW + x] = Math.hypot(x - a.maskW / 2, y - a.maskH / 2) < a.maskH * fill ? 255 : 0
    return new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
  }
  const r = window.__project.clipFrameRange(v, a)
  window.__masks.register('sub-a', a.maskW, a.maskH)
  const m1 = await pack(0.3)
  const m2 = await pack(0.28)
  for (let f = r[0]; f <= r[1]; f++) {
    window.__masks.set('sub-a', f, 'coarse', f === r[0] + 1 ? null : m1)
    window.__masks.set('sub-a', f, 'fine', f === r[0] + 1 ? null : m2)
  }
  S.setState((s) => ({ subjects: [...s.subjects, { id: 'sub-a', clipId: v.id, assetId: v.assetId, name: 'Объект', color: '#fff', kind: 'tracked', start: r[0], end: r[1], keyframes: [{ frame: r[0], points: [{ x: 0.5, y: 0.5, label: 1 }], box: null }], anchor: r[0], detail: true, edge: 0.5, enabled: true }], runtime: { ...s.runtime, 'sub-a': { phase: 'idle', dirtyFwd: null, dirtyBwd: null, done: 0, total: 0, error: null } }, maskVersion: s.maskVersion + 1 }))
  S.getState().updateClip(v.id, { cutout: { ...window.__project.newCutout(), applied: true } })
  S.setState({ zoom: 200, labelWidth: 280, snapping: false })
  return { text, shape, group, video: v.id, assetV: v.assetId, assetI: S.getState().clips.find((c) => c.kind === 'image').assetId }
})
await page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)
await wait(400)
{
  ok((await dot()) === 1, 'появились правки: точка горит')
  ok((await page.title()).startsWith('● Мой ролик'), `заголовок вкладки с точкой: ${await page.title()}`)
  await shot('v2-02-header-dirty')
}

// ---------------------------------------------------------------------------------------------
section('Сохранить ⌘S: материалы в папке, документ последним')
const framesBefore = await frameHashes(FRAMES)
await ev(() => window.__playback.seek(2.5))
await ev((id) => window.__editor.getState().select(id), scene.text)
await setPick(FOLDER)
await page.keyboard.press('Meta+s')
await savedNow()
await wait(50)
const before = await stateOf()
const masksBefore = await maskDigest('sub-a')
{
  ok((await dot()) === 0, 'точка погасла')
  ok((await notice()).includes('Мой ролик'), `сообщение: ${await notice()}`)
  const root = await listAt(FOLDER)
  ok(root.join() === 'masks,media,project.studiox', `в папке: ${root.join(', ')}`)
  const media = await listAt([...FOLDER, 'media'])
  ok(media.join() === 'image.png,test.mp4', `исходники с понятными именами: ${media.join(', ')}`)
  ok((await fileAt([...FOLDER, 'media', 'test.mp4'])).sha === sha(video), 'видео совпадает с исходником до байта')
  ok((await fileAt([...FOLDER, 'media', 'image.png'])).sha === sha(image), 'картинка тоже')
  ok((await listAt([...FOLDER, 'masks', 'sub-a'])).join() === 'coarse.bin,fine.bin', 'маски лежат в masks/')
  const doc = await docAt(FOLDER)
  ok(doc.version === 1 && doc.name === 'Мой ролик' && doc.unsaved === false, 'документ: версия, название, сохранён')
  ok(doc.media[scene.assetV] === 'test.mp4' && doc.media[scene.assetI] === 'image.png', 'в документе имена файлов по id')
  ok(doc.clips.length === 5 && doc.subjects.length === 1, 'слои и объекты в документе')
  ok(await ev(() => window.__persist.state().folder === 'Мой ролик'), 'папка запомнена')
}

// ---------------------------------------------------------------------------------------------
section('Точка: что считается правкой')
{
  await ev(() => window.__playback.seek(1))
  await ev((id) => window.__editor.getState().select(id), scene.shape)
  await wait(60)
  ok((await dot()) === 0, 'плейхед и выделение не правка')
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Группа 2' }), scene.group)
  await wait(400)
  ok((await dot()) === 1, 'правка зажигает')
  await page.keyboard.press('Meta+z')
  await wait(100)
  ok((await dot()) === 0, 'отмена до сохранённого гасит')
  await page.keyboard.press('Meta+Shift+z')
  await wait(100)
  ok((await dot()) === 1, 'повтор зажигает снова')
  await page.keyboard.press('Meta+z')
  await wait(400)
  // Точка переживает перезагрузку
  await page.locator('[data-project-name]').click()
  await page.keyboard.type('Переименованный')
  await page.keyboard.press('Enter')
  await wait(60)
  ok((await dot()) === 1, 'новое название надо сохранить')
  await ev(() => window.__persist.flush())
  await reload()
  ok((await dot()) === 1, 'после перезагрузки точка на месте')
  ok((await nameOf()) === 'Переименованный', 'название на месте')
  await page.locator('[data-project-name]').click()
  await page.keyboard.type('Мой ролик')
  await page.keyboard.press('Enter')
  ok((await dot()) === 1, 'точка не гаснет сама: после перезагрузки сравнить не с чем')
}

// ---------------------------------------------------------------------------------------------
section('Первый ⌘S после перезагрузки спрашивает разрешение')
{
  await ev(() => {
    localStorage.setItem('e2e-perm', 'prompt')
    localStorage.setItem('e2e-answer', 'denied')
    localStorage.setItem('e2e-asks', '0')
  })
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => window.__editor.getState().notice?.text.includes('Нет доступа'))
  ok((await ev(() => localStorage.getItem('e2e-asks'))) === '1', 'разрешение запрошено')
  ok((await dot()) === 1, 'отказ: точка горит, ничего не записано')
  ok((await docAt(FOLDER)).name === 'Мой ролик', 'документ в папке цел')
  await ev(() => localStorage.setItem('e2e-answer', 'granted'))
  const modBefore = await fileAt([...FOLDER, 'media', 'test.mp4'])
  await wait(20)
  await page.keyboard.press('Meta+s')
  await savedNow()
  ok((await ev(() => localStorage.getItem('e2e-asks'))) === '2', 'согласие: запрошено ещё раз и записано')
  ok((await dot()) === 0, 'точка погасла')
  ok((await fileAt([...FOLDER, 'media', 'test.mp4'])).modified === modBefore.modified, 'файлы при этом не копировались')
  await page.keyboard.press('Meta+s')
  await wait(200)
  await page.waitForFunction(() => !window.__editor.getState().saving)
  ok((await ev(() => localStorage.getItem('e2e-asks'))) === '2', 'разрешение уже есть: второй раз не спрашивает')
}

// ---------------------------------------------------------------------------------------------
section('Повторное сохранение: только документ и новое')
{
  const a = await fileAt([...FOLDER, 'media', 'test.mp4'])
  const b = await fileAt([...FOLDER, 'media', 'image.png'])
  const coarse = await fileAt([...FOLDER, 'masks', 'sub-a', 'coarse.bin'])
  const doc0 = await fileAt([...FOLDER, 'project.studiox'])
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Группа 3' }), scene.group)
  await wait(30)
  const stat = await ev((p) => window.__dirAt(p).then((d) => window.__folder.saveTo(d)), FOLDER)
  ok(stat.copied.length === 0 && stat.kept.length === 2, `файлов скопировано ${stat.copied.length}, на месте ${stat.kept.length}`)
  ok(stat.masksWritten === 0, 'маски не изменились и не пишутся')
  ok((await fileAt([...FOLDER, 'media', 'test.mp4'])).modified === a.modified && (await fileAt([...FOLDER, 'media', 'image.png'])).modified === b.modified, 'файлы не тронуты')
  ok((await fileAt([...FOLDER, 'masks', 'sub-a', 'coarse.bin'])).modified === coarse.modified, 'файл масок не тронут')
  ok((await fileAt([...FOLDER, 'project.studiox'])).sha !== doc0.sha, 'документ записан')
  ok((await docAt(FOLDER)).clips.some((c) => c.name === 'Группа 3'), 'с новой правкой')

  // Поправленная маска пишется, остальное нет
  const edited = await ev(async (p) => {
    const a = window.__editor.getState().assets[Object.keys(window.__editor.getState().assets).find((k) => window.__editor.getState().assets[k].kind === 'video')]
    const px = new Uint8Array(a.maskW * a.maskH).fill(200)
    const m = await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    window.__masks.set('sub-a', 3, 'coarse', m)
    window.__editor.setState((s) => ({ maskVersion: s.maskVersion + 1 }))
    return window.__dirAt(p).then((d) => window.__folder.saveTo(d))
  }, FOLDER)
  ok(edited.masksWritten === 2, `поправленный кадр: файлы масок записаны заново (${edited.masksWritten}: у кадра ушло уточнение)`)
  ok(edited.copied.length === 0, 'медиа нет')
  await ev(async (p) => {
    // Вернуть маски как были: дальше сверка с кадрами до правки
    const a = Object.values(window.__editor.getState().assets).find((x) => x.kind === 'video')
    const pack = async (fill) => {
      const px = new Uint8Array(a.maskW * a.maskH)
      for (let y = 0; y < a.maskH; y++) for (let x = 0; x < a.maskW; x++) px[y * a.maskW + x] = Math.hypot(x - a.maskW / 2, y - a.maskH / 2) < a.maskH * fill ? 255 : 0
      return new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    }
    window.__masks.set('sub-a', 3, 'coarse', await pack(0.3))
    window.__masks.set('sub-a', 3, 'fine', await pack(0.28))
    window.__editor.getState().updateClip(window.__editor.getState().clips.find((c) => c.name === 'Группа 3').id, { name: 'Группа' })
    window.__editor.setState((s) => ({ maskVersion: s.maskVersion + 1 }))
    await window.__dirAt(p).then((d) => window.__folder.saveTo(d))
    window.__editor.getState().select(window.__editor.getState().clips.find((c) => c.name === 'Заголовок').id)
    window.__playback.seek(2.5)
  }, FOLDER)
  ok((await maskDigest('sub-a')).coarse === masksBefore.coarse, 'маски вернулись к исходным')
}

// ---------------------------------------------------------------------------------------------
section('Новый проект и снова открыть: всё совпадает попиксельно')
{
  const saved = await stateOf()
  ok(saved === before, saved === before ? 'перед новым проектом состояние то же, что при сохранении' : `разошлось: ${firstDiff(before, saved)}`)
  await ev(() => window.__folder.saveTo && window.__dirAt(['e2e', 'Мой ролик']).then((d) => window.__folder.saveTo(d)))
  await wait(50)
  ok((await dot()) === 0, 'всё сохранено')
  await restarts(() => menu('Новый'))
  await ready()
  await wait(200)
  const s = await ev(() => {
    const x = window.__editor.getState()
    return { clips: x.clips.length, name: x.projectName, folder: x.projectFolder, unsaved: x.unsaved }
  })
  ok(s.clips === 0 && s.name === 'Без названия' && s.folder === null && !s.unsaved, 'сохранённый проект: новый без вопроса, чистый лист')
  ok((await listAt([...FOLDER, 'media'])).length === 2, 'папка проекта не тронута')
  ok((await listAt(['media'])).length === 0, 'копии в браузере стёрты')
  ok(!(await ev(() => window.__folder.recallFolder())), 'папка забыта')

  await setPick(FOLDER)
  await opens(() => menu('Открыть'))
  ok((await page.locator('[role=dialog]').count()) === 0, 'всё нашлось: окон нет')
  ok((await ev(() => window.__editor.getState().projectFolder)) === 'Мой ролик', 'проект связан с папкой')
  ok((await dot()) === 0, 'открытый проект без правок')
  ok((await ev(() => window.__editor.getState().canUndo)) === false, 'отменять нечего')
  const opened = await stateOf()
  ok(opened === before, opened === before ? 'состояние совпадает до глубокого сравнения' : `расходится: ${firstDiff(before, opened)}`)
  const m = await maskDigest('sub-a')
  ok(m.coarse === masksBefore.coarse && m.fine === masksBefore.fine && m.coarse.length > 0, 'маски те же, кадр за кадром')
  await copiesDone([scene.assetV, scene.assetI])
  ok(true, 'файлы докопировались в браузер в фоне')
  const frames = await frameHashes(FRAMES)
  ok(frames.join() === framesBefore.join(), frames.join() === framesBefore.join() ? 'пять кадров совпали попиксельно' : `кадры разные: ${framesBefore} / ${frames}`)
  await ev(() => window.__playback.seek(2.5))
  await ev(() => window.__persist.flush())
  await wait(100)

  // После копии ни папка, ни разрешение для перезагрузки не нужны
  await ev(() => {
    localStorage.setItem('e2e-perm', 'prompt')
    localStorage.setItem('e2e-asks', '0')
  })
  await reload()
  ok((await page.locator('[role=dialog]').count()) === 0, 'перезагрузка без доступа к папке: вопросов нет')
  ok((await ev(() => localStorage.getItem('e2e-asks'))) === '0', 'разрешение не запрашивалось')
  ok((await ev(() => Object.values(window.__editor.getState().assets).every((a) => a.kind !== 'missing'))) === true, 'все файлы на месте')
  ok((await dot()) === 0, 'правок нет')
  await ev(() => localStorage.removeItem('e2e-perm'))
}

// ---------------------------------------------------------------------------------------------
section('Копия не успела: файл читается из папки, а без доступа окно просит его')
{
  const killCopies = async () => {
    await ev(() => window.__persist.pause())
    await removeAt(['media', scene.assetV])
    await removeAt(['media', `${scene.assetV}.times`])
  }
  await killCopies()
  await reload()
  ok((await page.locator('[role=dialog]').count()) === 0, 'доступ есть: тихо читается из папки')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetV)) === 'video', 'файл на месте')
  await copiesDone([scene.assetV, `${scene.assetV}.times`])
  ok(true, 'и докопировался снова')

  await killCopies()
  await ev(() => {
    localStorage.setItem('e2e-perm', 'prompt')
    localStorage.setItem('e2e-asks', '0')
    localStorage.setItem('e2e-answer', 'granted')
  })
  await reload()
  await page.waitForSelector('[role=dialog]')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetV)) === 'missing', 'доступа нет: заглушка')
  ok((await page.locator('[role=dialog] button:has-text("Открыть доступ")').count()) === 1, 'окно предлагает открыть доступ')
  await shot('v2-02-relink-access')
  await page.locator('[role=dialog] button:has-text("Открыть доступ")').click()
  await page.waitForFunction(() => !window.__editor.getState().relinkOpen)
  ok((await ev(() => localStorage.getItem('e2e-asks'))) === '1', 'разрешение запрошено один раз')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetV)) === 'video', 'файл вернулся')
  ok((await dot()) === 0, 'возврат файла из той же папки не правка')
  await copiesDone([scene.assetV, `${scene.assetV}.times`])
  const frames = await frameHashes(FRAMES)
  ok(frames.join() === framesBefore.join(), 'кадры те же, вырез на месте')
  await ev(() => window.__playback.seek(2.5))
}

// ---------------------------------------------------------------------------------------------
section('Файл удалён из папки: окно привязки')
{
  await removeAt([...FOLDER, 'media', 'image.png'])
  await setPick(FOLDER)
  await opens(() => menu('Открыть'))
  await page.waitForSelector('[role=dialog]')
  ok((await page.locator('[role=dialog] li').count()) === 1, 'в списке один файл')
  ok((await page.locator('[role=dialog] li:has-text("image.png")').count()) === 1, 'с его именем')
  ok((await page.locator('[role=dialog] button:has-text("Открыть доступ")').count()) === 0, 'доступ есть, лишней кнопки нет')
  await shot('v2-02-relink')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetI)) === 'missing', 'пока заглушка')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetV)) === 'video', 'видео читается из папки')

  await page.keyboard.press('KeyN')
  await wait(50)
  ok((await ev(() => window.__editor.getState().snapping)) === false, 'клавиши не проходят сквозь окно')

  // Закрыли, не привязав: напоминание в шапке
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await page.locator('[role=dialog]').count()) === 0, 'окно закрывается')
  ok((await page.locator('[data-lost-files]').textContent()).includes('1'), 'в шапке напоминание')
  await shot('v2-02-header-lost')
  await page.locator('[data-lost-files]').click()
  await page.waitForSelector('[role=dialog]')

  // Не тот файл
  const find = async (file) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[role=dialog] button:has-text("Найти файл")').first().click()])
    await fc.setFiles(file)
  }
  await find(video)
  await page.waitForSelector('[role=dialog] li:has-text("Это не картинка")')
  ok(true, 'видео вместо картинки: ошибка в строке')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetI)) === 'missing', 'заглушка осталась')
  await shot('v2-02-relink-error')

  // Нужный файл
  await find(image)
  await page.waitForFunction(() => !window.__editor.getState().relinkOpen)
  ok(true, 'последний файл найден: окно закрылось само')
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetI)) === 'image', 'слой привязан заново')
  ok((await page.locator('[data-lost-files]').count()) === 0, 'напоминание ушло')
  ok((await dot()) === 1, 'привязка — правка: в папке файла нет')
  await copiesDone([scene.assetV, scene.assetI])
  const frames = await frameHashes(FRAMES)
  ok(frames.join() === framesBefore.join(), 'кадры совпали попиксельно')
  await ev(() => window.__playback.seek(2.5))
  await page.keyboard.press('Meta+s')
  await savedNow()
  ok((await listAt([...FOLDER, 'media'])).includes('image.png'), '⌘S вернул файл в папку')
  ok((await fileAt([...FOLDER, 'media', 'image.png'])).sha === sha(image), 'тот самый')
}

// ---------------------------------------------------------------------------------------------
section('Потерянное видео с вырезом: привязка к нему')
{
  await removeAt([...FOLDER, 'media', 'test.mp4'])
  await setPick(FOLDER)
  await opens(() => menu('Открыть'))
  await page.waitForSelector('[role=dialog]')
  ok((await page.locator('[role=dialog] li:has-text("test.mp4")').count()) === 1, 'в списке видео')
  ok((await ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'video').length)) === 1, 'слой на месте')
  const find = async (file) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[role=dialog] button:has-text("Найти файл")').first().click()])
    await fc.setFiles(file)
  }
  await find(smallVideo)
  await page.waitForSelector('[role=dialog] li:has-text("размер кадра")')
  ok(true, 'другой размер кадра при вырезе: отказ, маски не сломаны')
  await find(image)
  await page.waitForSelector('[role=dialog] li:has-text("Это не видео")')
  ok(true, 'картинка вместо видео: ошибка')
  await find(video)
  await page.waitForFunction(() => !window.__editor.getState().relinkOpen)
  ok((await ev((id) => window.__editor.getState().assets[id].kind, scene.assetV)) === 'video', 'видео привязано')
  ok((await ev((id) => document.querySelectorAll('video').length >= 1, scene.assetV)) === true, 'плеер создан')
  const m = await maskDigest('sub-a')
  ok(m.coarse === masksBefore.coarse, 'маски те же')
  const frames = await frameHashes(FRAMES)
  ok(frames.join() === framesBefore.join(), 'кадры с вырезом совпали попиксельно')
  await ev(() => window.__playback.seek(0))
  await ev(() => window.__playback.play())
  await wait(600)
  const t = await ev(() => window.__editor.getState().time)
  await ev(() => window.__playback.pause())
  ok(t > 0.2, `воспроизведение идёт: ${t.toFixed(2)} с`)
  await page.keyboard.press('Meta+s')
  await savedNow()
  ok((await fileAt([...FOLDER, 'media', 'test.mp4'])).sha === sha(video), '⌘S вернул видео в папку')
}

// ---------------------------------------------------------------------------------------------
section('Что не является проектом: текущий проект цел, вопросов нет')
{
  const cur = await stateOf()
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Группа 4' }), scene.group)
  await wait(60)
  await ev(() => {
    window.__old = 'тот же запуск'
  })
  const tries = [
    ['пустая папка', ['e2e', 'пусто'], null, 'нет проекта'],
    ['битый файл', ['e2e', 'битый'], 'обрыв {', 'повреждён'],
    ['не документ', ['e2e', 'чужой'], '{"hello": 1}', 'повреждён'],
    ['версия из будущего', ['e2e', 'будущее'], JSON.stringify({ version: 999, seq: 1, clips: [] }), 'более новой версии'],
  ]
  for (const [label, p, text, says] of tries) {
    if (text !== null) await writeDocAt(p, text)
    else await ev((p) => window.__dirAt(p), p)
    await setPick(p)
    await menu('Открыть')
    await page.waitForFunction((says) => window.__editor.getState().notice?.text.includes(says), says)
    ok((await page.locator('[role=dialog]').count()) === 0, `${label}: «${await notice()}»`)
    ok((await ev(() => window.__old)) === 'тот же запуск', 'страница не перезапускалась')
  }
  await setPick(null)
  await menu('Открыть')
  await wait(100)
  ok((await page.locator('[role=dialog]').count()) === 0, 'передумал в окне выбора: ничего не происходит')
  ok((await ev(() => window.__editor.getState().clips.some((c) => c.name === 'Группа 4'))) === true, 'проект на месте')
  void cur
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Группа' }), scene.group)
  await page.keyboard.press('Meta+s')
  await savedNow()
}

// ---------------------------------------------------------------------------------------------
section('Документ из папки идёт через те же значения по умолчанию')
{
  const doc = await docAt(FOLDER)
  const shape = doc.clips.find((c) => c.id === scene.shape)
  delete shape.fxOn
  delete shape.material
  delete shape.props.opacity
  delete doc.project.trailFrames
  delete doc.name
  doc.version = 0
  doc.clips.push({ id: 'неизвестный', kind: 'квант', props: {} }, 'мусор')
  await writeDocAt(['e2e', 'Старый проект'], JSON.stringify(doc))
  const src = await listAt([...FOLDER, 'media'])
  await ev(
    async ({ from, to, src }) => {
      const a = await (await window.__dirAt(from)).getDirectoryHandle('media')
      const b = await (await window.__dirAt(to)).getDirectoryHandle('media', { create: true })
      for (const n of src) {
        const w = await (await b.getFileHandle(n, { create: true })).createWritable()
        await w.write(await (await a.getFileHandle(n)).getFile())
        await w.close()
      }
    },
    { from: FOLDER, to: ['e2e', 'Старый проект'], src },
  )
  await setPick(['e2e', 'Старый проект'])
  await opens(() => menu('Открыть'))
  const s = await ev((id) => {
    const st = window.__editor.getState()
    const c = st.clips.find((x) => x.id === id)
    return { fxOn: c.fxOn, shadow: c.material?.castsShadow, opacity: c.props.opacity.v, trail: st.project.trailFrames, ids: st.clips.map((x) => x.id), name: st.projectName }
  }, scene.shape)
  ok(s.fxOn === true && s.shadow === true && s.opacity === 1, 'поля слоя получили значения по умолчанию')
  ok(s.trail === 4, 'проект получил пропавшее поле')
  ok(!s.ids.includes('неизвестный') && s.ids.every((x) => typeof x === 'string') && s.ids.length === 5, 'нечитаемые слои отброшены')
  ok(s.name === 'Старый проект', 'без названия в документе берётся имя папки')
  ok((await page.locator('[role=dialog]').count()) === 0, 'файлы найдены: у них те же имена')
  ok(app.errors.length === 0, `ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
}

// ---------------------------------------------------------------------------------------------
section('Другой проект на той же странице: от старого не остаётся ничего, даже при тех же id')
{
  // Сейчас открыт «Старый проект». Те же id, те же имена и размеры, а внутри другие файлы
  const OTHER = ['e2e', 'Старый проект']
  const putFile = async (p, file) => {
    const b64 = fs.readFileSync(file).toString('base64')
    await ev(
      async ({ p, b64 }) => {
        let d = await navigator.storage.getDirectory()
        for (const x of p.slice(0, -1)) d = await d.getDirectoryHandle(x)
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const w = await (await d.getFileHandle(p.at(-1))).createWritable()
        await w.write(bytes)
        await w.close()
      },
      { p, b64 },
    )
  }
  await putFile([...OTHER, 'media', 'test.mp4'], altVideo)
  await putFile([...OTHER, 'media', 'image.png'], altImageSame)

  await setPick(OTHER)
  await opens(() => menu('Открыть'))
  ok((await page.locator('[role=dialog]').count()) === 0, 'другие файлы того же размера открылись без окна')
  await copiesDone([scene.assetV, scene.assetI])
  const framesOther = await frameHashes(FRAMES)
  ok(framesOther.every((h, i) => h !== framesBefore[i]), 'кадры другие: на месте новых файлов не показаны старые')
  ok((await ev(() => window.__masks.count('sub-a', 'coarse'))) === 0, 'масок прежнего открытия нет: в этой папке их не было')
  await page.waitForFunction((id) => window.__thumbs.ready(id) > 30, scene.assetV, { timeout: 20000 })
  const thumbHash = () =>
    ev(async (id) => {
      const b = window.__thumbs.blob(id, 30)
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer())).slice(0, 8)].join()
    }, scene.assetV)
  const thumbOther = await thumbHash()

  // Что копировали в старом проекте, в новый не вставится: файлов того слоя там нет
  await ev((id) => window.__cuts.copyClips([id]), scene.text)
  await ev(() => window.__keys.clearKeyClipboard())
  ok((await ev(() => window.__cuts.hasClipboard())) === true, 'буфер занят')
  const comp0 = await ev(() => {
    window.__compBefore = window.__comp
    return document.querySelectorAll('video').length
  })
  ok(comp0 === 1, `один плеер на видеослой: ${comp0}`)

  await setPick(FOLDER)
  await opens(() => menu('Открыть'))
  await wait(200)
  ok((await ev(() => window.__comp !== window.__compBefore && !!window.__comp)) === true, 'рендер холста создан заново')
  ok((await ev(() => document.querySelectorAll('video').length)) === 1, 'плееры старого проекта убраны')
  ok((await ev(() => window.__cuts.hasClipboard())) === false, 'буфер пуст')
  ok((await ev(() => window.__editor.getState().canUndo)) === false, 'отменять нечего')
  ok((await ev(() => window.__editor.getState().projectName)) === 'Мой ролик', 'название нового проекта')
  const m = await maskDigest('sub-a')
  ok(m.coarse === masksBefore.coarse && m.coarse.length > 0, 'маски этого проекта на месте')
  await copiesDone([scene.assetV, scene.assetI])
  const onDisk = await ev(async (id) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('media')
    const f = await (await d.getFileHandle(id)).getFile()
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('')
  }, scene.assetV)
  ok(onDisk === sha(video), 'копия в браузере — файл этого проекта')
  const frames = await frameHashes(FRAMES)
  ok(frames.join() === framesBefore.join(), frames.join() === framesBefore.join() ? 'те же id, другие файлы: кадры своего проекта, попиксельно' : `кадры разные: ${framesBefore} / ${frames}`)
  await page.waitForFunction((id) => window.__thumbs.ready(id) > 30, scene.assetV, { timeout: 20000 })
  ok((await thumbHash()) !== thumbOther, 'кадры перемотки тоже свои')

  // Воспроизведение и экспорт читают файлы своего проекта
  await ev(() => window.__playback.seek(0))
  await ev(() => window.__playback.play())
  await wait(700)
  const t = await ev(() => window.__editor.getState().time)
  await ev(() => window.__playback.pause())
  ok(t > 0.2, `воспроизведение идёт: ${t.toFixed(2)} с`)
  const file = await exportTo(page, 'v2-02-export')
  const pa = path.join(OUT, 'v2-02-export-frame.png')
  const pb = path.join(OUT, 'v2-02-hook-frame.png')
  exportFrame(file, 20, pa)
  await hookPng(page, 20, pb)
  const psnr = psnrOf(pa, pb)
  ok(psnr > 34, `экспорт совпадает с кадром этого проекта: PSNR ${psnr}`)

  // Назад: снова свои кадры. И правки, которые не сохранили, не возвращаются
  await setPick(OTHER)
  await opens(() => menu('Открыть'))
  const back = await frameHashes(FRAMES)
  ok(back.join() === framesOther.join(), 'обратно: кадры того проекта')
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Правка, которая пропадёт' }), scene.group)
  await wait(350)
  await opens(async () => {
    await menu('Открыть')
    await page.locator('[role=dialog] button:has-text("Не сохранять")').click()
  })
  ok((await ev(() => window.__editor.getState().clips.some((c) => c.name === 'Правка, которая пропадёт'))) === false, 'повторное открытие той же папки возвращает сохранённое')
  ok((await ev(() => window.__editor.getState().canUndo)) === false, 'и истории нет')
  ok((await dot()) === 0, 'правок нет')

  // Автосохранение работает дальше: перезагрузка открывает то, что открыто сейчас
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Правка после открытия' }), scene.group)
  await copiesDone([scene.assetV, scene.assetI])
  await ev(() => window.__persist.flush())
  await reload()
  ok((await ev(() => window.__editor.getState().clips.some((c) => c.name === 'Правка после открытия'))) === true, 'запись включилась снова: правка пережила перезагрузку')
  ok((await ev(() => localStorage.getItem('studiox-doc-tail'))) === null, 'хвоста нет')
  const r = await frameHashes(FRAMES)
  ok(r.join() === framesOther.join(), 'после перезагрузки те же кадры, файлы из копии браузера')
  await page.keyboard.press('Meta+s')
  await savedNow()
}

// ---------------------------------------------------------------------------------------------
section('Вопрос о несохранённом')
{
  await setPick(FOLDER)
  await opens(() => menu('Открыть'))
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Несохранённая правка' }), scene.group)
  await wait(60)
  await menu('Новый')
  await page.waitForSelector('[role=dialog]')
  await wait(100)
  await shot('v2-02-ask-folder')
  const snap = await ev(() => window.__editor.getState().snapping)
  await page.keyboard.press('KeyN')
  await wait(40)
  ok((await ev(() => window.__editor.getState().snapping)) === snap, 'клавиши не проходят сквозь вопрос')
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await page.locator('[role=dialog]').count()) === 0, 'Esc — отмена')
  ok((await ev(() => window.__editor.getState().clips.some((c) => c.name === 'Несохранённая правка'))) === true, 'проект цел')
  await menu('Новый')
  await page.locator('[role=dialog] button:has-text("Отмена")').click()
  ok((await page.locator('[role=dialog]').count()) === 0, '«Отмена» закрывает')

  // Открыть: сначала папка, потом вопрос
  await setPick(['e2e', 'Старый проект'])
  await menu('Открыть')
  await page.waitForSelector('[role=dialog]')
  ok(true, 'открытие другого проекта спрашивает')
  await page.locator('[role=dialog] button:has-text("Отмена")').click()
  await wait(60)
  ok((await ev(() => window.__editor.getState().projectFolder)) === 'Мой ролик', 'отмена: остались в своём проекте')

  // Сохранить и уйти: правка в папке
  await restarts(async () => {
    await menu('Новый')
    await page.locator('[role=dialog] button:has-text("Сохранить")').last().click()
  })
  await ready()
  ok((await ev(() => window.__editor.getState().clips.length)) === 0, '«Сохранить»: новый проект открыт')
  ok((await docAt(FOLDER)).clips.some((c) => c.name === 'Несохранённая правка'), 'правка записана в папку')

  // Без папки: можно передумать в окне выбора, проект цел
  await importFile(page, image, 1)
  await page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)
  await wait(100)
  ok((await dot()) === 1, 'новый проект с правками: точка')
  await setPick(null)
  await menu('Новый')
  await page.waitForSelector('[role=dialog]')
  await wait(100)
  await shot('v2-02-ask-new')
  await page.locator('[role=dialog] button:has-text("Сохранить")').last().click()
  await wait(150)
  ok((await ev(() => window.__editor.getState().clips.length)) === 1, 'передумал выбирать папку: проект цел')

  // Не сохранять
  await restarts(async () => {
    await menu('Новый')
    await page.locator('[role=dialog] button:has-text("Не сохранять")').click()
  })
  await ready()
  ok((await ev(() => window.__editor.getState().clips.length)) === 0, '«Не сохранять»: новый проект')
  ok((await ev(() => window.__editor.getState().unsaved)) === false, 'без правок')

  // Пустой, даже с правками настроек: спрашивать не о чем
  await ev(() => window.__editor.getState().setProject({ fps: 25 }))
  await wait(40)
  ok((await dot()) === 0, 'пустой проект: точки нет')
  await setPick(FOLDER)
  await opens(() => menu('Открыть'))
  ok((await ev(() => window.__editor.getState().projectFolder)) === 'Мой ролик', 'пустой: открытие без вопроса')
}

// ---------------------------------------------------------------------------------------------
section('Сохранить как ⇧⌘S: чужое не затирается')
{
  const was = await docAt(FOLDER)
  const other = ['e2e', 'Занятая']
  await ev(async (p) => {
    const d = await window.__dirAt(p)
    const w = await (await d.getFileHandle('чужой.txt', { create: true })).createWritable()
    await w.write('не трогать')
    await w.close()
  }, other)
  await setPick(other)
  await page.keyboard.press('Meta+Shift+s')
  await page.waitForFunction(() => window.__editor.getState().notice?.text.includes('сохранён'))
  await page.waitForFunction(() => !window.__editor.getState().saving)
  const list = await listAt(other)
  ok(list.includes('чужой.txt') && list.includes('Мой ролик'), `папка занята, проект лёг внутрь: ${list.join(', ')}`)
  const inner = [...other, 'Мой ролик']
  ok((await listAt([...inner, 'media'])).join() === 'image.png,test.mp4', 'со всеми материалами')
  ok((await ev(() => window.__editor.getState().projectFolder)) === 'Мой ролик', 'дальше проект работает с новой папкой')
  // Занятая папка: имя свободно не всегда
  await setPick(other)
  await page.keyboard.press('Meta+Shift+s')
  await page.waitForFunction(async (p) => {
    let d = await navigator.storage.getDirectory()
    for (const x of p) d = await d.getDirectoryHandle(x)
    for await (const k of d.keys()) if (k === 'Мой ролик 2') return !window.__editor.getState().saving
    return false
  }, other)
  ok(true, 'второй раз: рядом, с номером')
  // ⌘S идёт в новую папку, старая не меняется
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'В новой папке' }), scene.group)
  await wait(40)
  await page.keyboard.press('Meta+s')
  await savedNow()
  ok((await docAt([...other, 'Мой ролик 2'])).clips.some((c) => c.name === 'В новой папке'), '⌘S пишет в новую')
  ok(!(await docAt(FOLDER)).clips.some((c) => c.name === 'В новой папке') && (await docAt(FOLDER)).seq === was.seq, 'старая папка не изменилась')

  // Своя папка: просто сохранение
  await setPick([...other, 'Мой ролик 2'])
  await page.keyboard.press('Meta+Shift+s')
  await wait(200)
  await page.waitForFunction(() => !window.__editor.getState().saving)
  ok(!(await listAt([...other, 'Мой ролик 2'])).includes('Мой ролик'), 'та же папка: без вложенной копии')

  // Пустая папка: прямо в неё, безымянный проект берёт её имя
  await restarts(async () => {
    await menu('Новый')
  })
  await ready()
  await importFile(page, image, 1)
  await page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)
  await wait(40)
  await setPick(['e2e', 'Рилс про кота'])
  await page.keyboard.press('Meta+s')
  await savedNow()
  ok((await nameOf()) === 'Рилс про кота', 'безымянный проект взял имя пустой папки')
  ok((await listAt(['e2e', 'Рилс про кота'])).join() === 'masks,media,project.studiox', 'лёг прямо в неё')

  // Одинаковые имена при разном содержимом
  await page.locator('input[type=file]').first().setInputFiles(altImage)
  await page.waitForFunction(() => window.__editor.getState().clips.length === 2 && !window.__editor.getState().importing)
  await page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)
  await wait(40)
  const stat = await ev((p) => window.__dirAt(p).then((d) => window.__folder.saveTo(d)), ['e2e', 'Рилс про кота'])
  ok(stat.copied.join() === 'image (2).png' && stat.kept.join() === 'image.png', `файл с тем же именем не затирает первый: ${stat.copied}`)
  ok((await fileAt(['e2e', 'Рилс про кота', 'media', 'image (2).png'])).sha === sha(altImage), 'и лежит своим содержимым')
}

// ---------------------------------------------------------------------------------------------
section('⌘S из поля ввода и из окон: браузер не вмешивается')
{
  await ev(() => {
    window.__prevented = []
    window.addEventListener('keydown', (e) => e.code === 'KeyS' && window.__prevented.push(e.defaultPrevented))
  })
  await page.locator('[data-project-name]').click()
  await page.keyboard.type('Имя из поля')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => !window.__editor.getState().saving && window.__editor.getState().projectName === 'Имя из поля' && !window.__editor.getState().unsaved)
  ok((await docAt(['e2e', 'Рилс про кота'])).name === 'Имя из поля', 'поле применилось и попало в сохранение')
  await ev(() => window.__editor.getState().setExportOpen(true))
  await wait(50)
  const seq0 = (await docAt(['e2e', 'Рилс про кота'])).seq
  await page.keyboard.press('Meta+s')
  await wait(150)
  ok((await docAt(['e2e', 'Рилс про кота'])).seq === seq0, 'поверх окна экспорта сохранения нет')
  await ev(() => window.__editor.getState().setExportOpen(false))
  ok((await ev(() => window.__prevented.every(Boolean) && window.__prevented.length === 2)) === true, 'и окно браузера не открывается')
}

// ---------------------------------------------------------------------------------------------
section('Папку удалили: сохранение предлагает выбрать новую')
{
  await ev((id) => window.__editor.getState().updateClip(window.__editor.getState().clips[0].id, { name: 'Перед потерей папки' }))
  await wait(40)
  await removeAt(['e2e', 'Рилс про кота'])
  await setPick(['e2e', 'Новое место'])
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => !window.__editor.getState().saving && !window.__editor.getState().unsaved, undefined, { timeout: 8000 })
  ok((await docAt(['e2e', 'Новое место'])).clips.some((c) => c.name === 'Перед потерей папки'), 'проект записан в новое место')
  ok((await listAt(['e2e', 'Новое место', 'media'])).length === 2, 'с файлами')
}

// ---------------------------------------------------------------------------------------------
section('Автосохранение не сломано')
{
  await ev((id) => window.__editor.getState().updateClip(window.__editor.getState().clips[0].id, { name: 'После перезагрузки' }))
  await ev(() => window.__persist.flush())
  await reload()
  ok((await ev(() => window.__editor.getState().clips[0].name)) === 'После перезагрузки', 'правка пережила перезагрузку')
  ok((await ev(() => window.__editor.getState().projectFolder)) === 'Новое место', 'папка помнится')
  ok((await dot()) === 1, 'и что есть несохранённое')
}

ok(app.errors.length === 0, `в консоли за весь прогон ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
void OUT
await app.close()
finish()
