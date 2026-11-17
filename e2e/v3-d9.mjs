// D9: новые формы и цвета, вспышки и привязка блёсток к светлым участкам фотографии.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Прежние настройки и новые формы на фотографии')
  await h.reset([1080, 720])
  const id = await h.photo()
  await h.snap('base', 20)
  const fx = await h.fx(id, 'glitter', { amount: 0 })
  const def = await h.fxDef('glitter'), clip = await h.clip(id)
  const shapes = await h.ev(() => window.__fx.EFFECTS.find(e => e.type === 'glitter').params.find(p => p.key === 'shape').options.map(o => o.label))
  ok(clip.props[`fx:glitter:${fx}.onLight`].v === 1 && clip.props[`fx:glitter:${fx}.twinkle`].v === 1
    && shapes.join() === 'Точки,Звёздочки,Смешанные,Ромбы,Лучи,Стразы', 'отдельные «Блёстки» по умолчанию мерцают на светлом, все формы доступны')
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
  const quarters = await h.ev(() => {
    const a = window.__snaps.base, b = window.__snaps.light
    const difference = (x0, y0) => {
      let sum = 0
      for (let y = y0; y < y0 + a.H / 2; y++) for (let x = x0; x < x0 + a.W / 2; x++) {
        const i = ((a.H - 1 - y) * a.W + x) * 4
        for (let c = 0; c < 3; c++) sum += Math.abs(b.data[i + c] - a.data[i + c])
      }
      return sum / (a.W * a.H / 4 * 3)
    }
    return { sky: difference(0, 0), rocks: difference(a.W / 2, a.H / 2) }
  })
  ok(quarters.sky > 0 && quarters.rocks * 5 < quarters.sky,
    `на тёмной четверти отличий минимум впятеро меньше: небо ${quarters.sky.toFixed(4)}, камни ${quarters.rocks.toFixed(4)}`)
  await h.png('v3-d9-light', 20)
  await h.stable(20)
  await h.moves(0, 30)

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
  ok(def.presets.length === 7 && presets.every(Boolean), 'все семь видов рисуются и отличаются от соседнего')
  await h.fxSet(text, 'glitter', textFx, presetValues('Стразы'))
  await h.png('v3-d9-gems', 20)
  await h.fxSet(text, 'glitter', textFx, presetValues('Гламур'))
  await h.reloadKeeps(20)
})
