// C4: настоящие задачи SAM/BEN2, остановка очереди, применение части и точная кисть.
import { fixtures, importFile, open, ok, section, finish } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 }, dsf: 1 })
const { page, shot, errors, ctx } = app
// Только служебный reload Vite: обычная перезагрузка проекта проверяется ниже.
await page.route('**/@vite/client', async route => {
  const response = await route.fetch()
  await route.fulfill({ response, body: (await response.text()).replaceAll('location.reload();', "console.debug('[C4] dev reload skipped');") })
})
await ctx.addInitScript(() => {
  const NativeWorker = window.Worker
  window.__c4tasks = new Set()
  window.__c4cancels = []
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', e => { if (e.data.type === 'job-done') window.__c4tasks.delete(e.data.jobId) })
    }
    postMessage(message, ...rest) {
      if (['track', 'refine', 'auto'].includes(message.type)) window.__c4tasks.add(message.jobId)
      if (message.type === 'cancel') window.__c4cancels.push(message.jobId)
      return super.postMessage(message, ...rest)
    }
  }
})
await page.reload()
await page.waitForFunction(() => !!window.__cutSelect && !!window.__persist)
const ev = (fn, arg) => page.evaluate(fn, arg)
const run = () => page.locator('[data-cut-run] button').last().click()
const count = () => ev(() => window.__masks.count(window.__sid, 'coarse'))
const snapshot = () => ev(() => ['coarse', 'fine'].map(layer => [...window.__masks.packedAll(window.__sid, layer)].sort((a, b) => a[0] - b[0]).map(([f, p]) => [f, p === null ? null : [...new Uint8Array(p)]])))
const idle = () => page.waitForFunction(() => window.__c4tasks.size === 0, null, { timeout: 30000 })
const partial = async () => {
  const before = await count()
  await run()
  await page.waitForFunction(before => window.__masks.count(window.__sid, 'coarse') >= before + 15, before, { timeout: 120000 })
}
const stable = async (ms, message) => {
  const before = await snapshot()
  await page.waitForTimeout(ms)
  ok(JSON.stringify(await snapshot()) === JSON.stringify(before), message)
  await idle()
  ok(await ev(() => window.__c4tasks.size === 0), 'воркер подтвердил завершение всех активных и ожидающих задач')
}
const seed = async (anchor = 30) => ev(anchor => {
  const s = window.__editor.getState(), sub = s.subjects.find(x => x.id === s.cut.subjectId)
  window.__sid = sub.id
  window.__engine.updateSubject(sub.id, { detail: false })
  window.__cutSelect.brushCut(sub.id, anchor, [{ x: .5, y: .4 }], 90, 0, false)
  s.setCut({ tool: 'brush', editing: true })
}, anchor)

