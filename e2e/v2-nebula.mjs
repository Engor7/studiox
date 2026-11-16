// «Nebula»: нейтральность до байта, любой цвет, движение и его период (кадр на 3600-й секунде), повтор и перезагрузка, вариант,
// общее движение кнопками карточки, появление и исчезновение кнопками,
// разрез слоя, переход по рисунку, качество ×2, превью против экспорта, пресеты глазами.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 150) => page.waitForTimeout(ms)
const reset = (quality = 1) => ev((quality) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, range: null })
  window.__editor.getState().setProject({ width: 1080, height: 1080, fps: 30, quality, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, quality)
/** Слой: прямоугольник во весь кадр или текст посередине */
const layer = (kind, duration = 6) => ev(({ kind, duration }) => {
  const S = window.__editor, P = S.getState().project
  const c = kind === 'rect'
    ? window.__project.newShapeClip(P, 0, { duration }, { radius: 0, size: [1080, 1080, 0], position: [540, 540, 0], fill: [1, 1, 1, 1] })
    : window.__project.newTextClip(P, 0, { text: 'ICE', duration }, { position: [540, 540, 0], fontSize: 420 })
  S.getState().addClip(c)
  return c.id
}, { kind, duration })
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'nebula'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:nebula:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const mean = (name) => ev((name) => {
  const { data } = window.__snaps[name], m = [0, 0, 0]
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) m[c] += data[i + c]
  return m.map((x) => x / (data.length / 4))
}, name)
/** Разброс яркости, уровни: у плоской заливки он почти ноль, у видимого рельефа — десятки */
const spread = (name) => ev((name) => {
  const { data } = window.__snaps[name]
  let a = 0, b = 0, n = 0
  for (let i = 0; i < data.length; i += 4) { const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; a += y; b += y * y; n++ }
  return Math.sqrt(b / n - (a / n) ** 2)
}, name)
const hashOf = (n) => ev(async (n) => { const { data } = await window.__frame.framePixels(n); let h = 0; for (let i = 0; i < data.length; i++) h = (h * 31 + data[i]) >>> 0; return h }, n)
const png = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))

section('Нейтральность: сила 0 — кадр до байта, чуть выше нуля — шейдер работает')
await reset()
let id = await layer('text')
await snap('plain', 30)
let fx = await addFx(id)
ok(!!fx, 'эффект добавлен')
ok(await ev(() => window.__fx.EFFECTS.some((e) => e.type === 'nebula' && e.category === 'Стилизация' && e.presets.length === 8)), 'в «Стилизации», восемь пресетов')
await setFx(id, fx, { amount: 0 })
await snap('zero', 30)
ok((await diff('plain', 'zero')).max === 0, 'сила 0: кадр до байта')
await setFx(id, fx, { amount: 0.02 })
await snap('tiny', 30)
let d = await diff('plain', 'tiny')
// 2% от разницы цвета до 255 уровней — не больше 5,1 уровня, плюс уровень округления
ok(d.count > 0 && d.max <= 6, `сила 2%: меняет, но не больше 6 уровней (${d.max}, пикселей ${d.count})`)
await setFx(id, fx, { amount: 1 })
await snap('full', 30)
d = await diff('plain', 'full')
ok(d.count > 50000, `сила 100%: буквы изо льда (${d.count} значений изменилось)`)
await png('v2-nebula-text', 30)

section('Любой цвет')
await reset()
id = await layer('rect')
fx = await addFx(id)
await setFx(id, fx, { color: [1, 0, 1, 1], glow: [1, 0.6, 1, 1] })
await snap('magenta', 30)
let m = await mean('magenta')
// Цвет узнаётся: свои каналы выше чужого хотя бы на 15% диапазона. Рельеф: разброс яркости от 10 уровней, у плоской заливки он около нуля
ok(m[0] - m[1] > 38 && m[2] - m[1] > 38, `пурпурный: красный и синий выше зелёного (${m.map((x) => x.toFixed(0)).join(', ')})`)
let sp = await spread('magenta')
ok(sp > 10, `и рельеф виден, а не плоское пятно: разброс яркости ${sp.toFixed(1)}`)
await setFx(id, fx, { color: [0, 1, 0.2, 1], glow: [0.7, 1, 0.7, 1] })
await snap('green', 30)
m = await mean('green')
ok(m[1] - m[0] > 38 && m[1] - m[2] > 38, `зелёный: зелёный выше остальных (${m.map((x) => x.toFixed(0)).join(', ')})`)
sp = await spread('green')
ok(sp > 10, `и рельеф виден: разброс яркости ${sp.toFixed(1)}`)
await png('v2-nebula-green', 30)

