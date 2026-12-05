// Место на диске: окно из «Меню» в шапке показывает, сколько занято, и убирает то, что больше не понадобится.
// Размеры сверяются до байта с настоящими файлами и с тем, что лежит в хранилище браузера.
import fs from 'node:fs'
import path from 'node:path'
import { finish, fixtures, FIX, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms) => page.waitForTimeout(ms)
const ready = () => page.waitForFunction(() => !!window.__editor && !!window.__persist && !!window.__thumbs && !!window.__engine && !!document.querySelector('header'), undefined, { timeout: 30000 })
const copied = () => page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)

const { video, image } = fixtures()
const flower = path.join(FIX, 'a4b-flower.mp4')
const tone = path.join(FIX, '12-tone.mp3')
const size = (f) => fs.statSync(f).size

/** Что лежит в хранилище браузера, мимо кода программы. */
const disk = () =>
  ev(async () => {
    const sizeOf = async (h) => {
      if (h.kind === 'file') return (await h.getFile()).size
      let n = 0
      for await (const c of h.values()) n += await sizeOf(c)
      return n
    }
    const r = await navigator.storage.getDirectory()
    const out = { entries: {}, root: [] }
    for await (const h of r.values()) {
      out.root.push(h.name)
      out.entries[h.name] = {}
      if (h.kind === 'directory') for await (const c of h.values()) out.entries[h.name][c.name] = await sizeOf(c)
    }
    out.caches = await caches.keys()
    return out
  })

const DIALOG = '[role=dialog][aria-label="Место на диске"]'
const openDialog = async () => {
  await page.locator('header button:has-text("Меню")').click()
  await page.locator('body > div button:has-text("Место на диске")').click()
  await page.waitForSelector(`${DIALOG} [data-storage-total]`)
}
const closeDialog = async () => {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'))
}
const rows = () =>
  ev((sel) => {
    const d = document.querySelector(sel)
    const out = {}
    for (const li of d.querySelectorAll('[data-storage-row]')) {
      const k = li.dataset.storageRow
      const v = { bytes: li.dataset.bytes === undefined ? null : Number(li.dataset.bytes), text: li.textContent }
      out[k] = k === 'unused' ? [...(out[k] ?? []), v] : v
    }
    return {
      out,
      total: Number(d.querySelector('[data-storage-total]').dataset.storageTotal),
      free: d.querySelector('[data-storage-free]') ? Number(d.querySelector('[data-storage-free]').dataset.storageFree) : null,
      clean: !!d.querySelector('[data-storage-clean]'),
      held: d.querySelector('[data-storage-held]')?.textContent ?? null,
    }
  }, DIALOG)
const cleanButton = () => page.locator(`${DIALOG} button:has-text("Очистить")`)
const assetsByName = () => ev(() => Object.fromEntries(Object.values(window.__editor.getState().assets).map((a) => [a.name, { id: a.id, frames: a.frameTimes?.length ?? 0 }])))
const clipOf = (assetId) => ev((id) => window.__editor.getState().clips.find((c) => c.assetId === id)?.id, assetId)
const frameOf = () =>
  ev(async () => {
    const { data } = await window.__frame.framePixels(30)
    let h = 0
    for (let i = 0; i < data.length; i += 997) h = (h * 31 + data[i]) >>> 0
    return h
  })

section('Импорт: копии файлов в хранилище')
await importFile(page, video, 1)
await importFile(page, flower, 2)
await importFile(page, image, 3)
await importFile(page, tone, 4)
await copied()
await ev(() => window.__persist.flush())
const named = await assetsByName()
const vid = named['test.mp4'], flw = named['a4b-flower.mp4'], img = named['image.png'], snd = named['12-tone.mp3']
ok(vid && flw && img && snd, 'четыре файла в проекте')
// Видео хранит ещё и времена кадров: 8 байт на кадр
const flowerBytes = size(flower) + flw.frames * 8
const expectMedia = size(video) + vid.frames * 8 + flowerBytes + size(image) + size(tone)
await page.waitForFunction((id) => window.__thumbs.ready(id) > 0 && !!window.__waves.get(id), flw.id)

