// Все изменения файлов — в отдельной временной библиотеке. Настоящая библиотека только читается.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, loadConfigFromFile } from 'vite'
import { exportTo, finish, ok, open, OUT, section } from './lib.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studiox-library-'))
const lib = path.join(root, 'public/library'), trash = path.join(root, 'library-trash')
const catalogFile = path.join(lib, 'sfx.json'), sourceCatalog = fs.readFileSync('public/library/sfx.json')
const sourceCategories = fs.readFileSync('public/library/sfx-categories.json')
const seed = JSON.parse(sourceCatalog).slice(0, 24)
fs.mkdirSync(path.join(lib, 'shapes/svg'), { recursive: true })
fs.mkdirSync(path.join(lib, 'shapes/paths'), { recursive: true })
const fileOf = (e, deleted = false) => deleted ? path.join(trash, 'sfx', `${e.id}.${e.ext}`) : path.join(lib, 'sfx', e.cat, `${e.id}.${e.ext}`)
for (const e of seed) { const p = fileOf(e); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.copyFileSync(path.join('public/library/sfx', e.cat, `${e.id}.${e.ext}`), p) }
fs.writeFileSync(catalogFile, JSON.stringify(seed))
const wav = path.join(root, 'Импульс.wav'), mp3 = path.join(root, 'Тон.mp3')
const samples = 57600, bytes = Buffer.alloc(44 + samples * 2)
bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
bytes.writeUInt32LE(48000, 24); bytes.writeUInt32LE(96000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40)
for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(0.6 * 32767 * Math.sin(2 * Math.PI * 440 * i / 48000)), 44 + i * 2)
fs.writeFileSync(wav, bytes)
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=44100:duration=2.4', '-c:a', 'libmp3lame', mp3])
const config = (await loadConfigFromFile({ command: 'serve', mode: 'development' }, path.resolve('vite.config.ts'), process.cwd(), 'warn', undefined, 'runner')).config
const previousRoot = process.env.STUDIOX_LIBRARY_ROOT
process.env.STUDIOX_LIBRARY_ROOT = root
let server
try {
  server = await createServer({ ...config, configFile: false, cacheDir: path.join(root, 'vite-cache'), server: { ...config.server, port: 0, strictPort: true } })
} finally {
  if (previousRoot === undefined) delete process.env.STUDIOX_LIBRARY_ROOT
  else process.env.STUDIOX_LIBRARY_ROOT = previousRoot
}
await server.listen()
const url = `http://localhost:${server.httpServer.address().port}`
const api = async (route = 'state', input) => {
  const res = await fetch(`${url}/api/library/sfx/${route}`, input === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
  return { status: res.status, value: await res.json() }
}
const state = async () => (await api()).value
const post = async (input) => { const r = await api('action', input); if (r.status !== 200) throw new Error(JSON.stringify(r)); return r.value }
const wait = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error('Таймаут ожидания') }
let app
try {
const isolated = await state()
if (JSON.stringify(isolated.entries) !== JSON.stringify(seed)) throw new Error('Сервер не использует временную библиотеку: запись запрещена')
app = await open({ url, viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app, ev = (fn, arg) => page.evaluate(fn, arg)
const row = (id) => page.locator(`[data-sound-row="${id}"]`)
const category = (id) => page.locator(`[data-sound-category="${id}"]`).click()
const search = page.getByLabel('Поиск звуков')
const choose = async (ids) => {
  if (await page.locator('[data-sound-select]').getAttribute('aria-pressed') !== 'true') await page.locator('[data-sound-select]').click()
  for (const id of ids) await row(id).locator('[data-sound-name]').click()
}
const form = async (name) => { await page.locator('[data-sound-name-input]').fill(name); await page.locator('[data-sound-name-save]').click(); await page.locator('[data-sound-name-form]').waitFor({ state: 'detached' }) }
await ev(() => { window.__editor.getState().setProject({ width: 320, height: 180, fps: 30, motionBlur: false }); window.__playback.seek(0) })
await page.locator('[data-sounds-button]').click(); await row(seed[0].id).waitFor()
section('Привычное окно, категории и настоящие файлы')
ok(await page.locator('[data-sounds-menu]').count() === 1 && new URL(page.url()).pathname === '/' && await page.locator('[data-sounds-shown]').getAttribute('data-sounds-shown') === '12', 'управление в том же окне, исходная порция 12')
await shot('v2-12b-list')
await page.locator('[data-sound-category-tools]').click(); await page.locator('[data-sound-category-create]').click(); await form('Приёмка')
const cat = Object.entries((await state()).categories).find(([, name]) => name === 'Приёмка')[0]
await category(cat)
ok((await state()).categories[cat] === 'Приёмка' && await page.locator('[data-sound-row]').count() === 0, 'создана пустая категория с нулевым счётчиком')
await shot('v2-12b-empty')
await page.route('**/api/library/sfx/upload?**', async (route) => { await new Promise((r) => setTimeout(r, 500)); await route.continue() })
await page.locator('[data-sound-upload]').setInputFiles([wav, mp3]); await page.locator('[data-sound-upload-progress]').waitFor(); await shot('v2-12b-upload')
await wait(async () => (await state()).entries.length === seed.length + 2)
await page.locator('[data-sound-upload-progress]').waitFor({ state: 'detached' }); await page.unroute('**/api/library/sfx/upload?**')
let s = await state(), a = s.entries.find((e) => e.name === 'Импульс'), b = s.entries.find((e) => e.name === 'Тон')
const wavHash = createHash('sha256').update(bytes).digest('hex')
ok(a.id === wavHash && a.cat === cat && a.ext === 'wav' && a.dur === 1.2 && a.size === bytes.length && Buffer.from(a.peaks, 'base64').length === 64 && Math.max(...Buffer.from(a.peaks, 'base64')) === 255, 'WAV: SHA-256 содержимого, категория, 1,2 с, точный размер и 64 нормализованных пика')
ok(b.ext === 'mp3' && Math.abs(b.dur - 2.4) <= 1152 / 44100 && b.size === fs.statSync(mp3).size && fs.readFileSync(fileOf(b)).equals(fs.readFileSync(mp3)), 'настоящий MP3 сохранён без изменения, длительность в пределах пакета')
const fresh = await fetch(`${url}/library/sfx/${a.cat}/${a.id}.wav`, { headers: { Range: 'bytes=0-43' } })
ok(fresh.status === 206 && fresh.headers.get('content-type') === 'audio/wav' && fresh.headers.get('content-range') === `bytes 0-43/${bytes.length}` && Buffer.from(await fresh.arrayBuffer()).equals(bytes.subarray(0, 44)), 'новый файл сразу доступен без перезапуска: audio/wav, правильный Range и настоящий WAV-заголовок')
await page.locator('[data-sound-upload]').setInputFiles(wav); await page.locator('[data-sound-message]').filter({ hasText: 'Уже есть: 1' }).waitFor()
ok((await state()).entries.length === seed.length + 2, 'повторная загрузка отклонена, показано сообщение о дубликате')
const oldDuplicate = await fetch(`${url}/api/library/sfx/upload?cat=${cat}`, { method: 'POST', headers: { 'X-File-Name': 'copy.mp3' }, body: fs.readFileSync(fileOf(seed[0])) })
ok(oldDuplicate.status === 200 && (await oldDuplicate.json()).duplicate === true, 'дубликат исходного звука с прежним id тоже определяется по содержимому')

await category('all')
const sorted = [], all = (await state()).entries
for (const sort of ['name', 'size', 'new']) {
  await page.getByLabel('Порядок звуков').selectOption(sort)
  const expected = [...all].sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }) : sort === 'size' ? (a, b) => b.size - a.size : (a, b) => (b.added ?? 0) - (a.added ?? 0))[0].id
  await row(expected).waitFor()
  sorted.push(await page.locator('[data-sound-row]').first().getAttribute('data-sound-row') === expected)
}
ok(sorted.every(Boolean), 'сортировки по названию, размеру и дате дают точный ожидаемый первый звук')
await page.getByLabel('Порядок звуков').selectOption('order'); await category(cat)

