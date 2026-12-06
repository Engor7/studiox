// D9: новые формы и цвета, вспышки и привязка блёсток к светлым участкам фотографии.
import { ok, section, smoke } from './smoke.mjs'

const pcg = (x, y, z) => {
  const m = Math.imul
  x = (m(x, 1664525) + 1013904223) >>> 0; y = (m(y, 1664525) + 1013904223) >>> 0; z = (m(z, 1664525) + 1013904223) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  return [x, y, z].map(v => v / 4294967296)
}

await smoke(async (h) => {
  section('Прежние настройки и новые формы на фотографии')
  await h.reset([1080, 720])
  const id = await h.photo()
  await h.snap('base', 20)
  const fx = await h.fx(id, 'glitter', { amount: 0 })
  const def = await h.fxDef('glitter'), clip = await h.clip(id)
  const shapes = await h.ev(() => window.__fx.EFFECTS.find(e => e.type === 'glitter').params.find(p => p.key === 'shape').options.map(o => o.label))
  ok(clip.props[`fx:glitter:${fx}.onLight`].v === 1 && clip.props[`fx:glitter:${fx}.twinkle`].v === 0.85
    && shapes.join() === 'Точки,Звёздочки,Смешанные,Ромбы,Лучи,Стразы', 'отдельные «Блёстки» по умолчанию мерцают на светлом (глубина 85%: мелкие искры не гаснут совсем), все формы доступны')
  await h.snap('zero', 20)
  await h.same('base', 'zero', 'сила 0 не меняет фотографию')

  await h.fxSet(id, 'glitter', fx, { amount: 1, count: 400, size: 8, twinkle: 0, onLight: 0 })
  const differences = []
  for (const shape of [0, 3, 4, 5]) {
    await h.fxSet(id, 'glitter', fx, { shape })
    await h.snap(`shape${shape}`, 20)
    differences.push((await h.diff('base', `shape${shape}`)).count > 0)
    if (shape) differences.push((await h.diff('shape0', `shape${shape}`)).count > 0)
  }
  ok(differences.every(Boolean), 'ромбы, лучи и стразы видны и отличаются от точек')
  await h.fxSet(id, 'glitter', fx, { colorMix: 0.6, color2: [1, 0.2, 0.7, 1] })
  await h.snap('colors', 20)
  await h.differs('shape5', 'colors', 'второй цвет меняет окраску частиц')

  const presetValues = (label) => {
    const preset = def.presets.find(p => p.label === label)
    return Object.fromEntries(def.params.filter(q => def.presets.some(p => q.key in p.values)).map(q => [q.key, preset.values[q.key] ?? q.def]))
  }
  section('Блики на небе, тёмные камни без искр')
  await h.fxSet(id, 'glitter', fx, { ...presetValues('Блики на светлом'), twinkle: 1 })
  await h.snap('light', 20)
  await h.differs('base', 'light', 'на небе фотографии вспыхивают блики')
  await h.png('v3-d9-light', 20)
  await h.stable(20)
  await h.moves(0, 30)
  // Отбор по свету у каждой искры: точки без лучей и ореола, центры — тем же хэшем, что в шейдере
  await h.fxSet(id, 'glitter', fx, { shape: 0, size: 2, variety: 0, glow: 0, twinkle: 0, count: 400 })
  await h.snap('points', 20)
  const centers = Array.from({ length: 400 }, (_, i) => pcg(i, 1, 1987).slice(0, 2))
  const gate = await h.ev((centers) => {
    const a = window.__snaps.base, b = window.__snaps.points, at = (x, y) => ((a.H - 1 - y) * a.W + x) * 4
    const lum = (x, y) => { const i = at(x, y); return (0.2126 * a.data[i] + 0.7152 * a.data[i + 1] + 0.0722 * a.data[i + 2]) / 255 }
    // Фото вписано по ширине: его рамка — непустые строки исходного кадра
    let top = 0, bottom = a.H - 1
    while (lum(a.W >> 1, top) === 0) top++
    while (lum(a.W >> 1, bottom) === 0) bottom--
    const pts = centers.map(([u, v]) => [u * a.W, top + v * (bottom + 1 - top)])
    let dark = 0, darkHit = 0, light = 0, lightHit = 0
    for (const [k, [x, y]] of pts.entries()) {
      if (pts.some(([X, Y], j) => j !== k && Math.hypot(X - x, Y - y) < 4)) continue
      const px = Math.floor(x), py = Math.floor(y)
      if (px < 1 || py < top + 1 || px > a.W - 2 || py > bottom - 1) continue
      const around = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => lum(px + dx, py + dy)))
      const i = at(px, py), changed = Math.max(...[0, 1, 2].map(c => Math.abs(b.data[i + c] - a.data[i + c])))
      if (Math.max(...around) < 0.45) { dark++; if (changed) darkHit++ }
      if (Math.min(...around) > 0.7) { light++; if (changed >= 2) lightHit++ }
    }
    return { dark, darkHit, light, lightHit }
  }, centers)
  ok(gate.dark >= 30 && gate.darkHit === 0 && gate.light >= 3 && gate.lightHit === gate.light,
    `каждая искра на тёмном (< 45%) не видна, каждая на светлом (> 70%, порог 55% пропускает её больше чем наполовину) видна: ${JSON.stringify(gate)}`)

  section('Готовые виды и стразы на тёмных буквах')
  await h.reset([1080, 720])
  await h.ev(() => window.__editor.getState().setProject({ background: '#eadce6' }))
  const text = await h.text('GLAM', { position: [540, 360, 0], fontSize: 240, textColor: [0.08, 0.025, 0.06, 1] })
  const textFx = await h.fx(text, 'glitter')
  const presets = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(text, 'glitter', textFx, presetValues(p.label))
    await h.snap(`preset${i}`, 20)
    if (i) presets.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
  }
  ok(def.presets.length === 8 && presets.every(Boolean), 'все восемь видов рисуются и отличаются от соседнего')
  await h.fxSet(text, 'glitter', textFx, presetValues('Стразы'))
  await h.png('v3-d9-gems', 20)
  await h.fxSet(text, 'glitter', textFx, presetValues('Гламур'))
  await h.reloadKeeps(20)
})
