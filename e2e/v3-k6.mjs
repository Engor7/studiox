// K6: готовые карусели. Сценарии мышью: библиотека открыта у новой карусели, наведение — примерка без следа, клик — вид, одна отмена.
// Каждый вид на 12 фото: раскадровка 8 кадров в 9:16, общий лист в 16:9, видимость в трёх форматах, движение.
import { ok, section, smoke } from './smoke.mjs'

/** Двенадцать настоящих фото разных пропорций: вырезки одной фотографии, номер в углу. */
async function photos(h, count = 12) {
  const original = await h.photo()
  const data = await h.ev(({ id, count }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    const ratios = [0.75, 1, 0.62, 1.33, 0.8, 0.56, 1.5, 0.7, 0.9, 1.2, 0.66, 1.1]
    return Array.from({ length: count }, (_, i) => {
      const r = ratios[i % ratios.length], canvas = document.createElement('canvas')
      canvas.height = 480
      canvas.width = Math.round(480 * r)
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + (i % 5) * 0.1), sw = Math.min(image.width, sh * r)
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 11) / 10, (image.height - sh) * ((i * 3) % 5) / 4, sw, sh, 0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(0, 0, 92, 72)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 54px sans-serif'
      ctx.fillText(String(i + 1), 12, 56)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, { id: original, count })
  await h.reset([1080, 1920])
  const ids = []
  for (const [i, b64] of data.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Фото ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
  }
  for (const id of ids) await h.ev(id => window.__editor.getState().updateClip(id, { start: 0, duration: 6 }), id)
  return ids
}

/** Рамка видимых карточек в кадре камеры (доля кадра по большей стороне) и центры карточек. */
const frameOf = (h, group, frame) => h.ev(({ group, frame }) => {
  const s = window.__editor.getState(), P = s.project, fps = P.fps, t = frame / fps, C = window.__carousel, S = window.__space
  const g = s.clips.find(c => c.id === group), p = C.carouselPlaces(s.clips, g, t, fps, P), pose = S.framePose(P)
  // Бесконечный ряд: вписана видимая часть — «Карточек в кадре» вокруг главной; весь ряд обязан пересекать кадр от края до края
  const span = C.endlessSpan(g)
  const boxOf = cards => {
    const pts = cards.flatMap(c => C.cardOutline(s.clips, c, t, fps, P).map(q => S.toScreen(pose, q, P)))
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y)
    return { x0: Math.min(...xs) / P.width, x1: Math.max(...xs) / P.width, y0: Math.min(...ys) / P.height, y1: Math.max(...ys) / P.height }
  }
  const seen = p.cards.filter(c => c.opacity > 0.05), box = boxOf(span ? seen.filter(c => Math.abs(c.d) <= span / 2) : seen), all = boxOf(seen)
  const limited = window.__anim.numAt(g, 'car.visible', t, fps) > 0
  const crosses = limited || all.x0 <= 0 && all.x1 >= 1 || all.y0 <= 0 && all.y1 >= 1
  const main = boxOf([seen.reduce((a, c) => Math.abs(c.d) < Math.abs(a.d) ? c : a)])
  const mainIn = main.x0 >= -0.005 && main.x1 <= 1.005 && main.y0 >= -0.005 && main.y1 <= 1.005
  return { fill: Math.max(box.x1 - box.x0, box.y1 - box.y0), box, span, crosses, mainIn, centers: p.cards.map(c => [c.p[0], c.p[1], c.p[2]]) }
}, { group, frame })

/** Вид виден: в момент применения рамка 60–94% кадра; через секунду хода — так же, а у бесконечного ряда
 * (вписана видимая часть, остальное уходит за край) — главная карточка целиком в кадре и ряд пересекает кадр. */
function seen(id, name, f0, f30) {
  const pct = f => `${(f.fill * 100).toFixed(0)}%`
  if (!f0.span) return ok(f0.fill >= 0.6 && f0.fill <= 0.94 && f30.fill >= 0.6 && f30.fill <= 0.94, `«${id}» ${name}: рамка ${pct(f0)} / через секунду ${pct(f30)}`)
  ok(f0.fill >= 0.6 && f0.fill <= 0.94, `«${id}» ${name}: ${f0.span} карт. вокруг главной — рамка ${pct(f0)}`)
  ok(f0.crosses && f30.crosses && f0.mainIn && f30.mainIn, `«${id}» ${name}: ряд от края до края, главная в кадре и через секунду`)
}