section('Настоящий бросок файла в библиотеку')
const dropBytes = Buffer.from(bytes); dropBytes.writeInt16LE(123, 44)
await ev((data) => {
  const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), transfer = new DataTransfer()
  transfer.items.add(new File([raw], 'Брошенный.wav', { type: 'audio/wav' }))
  const menu = document.querySelector('[data-sounds-menu]')
  for (const type of ['dragenter', 'dragover', 'drop']) menu.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }))
}, dropBytes.toString('base64'))
await wait(async () => (await state()).entries.some((e) => e.name === 'Брошенный'))
const dropped = (await state()).entries.find((e) => e.name === 'Брошенный')
ok(dropped.cat === cat && fs.readFileSync(fileOf(dropped)).equals(dropBytes) && await ev(() => window.__editor.getState().clips.length) === 0, 'настоящий DataTransfer загружает файл в текущую категорию, документ монтажа не меняется')
await post({ type: 'trash', ids: [dropped.id] }); await post({ type: 'purge', ids: [dropped.id] })
await ev(() => window.dispatchEvent(new Event('focus')))

section('Переименование, массовые действия и корзина')
await row(a.id).locator('[data-sound-add]').click(); await page.waitForFunction(() => window.__editor.getState().clips.length === 1)
const assetId = await ev(() => window.__editor.getState().clips[0].assetId)
await choose([a.id]); await page.locator('[data-sound-rename]').click(); await form('Мой импульс')
await search.fill('Мой импульс'); await row(a.id).waitFor()
ok(await row(a.id).locator('[data-sound-name]').innerText() === 'Мой импульс' && (await state()).entries.find((e) => e.id === a.id).name === 'Мой импульс', 'переименование сохранено, поиск работает по новому названию')
await search.fill(''); await choose([a.id]); await row(b.id).locator('[data-sound-name]').click({ modifiers: ['Shift'] })
ok(await page.locator('[data-sound-selected=true]').count() === 2, 'Shift выделяет диапазон карточек')
ok(await ev(() => window.getSelection().toString()) === '', 'Shift выделяет карточки без синего выделения текста')
await shot('v2-12b-selection')
await row(a.id).locator('[data-sound-name]').click({ modifiers: ['Meta'] }); ok(await page.locator('[data-sound-selected=true]').count() === 1, '⌘ переключает отдельный звук')
await row(a.id).locator('[data-sound-name]').click({ modifiers: ['Meta'] })
await page.locator('[data-sound-bulk-favorite]').click()
ok(await ev((ids) => ids.every((id) => window.__editor.getState().sfxFavorites.includes(id)), [a.id, b.id]), 'два звука попадают в избранное одним действием')
await page.getByLabel('Перенести звуки в категорию').selectOption('clicks')
await wait(async () => [a.id, b.id].every((id) => (s = JSON.parse(fs.readFileSync(catalogFile))).find((e) => e.id === id).cat === 'clicks'))
a = (await state()).entries.find((e) => e.id === a.id); b = (await state()).entries.find((e) => e.id === b.id)
ok(fs.existsSync(fileOf(a)) && fs.existsSync(fileOf(b)) && !fs.existsSync(path.join(lib, 'sfx', cat, `${a.id}.wav`)), 'перенос изменил категорию и переместил оба настоящих файла')
await category('clicks'); await search.fill('Мой импульс'); await row(a.id).waitFor(); await choose([a.id]); await page.locator('[data-sound-trash]').click()
await wait(async () => (await state()).trash.some((e) => e.id === a.id))
ok(!fs.existsSync(fileOf(a)) && fs.existsSync(fileOf(a, true)) && !(await state()).entries.some((e) => e.id === a.id), 'в корзине настоящий файл, из активного каталога запись исчезла')
await search.fill(''); await category('trash'); await row(a.id).waitFor()
await row(a.id).locator('[data-sound-wave]').click(); await page.waitForFunction(() => !document.querySelector('[data-sound-preview]').paused)
ok(await ev(() => document.querySelector('[data-sound-preview]').src.includes('/api/library/sfx/trash/')) && await row(a.id).locator('[data-sound-add]').count() === 0, 'звук из корзины прослушивается, добавление в монтаж скрыто')
await shot('v2-12b-trash')
await choose([a.id]); await page.locator('[data-sound-restore]').click(); await wait(async () => !(await state()).trash.length)
ok(fs.existsSync(fileOf(a)) && (await state()).entries.find((e) => e.id === a.id).name === 'Мой импульс', 'восстановление возвращает файл, категорию и изменённое название')
await category('clicks'); await search.fill('Мой импульс'); await row(a.id).waitFor(); await choose([a.id]); await page.keyboard.press('Delete')
await wait(async () => (await state()).trash.length === 1)
await search.fill(''); await category('trash'); await row(a.id).waitFor(); await choose([a.id]); await page.locator('[data-sound-purge]').click()
ok(fs.existsSync(fileOf(a, true)) && await page.locator('[data-sound-confirm]').count() === 1, 'окончательное удаление ждёт явного подтверждения внутри окна')
await shot('v2-12b-confirm'); await page.locator('[data-sound-confirm-no]').click(); ok(fs.existsSync(fileOf(a, true)), 'отмена оставляет звук в корзине')
await page.locator('[data-sound-purge]').click(); await page.locator('[data-sound-confirm-yes]').click(); await wait(async () => !(await state()).trash.length)
ok(!fs.existsSync(fileOf(a, true)) && !fs.existsSync(fileOf(a)), 'подтверждённое удаление удаляет файл навсегда')