section('Движение и его период')
await setFx(id, fx, { color: [0, 0.4, 1, 1], glow: [1, 0.8, 0.5, 1], boil: 0 })
await snap('still0', 0)
await snap('still90', 90)
ok((await diff('still0', 'still90')).max === 0, 'без движения кадры 0 и 90 одинаковы до байта')
await setFx(id, fx, { boil: 0.3 })
await snap('boil0', 0)
await snap('boil90', 90)
ok((await diff('boil0', 'boil90')).count > 100000, 'клубится: через 3 с рисунок другой')
await snap('boil90again', 90)
ok((await diff('boil90', 'boil90again')).max === 0, 'тот же кадр дважды — до байта')
await snap('boil10', 10)
await snap('boil90jump', 90)
ok((await diff('boil90', 'boil90jump')).max === 0, 'после прыжка — до байта')
// Период 2π: при скорости 2π/20 рисунок повторяется каждые 20 с. Кадр на 3600-й секунде — тот же, что на нулевой
await ev((id) => window.__editor.getState().updateClip(id, { duration: 3601 }), id)
for (const [key, label] of [['boil', 'клубится'], ['fly', 'полёт'], ['spin', 'вращение']]) {
  await setFx(id, fx, { boil: 0, fly: 0, spin: 0, [key]: (2 * Math.PI) / 20 })
  await snap(`${key}0`, 0)
  await snap(`${key}3600`, 3600 * 30)
  await snap(`${key}10`, 10 * 30)
  d = await diff(`${key}0`, `${key}3600`)
  const half = await diff(`${key}0`, `${key}10`)
  ok(d.max <= 1 && half.count > 100000, `${label}: кадр на 3600 с равен нулевому (разница ${d.max}), через полпериода другой`)
}
await png('v2-nebula-ice', 30)

section('Разрез слоя: рисунок не прыгает')
await ev((id) => window.__editor.getState().updateClip(id, { duration: 6 }), id)
await setFx(id, fx, { boil: 0.3, fly: 0, spin: 0 })
await snap('beforeCut', 60)
await ev((id) => window.__cuts.splitClip(id, 1.4), id)
await wait()
await snap('afterCut', 60)
ok((await diff('beforeCut', 'afterCut')).max === 0, 'кадр после разреза до байта тот же')

