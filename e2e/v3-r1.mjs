/// R1: кэш кадров холста как зелёная полоса в AE. Зелёным становится просмотренное: проигранный кусок сплошной (пропуски
/// догоняются после остановки), сама вперёд полоса не считает. Повтор и проигрывание по готовому — без рендера, и со смазом тоже;
/// кадр из кэша равен рендеру; правка гасит только окно слоя и сама не досчитывается; видео — точными кадрами;
/// «Пламя» на появлении текста после прыжка равно кадру подряд.
import path from 'node:path'
import { FIX, importFile } from './lib.mjs'
import { ok, section, smoke } from './smoke.mjs'

const FLAME = { amount: 1, count: 250, shape: 3, size: 2.5, colorMode: 2, color: [1, 0.85, 0.35, 1], color2: [1, 0.15, 0.05, 1], glow: 1, flow: 260, turb: 0.8, swirl: 50, life: 0.8, still: 0.6, source: 1, gain: 1.3 }

await smoke(async h => {
  const { page } = h
  const canvas = page.locator('[data-stage-window] canvas').first()
  const fps = () => h.ev(() => window.__editor.getState().project.fps)
  const seek = async frame => {
    const ruler = page.locator('[data-timeline-ruler]')
    const b = await ruler.boundingBox()
    const pps = Number(await ruler.getAttribute('data-timeline-ruler'))
    await page.mouse.click(b.x + 10 + (frame + 0.5) / await fps() * pps, b.y + b.height / 2)
    const at = await h.ev(() => Math.round(window.__editor.getState().time * window.__editor.getState().project.fps))
    if (at !== frame) throw new Error(`клик по линейке: ожидался кадр ${frame}, получен ${at}`)
  }
  /** Отрезки зелёной полосы, как их видно на линейке */
  const ranges = () => h.ev(() => [...document.querySelectorAll('[data-cached-start]')].map(e => [Number(e.dataset.cachedStart), Number(e.dataset.cachedEnd)]))
  const cached = n => h.ev(n => [...window.__comp.cachedFrames].includes(n), n)
  /** Полоса одним сплошным отрезком покрывает [a, b) */
  const solid = (a, b, timeout = 60000) => page.waitForFunction(([a, b]) => {
    const r = [...document.querySelectorAll('[data-cached-start]')].map(e => [Number(e.dataset.cachedStart), Number(e.dataset.cachedEnd)])
    return r.some(([x, y]) => x <= a && b <= y)
  }, [a, b], { timeout })
  const total = () => h.ev(() => Math.ceil(window.__project.projectDuration(window.__editor.getState().clips) * window.__editor.getState().project.fps - 1e-6))
  const screenshot = async () => { await h.wait(120); return canvas.screenshot() }
  const maxDiff = (a, b) => h.ev(async ([a, b]) => {
    const load = async s => { const img = new Image(); img.src = 'data:image/png;base64,' + s; await img.decode(); const c = new OffscreenCanvas(img.width, img.height); const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data }
    const A = await load(a), B = await load(b)
    let max = 0
    for (let i = 0; i < A.length; i++) max = Math.max(max, Math.abs(A[i] - B[i]))
    return max
  }, [a.toString('base64'), b.toString('base64')])

  const playBtn = page.locator('button[title="Пробел"]')
  const now = () => h.ev(() => Math.round(window.__editor.getState().time * window.__editor.getState().project.fps))
  /** Пробел, смотрим до кадра frame, пробел. Вернёт кадр остановки */
  const playUntil = async frame => {
    await playBtn.click()
    await page.waitForFunction(f => !window.__editor.getState().playing || window.__editor.getState().time * window.__editor.getState().project.fps >= f, frame, { timeout: 60000 })
    if (await h.ev(() => window.__editor.getState().playing)) await playBtn.click()
    return now()
  }

  section('Полоса — просмотренное: проиграл — зелёное, правка гасит только окно слоя и сама не досчитывается')
  await h.reset([1080, 1350])
  await h.photo()
  const title = await h.text('Маяк', { position: [540, 600, 0], fontSize: 200 }, { duration: 1 })
  const n = await total()
  await seek(0)
  await h.wait(1500)
  ok(JSON.stringify(await ranges()) === '[[0,1]]', `сама вперёд полоса не считает: ${JSON.stringify(await ranges())}`)
  await seek(0)
  const end = await playUntil(n - 6)
  await solid(0, end + 1)
  ok((await ranges()).length === 1, `проигранное 0–${end} зелёное сплошняком: ${JSON.stringify(await ranges())}`)
  const played = JSON.stringify(await ranges())
  await seek(12)
  const original = await screenshot()
  for (const f of [100, 3, 70, 40]) { await seek(f); await h.wait(250) }
  ok(JSON.stringify(await ranges()) === played, `перемотка туда-сюда полосу не стирает и не дорисовывает: ${JSON.stringify(await ranges())}`)
  await seek(65)
  const untouched = await screenshot()
  const before = await h.ev(() => ({ ...window.__comp.stats }))
  await seek(12)
  const again = await screenshot()
  const after = await h.ev(() => ({ ...window.__comp.stats }))
  ok(after.frames === before.frames && after.cacheHits > before.cacheHits, `повтор по готовому — без рендера: рендеров ${after.frames - before.frames}, из кэша ${after.cacheHits - before.cacheHits}`)
  ok(original.equals(again), 'кадр из кэша совпал с первым показом до байта')
  await h.ev(() => { window.__comp.clearPreviewFrames(); window.__editor.setState({ selection: [...window.__editor.getState().selection] }) })
  await page.waitForFunction(() => [...window.__comp.cachedFrames].includes(12))
  ok(original.equals(await screenshot()), 'кадр из кэша равен свежему рендеру до байта')
  await solid(0, end + 1)

  await h.select(title)
  await h.drag([0.5, 0.445], [0.62, 0.3])
  await h.wait(1500)
  const left = await h.ev(() => [...window.__comp.cachedFrames])
  const kept = Array.from({ length: end + 1 - 32 }, (_, i) => i + 32)
  ok(left.filter(f => f <= 31).every(f => f === 12) && kept.every(f => left.includes(f)),
    `правка текста погасила только его окно 0–31 и сама его не пересчитала (зелёный только кадр 12 под плейхедом), 32–${end} целы: в кэше ${left.length}`)
  await seek(0)
  await playUntil(40)
  await solid(0, end + 1)
  ok(!original.equals(await (async () => { await seek(12); return screenshot() })()), 'проиграл снова — окно слоя зелёное, на холсте новый кадр')
  await seek(65)
  ok(untouched.equals(await screenshot()), 'кадр вне слоя не пересчитан и совпал до байта')
  await h.shot('v3-r1-cache')

  await h.ev(() => window.__editor.getState().setProject({ motionBlur: true }))
  await seek(0)
  await playUntil(60)
  await solid(0, 50)
  await seek(0)
  const b0 = await h.ev(() => ({ ...window.__comp.stats }))
  await playUntil(45)
  const b1 = await h.ev(() => ({ ...window.__comp.stats }))
  ok(b1.frames - b0.frames <= 3 && b1.cacheHits - b0.cacheHits >= 30, `со смазом движения проигрывание по зелёному без рендера: рендеров ${b1.frames - b0.frames}, из кэша ${b1.cacheHits - b0.cacheHits}`)

  section('Видео: в полосе точные кадры файла, проигрывание по готовому без рендера')
  await h.reset([1080, 1920])
  await importFile(page, path.join(FIX, 'a4b-flower.mp4'), 1)
  await seek(0)
  const vend = await playUntil(80)
  await solid(0, vend + 1)
  await seek(45)
  const fromCache = await screenshot()
  await h.ev(() => { window.__comp.clearPreviewFrames(); window.__editor.setState({ selection: [...window.__editor.getState().selection] }) })
  await page.waitForFunction(() => [...window.__comp.cachedFrames].includes(45))
  const fresh = await screenshot()
  const d = await maxDiff(fromCache, fresh)
  ok(d <= 3, `кадр видео из кэша совпал со свежим кадром <video> (разница до ${d}/255)`)
  await solid(0, vend + 1)
  await seek(0)
  const s0 = await h.ev(() => ({ ...window.__comp.stats }))
  await playUntil(60)
  const s1 = await h.ev(() => ({ ...window.__comp.stats }))
  ok(s1.cacheHits - s0.cacheHits >= 40 && s1.frames - s0.frames <= 3, `проигрывание по готовому: из кэша ${s1.cacheHits - s0.cacheHits}, рендеров ${s1.frames - s0.frames}`)

  section('«Пламя» на появлении текста: прыжок с догоном равен кадрам подряд')
  await h.reset([1080, 1350])
  await h.photo()
  const flame = await h.text('ПЛАМЯ', { position: [540, 700, 0], fontSize: 220 }, { duration: 3 })
  await h.ev(id => window.__commands.runCommand('clip_animate', { id, edge: 'enter', preset: 'text-rise', duration: 1 }), flame)
  await h.fx(flame, 'aura', FLAME)
  await seek(24)
  await page.waitForFunction(() => [...window.__comp.cachedFrames].includes(24), null, { timeout: 30000 })
  const jumped = await screenshot()
  await h.ev(() => { window.__comp.clearPreviewFrames(); for (const r of window.__comp.fx.rings.values()) r.img.rt.dispose(); window.__comp.fx.rings.clear() })
  await seek(0)
  await playUntil(30)
  await solid(0, 25)
  await seek(24)
  ok(jumped.equals(await screenshot()), 'кадр 24 после прыжка и догона равен кадру, посчитанному подряд, до байта')
  await seek(30)
  await h.shot('v3-r1-flame')
})
