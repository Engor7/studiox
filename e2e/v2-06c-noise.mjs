// Этап 06c: эффект «Grain» и время в эффектах. Разброс и связь соседей — по формулам равномерного шума в квадратных ячейках,
// нейтральность, детерминизм (дважды, после прыжка, после перезагрузки, на разрезе), кэш, альфа, порядок с размытием, масштаб, экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:noise:${id}.${key}`

const reset = (size = [640, 360], background = '#000000', p = {}) =>
  ev(({ size, background, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background, motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, ...p })
    window.__playback.seek(0)
  }, { size, background, p })

/** Прямоугольник заданного цвета, цвет — в уровнях 0..255, четвёртое число — непрозрачность заливки. rect — x, y, ширина, высота; по умолчанию весь кадр. */
const rect = (color, o = {}) =>
  ev(({ color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, color[3] ?? 1]
    const c = window.__project.newShapeClip(P, 0, { duration: o.duration ?? 4 }, { radius: 0, fill, size: [w, h, 0], position: [x + (w * (o.scale ?? 1)) / 2, y + (h * (o.scale ?? 1)) / 2, 0], scale: [o.scale ?? 1, o.scale ?? 1, 1], strokeWidth: 0, ...(o.values ?? {}) })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { color, o })

const addFx = (id, type = 'noise') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) =>
  ev(({ id, p, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${p}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, p, v, keys })
const setFx = async (id, fx, values, type = 'noise') => {
  for (const k in values) await setProp(id, `fx:${type}:${fx}.${k}`, values[k])
}
const select = (id) => ev((id) => window.__editor.getState().setSelection(id ? [id] : []), id)

/** Серый слой 128 во весь кадр с шумом. Перекрытие на 128: результат = b + сила·(1 − b)·(2n − 1), b = 128/255. */
const scene = async (values = {}, color = [128, 128, 128]) => {
  await reset()
  const id = await rect(color)
  const fx = await addFx(id)
  await setFx(id, fx, values)
  return { id, fx }
}

const snap = (name, n = 0) =>
  ev(async ({ name, n }) => {
    const { data } = await window.__frame.framePixels(n)
    window.__snaps ??= {}
    window.__snaps[name] = data
  }, { name, n })
const diff = (a, b) =>
  ev(({ a, b }) => {
    const A = window.__snaps[a]
    const B = window.__snaps[b]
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
 * Числа кадра n: среднее и разброс каналов, связь соседей при сдвиге (dx, dy) по красному, средняя разность соседних пикселей,
 * связь красного с зелёным. Край кадра в 2 пикселя не берётся: там сглаживание границы слоя.
 */
const stats = (n = 0, shifts = []) =>
  ev(async ({ n, shifts }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const at = (x, y, ch) => data[((H - 1 - y) * W + x) * 4 + ch]
    const m = 2
    const mean = [0, 0, 0]
    const sq = [0, 0, 0]
    let cnt = 0
    let rg = 0
    let adj = 0
    let alphaMin = 255
    for (let y = m; y < H - m; y++) for (let x = m; x < W - m; x++) {
      for (let ch = 0; ch < 3; ch++) {
        const v = at(x, y, ch)
        mean[ch] += v
        sq[ch] += v * v
      }
      rg += at(x, y, 0) * at(x, y, 1)
      adj += Math.abs(at(x, y, 0) - at(x + 1, y, 0))
      alphaMin = Math.min(alphaMin, at(x, y, 3))
      cnt++
    }
    const mu = mean.map((s) => s / cnt)
    const sd = sq.map((s, i) => Math.sqrt(Math.max(0, s / cnt - mu[i] * mu[i])))
    const corr = shifts.map(([dx, dy]) => {
      let s = 0
      let k = 0
      for (let y = m; y < H - m - dy; y++) for (let x = m; x < W - m - dx; x++) {
        s += (at(x, y, 0) - mu[0]) * (at(x + dx, y + dy, 0) - mu[0])
        k++
      }
      return s / k / (sd[0] * sd[0])
    })
    return { mean: mu, sd, corr, adj: adj / cnt, rg: (rg / cnt - mu[0] * mu[1]) / (sd[0] * sd[1] || 1), alphaMin }
  }, { n, shifts })

/** То же по нескольким кадрам с разными сменами рисунка: оценка по одному кадру из сотен ячеек шумит сама. */
const statsAvg = async (frames, shifts = []) => {
  const all = []
  for (const n of frames) all.push(await stats(n, shifts))
  const avg = (get) => all.reduce((s, x) => s + get(x), 0) / all.length
  return { mean: [0, 1, 2].map((i) => avg((x) => x.mean[i])), sd: [0, 1, 2].map((i) => avg((x) => x.sd[i])), corr: shifts.map((_, i) => avg((x) => x.corr[i])), adj: avg((x) => x.adj) }
}
// Смены идут через кадр и реже: при 24 сменах в секунду у этих кадров рисунки разные
const FRAMES = [0, 2, 4, 7, 9, 12, 14, 17]

const B = 128 / 255
/** Разброс равномерного шума 1/√12, после перекрытия на сером 128 — в уровнях. */
const overlaySd = (amount) => amount * 2 * (1 - B) * Math.sqrt(1 / 12) * 255

// ---------------------------------------------------------------------------------------------
section('Нейтральное: сила 0 и почти 0')
{
  const { id, fx } = await scene({ amount: 0 })
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id, fx })
  await snap('off')
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, true), { id, fx })
  await snap('zero')
  let d = await diff('off', 'zero')
  ok(d.cnt === 0, `сила 0: кадр прежний до байта: ${d.cnt}`)
  await setFx(id, fx, { amount: 0.001 })
  await snap('tiny')
  d = await diff('off', 'tiny')
  ok(d.max <= 1, `сила 0,1%: шейдер работает, отличие не больше уровня: ${d.max}`)
  for (const blend of [0, 1, 2, 4, 5]) {
    await setFx(id, fx, { amount: 0.001, blend, color: 3 })
    await snap('tiny')
    d = await diff('off', 'tiny')
    ok(d.max <= 1, `режим ${blend}, два цвета, сила 0,1%: не больше уровня: ${d.max}`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Хэш: рисунок совпадает с тем же счётом в JS')
{
  // Тот же PCG на 32-битных целых. Совпадение с видеокартой значит, что рисунок не зависит от её точности и округлений
  const m = Math.imul
  const pcg = ([x, y, z]) => {
    x = (m(x, 1664525) + 1013904223) >>> 0; y = (m(y, 1664525) + 1013904223) >>> 0; z = (m(z, 1664525) + 1013904223) >>> 0
    x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
    x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0
    x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
    return [x, y, z]
  }
  const { id, fx } = await scene({ amount: 1, size: 8, seed: 7, color: 1 })
  for (const n of [0, 45]) {
    // Кадр 45 при 24 сменах в секунду — смена 36
    const salt = pcg([Math.floor((n / 30) * 24 + 1e-6), 7, 0])
    const got = await ev(async (n) => {
      const { data, W, H } = await window.__frame.framePixels(n)
      const out = []
      for (let cy = 0; cy < 45; cy++) for (let cx = 0; cx < 80; cx++) {
        const i = ((H - 1 - (cy * 8 + 4)) * W + cx * 8 + 4) * 4
        out.push([data[i], data[i + 1], data[i + 2]])
      }
      return out
    }, n)
    let worst = 0
    for (let cy = 0; cy < 45; cy++) for (let cx = 0; cx < 80; cx++) {
      const h = pcg([cx, cy, salt[0]])
      // Перекрытие на сером 128: b + (1 − b)·(2n − 1)
      for (let ch = 0; ch < 3; ch++) worst = Math.max(worst, Math.abs(got[cy * 80 + cx][ch] - (B + (1 - B) * (2 * (h[ch] / 2 ** 32) - 1)) * 255))
    }
    // Округление до уровня ±0,5, дизеринг ±0,5 и шаг половинных чисел цели до ¼ уровня
    ok(worst <= 1.25, `кадр ${n}: все 3600 ячеек по трём каналам совпали с расчётом, наибольшее расхождение ${worst.toFixed(2)} уровня`)
  }
  // Сдвиг рядов у вытянутых ячеек — тоже от хэша: граница ячейки в ряду стоит там, где её ждёт расчёт
  await setFx(id, fx, { stretch: 1 / 3, color: 0, seed: 1 })
  const salt = pcg([0, 1, 0])
  const edges = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    const out = []
    for (let row = 0; row < 89; row++) {
      const y = row * 4 + 2
      const xs = []
      for (let x = 0; x < W - 1; x++) if (Math.abs(data[((H - 1 - y) * W + x) * 4] - data[((H - 1 - y) * W + x + 1) * 4]) > 2) xs.push(x + 1)
      out.push(xs)
    }
    return out
  })
  let off = 0
  let seen = 0
  const buckets = new Set()
  for (let row = 0; row < 89; row++) {
    // Ячейка 16×4: граница там, где x/16 + сдвиг проходит целое
    const first = 16 * (1 - pcg([row, salt[2], 2654435769])[0] / 2 ** 32)
    buckets.add(Math.ceil(first - 0.5) % 16)
    for (const x of edges[row]) {
      const k = Math.round((x - first) / 16)
      // Граница между пикселями x − 1 и x лежит в пределах половины пикселя от расчётной
      if (Math.abs(x - (first + 16 * k)) > 0.5 + 1e-3) off++
      seen++
    }
  }
  ok(off === 0 && seen > 89 * 35, `вытягивание ⅓: ${seen} границ ячеек в 89 рядах стоят по расчёту, мимо ${off}`)
  ok(buckets.size > 12, `ряды сдвинуты по-разному, общей сетки нет: ${buckets.size} разных положений из 16`)
}