section('Переход по рисунку')
await reset()
id = await layer('text')
await snap('textPlain', 30)
fx = await addFx(id)
ok(await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:nebula:${fx}.rvRough`]?.v === 1, { id, fx }), 'фронт по рисунку: неровность 100% по умолчанию')
await setFx(id, fx, { rvIn: 0 })
await snap('in0', 30)
const empty = await ev(() => { const { data } = window.__snaps.in0; let n = 0; for (let i = 0; i < data.length; i++) n = Math.max(n, data[i] * (i % 4 < 3)); return n })
ok(empty === 0, 'появление 0% — слоя нет, кадр чёрный')
await setFx(id, fx, { rvIn: 1, rvOut: 1 })
await snap('out100', 30)
ok((await diff('textPlain', 'out100')).max === 0, 'снятие 100% — исходный текст до байта')
await setFx(id, fx, { rvIn: 0.5, rvOut: 0 })
await png('v2-nebula-appear', 30)
await setFx(id, fx, { rvIn: 1, rvOut: 0.5 })
await png('v2-nebula-thaw', 30)

section('Вариант: другие скалы')
await reset()
id = await layer('rect')
fx = await addFx(id)
await setFx(id, fx, { boil: 0 })
await snap('seed0', 30)
await setFx(id, fx, { boil: 0, seed: 7 })
await snap('seed7', 30)
await snap('seed7again', 30)
await setFx(id, fx, { boil: 0, seed: 8 })
await snap('seed8', 30)
ok((await diff('seed0', 'seed7')).count > 200000 && (await diff('seed7', 'seed8')).count > 200000, 'вариант 7 и 8 — другой рисунок, чем 0 и друг у друга')
ok((await diff('seed7', 'seed7again')).max === 0, 'один вариант — тот же рисунок до байта')
await png('v2-nebula-seed7', 30)

section('Общее движение: кнопки в карточке работают')
// Клубится включено: «Нет» должно остановить и его, а не только общий блок
await setFx(id, fx, { boil: 0.3, seed: 0 })
await ev((id) => { window.__editor.getState().setSelection([id]); window.__playback.seek(1) }, id)
await wait(400)
/** Раскрыть группу карточки по заголовку, если свёрнута */
const openGroup = async (title) => {
  const head = page.locator('button', { hasText: new RegExp(`^${title}$`) }).last()
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
  await wait(150)
}
await openGroup('Движение')
await page.locator('[data-motion-preset="Дышит"]').click()
await wait(200)
await snap('breathe0', 0)
await snap('breathe15', 15)
ok((await diff('breathe0', 'breathe15')).count > 100000, 'Дышит: камера покачивается — кадры 0 и 15 разные')
await page.locator('[data-motion-preset="Нет"]').click()
await wait(200)
await snap('none0', 0)
await snap('none15', 15)
ok((await diff('none0', 'none15')).max === 0, 'Нет: всё стоит, кадры одинаковы до байта')
ok((await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:nebula:${fx}.boil`].v, { id, fx })) === 0, '«Нет» обнулило и своё «Клубится»')
await page.locator('[data-motion-preset="Мерцает"]').click()
await wait(200)
await snap('flicker0', 0)
await snap('flicker15', 15)
d = await diff('none0', 'flicker0')
ok(d.count > 50000 && (await diff('flicker0', 'flicker15')).count > 50000, 'Мерцает: свет переливается и меняется во времени')
await page.locator('[data-motion-preset="Нет"]').click()
await wait(200)
// Плывёт на ширину слоя за 20 с — полный оборот камеры: на 3600-й секунде тот же кадр
await ev((id) => window.__editor.getState().updateClip(id, { duration: 3601 }), id)
await setFx(id, fx, { boil: 0, mDriftX: 1080 / 20 })
await snap('pan0', 0)
await snap('pan3600', 3600 * 30)
await snap('pan5', 5 * 30)
d = await diff('pan0', 'pan3600')
ok(d.max <= 1 && (await diff('pan0', 'pan5')).count > 100000, `Плывёт: панорама, через четверть оборота другой кадр, на 3600 с — нулевой (разница ${d.max})`)
await setFx(id, fx, { mDriftX: 0 })
await ev((id) => window.__editor.getState().updateClip(id, { duration: 6 }), id)

