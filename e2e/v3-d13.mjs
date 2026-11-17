// D13: шлейф позади движущейся фигуры, повторяемость и догорание после остановки.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Частицы остаются позади слоя')
  await h.reset([1200, 700], 30)
  const id = await h.shape([0.15, 0.55, 1, 1], [200, 200])
  await h.patch(id, { duration: 3 })
  await h.keys(id, 'position', [[0, [200, 350, 0]], [30, [900, 350, 0]]])
  await h.snap('base', 25)
  await h.snap('stopped-base', 80)
  const fx = await h.fx(id, 'emit', { amount: 0 })
  await h.snap('zero', 25)
  await h.same('base', 'zero', 'сила 0 не меняет кадр')
  await h.fxSet(id, 'emit', fx, { amount: 1 })
  await h.snap('trail', 25)
  const outside = (name, base) => h.ev(({ name, base }) => {
    const { data, W, H } = window.__snaps[name], source = window.__snaps[base].data
    const lit = (d, x, y) => {
      const i = ((H - 1 - y) * W + x) * 4
      return d[i] + d[i + 1] + d[i + 2] > 12
    }
    let x0 = W, x1 = 0, y0 = H, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lit(source, x, y)) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    let behind = 0, ahead = 0, outer = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lit(data, x, y)) {
      if (x < x0 - 10 && y >= y0 - 120 && y <= y1 + 120) behind++
      if (x > x1 + 10) ahead++
      if (x < x0 - 2 || x > x1 + 2 || y < y0 - 2 || y > y1 + 2) outer++
    }
    return { behind, ahead, outer }
  }, { name, base })
  const trail = await outside('trail', 'base')
  ok(trail.behind > 100 && trail.ahead === 0, `шлейф позади: ${trail.behind} пикселей; впереди: ${trail.ahead}`)
  await h.png('v3-d13-trail', 25)
  await h.stable(25)

  section('Остановка и готовые виды')
  await h.fxSet(id, 'emit', fx, { still: 0 })
  await h.snap('stopped', 80)
  const stopped = await outside('stopped', 'stopped-base')
  ok(stopped.outer === 0, `после остановки шлейф догорел: ${stopped.outer} пикселей вне фигуры`)
  await h.fxSet(id, 'emit', fx, { still: 1 })
  await h.moves(70, 80, 'испускание на месте продолжает двигаться и мерцать')
  const def = await h.fxDef('emit')
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'emit', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, p.values[q.key] ?? q.def])))
    await h.snap(`p${i}`, 25)
    if (i) await h.differs(`p${i - 1}`, `p${i}`, `вид «${p.label}» отличается от прошлого`)
  }
  await h.reloadKeeps(25)
})