// ---------------------------------------------------------------------------------------------
section('Серый шум, перекрытие: яркость та же, разброс линеен по силе')
{
  const { id, fx } = await scene({ amount: 0.5 })
  const sds = []
  for (const amount of [0.25, 0.5, 1]) {
    await setFx(id, fx, { amount })
    const s = await stats(0)
    sds.push(s.sd[0])
    // Допуск среднего: округление ±0,5 уровня и выборка 230 тысяч пикселей
    ok(Math.abs(s.mean[0] - 128) <= 1, `сила ${amount}: средняя яркость ${s.mean[0].toFixed(2)} при 128`)
    // Допуск разброса 1,5%: шум округления до уровня и конечная выборка
    ok(Math.abs(s.sd[0] / overlaySd(amount) - 1) < 0.015, `сила ${amount}: разброс ${s.sd[0].toFixed(2)} по формуле ${overlaySd(amount).toFixed(2)}`)
    if (amount === 0.5) {
      ok(s.sd[0] === s.sd[1] && s.sd[1] === s.sd[2] && s.rg > 0.9999, `серый: каналы равны (связь R и G ${s.rg.toFixed(5)})`)
      ok(s.alphaMin === 255, 'альфа непрозрачного слоя осталась 255')
    }
  }
  ok(Math.abs(sds[2] / sds[0] - 4) < 0.05, `разброс при силе 100% вчетверо больше, чем при 25%: ${(sds[2] / sds[0]).toFixed(3)}`)
  await setFx(id, fx, { amount: 0.5, color: 1 })
  const c = await stats(0)
  ok(Math.abs(c.rg) < 0.01, `цветной: каналы независимы, связь R и G ${c.rg.toFixed(4)}`)
  ok(Math.abs(c.sd[1] / overlaySd(0.5) - 1) < 0.015 && Math.abs(c.sd[2] / overlaySd(0.5) - 1) < 0.015, `цветной: разброс в каждом канале тот же: ${c.sd.map((x) => x.toFixed(2))}`)
  await setFx(id, fx, { blend: 4 })
  const soft = await stats(0)
  // Мягкий свет по W3C несимметричен: тёмная половина шума даёт −(1 − 2n)·b·(1 − b), светлая +(2n − 1)·(√b − b).
  // Среднее по равномерному n: сила·¼·((√b − b) − b·(1 − b)), на сером 128 при силе 50% это −1,4 уровня
  const softMean = 128 + 0.5 * 0.25 * (Math.sqrt(B) - B - B * (1 - B)) * 255
  ok(Math.abs(soft.mean[0] - softMean) <= 0.5, `мягкий свет: средняя яркость ${soft.mean[0].toFixed(2)} по формуле ${softMean.toFixed(2)}`)
}

// ---------------------------------------------------------------------------------------------
section('Один цвет и два цвета')
{
  const c1 = [1, 0.2, 0, 1]
  const c2 = [0, 0.4, 1, 1]
  const { id, fx } = await scene({ amount: 1, blend: 0, color: 3, c1, c2 })
  const r = await ev(async ({ c1, c2 }) => {
    const { data, W, H } = await window.__frame.framePixels(0)
    // Доля между цветами — по красному, у него весь размах 0…255; зелёный и синий должны лечь на тот же отрезок
    let offG = 0
    let offB = 0
    let tMin = 9
    let tMax = -9
    let sum = 0
    let sq = 0
    let cnt = 0
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const i = ((H - 1 - y) * W + x) * 4
      const t = (data[i] - c2[0] * 255) / ((c1[0] - c2[0]) * 255)
      offG = Math.max(offG, Math.abs(data[i + 1] - (c2[1] + t * (c1[1] - c2[1])) * 255))
      offB = Math.max(offB, Math.abs(data[i + 2] - (c2[2] + t * (c1[2] - c2[2])) * 255))
      tMin = Math.min(tMin, t)
      tMax = Math.max(tMax, t)
      sum += t
      sq += t * t
      cnt++
    }
    const mu = sum / cnt
    return { offG, offB, tMin, tMax, mu, sd: Math.sqrt(sq / cnt - mu * mu) }
  }, { c1, c2 })
  // На канал: округление до уровня ±0,5, дизеринг вывода ±0,5 и шаг половинных чисел цели до ¼ уровня — всего до 1,25.
  // Ошибка красного переносится в ожидание зелёного с весом 51/255, синего — целиком: 1,25·1,2 = 1,5 и 1,25·2 = 2,5
  ok(r.offG <= 1.5 && r.offB <= 2.5, `два цвета, «Обычный», 100%: пиксели на отрезке между цветами, отход зелёного ${r.offG.toFixed(2)}, синего ${r.offB.toFixed(2)} уровня`)
  ok(r.tMin === 0 && r.tMax === 1, `и занимают весь отрезок: ${r.tMin.toFixed(3)}…${r.tMax.toFixed(3)}`)
  ok(Math.abs(r.mu - 0.5) < 0.005 && Math.abs(r.sd - Math.sqrt(1 / 12)) < 0.005, `равномерно: среднее ${r.mu.toFixed(3)}, разброс ${r.sd.toFixed(4)}`)
  await setFx(id, fx, { color: 2, blend: 3, amount: 0.5, c1: [1, 0, 0, 1] })
  const one = await stats(0)
  // Перекрытие на 128 со слоем mix(0,5; c1; n): красный поднимается, зелёный и синий опускаются на столько же
  const up = 0.5 * (1 - B) * 0.5 * 255
  ok(Math.abs(one.mean[0] - (128 + up)) <= 1 && Math.abs(one.mean[1] - (128 - up)) <= 1 && Math.abs(one.mean[2] - one.mean[1]) < 0.01, `один цвет, красный в перекрытии: ${one.mean.map((x) => x.toFixed(1))} при ${(128 + up).toFixed(1)} и ${(128 - up).toFixed(1)}`)
  await setFx(id, fx, { blend: 0, amount: 1 })
  const dots = await stats(0)
  ok(Math.abs(dots.mean[0] - 191.5) <= 1 && Math.abs(dots.mean[1] - 64) <= 1, `один цвет, «Обычный»: цвет ложится с плотностью крупинки: ${dots.mean.map((x) => x.toFixed(1))}`)
}

