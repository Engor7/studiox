// «Аура»: облако и частицы из движущихся пикселей слоя. Нейтральность до байта, неподвижное не дымит, след позади движения,
// кадр после прыжка равен кадру подряд (догон памяти кадров), распад слоя, перезагрузка, экспорт, меню мышью и догон в превью.
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 150) => page.waitForTimeout(ms)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), fxEdit: null, maskSel: null, range: null })
  window.__editor.getState().setProject({ width: 1080, height: 1080, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
/** Текст: from — откуда прилетает ключами за 20 кадров, без from — стоит */
const text = (from) => ev((from) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newTextClip(P, 0, { duration: 4, text: 'AURA' }, { position: [540, 540, 0], fill: [1, 1, 1, 1], fontSize: 170 })
  if (from) c.props.position = { v: [540, 540, 0], keys: [{ id: 'a', f: 0, v: [...from, 0], ease: { kind: 'linear' } }, { id: 'b', f: 20, v: [540, 540, 0], ease: { kind: 'linear' } }] }
  S.getState().addClip(c)
  S.getState().setSelection([c.id])
  return c.id
}, from)
const addFx = (id, values = {}) => ev(({ id, values }) => {
  const fx = window.__effects.addEffect(id, 'aura')
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:aura:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
  return fx
}, { id, values })
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:aura:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const snap = (name, n) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
/** Средняя яркость в прямоугольнике кадра (сверху вниз), 0..255 */
const mean = (name, [x0, y0, x1, y1]) => ev(({ name, r }) => {
  const { data, W, H } = window.__snaps[name]
  let sum = 0, n = 0
  for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) { const i = ((H - 1 - y) * W + x) * 4; sum += (data[i] + data[i + 1] + data[i + 2]) / 3; n++ }
  return sum / n
}, { name, r: [x0, y0, x1, y1] })
/** Рамка белого текста в кадре */
const inkBox = (name) => ev((name) => {
  const { data, W, H } = window.__snaps[name]
  let x0 = W, y0 = H, x1 = 0, y1 = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  return [x0, y0, x1 + 1, y1 + 1]
}, name)

section('Нейтральность')
{
  await reset()
  const id = await text()
  await snap('plain', 24)
  const fx = await addFx(id, { amount: 0, count: 0 })
  await snap('off', 24)
  let d = await diff('plain', 'off')
  ok(d.count === 0, `без облака и частиц кадр не меняется до байта: ${d.count} байт`)
  // Облако из всего силуэта: 0,06·0,002 за кадр, накоплено 1/(1−e^(−3/45)) ≈ 15,5 раза, плотность ·1,6 — меньше 0,3% уровня
  await setFx(id, fx, { amount: 0.002, still: 1 })
  await snap('tiny', 24)
  d = await diff('plain', 'tiny')
  ok(d.max <= 1, `чуть выше нуля шейдер работает, но кадр в пределах округления: ${d.max} уровня`)
}

section('Неподвижное не дымит: облако и частицы — от сдвинувшихся пикселей')
{
  await reset()
  const id = await text()
  await snap('plain', 30)
  await addFx(id, { still: 0, count: 6000 })
  await snap('static', 30)
  const d = await diff('plain', 'static')
  ok(d.count === 0, `неподвижный текст при «В покое» 0 не меняется до байта: ${d.count} байт`)
}

section('След позади движения, а не впереди')
{
  await reset()
  const id = await text([140, 540])
  await snap('plainMove', 24)
  const box = await inkBox('plainMove')
  ok(box[0] > 200 && box[2] < 900, `текст прилетел в середину: ${box}`)
  await addFx(id, { still: 0, count: 0, flow: 0, turb: 0.3 })
  await snap('trail', 24)
  const behind = [Math.max(0, box[0] - 260), box[1], box[0] - 10, box[3]], ahead = [box[2] + 10, box[1], Math.min(1080, box[2] + 260), box[3]]
  const [b0, b1, a0, a1] = [await mean('plainMove', behind), await mean('trail', behind), await mean('plainMove', ahead), await mean('trail', ahead)]
  ok(b1 - b0 > 8, `слева, откуда прилетел текст, облако: ${b0.toFixed(1)} → ${b1.toFixed(1)}`)
  ok(Math.abs(a1 - a0) < 0.5, `справа, куда он не летал, пусто: ${a0.toFixed(2)} → ${a1.toFixed(2)}`)
}

section('Кадр после прыжка равен кадру подряд; один кадр дважды одинаков')
{
  await reset()
  const id = await text([140, 700])
  await addFx(id, { count: 6000 })
  await ev(async () => { for (let n = 0; n <= 24; n++) await window.__frame.framePixels(n) })
  await snap('seq', 24)
  await snap('far', 100)
  await snap('jump', 24)
  let d = await diff('seq', 'jump')
  ok(d.count === 0, `кадр 24 после прыжка с кадра 100 совпадает с проигрыванием подряд до байта: ${d.count} байт`)
  await snap('again', 24)
  d = await diff('jump', 'again')
  ok(d.count === 0, `тот же кадр второй раз: ${d.count} байт`)
  const trail = await mean('seq', [0, 560, 300, 760])
  ok(trail > 6, `в кадре правда есть след: яркость ${trail.toFixed(1)}`)
  // Правка на паузе пересчитывает всё облако, а не только последний шаг
  const fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0].id, id)
  await setFx(id, fx, { angle: 90 })
  await snap('down', 24)
  const [up, dn] = [await mean('seq', [0, 300, 1080, 500]), await mean('down', [0, 300, 1080, 500])]
  ok(up - dn > 2, `поток вниз уводит всё облако из верхней полосы: ${up.toFixed(1)} → ${dn.toFixed(1)}`)
}

