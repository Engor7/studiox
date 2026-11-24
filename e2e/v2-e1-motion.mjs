// Этап E1: движение эффектов на шуме. Сдвиг рисунка — по поиску совпадения кадров, путь — по интегралу скорости,
// дрожание и мерцание — по их формулам, нейтральность — против прошлого коммита (второй dev-сервер на :5175, см. docs/GUIDE.md).
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:noise:${id}.${key}`

const reset = (pg, size = [640, 360], p = {}) =>
  pg.evaluate(({ size, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, ...p })
    window.__playback.seek(0)
  }, { size, p })

const rect = (pg, color, o = {}) =>
  pg.evaluate(({ color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const k = o.scale ?? 1
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, 1]
    const c = window.__project.newShapeClip(P, 0, { duration: o.duration ?? 4 }, { radius: 0, fill, size: [w, h, 0], position: [x + (w * k) / 2, y + (h * k) / 2, 0], scale: [k, k, 1], strokeWidth: 0 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { color, o })

const addFx = (pg, id, type = 'noise') => pg.evaluate(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (pg, id, p, v, keys = []) =>
  pg.evaluate(({ id, p, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${p}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, p, v, keys })
const setFx = async (pg, id, fx, values) => {
  for (const k in values) await setProp(pg, id, fxp(fx, k), values[k])
}

/** Серый 128 во весь кадр, цветной шум с крупными ячейками: рисунок, по которому видно сдвиг. */
const scene = async (pg = page, values = {}, o = {}) => {
  await reset(pg, o.size, o.project)
  const id = await rect(pg, [128, 128, 128], o)
  const fx = await addFx(pg, id)
  await setFx(pg, id, fx, { amount: 1, size: 4, color: 1, speed: 0, ...values })
  return { id, fx }
}

const snap = (name, n = 0, pg = page) =>
  pg.evaluate(async ({ name, n }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    window.__snaps ??= {}
    window.__snaps[name] = { data, W, H }
  }, { name, n })
const diff = (a, b) =>
  ev(({ a, b }) => {
    const A = window.__snaps[a].data
    const B = window.__snaps[b].data
    let max = 0
    let cnt = 0
    for (let i = 0; i < A.length; i++) {
      const d = Math.abs(A[i] - B[i])
      if (d) cnt++
      if (d > max) max = d
    }
    return { max, cnt, same: A.length === B.length }
  }, { a, b })

/**
 * Сдвиг рисунка кадра b относительно a в пикселях: поиск наименьшей средней разности в окне exp ± r.
 * box — где сравнивать (x, y, ширина, высота, сверху вниз), с запасом от краёв на размер окна.
 */
const shiftOf = (a, b, exp = [0, 0], r = 3, box = [200, 100, 200, 120]) =>
  ev(({ a, b, exp, r, box }) => {
    const A = window.__snaps[a]
    const B = window.__snaps[b]
    const W = A.W
    const H = A.H
    const at = (d, x, y, ch) => d[((H - 1 - y) * W + x) * 4 + ch]
    let best = { err: Infinity, dx: 0, dy: 0 }
    const ex = Math.round(exp[0])
    const ey = Math.round(exp[1])
    for (let dy = ey - r; dy <= ey + r; dy++) for (let dx = ex - r; dx <= ex + r; dx++) {
      let s = 0
      // Каждый пиксель: через один при ячейке в 4 px соседний сдвиг совпадает так же хорошо
      for (let y = box[1]; y < box[1] + box[3]; y++) for (let x = box[0]; x < box[0] + box[2]; x++) for (let ch = 0; ch < 3; ch++) s += Math.abs(at(B.data, x, y, ch) - at(A.data, x - dx, y - dy, ch))
      if (s < best.err) best = { err: s, dx, dy }
    }
    const n = box[2] * box[3] * 3
    return { dx: best.dx, dy: best.dy, err: best.err / n }
  }, { a, b, exp, r, box })

/** Значения в центрах ячеек размера k пикселей (красный канал), сетка от левого верхнего угла кадра. */
const cells = (name, k) =>
  ev(({ name, k }) => {
    const { data, W, H } = window.__snaps[name]
    const out = []
    for (let y = Math.floor(k / 2); y < H - 2; y += k) for (let x = Math.floor(k / 2); x < W - 2; x += k) out.push(data[((H - 1 - y) * W + x) * 4])
    return out
  }, { name, k })
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length
const sd = (a) => Math.sqrt(mean(a.map((x) => x * x)) - mean(a) ** 2)

/** Сколько раз цепочка эффектов считалась заново при рендере кадров подряд. */
const runsOver = (frames) =>
  ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    let last = null
    proto.render = function (sc) {
      const r = orig.call(this, sc)
      if (this !== window.__comp) last = this.stats.fxRuns
      return r
    }
    const out = []
    try {
      for (const n of frames) {
        await window.__frame.framePixels(n)
        out.push(last)
      }
    } finally {
      proto.render = orig
    }
    return out.map((x) => x - out[0])
  }, frames)

// ---------------------------------------------------------------------------------------------
section('Нейтрально: прошлый коммит, почти ноль, кэш')
{
  // Сверка с прошлым коммитом — приёмка этапа: второй dev-сервер на нём (git worktree, docs/GUIDE.md), адрес в E1_BEFORE.
  // Сделана с f72af60 (журнал). Постоянно нейтральность держат проверки ниже и сверка ячеек с JS в v2-06c-noise
  const before = process.env.E1_BEFORE
  const old = before ? await open({ viewport: { width: 1200, height: 800 }, url: before }) : null
  if (!old) console.log('  · сверка с прошлым коммитом пропущена: E1_BEFORE не задан')
  if (old) {
    // Сцены с разной формой шума: октавы, мягкость, вытягивание, плотность. Движение по умолчанию — все нули
    const looks = [
      { soft: 0 },
      { size: 3, soft: 0.6, detail: 3, color: 0 },
      { size: 2.5, stretch: 0.7, angle: 30, soft: 0.4 },
      { size: 5, density: 0.2, speed: 24, blend: 1, color: 3, c1: [1, 0.5, 0.2, 1] },
    ]
    let bad = 0
    for (const look of looks) {
      for (const [pg, tag] of [[page, 'new'], [old.page, 'old']]) {
        await scene(pg, look)
        await snap(`neutral-${tag}`, 7, pg)
      }
      const a = await old.page.evaluate(() => Array.from(window.__snaps['neutral-old'].data))
      const b = await ev(() => Array.from(window.__snaps['neutral-new'].data))
      let cnt = 0
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) cnt++
      bad += cnt
      ok(cnt === 0 && a.length === b.length, `шум ${JSON.stringify(look)}: кадр как на прошлом коммите до байта: ${cnt}`)
    }
    await old.close()
  }
  // 0,0001 у каждого числа: шейдер считает, кадр в пределах уровня
  const { id, fx } = await scene(page, { soft: 0.3 })
  await snap('zero', 30)
  for (const key of ['mX', 'mY', 'mDriftX', 'mDriftY', 'mJitter', 'mFlicker']) {
    await setProp(page, id, fxp(fx, key), 0.0001)
    await snap('tiny', 30)
    const d = await diff('zero', 'tiny')
    ok(d.max <= 1, `${key} = 0,0001: отличие не больше уровня: ${d.max} (${d.cnt})`)
    await setProp(page, id, fxp(fx, key), 0)
  }
  await snap('zero-again', 30)
  ok((await diff('zero', 'zero-again')).cnt === 0, 'обратно в ноль: кадр прежний до байта')
  const still = await runsOver([0, 1, 5, 30])
  ok(still.at(-1) === 0, `смена 0, движения нет: кэш не пересчитывается: ${still}`)
  await setFx(page, id, fx, { mX: 7 })
  const shifted = await runsOver([0, 1, 5, 30])
  ok(shifted.at(-1) === 0, `сдвиг без ключей неподвижен: кэш не пересчитывается: ${shifted}`)
}

// ---------------------------------------------------------------------------------------------
section('Сдвиг: на K единиц слоя, масштаб слоя и качество кадра')
{
  await scene()
  await snap('ref', 0)
  const { id, fx } = await scene()
  for (const [mx, my] of [[13, 0], [0, -9], [-21, 17]]) {
    await setFx(page, id, fx, { mX: mx, mY: my })
    await snap('moved', 0)
    const s = await shiftOf('ref', 'moved', [mx, my], 3)
    ok(s.dx === mx && s.dy === my && s.err < 0.5, `сдвиг (${mx}, ${my}): рисунок сдвинут на (${s.dx}, ${s.dy}), разность ${s.err.toFixed(2)}`)
  }
  // Слой 200%: в пикселях вдвое больше
  const big = async (mx, quality = 1, scale = 2) => {
    await reset(page, [640, 360], { quality })
    const id = await rect(page, [128, 128, 128], { rect: [0, 0, 320, 180], scale })
    const fx = await addFx(page, id)
    await setFx(page, id, fx, { amount: 1, size: 4, color: 1, speed: 0, mX: mx })
  }
  await big(0)
  await snap('big0', 0)
  await big(10)
  await snap('big10', 0)
  const s2 = await shiftOf('big0', 'big10', [20, 0], 3)
  ok(s2.dx === 20 && s2.dy === 0 && s2.err < 0.5, `слой 200%: сдвиг 10 единиц = ${s2.dx} пикселей`)
  // Качество ×2: тот же слой 100%, кадр вдвое больше в пикселях — и сдвиг вдвое больше
  await big(0, 2, 1)
  await snap('q0', 0)
  await big(10, 2, 1)
  await snap('q10', 0)
  const W = await ev(() => window.__snaps.q10.W)
  const sq = await shiftOf('q0', 'q10', [20, 0], 3, [120, 80, 300, 160])
  ok(W === 1280 && sq.dx === 20 && sq.dy === 0 && sq.err < 0.5, `качество ×2 (${W} px): сдвиг 10 единиц = ${sq.dx} пикселей цели`)
}

// ---------------------------------------------------------------------------------------------
section('Плывёт: путь = скорость · время, с ключами — интеграл')
{
  await scene()
  await snap('ref', 0)
  const { id, fx } = await scene(page, { mDriftX: 30, mDriftY: -12 })
  for (const n of [0, 15, 30, 45]) {
    await snap('drift', n)
    const t = n / 30
    const s = await shiftOf('ref', 'drift', [30 * t, -12 * t], 2)
    ok(Math.abs(s.dx - 30 * t) <= 1 && Math.abs(s.dy + 12 * t) <= 1 && s.err < 3, `кадр ${n}: смещение (${s.dx}, ${s.dy}) при (${(30 * t).toFixed(1)}, ${(-12 * t).toFixed(1)})`)
  }

  // Скорость с ключами: 0 → 100 за секунду, дальше 100. Путь — интеграл 50·t², после секунды 50 + 100·(t − 1)
  await setFx(page, id, fx, { mDriftY: 0 })
  await setProp(page, id, fxp(fx, 'mDriftX'), 0, [[0, 0], [30, 100]])
  const want = (n) => (n <= 30 ? 50 * (n / 30) ** 2 : 50 + (100 * (n - 30)) / 30)
  let prev = 0
  let worst = 0
  let worstStep = 0
  const box = [230, 100, 120, 120]
  for (let n = 0; n <= 42; n += 3) {
    await snap('ramp', n)
    const s = await shiftOf('ref', 'ramp', [want(n), 0], 2, box)
    worst = Math.max(worst, Math.abs(s.dx - want(n)))
    if (n) worstStep = Math.max(worstStep, s.dx - prev - (100 / 30) * 3)
    prev = s.dx
  }
  ok(worst <= 1, `ключи на скорости: путь по интегралу на кадрах 0…42, отклонение ${worst.toFixed(2)} px`)
  ok(worstStep <= 1, `шаг за 3 кадра не больше скорость · время + 1 px: превышение ${worstStep.toFixed(2)}`)
  // Произведение время · скорость дало бы на кадре 30 сдвиг 100, интеграл — 50
  await snap('ramp30', 30)
  const at30 = await shiftOf('ref', 'ramp30', [50, 0], 2, box)
  ok(at30.dx === 50, `на ключе (кадр 30) путь 50, а не 100: ${at30.dx}`)

  // Ключи на смене шума: 0 до кадра 10, рост до 24 к кадру 40, обратно к 0 на кадре 70
  const { id: id2, fx: fx2 } = await scene(page, { size: 6 })
  await setProp(page, id2, fxp(fx2, 'speed'), 0, [[0, 0], [10, 0], [40, 24], [70, 0]])
  await snap('sp0', 0)
  await snap('sp10', 10)
  await snap('sp70', 70)
  await snap('sp90', 90)
  ok((await diff('sp0', 'sp10')).cnt === 0 && (await diff('sp70', 'sp90')).cnt === 0, 'скорость 0 до ключа и после: кадры одинаковы до байта')
  // Площадь треугольника: 24 · 2 с / 2 = 24 смены. Смены за кадр — 0 или 1: скачков нет
  let changes = 0
  let same = 0
  await snap('spA', 10)
  for (let n = 11; n <= 72; n++) {
    await snap('spB', n)
    const d = await diff('spA', 'spB')
    if (d.cnt) changes++
    else same++
    await ev(() => (window.__snaps.spA = window.__snaps.spB))
  }
  ok(Math.abs(changes - 24) <= 1, `за подъём и спад скорости 24 смены по интегралу: ${changes}`)
}

// ---------------------------------------------------------------------------------------------
section('Дрожание: размах, среднее, держит шаг, плавность')
{
  // 300 кадров — 10 с: клип длиннее
  await scene(page, { size: 3 }, { duration: 11 })
  await snap('ref', 0)
  const { id, fx } = await scene(page, { size: 3, mJitter: 8, mJitterRate: 8, mSoft: 0 }, { duration: 11 })
  const box = [250, 140, 100, 80]
  const pos = []
  let held = 0
  let switched = 0
  for (let n = 0; n < 300; n++) {
    await snap('j', n)
    const s = await shiftOf('ref', 'j', [0, 0], 9, box)
    pos.push([s.dx, s.dy])
    if (n) {
      const [a, b] = [pos[n - 1], pos[n]]
      if (a[0] === b[0] && a[1] === b[1]) held++
      else switched++
    }
  }
  const r = Math.max(...pos.map(([x, y]) => Math.hypot(x, y)))
  ok(r <= 8 + 1, `смещение в пределах размаха 8: наибольшее ${r.toFixed(2)}`)
  const mx = mean(pos.map((p) => p[0]))
  const my = mean(pos.map((p) => p[1]))
  // 80 независимых положений в круге радиуса 8: разброс среднего по оси ≈ 8/2/√80 ≈ 0,45, допуск — пять таких
  ok(Math.abs(mx) < 2.3 && Math.abs(my) < 2.3, `среднее за 300 кадров около нуля: (${mx.toFixed(2)}, ${my.toFixed(2)})`)
  // Плавность 0: держится весь шаг, 8 смен в секунду — 79 переключений на 299 переходах (совпадение соседних точек при округлении — редкость)
  ok(Math.abs(switched - 79) <= 2, `плавность 0: переключений ${switched} при 79 по частоте`)

  await setFx(page, id, fx, { mSoft: 1 })
  let jump = 0
  let last = null
  for (let n = 0; n < 60; n++) {
    await snap('js', n)
    const s = await shiftOf('ref', 'js', last ?? [0, 0], last ? 4 : 9, box)
    if (last) jump = Math.max(jump, Math.hypot(s.dx - last[0], s.dy - last[1]))
    last = [s.dx, s.dy]
  }
  // Плавно: путь между точками до 16 px за шаг, наибольшая скорость smoothstep — 1,5 от средней: 16 · 1,5 · 8/30 ≈ 6,4 px за кадр
  ok(jump <= 6.4 + 1.5, `плавность 100%: соседние кадры ближе ${jump.toFixed(2)} px, без скачков`)
}

// ---------------------------------------------------------------------------------------------
section('Мерцание: ячейки вразнобой, рисунок тот же, яркость устойчива')
{
  // Серый шум, ячейка 8 px, смены нет: меняется только разброс каждой ячейки
  const { id, fx } = await scene(page, { size: 8, color: 0, amount: 0.5 })
  await snap('base', 0)
  const base = await cells('base', 8)
  await setFx(page, id, fx, { mFlicker: 0.5, mFlickerRate: 6, mSoft: 0 })
  const frames = []
  for (let n = 0; n < 40; n++) {
    await snap(`fl${n}`, n)
    frames.push(await cells(`fl${n}`, 8))
  }
  // Доля сменившихся за кадр ячеек: 6 смен в секунду при 30 кадрах — 20%
  const rates = []
  for (let n = 1; n < frames.length; n++) rates.push(mean(frames[n].map((v, i) => (v !== frames[n - 1][i] ? 1 : 0))))
  const share = mean(rates)
  ok(Math.abs(share - 0.2) < 0.03, `сменилось за кадр ${(share * 100).toFixed(1)}% ячеек при 20% по частоте`)
  ok(Math.max(...rates) < 0.3, `и не разом: наибольшая доля за кадр ${(Math.max(...rates) * 100).toFixed(1)}%`)
  // Рисунок тот же: знак отклонения ячейки от серого не меняется
  let flips = 0
  let counted = 0
  for (const f of frames) f.forEach((v, i) => {
    if (Math.abs(base[i] - 128) < 4) return
    counted++
    if (Math.sign(v - 128) !== Math.sign(base[i] - 128)) flips++
  })
  ok(flips === 0 && counted > 1000, `рисунок тот же: ни одна ячейка не сменила знак (${counted} отсчётов)`)
  const means = frames.map(mean)
  ok(Math.max(...means) - Math.min(...means) < 1, `средняя яркость устойчива: ${Math.min(...means).toFixed(2)}…${Math.max(...means).toFixed(2)}`)

  // Разброс ячейки во времени линеен по силе мерцания. Берутся ячейки, которые не упираются в 0 и 1
  const temporal = async (m) => {
    await setFx(page, id, fx, { mFlicker: m })
    const seq = []
    for (let n = 0; n < 60; n += 2) {
      await snap('lin', n)
      seq.push(await cells('lin', 8))
    }
    const sds = base.map((b, i) => (Math.abs(b - 128) > 10 && Math.abs(b - 128) < 30 ? sd(seq.map((f) => f[i])) / Math.abs(b - 128) : null)).filter((x) => x !== null)
    return mean(sds)
  }
  const s1 = await temporal(0.2)
  const s2 = await temporal(0.4)
  ok(Math.abs(s2 / s1 - 2) < 0.15, `мерцание 20% и 40%: разброс ячейки ${s1.toFixed(3)} и ${s2.toFixed(3)}, отношение ${(s2 / s1).toFixed(2)}`)
  // При 100% плавности соседние кадры ближе друг к другу, чем при резком
  await setFx(page, id, fx, { mFlicker: 0.5, mSoft: 1 })
  await snap('sm0', 10)
  await snap('sm1', 11)
  const smooth = await diff('sm0', 'sm1')
  await setFx(page, id, fx, { mSoft: 0 })
  await snap('hd0', 10)
  await snap('hd1', 11)
  const hard = await diff('hd0', 'hd1')
  ok(smooth.max < hard.max, `плавность 100%: шаг между кадрами ${smooth.max} уровней против ${hard.max} у резкого`)
}

// ---------------------------------------------------------------------------------------------
section('Детерминированность, разрез, длинный ролик')
{
  const all = { size: 5, speed: 12, mDriftX: 17, mDriftY: -6, mJitter: 3, mJitterRate: 5, mFlicker: 0.6, mFlickerRate: 7, mSoft: 0.5 }
  const { id, fx } = await scene(page, all)
  await setProp(page, id, fxp(fx, 'mDriftX'), 0, [[0, 0], [40, 60], [90, -20]])
  await setProp(page, id, fxp(fx, 'speed'), 0, [[10, 0], [50, 24]])
  for (const n of [5, 44, 59, 60, 61, 75]) await snap(`d${n}`, n)
  await snap('d44-again', 44)
  await snap('far', 110)
  await snap('d44-jump', 44)
  ok((await diff('d44', 'd44-again')).cnt === 0 && (await diff('d44', 'd44-jump')).cnt === 0, 'кадр дважды и после прыжка: до байта')
  await ev(async () => {
    window.__playback.seek(0)
    window.__playback.play()
    await new Promise((r) => setTimeout(r, 600))
    window.__playback.pause()
  })
  await snap('d44-played', 44)
  ok((await diff('d44', 'd44-played')).cnt === 0, 'после проигрывания: до байта')
  await setProp(page, id, fxp(fx, 'seed'), 2)
  await snap('seed2', 44)
  ok((await diff('d44', 'seed2')).cnt > 300000, 'другое зерно: другой рисунок')
  await setProp(page, id, fxp(fx, 'seed'), 1)

  // Перезагрузка: тот же кадр до байта
  const before = await ev(async () => Array.from((await window.__frame.framePixels(60)).data))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  await wait(500)
  const props = await ev(() => window.__editor.getState().clips[0]?.props)
  ok(!!props && Object.keys(props).some((k) => k.endsWith('.mDriftX')), 'после перезагрузки параметры движения на месте')
  const back = await ev(async () => Array.from((await window.__frame.framePixels(60)).data))
  let reloadDiff = 0
  for (let i = 0; i < before.length; i++) if (before[i] !== back[i]) reloadDiff++
  ok(back.length === before.length && reloadDiff === 0, `кадр 60 после перезагрузки тот же до байта: ${reloadDiff}`)

  // Перезагрузка стёрла снимки страницы: кадры целого клипа заново
  for (const n of [44, 59, 60, 61, 75]) await snap(`d${n}`, n)
  const right = await ev((id) => window.__cuts.splitAt(2, id), id)
  ok((await ev(() => window.__editor.getState().clips.length)) === 2, `разрез на 2 с (${right})`)
  let cut = 0
  for (const n of [44, 59, 60, 61, 75]) {
    await snap(`c${n}`, n)
    cut += (await diff(`d${n}`, `c${n}`)).cnt
  }
  ok(cut === 0, `кадры по обе стороны разреза те же до байта, с ключами на скорости: ${cut}`)

  // Час таймлайна: дрейф 1000 ед./с — смещение 3,6 млн единиц, мерцание на фазе 108 000
  const { id: hid, fx: hfx } = await scene(page, { size: 8, mDriftX: 1000, mFlicker: 0.5, mFlickerRate: 30, mSoft: 0, color: 0 })
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 3700 }), hid)
  await setProp(page, hid, fxp(hfx, 'mFlicker'), 0)
  const N = 3600 * 30
  const corr = (name, dx) =>
    ev(({ name, dx }) => {
      const { data, W, H } = window.__snaps[name]
      const at = (x, y) => data[((H - 1 - y) * W + x) * 4]
      let s = 0, s2 = 0, k = 0
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { s += at(x, y); s2 += at(x, y) ** 2; k++ }
      const mu = s / k
      const v = s2 / k - mu * mu
      let c = 0, kc = 0
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2 - dx; x++) { c += (at(x, y) - mu) * (at(x + dx, y) - mu); kc++ }
      return { sd: Math.sqrt(v), corr: c / kc / v }
    }, { name, dx })
  await snap('h-start', 0)
  await snap('h-far', N)
  await snap('h-next', N + 1)
  const a = await corr('h-start', 4)
  const b = await corr('h-far', 4)
  const c8 = await corr('h-far', 8)
  ok(Math.abs(b.sd / a.sd - 1) < 0.05 && Math.abs(b.corr - a.corr) < 0.05 && Math.abs(c8.corr) < 0.05, `на 3600 с разброс и размер зёрен те же: ${a.sd.toFixed(2)}→${b.sd.toFixed(2)}, связь ${a.corr.toFixed(3)}→${b.corr.toFixed(3)}, на 8 px ${c8.corr.toFixed(3)}`)
  const sh = await shiftOf('h-far', 'h-next', [33, 0], 2)
  ok(Math.abs(sh.dx - 1000 / 30) <= 1 && sh.err < 1, `на 3600 с рисунок плывёт: ${sh.dx} px за кадр при 33,3`)
  await setProp(page, hid, fxp(hfx, 'mFlicker'), 0.5)
  await setProp(page, hid, fxp(hfx, 'mDriftX'), 0)
  // Доля сменившихся ячеек за кадр в начале и через час: при 30 сменах в секунду меняется почти каждая,
  // не меняются только ячейки около серого (разница меньше уровня) и упёртые в 0 или 1 с обеих сторон
  const shareAt = async (from) => {
    const fl = []
    for (let n = from; n < from + 4; n++) {
      await snap('hf', n)
      fl.push(await cells('hf', 8))
    }
    return mean([1, 2, 3].map((i) => mean(fl[i].map((v, j) => (v !== fl[i - 1][j] ? 1 : 0)))))
  }
  const share0 = await shareAt(0)
  const share = await shareAt(N)
  ok(share0 > 0.85 && Math.abs(share - share0) < 0.02, `мерцание на 3600 с как в начале: сменилось ${(share * 100).toFixed(1)}% ячеек за кадр при ${(share0 * 100).toFixed(1)}%`)
}

// ---------------------------------------------------------------------------------------------
section('Экспорт равен превью, корректирующий, группа, 3D')
{
  const { id, fx } = await scene(page, { size: 5, mJitter: 3, mFlicker: 0.7, mFlickerRate: 9, mSoft: 0.4 })
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 1 }), id)
  await setProp(page, id, fxp(fx, 'mDriftY'), 0, [[0, 0], [20, -80]])
  const frames = [3, 12, 21, 28]
  const r = await ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const fps = window.__editor.getState().project.fps
    const got = new Map()
    proto.render = function (sc) {
      const res = orig.call(this, sc)
      const f = Math.round(sc.time * fps)
      if (this !== window.__comp && frames.includes(f) && sc.supersample !== undefined) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        const d = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
        this.three.resetState()
        got.set(f, d)
      }
      return res
    }
    const s = window.__editor.getState()
    try {
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', supersample: false, onProgress: () => {} }).promise
    } finally {
      proto.render = orig
    }
    const out = []
    for (const f of frames) {
      const a = got.get(f)
      if (!a) {
        out.push({ f, missing: true })
        continue
      }
      const { data } = await window.__frame.framePixels(f)
      let cnt = 0
      for (let i = 0; i < a.length; i++) if (a[i] !== data[i]) cnt++
      out.push({ f, cnt })
    }
    return out
  }, frames)
  ok(r.every((x) => !x.missing && x.cnt === 0), `экспорт с ключами на скорости и мерцанием совпал с превью до байта: ${JSON.stringify(r)}`)

  // Папка, 3D-слой, корректирующий: рисунок движется
  await setProp(page, id, fxp(fx, 'mDriftY'), 0)
  await setFx(page, id, fx, { mJitter: 0, mFlicker: 0 })
  await snap('l0', 0)
  await setFx(page, id, fx, { mX: 11 })
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await ev(() => window.__groups.groupSelection())
  await snap('g11', 0)
  const sg = await shiftOf('l0', 'g11', [11, 0], 2)
  ok(sg.dx === 11 && sg.dy === 0, `слой в папке: сдвиг ${sg.dx}`)
  // Отдельная сцена: отмена могла бы откатить больше, чем папку
  const { id: rid, fx: rfx } = await scene(page, { size: 5 })
  await ev(({ id }) => window.__keys.writeProp(id, 'rotation', [40, 0, 0]), { id: rid })
  await snap('r0', 0)
  await setFx(page, rid, rfx, { mX: 13 })
  await snap('r13', 0)
  // Наклон по X: средняя строка слоя остаётся на глубине 0, по горизонтали на ней масштаб 1 — сдвиг ровно 13 px
  const sr = await shiftOf('r0', 'r13', [13, 0], 3, [240, 179, 160, 2])
  ok(sr.dx === 13 && sr.dy === 0 && sr.err < 1, `повёрнутый в 3D слой: рисунок сдвинут в слое на ${sr.dx} px, разность ${sr.err.toFixed(2)}`)

  await reset(page)
  await rect(page, [128, 128, 128])
  const adj = await ev(() => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  })
  const afx = await addFx(page, adj)
  await setFx(page, adj, afx, { amount: 1, size: 4, color: 1, speed: 0 })
  await snap('a0', 30)
  await setFx(page, adj, afx, { mDriftX: 9 })
  await snap('a9', 30)
  const sa = await shiftOf('a0', 'a9', [9, 0], 2)
  ok(sa.dx === 9 && sa.dy === 0, `корректирующий слой: плывёт на 9 px за секунду: ${sa.dx}`)
}

// ---------------------------------------------------------------------------------------------
section('Карточка: группа «Движение» и готовые варианты')
{
  await reset(page)
  const id = await rect(page, [128, 128, 128], { rect: [80, 40, 480, 280] })
  await wait(320)
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  const fx = await addFx(page, id)
  await wait(400)
  const card = page.locator(`[data-effect="${fx}"]`)
  const group = card.locator('[data-subgroup="Движение"]')
  ok((await group.count()) === 1, 'у шума есть группа «Движение»')
  ok(!(await card.textContent()).includes('Плывёт X'), 'группа свёрнута, пока движение по умолчанию')
  await group.locator('button').first().click()
  await wait(150)
  // Зерно, сменяющееся 24 раза в секунду, само новое каждый кадр: ряд вариантов над ним не виден и не показывается
  ok((await group.locator('[data-motion-preset]').count()) === 0, 'при смене зерна 24/с ряда вариантов нет')
  await setFx(page, id, fx, { speed: 2 })
  await wait(250)
  const text = await group.textContent()
  ok(['Нет', 'Мерцает', 'Дрожит', 'Плывёт', 'Сдвиг X', 'Сдвиг Y', 'Плывёт X', 'Плывёт Y', 'Дрожание', 'Мерцание'].every((t) => text.includes(t)), `строки и кнопки группы: ${text.slice(0, 160)}`)
  // «Дышит» сдвигает меньше клетки зерна — у шума кадр как при «Нет», варианта нет
  ok((await group.locator('[data-motion-preset="Дышит"]').count()) === 0, 'у шума нет «Дышит»')
  ok(!text.includes('Частота дрожания') && !text.includes('Частота мерцания') && !text.includes('Плавность'), 'частоты и плавность скрыты, пока нет дрожания и мерцания')
  const pressed = async () => ev(() => [...document.querySelectorAll('[data-motion-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.motionPreset))
  ok((await pressed()).join() === 'Нет', `подсвечено «Нет»: ${await pressed()}`)
  await card.scrollIntoViewIfNeeded()
  await card.screenshot({ path: path.join(OUT, 'v2-e1-card.png') })
  await wait(320)
  await group.locator('[data-motion-preset="Мерцает"]').click()
  await wait(400)
  const vals = await ev(({ id, fx }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return Object.fromEntries(['mFlicker', 'mFlickerRate', 'mSoft', 'mJitter'].map((k) => [k, c.props[`fx:noise:${fx}.${k}`].v]))
  }, { id, fx })
  ok(vals.mFlicker === 0.6 && vals.mFlickerRate === 6 && vals.mSoft === 0.3 && vals.mJitter === 0, `«Мерцает» ставит значения: ${JSON.stringify(vals)}`)
  ok((await pressed()).join() === 'Мерцает', `подсвечено «Мерцает»: ${await pressed()}`)
  const text2 = await group.textContent()
  ok(text2.includes('Частота мерцания') && text2.includes('Плавность'), 'появились частота мерцания и плавность')
  await card.screenshot({ path: path.join(OUT, 'v2-e1-card-flicker.png') })
  await page.keyboard.press('Meta+KeyZ')
  await wait(300)
  const undone = await ev(({ id, fx }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return Object.fromEntries(['mFlicker', 'mFlickerRate', 'mSoft'].map((k) => [k, c.props[`fx:noise:${fx}.${k}`].v]))
  }, { id, fx })
  ok(undone.mFlicker === 0 && undone.mFlickerRate === 4 && undone.mSoft === 0.5, `один ⌘Z возвращает всё: ${JSON.stringify(undone)}`)
  // Свой набор — ни одна кнопка не подсвечена; секундомер — кнопка ставит ключ
  await setProp(page, id, fxp(fx, 'mJitter'), 2.5)
  await wait(150)
  ok((await pressed()).length === 0, 'свои значения: ни одна кнопка не подсвечена')
  await ev(({ id, fx }) => window.__keys.toggleAnim(id, `fx:noise:${fx}.mJitter`), { id, fx })
  await ev(() => window.__playback.seek(1))
  await wait(150)
  await group.locator('[data-motion-preset="Дрожит"]').click()
  await wait(300)
  const keys = await ev(({ id, fx }) => window.__editor.getState().clips.find((x) => x.id === id).props[`fx:noise:${fx}.mJitter`].keys.map((k) => [k.f, k.v]), { id, fx })
  ok(keys.length === 2 && keys.some(([, v]) => v === 6), `со включённым секундомером вариант ставит ключ: ${JSON.stringify(keys)}`)
  ok((await pressed()).join() === 'Дрожит', 'на этом кадре подсвечено «Дрожит»')
}

// ---------------------------------------------------------------------------------------------
section('Глазами: фото, каждый вариант, 12 кадров подряд и экспорт')
{
  await reset(page, [1920, 1080])
  const { importFile } = await import('./lib.mjs')
  await importFile(page, path.join(FIX, 'photo.jpg'), 1)
  const id = await ev(() => {
    const S = window.__editor
    const c = S.getState().clips[0]
    S.getState().updateClip(c.id, { duration: 2 })
    return c.id
  })
  await ev((id) => window.__keys.writeProp(id, 'scale', [1, 1, 1]), id)
  const fx = await addFx(page, id)
  const presets = {
    breath: { mJitter: 1.5, mJitterRate: 2, mSoft: 1 },
    flicker: { mFlicker: 0.6, mFlickerRate: 6, mSoft: 0.3 },
    shake: { mJitter: 6, mJitterRate: 12, mSoft: 0 },
    drift: { mDriftY: -40 },
  }
  const look = { amount: 0.6, size: 4, soft: 0.5, speed: 0, color: 0 }
  for (const name in presets) {
    await setFx(page, id, fx, { ...look, mJitter: 0, mFlicker: 0, mDriftY: 0, mSoft: 0.5, mJitterRate: 8, mFlickerRate: 4, ...presets[name] })
    // 12 кадров подряд — кусок 360×200 из середины, в одну полосу
    const strip = await ev(async () => {
      const cv = new OffscreenCanvas(360 * 4, 200 * 3)
      const g = cv.getContext('2d')
      for (let n = 0; n < 12; n++) {
        const { data, W, H } = await window.__frame.framePixels(n)
        const img = new ImageData(360, 200)
        for (let y = 0; y < 200; y++) for (let x = 0; x < 360; x++) {
          const i = ((H - 1 - (440 + y)) * W + 780 + x) * 4
          img.data.set(data.subarray(i, i + 4), (y * 360 + x) * 4)
        }
        g.putImageData(img, (n % 4) * 360, Math.floor(n / 4) * 200)
      }
      const blob = await cv.convertToBlob({ type: 'image/png' })
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return btoa(bin)
    })
    fs.writeFileSync(path.join(OUT, `v2-e1-photo-${name}.png`), Buffer.from(strip, 'base64'))
  }
  await hookPng(page, 6, path.join(OUT, 'v2-e1-photo-full.png'))
  await setFx(page, id, fx, { ...look, size: 30, soft: 1, mJitter: 0, mDriftY: 0, mFlicker: 0.6, mFlickerRate: 6, mSoft: 0.3 })
  const file = await exportTo(page, 'v2-e1-export')
  const a = path.join(OUT, 'v2-e1-export-12.png')
  const b = path.join(OUT, 'v2-e1-frame-12.png')
  exportFrame(file, 12, a)
  await hookPng(page, 12, b)
  const db = psnrOf(a, b)
  ok(db > 36, `кадр 12 файла против рендера: PSNR ${db.toFixed(1)} дБ`)
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait(300)
  await shot('v2-e1-editor')
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length} ${errors.slice(0, 3).join(' | ')}`)
await app.close()
finish()