section('Проект независим от библиотеки')
await ev(() => { window.__playback.syncClips(); window.__playback.seek(0); window.__playback.play() })
await page.waitForFunction(() => window.__editor.getState().time > 0.1)
ok(await ev(() => window.__playback.engine.audio.size === 1 && window.__playback.audio.state === 'running'), 'после удаления источника проект играет через настоящий Web Audio')
await ev(() => window.__playback.pause())
const exportFile = await exportTo(page, 'v2-12b-deleted-audio')
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', exportFile, '-af', 'pan=mono|c0=c0', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 24 })
const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
let sum = 0
for (let i = 4800; i < 48000; i++) sum += pcm[i] ** 2
const rms = Math.sqrt(sum / 43200), expected = 0.6 / Math.sqrt(2)
// AAC меняет амплитуду синусоиды: тот же допуск кодека 2%, что в этапе 12.
ok(Math.abs(rms - expected) < expected * 0.02, `экспорт после удаления: RMS ${rms.toFixed(4)}, по формуле ${expected.toFixed(4)} ±2%`)
await ev(async () => window.__persist.flush()); await page.reload(); await page.waitForFunction(() => !!window.__editor && !!window.__frame)
ok(await ev((id) => window.__editor.getState().assets[id]?.file.size, assetId) === bytes.length, 'автосохранение восстанавливает независимую копию удалённого звука')
await page.locator('[data-sounds-button]').click(); await row(seed[0].id).waitFor()