const depth = h => h.ev(() => window.__history.historySnaps().length)
const clipsJson = h => h.ev(() => JSON.stringify(window.__editor.getState().clips))

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__carousel && !!window.__history)
  await h.reset([1080, 1920])
  const ids = await photos(h)

  section('Создание: библиотека открыта сразу, живые превью')
  await h.select(ids)
  await h.wait(200)
  await h.page.locator('[data-carousel-create]').click()
  await h.page.waitForFunction(() => window.__editor.getState().clips.some(c => c.kind === 'group' && c.carousel))
  const group = await h.ev(() => window.__editor.getState().clips.find(c => c.kind === 'group' && c.carousel).id)
  await h.page.locator('[data-carousel-library]').waitFor()
  const all = await h.ev(() => [...document.querySelectorAll('[data-carousel-preset]')].map(b => b.dataset.carouselPreset))
  const presets = process.env.ONLY ? all.filter(id => process.env.ONLY.split(',').includes(id)) : all
  ok(all.length >= 16, `видов в библиотеке: ${all.length}`)
  // Превью готовы, когда все плитки нарисованы. В покое стоят, при наведении плитка играет плавно
  const tiles = () => h.ev(() => [...document.querySelectorAll('[data-carousel-preset] canvas')].map(c => c.width > 2 ? c.toDataURL() : ''))
  await h.page.waitForFunction(() => [...document.querySelectorAll('[data-carousel-preset] canvas')].every(c => c.dataset.ready !== undefined), null, { timeout: 30000 })
  const t0 = await tiles()
  await h.wait(500)
  const t1 = await tiles()
  ok(t0.every((v, i) => v === t1[i]), 'в покое плитки стоят')
  await h.page.locator('[data-carousel-preset="spiral"]').hover()
  await h.wait(200)
  const frames = await h.ev(async () => {
    const c = document.querySelector('[data-carousel-preset="spiral"] canvas'), seen = new Set()
    const start = performance.now()
    while (performance.now() - start < 1000) { seen.add(c.toDataURL()); await new Promise(r => requestAnimationFrame(r)) }
    return seen.size
  })
  ok(frames >= 24, `при наведении плитка играет плавно (кадры проекта): ${frames} разных кадров за секунду`)
  await h.page.mouse.move(10, 10)
  await h.wait(300)
  await h.shot('v3-k6-library')

  section('Примерка: наведение показывает вид, уход возвращает, следа нет')
  const before = await clipsJson(h), d0 = await depth(h)
  const stage = h.page.locator('[data-stage-window]')
  const shotStage = async () => (await stage.screenshot()).toString('base64')
  const plain = await shotStage()
  await h.page.locator('[data-carousel-preset="ringTop"]').hover()
  await h.wait(400)
  const tried = await h.ev(() => window.__editor.getState().carouselPreview?.preset)
  const during = await shotStage()
  ok(tried === 'ringTop' && during !== plain, `при наведении холст показывает «Кольцо сверху»: ${tried}`)
  await h.page.screenshot({ path: 'e2e/out/v3-k6-tryon.png' })
  ok(await clipsJson(h) === before && await depth(h) === d0, 'во время примерки слои и история прежние')
  await h.page.mouse.move(10, 10)
  await h.wait(400)
  ok(await h.ev(() => window.__editor.getState().carouselPreview) === null, 'уход с плитки снимает примерку')
  ok(await clipsJson(h) === before && await depth(h) === d0, `после примерки слои и история прежние (шагов ${await depth(h)} = ${d0})`)
  // Сохранённый проект пишется из слоев хранилища: примерка живёт отдельно (carouselPreview) и в файл не попадает
  ok(!(await h.ev(() => JSON.stringify(window.__editor.getState().clips))).includes('ringTop'), 'в слоях проекта следа примерки нет')

  section('Каждый вид: клик — вид, одна отмена; видно целиком; движется')
  const moving = []
  for (const id of presets) {
    await h.ev(() => window.__playback.seek(0))
    const prev = await clipsJson(h), n0 = await depth(h)
    await h.page.locator(`[data-carousel-preset="${id}"]`).click()
    await h.wait(350)
    const g = await h.clip(group)
    const n1 = await depth(h)
    const f0 = await frameOf(h, group, 0), f30 = await frameOf(h, group, 30), f60 = await frameOf(h, group, 60)
    const moves = f0.centers.some((c, i) => Math.hypot(c[0] - f60.centers[i][0], c[1] - f60.centers[i][1], c[2] - f60.centers[i][2]) > 1)
    if (g.carousel.motion !== 'still') moving.push(id)
    seen(id, '9:16', f0, f30)
    ok(g.carousel.motion === 'still' || moves, `«${id}» движется (${g.carousel.motion})`)
    ok(n1 === n0 + 1, `«${id}»: один шаг истории (${n0} → ${n1})`)
    await h.strip(`v3-k6-${id}`, [0, 12, 24, 36, 48, 60, 72, 84], { cols: 8, width: 200 })
    await h.page.keyboard.press('Meta+z')
    await h.wait(250)
    ok(await clipsJson(h) === prev, `«${id}»: ⌘Z возвращает прежнюю карусель`)
    await h.page.keyboard.press('Meta+Shift+z')
    await h.wait(250)
  }
  if (!process.env.ONLY) ok(moving.length >= 12, `движущихся видов: ${moving.length}`)

  for (const [w, hgt, name] of [[1080, 1080, '1:1'], [1920, 1080, '16:9']]) {
    section(`Формат ${name}`)
    await h.ev(({ w, hgt }) => window.__editor.getState().setProject({ width: w, height: hgt }), { w, hgt })
    await h.wait(300)
    const sheet = []
    for (const id of presets) {
      await h.ev(() => window.__playback.seek(0))
      await h.page.locator(`[data-carousel-preset="${id}"]`).click()
      await h.wait(300)
      const f0 = await frameOf(h, group, 0), f30 = await frameOf(h, group, 30)
      seen(id, name, f0, f30)
      if (name === '16:9') sheet.push(await h.ev(n => window.__frame.framePng(n), 20))
    }
    if (sheet.length) {
      const { writeStrip } = await import('./strip.mjs')
      await writeStrip(h.page, 'e2e/out/v3-k6-sheet-16x9.png', sheet.map((png, i) => ({ png, label: presets[i] })), { cols: 4, width: 360 })
      console.log('  лист: e2e/out/v3-k6-sheet-16x9.png')
    }
  }

  section('«Остальные темнее»: главная как есть, остальные темнее — у пути и у стопки')
  for (const id of ['ringTop', 'flip']) {
    await h.ev(() => window.__playback.seek(0))
    await h.page.locator(`[data-carousel-preset="${id}"]`).click()
    await h.page.mouse.move(10, 10)
    await h.wait(300)
    const center = await h.ev(group => {
      const s = window.__editor.getState(), P = s.project, C = window.__carousel, S = window.__space, g = s.clips.find(c => c.id === group)
      const main = [...C.carouselPlaces(s.clips, g, 0, P.fps, P).cards].sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0]
      const q = C.cardOutline(s.clips, main, 0, P.fps, P).map(p => S.toScreen(S.framePose(P), p, P))
      return [q.reduce((a, p) => a + p.x, 0) / q.length / P.width, q.reduce((a, p) => a + p.y, 0) / q.length / P.height]
    }, group)
    await h.snap(`${id}-lit`)
    const field = h.page.locator('[data-prop="car.mainDim"] [data-numfield]').first()
    await field.click()
    await h.page.keyboard.press('Meta+A')
    await h.page.keyboard.type('60')
    await h.page.keyboard.press('Enter')
    await h.wait(300)
    await h.snap(`${id}-dim`)
    const a = await h.px(`${id}-lit`, ...center), b = await h.px(`${id}-dim`, ...center)
    const m0 = (await h.stats(`${id}-lit`)).mean, m1 = (await h.stats(`${id}-dim`)).mean, sum = m => m[0] + m[1] + m[2]
    ok(Math.max(...[0, 1, 2].map(i => Math.abs(a[i] - b[i]))) <= 2 && sum(m1) < sum(m0) * 0.85,
      `«${id}»: центр главной ${a.slice(0, 3)} → ${b.slice(0, 3)}, кадр в среднем ×${(sum(m1) / sum(m0)).toFixed(2)}`)
    await h.png(`v3-k6-dim-${id}`, 0)
  }

  section('Инварианты')
  await h.stable(20)
  await h.reloadKeeps(20)
})
