/// T2 (переделка 2026-11-23): «Держать в кадре» — переключатель в «Трекинге» видео, без слоя «Камера» и ключей.
/// Камера за фарой машины: спокойствие, запаздывание, точка в «Где держать», кольцо мышью, без пустых краёв,
/// собственные значения видео, выключение до байта, перезагрузка. Запуск: node e2e/v3-t2.mjs | tail -30
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const acc = (a) => Math.max(...a.slice(2).map((v, i) => Math.abs(v - 2 * a[i + 1] + a[i])))
  /** Сдвиг (кадры), при котором путь камеры лучше всего совпадает с путём объекта */
  const lagOf = (cam, obj) => {
    const n = cam.length, mean = (a) => a.reduce((s, v) => s + v, 0) / a.length
    const c = cam.map((v) => v - mean(cam)), o = obj.map((v) => v - mean(obj))
    let best = 0, top = -Infinity
    for (let s = -15; s <= 15; s++) {
      let sum = 0, cnt = 0
      for (let i = 0; i < n; i++) if (i + s >= 0 && i + s < n) { sum += c[i + s] * o[i]; cnt++ }
      if (sum / cnt > top) { top = sum / cnt; best = s }
    }
    return best
  }
  /** Углы и середины сторон кадра не цвета фона (фон проекта — пурпурный) */
  const edgesFilled = async (frames) => {
    const bad = []
    for (const f of frames) {
      await h.snap('edge', f)
      const hit = await h.ev(() => {
        const { data, W, H } = window.__snaps.edge, out = []
        for (const [x, y] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) {
          const i = (Math.round((1 - y) * (H - 1)) * W + Math.round(x * (W - 1))) * 4
          if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) out.push([x, y])
        }
        return out
      })
      if (hit.length) bad.push([f, hit])
    }
    return bad
  }
  /** Путь камеры, точка на экране и её место без поправки — по кадрам слоя */
  const paths = (car) => h.ev(async (car) => {
    const { reframeFrames, reframeSolve } = await import('/src/lib/follow.ts')
    const { trackAt, trackLocal } = await import('/src/lib/trackData.ts')
    const S = window.__editor.getState(), P = S.project, v = S.clips.find((c) => c.id === car)
    const d = reframeFrames(v, v.reframe, S.clips, P.fps, P), sol = reframeSolve(v, S.clips, P.fps, P)
    const tr = v.tracks.find((t) => t.id === v.reframe.trackId)
    const out = { cx: Array.from(sol.x), zoom: Array.from(sol.zoom), raw: Array.from(d.qx), known: Array.from(d.known), sx: [], sy: [], free: { x: [], y: [] } }
    for (let k = 0; k < d.qx.length; k++) {
      const t = v.start + k / P.fps + 1e-6
      const m = window.__transform.worldMat4(S.clips, v, t, P.fps, P), p = trackAt(tr, v.srcIn + (t - v.start))
      const [lx, ly] = trackLocal(tr, p.x, p.y, P)
      out.sx.push(m[0] * lx + m[4] * ly + m[12]); out.sy.push(m[1] * lx + m[5] * ly + m[13])
      // Кадры, где камера не упирается в край видео: там точка обязана стоять в «Где держать»
      const z = sol.zoom[k]
      for (const [ax, q, lo, hi, size, c] of [['x', d.qx, d.L, d.R, P.width, sol.x], ['y', d.qy, d.T, d.B, P.height, sol.y]]) {
        const want = v.reframe.hold[ax === 'x' ? 0 : 1] * size - z * q[k]
        if (d.known[k] && want > size - z * hi[k] + 0.5 && want < -z * lo[k] - 0.5) out.free[ax].push(k)
      }
    }
    return out
  }, car)

  section('Держать фару в кадре: точка на фаре → «Держать в кадре», «Приблизить» 130%')
  await h.reset([1080, 1920])
  await h.ev(() => window.__editor.getState().setProject({ background: '#ff00ff' }))
  const car = await h.media(path.join(FIX, 'c2-car.mp4'))
  await h.select(car)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  // Видео 854×480 вписано по ширине кадра 1080×1920: фара — 0,715 / 0,30 кадра видео
  const vy0 = (1920 - 1080 * 480 / 854) / 2 / 1920, vh = 1080 * 480 / 854 / 1920
  await h.drag([0.5, 0.5], [0.715, vy0 + 0.30 * vh])
  await h.wait(200)
  await page.locator('[data-track-run="all"]').click()
  await page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout: 30000 })
  await h.snap('warm', 40); await h.snap('noframe', 15)
  const own = JSON.stringify((await h.clip(car)).props)
  const n0 = await h.ev(() => window.__editor.getState().clips.length)
  await page.locator('[data-reframe-toggle] [role=switch]').click()
  await h.wait(200)
  await page.locator('[data-reframe-zoom] input').fill('1.3')
  await h.wait(200)
  const v = await h.clip(car)
  ok(!!v.reframe && v.reframe.trackId === v.tracks[0].id && v.reframe.zoom === 1.3 && (await h.ev(() => window.__editor.getState().clips.length)) === n0 && !v.link,
    '«Держать в кадре» у самого видео: «Точка 1», 130%, новых слоёв и привязок нет')
  const n = await h.ev((car) => { const S = window.__editor.getState(); return Math.round(S.clips.find((c) => c.id === car).duration * S.project.fps) }, car)
  await h.strip('v3-t2-car', Array.from({ length: 8 }, (_, i) => Math.round(i * (n - 1) / 7)), { width: 270, cols: 8 })
  const bad = await edgesFilled(Array.from({ length: Math.ceil(n / 10) }, (_, i) => Math.min(n - 1, i * 10)))
  ok(!bad.length, `без пустых краёв: пурпурного по краям нет ${JSON.stringify(bad)}`)
  let p = await paths(car)
  const aCam = acc(p.cx), aRaw = acc(p.raw.map((q, i) => q * p.zoom[i]))
  ok(aCam * 4 <= aRaw, `камера спокойная: ускорение ${aCam.toFixed(1)} против ${aRaw.toFixed(1)} px/кадр² у сырого трека`)
  const lag = lagOf(p.cx.map((c, i) => (540 - c) / p.zoom[i]), p.raw)
  ok(Math.abs(lag) <= 6, `запаздывание ${lag} кадров (≤ 6)`)
  await page.locator('[data-reframe-smooth] input').fill('0')
  await h.wait(200)
  p = await paths(car)
  const errOf = (p, hold) => [...p.free.x.map((k) => Math.abs(p.sx[k] - hold[0] * 1080)), ...p.free.y.map((k) => Math.abs(p.sy[k] - hold[1] * 1920))]
  let e = errOf(p, (await h.clip(car)).reframe.hold)
  ok(e.length >= 30 && Math.max(...e) <= 10.8, `плавность 0: фара в «Где держать» ±1% ширины на ${e.length} осях-кадрах без упора, наибольшее ${Math.max(...e).toFixed(2)} px`)
  // Кольцо «Где держать» мышью: в треть кадра
  const hb = await page.locator('[data-camera-hold-handle]').boundingBox(), a = await h.at(0, 0), z = await h.at(1, 1)
  const from = [(hb.x + hb.width / 2 - a.x) / (z.x - a.x), (hb.y + hb.height / 2 - a.y) / (z.y - a.y)]
  await h.drag(from, [0.33, from[1]])
  const hold = (await h.clip(car)).reframe.hold
  p = await paths(car)
  const ex = p.free.x.map((k) => Math.abs(p.sx[k] - hold[0] * 1080))
  ok(Math.abs(hold[0] - 0.33) < 0.005 && ex.length > 0 && Math.max(...ex) <= 10.8, `кольцо перетащено в ${(hold[0] * 100).toFixed(1)}% ширины: фара там (±${Math.max(...ex).toFixed(2)} px)`)
  await h.undo()
  ok(Math.abs((await h.clip(car)).reframe.hold[0] - 0.5) < 1e-9, 'перенос кольца отменяется одним шагом')
  await page.locator('[data-reframe-smooth] input').fill('0.5')
  await h.select(car); await h.wait(200)
  await page.locator('[data-reframe-card]').scrollIntoViewIfNeeded(); await h.shot('v3-t2-car-panel')
  ok(JSON.stringify((await h.clip(car)).props) === own, 'собственные значения видео не изменились, ключей нет')
  await page.locator('[data-reframe-toggle] [role=switch]').click()
  await h.wait(200)
  await h.snap('off', 15)
  ok(!(await h.clip(car)).reframe, '«Держать в кадре» выключено')
  // Прогрев декодера: первый снимок после перемотки может прийти с соседним кадром видео, пока поток не догнал
  await h.snap('warm', 40); await h.snap('off', 15)
  await h.same('noframe', 'off', 'без «Держать в кадре» кадр как до него до байта')
  await h.undo()
  ok(!!(await h.clip(car)).reframe, 'выключение отменяется одним шагом')
  await h.select(car)
  await h.reloadKeeps(20)
})