// ---------------------------------------------------------------------------------------------
section('Размер, мягкость, детализация')
{
  // У квадратных ячеек со стороной S связь соседей при сдвиге d вдоль оси равна 1 − d/S
  const { id, fx } = await scene({ amount: 1, size: 8 })
  const s8 = await stats(0, [[4, 0], [8, 0], [0, 4], [12, 0]])
  await setFx(id, fx, { size: 16 })
  // 900 ячеек размера 16 в кадре: по восьми кадрам
  const s16 = await statsAvg(FRAMES, [[4, 0], [8, 0], [0, 8], [16, 0]])
  // Допуск 0,03: 3600 ячеек размера 8 в кадре, разброс оценки около 0,02
  ok(Math.abs(s8.corr[0] - 0.5) < 0.03 && Math.abs(s8.corr[2] - 0.5) < 0.03, `размер 8: связь на сдвиге 4 по X и Y ${s8.corr[0].toFixed(3)}, ${s8.corr[2].toFixed(3)} при 0,5`)
  ok(Math.abs(s8.corr[1]) < 0.03 && Math.abs(s8.corr[3]) < 0.03, `размер 8: на сдвиге 8 и 12 связи нет: ${s8.corr[1].toFixed(3)}, ${s8.corr[3].toFixed(3)}`)
  ok(Math.abs(s16.corr[0] - 0.75) < 0.04 && Math.abs(s16.corr[1] - 0.5) < 0.04 && Math.abs(s16.corr[2] - 0.5) < 0.04 && Math.abs(s16.corr[3]) < 0.05, `размер 16: ${s16.corr.map((x) => x.toFixed(3))} при 0,75; 0,5; 0,5; 0`)
  ok(Math.abs(s8.sd[0] / overlaySd(1) - 1) < 0.02, `разброс от размера не зависит: ${s8.sd[0].toFixed(2)} при ${overlaySd(1).toFixed(2)}`)
  await setFx(id, fx, { size: 8, soft: 0 })
  const hard = await stats(0)
  await setFx(id, fx, { soft: 0.5 })
  const half = await stats(0)
  await setFx(id, fx, { soft: 1 })
  // Пятна крупнее зерна, среднее одного кадра гуляет на уровень: по восьми кадрам
  const smooth = await statsAvg(FRAMES)
  // Наибольший скачок между соседними пикселями: у плавных пятен он мал, у квадратных крупинок — до всего размаха
  const jump = (name) => ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    let max = 0
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 3; x++) max = Math.max(max, Math.abs(data[((H - 1 - y) * W + x) * 4] - data[((H - 1 - y) * W + x + 1) * 4]))
    return max
  }, name)
  const jSmooth = await jump()
  ok(smooth.sd[0] < half.sd[0] && half.sd[0] < hard.sd[0], `мягкость 0, 50, 100%: разброс ${hard.sd[0].toFixed(1)} → ${half.sd[0].toFixed(1)} → ${smooth.sd[0].toFixed(1)}`)
  // Квинтическая кривая на ячейке 8 пикселей: наибольший наклон 1,875/8 размаха на пиксель, размах значений до 2·(1 − b)·255 = 254
  ok(jSmooth <= Math.ceil((1.875 / 8) * 2 * (1 - B) * 255) + 1, `мягкость 100%: соседние пиксели отличаются не больше ${Math.ceil((1.875 / 8) * 2 * (1 - B) * 255) + 1} уровней: ${jSmooth}`)
  ok(Math.abs(smooth.mean[0] - 128) <= 1, `мягкое пятно не меняет среднюю яркость: ${smooth.mean[0].toFixed(2)}`)
  await setFx(id, fx, { size: 16, soft: 0, detail: 1 })
  const d1 = await stats(0)
  const sdBy = []
  for (const detail of [2, 3, 5]) {
    await setFx(id, fx, { detail })
    sdBy.push((await stats(0)).sd[0])
  }
  // Веса октав 1, ½, ¼…: разброс суммы, делённой на сумму весов, равен √Σw² / Σw
  const expect = (k) => {
    const w = Array.from({ length: k }, (_, i) => 0.5 ** i)
    return Math.sqrt(w.reduce((s, x) => s + x * x, 0)) / w.reduce((s, x) => s + x, 0)
  }
  ok([2, 3, 5].every((k, i) => Math.abs(sdBy[i] / d1.sd[0] / expect(k) - 1) < 0.03), `детализация 2, 3, 5: разброс не растёт, ${sdBy.map((x) => (x / d1.sd[0]).toFixed(3))} по формуле ${[2, 3, 5].map((k) => expect(k).toFixed(3))}`)
  const d5 = await stats(0, [[1, 0], [8, 0]])
  // Связь на сдвиге 1 — сумма по октавам: ячейка размера S даёт 1 − 1/S с весом w²
  const w5 = [0, 1, 2, 3, 4].map((k) => 0.25 ** k)
  const corr5 = w5.reduce((s, w, k) => s + w * (1 - 2 ** k / 16), 0) / w5.reduce((s, w) => s + w, 0)
  ok(Math.abs(d5.corr[0] - corr5) < 0.02 && Math.abs(d5.mean[0] - 128) <= 1, `детализация 5: мелкие крупинки поверх крупных, связь на сдвиге 1: ${d5.corr[0].toFixed(3)} при ${corr5.toFixed(3)}`)
}

