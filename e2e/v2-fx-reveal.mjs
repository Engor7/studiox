// Переход эффектов: «Появление» и «Снятие» волной, из центра, россыпью. Настоящий Chrome/Metal, фото 1:1 с кадром.
// Общий проход для эффектов без ячеек, свой у ASCII (перебор знаков) и Пикселей (дробление ячеек).
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 250) => page.waitForTimeout(ms)

await ev(() => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), range: null })
  S.getState().setProject({ width: 1280, height: 720, fps: 30, quality: 1, background: '#1d2b44', motionBlur: false })
  window.__playback.seek(0)
})
await importFile(page, path.join(FIX, 'photo.jpg'), 1)
// Импорт вписывает фото 1920×1080 в кадр 1280×720 целиком: доли слоя совпадают с долями кадра
const photo = await ev(() => {
  const S = window.__editor
  S.getState().setSelection([])
  return S.getState().clips[0].id
})

/** Один эффект на слое с заданными значениями; ключи — [кадр, значение]. */
const fx = (id, type, values = {}, keyed = {}) => ev(({ id, type, values, keyed }) => {
  const S = window.__editor
  S.getState().updateClip(id, { effects: [] })
  window.__effects.addEffect(id, type)
  const c = S.getState().clips.find((c) => c.id === id)
  const e = c.effects[c.effects.length - 1]
  const props = { ...c.props }
  for (const k in values) props[`fx:${type}:${e.id}.${k}`] = { v: values[k], keys: [] }
  for (const k in keyed) props[`fx:${type}:${e.id}.${k}`] = { v: keyed[k][0][1], keys: keyed[k].map(([f, v], i) => ({ id: `rv${k}${i}`, f, v, ease: { kind: 'linear' } })) }
  S.getState().updateClip(id, { props })
  return e.id
}, { id, type, values, keyed })
const noFx = (id) => ev((id) => window.__editor.getState().updateClip(id, { effects: [] }), id)
const hide = (id, hidden) => ev(({ id, hidden }) => window.__editor.getState().updateClip(id, { hidden }), { id, hidden })
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  window.__snaps ??= {}
  window.__snaps[name] = await window.__frame.framePixels(n)
}, { name, n })
/** Сколько байт различается в прямоугольнике долей кадра (строки сверху вниз) и наибольшая разница. */
const diff = (a, b, x0 = 0, x1 = 1, y0 = 0, y1 = 1) => ev(({ a, b, x0, x1, y0, y1 }) => {
  const A = window.__snaps[a], B = window.__snaps[b], W = A.W, H = A.H
  let cnt = 0, max = 0
  for (let y = Math.floor(y0 * H); y < Math.ceil(y1 * H); y++) {
    const row = (H - 1 - y) * W
    for (let x = Math.floor(x0 * W); x < Math.ceil(x1 * W); x++) {
      for (let k = 0; k < 4; k++) {
        const d = Math.abs(A.data[(row + x) * 4 + k] - B.data[(row + x) * 4 + k])
        if (d) { cnt++; max = Math.max(max, d) }
      }
    }
  }
  return { cnt, max }
}, { a, b, x0, x1, y0, y1 })
const same = async (a, b, ...r) => (await diff(a, b, ...r)).cnt === 0

const BASE = { gaussBlur: { amount: 30 }, ascii: { colorMode: 2, palette: 0, cols: 90 }, pixels: { size: 48 } }
const HARD = { rvSoft: 0, rvRough: 0 }

section('Вход цепочки и границы хода')
// «Размытие 0» проходит цепочку эффектов без изменений: это кадр, который получает снятый эффект
await fx(photo, 'gaussBlur', { amount: 0 })
await snap('base')
await hide(photo, true)
await snap('empty')
await hide(photo, false)
const entry = {}
for (const type of ['gaussBlur', 'ascii', 'pixels']) {
  await fx(photo, type, BASE[type])
  await snap(`full-${type}`)
  // Снятый эффект — это вход его шага. Запас вокруг слоя у размытия и пикселей меняет цель, и пересэмплировка входа даёт ±1 уровень
  await fx(photo, type, { ...BASE[type], rvOut: 1 })
  await snap(`gone-${type}`)
  entry[type] = await diff('base', `gone-${type}`)
  await fx(photo, type, { ...BASE[type], rvOut: 1e-4 })
  await snap('t')
  const out = await diff(`full-${type}`, 't', 0.5, 1)
  await fx(photo, type, { ...BASE[type], rvIn: 1 - 1e-4 })
  await snap('t')
  const inn = await diff(`full-${type}`, 't', 0, 0.5)
  ok(out.cnt === 0 && inn.cnt === 0, `${type}: снятие 0,01% и появление 99,99% не трогают нетронутую половину до байта: ${JSON.stringify([out, inn])}`)
  await fx(photo, type, { ...BASE[type], rvIn: 0 })
  await snap('t')
  const none = await diff('empty', 't')
  ok(none.cnt === 0, `${type}: появление 0% — слоя нет, до байта: ${JSON.stringify(none)}`)
}
ok(entry.ascii.cnt === 0 && entry.gaussBlur.max <= 1 && entry.pixels.max <= 1, `снятие 100% — картинка без эффекта: ASCII до байта, с запасом вокруг слоя ±1 уровень пересэмплировки: ${JSON.stringify(entry)}`)
ok(!(await same('base', 'full-ascii')) && !(await same('base', 'full-pixels')) && !(await same('base', 'full-gaussBlur')), 'сами эффекты заметно меняют кадр')

