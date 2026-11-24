/// Кэш холста, локальная инвалидизация и догон истории «Ауры».
import path from 'node:path'
import { FIX, importFile } from './lib.mjs'
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const play = h.page.locator('button[title="Пробел"]')
  const canvas = h.page.locator('[data-stage-window] canvas').first()
  const seek = async frame => {
    const ruler = h.page.locator('[data-timeline-ruler]')
    const bounds = await ruler.boundingBox()
    const pps = Number(await ruler.getAttribute('data-timeline-ruler'))
    const fps = await h.ev(() => window.__editor.getState().project.fps)
    await h.page.mouse.click(bounds.x + 10 + (frame + 0.5) / fps * pps, bounds.y + bounds.height / 2)
    const actual = await h.ev(() => Math.round(window.__editor.getState().time * window.__editor.getState().project.fps))
    if (actual !== frame) throw new Error(`Клик по линейке: ожидался кадр ${frame}, получен ${actual} (масштаб ${pps} px/с)`)
  }
  const ready = frame => h.page.waitForFunction(frame =>
    [...document.querySelectorAll('[data-cached-start]')].some(e => Number(e.dataset.cachedStart) <= frame && frame < Number(e.dataset.cachedEnd)), frame)

  section('Полоса, повторный показ и правка слоя мышью')
  await h.reset([1080, 1080])
  await h.photo()
  const title = await h.text('Маяк', { position: [540, 490, 0] }, { duration: 1 })
  await seek(12)
  await ready(12)
  const original = await canvas.screenshot()
  await seek(65)
  await ready(65)
  const untouched = await canvas.screenshot()
  const hits = await h.ev(() => window.__comp.stats.cacheHits)
  await seek(12)
  await h.page.waitForFunction(hits => window.__comp.stats.cacheHits > hits, hits)
  ok(original.equals(await canvas.screenshot()), 'повторный показ из GPU-кэша совпал с первым рендером до байта')
  await h.select(title)
  await h.drag([0.5, 0.455], [0.64, 0.55])
  await ready(12)
  ok(!original.equals(await canvas.screenshot()), 'перетаскивание обновило видимый кадр')
  ok(await h.ev(() => [...window.__comp.cachedFrames].includes(65)), 'кадр 65 остался в кэше после правки')
  await seek(65)
  await ready(65)
  ok(untouched.equals(await canvas.screenshot()), 'за пределами слоя картинка сохранилась')
  await h.shot('v3-r1-cache')

  section('Видео после перемотки и три ауры в проекте 4K')
  await h.reset([3840, 2160])
  await importFile(h.page, path.join(FIX, 'a4b-flower.mp4'), 1)
  await h.ev(() => window.__editor.getState().setProject({ width: 3840, height: 2160, fps: 60 }))
  await seek(12)
  await ready(12)
  const uploads = await h.ev(() => window.__comp.stats.uploads)
  await seek(13)
  await ready(13)
  ok(await h.ev(() => window.__comp.stats.uploads) === uploads, 'два кадра проекта с одним кадром исходника не вызвали повторную загрузку')
  await h.ev(() => window.__editor.getState().setProject({ fps: 30 }))
  await seek(12)
  await ready(12)
  const video = await canvas.screenshot()
  await seek(45)
  await ready(45)
  await seek(12)
  await ready(12)
  ok(video.equals(await canvas.screenshot()), 'видеокадр после перемотки туда и обратно совпал до байта')
  await play.click()
  await h.page.waitForFunction(() => {
    const { time, playing } = window.__editor.getState()
    return playing && time > 1.25
  })
  await play.click()
  ok(await h.ev(() => [...window.__comp.cachedFrames].some(frame => frame > 25)), 'точные кадры видеопотока добавляются в полосу при проигрывании')

  const titles = []
  for (const [i, label] of ['Свет', 'Ветер', 'Цвет'].entries()) {
    const y = 490 + i * 550
    const id = await h.text(label, { position: [1900, y, 0], fontSize: 240 }, { duration: 4 })
    titles.push(id)
    await h.keys(id, 'position', [[0, [600, y, 0]], [55, [3200, y, 0]]])
    await h.fx(id, 'aura', { life: 0.4, count: 0, still: 0, amount: 0.8 })
  }
  await seek(24)
  await ready(24)
  const jumped = await canvas.screenshot()
  await seek(90)
  await ready(90)
  await h.ev(() => window.__comp.clearPreviewFrames())
  for (let frame = 12; frame < 24; frame++) {
    await seek(frame)
    await ready(frame)
  }
  await seek(24)
  await ready(24)
  ok(jumped.equals(await canvas.screenshot()), 'после догона и прохода по соседним кадрам кадр 24 совпал до байта')
  await h.shot('v3-r1-aura')
  await h.ev(() => {
    const runner = window.__comp.fx
    const ring = runner.ring
    const observed = { frames: new Set(), holes: 0 }
    window.__r1Playback = observed
    runner.ring = function (key, size, w, h, stamp, warm) {
      const result = ring.call(this, key, size, w, h, stamp, warm)
      if (!window.__editor.getState().playing) return result
      return { ...result, has(frame) {
        const found = result.has(frame)
        observed.frames.add(Math.floor(window.__editor.getState().time * 30 + 1e-3))
        if (!found) observed.holes++
        return found
      } }
    }
  })
  await play.click()
  await h.page.waitForFunction(() => {
    const { time, playing } = window.__editor.getState()
    return playing && time > 1.25
  })
  await play.click()
  const observed = await h.ev(() => ({ frames: window.__r1Playback.frames.size, holes: window.__r1Playback.holes }))
  ok(observed.frames >= 3 && observed.holes === 0, `при проигрывании история всех аур доступна: ${observed.holes} дыр, ${observed.frames} проверенных кадров`)
  await h.strip('v3-r1-strip', [12, 18, 24, 30])
  await h.fx(titles[0], 'aura', { life: 0.55, count: 0, still: 0 })
  await seek(24)
  await ready(24)
  ok(await h.ev(id => [...window.__comp.fx.rings.keys()].filter(key => key.startsWith(id + ':')).length === 1, titles[0]),
    'две соседние ауры с разным временем жизни используют одно кольцо кадров')
})