section('Появление и исчезновение кнопками: снятие отстаёт от появления')
await reset()
id = await layer('text')
await snap('sweepPlain', 30)
fx = await addFx(id)
await ev((id) => { window.__editor.getState().setSelection([id]); window.__playback.seek(0) }, id)
await wait(400)
await openGroup('Переход')
await page.locator(`[data-fx-sweep-in="${fx}"]`).click()
await wait(200)
const keysOf = (key) => ev(({ id, fx, key }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:nebula:${fx}.${key}`].keys.map((k) => [k.f, k.v]), { id, fx, key })
const black = (name) => ev((name) => { const { data } = window.__snaps[name]; for (let i = 0; i < data.length; i++) if (i % 4 < 3 && data[i]) return false; return true }, name)
let kin = await keysOf('rvIn'), kout = await keysOf('rvOut')
// 30 к/с: появление 0 → 0,8 с, снятие 0,35 → 1,5 с
ok(JSON.stringify(kin) === '[[0,0],[24,1]]' && JSON.stringify(kout) === '[[11,0],[45,1]]', `ключи появления: ${JSON.stringify(kin)}, снятия: ${JSON.stringify(kout)}`)
await snap('sweep0', 0)
ok(await black('sweep0'), 'кадр 0: слоя ещё нет')
await snap('sweep46', 46)
ok((await diff('sweepPlain', 'sweep46')).max === 0, 'после хода — исходный текст до байта')
await png('v2-nebula-sweep-12', 12)
await png('v2-nebula-sweep-24', 24)
await png('v2-nebula-sweep-34', 34)
await ev(() => window.__history.checkpoint())
await ev(() => window.__playback.seek(3))
await wait(200)
await page.locator(`[data-fx-sweep-out="${fx}"]`).click()
await wait(200)
kin = await keysOf('rvIn')
kout = await keysOf('rvOut')
ok(JSON.stringify(kin) === '[[0,0],[24,1],[111,1],[135,0]]' && JSON.stringify(kout) === '[[11,0],[45,1],[90,1],[125,0]]', `исчезновение добавило ключи: ${JSON.stringify(kin)}, ${JSON.stringify(kout)}`)
await snap('sweep89', 89)
await snap('sweep136', 136)
ok((await diff('sweepPlain', 'sweep89')).max === 0, 'до исчезновения — исходный текст до байта')
ok(await black('sweep136'), 'после исчезновения слоя нет')
await png('v2-nebula-vanish-100', 100)
await png('v2-nebula-vanish-118', 118)
await shot('v2-nebula-sweep-card')
await ev(() => window.__history.undo())
await wait(200)
kin = await keysOf('rvIn')
ok(JSON.stringify(kin) === '[[0,0],[24,1]]', 'одна отмена убирает исчезновение целиком')

section('Качество ×2: та же картинка, только чётче')
await reset(1)
id = await layer('rect')
fx = await addFx(id)
await setFx(id, fx, { boil: 0 })
await snap('q1', 30)
await ev(() => window.__editor.getState().setProject({ quality: 2 }))
await wait(200)
await snap('q2', 30)
const q = await ev(() => {
  const a = window.__snaps.q1, b = window.__snaps.q2
  if (b.W !== a.W * 2) return { psnr: 0, W: b.W }
  let se = 0
  for (let y = 0; y < a.H; y++) for (let x = 0; x < a.W; x++) for (let c = 0; c < 3; c++) {
    const s = (b.data[((2 * y) * b.W + 2 * x) * 4 + c] + b.data[((2 * y) * b.W + 2 * x + 1) * 4 + c] + b.data[((2 * y + 1) * b.W + 2 * x) * 4 + c] + b.data[((2 * y + 1) * b.W + 2 * x + 1) * 4 + c]) / 4
    se += (s - a.data[(y * a.W + x) * 4 + c]) ** 2
  }
  return { psnr: 10 * Math.log10((255 * 255) / (se / (a.W * a.H * 3))), W: b.W }
})
// Рисунок фрактальный: вдвое больше пикселей показывают мелкие октавы, которых в обычном кадре нет. Ниже 30 дБ — уже другой рисунок
ok(q.psnr > 30, `качество ×2, уменьшенное вдвое, совпадает с обычным: PSNR ${q.psnr.toFixed(1)} дБ`)

section('Превью против экспорта, перезагрузка')
await reset(1)
id = await layer('rect', 1)
fx = await addFx(id)
const file = await exportTo(page, 'v2-nebula')
let worst = Infinity
for (const n of [5, 15, 25]) {
  const a = path.join(OUT, `v2-nebula-hook-${n}.png`), b = path.join(OUT, `v2-nebula-exp-${n}.png`)
  await hookPng(page, n, a)
  exportFrame(file, n, b)
  worst = Math.min(worst, psnrOf(a, b))
}
ok(worst > 36, `кадры экспорта совпадают с рендером: PSNR не ниже ${worst.toFixed(1)} дБ`)
const beforeReload = await hashOf(20)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame && !!window.__persist)
await wait(600)
ok((await hashOf(20)) === beforeReload, 'после перезагрузки кадр до байта тот же')

section('Карточка и пресеты глазами')
await ev((id) => { window.__editor.getState().setSelection([id]); window.__playback.seek(1 / 3) }, await ev(() => window.__editor.getState().clips[0].id))
await wait(600)
await shot('v2-nebula-card')

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? `: ${errors[0]}` : ''}`)
await app.close()
finish()