// ---------------------------------------------------------------------------------------------
section('Плотность и вытягивание')
{
  // Два цвета в «Обычном» на 100%: живая ячейка красит пиксель, пустая оставляет серый слой
  const { id, fx } = await scene({ amount: 1, blend: 0, color: 3, c1: [1, 0, 0, 1], c2: [0, 0, 1, 1], size: 8, density: 0.1 })
  const share = () => ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    let hit = 0
    let cells = 0
    let mixed = 0
    for (let cy = 0; cy < H / 8; cy++) for (let cx = 0; cx < W / 8; cx++) {
      let n = 0
      for (let y = 1; y < 7; y++) for (let x = 1; x < 7; x++) {
        const i = ((H - 1 - (cy * 8 + y)) * W + cx * 8 + x) * 4
        // Вывод кадра с дизерингом: ровный серый местами даёт 127, цвет крупинки от 128 дальше
        if (Math.abs(data[i] - 128) > 1 || Math.abs(data[i + 1] - 128) > 1 || Math.abs(data[i + 2] - 128) > 1) n++
      }
      cells++
      if (n === 36) hit++
      else if (n) mixed++
    }
    return { hit: hit / cells, mixed, cells }
  })
  const s10 = await share()
  ok(Math.abs(s10.hit - 0.1) <= 0.02 && s10.mixed === 0, `плотность 10%: затронуто ${(s10.hit * 100).toFixed(1)}% из ${s10.cells} ячеек, каждая целиком`)
  await setFx(id, fx, { density: 0.5 })
  const s50 = await share()
  ok(Math.abs(s50.hit - 0.5) <= 0.03, `плотность 50%: ${(s50.hit * 100).toFixed(1)}%`)
  await setFx(id, fx, { density: 0 })
  await snap('dens0')
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id, fx })
  await snap('dens-off')
  ok((await diff('dens0', 'dens-off')).cnt === 0, 'плотность 0: кадр прежний до байта')

  // Вытягивание 50%: ячейка 8·2^1,5 = 22,6 вдоль угла и 8/2^1,5 = 2,83 поперёк
  const long = 8 * 2 ** 1.5
  const s = await scene({ amount: 1, size: 8, stretch: 0.5, angle: 0 })
  const a0 = await stats(0, [[4, 0], [0, 4]])
  ok(Math.abs(a0.corr[0] - (1 - 4 / long)) < 0.04 && Math.abs(a0.corr[1]) < 0.03, `вытянуто по X: связь на сдвиге 4 вдоль ${a0.corr[0].toFixed(3)} при ${(1 - 4 / long).toFixed(3)}, поперёк ${a0.corr[1].toFixed(3)}`)
  await setFx(s.id, s.fx, { angle: 90 })
  const a90 = await stats(0, [[4, 0], [0, 4]])
  ok(Math.abs(a90.corr[1] - (1 - 4 / long)) < 0.04 && Math.abs(a90.corr[0]) < 0.03, `угол 90°: вытянуто по Y: ${a90.corr[1].toFixed(3)} вдоль, ${a90.corr[0].toFixed(3)} поперёк`)
  await setFx(s.id, s.fx, { angle: 0, stretch: -0.5 })
  const neg = await stats(0, [[4, 0], [0, 4]])
  ok(Math.abs(neg.corr[1] - (1 - 4 / long)) < 0.04 && Math.abs(neg.corr[0]) < 0.03, `вытягивание −50%: поперёк угла: ${neg.corr[1].toFixed(3)}, ${neg.corr[0].toFixed(3)}`)
  ok(Math.abs(a0.sd[0] / overlaySd(1) - 1) < 0.02, `разброс при вытягивании тот же: ${a0.sd[0].toFixed(2)}`)
}

// ---------------------------------------------------------------------------------------------
section('Время: смена рисунка, кэш, детерминизм')
{
  /** Сколько раз цепочка эффектов считалась заново при рендере кадров подряд (рендер отладочного кадра). */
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
  const { id, fx } = await scene({ amount: 0.5, speed: 0 })
  await snap('s0-0', 0)
  await snap('s0-7', 7)
  ok((await diff('s0-0', 's0-7')).cnt === 0, 'скорость 0: кадры 0 и 7 одинаковы до байта')
  const still = await runsOver([0, 1, 2, 7, 30])
  ok(still.at(-1) === 0, `скорость 0: кэш слоя не пересчитывается: ${still}`)
  await setFx(id, fx, { speed: 24 })
  // 24 смены при 30 кадрах: номер смены floor(n·24/30) — у кадров 0 и 1 он общий, у 2 новый
  for (const n of [0, 1, 2, 3, 5, 30]) await snap(`f${n}`, n)
  ok((await diff('f0', 'f1')).cnt === 0, 'скорость 24: кадры 0 и 1 в одной смене, одинаковы до байта')
  const d02 = await diff('f0', 'f2')
  ok(d02.cnt > 600000 && (await diff('f2', 'f3')).cnt > 600000 && (await diff('f0', 'f30')).cnt > 600000, `в разных сменах кадры разные: ${d02.cnt} байт`)
  const moving = await runsOver([0, 2, 3, 5])
  ok(moving.at(-1) === 3, `скорость 24: цепочка считается на каждом кадре: ${moving}`)
  const s2 = await stats(2)
  ok(Math.abs(s2.mean[0] - 128) <= 1 && Math.abs(s2.sd[0] / overlaySd(0.5) - 1) < 0.015, `другая смена — те же яркость и разброс: ${s2.mean[0].toFixed(2)}, ${s2.sd[0].toFixed(2)}`)
  await snap('f5-again', 5)
  ok((await diff('f5', 'f5-again')).cnt === 0, 'кадр 5 дважды: до байта')
  await snap('far', 97)
  await snap('f5-jump', 5)
  ok((await diff('f5', 'f5-jump')).cnt === 0, 'кадр 5 после прыжка на 97: до байта')
  // Просьба 2026-11-15: «Неподвижный» — рисунок стоит при любой скорости и при движении из группы «Движение»
  await setFx(id, fx, { still: 1, mDriftX: 40, mJitter: 3, mFlicker: 0.6 })
  for (const n of [0, 2, 7, 30]) await snap(`st${n}`, n)
  ok((await diff('st0', 'st2')).cnt === 0 && (await diff('st0', 'st7')).cnt === 0 && (await diff('st0', 'st30')).cnt === 0, 'Неподвижный: кадры 0, 2, 7, 30 одинаковы до байта при смене 24, плывёт, дрожании и мерцании')
  ok((await diff('st0', 'f0')).cnt === 0, 'Неподвижный: тот же рисунок, что у первого кадра')
  const frozen = await runsOver([0, 2, 7, 30])
  ok(frozen.at(-1) === 0, `Неподвижный: кэш слоя не пересчитывается: ${frozen}`)
  await setFx(id, fx, { still: 0, mDriftX: 0, mJitter: 0, mFlicker: 0 })
  await snap('back2', 2)
  ok((await diff('f2', 'back2')).cnt === 0, 'выключили — шум снова меняется, кадр 2 как раньше')
  await ev(async () => {
    window.__playback.seek(0)
    window.__playback.play()
    await new Promise((r) => setTimeout(r, 500))
    window.__playback.pause()
  })
  await snap('f5-played', 5)
  ok((await diff('f5', 'f5-played')).cnt === 0, 'кадр 5 после проигрывания: до байта')

  await setFx(id, fx, { seed: 2 })
  await snap('seed2', 5)
  ok((await diff('f5', 'seed2')).cnt > 600000, 'другое зерно: другой рисунок')
  await setFx(id, fx, { seed: 1 })

  // Разрез: рисунок от времени таймлайна, а не клипа
  for (const n of [59, 60, 61, 75]) await snap(`whole${n}`, n)
  const right = await ev((id) => window.__cuts.splitAt(2, id), id)
  const parts = await ev(() => window.__editor.getState().clips.length)
  ok(parts === 2, `клип разрезан на 2 с: ${parts} части (${right})`)
  let cutDiff = 0
  for (const n of [59, 60, 61, 75]) {
    await snap(`cut${n}`, n)
    cutDiff += (await diff(`whole${n}`, `cut${n}`)).cnt
  }
  ok(cutDiff === 0, `кадры 59, 60, 61, 75 после разреза те же до байта: ${cutDiff}`)
  await ev(() => window.__history.undo())

  // Час таймлайна: целочисленный хэш не теряет точность
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 3700 }), id)
  await setFx(id, fx, { size: 8, amount: 1 })
  const N = 3600 * 30
  const farS = await stats(N, [[4, 0], [8, 0]])
  ok(Math.abs(farS.corr[0] - 0.5) < 0.03 && Math.abs(farS.corr[1]) < 0.03 && Math.abs(farS.sd[0] / overlaySd(1) - 1) < 0.02, `на 3600 с ячейки те же: связь ${farS.corr.map((x) => x.toFixed(3))}, разброс ${farS.sd[0].toFixed(2)}`)
  await snap('h0', N)
  await snap('h2', N + 2)
  await snap('h0b', N)
  ok((await diff('h0', 'h2')).cnt > 600000 && (await diff('h0', 'h0b')).cnt === 0, 'на 3600 с рисунок меняется и повторяется до байта')

  // Перезагрузка
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 4 }), id)
  await setFx(id, fx, { size: 3, soft: 0.4, detail: 2, color: 1 })
  await snap('before-reload', 20)
  const a20 = await ev(() => Array.from(window.__snaps['before-reload']))
  const before = await ev(() => window.__editor.getState().clips.map((c) => [c.id, c.props, c.effects]))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  await wait(500)
  const after = await ev(() => window.__editor.getState().clips.map((c) => [c.id, c.props, c.effects]))
  ok(JSON.stringify(before) === JSON.stringify(after), 'после перезагрузки эффект и его значения те же')
  const b20 = await ev(async () => Array.from((await window.__frame.framePixels(20)).data))
  let cnt = 0
  for (let i = 0; i < a20.length; i++) if (a20[i] !== b20[i]) cnt++
  ok(cnt === 0, `и кадр 20 тот же до байта: ${cnt}`)
}

