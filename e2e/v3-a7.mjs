// A7 (с K5 — блок «Глубина»): фокус по глубине, блок папки без изоляции и плавная резкость наклонённого фото.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__groups && !!window.__carousel)
  const W = 1920, H = 1080
  // Блок «Глубина»: доли глубины владельца; размытие — сигма на всю глубину от фокуса
  const depth = async (id, values) => { for (const [key, v] of Object.entries(values)) await h.set(id, `depth.${key}`, v) }
  const duplicate = id => h.ev(id => {
    const S = window.__editor.getState(), c = structuredClone(S.clips.find(c => c.id === id))
    c.id = crypto.randomUUID()
    c.track = c.id
    S.addClip(c)
    return c.id
  }, id)
  const groupPhotos = async ids => {
    await h.select(ids)
    return h.ev(() => window.__groups.groupSelection())
  }
  const measure = (name, rect, before = name) => h.ev(({ name, rect, before }) => {
    const { data: A, W, H } = window.__snaps[name], B = window.__snaps[before].data
    const [x0, y0, x1, y1] = rect.map((v, i) => Math.round(v * (i % 2 ? H : W)))
    let sharp = 0, base = 0, diff = 0, fringe = 0, count = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = ((H - 1 - y) * W + x) * 4
      for (let c = 0; c < 3; c++) {
        sharp += Math.abs(A[p + c] - A[p + 4 + c]) + Math.abs(A[p + c] - A[p - W * 4 + c])
        base += Math.abs(B[p + c] - B[p + 4 + c]) + Math.abs(B[p + c] - B[p - W * 4 + c])
        if (A[p + c] !== B[p + c]) diff++
      }
      if (Math.abs(A[p] - A[p + 2]) > Math.abs(B[p] - B[p + 2]) + 8) fringe++
      count += 6
    }
    return { sharp: sharp / count, base: base / count, ratio: sharp / Math.max(base, 1), diff, fringe }
  }, { name, rect, before })

  section('Ноль и три глубины')
  await h.reset([W, H])
  const first = await h.photo(), ids = [first, await duplicate(first), await duplicate(first)]
  for (const [i, id] of ids.entries()) {
    await h.set(id, 'position', [[600, 960, 1500][i], H / 2, [-400, 0, 600][i]])
    await h.set(id, 'scale', [0.22, 0.22, 1])
  }
  const group = await groupPhotos(ids)
  await h.snap('base')
  await depth(group, { blur: 0, focus: 0.4, zone: 0.1 })
  await h.snap('zero')
  await h.same('base', 'zero', 'размытие 0 сохраняет кадр')
  // Глубина папки −400…600: фокус на средней (Z 0 — доля 0,4), зона 100 из 1000
  await depth(group, { blur: 100 })
  await h.snap('depth')
  const regions = [[0.20, 0.46, 0.28, 0.54], [0.46, 0.46, 0.54, 0.54], [0.68, 0.46, 0.74, 0.54]]
  const [near, middle, far] = await Promise.all(regions.map(r => measure('depth', r, 'base')))
  ok(middle.diff === 0 && middle.sharp > 0.5 && near.sharp < middle.sharp && far.sharp < middle.sharp
    && near.ratio < 0.8 && far.ratio < 0.8, `центр до байта, ближняя/средняя/дальняя резкость: ${JSON.stringify([near, middle, far])}`)
  await depth(group, { near: 0 })
  await h.snap('near0')
  const near0 = await measure('near0', regions[0], 'base'), far0 = await measure('near0', regions[2], 'base')
  ok(near0.diff === 0 && far0.ratio < 0.8, `«Спереди» 0 сохраняет ближнюю до байта, дальняя мягче: ${JSON.stringify([near0, far0])}`)

  section('Общая глубина с внешним слоем')
  await h.reset([W, H])
  const red = await h.shape([1, 0, 0, 1], [500, 500], { position: [W / 2, H / 2, 600], rotation: [0, 30, 0] })
  const g = await groupPhotos([red])
  await depth(g, { blur: 30, focus: 0 })
  await h.shape([0, 0.2, 1, 1], [500, 500], { position: [W / 2, H / 2, 0] })
  await h.snap('overlap')
  const pixel = await h.px('overlap', 0.5, 0.5)
  ok(pixel[0] <= 1 && Math.abs(pixel[1] - 51) <= 1 && pixel[2] >= 254, `эффект папки не изолирует глубину: передний внешний слой закрывает задний, ${pixel}`)

  section('Наклон и цветная кайма')
  await h.reset([1200, 900])
  const original = await h.photo()
  // Одинаковая фактура берега во всех третях: гладкое небо не измеряет размытие.
  const detailed = await h.ev(id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), image = S.assets[c.assetId].bitmap
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 900
    const ctx = canvas.getContext('2d')
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) ctx.drawImage(image, image.width * 0.65, image.height * 0.65, image.width * 0.3, image.height * 0.3, x * 400, y * 300, 400, 300)
    return canvas.toDataURL('image/png').split(',')[1]
  }, original)
  await h.set(original, 'opacity', 0)
  await h.page.locator('input[type=file]').first().setInputFiles({ name: 'Берег — повтор фактуры.png', mimeType: 'image/png', buffer: Buffer.from(detailed, 'base64') })
  await h.page.waitForFunction(() => window.__editor.getState().clips.length === 2)
  const tilt = await h.ev(() => window.__editor.getState().clips.at(-1).id)
  await h.set(tilt, 'position', [600, 450, 0])
  await h.set(tilt, 'scale', [0.85, 0.85, 1])
  await h.set(tilt, 'rotation', [60, 0, 0])
  await h.snap('tilt-base')
  const bounds = await h.ev(() => {
    const { data, W, H } = window.__snaps['tilt-base']
    let top = H, bottom = 0
    for (let y = 0; y < H; y++) {
      const p = ((H - 1 - y) * W + Math.floor(W / 2)) * 4
      if (data[p] + data[p + 1] + data[p + 2] > 12) { top = Math.min(top, y); bottom = Math.max(bottom, y) }
    }
    return [top / H, bottom / H]
  })
  await depth(tilt, { blur: 60, focus: 0.5, zone: 0.02 })
  await h.snap('tilt')
  const thirds = [[0.08, 0.27], [0.42, 0.58], [0.73, 0.92]].map(([a, b]) => [0.4, bounds[0] + a * (bounds[1] - bounds[0]), 0.6, bounds[0] + b * (bounds[1] - bounds[0])])
  const thirdsSharp = await Promise.all(thirds.map(r => measure('tilt', r, 'tilt-base')))
  ok(thirdsSharp[0].sharp < thirdsSharp[1].sharp && thirdsSharp[2].sharp < thirdsSharp[1].sharp
    && thirdsSharp[0].ratio < thirdsSharp[1].ratio && thirdsSharp[2].ratio < thirdsSharp[1].ratio,
  `верх/середина/низ наклонённого фото: ${JSON.stringify(thirdsSharp)}`)
  await depth(tilt, { chroma: 1 })
  await h.snap('chroma')
  const chroma = await measure('chroma', [0.2, bounds[0], 0.8, bounds[1]], 'tilt-base')
  ok(chroma.fringe > 50, `вне фокуса красный и синий расходятся сильнее исходника: ${chroma.fringe} пикселей`)
  await depth(tilt, { chroma: 0.25, stretch: 0.6, dim: 0.2 })
  await h.set(tilt, 'opacity', 0)
  await h.set(original, 'opacity', 1)
  await h.set(original, 'scale', [0.85, 0.85, 1])
  await h.set(original, 'rotation', [60, 0, 0])
  await depth(original, { blur: 60, focus: 0.5, zone: 0.02, chroma: 0.25, stretch: 0.6, dim: 0.2 })
  await h.png('v3-a7-tilt')

  section('Кольцо с эффектом на папке')
  await h.reset([W, H])
  const photo = await h.photo(), photos = [photo]
  for (let i = 1; i < 10; i++) photos.push(await duplicate(photo))
  for (const id of photos) await h.set(id, 'scale', [0.18, 0.18, 1])
  const ring = await groupPhotos(photos)
  // Карусель K1: кольцо радиуса 680 лицом к зрителю, наклон папкой, как раньше
  await h.ev(ring => window.__carousel.makeCarousel(ring, 'ring'), ring)
  await h.set(ring, 'car.cell', [360, 240, 0])
  await h.set(ring, 'car.radius', 680)
  await h.set(ring, 'car.tilt', 0)
  await h.set(ring, 'scale', [1, 1, 1])
  await h.set(ring, 'position', [W / 2, H / 2, 680])
  const ringClip = await h.clip(ring)
  await h.patch(ring, { carousel: { ...ringClip.carousel, seat: 'face', motion: 'drive' } })
  await h.set(ring, 'rotation', [20, 0, 0])
  await h.set(ring, 'car.speed', 0.25)
  // Фокус «на главной»: передняя карточка резкая, едет вместе с кольцом
  await depth(ring, { blur: 50, zone: 0.07, dim: 0.3, chroma: 0.25, stretch: 0.6 })
  await h.png('v3-a7-ring')
  await h.stable(4)
  await h.reloadKeeps(0)
})