section('Фронт по формуле')
for (const [type, angle, keep, fxr] of [['gaussBlur', 0, [0, 0.45, 0, 1], [0.55, 1, 0, 1]], ['gaussBlur', 180, [0.55, 1, 0, 1], [0, 0.45, 0, 1]], ['ascii', 90, [0, 1, 0, 0.45], [0, 1, 0.55, 1]], ['pixels', 0, [0, 0.45, 0, 1], [0.55, 1, 0, 1]]]) {
  await fx(photo, type, { ...BASE[type], ...HARD, rvOut: 0.5, rvAngle: angle })
  await snap('t')
  const a = await diff(`gone-${type}`, 't', ...keep), b = await diff(`full-${type}`, 't', ...fxr)
  ok(a.cnt === 0 && b.cnt === 0, `${type}, волна ${angle}°, ход 50%: позади фронта картинка, впереди эффект до байта: ${JSON.stringify([a, b])}`)
}
await fx(photo, 'gaussBlur', { ...BASE.gaussBlur, ...HARD, rvOut: 0.5, rvPattern: 1 })
await snap('t')
const centre = [await diff('gone-gaussBlur', 't', 0.45, 0.55, 0.42, 0.58), await diff('full-gaussBlur', 't', 0, 0.04, 0, 0.06)]
await fx(photo, 'gaussBlur', { ...BASE.gaussBlur, ...HARD, rvOut: 0.5, rvPattern: 2 })
await snap('t')
const toCentre = [await diff('full-gaussBlur', 't', 0.45, 0.55, 0.42, 0.58), await diff('gone-gaussBlur', 't', 0, 0.04, 0, 0.06)]
ok(centre.every((d) => d.cnt === 0) && toCentre.every((d) => d.cnt === 0), `«Из центра» открывает середину первой, «К центру» — углы: ${JSON.stringify([centre, toCentre])}`)

// Мягкость 100%, неровность 0: у точки с долей u ход q = 1 − u, вес картинки — smoothstep(q)
await fx(photo, 'gaussBlur', { ...BASE.gaussBlur, rvSoft: 1, rvRough: 0, rvOut: 0.5 })
await snap('t')
const soft = await ev(() => {
  const B = window.__snaps['gone-gaussBlur'], E = window.__snaps['full-gaussBlur'], T = window.__snaps.t, W = T.W, H = T.H
  let max = 0
  for (const u of [0.2, 0.4, 0.6, 0.8]) {
    const x = Math.round(u * W - 0.5), q = 1 - (x + 0.5) / W, s = q * q * (3 - 2 * q)
    for (let y = 0; y < H; y += 7) for (let k = 0; k < 3; k++) {
      const i = (y * W + x) * 4 + k
      max = Math.max(max, Math.abs(T.data[i] - (E.data[i] + (B.data[i] - E.data[i]) * s)))
    }
  }
  return max
})
ok(soft <= 1, `мягкий фронт: эффект + (картинка − эффект) · smoothstep(1 − u) ±1 уровень округления: ${soft.toFixed(2)}`)

