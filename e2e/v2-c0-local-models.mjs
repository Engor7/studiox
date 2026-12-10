// C0: нейросети и шрифты из папки программы. Без интернета и кэша браузера; нет модели — установка на месте;
// повреждённый файл находится и чинится; кадры текста и маски до байта как у прошлого коммита (второй сервер).
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { FIX, finish, importFile, ok, open, OUT, section, TMP } from './lib.mjs'
import { createServer, loadConfigFromFile } from 'vite'
import { modelsPlugin } from '../scripts/models-plugin.ts'
import { MODEL_PACKS, MODEL_PACK_ORDER, packBytes } from '../src/lib/modelFiles.ts'
import { installFile, safePath, sha256 } from '../scripts/models-core.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
// Пропажу, обрезку и испорченный байт проверяем только на копии: настоящие модели пользователя неприкосновенны.
const scratch = fs.mkdtempSync(path.join(TMP, 'c0-models-'))
process.once('exit', () => fs.rmSync(scratch, { recursive: true, force: true }))
const DIR = path.join(scratch, 'public', 'models')
const copies = [...new Set(Object.values(MODEL_PACKS).flatMap(p => p.files.map(f => `public/models/${f.path}`))), 'scripts/models.mjs', 'scripts/models-core.ts', 'src/lib/modelFiles.ts']
for (const relative of copies) {
  const target = path.join(scratch, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(path.join(ROOT, relative), target, fs.constants.COPYFILE_FICLONE)
}
const config = (await loadConfigFromFile({ command: 'serve', mode: 'development' }, path.join(ROOT, 'vite.config.ts'), ROOT, 'warn', undefined, 'runner')).config
const server = await createServer({ ...config, configFile: false, root: ROOT, cacheDir: path.join(scratch, 'vite-cache'),
  plugins: [modelsPlugin({ root: scratch }), ...config.plugins.flat(Infinity).filter(p => p?.name !== 'studiox-models')],
  server: { ...config.server, port: 5178, strictPort: false },
})
await server.listen()
// STUDIOX_BEFORE_URL=http://localhost:5175/ — прошлый коммит (модели из Hugging Face, шрифты из Google Fonts)
// на git worktree: кадры текста и маски сравниваются с ним до байта.
const OLD = process.env.STUDIOX_BEFORE_URL
const NEW = `http://localhost:${server.httpServer.address().port}/`
const VIEW = { width: 1512, height: 1100 }
// S1 добавил 10 файлов распознавания/выравнивания к 20 файлам вырезания.
const FILE_COUNT = 30
const MODNET = MODEL_PACKS.modnet.files[0]
const MODNET_PATH = path.join(DIR, MODNET.path)
const cli = (...args) => spawnSync('node', [path.join(scratch, 'scripts/models.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' })
const originalHash = await sha256(path.join(ROOT, 'public', 'models', MODNET.path))

/** Все запросы не к localhost отклоняются и считаются; запросы моделей и шрифтов записываются. */
async function offline(ctx) {
  const log = { external: [], models: [], fonts: [] }
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (['localhost', '127.0.0.1'].includes(u.hostname)) {
      if (u.pathname.startsWith('/models/')) log.models.push(u.pathname)
      if (u.pathname.startsWith('/fonts/')) log.fonts.push(u.pathname)
      return r.continue()
    }
    log.external.push(u.href)
    return r.abort('internetdisconnected')
  })
  return log
}

