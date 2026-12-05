// «Mist»: нейтральность, дымка не мылит тёмное, свет расползается, тени поднимаются, край фото без каймы, текст светится наружу, пресеты глазами.
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)
const reset = (size = [1080, 1350]) => ev((size) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, size)
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'soft'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:soft:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const presetValues = (index) => ev((index) => {
  const def = window.__fx.EFFECTS.find((e) => e.type === 'soft'), values = {}
  for (const p of def.params) if (def.presets.some((s) => p.key in s.values)) values[p.key] = def.presets[index].values[p.key] ?? p.def
  return values
}, index)
const snap = (name) => ev(async (name) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(0) }, name)
const px = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - Math.round(y * (H - 1))) * W + Math.round(x * (W - 1))) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
/** Резкость: средний модуль разности соседей по яркости. */
const sharpness = (name) => ev((name) => {
  const { data, W, H } = window.__snaps[name]
  let s = 0, n = 0
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W - 1; x += 2) {
    const i = (y * W + x) * 4, j = i + 4
    s += Math.abs(data[i] + data[i + 1] + data[i + 2] - data[j] - data[j + 1] - data[j + 2]); n++
  }
  return s / n
}, name)
const png = async (name) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev(() => window.__frame.framePng(0)), 'base64'))
const photo = async (file, count = 1) => {
  await importFile(page, file, count)
  return ev(() => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration: 2 })
    return c.id
  })
}

section('Эффект в меню и карточка')
{
  await reset()
  const id = await photo(path.join(FIX, 'm2-portrait.jpg'))
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait()
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait()
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  ok(text.indexOf('Mist') > text.indexOf('Стилизация'), '«Mist» в разделе «Стилизация»')
  await menu.getByRole('button', { name: 'Mist', exact: true }).click()
  await wait(300)
  const c = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
  ok(c.effects.length === 1 && c.effects[0].type === 'soft', 'эффект добавился')
  await shot('v2-soft-inspector')
}

section('Портрет: нейтральность и смягчение')
{
  await reset()
  const id = await photo(path.join(FIX, 'm2-portrait.jpg'))
  await snap('none')
  const f = await addFx(id)
  await setFx(id, f, { amount: 0 })
  await snap('zero')
  ok((await diff('none', 'zero')).count === 0, 'Сила 0: кадр до байта')
  await setFx(id, f, { amount: 0.0001 })
  await snap('tiny')
  const t = await diff('none', 'tiny')
  ok(t.max <= 1, `Сила 0,0001: отличие не больше единицы (${t.max})`)
  await setFx(id, f, { amount: 0.7 })
  await snap('soft')
  const s0 = await sharpness('none'), s1 = await sharpness('soft')
  ok(s1 < s0 * 0.97, `картинка мягче: резкость ${s0.toFixed(2)} → ${s1.toFixed(2)}`)
  ok(s1 > s0 * 0.5, `но не мыло: ${s1.toFixed(2)} из ${s0.toFixed(2)}`)
  // Край фото: без тёмной каймы от размытия за краем
  const edge = await px('soft', 0.002, 0.5), inner = await px('soft', 0.03, 0.5), edge0 = await px('none', 0.002, 0.5)
  ok(edge[0] + edge[1] + edge[2] >= Math.min(inner[0] + inner[1] + inner[2], edge0[0] + edge0[1] + edge0[2]) - 30, `у края кадра нет тёмной каймы: ${edge} / ${inner} / было ${edge0}`)
  await png('v2-soft-portrait-before')
  await setFx(id, f, { amount: 0 })
  await png('v2-soft-portrait-none')
  await setFx(id, f, { amount: 0.7 })
  await png('v2-soft-portrait')
  const NAMES = ['soft', 'light', 'dream', 'promist', 'warm', 'cold']
  for (let i = 0; i < NAMES.length; i++) {
    await setFx(id, f, await presetValues(i))
    await png(`v2-soft-portrait-${NAMES[i]}`)
  }
}

section('Сцена с огнями: тёмное не мылится, свет расползается, тени поднимаются')
{
  await reset([1080, 1080])
  const id = await photo(path.join(FIX, 'night.png'))
  await snap('n0')
  const f = await addFx(id)
  // Только дымка и свечение: цвет не трогаем
  await setFx(id, f, { amount: 1, lift: 0, contrast: 1, sat: 1, warm: 0 })
  await snap('n1')
  const sky0 = await px('n0', 0.5, 0.1), sky1 = await px('n1', 0.5, 0.1)
  ok(Math.abs(sky0[2] - sky1[2]) <= 4, `тёмное небо вдали от огней почти то же: ${sky0} → ${sky1}`)
  const d = await ev(() => {
    const A = window.__snaps.n0.data, B = window.__snaps.n1.data
    let darker = 0, brighter = 0
    for (let i = 0; i < A.length; i++) if (i % 4 !== 3) { if (B[i] < A[i] - 2) darker++; if (B[i] > A[i] + 20) brighter++ }
    return { darker, brighter }
  })
  ok(d.darker === 0, `дымка и свечение только светлее («Светлее», тёмное не сереет): темнее ${d.darker}`)
  ok(d.brighter > 5000, `вокруг огней появился ореол: ${d.brighter} каналов ярче на 20+`)
  await png('v2-soft-night')
  await setFx(id, f, { lift: 0.2 })
  await snap('n2')
  const sky2 = await px('n2', 0.5, 0.1)
  ok(sky2[0] > sky1[0] + 25, `«Поднять тени»: чёрное приподнято ${sky1} → ${sky2}`)
  await setFx(id, f, { lift: 0, warm: 1 })
  await snap('n3')
  const w0 = await px('n1', 0.5, 0.9), w1 = await px('n3', 0.5, 0.9)
  ok(w1[0] - w1[2] > w0[0] - w0[2], `«Тепло»: красный растёт относительно синего ${w0} → ${w1}`)
}

section('Текст: светится наружу')
{
  await reset([1080, 1080])
  const id = await ev(() => {
    const S = window.__editor, P = S.getState().project
    const c = window.__project.newTextClip(P, 0, { duration: 2, text: 'SOFT' }, { textColor: [1, 0.85, 0.7, 1], fontSize: 280, position: [540, 540, 0] })
    S.getState().addClip(c)
    return c.id
  })
  await snap('t0')
  const f = await addFx(id)
  const thresh = await ev(({ id, f }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:soft:${f}.thresh`]?.v, { id, f })
  ok(thresh < 0.3, `у текста порог ниже: ${thresh}`)
  await setFx(id, f, {})
  await snap('t1')
  const a0 = await px('t0', 0.5, 0.33), a1 = await px('t1', 0.5, 0.33)
  ok(a1[0] > a0[0] + 8, `над буквами мягкий ореол: ${a0} → ${a1}`)
  const corner = await px('t1', 0.02, 0.02)
  ok(corner[0] <= 2, `угол кадра не тронут: ${corner}`)
  await png('v2-soft-text')
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.join(' | ')}`)
finish()
await app.close?.()
