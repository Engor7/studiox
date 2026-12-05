/// T3: эффект «Стабилизация» у видео — «Плавно» и «Штатив». Видео t3-shaky.mp4 — фото трясётся по известному закону
/// поверх медленной панорамы (scripts/make-track-fixture.mjs shaky), t3-shaky-car.mp4 — то же с машиной, проезжающей
/// через кадр. Место деталей фото на экране — по закону, матрице слоя и поправке эффекта; направление поправки
/// в шейдере — по настоящим пикселям. Тряска, панорама, края, скорость, анализ не стирается отменой, «Стоп»,
/// удаление эффекта до байта, разрез, перезагрузка. Запуск: node e2e/v3-t3.mjs | tail -30
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const law = JSON.parse(fs.readFileSync(path.join(FIX, 't3-shaky.json'), 'utf8'))
/** Детали фона на фото: камни, вода, склон */
const DETAILS = [[700, 650], [1003, 650], [1330, 742], [960, 500], [1150, 600]]
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / Math.max(1, a.length))
/** Сглаживание Гауссом σ кадров (края — по имеющимся) */
const gauss = (v, sigma) => v.map((_, i) => {
  let s = 0, w = 0
  for (let j = Math.max(0, i - Math.ceil(3 * sigma)); j <= Math.min(v.length - 1, i + Math.ceil(3 * sigma)); j++) {
    const k = Math.exp(-((j - i) ** 2) / (2 * sigma * sigma))
    s += k * v[j]; w += k
  }
  return s / w
})