section('«Уносит слой»: до окна слой как был, к концу его пиксели улетели')
{
  await reset()
  const id = await text()
  await snap('plainT', 60)
  await snap('plainEnd', 119)
  // «Уносит слой» излучает, как «Излучает»: в покое без дыма — значит, до распада кадр стоит
  await addFx(id, { mode: 1, when: 0, duration: 1.5, still: 0 })
  await snap('before', 60)
  const d = await diff('plainT', 'before')
  ok(d.count === 0, `до начала распада (с 75-го кадра) кадр не меняется: ${d.count} байт`)
  await snap('gone', 119)
  const box = await inkBox('plainEnd')
  const [p, g] = [await mean('plainEnd', box), await mean('gone', box)]
  ok(g < p * 0.5, `к концу клипа на месте букв меньше половины яркости: ${p.toFixed(1)} → ${g.toFixed(1)}`)
  await snap('mid', 100)
  const left = [box[0], box[1], (box[0] + box[2]) >> 1, box[3]], right = [(box[0] + box[2]) >> 1, box[1], box[2], box[3]]
  ok(await mean('mid', left) < await mean('mid', right), 'порядок «Слева»: левая половина ушла раньше правой')
}

section('Фото не дымит само по себе')
{
  await reset()
  await importFile(page, path.join(FIX, 'photo.jpg'), 1)
  await wait(500)
  const id = await ev(() => window.__editor.getState().clips[0].id)
  await snap('photo', 20)
  const fx = await addFx(id)
  const own = await ev(({ id, fx }) => { const c = window.__editor.getState().clips.find((c) => c.id === id); return [c.props[`fx:aura:${fx}.still`].v, c.props[`fx:aura:${fx}.behind`].v] }, { id, fx })
  ok(own[0] === 0 && own[1] === 0, `у непрозрачного слоя «В покое» 0 и облако поверх: ${own}`)
  await snap('photoFx', 20)
  const d = await diff('photo', 'photoFx')
  // ±1 на краю фото — пересэмплировка входа цепочки эффектов (NOTES, «Корректирующий: цель и область»), дыма нет
  ok(d.max <= 1, `неподвижное фото с аурой не дымит: разница не больше ${d.max} уровня в ${d.count} байтах`)
}

section('Перезагрузка и экспорт')
{
  await reset()
  const id = await text([140, 700])
  await addFx(id, { colorMode: 2, glow: 0.8 })
  const hash = () => ev(async () => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(24)).data))].map((b) => b.toString(16).padStart(2, '0')).join(''))
  const saved = await hash()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.length === 1)
  await wait(800)
  ok(await hash() === saved, 'после перезагрузки кадр 24 тот же до байта')
  const file = await exportTo(page, 'v3-aura')
  let worst = Infinity
  for (const n of [12, 24, 50]) {
    const a = path.join(OUT, `v3-aura-hook-${n}.png`), b = path.join(OUT, `v3-aura-exp-${n}.png`)
    await hookPng(page, n, a)
    exportFrame(file, n, b)
    worst = Math.min(worst, psnrOf(a, b))
  }
  // 36 дБ — общий порог «кадр файла против рендера»: потеря H.264 4:2:0
  ok(worst > 36, `кадры экспорта совпадают с рендером: PSNR не ниже ${worst.toFixed(1)} дБ`)
}

section('Мышью: меню «Добавить эффект» → «Аура», пресет, догон облака в превью после прыжка')
{
  await reset()
  const id = await text([140, 700])
  await wait(300)
  await page.locator('[data-add-effect]').click()
  await wait()
  const menu = page.locator('div.fixed.z-\\[60\\]')
  await menu.getByRole('button', { name: 'Аура', exact: true }).click()
  await wait(200)
  const c = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
  ok(c.effects.length === 1 && c.effects[0].type === 'aura', 'эффект добавился мышью')
  const fx = c.effects[0].id
  await page.locator(`[data-fx-preset="${fx}"]`).selectOption({ label: 'Энергия' })
  await wait(200)
  const mode = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:aura:${fx}.colorMode`].v, { id, fx })
  ok(mode === 2, `пресет «Энергия» поставил градиент: ${mode}`)
  await ev(() => window.__playback.seek(24 / 30 + 1e-4))
  const left = await page.waitForFunction(() => window.__comp && window.__comp.missing.length === 0, null, { timeout: 8000 }).then(() => 0, () => ev(() => window.__comp.missing.length))
  ok(left === 0, `превью догнало прошлые кадры: недостающих ${left}`)
  await wait(300)
  await shot('v3-aura-ui')
}

ok(errors.length === 0, `нет ошибок в консоли: ${errors.slice(0, 3).join(' | ')}`)
await app.close()
finish()