section('ASCII и Пиксели по ячейкам')
// Фото вписано по ширине: единица слоя — пиксель кадра, ячейка 48. При мягкости 100% ячейка уровня k остаётся, пока (1 − u) · 5 < k + 1:
// u > 0,8 — ячейки 48, 0,6…0,8 — 24, 0,4…0,6 — 12, 0,2…0,4 — 6, левее — картинка.
// Выход кадра с дизерингом ±1: одна ячейка — соседние пиксели, различающиеся не больше чем на 2 уровня
await fx(photo, 'pixels', { ...BASE.pixels, rvSoft: 1, rvRough: 0, rvOut: 0.5 })
await snap('t')
await shot('v2-fx-reveal-pixels-ui')
const runs = await ev(() => {
  const T = window.__snaps.t, W = T.W, H = T.H
  const median = (u0, u1) => {
    const all = []
    for (let y = Math.round(H * 0.55); y < H * 0.95; y += 5) {
      const row = (H - 1 - y) * W
      let run = 1
      for (let x = Math.ceil(u0 * W) + 1; x < u1 * W; x++) {
        const a = (row + x) * 4, b = a - 4
        if ([0, 1, 2].every((k) => Math.abs(T.data[a + k] - T.data[b + k]) <= 2)) run++
        else { if (run > 1) all.push(run); run = 1 }
      }
    }
    all.sort((a, b) => a - b)
    return all[all.length >> 1]
  }
  return [median(0.84, 0.98), median(0.64, 0.76), median(0.44, 0.56), median(0.24, 0.36)]
})
// Сетка от центра слоя (640 px) с шагом 48 ложится на целые пиксели: у мозаики нет сглаженного пикселя на границе
ok(runs[0] === 48 && runs[1] === 24 && runs[2] === 12 && runs[3] === 6, `снятие Пикселей дробит ячейки 48 → 24 → 12 → 6 пикселей по ходу фронта: ${JSON.stringify(runs)}`)
const fineLeft = await diff('gone-pixels', 't', 0, 0.17)
ok(fineLeft.cnt === 0, `позади дробления — сама картинка до байта: ${JSON.stringify(fineLeft)}`)

await fx(photo, 'pixels', { ...BASE.pixels, rvIn: 0.5, rvPattern: 1 })
await snap('t')
const grown = [await diff('full-pixels', 't', 0.46, 0.54, 0.44, 0.56), await diff('empty', 't', 0, 0.03, 0, 0.05)]
ok(grown.every((d) => d.cnt === 0), `появление Пикселей из центра: выросшие ячейки — прежняя мозаика до байта, углы пусты: ${JSON.stringify(grown)}`)

// Перебор знаков: в пути ячейка ASCII не совпадает ни с картинкой, ни с эффектом
await fx(photo, 'ascii', { ...BASE.ascii, rvSoft: 1, rvRough: 0, rvOut: 0.5 })
await snap('t')
const band = [await diff('base', 't', 0.45, 0.55), await diff('full-ascii', 't', 0.45, 0.55)]
ok(band.every((d) => d.cnt > 1000), `ASCII в пути: ни картинка, ни прежние знаки: ${JSON.stringify(band)}`)
await fx(photo, 'ascii', { ...BASE.ascii, mix: 0, rvIn: 0 })
await snap('t')
ok(await same('empty', 't'), 'ASCII с силой 0 и появлением 0%: шаг не пропущен, слоя нет')

section('Ключи, повтор, корректирующий слой')
await fx(photo, 'ascii', { ...BASE.ascii, rvPattern: 3 }, { rvOut: [[0, 0], [30, 1]] })
await snap('k15', 15)
await snap('k15b', 15)
await snap('k40', 40)
await snap('k15c', 15)
await fx(photo, 'ascii', { ...BASE.ascii, rvPattern: 3, rvOut: 0.5 })
await snap('s15', 15)
ok(await same('k15', 's15'), 'ключи 0 → 100% за 30 кадров: кадр 15 равен ходу 50% до байта')
ok(await same('k15', 'k15b') && await same('k15', 'k15c'), 'кадр после повтора и после прыжка тот же до байта')
ok(!(await same('k15', 'k40')) && !(await same('k15', 'full-ascii')), 'россыпь по ходу открывает часть ячеек')

await noFx(photo)
await snap('plain')
const adj = await ev(() => {
  const S = window.__editor
  const c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
})
await fx(adj, 'gaussBlur', { amount: 0 })
await snap('adj-base')
const under = []
for (const [type, values] of [['gaussBlur', { ...BASE.gaussBlur, rvIn: 0 }], ['gaussBlur', { ...BASE.gaussBlur, rvOut: 1 }], ['ascii', { ...BASE.ascii, rvIn: 0 }], ['pixels', { ...BASE.pixels, rvIn: 0 }]]) {
  await fx(adj, type, values)
  await snap('t')
  under.push((await diff('adj-base', 't')).cnt)
}
await fx(adj, 'gaussBlur', { ...BASE.gaussBlur, ...HARD, rvIn: 0.5 })
await snap('t')
const half = [await diff('adj-base', 't', 0.55, 1), await diff('adj-base', 't', 0, 0.45)]
ok(under.every((n) => n === 0), `корректирующий слой: где эффекта нет, кадр как был, а не дыра: ${JSON.stringify(under)}`)
ok(half[0].cnt === 0 && half[1].cnt > 0, `корректирующий слой: появление 50% — эффект только позади фронта: ${JSON.stringify(half)}`)
await ev((id) => window.__editor.getState().removeClips?.([id]) ?? window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), adj)