section('Категории, обновление вкладок и сборка каталога')
await category(cat); await page.locator('[data-sound-category-tools]').click(); await page.locator('[data-sound-category-rename]').click(); await form('Новое имя категории')
ok((await state()).categories[cat] === 'Новое имя категории', 'категория переименована отдельно от звуков')
await post({ type: 'move', ids: [b.id], cat })
await ev(() => window.dispatchEvent(new Event('focus'))); await row(b.id).waitFor()
await page.locator('[data-sound-category-delete]').click(); await wait(async () => !Object.hasOwn((await state()).categories, cat))
ok((await state()).trash.some((e) => e.id === b.id) && fs.existsSync(fileOf(b, true)), 'удаление категории отправляет её звуки в корзину')
await category('trash'); await row(b.id).waitFor()
ok((await row(b.id).locator('[data-sound-detail]').innerText()).includes('Новое имя категории'), 'в корзине читаемое имя удалённой категории')
await post({ type: 'restore', ids: [b.id] })
await category('all')
ok((await state()).categories[cat] === 'Новое имя категории' && (await state()).entries.find((e) => e.id === b.id).cat === cat, 'восстановление звука возвращает удалённую категорию с её названием')
const other = await app.ctx.newPage(); await other.goto(url)
// Другой документ того же origin может управлять библиотекой, не захватывая блокировку проекта.
await post({ type: 'rename', ids: [b.id], name: 'Из другой вкладки' })
await other.evaluate(() => { const ch = new BroadcastChannel('studiox-library'); ch.postMessage('changed'); ch.close() })
await search.fill('Из другой вкладки'); await row(b.id).waitFor()
ok(await row(b.id).locator('[data-sound-name]').innerText() === 'Из другой вкладки', 'BroadcastChannel обновляет открытое окно без перезагрузки')
await post({ type: 'rename', ids: [b.id], name: 'После фокуса' }); await ev(() => window.dispatchEvent(new Event('focus')))
await search.fill('После фокуса'); await row(b.id).waitFor()
ok(await row(b.id).locator('[data-sound-name]').innerText() === 'После фокуса', 'возврат фокуса перечитывает каталог даже без канала')
await other.close(); await search.fill('')
await post({ type: 'trash', ids: [seed[1].id] })
const beforeBuild = await state(), trashBytes = fs.readFileSync(path.join(trash, 'sfx.json'))
execFileSync(process.execPath, ['scripts/build-library.mjs'], { env: { ...process.env, STUDIOX_LIBRARY_ROOT: root } })
const afterBuild = await state()
ok(afterBuild.entries.find((e) => e.id === b.id).name === 'После фокуса' && afterBuild.entries.find((e) => e.id === b.id).cat === cat && afterBuild.categories[cat] === 'Новое имя категории' && fs.readFileSync(path.join(trash, 'sfx.json')).equals(trashBytes) && afterBuild.entries.length === beforeBuild.entries.length, 'сборка каталога сохраняет названия/категории и не меняет корзину')
await ev(() => window.dispatchEvent(new Event('focus'))); await category('trash'); await page.locator('[data-sound-empty-trash]').click(); await page.locator('[data-sound-confirm-yes]').click(); await wait(async () => !(await state()).trash.length)
ok(!fs.existsSync(fileOf(seed[1], true)), 'очистка корзины после подтверждения удаляет её файлы')