/** Вырез на фото и видео. Новый код — настоящие клики; прошлый — те же точки, записанные с этих кликов. */
async function maskRun(page, points) {
  const ev = (fn, arg) => page.evaluate(fn, arg)
  const S = () => ev(() => window.__editor.getState().cut.subjectId)
  const done = (sid, layer, n) =>
    page.waitForFunction(({ sid, layer, n }) => {
      const rt = window.__editor.getState().runtime[sid]
      return rt?.phase === 'error' || (window.__masks.count(sid, layer) >= n && rt?.phase === 'idle')
    }, { sid, layer, n }, { timeout: 400000 })
  const failed = (sid) => ev((sid) => window.__editor.getState().runtime[sid]?.error ?? null, sid)
  const digest = (sid, layer, frames) =>
    ev(async ({ sid, layer, frames }) => {
      const out = []
      for (const f of frames) {
        const p = window.__masks.packed(sid, f, layer)
        out.push(p ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', p))].map((b) => b.toString(16).padStart(2, '0')).join('') : String(p))
      }
      return out
    }, { sid, layer, frames })
  const prompt = async (key, fx, fy) => {
    const sid = await S()
    if (points[key]) await ev(({ sid, p }) => window.__engine.addPoint(sid, 0, p), { sid, p: points[key] })
    else {
      const box = await page.locator('[data-cut-preview]').boundingBox()
      await page.locator('[data-cut-preview]').click({ position: { x: box.width * fx, y: box.height * fy } })
      await page.waitForFunction(sid => window.__editor.getState().subjects.find(s => s.id === sid)?.keyframes[0]?.points.length > 0, sid, { timeout: 120000 })
      points[key] = await ev((sid) => window.__editor.getState().subjects.find((s) => s.id === sid).keyframes[0].points[0], sid)
    }
    return sid
  }
  const openCut = async (id) => {
    await ev((id) => window.__editor.getState().select(id), id)
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
    await page.waitForSelector('[data-cut-preview]')
  }
  const out = {}

  await importFile(page, path.join(FIX, 'm2-portrait.jpg'), 1)
  const photo = await ev(() => window.__editor.getState().clips.at(-1).id)
  await openCut(photo)
  const tracked = await prompt('photo', 0.5, 0.42)
  await page.waitForFunction((sid) => window.__editor.getState().lastPredict?.subjectId === sid || !!window.__editor.getState().subjects.find(s => s.id === sid)?.keyframes[0]?.result || window.__editor.getState().runtime[sid]?.error, tracked, { timeout: 400000 })
  out.photoError = await failed(tracked)
  out.photoCoarse = await digest(tracked, 'coarse', [0])
  await page.getByRole('button', { name: 'Авто', exact: true }).click()
  const auto = await S()
  await done(auto, 'fine', 1)
  out.autoError = await failed(auto)
  out.autoFine = await digest(auto, 'fine', [0])
  // C4: края считаются до применения. В OLD оставлен прежний путь сравнения.
  const modern = await page.locator('[data-cut-run]').count() > 0
  if (modern) {
    await ev(sid => window.__editor.getState().setCut({ subjectId: sid }), tracked)
    await page.locator('[data-cut-run] button').last().click()
  } else await page.getByRole('button', { name: 'Применить — убрать фон', exact: true }).click()
  await done(tracked, 'fine', 1)
  if (modern) await page.getByRole('button', { name: 'Убрать фон', exact: true }).click()
  out.refineError = await failed(tracked)
  out.photoFine = await digest(tracked, 'fine', [0])

  await importFile(page, path.join(FIX, 'test.mp4'), 2)
  const video = await ev(() => {
    const S = window.__editor.getState(), c = S.clips.find((c) => c.kind === 'video')
    S.updateClip(c.id, { start: 0, duration: 0.5 })
    return c.id
  })
  await openCut(video)
  const vs = await prompt('video', 0.5, 0.5)
  await page.waitForFunction((sid) => window.__editor.getState().lastPredict?.subjectId === sid || !!window.__editor.getState().subjects.find(s => s.id === sid)?.keyframes[0]?.result || window.__editor.getState().runtime[sid]?.error, vs, { timeout: 400000 })
  if (modern) await page.locator('[data-cut-run] button').last().click()
  else await page.getByRole('button', { name: 'Прогнать по всему слою', exact: true }).click()
  await done(vs, 'fine', 15)
  out.videoError = await failed(vs)
  const frames = Array.from({ length: 15 }, (_, i) => i)
  out.videoCoarse = await digest(vs, 'coarse', frames)
  out.videoFine = await digest(vs, 'fine', frames)
  await page.getByRole('button', { name: /^(Применить — убрать фон|Убрать фон)$/ }).click()
  return out
}

/** Кадры текста всеми семействами и начертаниями FONTS; заодно какие начертания реально загружены. */
async function fontRun(page) {
  return page.evaluate(async () => {
    const { FONTS } = await import('/src/lib/fonts.ts')
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], subjects: [], selection: [] })
    S.getState().setProject({ width: 1200, height: 1600, fps: 30, quality: 1, background: '#101014', motionBlur: false })
    const faces = FONTS.flatMap((f) => f.weights.flatMap((w) => [false, ...(f.italic ? [true] : [])].map((italic) => ({ family: f.family, weight: w, italic }))))
    const hashes = []
    for (let i = 0; i < faces.length; i += 16) {
      S.setState({ clips: [] })
      faces.slice(i, i + 16).forEach((f, k) => {
        S.getState().addClip(window.__project.newTextClip(S.getState().project, 0, { text: 'Съешь ещё булок · Quick fox 0123 ЁЙ', fontFamily: f.family, fontWeight: f.weight, italic: f.italic, uppercase: false, duration: 1 }, { position: [600, 60 + k * 96, 0], fontSize: 52, textColor: [1, 1, 1, 1] }))
      })
      const { data } = await window.__frame.framePixels(0)
      hashes.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join(''))
    }
    // ASCII рисует символы шрифтом Geist Mono — его файл тоже сравнивается кадром
    S.setState({ clips: [] })
    const shape = window.__project.newShapeClip(S.getState().project, 0, { duration: 1 }, { size: [1200, 1600, 0], fill: [0.8, 0.6, 0.3, 1], radius: 0, strokeWidth: 0 })
    S.getState().addClip(shape)
    window.__effects.addEffect(shape.id, 'ascii')
    const { data: ascii } = await window.__frame.framePixels(0)
    hashes.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', ascii))].map((b) => b.toString(16).padStart(2, '0')).join(''))
    faces.push({ family: 'Geist Mono', weight: 400, italic: false })
    // Загруженное начертание: своя FontFace того же семейства, стиля и веса в статусе loaded
    const loaded = [...document.fonts].filter((f) => f.status === 'loaded')
    const missing = faces.filter((f) => !loaded.some((x) => {
      const [lo, hi = lo] = x.weight.split(' ').map(Number)
      return x.family.replace(/"/g, '') === f.family && x.style === (f.italic ? 'italic' : 'normal') && f.weight >= lo && f.weight <= hi
    }))
    return { faces: faces.length, hashes, missing }
  })
}

