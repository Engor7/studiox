// Вставка из буфера компьютера и TIFF: картинка по ⌘V и из меню, спор со своей копией, прозрачность и цвет, сообщение об ошибке.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, photoFile, section, smoke } from './smoke.mjs'

const W = 1080, H = 1350
const dir = path.join(FIX, 'paste')
fs.mkdirSync(dir, { recursive: true })
const sips = (from, name, ...args) => {
  const to = path.join(dir, name)
  if (!fs.existsSync(to)) execFileSync('sips', [...args, from, '--out', to], { stdio: 'ignore' })
  return to
}
const PROFILES = '/System/Library/ColorSync/Profiles'

/** Несжатый TIFF из отсчётов: порядок байтов, глубина, число каналов и смысл четвёртого задаются. */
function tiff({ big = false, bits = 8, width, height, samples, spp, kind = 2, extra = null, planar = 1 }) {
  const bytes = bits / 8, data = Buffer.alloc(samples.length * bytes)
  samples.forEach((v, i) => bytes === 1 ? data.writeUInt8(v, i) : big ? data.writeUInt16BE(v, i * 2) : data.writeUInt16LE(v, i * 2))
  const tags = [[256, [width]], [257, [height]], [258, Array(spp).fill(bits)], [259, [1]], [262, [kind]], [273, [0]], [277, [spp]], [278, [height]], [279, [data.length]], [284, [planar]], ...(extra === null ? [] : [[338, [extra]]])]
  const ifd = 2 + tags.length * 12 + 4, out = Buffer.alloc(8 + ifd + 16)
  const u16 = (v, at) => big ? out.writeUInt16BE(v, at) : out.writeUInt16LE(v, at)
  const u32 = (v, at) => big ? out.writeUInt32BE(v, at) : out.writeUInt32LE(v, at)
  out.write(big ? 'MM' : 'II'); u16(42, 2); u32(8, 4); u16(tags.length, 8)
  tags.forEach(([id, v], i) => {
    const at = 10 + i * 12, long = id === 273 || id === 279
    u16(id, at); u16(long ? 4 : 3, at + 2); u32(v.length, at + 4)
    if (id === 273) u32(out.length, at + 8)
    else if (long) u32(v[0], at + 8)
    else if (v.length > 2) { u32(8 + ifd, at + 8); v.forEach((x, k) => u16(x, 8 + ifd + k * 2)) }
    else v.forEach((x, k) => u16(x, at + 8 + k * 2))
  })
  return Buffer.concat([out, data])
}