section('Обрывы, проверка входа и восстановление журнала')
const before = fs.readFileSync(catalogFile)
await new Promise((done) => {
  const req = http.request(`${url}/api/library/sfx/upload?cat=clicks`, { method: 'POST', headers: { 'X-File-Name': 'interrupted.wav', 'Content-Length': bytes.length } })
  req.on('error', () => done()); req.write(bytes.subarray(0, 50)); setTimeout(() => { req.destroy(); done() }, 100)
})
await api()
ok(fs.readFileSync(catalogFile).equals(before), 'оборванная загрузка оставляет каталог прежним до байта')
const invalidId = await api('action', { type: 'trash', ids: ['../sfx.json'] })
const invalidCat = await api('action', { type: 'move', ids: [b.id], cat: '../escape' })
const invalidAudio = await fetch(`${url}/api/library/sfx/upload?cat=clicks`, { method: 'POST', headers: { 'X-File-Name': 'fake.wav' }, body: 'not audio' })
const foreign = await fetch(`${url}/api/library/sfx/action`, { method: 'POST', headers: { Origin: 'https://example.org', 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'empty' }) })
ok(invalidId.status === 400 && invalidCat.status === 400 && invalidAudio.status === 400 && foreign.status === 403 && fs.readFileSync(catalogFile).equals(before), 'путь в id/категории, поддельное аудио и чужой Origin отклонены без изменения каталога')
// Образ настоящего сбоя: журнал уже записан, файл перемещён, каталоги ещё старые.
s = await state(); const victim = s.entries.find((e) => e.id === seed[2].id)
const next = { ...s, entries: s.entries.filter((e) => e.id !== victim.id), trash: [{ ...victim, categoryName: s.categories[victim.cat] }] }
fs.mkdirSync(path.dirname(fileOf(victim, true)), { recursive: true })
fs.writeFileSync(path.join(trash, 'transaction.json'), JSON.stringify({ state: next, moves: [{ from: fileOf(victim), to: fileOf(victim, true) }], remove: [] }))
fs.renameSync(fileOf(victim), fileOf(victim, true))
const recovered = await state()
ok(recovered.trash.some((e) => e.id === victim.id) && !recovered.entries.some((e) => e.id === victim.id) && fs.existsSync(fileOf(victim, true)) && !fs.existsSync(path.join(trash, 'transaction.json')), 'после сбоя между переносом и записью каталога журнал завершает операцию')
await post({ type: 'restore', ids: [victim.id] })
await post({ type: 'category-create', name: 'Ссылка' }); s = await state()
const linkCat = Object.keys(s.categories).find((id) => s.categories[id] === 'Ссылка'), outside = path.join(root, 'outside')
fs.mkdirSync(outside); fs.symlinkSync(outside, path.join(lib, 'sfx', linkCat))
const linkResult = await api('action', { type: 'move', ids: [b.id], cat: linkCat })
ok(linkResult.status === 400 && fs.readdirSync(outside).length === 0 && (await state()).entries.find((e) => e.id === b.id).cat === cat, 'симлинк категории не позволяет писать за пределы библиотеки')

