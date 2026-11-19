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

  section('Круг света мышью')
  await h.fxSet(id, TYPE, fx, { pattern: 0, angle: 50, soft: 28, cx: 0.46, cy: 0.55, size: 0.55 })
  await h.ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
  await h.wait(300)
  const at = async (name) => {
    const box = await h.page.locator(`[data-fx-handle="${name}"]`).boundingBox()
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  const along = async (from, path) => {
    await h.page.mouse.move(...from)
    await h.page.mouse.down()
    for (const p of path) await h.page.mouse.move(...p)
  }
  const drag = async (from, path) => {
    await along(from, path)
    await h.page.mouse.up()
    await h.wait()
  }
  const line = (from, d) => Array.from({ length: 8 }, (_, i) => [from[0] + d[0] * (i + 1) / 8, from[1] + d[1] * (i + 1) / 8])
  const value = (key) => h.ev(({ id, fx, key }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:windowLight:${fx}.${key}`].v, { id, fx, key })
  // Солнце на круге стоит по углу поворота: 50° по часовой от «вверх», на расстоянии радиуса
  const [c0, k0] = [await at('center'), await at('dial')]
  const r0 = Math.hypot(k0[0] - c0[0], k0[1] - c0[1]), dir0 = Math.atan2(k0[0] - c0[0], c0[1] - k0[1]) * 180 / Math.PI
  ok(Math.abs(dir0 - 50) < 1, `солнце на круге под углом поворота: ${dir0.toFixed(2)}° при 50°`)
  await drag(c0, line(c0, [100, 0]))
  const cx = await value('cx')
  // 100 точек экрана в долях ширины слоя: ширина слоя на экране — по радиусу круга (0,55 половины диагонали)
  const layerW = r0 / 0.55 / Math.hypot(1080, 1350) * 2 * 1080
  ok(Math.abs(cx - (0.46 + 100 / layerW)) < 0.004, `центр уехал на 100 точек: X ${cx.toFixed(4)}, ждали ${(0.46 + 100 / layerW).toFixed(4)}`)
  // Солнце наружу на 60 точек: размер растёт в (r + 60) / r раз, поворот тот же
  const [c1, k1] = [await at('center'), await at('dial')]
  const out = [(k1[0] - c1[0]) / r0, (k1[1] - c1[1]) / r0]
  await drag(k1, line(k1, [out[0] * 60, out[1] * 60]))
  const [size, angle1] = [await value('size'), await value('angle')]
  ok(Math.abs(size - 0.55 * (r0 + 60) / r0) < 0.004 && Math.abs(angle1 - 50) < 0.5, `солнце наружу: размер ${size.toFixed(4)} (ждали ${(0.55 * (r0 + 60) / r0).toFixed(4)}), поворот ${angle1.toFixed(2)}°`)
  // Одно движение по дуге и наружу: сразу и поворот на +40°, и размер ×1,25; подпись видна во время тяги
  const [c2, k2] = [await at('center'), await at('dial')]
  const r2 = Math.hypot(k2[0] - c2[0], k2[1] - c2[1])
  const arc = Array.from({ length: 16 }, (_, i) => {
    const t = (i + 1) / 16, a = (50 + 40 * t) * Math.PI / 180, r = r2 * (1 + 0.25 * t)
    return [c2[0] + Math.sin(a) * r, c2[1] - Math.cos(a) * r]
  })
  await along(k2, arc)
  await h.wait()
  const readout = await h.page.locator('[data-fx-readout]').textContent()
  await h.shot('v3-c6-dial-drag')
  await h.page.mouse.up()
  await h.wait()
  const [size2, angle2] = [await value('size'), await value('angle')]
  ok(Math.abs(angle2 - 90) < 0.5 && Math.abs(size2 - size * 1.25) < 0.005 && readout === `${Math.round(size2 * 100)}% · 90°`,
    `одной тягой: поворот ${angle2.toFixed(2)}° (ждали 90), размер ${size2.toFixed(4)} (ждали ${(size * 1.25).toFixed(4)}), подпись «${readout}»`)
  // Круг взят слева, в стороне от солнца (низ круга под таймлайном): поворот от точки захвата, без скачка; ⇧ — шаг 15°
  const [c3, k3] = [await at('center'), await at('dial')]
  const r3 = Math.hypot(k3[0] - c3[0], k3[1] - c3[1])
  const ringAt = (deg) => [c3[0] + Math.sin(deg * Math.PI / 180) * r3, c3[1] - Math.cos(deg * Math.PI / 180) * r3]
  await h.page.keyboard.down('Shift')
  await drag(ringAt(250), Array.from({ length: 12 }, (_, i) => ringAt(250 + 22 * (i + 1) / 12)))
  await h.page.keyboard.up('Shift')
  const [size3, angle3] = [await value('size'), await value('angle')]
  ok(Math.abs(angle3 - 105) < 1e-6 && Math.abs(size3 - size2) < 0.003, `круг в стороне с ⇧: поворот ${angle3}° (90 + 22 → по 15° = 105), размер ${size3.toFixed(4)} не изменился`)
  await h.undo()
  ok(Math.abs(await value('angle') - 90) < 0.5, 'одна отмена возвращает поворот до тяги круга')
  ok(await h.page.locator('[data-fx-ring]').count() === 1 && await h.page.locator('[data-fx-readout]').count() === 0, 'круг на месте, подпись только во время тяги')
  await h.shot('v3-c6-dial')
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