try {
  await importFile(page, fixtures().video, 1)
  const clipId = await ev(() => {
    const s = window.__editor.getState()
    s.setProject({ width: 540, height: 960, fps: 30, fpsAuto: false, motionBlur: false, background: 'transparent' })
    return s.clips[0].id
  })
  await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
  await shot('v2-c4-empty')
  section('Действия и общая остановка')
  ok(await page.getByRole('button', { name: 'На новый слой', exact: true }).count() === 1 && await page.getByRole('button', { name: 'Убрать фон', exact: true }).count() === 1 && await page.locator('[data-cut-actions]').count() === 0, 'две кнопки применения, меню эффектов отсутствует')
  await seed()
  // Второй объект ставится в очередь за первым: Стоп должен отменить обе задачи.
  const second = await ev(clipId => {
    const sub = window.__engine.createSubject(clipId, 'tracked')
    window.__engine.updateSubject(sub.id, { detail: false })
    window.__cutSelect.brushCut(sub.id, 30, [{ x: .4, y: .5 }], 60, 0, false)
    window.__editor.getState().setCut({ subjectId: window.__sid })
    return sub.id
  }, clipId)
  await partial()
  await shot('v2-c4-running')
  const zoomVideo = await page.locator('[data-cut-preview]').boundingBox()
  await page.mouse.move(zoomVideo.x + zoomVideo.width / 2, zoomVideo.y + zoomVideo.height / 2)
  await page.keyboard.press('Meta+Equal')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('KeyP')
  ok(Number(await page.locator('[data-cut-viewport]').getAttribute('data-zoom')) === 1.25, 'смена кадра и инструмента сохраняет увеличение видео')
  await page.keyboard.press('Meta+Digit0')
  await page.getByRole('button', { name: 'Стоп', exact: true }).click()
  await stable(3000, 'Стоп: 3 секунды число и байты масок неизменны')
  ok(await ev(() => new Set(window.__c4cancels).size >= 2), 'отменены обе задачи слоя, включая очередь')
  await shot('v2-c4-stopped')
  await ev(id => window.__engine.removeSubject(id), second)

  section('Перезагрузка, совместимость C3 и досчёт')
  const stopped = await snapshot()
  await ev(async () => {
    await window.__persist.flush()
    const root = await navigator.storage.getDirectory(), all = await root.getDirectoryHandle('masks')
    const dir = await all.getDirectoryHandle(window.__sid), h = await dir.getFileHandle('quality.bin', { create: true })
    const writer = await h.createWritable(); await writer.write(new Uint8Array([1, 2, 3, 4])); await writer.close()
    // Формат незаконченной C3 мог сохранять spans и running.
    const autosave = await root.getDirectoryHandle('autosave')
    for (const slot of ['a', 'b']) {
      try {
        const h = await autosave.getFileHandle(`doc-${slot}.json`), doc = JSON.parse(await (await h.getFile()).text())
        const work = doc.work ?? doc.subjectWork
        if (work?.[window.__sid]) { work[window.__sid].spans = [[45, 179]]; work[window.__sid].running = true }
        const w = await h.createWritable(); await w.write(JSON.stringify(doc)); await w.close()
      } catch (e) { if (e.name !== 'NotFoundError') throw e }
    }
  })
  const sid = await ev(() => window.__sid)
  await page.reload()
  await page.waitForFunction(sid => !!window.__engine && window.__editor.getState().subjects.some(s => s.id === sid), sid)
  await ev(sid => { window.__sid = sid }, sid)
  await stable(3000, 'перезагрузка не возобновляет работу, quality.bin не мешает чтению масок')
  ok(JSON.stringify(await snapshot()) === JSON.stringify(stopped), 'после перезагрузки посчитанное до байта сохранено')
  await ev(clipId => window.__edit.openCutout(clipId), clipId)
  await run()
  await page.waitForFunction(() => window.__masks.count(window.__sid, 'coarse') === 180 && window.__editor.getState().runtime[window.__sid].phase === 'idle', null, { timeout: 180000 })
  const completed = await snapshot()
  ok(stopped[0].every(([f, p]) => JSON.stringify(completed[0].find(([k]) => k === f)?.[1]) === JSON.stringify(p)), 'Досчитать сохранило все прежние маски до байта')
  ok(await count() === 180 && (await page.locator('[data-cut-run] button').last().textContent()).trim() === 'Готово', 'досчитаны ровно 180 кадров, кнопка Готово')
  await shot('v2-c4-ready')

  section('Детали краёв и остановка уточнения')
  await ev(() => window.__engine.updateSubject(window.__sid, { detail: true }))
  await page.waitForTimeout(1000)
  ok(await ev(() => window.__c4tasks.size === 0 && window.__masks.count(window.__sid, 'fine') === 0), 'переключатель деталей не запускает расчёт')
  await run()
  await page.waitForFunction(() => window.__masks.count(window.__sid, 'fine') >= 2, null, { timeout: 120000 })
  await page.getByRole('button', { name: 'Стоп', exact: true }).click()
  await stable(3000, 'Стоп во время уточнения сохраняет coarse и fine до байта')
  await ev(() => window.__engine.updateSubject(window.__sid, { detail: false }))

  section('Применить часть во время расчёта')
  // Оставляем исходную правку, удаляем только результаты этого тестового прогона.
  await ev(() => {
    window.__cutSelect.brushCut(window.__sid, 30, [{ x: .5, y: .4 }], 90, 0, false)
    for (let f = 0; f < 180; f++) if (f !== 30) window.__masks.deleteFrame(window.__sid, f)
    window.__masks.touch(); window.__editor.setState(s => ({ maskVersion: s.maskVersion + 1 }))
  })
  await partial()
  await page.getByRole('button', { name: 'На новый слой', exact: true }).click()
  await stable(5000, 'На новый слой останавливает работу: 5 секунд без новых масок')
  const trim = await ev(clipId => {
    const s = window.__editor.getState(), sub = s.subjects.find(x => x.id === window.__sid), c = s.clips.find(x => x.id === sub.clipId), a = s.assets[c.assetId]
    const frames = [...window.__masks.frames(sub.id, 'coarse')].sort((a, b) => a - b)
    return { first: frames[0], last: frames.at(-1), srcIn: c.srcIn, duration: c.duration, start: c.start, expectedStart: a.frameTimes[frames[0]], expectedEnd: a.frameTimes[frames.at(-1) + 1] ?? a.duration, subStart: sub.start, subEnd: sub.end, id: c.id, original: s.clips.find(x => x.id === clipId) }
  }, clipId)
  ok(Math.abs(trim.srcIn - trim.expectedStart) < 1e-6 && Math.abs(trim.start - trim.expectedStart) < 1e-6 && Math.abs(trim.duration - (trim.expectedEnd - trim.expectedStart)) < 1e-6 && trim.subStart === trim.first && trim.subEnd === trim.last && !trim.original.cutout, 'новый слой и объекты обрезаны точно по первому и последнему посчитанным кадрам')
  await shot('v2-c4-new-layer')
  // Дыра внутри выреза: альфа обязана быть нулевой и в общем рендере.
  const alpha = await ev(async id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
    window.__masks.deleteFrame(window.__sid, 35); window.__masks.touch()
    window.__editor.setState({ clips: s.clips.filter(x => x.id === id) })
    const { data } = await window.__frame.framePixels(35)
    let max = 0; for (let i = 3; i < data.length; i += 4) max = Math.max(max, data[i])
    return max
  }, trim.id)
  ok(alpha === 0, `на кадре без маски весь слой прозрачен: alpha=${alpha}`)
  await ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(x => x.id === id)
    s.updateClip(id, { start: 0, srcIn: 0, duration: 6 }); window.__engine.commitClip(id)
  }, trim.id)
  await stable(3000, 'удлинение слоя на таймлайне не запускает новые задачи')
  // Раздела выреза в правой панели нет (2026-12-05): покрытие — в пункте «Изменить вырез…» меню клипа
  await page.locator(`[data-clip="${trim.id}"]`).click({ button: 'right' })
  const editItem = page.getByRole('button', { name: /^Изменить вырез…/ })
  ok(await editItem.textContent().then(t => /\d+ из 180 к/.test(t)), 'меню клипа показывает точное неполное покрытие')
  await editItem.click()
  await page.waitForTimeout(300)
  ok(await ev(() => window.__c4tasks.size === 0), '«Изменить вырез» в меню только открывает окно')
  await partial()
  await page.getByRole('button', { name: 'Убрать фон', exact: true }).click()
  await stable(5000, 'Убрать фон во время расчёта останавливает работу')
  const missingAlpha = await ev(async () => { const { data } = await window.__frame.framePixels(179); let max = 0; for (let i = 3; i < data.length; i += 4) max = Math.max(max, data[i]); return max })
  ok(missingAlpha === 0, 'Убрать фон: непосчитанный кадр прозрачен')

  section('Esc и Отмена')
  for (const cancel of ['escape', 'button']) {
    await ev(id => window.__edit.openCutout(id), trim.id)
    await partial()
    if (cancel === 'escape') {
      await page.keyboard.press('Escape')
      ok(await page.locator('[data-cut-modal]').count() === 1, 'первый Esc останавливает и оставляет окно открытым')
      await page.keyboard.press('Escape')
    } else await page.getByRole('button', { name: 'Отмена', exact: true }).click()
    ok(await page.locator('[data-cut-modal]').count() === 0, `${cancel}: окно закрыто`)
    await stable(3000, `${cancel}: 3 секунды без новых масок`)
  }

  section('Масштаб к курсору, перемещение и кисть на фото')
  // При вписывании 640 px исходника занимают 640 экранных px: ступенька при 8× = 8 px.
  await page.setViewportSize({ width: 1512, height: 812 })
  await ev(() => { window.__editor.setState({ clips: [], subjects: [], selection: [] }); window.__engine.resetEngine() })
  await importFile(page, fixtures().image, 1)
  await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
  await seed(0)
  const rect = await page.locator('[data-cut-preview]').boundingBox()
  const anchor = { x: rect.x + rect.width * .53, y: rect.y + rect.height * .47 }
  await page.mouse.move(anchor.x, anchor.y)
  await page.keyboard.down('Meta'); await page.mouse.wheel(0, -Math.log(8) / .002); await page.keyboard.up('Meta')
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('[data-cut-viewport]').dataset.zoom) - 8) < .001)
  const enlarged = await page.locator('[data-cut-preview]').boundingBox()
  const drift = { x: enlarged.x + enlarged.width * .53 - anchor.x, y: enlarged.y + enlarged.height * .47 - anchor.y }
  ok(Math.abs(drift.x) <= 1 && Math.abs(drift.y) <= 1, `точка при увеличении до 8× остаётся под курсором ±1 px: ${JSON.stringify(drift)}`)
  const beforePan = await snapshot()
  await page.keyboard.down('Space'); await page.mouse.move(anchor.x, anchor.y); await page.mouse.down(); await page.mouse.move(anchor.x + 80, anchor.y + 50, { steps: 4 }); await page.mouse.up(); await page.keyboard.up('Space')
  const moved = await page.locator('[data-cut-preview]').boundingBox()
  ok(Math.abs(moved.x - enlarged.x - 80) <= 1 && Math.abs(moved.y - enlarged.y - 50) <= 1 && JSON.stringify(await snapshot()) === JSON.stringify(beforePan), 'пробел + тащить: точный сдвиг 80×50, маска до байта прежняя')
  await page.keyboard.press('KeyV'); await page.keyboard.press('KeyB')
  ok(await ev(() => window.__cutSelect.useCutSelect.getState().brushMode === 'exact') && Math.abs(Number(await page.locator('[data-cut-viewport]').getAttribute('data-zoom')) - 8) < .001, 'кисть открывается в Точно на готовой маске; инструмент не сбрасывает масштаб')
  // В известных координатах источника, далеко от исходной окружности.
  await ev(() => { window.__cutSelect.useCutSelect.setState({ brushSize: 3, softness: 0 }); window.__editor.getState().setCut({ view: 'matte' }) })
  const p = { x: .53 * 640 + .5, y: .47 * 640 + .5 }
  const beforeBrush = await ev(() => { const sub = window.__editor.getState().subjects[0]; return [...window.__masks.subjectMask(sub, 0)] })
  const image = await page.locator('[data-cut-preview]').boundingBox()
  await page.mouse.click(image.x + p.x / 640 * image.width, image.y + p.y / 640 * image.height)
  const brush = await ev(({ before, p }) => {
    const sub = window.__editor.getState().subjects[0], { w, h } = window.__masks.dims(sub.id), after = window.__masks.subjectMask(sub, 0)
    let wrong = 0, changed = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const inside = Math.hypot((x + .5) * 640 / w - p.x, (y + .5) * 640 / h - p.y) <= 1.5
      if (after[y * w + x] !== (inside ? 255 : before[y * w + x])) wrong++
      if (after[y * w + x] !== before[y * w + x]) changed++
    }
    return { wrong, changed }
  }, { before: beforeBrush, p })
  ok(brush.wrong === 0 && brush.changed > 0, `кисть 3 px при 8× меняет только заданную капсулу: ${JSON.stringify(brush)}`)
  await page.keyboard.press('BracketLeft')
  ok(await ev(() => window.__cutSelect.useCutSelect.getState().brushSize === 2), 'маленькая кисть меняется на 1 px')
  await shot('v2-c4-brush-8x')
  await page.mouse.move(400, 40) // Измеряем границу маски без обводки курсора поверх неё.
  // Читаем настоящую границу растра на скриншоте через Canvas2D в браузере.
  const png = await page.screenshot()
  const sharp = await ev(async ({ bytes, x, y, scale }) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
    const c = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0)
    const row = ctx.getImageData(0, Math.floor(y), bitmap.width, 1).data
    const start = Math.round(x), values = []
    for (let i = Math.max(0, start - 35); i < Math.min(bitmap.width, start + 35); i++) values.push(row[i * 4])
    const runs = []
    for (let i = 1; i < values.length; i++) if (values[i] !== values[i - 1]) runs.push(i)
    return { scale, transitions: runs, values: [...new Set(values)] }
  }, { bytes: [...png], x: image.x + p.x / 640 * image.width, y: image.y + p.y / 640 * image.height + 10, scale: image.width / 640 })
  ok(Math.abs(sharp.scale - 8) <= 1 && sharp.values.every(v => v === 0 || v === 255) && sharp.transitions.length >= 2 && sharp.transitions.slice(1).some((n, i) => Math.abs((n - sharp.transitions[i]) / sharp.scale - Math.round((n - sharp.transitions[i]) / sharp.scale)) <= 1 / sharp.scale), `маска при 8× без промежуточных тонов, ступеньки 8±1 px: ${JSON.stringify(sharp)}`)
  await page.keyboard.press('Meta+Digit0')
  ok(await page.locator('[data-cut-zoom]').textContent().then(t => t.includes('По размеру')) && await ev(() => document.querySelector('[data-cut-viewport]').dataset.zoom === '1' && window.visualViewport.scale === 1), '⌘0 вписывает кадр, масштаб браузера прежний')
  ok(errors.length === 0, `нет ошибок консоли: ${errors.join(' | ')}`)
} catch (error) {
  await shot('v2-c4-failure')
  throw error
} finally { await app.close(); finish() }
