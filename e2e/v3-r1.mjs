/// R1: кэш кадров холста как зелёная полоса в AE. Полоса сама заполняется сплошной от плейхеда (фоновый просчёт),
/// повтор и проигрывание по готовому — без рендера, кадр из кэша равен рендеру, правка гасит только окно слоя,
/// видео в кэше — точными кадрами, «Пламя» на появлении текста после прыжка равно кадру подряд.
import path from 'node:path'
import { FIX, importFile } from './lib.mjs'
import { ok, section, smoke } from './smoke.mjs'

const FLAME = { amount: 1, count: 3000, shape: 2, size: 6, colorMode: 2, color: [1, 0.85, 0.35, 1], color2: [1, 0.15, 0.05, 1], glow: 1, flow: 260, turb: 0.8, swirl: 50, life: 0.8, still: 0.6, source: 1, gain: 1.3 }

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

  section('Полоса заполняется сама, повтор из кэша, правка мышью гасит только окно слоя')
  await h.reset([1080, 1350])
  await h.photo()
  const title = await h.text('Маяк', { position: [540, 600, 0], fontSize: 200 }, { duration: 1 })
  await seek(12)
  const n = await total()
  await solid(0, n)
  ok((await ranges()).length === 1, `полоса сплошная: ${JSON.stringify(await ranges())}, кадров ${n}`)
  const original = await screenshot()
  for (const f of [100, 3, 70, 115, 40]) { await seek(f); await h.wait(250) }
  ok(JSON.stringify(await ranges()) === JSON.stringify([[0, n]]), `перемотка туда-сюда полосу не стирает: ${JSON.stringify(await ranges())}`)
  await seek(12)
  await seek(65)
  const untouched = await screenshot()
  const before = await h.ev(() => ({ ...window.__comp.stats }))
  await seek(12)
  const again = await screenshot()
  const after = await h.ev(() => ({ ...window.__comp.stats }))
  ok(after.frames === before.frames && after.cacheHits > before.cacheHits, `повтор по готовому — без рендера: рендеров ${after.frames - before.frames}, из кэша ${after.cacheHits - before.cacheHits}`)
  ok(original.equals(again), 'кадр из кэша совпал с первым показом до байта')
  await h.ev(() => { window.__comp.clearPreviewFrames(); window.__editor.setState({ selection: [...window.__editor.getState().selection] }) })
  await page.waitForFunction(() => [...window.__comp.cachedFrames].length < 5)
  ok(original.equals(await screenshot()), 'кадр из кэша равен свежему рендеру до байта')
  await solid(0, n)

  await h.select(title)
  await h.drag([0.5, 0.445], [0.62, 0.3])
  const left = await h.ev(() => [...window.__comp.cachedFrames])
  const kept = Array.from({ length: n - 32 }, (_, i) => i + 32)
  ok(left.filter(f => f <= 31).every(f => f === 12) && kept.every(f => left.includes(f)),
    `правка текста погасила только его окно 0–31 (кадр 12 под плейхедом уже новый), кадры 32–${n - 1} целы: в кэше ${left.length}`)
  await solid(0, n)
  ok(!original.equals(await screenshot()), 'полоса заполнилась снова, на холсте новый кадр')
  await seek(65)
  ok(untouched.equals(await screenshot()), 'кадр вне слоя не пересчитан и совпал до байта')
  await h.shot('v3-r1-cache')

  section('Видео: в полосе точные кадры файла, проигрывание по готовому без рендера')
  await h.reset([1080, 1920])
  await importFile(page, path.join(FIX, 'a4b-flower.mp4'), 1)
  await seek(0)
  const vn = await total()
  const span = Math.min(vn, 90)
  await solid(0, span)
  ok((await ranges())[0][0] === 0, `полоса над видео от плейхеда: ${JSON.stringify(await ranges())}`)
  await seek(45)
  const fromCache = await screenshot()
  await h.ev(() => { window.__comp.clearPreviewFrames(); window.__editor.setState({ selection: [...window.__editor.getState().selection] }) })
  await page.waitForFunction(() => [...window.__comp.cachedFrames].includes(45))
  const fresh = await screenshot()
  const d = await maxDiff(fromCache, fresh)
  ok(d <= 3, `кадр видео из фонового декодера совпал с кадром <video> (разница до ${d}/255)`)
  await solid(0, span)
  await seek(0)
  const s0 = await h.ev(() => ({ ...window.__comp.stats }))
  await page.locator('button[title="Пробел"]').click()
  await page.waitForFunction(() => window.__editor.getState().time > 2)
  await page.locator('button[title="Пробел"]').click()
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
  await solid(0, 25)
  await seek(24)
  const run = await screenshot()
  ok(jumped.equals(run), 'кадр 24 после прыжка и догона равен кадру, посчитанному подряд с начала, до байта')
  await seek(30)
  await h.shot('v3-r1-flame')
  const shots = []
  for (const f of [6, 12, 18, 30]) { await seek(f); shots.push(await screenshot()) }
  ok(shots.every((s, i) => i === 0 || !s.equals(shots[i - 1])), 'пламя меняется от кадра к кадру')
})
