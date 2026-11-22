/// T2: «камера за объектом» по точечному треку T1 (трек объекта и автокадр сняты пользователем 2026-11-22).
/// Камера за фарой машины: спокойствие, запаздывание, деталь в «Где держать», ручка мышью, без пустых краёв,
/// собственные ключи видео, удаление камеры до байта, перезагрузка. Запуск: node e2e/v3-t2.mjs | tail -30
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'


await smoke(async (h) => {
  const page = h.page
  const camOf = (vid) => h.ev((vid) => window.__editor.getState().clips.find((c) => c.kind === 'null' && c.camera?.videoId === vid)?.id ?? null, vid)
  /** Мировая точка слоя на кадре проекта n, пиксели кадра */
  const worldAt = (id, n, local = [0, 0, 0]) => h.ev(({ id, n, local }) => {
    const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id), P = S.project
    const m = window.__transform.worldMat4(S.clips, c, n / P.fps + 1e-6, P.fps, P)
    const [x, y, z] = local
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13]]
  }, { id, n, local })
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
    let bad = []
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

  {
    section('Камера за машиной: точечный трек T1 на фаре → «Камера за объектом», «Приблизить» 130%')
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
    const tid = await h.ev(() => window.__editor.getState().clips.find((c) => c.kind === 'null' && c.tracker)?.id)
    await h.snap('nocam', 15)
    const own = JSON.stringify((await h.clip(car)).props)
    await page.locator('[data-follow-camera]').click()
    await h.wait(200)
    await page.locator('[data-camera-zoom] input').fill('1.3')
    await h.wait(200)
    const cam = await camOf(car)
    ok(!!cam && (await h.clip(cam)).camera.trackId === tid && (await h.clip(cam)).camera.zoom === 1.3, '«Камера за объектом» идёт за «Треком», приближение 130%')
    await h.select(car)
    const n = await h.ev((car) => { const S = window.__editor.getState(); return Math.round(S.clips.find((c) => c.id === car).duration * S.project.fps) }, car)
    await h.strip('v3-t2-car', Array.from({ length: 8 }, (_, i) => Math.round(i * (n - 1) / 7)), { width: 270, cols: 8 })
    const bad = await edgesFilled(Array.from({ length: Math.ceil(n / 10) }, (_, i) => Math.min(n - 1, i * 10)))
    ok(!bad.length, `с «Без пустых краёв» чёрного (фона) по краям нет: ${JSON.stringify(bad)}`)
    /** Отклонение детали от «Где держать» по осям, где край видео не упирается (желаемое место камеры внутри пределов) */
    const holdError = () => h.ev(async ({ cam, tid }) => {
      const { cameraFrames } = await import('/src/lib/cameraKeys.ts')
      const S = window.__editor.getState(), P = S.project, c = S.clips.find((x) => x.id === cam), tr = S.clips.find((x) => x.id === tid)
      const d = cameraFrames(c, c.camera, S.clips, P, S.assets)
      const out = { x: [], y: [] }
      for (let f = 0; f < d.qx.length; f++) {
        if (!d.known[f]) continue
        const m = window.__transform.worldMat4(S.clips, tr, f / P.fps + 1e-6, P.fps, P)
        const cm = window.__transform.worldMat4(S.clips, c, f / P.fps + 1e-6, P.fps, P), z = Math.hypot(cm[0], cm[1])
        for (const [ax, q, lo, hi, size] of [['x', d.qx, d.L, d.R, P.width], ['y', d.qy, d.T, d.B, P.height]]) {
          const want = c.camera.hold[ax === 'x' ? 0 : 1] * size - z * q[f]
          if (want > size - z * hi[f] + 0.5 && want < -z * lo[f] - 0.5) out[ax].push(Math.abs(m[ax === 'x' ? 12 : 13] - c.camera.hold[ax === 'x' ? 0 : 1] * size))
        }
      }
      return out
    }, { cam, tid })
    // Плавность 50%: камера не повторяет тряску трека и не отстаёт от него
    const pathsOf = () => h.ev(async ({ cam }) => {
      const { cameraFrames } = await import('/src/lib/cameraKeys.ts')
      const S = window.__editor.getState(), P = S.project, c = S.clips.find((x) => x.id === cam)
      const d = cameraFrames(c, c.camera, S.clips, P, S.assets), out = { cx: [], raw: [], zoom: [] }
      for (let f = 0; f < d.qx.length; f++) {
        const cm = window.__transform.worldMat4(S.clips, c, f / P.fps + 1e-6, P.fps, P), z = Math.hypot(cm[0], cm[1])
        out.cx.push(cm[12]); out.zoom.push(z); out.raw.push(d.qx[f])
      }
      return out
    }, { cam })
    const p = await pathsOf()
    const aCam = acc(p.cx), aRaw = acc(p.raw.map((q, i) => q * p.zoom[i]))
    ok(aCam * 4 <= aRaw, `камера спокойная: ускорение ${aCam.toFixed(1)} против ${aRaw.toFixed(1)} px/кадр² у сырого трека (в ${(aRaw / aCam).toFixed(1)} раз)`)
    const lag = lagOf(p.cx.map((c, i) => (540 - c) / p.zoom[i]), p.raw)
    ok(Math.abs(lag) <= 6, `запаздывание камеры ${lag} кадров (≤ 6)`)
    let e = await holdError()
    const med = (a) => [...a].sort((p, q) => p - q)[a.length >> 1] ?? 0
    console.log(`  плавность 50%: деталь от точки по X — медиана ${med(e.x).toFixed(1)}, наибольшее ${Math.max(0, ...e.x).toFixed(1)} px (${e.x.length} кадров без упора); по Y без упора ${e.y.length}`)
    await page.locator('[data-camera-smooth] input').fill('0')
    await h.wait(200)
    e = await holdError()
    const all = [...e.x, ...e.y]
    ok(all.length >= 30 && Math.max(...all) <= 10.8, `плавность 0: деталь в «Где держать» ±1% ширины на ${all.length} осях-кадрах без упора, наибольшее ${Math.max(...all).toFixed(2)} px`)
    // Ручка «Где держать» мышью: в треть кадра
    const hb = await page.locator('[data-camera-hold-handle]').boundingBox(), a = await h.at(0, 0), z = await h.at(1, 1)
    const from = [(hb.x + hb.width / 2 - a.x) / (z.x - a.x), (hb.y + hb.height / 2 - a.y) / (z.y - a.y)]
    await h.drag(from, [0.33, from[1]])
    const hold = (await h.clip(cam)).camera.hold
    e = await holdError()
    ok(Math.abs(hold[0] - 0.33) < 0.005 && e.x.length > 0 && Math.max(...e.x) <= 10.8, `ручка перетащена в ${(hold[0] * 100).toFixed(1)}% ширины: деталь теперь там (±${Math.max(...e.x).toFixed(2)} px)`)
    await h.undo()
    ok(Math.abs((await h.clip(cam)).camera.hold[0] - 0.5) < 1e-9, 'перенос точки отменяется одним шагом')
    await page.locator('[data-camera-smooth] input').fill('0.5')
    await h.select(car); await h.wait(200)
    await page.locator('[data-camera-card]').scrollIntoViewIfNeeded(); await h.shot('v3-t2-car-panel')
    ok(JSON.stringify((await h.clip(car)).props) === own, 'собственные ключи и значения видео не изменились')
    await page.locator('[data-camera-remove]').click()
    await h.wait(200)
    await h.snap('removed', 15)
    ok(!(await camOf(car)) && !(await h.clip(car)).link, 'Null «Камера» удалён, видео отвязано')
    await h.same('nocam', 'removed', 'без камеры кадр как до неё до байта')
    await h.undo()
    ok(!!(await camOf(car)) && (await h.clip(car)).link === cam, 'удаление камеры отменяется одним шагом')
    await h.select(car)
    await h.reloadKeeps(20)
  }
})
