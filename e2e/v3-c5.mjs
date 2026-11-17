// C5: фон «Бензин»: ноль, тёмная основа, радуга, помешивание, течение, плёнка поверх фото.
import { background, presetsDiffer } from './bg.mjs'
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Бензин')
  await h.reset()
  const bg = await background(h, 'petrol', [0.02, 0.02, 0.03, 1])
  await bg.show({ dark: 1 })
  await h.snap('dark')
  const look = await h.ev(() => {
    const { data } = window.__snaps.dark
    let dark = 0, red = 0, green = 0, blue = 0
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      if (r + g + b < 60) { dark++; continue }
      if (r > g + 30 && r > b + 30) red++
      if (g > r + 30 && g > b + 30) green++
      if (b > r + 30 && b > g + 30) blue++
    }
    return { dark: dark / (data.length / 4), red, green, blue }
  })
  ok(look.dark > 0.35, `при тёмной основе 1 тёмного больше 35%: ${(look.dark * 100).toFixed(0)}%`)
  ok(look.red && look.green && look.blue, `в разводах есть красноватые, зеленоватые и синеватые: ${look.red}, ${look.green}, ${look.blue}`)
  await bg.show()
  await h.snap('still')
  await bg.show({ stir: 1 })
  await h.snap('stir')
  await h.differs('still', 'stir', 'помешивание закручивает разводы')
  await bg.show()
  await presetsDiffer(h, bg)
  await h.moves(0, 40, 'разводы текут')
  await h.stable(40)
  await h.png('v3-c5-petrol', 40)
  await bg.preset('Розовый')
  await h.png('v3-c5-pink', 40)

  section('Плёнка поверх фото')
  await h.reset()
  const id = await h.photo()
  await h.snap('photo')
  const fx = await h.fx(id, 'petrol', { amount: 0, mode: 1 })
  await h.snap('photo0')
  await h.same('photo', 'photo0', 'плёнка с силой 0 не меняет фото')
  await h.fxSet(id, 'petrol', fx, { amount: 0.5 })
  await h.png('v3-c5-photo', 20)
  await h.reloadKeeps(20)
})