const rawGet = (p, headers = {}) =>
  new Promise((done, fail) => {
    const req = http.request({ host: new URL(NEW).hostname, port: new URL(NEW).port || 80, path: p, method: headers.method ?? 'GET', headers }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c)).on('end', () => done({ status: res.statusCode, body }))
    })
    req.on('error', fail)
    if (headers.body) req.write(headers.body)
    req.end()
  })
const post = (body, headers = {}) => rawGet('/api/models/install', { method: 'POST', 'Content-Type': 'application/json', body, ...headers })

const rejects = async (fn, re) => {
  try {
    await fn()
    return false
  } catch (e) {
    return re.test(e.message)
  }
}

const hidden = `${MODNET_PATH}.c0-hidden`
const backup = `${MODNET_PATH}.c0-backup`
/** После пробы возвращаем рабочую копию MODNet. */
const restoreModnet = async () => {
  for (const spare of [hidden, backup]) {
    if (!fs.existsSync(spare)) continue
    if (!fs.existsSync(MODNET_PATH) || (await sha256(MODNET_PATH)) !== MODNET.sha256) fs.renameSync(spare, MODNET_PATH)
    else fs.rmSync(spare)
  }
}

const app = await open({ viewport: VIEW, url: NEW })
const { page, ctx, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
try {
  section('Список моделей и папка')
  const files = MODEL_PACK_ORDER.flatMap((p) => MODEL_PACKS[p].files)
  const ritmRelease = 'https://github.com/supervisely-ecosystem/ritm-interactive-segmentation/releases/download/v0.1/coco_lvis_h18s_itermask.pth'
  ok(files.length === FILE_COUNT && files.every((f) => (/^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\//.test(f.url) || f.path === 'cut-refine/checkpoint.pth' && f.url === ritmRelease && MODEL_PACKS['cut-refine'].source.endsWith('/15f772053c09c797bfa70756ed121aa536f147fa')) && /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 0), `у всех ${FILE_COUNT} файлов закреплённый источник, SHA-256 и размер`)
  ok(MODEL_PACK_ORDER.every((p) => MODEL_PACKS[p].license && MODEL_PACKS[p].purpose && MODEL_PACKS[p].files.every((f) => f.path.startsWith(`${p}/`))), 'у каждой модели лицензия, назначение и файлы в своей папке')
  ok(Math.round(packBytes('ben2') / 1e6) === 219 && Math.round(packBytes('sam2.1-small') / 1e6) === 112 && Math.round(packBytes('modnet') / 1e6) === 26, 'размеры для подписей: BEN2 219, SAM Small 112, MODNet 26 МБ')
  // Сама папка: она может быть и ссылкой на внешний диск, тогда git не смотрит за неё
  const ignored = spawnSync('git', ['check-ignore', '-q', 'public/models'], { cwd: ROOT }).status === 0
  const fontsTracked = spawnSync('git', ['check-ignore', '-q', 'public/fonts/inter/cyrillic.woff2'], { cwd: ROOT }).status === 1
  ok(ignored && fontsTracked, 'public/models/ вне git, public/fonts/ в git')
  const check0 = cli('--check')
  ok(check0.status === 0 && check0.stdout.includes(`Все ${FILE_COUNT} файлов на месте и целы`), `pnpm models --check: всё установлено и сверено (${check0.stdout.trim().split('\n').at(-1)})`)

  section('Без интернета и без кэша браузера')
  const log = await offline(ctx)
  await ev(async () => {
    for (const k of await caches.keys()) await caches.delete(k)
    const c = await caches.open('studiox-models-v1')
    await c.put('/old-model.onnx', new Response(new Uint8Array(1024)))
  })
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await page.waitForTimeout(500)
  ok((await ev(() => caches.keys())).length === 0, 'старый кэш studiox-models-v1 удалён при запуске')
  const points = {}
  const t0 = Date.now()
  const fresh = await maskRun(page, points)
  console.log(`  вырез на фото и видео: ${((Date.now() - t0) / 1000).toFixed(1)} с`)
  ok(!fresh.photoError && !fresh.autoError && !fresh.refineError && !fresh.videoError, `клик, «Главный объект», края и отслеживание без ошибок ${JSON.stringify([fresh.photoError, fresh.autoError, fresh.refineError, fresh.videoError])}`)
  ok(fresh.photoCoarse[0].length === 64 && fresh.autoFine[0].length === 64 && fresh.photoFine[0].length === 64, 'на фото есть маска клика, главного объекта и уточнённых краёв')
  ok(fresh.videoCoarse.every((h) => h.length === 64) && fresh.videoFine.every((h) => h.length === 64), 'на видео все 15 кадров отслежены и уточнены')
  const loadedModels = [...new Set(log.models)].sort()
  const expect = [...MODEL_PACKS['sam2.1-small'].files, ...MODEL_PACKS['sam2.1-select'].files, ...MODEL_PACKS['cut-objects'].files, ...MODEL_PACKS['cut-refine'].files, ...MODEL_PACKS.ben2.files].map((f) => `/models/${f.path}`).sort()
  ok(JSON.stringify(loadedModels) === JSON.stringify(expect), `модели взяты из /models/: ${loadedModels.length} файлов SAM 2.1 Small, выбора объекта и BEN2`)
  ok(log.external.length === 0, `запросов к чужим адресам: ${log.external.length} ${log.external.slice(0, 3).join(' ')}`)
  ok((await ev(() => caches.keys())).length === 0, 'Cache Storage остался пустым: модели не кэшируются')

  // После очистки кэша и перезагрузки — снова из папки, без сети
  await ev(() => window.__persist.flush())
  log.models.length = 0
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await page.waitForTimeout(500)
  await ev(() => window.__editor.getState().select(window.__editor.getState().clips.find((c) => c.kind === 'image').id))
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: /Изменить вырез|Продолжить вырезание|Вырезать объект/ }).first().click()
  await page.waitForSelector('[data-cut-preview]')
  const reSid = await ev(() => window.__editor.getState().subjects.find((s) => s.kind === 'tracked' && window.__editor.getState().clips.find((c) => c.id === s.clipId)?.kind === 'image').id)
  await ev(({ sid, p }) => window.__engine.addPoint(sid, 0, { ...p, x: p.x + 0.01 }), { sid: reSid, p: points.photo })
  await page.waitForFunction((sid) => window.__editor.getState().lastPredict?.subjectId === sid, reSid, { timeout: 120000 })
  ok(log.models.filter((p) => p.startsWith('/models/sam2.1-small/')).length === 6 && log.external.length === 0, 'после перезагрузки SAM снова читается из /models/, интернет не нужен')
  await ev(() => window.__edit.closeCutout())

  section('Нет модели: строка установки вместо ошибки')
  fs.renameSync(MODNET_PATH, hidden)
  const errsBefore = errors.length
  await ev(() => {
    const S = window.__editor
    S.getState().select(S.getState().clips.find((c) => c.kind === 'image').id)
  })
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: /Изменить вырез|Продолжить вырезание|Вырезать объект/ }).first().click()
  await page.waitForSelector('[data-cut-preview]')
  await page.getByRole('button', { name: /^Нейросети:/ }).click()
  await page.getByRole('button', { name: /^MODNet/ }).click()
  const row = page.locator('[data-model-install="modnet"]')
  await row.waitFor()
  ok((await row.getAttribute('data-state')) === 'missing' && /Модель не установлена · 26 МБ/.test(await row.innerText()) && (await row.getByRole('button', { name: 'Установить' }).count()) === 1, `в окне строка «Модель не установлена · 26 МБ» с кнопкой «Установить»: «${(await row.innerText()).replace(/\n/g, ' / ')}»`)
  ok(/не установлена/.test(await page.getByRole('button', { name: /^MODNet/ }).innerText()), 'в выборе сетей у MODNet видно «не установлена»')
  await page.getByRole('button', { name: /^MODNet/ }).screenshot({ path: path.join(OUT, 'v2-c0-missing-card.png') })
  ok((await page.locator('[data-model-install]').count()) === 1, 'строка только у недостающей модели, у установленных SAM и BEN2 её нет')
  await page.getByRole('button', { name: 'Авто', exact: true }).click()
  const autoSid = await ev(() => window.__editor.getState().cut.subjectId)
  await page.waitForFunction((sid) => window.__editor.getState().runtime[sid]?.phase === 'idle', autoSid, { timeout: 30000 })
  await page.waitForTimeout(400)
  const rt = await ev((sid) => window.__editor.getState().runtime[sid], autoSid)
  ok(rt.phase === 'idle' && !rt.error && errors.length === errsBefore && (await row.getAttribute('data-state')) === 'missing', `запуск без модели: ни ошибки объекта, ни ошибки в консоли, строка установки на месте (${JSON.stringify(rt)})`)
  await shot('v2-c0-missing')
  await row.screenshot({ path: path.join(OUT, 'v2-c0-missing-row.png') })
  await row.getByRole('button', { name: 'Установить' }).click()
  await page.waitForFunction(() => document.querySelector('[data-model-install="modnet"]')?.dataset.state === 'installing')
  await page.waitForFunction(() => /[1-9]\d* \/ 26 МБ/.test(document.querySelector('[data-model-install="modnet"]')?.innerText ?? '') || !document.querySelector('[data-model-install="modnet"]'), null, { timeout: 120000 })
  if (await row.count()) await row.screenshot({ path: path.join(OUT, 'v2-c0-installing-row.png') })
  await page.waitForFunction(() => !document.querySelector('[data-model-install="modnet"]'), null, { timeout: 300000 })
  ok(fs.existsSync(MODNET_PATH) && (await sha256(MODNET_PATH)) === MODNET.sha256, '«Установить» положил файл MODNet через обработчик, SHA-256 совпадает со списком')
  ok(!/не установлена/.test(await page.getByRole('button', { name: /^MODNet/ }).innerText()), 'после установки подпись «не установлена» исчезла')
  await restoreModnet()
  await page.locator('[data-cut-run] button').last().click()
  await page.waitForFunction((sid) => window.__masks.count(sid, 'fine') === 1 && window.__editor.getState().runtime[sid]?.phase === 'idle', autoSid, { timeout: 120000 })
  ok(await ev(() => window.__editor.getState().modelLoad.matting?.name === 'MODNet'), 'установленный MODNet сразу работает: «Главный объект» посчитан')
  log.external.length = 0

  section('Обработчик: только модели из списка, только папка моделей')
  for (const [body, why] of [['{"model":"../x"}', 'путь вместо имени'], ['{"model":"nope"}', 'неизвестная модель'], ['{"model":"modnet","url":"https://example.com/x.onnx"}', 'свой адрес'], ['{"path":"../../evil.onnx"}', 'свой путь']]) {
    const r = await post(body)
    ok(r.status === 400 && /нет в списке/.test(r.body), `установка отклоняет ${why}: ${r.status} ${r.body}`)
  }
  const foreign = await post('{"model":"modnet"}', { Origin: 'https://evil.example' })
  ok(foreign.status === 403, `чужой сайт не может запустить установку: ${foreign.status}`)
  for (const p of ['/models/../package.json', '/models/%2e%2e/package.json', '/models/modnet/../../vite.config.ts']) {
    const r = await rawGet(p)
    ok(r.status === 400 && !r.body.includes('defineConfig') && !r.body.includes('"scripts"'), `${p} → ${r.status}, файл вне папки не отдан`)
  }
  ok((await rawGet('/models/modnet/none.onnx')).status === 404, 'нет файла — 404, а не index.html')
  ok(await rejects(() => installFile(DIR, { path: '../outside.bin', url: 'https://example.com/x', size: 1, sha256: '0'.repeat(64) }), /нет в списке/), 'установщик не принимает путь вне папки')
  ok(await rejects(() => installFile(DIR, { ...MODNET, url: 'https://example.com/model.onnx' }), /нет в списке/), 'установщик не принимает адрес не из списка, даже на известный путь')
  ok(await rejects(() => safePath(DIR, '../package.json'), /Недопустимый путь/), 'путь с .. отклоняется')
  // Нет интернета у самой установки: понятная ошибка, установленный файл не тронут
  const realFetch = globalThis.fetch
  globalThis.fetch = () => Promise.reject(new TypeError('fetch failed'))
  try {
    fs.renameSync(MODNET_PATH, hidden)
    ok(await rejects(() => installFile(DIR, MODNET), /^Нет связи с Hugging Face — modnet\/model\.onnx не скачан/), 'без интернета установка говорит понятно, что не так')
  } finally {
    globalThis.fetch = realFetch
    await restoreModnet()
  }
  ok((await sha256(MODNET_PATH)) === MODNET.sha256 && !fs.existsSync(`${MODNET_PATH}.part`), 'неудачная установка ничего не испортила')
  const link = path.join(DIR, '_c0-link')
  if (fs.lstatSync(link, { throwIfNoEntry: false })) fs.unlinkSync(link)
  fs.symlinkSync(os.tmpdir(), link)
  try {
    ok(await rejects(() => safePath(DIR, '_c0-link/x.onnx'), /Символические/), 'символическая ссылка внутри папки моделей отклоняется')
    ok((await rawGet('/models/_c0-link/x.onnx')).status === 400, 'и при чтении через dev-сервер')
  } finally {
    fs.unlinkSync(link)
  }

  section('Повреждённый файл')
  fs.copyFileSync(MODNET_PATH, backup)
  fs.truncateSync(MODNET_PATH, 12_000_000)
  // Ответ состояния закрыт: строку должен поднять сам воркер, сверив размер при загрузке
  await page.route('**/api/models/state', (r) => r.abort())
  // Воркер держит загруженную сеть: сначала считает BEN2, тогда MODNet читается с диска заново
  const recompute = async () => {
    await page.locator(`[data-cut-object="${autoSid}"] [title="Дополнительно"]`).click()
    await page.getByRole('button', { name: 'Пересчитать всё' }).click()
    await page.waitForFunction((sid) => window.__editor.getState().runtime[sid]?.phase === 'idle', autoSid, { timeout: 60000 })
  }
  await page.getByRole('button', { name: /^BEN2/ }).click()
  await recompute()
  await page.getByRole('button', { name: /^MODNet/ }).click()
  await page.locator(`[data-cut-object="${autoSid}"] [title="Дополнительно"]`).click()
  await page.getByRole('button', { name: 'Пересчитать всё' }).click()
  await page.waitForFunction(() => document.querySelector('[data-model-install="modnet"]')?.dataset.state === 'corrupt', null, { timeout: 30000 })
  const bad = page.locator('[data-model-install="modnet"]')
  ok(/Файл модели повреждён · 26 МБ/.test(await bad.innerText()) && (await bad.getByRole('button', { name: 'Переустановить' }).count()) === 1 && errors.length === errsBefore, `обрезанный файл: воркер сверил размер, в окне «Файл модели повреждён» с «Переустановить», консоль чистая`)
  await bad.screenshot({ path: path.join(OUT, 'v2-c0-corrupt-row.png') })
  await page.unroute('**/api/models/state')
  const found = cli('--check')
  ok(found.status === 1 && found.stdout.includes('✗ modnet/model.onnx — размер 12,0 МБ вместо 25,9 МБ') && found.stdout.includes(`Не в порядке: 1 из ${FILE_COUNT}`), `pnpm models --check находит обрезанный файл: «${found.stdout.split('\n').find((l) => l.startsWith('✗'))}»`)
  const fixed = cli('modnet')
  ok(fixed.status === 0 && fixed.stdout.includes('докачано с 12,0 МБ') && (await sha256(MODNET_PATH)) === MODNET.sha256, `pnpm models чинит докачкой с места обрыва: «${fixed.stdout.split('\n').find((l) => l.startsWith('✓ modnet'))}»`)
  ok(cli('--check').status === 0, 'после починки --check чистый')

  fs.truncateSync(MODNET_PATH, 5_000_000)
  await ev(() => window.__edit.closeCutout())
  await page.getByRole('button', { name: /Изменить вырез|Продолжить вырезание|Вырезать объект/ }).first().click()
  await page.getByRole('button', { name: /^Нейросети:/ }).click()
  await page.waitForSelector('[data-model-install="modnet"][data-state="corrupt"]')
  await page.locator('[data-model-install="modnet"]').getByRole('button', { name: 'Переустановить' }).click()
  await page.waitForFunction(() => !document.querySelector('[data-model-install="modnet"]'), null, { timeout: 300000 })
  ok((await sha256(MODNET_PATH)) === MODNET.sha256, '«Переустановить» в окне тоже чинит файл')

  const fd = fs.openSync(MODNET_PATH, 'r+')
  fs.writeSync(fd, Buffer.from([0x5a]), 0, 1, 1_000_000)
  fs.closeSync(fd)
  const flipped = cli('--check')
  ok(flipped.status === 1 && flipped.stdout.includes('✗ modnet/model.onnx — SHA-256 не совпадает'), 'файл того же размера с испорченным байтом находит только SHA-256 (--check)')
  const refetch = cli('modnet')
  ok(refetch.status === 0 && (await sha256(MODNET_PATH)) === MODNET.sha256 && !refetch.stdout.includes('докачано'), 'pnpm models качает его заново целиком')
  const t2 = Date.now()
  const again = cli()
  ok(again.status === 0 && again.stdout.includes(`Все ${FILE_COUNT} файлов на месте, ничего не скачано`) && !again.stdout.includes('↓') && Date.now() - t2 < 10000, `повторный запуск ничего не качает (${Date.now() - t2} мс)`)
  ok(!fs.existsSync(`${MODNET_PATH}.part`), 'временных .part не осталось')

  await ev(() => window.__edit.closeCutout())

  section('Шрифты без интернета')
  const fontsNew = await fontRun(page)
  const families = new Set(log.fonts.filter((p) => /\.(woff2|ttf)$/.test(p)).map((p) => p.split('/')[2]))
  // 41 встроенное семейство (14 первых и 27 добавленных 2026-12-10): 293 начертания и Geist Mono у ASCII
  ok(fontsNew.faces === 294 && fontsNew.missing.length === 0, `все 293 начертания FONTS и Geist Mono у ASCII загружены из своих файлов, не запасной шрифт: ${JSON.stringify(fontsNew.missing.slice(0, 3))}`)
  ok(families.size === 42 && log.fonts.every((p) => /^\/fonts\/[a-z0-9-]+\/[a-z0-9-]+\.(woff2|ttf)$|^\/fonts\/fonts\.css$/.test(p)), `файлы всех 42 семейств — из /fonts/: ${families.size}`)
  ok(log.external.length === 0, 'Google Fonts не запрашивается')
  await page.screenshot({ path: path.join(OUT, 'v2-c0-fonts.png') })

  section('Прошлый коммит: те же кадры текста и маски до байта')
  if (!OLD) console.log('  Сравнение с прошлым коммитом: задать STUDIOX_BEFORE_URL=http://localhost:5175/')
  else {
  const old = await open({ viewport: VIEW, url: OLD })
  const oldUsesNet = (await old.page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => l.href))).some((h) => h.includes('fonts.googleapis.com'))
  ok(oldUsesNet, 'второй сервер — прошлый код: шрифты из Google Fonts, модели из Hugging Face')
  const fontsOld = await fontRun(old.page)
  ok(fontsOld.missing.length === 0 && fontsOld.hashes.length === fontsNew.hashes.length, 'у прошлого кода все начертания загружены из Google Fonts')
  const diffFonts = fontsNew.hashes.map((h, i) => (h === fontsOld.hashes[i] ? null : i)).filter((i) => i !== null)
  ok(diffFonts.length === 0, `кадры текста всеми 64 начертаниями и кадр ASCII совпали до байта (${fontsNew.hashes.length} кадров): расходятся ${JSON.stringify(diffFonts)}`)
  await old.page.evaluate(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [] })
    S.getState().setProject({ width: 1080, height: 1920 })
  })
  const t1 = Date.now()
  const before = await maskRun(old.page, points)
  console.log(`  прошлый код (с загрузкой из сети): ${((Date.now() - t1) / 1000).toFixed(1)} с`)
  for (const k of ['photoCoarse', 'autoFine', 'photoFine', 'videoCoarse', 'videoFine']) {
    const diff = fresh[k].map((h, i) => (h === before[k][i] ? null : i)).filter((i) => i !== null)
    ok(diff.length === 0 && fresh[k].length === before[k].length, `${k}: маски до байта как у прошлого коммита (${fresh[k].length} кадр.): расходятся ${JSON.stringify(diff)}`)
  }
  ok(old.errors.length === 0, `прошлый код без ошибок в консоли: ${old.errors.slice(0, 2).join(' | ')}`)
  await old.close()
  }

  ok(log.external.length === 0, 'за всю проверку страница не обратилась к чужим адресам')
  ok((await sha256(path.join(ROOT, 'public', 'models', MODNET.path))) === originalHash, 'настоящий MODNet пользователя не изменён: все повреждения и установка были на временной копии')
  ok(errors.length === 0, `нет ошибок в консоли: ${errors.slice(0, 3).join(' | ')}`)
} finally {
  await restoreModnet()
  await app.close()
  await server.close()
}
finish()
