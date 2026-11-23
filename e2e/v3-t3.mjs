/// T3: стабилизация «Плавно» и «Штатив». Видео t3-shaky.mp4 — фото трясётся по известному закону поверх медленной
/// панорамы (scripts/make-track-fixture.mjs shaky), t3-shaky-car.mp4 — то же с машиной, проезжающей через кадр.
/// Стабилизация — поле видео (поправка внутри слоя, без отдельного слоя и ключей). Место деталей фото на экране
/// считается по закону и матрице видео: тряска, панорама, края, скорость, «Стоп», «Убрать» до байта, разрез, перезагрузка. Запуск: node e2e/v3-t3.mjs | tail -30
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
  const stabOf = async (vid) => (await h.clip(vid))?.stab ?? null
  const stabbed = (vid) => page.waitForFunction((vid) => !!window.__editor.getState().clips.find((c) => c.id === vid)?.stab, vid, { timeout: 30000 })
  const runs = () => h.ev(async () => (await import('/src/lib/stabilize.ts')).useStab.getState().runs)
  const running = () => h.ev(async () => !!(await import('/src/lib/stabilize.ts')).useStab.getState().run)
  /** Где детали фото на экране на кадрах 0..119: закон даёт место в кадре файла, матрица видео — на экране */
  const screen = (vid, pan = false) => h.ev(async ({ vid, law, DETAILS, pan }) => {
    const { baseSize } = await import('/src/lib/project.ts')
    const S = window.__editor.getState(), P = S.project, v = S.clips.find((c) => c.id === vid), a = S.assets[v.assetId]
    const k = baseSize(a, P).w / law.width
    const out = []
    for (let f = 0; f < law.frames.length; f++) {
      const m = window.__transform.worldMat4(S.clips, v, f / P.fps + 1e-6, P.fps, P)
      const L = law.frames[f], sh = pan ? [0, 0] : L.shake, r = pan ? 0 : L.r * Math.PI / 180
      const C = [L.pan[0] + sh[0], L.pan[1] + sh[1]]
      out.push(DETAILS.map(([qx, qy]) => {
        const x = qx - law.anchor[0], y = qy - law.anchor[1]
        const fx = C[0] + law.scale * (Math.cos(r) * x - Math.sin(r) * y), fy = C[1] + law.scale * (Math.sin(r) * x + Math.cos(r) * y)
        const lx = (fx - law.width / 2) * k, ly = (fy - law.height / 2) * k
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
      // Нормальные уравнения кубики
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
    section('Штатив: «Стабилизировать» → «Штатив» на трясущемся видео с панорамой')
    vid = await open('t3-shaky.mp4')
    await h.snap('before30', 30)
    const own = JSON.stringify((await h.clip(vid)).props)
    const raw = await screen(vid)
    await h.strip('v3-t3-before', STRIP, { width: 320, grid: 6 })
    const t0 = Date.now()
    const layers = await h.ev(() => window.__editor.getState().clips.length)
    await page.locator('[data-stabilize]').click()
    await stabbed(vid)
    const ms = Date.now() - t0
    ok(ms < 4000, `анализ 4 с видео 1280×720: ${ms} мс (< 4000)`)
    ok((await stabOf(vid)).mode === 'smooth' && (await h.ev(() => window.__editor.getState().clips.length)) === layers && !(await h.clip(vid)).link,
      'после анализа стабилизация — у самого видео, режим «Плавно»; новых слоёв и привязок нет')
    ok(JSON.stringify((await h.clip(vid)).props) === own, 'позиция, масштаб и поворот видео не тронуты, ключей нет')
    await page.locator('[data-stab-mode] button', { hasText: 'Штатив' }).click()
    await h.wait(200)
    ok((await stabOf(vid)).mode === 'tripod', 'режим «Штатив» мышью')
    const tri = await screen(vid)
    const j0 = jitter(raw), j1 = jitter(tri)
    ok(j1 <= 0.1 * j0, `«Штатив»: тряска от кадра к кадру ${j1.toFixed(2)} px против ${j0.toFixed(2)} px (${(j1 / j0 * 100).toFixed(1)}% ≤ 10%)`)
    const drift = Math.max(...tri.map((p) => Math.max(...p.map((q, i) => Math.hypot(q[0] - tri[0][i][0], q[1] - tri[0][i][1])))))
    console.log(`  «Штатив»: деталь уходит от места на кадре 0 не дальше ${drift.toFixed(2)} px за 4 с`)
    await h.strip('v3-t3-tripod', STRIP, { width: 320, grid: 6 })
    let bad = await edges(every(5))
    ok(!bad.length, `«Штатив»: краёв нет ни на одном из ${every(5).length} кадров: ${JSON.stringify(bad)}`)
    const status = await page.locator('[data-stab-status]').textContent()
    const zt = await page.locator('[data-stab-zoom]').textContent()
    ok(/Плавно/.test(status) && parseInt(zt) > 125, `«Штатив» на панораме (${zt}) советует «Плавно»: «${status}»`)
    await h.shot('v3-t3-panel-tripod')

    section('Видео со стабилизацией уменьшили и сдвинули — оно так же ровное')
    const P = await h.ev(() => window.__editor.getState().project)
    await h.set(vid, 'scale', [0.6, 0.6, 1])
    await h.set(vid, 'position', [P.width * 0.4, P.height * 0.55, 0])
    const moved = await screen(vid)
    const jm = jitter(moved)
    ok(jm <= 0.1 * j0 * 0.6, `масштаб 60% и сдвиг: тряска ${jm.toFixed(2)} px против ${(j0 * 0.6).toFixed(2)} px у такого же исходного`)
    await h.undo(2)
    await h.wait(100)

    section('Плавно: «Плавность» 60% — панорама есть, тряски нет')
    await page.locator('[data-stab-mode] button', { hasText: 'Плавно' }).click()
    await h.wait(100)
    await page.locator('[data-stab-smooth] input').fill('0.6')
    await h.wait(200)
    ok(Math.abs((await stabOf(vid)).smooth - 0.6) < 1e-9, '«Плавность» 60% мышью')
    const zoomText = await page.locator('[data-stab-zoom]').textContent()
    ok(/^\d+%$/.test(zoomText) && !(await page.locator('[data-stab-strong]').count()), `в шапке тихо увеличение «${zoomText}», предупреждения нет`)
    const sm = await screen(vid), pan = await screen(vid, true)
    const h0 = hf(raw), h1 = hf(sm)
    ok(h1 <= 0.2 * h0, `«Плавно»: тряска поверх панорамы (1–5 Гц) ${h1.toFixed(2)} px против ${h0.toFixed(2)} px (${(h1 / h0 * 100).toFixed(1)}% ≤ 20%)`)
    const s0 = span(pan), s1 = span(sm)
    ok(s1 >= 0.85 * s0, `«Плавно»: размах панорамы ${s1.toFixed(0)} px из ${s0.toFixed(0)} px (${(s1 / s0 * 100).toFixed(0)}% ≥ 85%)`)
    await h.strip('v3-t3-smooth', STRIP, { width: 320, grid: 6 })
    bad = await edges(every(5))
    ok(!bad.length, `«Плавно»: краёв нет: ${JSON.stringify(bad)}`)

    section('Смена «Плавности» без нового анализа')
    const before = await runs()
    const t = await h.ev(async (vid) => {
      const { setStabOptions } = await import('/src/lib/stabilize.ts')
      const S = window.__editor, P = S.getState().project
      const at = () => window.__transform.worldMat4(S.getState().clips, S.getState().clips.find((c) => c.id === vid), 30 / P.fps + 1e-6, P.fps, P)
      const old = at()
      const t0 = performance.now()
      setStabOptions(vid, { smooth: 0.2 })
      const now = at()
      return { ms: performance.now() - t0, changed: now.some((v, i) => Math.abs(v - old[i]) > 1e-6) }
    }, vid)
    ok(t.changed && t.ms < 200, `60% → 20%: поправка пересчитана за ${t.ms.toFixed(1)} мс (< 200)`)
    await page.locator('[data-stab-smooth] input').fill('0.4')
    await h.wait(200)
    ok((await runs()) === before, `анализ не запускался заново (запусков воркера: ${before})`)
    await page.locator('[data-stab-smooth] input').fill('0.6')
    await h.wait(200)
    await page.locator('[data-stab-card]').scrollIntoViewIfNeeded()
    await h.shot('v3-t3-panel')

    section('«Убрать»: кадр как до стабилизации, свои ключи видео не тронуты')
    ok(JSON.stringify((await h.clip(vid)).props) === own, 'собственные ключи и значения видео не изменились')
    await page.locator('[data-stab-remove]').click()
    await h.wait(200)
    ok(!(await stabOf(vid)), 'стабилизация убрана')
    await h.snap('removed30', 30)
    await h.same('before30', 'removed30', 'кадр 30 без стабилизации равен кадру до неё до байта')
    ok(!!(await h.clip(vid)).motion, 'анализ остался у видео')
    const r0 = await runs()
    await page.locator('[data-stabilize]').click()
    await h.wait(200)
    ok(!!(await stabOf(vid)) && (await runs()) === r0, 'повторное «Стабилизировать» — сразу, без анализа')
    await h.undo()
    ok(!(await stabOf(vid)), 'отменяется одним шагом')
    await h.undo()
    ok((await stabOf(vid))?.mode === 'smooth', 'отмена «Убрать» возвращает стабилизацию')

    section('Разрез: обе части стабилизированы, кадр не меняется')
    await h.snap('whole90', 90)
    const right = await h.ev((vid) => { window.__history.checkpoint(); const r = window.__cuts.splitClip(vid, 2); window.__history.checkpoint(); return r }, vid)
    await h.wait(100)
    ok(!!right && !!(await stabOf(right)) && !!(await h.clip(right)).motion, 'у правой части та же стабилизация и анализ')
    await h.snap('half90', 90)
    await h.same('whole90', 'half90', 'кадр 90 после разреза до байта прежний')
    await h.undo()
    await h.select(vid)
  }

  {
    section('С машиной: крупный движущийся объект не сбивает «Штатив»')
    const car = await open('t3-shaky-car.mp4')
    const raw = await screen(car)
    await page.locator('[data-stabilize]').click()
    await stabbed(car)
    await page.locator('[data-stab-mode] button', { hasText: 'Штатив' }).click()
    await h.wait(200)
    const tri = await screen(car)
    const j0 = jitter(raw), j1 = jitter(tri)
    ok(j1 <= 0.15 * j0, `с машиной «Штатив»: тряска ${j1.toFixed(2)} px против ${j0.toFixed(2)} px (${(j1 / j0 * 100).toFixed(1)}% ≤ 15%)`)
    await h.strip('v3-t3-car', STRIP, { width: 320, grid: 6 })
    const bad = await edges(every(10))
    ok(!bad.length, `с машиной краёв нет: ${JSON.stringify(bad)}`)

    section('«Стоп» во время анализа')
    await page.locator('[data-stab-remove]').click()
    await h.patch(car, { motion: null })
    await h.select(car)
    await h.wait(200)
    await page.locator('[data-stabilize]').click()
    await page.waitForFunction(async () => ((await import('/src/lib/stabilize.ts')).useStab.getState().run?.frame ?? 0) > 10, null, { timeout: 10000 })
    const t0 = Date.now()
    await page.locator('[data-stab-stop]').click()
    await page.waitForFunction(async () => !(await import('/src/lib/stabilize.ts')).useStab.getState().run, null, { timeout: 5000, polling: 10 })
    const ms = Date.now() - t0
    await h.wait(500)
    ok(ms <= 200 && !(await running()) && !(await stabOf(car)) && !(await h.clip(car)).motion, `«Стоп» через ${ms} мс (≤ 200): стабилизации и анализа нет`)
    await page.locator('[data-stabilize]').click()
    await stabbed(car)
    await page.locator('[data-stab-mode] button', { hasText: 'Штатив' }).click()
    await h.wait(200)
    await h.select(car)
    await h.reloadKeeps(30)
  }
})