await smoke(async (h) => {
  const { page, ev } = h
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const state = () => ev(() => {
    const s = window.__editor.getState()
    return { clips: s.clips.map((c) => ({ id: c.id, name: c.name, kind: c.kind, start: c.start, track: c.track })), selection: s.selection, error: s.importError, notice: s.notice?.text }
  })
  const count = (n) => page.waitForFunction((n) => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, n, { timeout: 8000 }).then(() => true, () => false)
  const key = async (k) => { await page.keyboard.press(k); await h.wait(200) }
  const seek = (t) => ev((t) => window.__playback.seek(t), t)
  /** Картинка 400×300 в буфере: слева непрозрачный цвет, справа пусто — как вырезанный кусок из Photoshop. */
  const copyImage = (color) => ev(async (color) => {
    const c = new OffscreenCanvas(400, 300), g = c.getContext('2d')
    g.fillStyle = color
    g.fillRect(0, 0, 200, 300)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob({ type: 'image/png' }) })])
  }, color)
  /** Пиксели файла последнего выделенного слоя и что за файл лежит в проекте. */
  const asset = (points) => ev(async (points) => {
    const s = window.__editor.getState(), a = s.assets[s.clips.find((c) => c.id === s.selection.at(-1)).assetId]
    const c = new OffscreenCanvas(a.width, a.height), g = c.getContext('2d')
    g.drawImage(a.bitmap, 0, 0)
    return { name: a.name, type: a.file.type, width: a.width, height: a.height, px: points.map(([x, y]) => Array.from(g.getImageData(Math.round(x * (a.width - 1)), Math.round(y * (a.height - 1)), 1, 1).data)) }
  }, points)
  const pick = async (file) => {
    await page.locator('input[type=file]').first().setInputFiles(file)
    await h.wait(50)
    await page.waitForFunction(() => !window.__editor.getState().importing)
  }

  section('⌘V с картинкой в буфере')
  await h.reset([W, H])
  await copyImage('rgb(230, 60, 20)')
  await key('Meta+KeyV')
  ok(await count(1), 'пустой проект: картинка стала слоем')
  let s = await state()
  ok(s.clips[0]?.kind === 'image' && s.clips[0].name === 'Вставка 1' && s.clips[0].start === 0, `слой «${s.clips[0]?.name}» с начала ролика`)
  const a = await asset([[0.2, 0.5], [0.8, 0.5]])
  ok(a.width === 400 && a.height === 300 && a.px[0].join() === '230,60,20,255' && a.px[1][3] === 0, `размер 400×300, цвет и прозрачность на месте: ${JSON.stringify(a.px)}`)
  await h.shot('v3-paste-first')
  await copyImage('rgb(20, 120, 230)')
  await seek(1)
  await key('Meta+KeyV')
  ok(await count(2), 'вторая картинка добавлена')
  s = await state()
  const second = s.clips.find((c) => c.name === 'Вставка 2')
  ok(second?.start === 1 && s.selection.join() === second.id, 'вторая встала с плейхеда и выделена')
  await h.undo()
  ok((await state()).clips.length === 1, 'вставка отменяется одним шагом')

  section('Побеждает скопированное последним')
  const first = (await state()).clips[0].id
  await h.select(first)
  await key('Meta+KeyC')
  await seek(4)
  await key('Meta+KeyV')
  ok(await count(2), '⌘C по клипу, ⌘V: вставлен один слой')
  s = await state()
  ok(s.clips.filter((c) => c.name === 'Вставка 1').length === 2, 'это клип, а не картинка, которая лежала в буфере раньше')
  // Плейхед в начале: под ним нечего резать, ролик только раздвигается на длину клипа
  await seek(0)
  const was = s.clips.map((c) => c.start)
  await key('Meta+Shift+KeyV')
  ok(await count(3), '⇧⌘V вставляет клип, как раньше')
  s = await state()
  ok(was.every((t) => s.clips.some((c) => Math.abs(c.start - t - 3) < 0.001)) && s.clips.some((c) => c.start === 0), 'и раздвигает ролик на его 3 секунды')
  await copyImage('rgb(40, 200, 90)')
  await seek(1)
  await key('Meta+KeyV')
  ok(await count(4), 'картинка скопирована позже клипа')
  ok((await asset([[0.2, 0.5]])).px[0].join() === '40,200,90,255', 'вставлена она, а не клип')
  await h.keys(first, 'opacity', [[0, 0], [10, 1]])
  await ev((id) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.setState({ selection: [id], keySelection: new Set(c.props.opacity.keys.map((k) => k.id)) })
  }, first)
  // Этот клип после ⇧⌘V стоит с третьей секунды: плейхед внутри него
  await seek(4)
  await key('Meta+KeyC')
  await key('Meta+KeyV')
  ok(await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).props.opacity.keys.length, first) === 4, 'скопированные ключи вставились ключами')
  ok((await state()).clips.length === 4, 'и лишнего слоя не появилось')

  section('Где ⌘V не наше')
  await copyImage('rgb(200, 0, 200)')
  await ev(() => { const i = document.createElement('input'); i.id = 'probe'; document.body.append(i); i.focus() })
  await key('Meta+KeyV')
  ok((await state()).clips.length === 4, 'в поле ввода картинка слоем не становится')
  await ev(() => document.getElementById('probe').remove())
  await ev(() => window.__editor.getState().setExportOpen(true))
  await key('Meta+KeyV')
  ok((await state()).clips.length === 4, 'в открытом окне экспорта — тоже')
  await ev(() => window.__editor.getState().setExportOpen(false))

  section('Вставка из меню таймлайна')
  await h.reset([W, H])
  const base = await h.add('Shape', { duration: 2, name: 'Фигура' })
  await h.wait()
  const box = await page.locator(`[data-clip="${base}"]`).boundingBox()
  await page.mouse.click(box.x + box.width * 1.5, box.y + box.height / 2, { button: 'right' })
  await page.getByText('Вставить сюда').click()
  ok(await count(2), '«Вставить сюда» берёт картинку из буфера')
  s = await state()
  const here = s.clips.find((c) => c.kind === 'image'), shape = s.clips.find((c) => c.id === base)
  ok(here?.track === shape.track && Math.abs(here.start - 3) <= 0.1, `на ту же строку, в место щелчка: ${here?.start.toFixed(2)} с`)
  await seek(0.5)
  await page.locator(`[data-clip="${base}"]`).click({ button: 'right' })
  await h.shot('v3-paste-menu')
  await page.getByText('Вставить с плейхеда').click()
  ok(await count(3) && (await state()).clips.some((c) => c.kind === 'image' && c.start === 0.5), '«Вставить с плейхеда» — тоже')

  section('TIFF: цвет и прозрачность')
  const photo = photoFile()
  const at = [[0.1, 0.1], [0.5, 0.3], [0.9, 0.5], [0.3, 0.8], [0.7, 0.95]]
  const gap = (p, q) => Math.max(...p.flatMap((v, i) => v.map((x, k) => Math.abs(x - q[i][k]))))
  for (const [profile, title] of [[null, 'фотография'], ['Display P3.icc', 'Display P3'], ['AdobeRGB1998.icc', 'Adobe RGB']]) {
    await h.reset([W, H])
    const id = title.replace(/\W/g, '') || 'photo', color = profile ? ['-m', path.join(PROFILES, profile)] : []
    await pick(sips(photo, `${id}.png`, '-s', 'format', 'png', ...color))
    const png = await asset(at)
    await pick(sips(photo, `${id}.tiff`, '-s', 'format', 'tiff', ...color))
    const tif = await asset(at)
    ok(tif.type === 'image/png' && tif.width === png.width && tif.height === png.height && tif.name === `${id}.png`, `${title}: в проекте лежит ${tif.name}, ${tif.width}×${tif.height}`)
    // Оба пути переводит в sRGB Chrome; лишний проход через холст даёт одно округление
    ok(gap(tif.px, png.px) <= 1, `${title}: цвет как у такой же PNG, расхождение ${gap(tif.px, png.px)}`)
  }
  await h.png('v3-paste-tiff', 0)
  const cases = [
    ['macOS: цвет умножен на прозрачность', { spp: 4, extra: 1, samples: [100, 50, 10, 128] }, [199, 100, 20, 128]],
    ['Photoshop: цвет не умножен', { spp: 4, extra: 2, big: true, samples: [200, 100, 20, 128] }, [200, 100, 20, 128]],
    ['четвёртый канал — не прозрачность', { spp: 4, extra: 0, samples: [200, 100, 20, 0] }, [200, 100, 20, 255]],
    ['16 бит, старший байт первым', { spp: 3, bits: 16, big: true, samples: [200 * 257, 100 * 257, 20 * 257] }, [200, 100, 20, 255]],
    ['серый с прозрачностью', { spp: 2, kind: 1, extra: 2, samples: [180, 128] }, [180, 180, 180, 128]],
    ['серый, 16 бит, с прозрачностью', { spp: 2, kind: 1, extra: 2, bits: 16, big: true, samples: [180 * 257, 128 * 257] }, [180, 180, 180, 128]],
  ]
  for (const [title, spec, want] of cases) {
    await h.reset([W, H])
    const samples = Array.from({ length: 16 }, () => spec.samples).flat()
    await pick({ name: 'Вставка 17.12.2026 в 01:00:25.tiff', mimeType: 'image/tiff', buffer: tiff({ ...spec, width: 4, height: 4, samples }) })
    const s = await state()
    if (!ok(s.clips.length === 1 && !s.error, `${title}: открылся ${s.error ?? ''}`)) continue
    const got = (await asset([[0.5, 0.5]])).px[0]
    // Холст хранит цвет умноженным на прозрачность 128/255: один уровень цвета — до двух после деления
    ok(gap([got], [want]) <= (want[3] < 255 ? 2 : 0), `${title}: ${got} против ${want}`)
  }
  await h.reset([W, H])
  await pick(path.join(dir, 'photo.tiff'))
  await h.snap('before')
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !window.__editor.getState().opening && !!window.__frame && window.__editor.getState().clips.length === 1)
  ok(await ev(() => Object.values(window.__editor.getState().assets).every((a) => a.kind === 'image')), 'после перезагрузки картинка из TIFF на месте')

  section('Перетаскивание и вставка файла TIFF')
  await h.reset([W, H])
  const cdp = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 650, y: 250, data: { items: [], files: [path.join(dir, 'photo.tiff')], dragOperationsMask: 1 } })
  ok(await count(1), 'TIFF, брошенный в окно, стал слоем')
  await ev((bytes) => {
    const d = new DataTransfer()
    d.items.add(new File([new Uint8Array(bytes)], 'Из Finder.tiff', { type: 'image/tiff' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
  }, [...tiff({ spp: 3, width: 4, height: 4, samples: Array(48).fill(120) })])
  ok(await count(2) && (await state()).clips.some((c) => c.name === 'Из Finder'), 'файл, скопированный в Finder, вставлен со своим именем')

  section('Сообщение об ошибке')
  const line = page.locator('[data-import-error]')
  const broken = { name: 'Вставка 17.12.2026 в 01:00:25.tiff', mimeType: 'image/tiff', buffer: Buffer.from('II*\0сломано') }
  await pick(broken)
  ok((await line.innerText()).startsWith('Вставка 17.12.2026 в 01:00:25.tiff: не открывается, нужен PNG'), `по-русски и с советом: ${await line.innerText()}`)
  ok(await line.locator('span').evaluate((el) => el.scrollWidth <= el.clientWidth), 'текст виден целиком')
  await h.shot('v3-paste-error')
  await page.getByRole('button', { name: 'Убрать сообщение' }).click()
  ok(await line.count() === 0, 'крестик убирает сообщение')
  await pick({ name: 'каналы.tiff', mimeType: 'image/tiff', buffer: tiff({ spp: 3, planar: 2, width: 4, height: 4, samples: Array(48).fill(120) }) })
  ok(await line.count() === 1, 'TIFF с каналами по отдельности назван, а не открыт кашей')
  await pick({ name: 'архив.zip', mimeType: 'application/zip', buffer: Buffer.from('PK') })
  ok((await line.innerText()).startsWith('архив.zip: такие файлы редактор не открывает'), 'чужой файл назван, а не пропущен молча')
  await line.hover()
  await h.wait(10500)
  ok(await line.count() === 1, 'под мышью сообщение ждёт')
  await page.mouse.move(700, 500)
  await h.wait(9000)
  ok(await line.count() === 1, 'без мыши держится 9 секунд')
  await h.wait(1500)
  ok(await line.count() === 0, 'и гаснет само через 10')
})