await openDialog()
let r = await rows()
let d = await disk()
ok(r.out.media.bytes === expectMedia, `копии файлов до байта: ${r.out.media.bytes} = ${expectMedia}`)
ok(/4 файла/.test(r.out.media.text), `подпись числа файлов: «${r.out.media.text}»`)
const docBytes = Object.values(d.entries.autosave).reduce((a, b) => a + b, 0)
ok(r.out.autosave.bytes === docBytes && docBytes > 0, `автосохранение — документ на диске: ${r.out.autosave.bytes} = ${docBytes}`)
ok(r.out.masks.bytes === 0, 'масок выреза нет')
ok(!r.out.foreign, 'прочего нет — строка не показана')
ok(r.out.frames.bytes > 0 && /в памяти/.test(r.out.frames.text), `кадры перемотки в памяти: ${r.out.frames.bytes}`)
ok(r.total === r.out.media.bytes + r.out.masks.bytes + r.out.autosave.bytes, 'всего = сумма строк диска')
// Импорт видео заранее загружает нейросети выреза, чтобы окно выреза открывалось сразу
ok(!!r.out['models-cut'] && !r.out.unused && r.free === null, 'не нужно только нейросети выреза в памяти, на диске лишнего нет')
await shot('v2-storage-models')
await cleanButton().click()
await page.waitForSelector(`${DIALOG} [data-storage-clean]`)
r = await rows()
ok(r.clean && !r.out['models-cut'] && !(await ev(() => window.__engine.modelsIdle())), 'нейросети выгружены: лишнего нет')
ok(r.out.media.bytes === expectMedia, 'файлы проекта не тронуты')
ok(await cleanButton().isDisabled(), '«Очистить» неактивна, когда чистить нечего')
await shot('v2-storage-clean')
const snapping = await ev(() => window.__editor.getState().snapping)
await page.keyboard.press('KeyN')
await wait(80)
ok((await ev(() => window.__editor.getState().snapping)) === snapping, 'горячие клавиши не проходят сквозь окно')
await closeDialog()

section('Удалённый сейчас слой: файл держит отмена')
for (const id of [flw.id, img.id]) await ev((c) => window.__edit.removeClip(c), await clipOf(id))
await wait(400)
await openDialog()
r = await rows()
ok(r.clean && !r.out.unused, 'удалённые в этом сеансе — не «не нужно»')
ok(r.held && /^Ещё 2 файла \(1,1 МБ\) нужны для отмены/.test(r.held) && /уйдут сами/.test(r.held), `пояснение про отмену: «${r.held}»`)
ok(await cleanButton().isDisabled(), 'чистить по-прежнему нечего')
await shot('v2-storage-held')
await closeDialog()

section('Отмена забыла слои, буфер держит свой; остатки и нейросети')
// Слой в буфере копирования: его файл нужен для вставки, даже когда слоя и истории нет
await ev((c) => window.__cuts.copyClips([c]), await clipOf(snd.id))
await ev((c) => window.__edit.removeClip(c), await clipOf(snd.id))
await wait(400)
// История в 200 шагов кончилась: прежние удаления больше не вернуть
await ev(() => window.__history.resetHistory())
await ev(async () => {
  const r = await navigator.storage.getDirectory()
  const put = async (d, name, bytes) => {
    const w = await (await d.getFileHandle(name, { create: true })).createWritable()
    await w.write(new Uint8Array(bytes))
    await w.close()
  }
  await put(await r.getDirectoryHandle('old-v0', { create: true }), 'blob.bin', 5000)
  await put(await r.getDirectoryHandle('media', { create: true }), 'stray-file', 777)
  await put(await (await r.getDirectoryHandle('masks', { create: true })).getDirectoryHandle('gone-subject', { create: true }), 'coarse.bin', 1234)
  const c = await caches.open('studiox-old')
  await c.put('/old-model.bin', new Response(new Uint8Array(3000)))
})
// Нейросети выреза в памяти: настоящий воркер, как после работы в окне «Вырезать объект»
await ev((id) => window.__engine.registerAsset(window.__editor.getState().assets[id]), vid.id)
ok(await ev(() => window.__engine.modelsIdle()), 'воркер выреза жив и ничего не считает')
await openDialog()
r = await rows()
const unused = r.out.unused ?? []
ok(unused.length === 2, `не нужно два файла: ${unused.map((u) => u.text).join(' | ')}`)
ok(unused[0]?.bytes === flowerBytes && /a4b-flower\.mp4/.test(unused[0].text), 'крупный сверху, размер до байта')
ok(unused[1]?.bytes === size(image) && /image\.png/.test(unused[1].text), 'картинка до байта')
ok(r.held && /^Ещё 1 файл \(21 КБ\) нужен/.test(r.held) && /уйдёт сам/.test(r.held), `файл в буфере держится: «${r.held}»`)
ok(r.out['stale-masks']?.bytes === 1234, `маски удалённых объектов: ${r.out['stale-masks']?.bytes}`)
ok(r.out.foreign?.bytes === 8000, `прочее: папка и кэш прежних версий ${r.out.foreign?.bytes}`)
ok(r.out.leftovers?.bytes === 8000 + 777, `остатки: прочее и копия без файла ${r.out.leftovers?.bytes}`)
ok(!!r.out['models-cut'] && !r.out['models-speech'], 'в списке нейросети выреза, речи нет')
ok(r.free === flowerBytes + size(image) + 1234 + 8000 + 777, `можно освободить — сумма списка: ${r.free}`)
ok(!(await cleanButton().isDisabled()), '«Очистить» активна')
await shot('v2-storage-unused')
await page.locator(DIALOG).screenshot({ path: path.join(OUT, 'v2-storage-unused-close.png') })