// ---------------------------------------------------------------------------------------------
section('Альфа, где виден, виньетка')
{
  await reset([640, 360], 'transparent')
  const id = await rect([200, 120, 40, 0.5], { rect: [160, 90, 320, 180] })
  await snap('alpha-plain')
  const fx = await addFx(id)
  await setFx(id, fx, { amount: 1, size: 4, color: 1 })
  await snap('alpha-noise')
  const a = await ev(() => {
    const A = window.__snaps['alpha-plain']
    const N = window.__snaps['alpha-noise']
    let alpha = 0
    let outside = 0
    let color = 0
    for (let i = 0; i < A.length; i += 4) {
      if (A[i + 3] !== N[i + 3]) alpha++
      if (A[i + 3] === 0 && (N[i] || N[i + 1] || N[i + 2] || N[i + 3])) outside++
      if (A[i] !== N[i]) color++
    }
    return { alpha, outside, color }
  })
  ok(a.alpha === 0, `полупрозрачный слой: альфа не изменилась ни в одном пикселе: ${a.alpha}`)
  ok(a.outside === 0 && a.color > 40000, `снаружи слоя пусто, внутри шум: ${a.outside}, ${a.color}`)

  // Тени 0: чёрное и тёмное не трогаются, тон = яркость
  let s = await scene({ amount: 1, shadows: 0, lights: 1 }, [0, 0, 0])
  await snap('dark')
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), s)
  await snap('dark-off')
  ok((await diff('dark', 'dark-off')).cnt === 0, '«В тенях» 0: чёрный слой прежний до байта')
  s = await scene({ amount: 1, shadows: 0, lights: 1 })
  const mid = await stats(0)
  ok(Math.abs(mid.sd[0] / (overlaySd(1) * B) - 1) < 0.02, `«В тенях» 0 на сером 128: сила по яркости, разброс ${mid.sd[0].toFixed(2)} при ${(overlaySd(1) * B).toFixed(2)}`)
  await setFx(s.id, s.fx, { shadows: 1, lights: 0 })
  const inv = await stats(0)
  ok(Math.abs(inv.sd[0] / (overlaySd(1) * (1 - B)) - 1) < 0.02, `«В светах» 0: разброс ${inv.sd[0].toFixed(2)} при ${(overlaySd(1) * (1 - B)).toFixed(2)}`)

  // Виньетка: в середине кадр прежний, у краёв шум
  s = await scene({ amount: 0 })
  await snap('vig-plain')
  await setFx(s.id, s.fx, { amount: 1, vignette: 1, vSize: 0.8, vSoft: 0.3 })
  const v = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    const plain = window.__snaps['vig-plain']
    let touched = 0
    for (let y = 140; y < 220; y++) for (let x = 260; x < 380; x++) for (let ch = 0; ch < 4; ch++) if (data[((H - 1 - y) * W + x) * 4 + ch] !== plain[((H - 1 - y) * W + x) * 4 + ch]) touched++
    const sd = (x0, y0, x1, y1) => {
      let sum = 0
      let sq = 0
      let n = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const val = data[((H - 1 - y) * W + x) * 4]
        sum += val
        sq += val * val
        n++
      }
      return Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2))
    }
    return { mid: touched, edge: sd(4, 4, 44, 44) }
  })
  // В углу 1600 пикселей: оценка разброса шумит на 2–3%
  ok(v.mid === 0 && Math.abs(v.edge / overlaySd(1) - 1) < 0.08, `виньетка: в середине кадр прежний до байта, в углу полный шум: ${v.mid}, ${v.edge.toFixed(1)}`)
  // Связь формы: второй эффект берёт форму первого
  const dimFx = await addFx(s.id, 'dim')
  await setFx(s.id, dimFx, { amount: 0, vignette: 1, vSize: 0.3, vSoft: 0 }, 'dim')
  await snap('own')
  await ev(({ id, fx, from }) => window.__effects.setVignetteLink(id, fx, from), { id: s.id, fx: s.fx, from: dimFx })
  await snap('linked')
  const linked = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    // Размер 30% без мягкости: шум уже на 40% от центра к краю, где при своей форме его нет
    const xs = [320 + 128, 320 - 128]
    return xs.map((x) => {
      let diffs = 0
      for (let y = 170; y < 190; y++) for (let dx = -6; dx < 6; dx++) if (Math.abs(data[((H - 1 - y) * W + x + dx) * 4] - 128) > 1) diffs++
      return diffs
    })
  })
  // 240 пикселей в окне, у шума на 100% от серого отходят почти все
  ok((await diff('own', 'linked')).cnt > 0 && linked.every((n) => n > 200), `«Как у…»: шум берёт форму виньетки соседнего эффекта: ${linked}`)
}