section('Карточка, отмена, пресет')
const asciiId = await fx(photo, 'ascii', BASE.ascii)
await ev((id) => window.__editor.getState().setSelection([id]), photo)
await wait(400)
const group = page.locator(`[data-effect="${asciiId}"] [data-subgroup="Переход"]`)
ok(await group.count() === 1 && await page.locator(`[data-prop="fx:ascii:${asciiId}.rvOut"]`).count() === 0, 'у ASCII группа «Переход» последней и свёрнута')
await group.locator('button').first().click()
await wait()
await page.locator(`[data-prop="fx:ascii:${asciiId}.rvOut"] [data-numfield]`).click()
await page.keyboard.type('40')
await page.keyboard.press('Enter')
await wait()
const typed = await ev(({ id, e }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:ascii:${e}.rvOut`].v, { id: photo, e: asciiId })
await shot('v2-fx-reveal-card')
await page.keyboard.press('Meta+KeyZ')
await wait()
const undone = await ev(({ id, e }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:ascii:${e}.rvOut`].v, { id: photo, e: asciiId })
ok(Math.abs(typed - 0.4) < 1e-9 && undone === 0, `ввод «Снятие 40» в карточке и одна отмена: ${typed} → ${undone}`)
await ev(({ id, e }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, [`fx:ascii:${e}.rvOut`]: { v: 0.4, keys: [] } } })
}, { id: photo, e: asciiId })
await ev(async ({ id, e }) => (await import('/src/lib/asciiPresets.ts')).applyAsciiPreset(id, e, 2), { id: photo, e: asciiId })
const kept = await ev(({ id, e }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:ascii:${e}.rvOut`].v, { id: photo, e: asciiId })
ok(kept === 0.4, `пресет ASCII не сбрасывает переход: ${kept}`)
const cards = {}
for (const type of ['curves', 'pixels', 'gaussBlur', 'lut']) {
  const e = await fx(photo, type)
  await wait(300)
  cards[type] = await page.locator(`[data-effect="${e}"] [data-subgroup="Переход"]`).count()
}
ok(Object.values(cards).every((n) => n === 1), `«Переход» есть и в обычных, и в собственных карточках: ${JSON.stringify(cards)}`)

section('Перезагрузка, экспорт, 4K')
await fx(photo, 'pixels', { ...BASE.pixels, rvPattern: 4 }, { rvOut: [[0, 0], [30, 1]], rvIn: [[0, 0.4], [10, 1]] })
const hash = (n) => ev(async (n) => {
  const d = await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(n)).data)
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('')
}, n)
const h12 = await hash(12)
const before = await ev((id) => JSON.stringify(window.__editor.getState().clips.find((c) => c.id === id).props), photo)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
await wait(600)
const after = await ev((id) => JSON.stringify(window.__editor.getState().clips.find((c) => c.id === id)?.props), photo)
const h12b = await hash(12)
ok(before === after && h12 === h12b, `после перезагрузки ключи перехода те же, кадр 12 тот же до байта: ${h12.slice(0, 12)} / ${h12b.slice(0, 12)}`)

const file = await exportTo(page, 'v2-fx-reveal-export')
const psnr = []
for (const n of [6, 18]) {
  const a = path.join(OUT, `v2-fx-reveal-export-${n}.png`), b = path.join(OUT, `v2-fx-reveal-frame-${n}.png`)
  exportFrame(file, n, a)
  await hookPng(page, n, b)
  psnr.push(psnrOf(a, b))
}
ok(psnr.every((db) => db > 36), `кадры экспорта в ходе перехода против рендера: PSNR ${psnr.map((d) => d.toFixed(1)).join(', ')} дБ`)

await ev(() => window.__editor.getState().setProject({ quality: 2 }))
await fx(photo, 'gaussBlur', { amount: 0 })
await snap('base4k')
await fx(photo, 'ascii', { ...BASE.ascii, ...HARD, rvOut: 0.5 })
await snap('t4k')
const k4 = [await diff('base4k', 't4k', 0, 0.45), await diff('base4k', 't4k', 0.55, 1)]
const size4k = await ev(() => [window.__snaps.t4k.W, window.__snaps.t4k.H])
await ev(() => window.__editor.getState().setProject({ quality: 1 }))
ok(size4k[0] === 2560 && k4[0].cnt === 0 && k4[1].cnt > 0, `при качестве ×2 фронт там же в долях слоя: ${JSON.stringify([size4k, k4])}`)

ok(errors.length === 0, `нет ошибок в консоли: ${errors.length}`)
await app.close()
finish()