section('Очистить: ушло только ненужное, проект цел')
const pixelsBefore = await frameOf()
const stateBefore = await ev(() => JSON.stringify(window.__editor.getState().clips))
await cleanButton().click()
await page.waitForSelector(`${DIALOG} [data-storage-clean]`)
r = await rows()
d = await disk()
const left = await assetsByName()
ok(Object.keys(left).sort().join() === ['12-tone.mp3', 'test.mp4'].join(), `в проекте остались нужные файлы: ${Object.keys(left).join(', ')}`)
ok(!d.entries.media[flw.id] && !d.entries.media[`${flw.id}.times`] && !d.entries.media[img.id] && !d.entries.media['stray-file'], 'копии ненужных файлов стёрты')
ok(d.entries.media[vid.id] === size(video) && d.entries.media[snd.id] === size(tone), 'копии нужных на месте, до байта')
ok(!d.root.includes('old-v0') && !d.caches.includes('studiox-old') && !d.entries.masks['gone-subject'], 'остатки прежних версий и чужие маски стёрты')
ok(r.out.media.bytes === size(video) + vid.frames * 8 + size(tone) && /2 файла/.test(r.out.media.text), `копии файлов после: ${r.out.media.bytes}`)
ok(r.clean && (await cleanButton().isDisabled()), 'лишнего больше нет')
ok(!(await ev(() => window.__engine.modelsIdle())), 'нейросети выреза выгружены')
const after = await ev((id) => ({ ready: window.__thumbs.ready(id), wave: !!window.__waves.get(id) }), flw.id)
ok(after.ready === 0 && !after.wave, 'кадры перемотки и волна ненужного видео отпущены')
const notice = await ev(() => window.__editor.getState().notice?.text ?? '')
ok(/^Освобождено \d/.test(notice), `сообщение: «${notice}»`)
await shot('v2-storage-after')
await closeDialog()
ok((await ev(() => JSON.stringify(window.__editor.getState().clips))) === stateBefore, 'слои не тронуты')
ok((await frameOf()) === pixelsBefore, 'кадр до байта тот же')
await ev(() => window.__cuts.paste())
await wait(300)
ok(!!(await clipOf(snd.id)), 'вставка из буфера работает: файл звука сохранился')
await ev((id) => window.__engine.registerAsset(window.__editor.getState().assets[id]), vid.id)
ok(await ev(() => window.__engine.modelsIdle()), 'выгруженные нейросети загружаются снова, когда нужны')

section('Перезагрузка: проект цел, файлы удалённых слоёв уходят сами')
await importFile(page, image, 3)
await copied()
await ev((c) => window.__edit.removeClip(c), await clipOf((await assetsByName())['image.png'].id))
await wait(400)
await ev(() => window.__persist.flush())
await page.reload()
await ready()
const restored = await ev(() => {
  const s = window.__editor.getState()
  return { clips: s.clips.length, assets: Object.keys(s.assets).length, missing: Object.values(s.assets).filter((a) => a.kind === 'missing').length }
})
ok(restored.clips === 2 && restored.assets === 2 && restored.missing === 0, `проект цел: ${JSON.stringify(restored)}`)
ok((await frameOf()) === pixelsBefore, 'кадр тот же')
await page.waitForFunction(async () => {
  const m = await (await navigator.storage.getDirectory()).getDirectoryHandle('media')
  let n = 0
  for await (const _ of m.keys()) n++
  return n === 3
}, undefined, { timeout: 10000 })
await openDialog()
r = await rows()
ok(r.clean && !r.held && /2 файла/.test(r.out.media.text), 'копия картинки удалённого слоя ушла при запуске, держать нечего')
await shot('v2-storage-reload')
await closeDialog()

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? `: ${errors[0]}` : ''}`)
await app.close()
finish()