// ---------------------------------------------------------------------------------------------
section('Масштаб слоя и размер цели: рисунок в единицах слоя')
{
  // Слой 320×180 в углу кадра при 100% и он же при 200%: каждый пиксель первого — четыре одинаковых пикселя второго
  const read = async (scale, quality = 1) => {
    await reset([640, 360], '#000000', { quality })
    const id = await rect([128, 128, 128], { rect: [0, 0, 320, 180], scale })
    const fx = await addFx(id)
    await setFx(id, fx, { amount: 1, size: 2, color: 1 })
    return ev(async () => {
      const { data, W, H } = await window.__frame.framePixels(3)
      return { data: Array.from(data), W, H }
    })
  }
  const one = await read(1)
  const two = await read(2)
  const same = (a, b, k, w, h) => {
    let bad = 0
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = ((a.H - 1 - y) * a.W + x) * 4
      for (const [ox, oy] of [[0, 0], [k - 1, 0], [0, k - 1], [k - 1, k - 1]]) {
        const j = ((b.H - 1 - (y * k + oy)) * b.W + x * k + ox) * 4
        // Значение шума то же, а дизеринг вывода зависит от места пикселя: расхождение не больше уровня
        if (Math.abs(a.data[i] - b.data[j]) > 1 || Math.abs(a.data[i + 1] - b.data[j + 1]) > 1 || Math.abs(a.data[i + 2] - b.data[j + 2]) > 1) bad++
      }
    }
    return bad
  }
  ok(two.W === 640 && same(one, two, 2, 320, 180) === 0, `слой 200%: тот же рисунок, вдвое крупнее, до уровня дизеринга: ${same(one, two, 2, 320, 180)}`)
  const fine = await read(1, 2)
  ok(fine.W === 1280 && same(one, fine, 2, 320, 180) === 0, `качество кадра ×2 (${fine.W}×${fine.H}): тот же рисунок в единицах слоя: ${same(one, fine, 2, 320, 180)}`)

  // Ячейка мельче пикселя цели: сила падает как размер ячейки в пикселях, превью не зернистее экспорта
  await reset([640, 360], '#000000', { quality: 1 })
  const id = await rect([128, 128, 128])
  const fx = await addFx(id)
  await setFx(id, fx, { amount: 1, size: 0.5 })
  const small = await stats(0)
  ok(Math.abs(small.sd[0] / (overlaySd(1) * 0.5) - 1) < 0.02 && Math.abs(small.mean[0] - 128) <= 1, `размер 0,5 пикселя: разброс вдвое меньше: ${small.sd[0].toFixed(2)} при ${(overlaySd(1) * 0.5).toFixed(2)}`)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  const big = await stats(0)
  ok(Math.abs(big.sd[0] / overlaySd(1) - 1) < 0.02, `а при качестве ×2 ячейка — целый пиксель, разброс полный: ${big.sd[0].toFixed(2)}`)
}

// ---------------------------------------------------------------------------------------------
section('Порядок в стеке: размытие под шумом и над шумом')
{
  const build = async (order) => {
    await reset()
    const id = await rect([128, 128, 128])
    const ids = {}
    for (const type of order) ids[type] = await addFx(id, type)
    await setFx(id, ids.noise, { amount: 1 })
    await setFx(id, ids.gaussBlur, { amount: 4, repeat: 1 }, 'gaussBlur')
    return stats(0)
  }
  // Эффекты идут снизу вверх: добавленный позже стоит выше и считается позже
  const above = await build(['gaussBlur', 'noise'])
  await snap('noise-above')
  const below = await build(['noise', 'gaussBlur'])
  await snap('noise-below')
  ok((await diff('noise-above', 'noise-below')).cnt > 600000, 'порядок меняет кадр')
  ok(Math.abs(above.adj / (overlaySd(1) * 2 / Math.sqrt(Math.PI)) - 1) < 0.25 && below.adj < above.adj / 20, `шум выше размытия остаётся чётким: разность соседей ${above.adj.toFixed(2)} против ${below.adj.toFixed(3)} у размытого`)
}