await smoke(async (h) => {
  const page = h.page
  const fxOf = async (vid) => (await h.clip(vid))?.effects.find((e) => e.type === 'stabilize')?.id ?? null
  const fp = (fx, key) => `fx:stabilize:${fx}.${key}`
  const runs = () => h.ev(async () => (await import('/src/lib/stabilize.ts')).useStab.getState().runs)
  const running = () => h.ev(async () => !!(await import('/src/lib/stabilize.ts')).useStab.getState().run)
  const analysedOf = (vid) => page.waitForFunction((vid) => !!window.__editor.getState().clips.find((c) => c.id === vid)?.motion, vid, { timeout: 30000 })
  /** «Добавить эффект» → «Стабилизация» мышью */
  const addStab = async () => {
    await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
    await h.wait(100)
    await page.getByRole('button', { name: 'Стабилизация', exact: true }).click()
    await h.wait(100)
  }
  const setMode = async (fx, tripod) => {
    await page.locator(`[data-prop="${fp(fx, 'mode')}"] select`).selectOption(tripod ? '1' : '0')
    await h.wait(150)
  }
  /**
   * Где детали фото на экране на кадрах 0..119: закон даёт место в кадре файла, поправка эффекта (если он включён) —
   * место в слое, матрица слоя — на экране
   */
  const screen = (vid, pan = false) => h.ev(async ({ vid, law, DETAILS, pan }) => {
    const { baseSize } = await import('/src/lib/project.ts')
    const { stabFit, motionFrame } = await import('/src/lib/stabPath.ts')
    const { stabSettings } = await import('/src/lib/stabilize.ts')
    const S = window.__editor.getState(), P = S.project, v = S.clips.find((c) => c.id === vid), a = S.assets[v.assetId]
    const base = baseSize(a, P), k = base.w / law.width, L = Math.min(base.w, base.h)
    const st = stabSettings(v, P.fps)
    const fit = st && v.motion ? stabFit(v.motion, st) : null
    const out = []
    for (let f = 0; f < law.frames.length; f++) {
      const t = f / P.fps + 1e-6
      const m = window.__transform.worldMat4(S.clips, v, t, P.fps, P)
      const A = fit ? fit.A[motionFrame(v.motion.t, v.srcIn + (t - v.start))] : [1, 0, 0, 1, 0, 0]
      const Fr = law.frames[f], sh = pan ? [0, 0] : Fr.shake, r = pan ? 0 : Fr.r * Math.PI / 180
      const C = [Fr.pan[0] + sh[0], Fr.pan[1] + sh[1]]
      out.push(DETAILS.map(([qx, qy]) => {
        const x = qx - law.anchor[0], y = qy - law.anchor[1]
        const fx = C[0] + law.scale * (Math.cos(r) * x - Math.sin(r) * y), fy = C[1] + law.scale * (Math.sin(r) * x + Math.cos(r) * y)
        const l0 = (fx - law.width / 2) * k, l1 = (fy - law.height / 2) * k
        const lx = A[0] * l0 + A[2] * l1 + A[4] * L, ly = A[1] * l0 + A[3] * l1 + A[5] * L
        return [m[0] * lx + m[4] * ly + m[12], m[1] * lx + m[5] * ly + m[13]]
      }))
    }
    return out
  }, { vid, law, DETAILS, pan })
  /** Разница места деталей от кадра к кадру, среднеквадратичная, px */
  const jitter = (pos) => {
    const d = []
    for (let f = 1; f < pos.length; f++) for (let i = 0; i < DETAILS.length; i++) d.push(Math.hypot(pos[f][i][0] - pos[f - 1][i][0], pos[f][i][1] - pos[f - 1][i][1]))
    return rms(d)
  }
  /** Тряска поверх панорамы: панорама в законе — кубика по времени (smoothstep), её МНК-кубика по всем 4 с остаётся,
   *  синусы 1–5 Гц почти целиком уходят в остаток. Остаток — среднеквадратичный, px */
  const hf = (pos) => {
    const out = [], n = pos.length
    for (let i = 0; i < DETAILS.length; i++) for (const ax of [0, 1]) {
      const v = pos.map((p) => p[i][ax]), x = v.map((_, j) => 2 * j / (n - 1) - 1)
      const A = Array.from({ length: 4 }, (_, r) => Array.from({ length: 4 }, (_, c) => x.reduce((s, t) => s + t ** (r + c), 0)))
      const b = Array.from({ length: 4 }, (_, r) => x.reduce((s, t, j) => s + t ** r * v[j], 0))
      for (let c = 0; c < 4; c++) for (let r = c + 1; r < 4; r++) { const k = A[r][c] / A[c][c]; for (let q = c; q < 4; q++) A[r][q] -= k * A[c][q]; b[r] -= k * b[c] }
      const w = [0, 0, 0, 0]
      for (let r = 3; r >= 0; r--) w[r] = (b[r] - A[r].slice(r + 1).reduce((s, a, q) => s + a * w[r + 1 + q], 0)) / A[r][r]
      out.push(...v.map((y, j) => y - w.reduce((s, c, q) => s + c * x[j] ** q, 0)))
    }
    return rms(out)
  }
  /** Размах медленного движения по X: сглаженное с σ 10 кадров */
  const span = (pos) => rms(DETAILS.map((_, i) => { const lp = gauss(pos.map((p) => p[i][0]), 10); return Math.max(...lp) - Math.min(...lp) }))
  /** Средняя разница цвета середины кадра между соседними кадрами (фон стоит — разница мала) */
  const flicker = async (frames) => {
    let sum = 0
    for (const f of frames) {
      await h.snap('fa', f); await h.snap('fb', f + 1)
      sum += await h.ev(() => {
        const A = window.__snaps.fa, B = window.__snaps.fb
        let s = 0, n = 0
        for (let y = Math.floor(A.H * 0.25); y < A.H * 0.75; y += 2) for (let x = Math.floor(A.W * 0.25); x < A.W * 0.75; x += 2) {
          const i = (y * A.W + x) * 4
          s += Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2]); n += 3
        }
        return s / n
      })
    }
    return sum / frames.length
  }
  /** Углы и середины сторон кадра не цвета фона проекта (пурпурный) */
  const edges = async (frames) => {
    const bad = []
    for (const f of frames) {
      await h.snap('edge', f)
      const hit = await h.ev(() => {
        const { data, W, H } = window.__snaps.edge, out = []
        for (const [x, y] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) {
          const i = (Math.round((1 - y) * (H - 1)) * W + Math.round(x * (W - 1))) * 4
          if (data[i] > 180 && data[i + 1] < 90 && data[i + 2] > 180) out.push([x, y])
        }
        return out
      })
      if (hit.length) bad.push([f, hit])
    }
    return bad
  }
  const every = (step) => Array.from({ length: Math.ceil(120 / step) }, (_, i) => Math.min(119, i * step))
  const STRIP = [0, 15, 30, 45, 60, 75, 90, 105]
  const FLICK = [10, 30, 50, 70, 90]
  const open = async (file) => {
    await h.reset([1280, 720])
    await h.ev(() => window.__editor.getState().setProject({ background: '#ff00ff' }))
    const vid = await h.media(path.join(FIX, file))
    await h.ev(() => window.__editor.setState({ time: 0 }))
    await h.select(vid)
    await h.wait(300)
    return vid
  }

  let vid
  {
    section('Эффект «Стабилизация» у видео: анализ сам, «Штатив»')
    vid = await open('t3-shaky.mp4')
    await h.snap('before30', 30)
    const transform = async (id) => { const p = (await h.clip(id)).props; return JSON.stringify([p.position, p.scale, p.rotation, p.anchor]) }
    const own = await transform(vid)
    const layers = await h.ev(() => window.__editor.getState().clips.length)
    const raw = await screen(vid)
    const flick0 = await flicker(FLICK)
    await h.strip('v3-t3-before', STRIP, { width: 320, grid: 6 })
    const t0 = Date.now()
    await addStab()
    await analysedOf(vid)
    const ms = Date.now() - t0
    const fx = await fxOf(vid)
    ok(ms < 4000, `добавление эффекта → анализ 4 с видео 1280×720 готов за ${ms} мс (< 4000)`)
    ok(!!fx && (await h.ev(() => window.__editor.getState().clips.length)) === layers && !(await h.clip(vid)).link, '«Стабилизация» — эффект видео: новых слоёв и привязок нет')
    ok((await page.locator(`[data-prop="${fp(fx, 'smooth')}"] button[title*="анимацию"]`).count()) === 0, 'у параметров нет секундомера: ключей не будет')
    ok((await page.locator(`[data-effect="${fx}"] [data-prop*="rvIn"]`).count()) === 0 && (await page.locator(`[data-effect="${fx}"] [data-effect-masks]`).count()) === 0, 'в карточке нет «Перехода» и масок')
    await setMode(fx, true)
    const tri = await screen(vid)
    const j0 = jitter(raw), j1 = jitter(tri)
    ok(j1 <= 0.1 * j0, `«Штатив»: тряска от кадра к кадру ${j1.toFixed(2)} px против ${j0.toFixed(2)} px (${(j1 / j0 * 100).toFixed(1)}% ≤ 10%)`)
    const flick1 = await flicker(FLICK)
    ok(flick1 <= 0.5 * flick0, `«Штатив» по пикселям: соседние кадры почти совпадают — разница ${flick1.toFixed(1)} против ${flick0.toFixed(1)} без стабилизации`)
    await h.strip('v3-t3-tripod', STRIP, { width: 320, grid: 6 })
    let bad = await edges(every(5))
    ok(!bad.length, `«Штатив»: краёв нет ни на одном из ${every(5).length} кадров: ${JSON.stringify(bad)}`)
    const strong = await page.locator('[data-stab-strong]').textContent()
    ok(/Плавно/.test(strong), `«Штатив» на панораме советует «Плавно»: «${strong}» (увеличение ${await page.locator('[data-stab-zoom]').textContent()})`)
    await page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
    await h.shot('v3-t3-panel-tripod')
    ok((await transform(vid)) === own, 'позиция, масштаб и поворот видео не тронуты')

    section('Плавно: «Плавность» 60% — панорама есть, тряски нет')
    await setMode(fx, false)
    const typeSmooth = async (text) => {
      await page.locator(`[data-prop="${fp(fx, 'smooth')}"] [data-numfield]`).click()
      const input = page.locator(`[data-prop="${fp(fx, 'smooth')}"] input`)
      await input.fill(text)
      await input.press('Enter')
    }
    await typeSmooth('60')
    await h.wait(200)
    ok(Math.abs((await h.clip(vid)).props[fp(fx, 'smooth')].v - 0.6) < 1e-9, '«Плавность» 60% в карточке эффекта')
    const zoomText = await page.locator('[data-stab-zoom]').textContent()
    ok(/^\d+%$/.test(zoomText) && !(await page.locator('[data-stab-strong]').count()), `тихо: «Увеличение ${zoomText}», предупреждения нет`)
    const sm = await screen(vid), pan = await screen(vid, true)
    const h0 = hf(raw), h1 = hf(sm)
    ok(h1 <= 0.2 * h0, `«Плавно»: тряска поверх панорамы (1–5 Гц) ${h1.toFixed(2)} px против ${h0.toFixed(2)} px (${(h1 / h0 * 100).toFixed(1)}% ≤ 20%)`)
    const s0 = span(pan), s1 = span(sm)
    ok(s1 >= 0.85 * s0, `«Плавно»: размах панорамы ${s1.toFixed(0)} px из ${s0.toFixed(0)} px (${(s1 / s0 * 100).toFixed(0)}% ≥ 85%)`)
    await h.strip('v3-t3-smooth', STRIP, { width: 320, grid: 6 })
    bad = await edges(every(5))
    ok(!bad.length, `«Плавно»: краёв нет: ${JSON.stringify(bad)}`)
    await page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
    await h.shot('v3-t3-panel')

    section('Смена настроек без нового анализа; отмена не стирает анализ')
    const before = await runs()
    const t = await h.ev(async (vid) => {
      const { stabFit } = await import('/src/lib/stabPath.ts')
      const v = window.__editor.getState().clips.find((c) => c.id === vid)
      const t0 = performance.now()
      stabFit(v.motion, { mode: 'smooth', smooth: 0.2, rotate: true, edges: false })
      return performance.now() - t0
    }, vid)
    ok(t < 200, `60% → 20%: поправка всего клипа пересчитана за ${t.toFixed(1)} мс (< 200)`)
    await typeSmooth('40'); await h.wait(400)
    ok((await runs()) === before, `анализ не запускался заново (запусков воркера: ${before})`)
    let undos = 0
    while ((await fxOf(vid)) && undos < 12) { await h.undo(); undos++ }
    await h.wait(300)
    ok(!(await fxOf(vid)) && !!(await h.clip(vid)).motion && (await runs()) === before, `отмена до добавления эффекта (${undos} шагов): эффекта нет, а анализ у видео остался`)
    await h.ev((n) => { for (let i = 0; i < n; i++) window.__history.redo() }, undos)
    await h.wait(300)
    ok(!!(await fxOf(vid)) && (await runs()) === before, 'повтор возвращает эффект без нового анализа')

    section('Удаление эффекта: кадр как до него до байта')
    await page.locator(`[data-effect="${fx}"] button[title="Удалить эффект"]`).click()
    await h.wait(200)
    ok(!(await fxOf(vid)), 'эффект удалён')
    await h.snap('removed30', 30)
    await h.same('before30', 'removed30', 'кадр 30 без эффекта равен кадру до него до байта')
    await h.undo()
    ok(!!(await fxOf(vid)), 'удаление отменяется одним шагом')

    section('Разрез: обе части стабилизированы, кадр не меняется')
    await h.snap('whole90', 90)
    const right = await h.ev((vid) => { window.__history.checkpoint(); const r = window.__cuts.splitClip(vid, 2); window.__history.checkpoint(); return r }, vid)
    await h.wait(100)
    ok(!!right && !!(await fxOf(right)) && !!(await h.clip(right)).motion, 'у правой части тот же эффект и анализ')
    await h.snap('half90', 90)
    await h.same('whole90', 'half90', 'кадр 90 после разреза до байта прежний')
    await h.undo()
    await h.select(vid)

    section('Только у видео')
    const photo = await h.photo()
    await h.select(photo)
    await h.wait(200)
    await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
    await h.wait(100)
    ok((await page.getByRole('button', { name: 'Стабилизация', exact: true }).count()) === 0, 'у фотографии в списке эффектов «Стабилизации» нет')
    await page.keyboard.press('Escape')
    await h.ev((id) => { window.__history.checkpoint(); window.__edit.removeClip(id); window.__history.checkpoint() }, photo)
  }

  {
    section('С машиной: крупный движущийся объект не сбивает «Штатив»')
    const car = await open('t3-shaky-car.mp4')
    const raw = await screen(car)
    await addStab()
    await analysedOf(car)
    const fx = await fxOf(car)
    await setMode(fx, true)
    const tri = await screen(car)
    const j0 = jitter(raw), j1 = jitter(tri)
    ok(j1 <= 0.15 * j0, `с машиной «Штатив»: тряска ${j1.toFixed(2)} px против ${j0.toFixed(2)} px (${(j1 / j0 * 100).toFixed(1)}% ≤ 15%)`)
    await h.strip('v3-t3-car', STRIP, { width: 320, grid: 6 })
    const bad = await edges(every(10))
    ok(!bad.length, `с машиной краёв нет: ${JSON.stringify(bad)}`)

    section('«Стоп» во время анализа')
    await page.locator(`[data-effect="${fx}"] button[title="Удалить эффект"]`).click()
    await h.patch(car, { motion: null })
    await h.select(car)
    await h.wait(200)
    await addStab()
    await page.waitForFunction(async () => ((await import('/src/lib/stabilize.ts')).useStab.getState().run?.frame ?? 0) > 10, null, { timeout: 10000 })
    const t0 = Date.now()
    await page.locator('[data-stab-stop]').click()
    await page.waitForFunction(async () => !(await import('/src/lib/stabilize.ts')).useStab.getState().run, null, { timeout: 5000, polling: 10 })
    const ms = Date.now() - t0
    await h.wait(500)
    ok(ms <= 200 && !(await running()) && !(await h.clip(car)).motion, `«Стоп» через ${ms} мс (≤ 200): анализа нет, сам не начинается`)
    ok((await page.locator('[data-stab-analyse]').count()) === 1, 'в карточке — «Анализировать»')
    await page.locator('[data-stab-analyse]').click()
    await analysedOf(car)
    await setMode(await fxOf(car), true)
    await h.select(car)
    await h.reloadKeeps(30)
  }
})