section('Узкое окно, прокрутка и только чтение')
await ev(() => window.dispatchEvent(new Event('focus'))); await category('all'); await page.setViewportSize({ width: 1100, height: 800 })
await shot('v2-12b-narrow'); await page.locator('[data-sounds-menu]').screenshot({ path: path.join(OUT, 'v2-12b-detail.png') })
const bounds = await page.locator('[data-sounds-menu]').boundingBox()
ok(bounds.x >= 8 && bounds.y >= 0 && bounds.x + bounds.width <= 1092 && bounds.y + bounds.height <= 792 && await page.locator('[data-sound-row]').count() < 24, 'на 1100×800 окно в границах экрана, DOM ограничен')
await page.route('**/api/library/sfx/state', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>static</html>' }))
await page.locator('[data-sounds-close]').click(); await page.locator('[data-sounds-button]').click(); await row(seed[0].id).waitFor()
ok(await page.locator('[data-sound-management]').count() === 0 && await page.locator('[data-sounds-menu]').innerText().then((v) => v.includes('только для чтения')) && await page.locator(`[data-sound-category="${cat}"] [data-sound-category-label]`).innerText() === 'Новое имя категории', 'без API доступны чтение и пользовательские названия категорий')
await shot('v2-12b-readonly')
ok(errors.length === 0, 'нет ошибок в консоли Chrome')
ok(fs.readFileSync('public/library/sfx.json').equals(sourceCatalog), 'настоящий каталог пользователя не изменён')
ok(fs.readFileSync('public/library/sfx-categories.json').equals(sourceCategories), 'настоящие категории пользователя не изменены')
} finally {
  await app?.close(); await server.close()
  fs.rmSync(root, { recursive: true, force: true })
}
finish()