// ---------------------------------------------------------------------------------------------
section('Свойство как все: ключи, отмена, группа, корректирующий, 3D, копия')
{
  await reset()
  const id = await rect([128, 128, 128])
  await wait(320)
  await select(id)
  const fx = await addFx(id)
  await wait(320)
  ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.length, id)) === 1, 'эффект добавлен')
  await ev(() => window.__history.undo())
  ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.length, id)) === 0, 'отмена убирает его одним шагом')
  await ev(() => window.__history.redo())
  const p = await ev(({ id, fx }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const pre = `fx:noise:${fx}.`
    return Object.fromEntries(Object.entries(c.props).filter(([k]) => k.startsWith(pre)).map(([k, v]) => [k.slice(pre.length), v.v]))
  }, { id, fx })
  ok(p.amount === 0.25 && p.size === 1 && p.soft === 0 && p.blend === 3 && p.color === 0 && p.speed === 24 && p.seed === 1 && p.detail === 1 && p.density === 1 && p.stretch === 0 && p.shadows === 1 && p.lights === 1 && p.vignette === 0, `значения по умолчанию по плану: ${JSON.stringify(p).slice(0, 200)}`)
  ok(JSON.stringify(p.c1) === '[1,1,1,1]' && JSON.stringify(p.c2) === '[0,0,0,1]', 'цвета по умолчанию: белый и чёрный')

  // Ключи на силе и размере: значение в кадре по линейному ходу
  await setProp(id, fxp(fx, 'amount'), 0, [[0, 0], [30, 1]])
  await setProp(id, fxp(fx, 'size'), 1, [[0, 4], [30, 16]])
  const k15 = await stats(15, [[5, 0]])
  ok(Math.abs(k15.sd[0] / overlaySd(0.5) - 1) < 0.03, `ключи силы: на кадре 15 сила 50%, разброс ${k15.sd[0].toFixed(2)} при ${overlaySd(0.5).toFixed(2)}`)
  ok(Math.abs(k15.corr[0] - 0.5) < 0.04, `ключи размера: на кадре 15 размер 10, связь на сдвиге 5: ${k15.corr[0].toFixed(3)}`)
  await snap('key0', 0)
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id, fx })
  await snap('key0-off', 0)
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, true), { id, fx })
  ok((await diff('key0', 'key0-off')).cnt === 0, 'на кадре 0 сила 0: кадр как без эффекта, до байта')

  // Экспорт: кадры до кодирования против рендера на паузе
  const frames = [3, 15, 22, 29]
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
      out.push({ f, cnt, len: a.length === data.length })
    }
    return out
  }, frames)
  ok(r.every((x) => !x.missing && x.len), `кадры экспорта перехвачены: ${r.filter((x) => !x.missing).length} из ${frames.length}`)
  ok(r.every((x) => x.cnt === 0), `шум с ключами в экспорте совпал с превью до байта: ${JSON.stringify(r)}`)

  // Копия слоя, папка, корректирующий, 3D: рисунок считается, ошибок нет
  await setProp(id, fxp(fx, 'amount'), 0.5)
  await setProp(id, fxp(fx, 'size'), 8)
  await snap('layer', 4)
  await select(id)
  const groupId = await ev(() => window.__groups.groupSelection())
  await snap('in-group', 4)
  ok((await diff('layer', 'in-group')).cnt === 0, `слой в папке: кадр тот же до байта (${groupId})`)
  await ev(() => window.__history.undo())
  await ev(({ id }) => window.__keys.writeProp(id, 'rotation', [20, 35, 10]), { id })
  const tilted = await stats(4)
  ok(tilted.sd[0] > 5, `повёрнутый в 3D слой: шум на месте, разброс ${tilted.sd[0].toFixed(1)}`)
  await ev(({ id }) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), { id })

  await reset()
  await rect([128, 128, 128])
  const adj = await ev(() => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  })
  const afx = await addFx(adj)
  await setFx(adj, afx, { amount: 0.5, size: 8 })
  const onAdj = await stats(4, [[4, 0]])
  ok(Math.abs(onAdj.sd[0] / overlaySd(0.5) - 1) < 0.02 && Math.abs(onAdj.corr[0] - 0.5) < 0.03 && Math.abs(onAdj.mean[0] - 128) <= 1, `корректирующий слой: тот же шум по формулам: ${onAdj.sd[0].toFixed(2)}, ${onAdj.corr[0].toFixed(3)}`)
  await snap('adj-a', 4)
  await snap('adj-b', 9)
  await snap('adj-c', 4)
  ok((await diff('adj-a', 'adj-b')).cnt > 600000 && (await diff('adj-a', 'adj-c')).cnt === 0, 'и он меняется по кадрам и повторяется до байта')
  // Сама цепочка корректирующего «Всё ниже» копирует кадр через половинные числа и с любым эффектом сдвигает дизеринг на уровень
  // (так было и до шума): нулевой шум сверяется с нулевым «Затемнить» до байта, а с кадром без эффектов — до уровня
  await setFx(adj, afx, { amount: 0 })
  await snap('adj-zero', 4)
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id: adj, fx: afx })
  await snap('adj-off', 4)
  const dimFx = await addFx(adj, 'dim')
  await setFx(adj, dimFx, { amount: 0 }, 'dim')
  await snap('adj-dim', 4)
  const vsOff = await diff('adj-zero', 'adj-off')
  ok((await diff('adj-zero', 'adj-dim')).cnt === 0 && vsOff.max <= 1, `корректирующий с силой 0: как любой нейтральный эффект до байта, с кадром без эффектов до уровня: ${vsOff.max}`)
}

// ---------------------------------------------------------------------------------------------
section('Карточка в инспекторе и правка виньетки на холсте')
{
  await reset()
  const id = await rect([128, 128, 128], { rect: [80, 40, 480, 280] })
  await wait(320)
  await select(id)
  await wait(150)
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait(150)
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  ok(text.indexOf('Grain') > text.indexOf('Стилизация') && text.indexOf('Стилизация') >= 0, `«Grain» в меню, в разделе «Стилизация»: ${text}`)
  await shot('v2-06c-menu')
  await menu.getByRole('button', { name: /^Grain/ }).click()
  await wait(200)
  const fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0]?.id, id)
  const card = page.locator(`[data-effect="${fx}"]`)
  const cardText = await card.textContent()
  ok(['Сила', 'Размер', 'Мягкость', 'Наложение', 'Перекрытие', 'Цвет', 'Серый', 'Смена в секунду', 'Зерно', 'Форма', 'Где виден', 'Виньетка'].every((t) => cardText.includes(t)), `карточка: основные строки и свёрнутые группы: ${cardText.slice(0, 160)}`)
  ok(!cardText.includes('Детализация') && !cardText.includes('В тенях') && !cardText.includes('Цвет 1') && !cardText.includes('Угол вытягивания'), 'редкое свёрнуто, цвета скрыты до выбора')
  await card.scrollIntoViewIfNeeded()
  await card.screenshot({ path: path.join(OUT, 'v2-06c-card.png') })
  await setProp(id, fxp(fx, 'color'), 3)
  await wait(150)
  const duo = await card.textContent()
  ok(duo.includes('Цвет 1') && duo.includes('Цвет 2'), 'два цвета показывают оба цвета')
  await card.getByText('Форма', { exact: true }).click()
  await wait(150)
  const form = await card.textContent()
  ok(form.includes('Детализация') && form.includes('Плотность') && form.includes('Вытянуть') && !form.includes('Угол вытягивания'), '«Форма» раскрывается на месте, угла нет, пока не вытянуто')
  await setProp(id, fxp(fx, 'stretch'), 0.4)
  await wait(150)
  ok((await card.textContent()).includes('Угол вытягивания'), 'вытянули — появился угол')
  await setProp(id, fxp(fx, 'color'), 2)
  await wait(150)
  const one = await card.textContent()
  ok(one.includes('Цвет 1') && !one.includes('Цвет 2'), 'один цвет: только «Цвет 1»')
  await card.screenshot({ path: path.join(OUT, 'v2-06c-card-open.png') })

  // Пресеты: строка сверху карточки, вид узнаётся по значениям
  const preset = card.locator(`[data-fx-preset="${fx}"]`)
  const labels = await preset.locator('option').allTextContents()
  ok(labels.join() === 'Свой,Обычный,Плёночное зерно,Дымка,Пылинки,Штрихи,Цветной' && (await preset.inputValue()) === '-1', `после ручных правок пресет «Свой», в списке: ${labels}`)
  const first = await card.locator('> div').nth(1).locator('> div').first().textContent()
  ok(first.startsWith('Пресет'), 'строка пресета — первая в карточке')
  const vals = () => ev(({ id, fx }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const g = (k) => c.props[`fx:noise:${fx}.${k}`]
    return { amount: g('amount').v, size: g('size').v, soft: g('soft').v, density: g('density').v, blend: g('blend').v, color: g('color').v, c1: g('c1').v, stretch: g('stretch').v, angle: g('angle').v, detail: g('detail').v, seed: g('seed').v, keys: g('amount').keys.length }
  }, { id, fx })
  await setProp(id, fxp(fx, 'seed'), 42)
  await setProp(id, fxp(fx, 'amount'), 0.1, [[0, 0.1], [20, 0.7]])
  await wait(320)
  const beforePreset = await vals()
  await preset.selectOption({ label: 'Пылинки' })
  await wait(320)
  const dust = await vals()
  ok(dust.amount === 0.9 && dust.size === 4 && dust.soft === 1 && dust.density === 0.02 && dust.blend === 2 && dust.color === 2 && JSON.stringify(dust.c1) === '[1,0.97,0.9,1]' && dust.stretch === 0 && dust.detail === 1 && dust.keys === 0, `«Пылинки» ставят свои значения, прочее из набора — по умолчанию: ${JSON.stringify(dust)}`)
  ok(dust.seed === 42 && (await preset.inputValue()) === '3' && !(await preset.locator('option').allTextContents()).includes('Свой'), 'зерно не тронуто, в списке выбраны «Пылинки», пункта «Свой» нет')
  await ev(() => window.__history.undo())
  await wait(120)
  ok(JSON.stringify(await vals()) === JSON.stringify(beforePreset), 'отмена возвращает прежние значения и ключи одним шагом')
  await ev(() => window.__history.redo())
  await preset.selectOption({ label: 'Штрихи' })
  await wait(320)
  const streaks = await vals()
  ok(streaks.stretch === 0.8 && streaks.angle === 90 && streaks.density === 1 && streaks.color === 0 && streaks.blend === 3, `«Штрихи» после «Пылинок»: плотность, цвет и наложение вернулись: ${JSON.stringify(streaks)}`)
  await setProp(id, fxp(fx, 'size'), 7)
  await wait(150)
  ok((await preset.inputValue()) === '-1', 'изменил размер — пресет снова «Свой»')
  await preset.selectOption({ label: 'Обычный' })
  await wait(320)
  await snap('preset-default')
  await ev(({ id, fx }) => window.__effects.resetEffect(id, fx), { id, fx })
  await setProp(id, fxp(fx, 'seed'), 42)
  await snap('reset-default')
  ok((await diff('preset-default', 'reset-default')).cnt === 0 && (await preset.inputValue()) === '0', '«Обычный» — как новый эффект, кадр до байта')
  await card.screenshot({ path: path.join(OUT, 'v2-06c-card-preset.png') })

  await ev(({ id, p }) => window.__keys.writeProp(id, p, 1), { id, p: fxp(fx, 'vignette') })
  await wait(200)
  ok((await page.locator('[data-fx-overlay]').count()) === 1 && (await page.locator(`[data-fx-canvas="${fx}"]`).count()) === 1, 'виньетка шума: форма сразу на холсте, кнопка правки в карточке')
  const before = await ev(({ id, p }) => window.__editor.getState().clips.find((c) => c.id === id).props[p].v, { id, p: fxp(fx, 'vX') })
  const h = await page.locator('[data-fx-handle="center"]').boundingBox()
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + h.width / 2 + 40, h.y + h.height / 2 + 10, { steps: 6 })
  await page.mouse.up()
  await wait(150)
  const moved = await ev(({ id, p }) => window.__editor.getState().clips.find((c) => c.id === id).props[p].v, { id, p: fxp(fx, 'vX') })
  ok(moved > before + 0.02, `центр виньетки шума тянется мышью: ${before} → ${moved.toFixed(3)}`)
  await shot('v2-06c-vignette')
  await page.keyboard.press('Escape')
}

