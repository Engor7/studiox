// C6: «Свет из окна»: стёкла светлее, тень темнее, центр двигает пятно, корректирующий слой с тенью от объектов, ручка центра мышью, виды.
import { ok, section, smoke } from './smoke.mjs'

const TYPE = 'windowLight'

await smoke(async (h) => {
  section('Окно на светлой стене')
  await h.reset()
  const id = await h.shape([0.85, 0.85, 0.87, 1], [1080, 1350])
  await h.snap('base')
  const fx = await h.fx(id, TYPE, { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 не меняет кадр')
  // Прямо и без скоса: центр среднего стекла справа от центра эффекта на четверть ширины окна
  const still = { amount: 1, angle: 0, skew: 0, sway: 0, clouds: 0, cx: 0.5, cy: 0.45, size: 0.45, aspect: 0.3 }
  await h.fxSet(id, TYPE, fx, still)
  await h.snap('on')
  const pane = [0.5 + (0.45 * Math.hypot(1080, 1350) / 2 * 0.7 * 2 ** -0.3 / 2) / 1080, 0.45]
  const [base, lit, corner] = [await h.px('base', ...pane), await h.px('on', ...pane), await h.px('on', 0.03, 0.97)]
  ok(lit[0] > base[0] + 5 && corner[0] < base[0] - 20, `в стекле светлее: ${lit} > ${base}; в углу тень: ${corner}`)
  await h.fxSet(id, TYPE, fx, { cx: 0.2 })
  await h.snap('moved')
  const moved = await h.px('moved', ...pane)
  ok(moved[0] < base[0] - 20, `центр X 0,2 уводит пятно: та же точка в тени ${moved}`)
  await h.fxSet(id, TYPE, fx, { cx: 0.5 })
  await h.stable(10)
  await h.png('v3-c6-window', 10)
  await h.fxSet(id, TYPE, fx, { pattern: 2, angle: -10, soft: 12 })
  await h.png('v3-c6-blinds', 10)

  section('Рамка света мышью')
  await h.fxSet(id, TYPE, fx, { pattern: 0, angle: 50, soft: 28, cx: 0.46, cy: 0.55, size: 0.55 })
  await h.ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
  await h.wait(300)
  const drag = async (name, dx, dy) => {
    const box = await h.page.locator(`[data-fx-handle="${name}"]`).boundingBox()
    const from = [box.x + box.width / 2, box.y + box.height / 2]
    await h.page.mouse.move(...from)
    await h.page.mouse.down()
    for (let i = 1; i <= 8; i++) await h.page.mouse.move(from[0] + dx * i / 8, from[1] + dy * i / 8)
    await h.page.mouse.up()
    await h.wait()
  }
  const value = (key) => h.ev(({ id, fx, key }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:windowLight:${fx}.${key}`].v, { id, fx, key })
  await drag('center', 100, 0)
  const cx = await value('cx')
  // Угол рамки тянется от центра наружу — размер растёт; круг над рамкой уводится вбок — свет поворачивается
  const knob = await h.page.locator('[data-fx-handle="size:1"]').boundingBox(), mid = await h.page.locator('[data-fx-handle="center"]').boundingBox()
  const out = [knob.x - mid.x, knob.y - mid.y], len = Math.hypot(...out)
  await drag('size:1', out[0] / len * 60, out[1] / len * 60)
  const size = await value('size')
  await drag('rotate', -120, 0)
  const angle = await value('angle')
  ok(cx > 0.5 && size > 0.6 && Math.abs(angle - 50) > 10 && await h.page.locator('[data-fx-box]').count() === 1,
    `рамка на холсте: центр X ${cx.toFixed(3)}, размер ${size.toFixed(3)}, поворот ${angle.toFixed(1)}°`)
  await h.ev(() => window.__effects.setFxEdit(null, null))

  section('Виды')
  const def = await h.fxDef(TYPE)
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  const same = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, TYPE, fx, { ...defaults, ...p.values })
    await h.snap(`p${i}`, 10)
    if (i && !(await h.diff(`p${i - 1}`, `p${i}`)).count) same.push(p.label)
  }
  ok(!same.length, `все ${def.presets.length} видов рисуются и отличаются от соседнего${same.length ? ` — нет: ${same}` : ''}`)

  section('Корректирующий слой над фоном и фигурами')
  await h.reset()
  await h.page.waitForFunction(() => !!window.__background)
  const bg = await h.ev(() => window.__background.addBackground('bgGrid'))
  await h.set(bg, 'fill', [0.1, 0.38, 0.85, 1])
  await h.shape([1, 0.45, 0.1, 1], [220, 220], { radius: 110, position: [330, 420, 0] })
  await h.shape([0.55, 0.95, 0.2, 1], [200, 200], { radius: 100, position: [760, 960, 0] })
  await h.snap('scene0')
  const adj = await h.add('Adjust')
  const afx = await h.fx(adj, TYPE, { objects: 0 })
  await h.snap('flat')
  await h.fxSet(adj, TYPE, afx, { objects: 1 })
  await h.snap('scene')
  const a = [await h.px('scene0', 330 / 1080, 420 / 1350), await h.px('scene', 330 / 1080, 420 / 1350)]
  const b = [await h.px('scene0', 760 / 1080, 960 / 1350), await h.px('scene', 760 / 1080, 960 / 1350)]
  const touched = (p) => p[0].some((v, i) => i < 3 && Math.abs(v - p[1][i]) > 4)
  ok(touched(a) && touched(b), `свет на корректирующем меняет обе фигуры: ${a[0]} → ${a[1]}, ${b[0]} → ${b[1]}`)
  // Тень от круга ложится вниз-влево, от окна справа сверху
  const spot = [(330 - 85) / 1080, (420 + 125) / 1350]
  const [flat, cast] = [await h.px('flat', ...spot), await h.px('scene', ...spot)]
  ok(cast[2] < flat[2] - 8, `объект отбрасывает тень на фон вниз-влево: ${cast} темнее ${flat}`)
  await h.png('v3-c6-scene', 10)
  await h.reloadKeeps(10)
})
