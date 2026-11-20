// A8: чистый центр, мягкий край, шлейф и спектральная кайма без эффектов в списке слоя.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout && !!window.__groups && !!window.__carousel)
  const W = 2400, H = 900
  await h.reset([W, H])
  const original = await h.photo()
  const square = await h.ev(id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), image = S.assets[c.assetId].bitmap
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 240
    const ctx = canvas.getContext('2d'), side = image.height * 0.75
    ctx.drawImage(image, image.width - side, image.height - side, side, side, 0, 0, 240, 240)
    return canvas.toDataURL('image/png').split(',')[1]
  }, original)
  await h.reset([W, H])
  await h.page.locator('input[type=file]').first().setInputFiles({ name: 'Фото 240.png', mimeType: 'image/png', buffer: Buffer.from(square, 'base64') })
  await h.page.waitForFunction(() => window.__editor.getState().clips.length === 1 && !window.__editor.getState().importing)
  const photo = await h.ev(() => window.__editor.getState().clips[0].id), ids = [photo]
  for (let i = 1; i < 7; i++) ids.push(await h.ev(id => {
    const S = window.__editor.getState(), c = structuredClone(S.clips.find(c => c.id === id))
    c.id = crypto.randomUUID()
    c.track = c.id
    S.addClip(c)
    return c.id
  }, photo))
  for (const [i, id] of ids.entries()) await h.ev(({ id, i, W, H }) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), base = window.__project.baseSize(S.assets[c.assetId], S.project)
    window.__keys.writeProp(id, 'scale', [240 / base.w, 240 / base.h, 1])
    window.__keys.writeProp(id, 'position', [W / 2 + (i - 3) * 260, H / 2, 0])
    S.updateClip(id, { duration: 4 })
  }, { id, i, W, H })
  await h.select(ids)
  const group = await h.ev(() => window.__groups.groupSelection())
  // С K1 ряд — карусель «Прямая»; края старых раскладок (lay.edge*) карусель читает до K5
  await h.ev(group => window.__carousel.makeCarousel(group, 'line'), group)
  await h.set(group, 'car.cell', [240, 240, 0])
  await h.set(group, 'car.gap', 20)
  await h.set(group, 'scale', [1, 1, 1])
  await h.set(group, 'position', [W / 2, H / 2, 0])
  const initialEffects = await Promise.all(ids.map(async id => (await h.clip(id)).effects.length))
  const set = async values => { for (const [key, value] of Object.entries(values)) await h.set(group, `lay.${key}`, value) }
  const region = (name, before, rect) => h.ev(({ name, before, rect }) => {
    const { data: A, W, H } = window.__snaps[name], B = window.__snaps[before].data
    let diff = 0, sharp = 0, base = 0, fringe = 0
    for (let y = rect[1]; y < rect[3]; y++) for (let x = rect[0]; x < rect[2]; x++) {
      const p = ((H - 1 - y) * W + x) * 4
      for (let c = 0; c < 3; c++) {
        if (A[p + c] !== B[p + c]) diff++
        sharp += Math.abs(A[p + c] - A[p + c + 4]) + Math.abs(A[p + c] - A[p + c - W * 4])
        base += Math.abs(B[p + c] - B[p + c + 4]) + Math.abs(B[p + c] - B[p + c - W * 4])
      }
      if (Math.abs(A[p] - A[p + 2]) > Math.abs(B[p] - B[p + 2]) + 40) fringe++
    }
    return { diff, ratio: sharp / Math.max(base, 1), fringe }
  }, { name, before, rect })

  section('Нейтральность и размытие')
  await h.ev(group => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === group), props = { ...c.props }
    for (const key of ['edgeZone', 'edgeBlur', 'edgeSmear', 'edgeFringe', 'edgeFlare', 'edgeAngle']) delete props[`lay.${key}`]
    S.updateClip(group, { props })
  }, group)
  await h.snap('a4')
  await set({ edgeZone: 0.5, edgeBlur: 0, edgeSmear: 0, edgeFringe: 0, edgeFlare: 0, edgeAngle: 0 })
  await h.snap('zero')
  await h.same('a4', 'zero', 'нулевые силы краёв сохраняют кадр A4')
  await set({ edgeBlur: 40 })
  await h.snap('blur')
  const centerRect = [1090, 340, 1310, 560], outerRect = [1870, 340, 2090, 560]
  const center = await region('blur', 'zero', centerRect), outer = await region('blur', 'zero', outerRect)
  ok(center.diff === 0 && outer.ratio < 0.7, `размытие 40: центр до байта, резкость края ${outer.ratio.toFixed(3)}`)

  section('Смаз и кайма')
  await set({ edgeBlur: 0, edgeSmear: 300 })
  await h.snap('smear')
  const lit = (name, rect) => h.ev(({ name, rect }) => {
    const { data, W, H } = window.__snaps[name]
    let count = 0
    for (let y = rect[1]; y < rect[3]; y++) for (let x = rect[0]; x < rect[2]; x++) {
      const p = ((H - 1 - y) * W + x) * 4
      if (data[p] + data[p + 1] + data[p + 2] > 12) count++
    }
    return count
  }, { name, rect })
  const baseTail = await lit('zero', [2102, 340, 2390, 560]), tail = await lit('smear', [2102, 340, 2390, 560])
  const centerTail = await lit('smear', [1322, 340, 1338, 560])
  ok(baseTail === 0 && tail > 10 && centerTail === 0, `смаз 300: пиксели за прежней рамкой ${baseTail} → ${tail}; за центральной ${centerTail}`)
  await set({ edgeSmear: 0, edgeFringe: 1 })
  await h.snap('fringe')
  const fringe = await region('fringe', 'zero', [1840, 330, 2120, 570])
  ok(fringe.fringe > 50, `кайма 1 усиливает расхождение красного и синего: ${fringe.fringe} пикселей`)
  await set({ edgeZone: 0.4, edgeSmear: 300, edgeFringe: 0.6, edgeFlare: 0.5 })
  await h.png('v3-a8-edges')
  await set({ speed: 0.5 })
  await h.stable(13)
  ok((await Promise.all(ids.map(async id => (await h.clip(id)).effects.length))).every((n, i) => n === initialEffects[i]), 'служебные шаги не добавляются в эффекты карточек')

  section('Выделение без папки и сохранение')
  await h.select(group)
  await h.ev(() => window.__groups.ungroupSelection())
  await h.select(ids)
  await h.wait()
  await h.ev(() => window.__layout.changeSelectionLayout({ kind: 'row', gap: 20, edgeZone: 0.5, edgeBlur: 0, edgeSmear: 0, edgeFringe: 0, edgeFlare: 0 }))
  await h.snap('selection-zero')
  await h.ev(() => window.__layout.changeSelectionLayout({ edgeSmear: 300, edgeFringe: 1 }))
  await h.snap('selection-edge')
  const selectionDiff = await h.diff('selection-zero', 'selection-edge')
  const selectionClips = await h.ev(ids => window.__editor.getState().clips.filter(c => ids.includes(c.id)).map(c => ({ parent: c.parent, effects: c.effects.length, smear: c.props['lay.edgeSmear']?.v })), ids)
  ok(selectionDiff.count > 0 && selectionClips.length === 7 && selectionClips.every(c => c.parent === null && c.effects === 0),
    `края без папки и без эффектов: ${selectionDiff.count} каналов, ${JSON.stringify(selectionClips)}`)
  await h.reloadKeeps(0)
})