// ---------------------------------------------------------------------------------------------
section('На фотографии: скриншоты и экспорт в файл')
{
  await reset([1920, 1080])
  await importFile(page, path.join(FIX, 'photo.jpg'), 1)
  const id = await ev(() => {
    const S = window.__editor
    const c = S.getState().clips[0]
    S.getState().updateClip(c.id, { duration: 2 })
    return c.id
  })
  await ev((id) => window.__keys.writeProp(id, 'scale', [1, 1, 1]), id)
  const fx = await addFx(id)
  const base = { amount: 0.25, size: 1, soft: 0, blend: 3, color: 0, c1: [1, 1, 1, 1], c2: [0, 0, 0, 1], speed: 24, seed: 1, detail: 1, density: 1, stretch: 0, angle: 0, shadows: 1, lights: 1 }
  const looks = {
    grain: { amount: 0.35, size: 1.5, soft: 0.5, shadows: 0.6, lights: 0.4 },
    blobs: { amount: 0.6, size: 90, soft: 1, detail: 3, blend: 4 },
    dust: { amount: 0.9, size: 4, soft: 1, density: 0.02, blend: 2, color: 2, c1: [1, 0.97, 0.9, 1] },
    color: { amount: 0.5, size: 2, color: 1 },
    duo: { amount: 0.55, size: 2.5, soft: 0.3, color: 3, blend: 4, c1: [1, 0.55, 0.1, 1], c2: [0.05, 0.2, 0.9, 1] },
    streaks: { amount: 0.5, size: 3, stretch: 0.8, angle: 90, soft: 0.5 },
  }
  for (const name in looks) {
    await setFx(id, fx, { ...base, ...looks[name] })
    await hookPng(page, 6, path.join(OUT, `v2-06c-photo-${name}.png`))
  }
  // Поверх сильного размытия: шум стоит выше
  await setFx(id, fx, { ...base, amount: 0.4, size: 1.5, soft: 0.3 })
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id, fx })
  const blur = await addFx(id, 'gaussBlur')
  await setFx(id, blur, { amount: 60 }, 'gaussBlur')
  await ev(({ id, blur }) => window.__effects.moveEffect(id, blur, 0), { id, blur })
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, true), { id, fx })
  const order = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => e.type), id)
  ok(order.join() === 'gaussBlur,noise', `размытие под шумом: ${order}`)
  await hookPng(page, 6, path.join(OUT, 'v2-06c-photo-over-blur.png'))
  await select(id)
  await wait(300)
  await shot('v2-06c-editor')

  // Файл: кодек сглаживает мелкое зерно, поэтому сверяются мягкие пятна; сам шум сверен до байта выше
  await setFx(id, fx, { ...base, ...looks.blobs })
  const file = await exportTo(page, 'v2-06c-export')
  const a = path.join(OUT, 'v2-06c-export-12.png')
  const b = path.join(OUT, 'v2-06c-frame-12.png')
  exportFrame(file, 12, a)
  await hookPng(page, 12, b)
  const db = psnrOf(a, b)
  ok(db > 36, `кадр 12 файла против рендера: PSNR ${db.toFixed(1)} дБ`)
  ok(fs.statSync(file).size > 10000, 'файл экспорта записан')
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length}`)
section('Неподвижный: включается мышью')
{
  const id = await ev(() => {
    const S = window.__editor, P = S.getState().project
    S.setState({ clips: [], selection: [] })
    const c = window.__project.newShapeClip(P, 0, { duration: 2 }, { radius: 40, size: [700, 500, 0], fill: [0.5, 0.5, 0.55, 1] })
    S.getState().addClip(c)
    window.__effects.addEffect(c.id, 'noise')
    S.getState().setSelection([c.id])
    return c.id
  })
  await page.waitForTimeout(300)
  const fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0].id, id)
  await page.locator(`[data-prop="fx:noise:${fx}.still"]`).scrollIntoViewIfNeeded()
  ok(await page.getByText('Смена в секунду').first().isVisible(), 'до включения «Смена в секунду» видна')
  await page.locator(`[data-prop="fx:noise:${fx}.still"] [role=switch]`).click()
  await page.waitForTimeout(200)
  const v = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:noise:${fx}.still`]?.v, { id, fx })
  ok(v === 1, `клик включил «Неподвижный»: ${v}`)
  ok(!(await page.getByText('Смена в секунду').first().isVisible().catch(() => false)), 'строка «Смена в секунду» скрыта: она бы не действовала')
  await shot('v2-06c-noise-still')
}

await app.close()
finish()
