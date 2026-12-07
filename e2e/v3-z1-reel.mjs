/// Z1: 30-секундный вертикальный ролик, главные действия — через интерфейс.
/// Исходники и размещение сцен готовятся хуками; черновик, кольцо, трек, счётчик, подача модели и перо — мышью.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { FIX, ok, section, smoke } from './smoke.mjs'
import { exportTo, exportFrame, hookPng, OUT, psnrOf, TMP } from './lib.mjs'

// Настоящие портретные кадры и настоящая русская речь; звуковые границы остаются из исходной записи.
const story = path.join(TMP, 'z1-story.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-stream_loop', '-1', '-i', path.join(FIX, 'm2-portrait.mp4'), '-i', path.join(FIX, 'speech/long-ru.mp4'), '-map', '0:v:0', '-map', '1:a:0', '-shortest', '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920', '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', story])
process.once('exit', () => fs.rmSync(story, { force: true }))

await smoke(async h => {
  const { page } = h
  /** «Движение по пути» под трансформом свёрнуто, пока слой не движется по линии: раскрыть, как пользователь */
  const openPath = async () => {
    const b = page.locator(':is([data-disclosure="Движение по пути"], [data-disclosure="Движение всего слоя"]) > button').first()
    if (await b.count() && await b.getAttribute('aria-expanded') !== 'true') { await b.click(); await h.wait(80) }
  }
  const seek = async frame => {
    const input = page.locator('input[title^="Перейти к моменту"]')
    await input.fill(`${frame}к`)
    await input.press('Enter')
  }
  const number = async (selector, value, axis = 0) => {
    const row = page.locator(selector).first()
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').first().fill(String(value))
    await row.locator('input').first().press('Enter')
  }
  const prop = (name, value, axis = 0) => number(`:is(aside, [data-effects-panel]) [data-prop="${name}"]`, value, axis)
  const menu = async name => {
    await page.getByRole('button', { name: 'Меню', exact: true }).click()
    await page.getByText(name, { exact: true }).click()
  }
  const tool = async name => {
    await page.locator('[data-line-button]').click({ button: 'right' })
    await page.locator(`[data-line-tool="${name}"]`).click()
  }

  await h.reset([1080, 1920])
  const bg = await h.photo()
  await h.patch(bg, { duration: 30 })
  await h.set(bg, 'opacity', 0.12)
  await h.set(bg, 'scale', [3.2, 3.2, 1])
  await seek(0)

  section('Речь: паузы, монтаж по тексту, применение')
  const speech = await h.media(story)
  await h.select(speech)
  await page.locator('[data-speech-tool]').click(); await page.locator('[data-auto-pauses]').click()
  await page.waitForFunction(() => window.__autoEdit.usePauseEditor.getState().phase !== 'running', null, { timeout: 90000 })
  await page.locator('[data-pause-min] input').focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
  await page.locator('[data-pause-min] input').blur()
  const pauseCount = await h.ev(() => window.__autoEdit.usePauseEditor.getState().cuts.filter(c => c.on).length)
  await page.locator('[data-pauses-close]').click()
  await page.locator('[data-speech-tool]').click(); await page.locator('[data-text-edit]').click()
  await page.waitForFunction(() => {
    const s = window.__autoEdit.usePauseEditor.getState()
    return s.words?.length && s.phase !== 'running'
  }, null, { timeout: 120000 })
  const first = page.locator('[data-rough-text] [data-w]').first(), second = page.locator('[data-rough-text] [data-w]').nth(1)
  const removed = `${await first.innerText()} ${await second.innerText()}`
  const a = await first.boundingBox(), b = await second.boundingBox()
  await page.mouse.move(a.x + 3, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width - 3, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.keyboard.press('Delete')
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  ok(pauseCount > 0 && !(await page.locator('[data-pauses-panel]').count()), `черновик применён: пауз ${pauseCount}, вычеркнуто «${removed}»`)
  // Восемь секунд речи: разрез и удаление хвоста через обычные действия монтажёра.
  await seek(240)
  const across = await h.ev(() => window.__editor.getState().clips.filter(c => c.kind === 'video' && c.start < 8 && c.start + c.duration > 8).map(c => c.id))
  if (across.length) { await h.select(across); await page.keyboard.press('Meta+KeyB') }
  const tails = await h.ev(() => window.__editor.getState().clips.filter(c => c.kind === 'video' && c.start >= 8 - 1e-6).map(c => c.id))
  if (tails.length) { await h.select(tails); await page.keyboard.press('Backspace') }
  const joins = await h.ev(() => window.__editor.getState().clips.filter(c => c.kind === 'video' && c.start > 0 && c.start < 8).map(c => c.start))
  await h.text('ИСТОРИЯ НАЧИНАЕТСЯ С КАДРА', { fontSize: 48, position: [540, 1460, 0] }, { duration: 8, start: 0, fontWeight: 600 })

  section('Кольцо вокруг вырезанного человека')
  await seek(240)
  const dancer = await h.media(path.join(FIX, 'c3/dance-twirl/video-709.mp4'))
  await h.patch(dancer, { start: 8, duration: 4, muted: true })
  await h.set(dancer, 'scale', [1.45, 1.45, 1])
  await h.select(dancer)
  await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
  await page.getByTitle('Автоматически вырезать главный объект', { exact: true }).click()
  await page.waitForFunction(() => {
    const s = window.__editor.getState(), sub = s.subjects.find(x => x.kind === 'auto')
    if (s.runtime[sub?.id]?.phase === 'error') throw new Error(s.runtime[sub.id].error)
    return sub && s.runtime[sub.id]?.phase === 'idle' && window.__masks.count(sub.id, 'fine') === sub.end - sub.start + 1
  }, null, { timeout: 240000 })
  await page.getByRole('button', { name: 'На новый слой', exact: true }).click()
  const ring = await h.text('• В ДВИЖЕНИИ • В ДВИЖЕНИИ ', { fontSize: 64, position: [540, 900, 0] }, { start: 8, duration: 4, fontWeight: 600 })
  await h.select(ring)
  await page.locator('[data-text-path-kind]').selectOption('ring')
  await prop('tpRadius', 330)
  ok((await h.clip(ring)).textPath === 'ring', 'текст стал пространственным кольцом')
  await h.shot('v3-z1-ring-panel')
  await h.text('ПРОСТРАНСТВО В КАДРЕ', { fontSize: 58, position: [540, 400, 0] }, { start: 8, duration: 4, fontWeight: 600 })
  await h.text('ТЕКСТ ОБХОДИТ СИЛУЭТ', { fontSize: 38, position: [540, 1500, 0] }, { start: 8, duration: 4, fontWeight: 500 })

  section('Трекинг, камера за объектом, подпись за точкой')
  await seek(360)
  const car = await h.media(path.join(FIX, 'c2-car.mp4'))
  await h.patch(car, { start: 12, duration: 4, muted: true })
  await h.select(car)
  await page.locator('[data-track-point]').first().click()
  const top = (1920 - 1080 * 480 / 854) / 2 / 1920, height = 1080 * 480 / 854 / 1920
  await h.drag([0.5, 0.5], [0.715, top + 0.3 * height])
  await page.locator('[data-track-run="all"]').click()
  await page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout: 30000 })
  await page.locator('[data-reframe-toggle] [role=switch]').click()
  const label = await h.text('ДЕРЖИМ В ФОКУСЕ', { fontSize: 42, position: [540, 1430, 0] }, { start: 12, duration: 4, fontWeight: 600 })
  await h.select(label)
  const trackId = (await h.clip(car)).tracks[0].id
  const following = page.locator('[data-follow-select]')
  const target = await following.locator('option', { hasText: 'Точка 1' }).first().getAttribute('value')
  await following.selectOption(target)
  ok(!!(await h.clip(car)).reframe && !!(await h.clip(label)).follow, 'камера и подпись следуют за одной точкой')

  section('Счётчик «Поток»')
  await seek(480)
  const counter = await h.text('12 500', { fontSize: 160, position: [540, 870, 0] }, { start: 16, duration: 4, fontWeight: 600 })
  await h.select(counter)
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await page.getByText('Счётчик', { exact: true }).last().click()
  await number('[data-counter-from]', 980)
  await number('[data-counter-to]', 12500)
  await number('[data-counter-duration]', 2)
  await page.locator('[data-counter-looks-open]').click()
  await page.locator('[data-counter-looks-group] button', { hasText: 'Сразу к цели' }).click()
  await page.locator('[data-counter-look="flow"]').click()
  await h.text('НОВЫХ ВОЗМОЖНОСТЕЙ ДЛЯ ИСТОРИЙ', { fontSize: 35, position: [540, 1120, 0] }, { start: 16, duration: 4, fontWeight: 500 })
  ok((await h.clip(counter)).counter.mode === 'flow', 'выбран «Поток», переход 980 → 12 500 за 2 с')

  section('Настоящая модель: «Витрина»')
  await seek(600)
  const model = await h.media(path.join(FIX, 'models/DamagedHelmet.glb'))
  await h.patch(model, { start: 20, duration: 5 })
  await h.select(model)
  await page.locator('[data-model-show="showcase"]').click()
  await h.text('ОБЪЁМ. СВЕТ. ДВИЖЕНИЕ.', { fontSize: 42, position: [540, 1400, 0] }, { start: 20, duration: 5, fontWeight: 600 })
  ok((await h.clip(model)).floor, '«Витрина» включила пол и вращение модели')

  section('Своя фигура пером и объект по линии')
  await seek(750)
  await tool('pen')
  for (const p of [[0.16, 0.4], [0.84, 0.4], [0.79, 0.58], [0.21, 0.58]]) await h.clickAt(...p)
  await page.locator('[data-line-overlay="pen"] [data-path-point="0"]').click()
  const plate = await h.ev(() => window.__editor.getState().selection[0])
  await h.patch(plate, { duration: 5 })
  await page.locator('[data-paint-row="fill"] [data-color-trigger]').click()
  await page.locator('[data-color-input]').fill('4263EB')
  await page.locator('[data-color-input]').press('Enter')
  await page.keyboard.press('Escape')
  await prop('strokeWidth', 0)
  await h.text('СОБРАНО В STUDIO X', { fontSize: 52, position: [540, 940, 0] }, { start: 25, duration: 5, fontWeight: 600 })
  await tool('pen')
  await h.drag([0.15, 0.72], [0.3, 0.6])
  await h.drag([0.85, 0.72], [0.85, 0.84])
  await page.keyboard.press('Enter')
  const route = await h.ev(() => window.__editor.getState().selection[0])
  await h.patch(route, { duration: 5 })
  const dot = await h.shape([1, 0.75, 0.2, 1], [60, 60])
  await h.patch(dot, { start: 25, duration: 5 })
  await h.select(dot)
  await openPath(); await page.locator('[data-motion-line]').selectOption(route)
  ok((await h.clip(plate)).fillOn && (await h.clip(dot)).followPath?.onLine, 'замкнутое перо с заливкой и объект на своей кривой')
  ok(await h.ev(() => Math.abs(window.__project.projectDuration(window.__editor.getState().clips) - 30) < 1e-6), 'ролик длится ровно 30 с')
  await h.select([])
  await h.strip('v3-z1-reel', Array.from({ length: 24 }, (_, i) => Math.round(i * 899 / 23)), { cols: 8, width: 216 })

  section('Экспорт всего ролика и звук стыков')
  const frames = [60, 150, 225, 255, 300, 345, 390, 450, 510, 585, 660, 840]
  const movie = await exportTo(page, 'v3-z1-reel')
  for (const n of frames) {
    const preview = path.join(OUT, `v3-z1-preview-${n}.png`), exported = path.join(OUT, `v3-z1-export-${n}.png`)
    await hookPng(page, n, preview)
    exportFrame(movie, n, exported)
    const psnr = psnrOf(preview, exported)
    ok(psnr >= 34, `кадр ${n}: превью / экспорт ${psnr.toFixed(2)} дБ ≥ 34`)
  }
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', movie, '-f', 'f32le', '-ac', '1', '-ar', '48000', 'pipe:1'], { maxBuffer: 32 * 1024 * 1024 })
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
  const jump = (a, b) => {
    let max = 0
    for (let i = Math.max(1, Math.round(a * 48000)); i < Math.min(samples.length, b * 48000); i++) max = Math.max(max, Math.abs(samples[i] - samples[i - 1]))
    return max
  }
  const worst = Math.max(...joins.map(t => jump(t - 0.01, t + 0.01) / Math.max(0.001, jump(t - 0.25, t - 0.03), jump(t + 0.03, t + 0.25))))
  ok(joins.length > 0 && worst <= 1, `звук на ${joins.length} стыках: скачок / речь рядом ${worst.toFixed(3)} ≤ 1`)

  section('Сохранить в папку, закрыть, открыть: все сцены прежние')
  const hashes = () => h.ev(async frames => {
    const result = []
    for (const n of frames) {
      const { data } = await window.__frame.framePixels(n)
      result.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(','))
    }
    return result
  }, frames)
  const before = await hashes()
  const picker = () => { window.showDirectoryPicker = async () => {
    const root = await navigator.storage.getDirectory()
    return window.__zFolder = await root.getDirectoryHandle('Z1 — сквозной ролик', { create: true })
  } }
  await page.context().addInitScript(picker)
  await h.ev(picker)
  await menu('Сохранить как…')
  await page.waitForFunction(() => !!window.__editor.getState().projectFolder && !window.__editor.getState().saving, null, { timeout: 30000 })
  await menu('Новый')
  await page.waitForFunction(() => window.__editor?.getState().clips.length === 0 && !!window.__folder)
  await menu('Открыть…')
  await page.waitForFunction(() => window.__editor.getState().clips.length > 0 && !window.__editor.getState().opening, null, { timeout: 30000 })
  const after = await hashes()
  ok(before.every((v, i) => v === after[i]), `все ${frames.length} кадров после открытия проекта совпали до байта`)
  await h.shot('v3-z1-project-panel')
  const files = await h.ev(async () => {
    const out = []
    const walk = async (dir, prefix = '') => {
      for await (const [name, item] of dir.entries()) {
        if (item.kind === 'directory') { await walk(item, prefix + name + '/'); continue }
        const bytes = new Uint8Array(await (await item.getFile()).arrayBuffer())
        let bin = ''
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        out.push([prefix + name, btoa(bin)])
      }
    }
    await walk(window.__zFolder)
    return out
  })
  for (const [name, data] of files) {
    const target = path.join(OUT, 'v3-z1-project', name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, Buffer.from(data, 'base64'))
  }
})
