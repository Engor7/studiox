// K1: параметры точных кривых, подотрезки, настоящая мышь, график Canvas, OPFS и экспорт.
// STUDIOX_BEFORE_URL=http://localhost:5175/ — прошлый коммит для сравнения кадров до байта.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const load = () => ev(async () => { window.K1 = await import('/src/lib/ease.ts') })
await load()
const hash = (p, f) => p.evaluate(async f => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(f)).data))].join(','), f)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, graphOpen: false, graphFocus: null, graphMode: 'value', range: null, easePresets: [], zoom: 150 })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const setup = (p, { fn = 'outBack', params = null, n = 1, defaults = false } = {}) => p.evaluate(async ({ fn, params, n, defaults }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  const ease = { kind: 'fn', fn, ...params }
  if (defaults) {
    const p = window.K1.easeParams(ease)
    Object.assign(ease, { amount: p.defaultAmount, count: p.defaultCount })
  }
  const ids = []
  for (let i = 0; i < n; i++) {
    const c = window.__project.newShapeClip(S.getState().project, 0, { name: `Кривая ${i + 1}`, duration: 61 / 30 }, { size: [160, 90, 0], fill: [0.2, 0.7, 1, 1], radius: 8, position: [100, 90 + i * 90, 0] })
    for (const [path, a, b] of [['position', [100, 90 + i * 90, 0], [450, 90 + i * 90, 0]], ['scale', [0.5, 0.5, 1], [0.8, 0.8, 1]], ['rotation', [0, 0, 0], [0, 20, 40]]]) c.props[path] = { v: a, keys: [{ id: `${c.id}-${path}-a`, f: 0, v: a, ease }, { id: `${c.id}-${path}-b`, f: 60, v: b, ease: { kind: 'linear' } }] }
    S.getState().addClip(c)
    ids.push(c.id)
    await new Promise(requestAnimationFrame)
  }
  S.setState({ selection: ids, keySelection: new Set(ids.map(id => `${id}-position-a`)) })
  window.__playback.seek(18 / 30)
  return ids
}, { fn, params, n, defaults })
const clip = id => ev(id => window.__editor.getState().clips.find(c => c.id === id), id)
const apply = fn => page.locator(`[data-ease="${fn}"]`).click()
const input = async (selector, text) => {
  await page.locator(`${selector} [data-numfield]`).click()
  const field = page.locator(`${selector} input`)
  await field.fill(String(text)); await field.press('Enter')
}
const amount = '[data-ease-params] [data-ease-amount]'
const count = '[data-ease-params] [data-ease-count]'

section('Прежние функции во всех сторонах и явные значения по умолчанию')
const compatibility = await ev(() => {
  const A = window.K1, result = []
  for (const family of ['Back', 'Elastic', 'Bounce']) for (const side of ['in', 'out', 'inOut']) {
    const e = A.familyEase(family, side), p = A.easeParams(e)
    let implicit = 0, explicit = 0
    for (let i = 0; i <= 200; i++) {
      const t = i / 200, expected = A.EASE_FNS[e.fn](t)
      implicit = Math.max(implicit, Math.abs(A.evalEase(e, t) - expected))
      explicit = Math.max(explicit, Math.abs(A.evalEase({ ...e, amount: p.defaultAmount, count: p.defaultCount }, t) - expected))
    }
    result.push({ fn: e.fn, implicit, explicit })
  }
  return result
})
ok(compatibility.every(x => x.implicit < 1e-9 && x.explicit < 1e-9), `9 кривых × 201 точка: прежние функции и явные defaults, максимум ${Math.max(...compatibility.map(x => x.explicit))}`)
if (process.env.STUDIOX_BEFORE_URL) {
  const old = await open({ url: process.env.STUDIOX_BEFORE_URL })
  try {
    for (const family of ['Back', 'Elastic', 'Bounce']) for (const side of ['in', 'out', 'inOut']) {
      const fn = side + family
      await setup(old.page, { fn })
      const reference = await Promise.all([0, 7, 19, 37, 59].map(f => hash(old.page, f)))
      const same = []
      for (const defaults of [false, true]) {
        await setup(page, { fn, defaults })
        for (const [i, f] of [0, 7, 19, 37, 59].entries()) same.push(await hash(page, f) === reference[i])
      }
      ok(same.every(Boolean), `${fn}: позиция, масштаб и поворот, 5 кадров без параметров и с defaults до байта как b95912c`)
    }
    ok(old.errors.length === 0, 'в прошлом коммите нет ошибок консоли')
  } finally { await old.close() }
}

section('Перелёт, размах и высота по формулам')
const math = await ev(() => {
  const A = window.K1, series = e => Array.from({ length: 20001 }, (_, i) => A.evalEase({ kind: 'fn', ...e }, i / 20000))
  const back = series({ fn: 'outBack', amount: 0.25 }), zero = series({ fn: 'outBack', amount: 0 })
  const spring = series({ fn: 'outElastic', amount: 0.3, count: 3 })
  let crosses = 0, sign = -1
  for (const v of spring) {
    if (Math.abs(v - 1) < 1e-10) continue
    const next = Math.sign(v - 1)
    if (next !== sign) crosses++
    sign = next
  }
  const ratio = Math.sqrt(0.4), fall = 1 / (1 + 2 * (ratio + ratio * ratio))
  const bounce = t => A.evalEase({ kind: 'fn', fn: 'outBounce', amount: 0.4, count: 2 }, t)
  const contacts = [fall, fall + 2 * fall * ratio, 1].map(bounce)
  const minima = [bounce(fall + fall * ratio), bounce(fall + 2 * fall * ratio + fall * ratio * ratio)]
  let nearDefault = 0
  const legacy = t => t < 1 / 2.75 ? 7.5625 * t * t : t < 2 / 2.75 ? 7.5625 * (t - 1.5 / 2.75) ** 2 + 0.75 : t < 2.5 / 2.75 ? 7.5625 * (t - 2.25 / 2.75) ** 2 + 0.9375 : 7.5625 * (t - 2.625 / 2.75) ** 2 + 0.984375
  for (let i = 0; i <= 200; i++) nearDefault = Math.max(nearDefault, Math.abs(A.evalEase({ kind: 'fn', fn: 'outBounce', amount: 0.25 + 1e-12, count: 3 }, i / 200) - legacy(i / 200)))
  const extremes = []
  for (const family of ['Back', 'Elastic', 'Bounce']) for (const side of ['in', 'out', 'inOut']) for (const amount of [0, 0.0001, 1]) for (const count of [1, family === 'Bounce' ? 8 : 10]) {
    const e = { fn: side + family, amount, count }, values = series(e)
    extremes.push(values[0] === 0 && values.at(-1) === 1 && values.every(Number.isFinite))
  }
  const bounceZero = series({ fn: 'outBounce', amount: 0, count: 8 })
  const fractional = series({ fn: 'outElastic', amount: 1, count: 1.25 - 1e-6 }), next = series({ fn: 'outElastic', amount: 1, count: 1.25 + 1e-6 })
  return { back: Math.max(...back), zero: Math.max(...zero), mono: zero.every((v, i) => !i || v >= zero[i - 1]), spring: Math.max(...spring), crosses, contacts, minima, nearDefault, extremes: extremes.every(Boolean), fractional: Math.max(...fractional.map((v, i) => Math.abs(v - next[i]))), bounceZero: bounceZero.every((v, i) => Math.abs(v - (i / 20000) ** 2) < 1e-12) }
})
ok(Math.abs(math.back - 1.25) < 0.001 && math.zero === 1 && math.mono, `Back: максимум ${math.back}, при 0% — монотонно до 1`)
ok(Math.abs(math.spring - 1.3) < 0.005 && math.crosses === 3, `Elastic: первый/наибольший выход ${math.spring}, пересечений ${math.crosses}`)
ok(math.contacts.every(v => Math.abs(v - 1) < 1e-12) && Math.abs(math.minima[0] - 0.6) < 0.005 && Math.abs(math.minima[1] - 0.84) < 1e-12, `Bounce: три касания цели, минимумы ${math.minima}`)
ok(math.nearDefault < 1e-9 && math.bounceZero, `Обобщённая Bounce около 25%/3 совпадает с независимой старой формулой ${math.nearDefault}; 0% — падение без отскоков`)
ok(math.extremes, '9 направлений при 0%, 0,01%, 100% и предельных count: конечные значения, начало 0, конец 1')
// При Δcount=2e−6 фаза меняется на ≤2πe−6, вместе с гладкой огибающей отклонение <1e−4.
ok(math.fractional < 1e-4, `Дробные колебания плавно проходят границу последней полуволны: ${math.fractional}`)

section('Разделение и склейка настроенной кривой, сравнения и кэш')
await reset()
let [id] = await setup(page, { fn: 'outElastic', params: { amount: 0.3, count: 3 } })
const split = await ev(id => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id)
  const before = Array.from({ length: 61 }, (_, f) => window.__anim.evalProp(c.props.position, f)[0])
  const newId = window.__keys.insertKeyOnCurve(id, 'position', 23)
  const middle = S.getState().clips.find(c => c.id === id).props.position.keys
  const after = Array.from({ length: 61 }, (_, f) => window.__anim.evalProp({ ...c.props.position, keys: middle }, f)[0])
  S.setState({ keySelection: new Set([newId]) })
  window.__keys.deleteSelectedKeys()
  const joined = S.getState().clips.find(c => c.id === id).props.position.keys
  return { error: Math.max(...before.map((v, i) => Math.abs(v - after[i]))), middle: middle.map(k => k.ease), joined: joined[0].ease, n: joined.length }
}, id)
ok(split.error < 1e-9 && split.middle.slice(0, 2).every(e => e.amount === 0.3 && e.count === 3), `Ключ на 23-м кадре сохраняет параметры и 61 значение: ошибка ${split.error}`)
ok(split.n === 2 && split.joined.fn === 'outElastic' && split.joined.amount === 0.3 && split.joined.count === 3 && split.joined.a === undefined && split.joined.b === undefined, 'Удаление ключа восстанавливает целую кривую с параметрами')
const comparisons = await ev(() => {
  const A = window.K1, e = { kind: 'fn', fn: 'outBack', amount: 0.25 }, other = { ...e, amount: 0.7 }
  const { left, right } = A.splitEase(e, 0.4), wrong = { ...right, amount: 0.7 }
  return { equal: A.sameEase(e, other), joined: A.joinEase(left, wrong), left, differentFits: JSON.stringify(A.fitBezier(e)) !== JSON.stringify(A.fitBezier(other)), name: A.easeName(e), count: A.sameEase({ kind: 'fn', fn: 'outElastic', count: 3 }, { kind: 'fn', fn: 'outElastic', count: 4 }) }
})
ok(!comparisons.equal && !comparisons.count && JSON.stringify(comparisons.joined) === JSON.stringify(comparisons.left) && comparisons.differentFits && comparisons.name.includes('перелёт 25%'), 'Сравнение, запрет склейки разных настроек, кэш Безье и название учитывают параметры')

section('Настоящая мышь: три слоя, одна отмена, библиотека и график')
const ids = await setup(page, { n: 3 })
await page.locator('[data-ease-params="Back"]').waitFor()
await ev(() => window.__history.checkpoint())
const beforeDrag = await ev(ids => ids.map(id => window.__editor.getState().clips.find(c => c.id === id).props.position.keys[0].ease), ids)
const box = await page.locator(`${amount} [data-numfield]`).boundingBox()
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + box.width / 2 - 3, box.y + box.height / 2, { steps: 3 })
await page.waitForTimeout(400)
await page.mouse.move(box.x + box.width / 2 - 6, box.y + box.height / 2, { steps: 3 })
await page.mouse.up()
await page.waitForTimeout(350)
const changed = await ev(ids => ids.map(id => window.__editor.getState().clips.find(c => c.id === id).props.position.keys[0].ease), ids)
ok(changed.every(e => Math.abs(e.amount - (0.10000407084289596 - 0.06)) < 1e-9), `Перетаскивание на −6 px меняет Перелёт у трёх слоёв: ${changed.map(e => e.amount)}`)
await page.keyboard.press('Meta+KeyZ')
ok(JSON.stringify(await ev(ids => ids.map(id => window.__editor.getState().clips.find(c => c.id === id).props.position.keys[0].ease), ids)) === JSON.stringify(beforeDrag), 'Один ⌘Z отменяет весь жест с паузой у трёх слоёв')
await page.keyboard.press('Meta+Shift+KeyZ')
ok(JSON.stringify(await ev(ids => ids.map(id => window.__editor.getState().clips.find(c => c.id === id).props.position.keys[0].ease), ids)) === JSON.stringify(changed), 'Один повтор возвращает параметры всех слоёв')
await input(amount, 25)
await shot('v2-k1-back-library')

const card = await ev(() => {
  const d = document.querySelector('[data-ease-curve]').getAttribute('d')
  const points = [...d.matchAll(/[ML]([^,]+),([^ML]+)/g)].map(m => [Number(m[1]), Number(m[2])])
  const s = 3 // 4·3³/(27·(3+1)²) = 0,25.
  const f = t => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2
  const values = Array.from({ length: 241 }, (_, i) => f(i / 240)), lo = Math.min(-0.05, ...values), hi = Math.max(1.05, ...values)
  return Math.max(...[24, 60, 120, 180, 216].map(i => Math.abs(points[i][1] - (58 - (f(i / 240) - lo) / (hi - lo) * 54))))
})
ok(card < 1e-6, `График карточки в пяти точках по независимой кубике: ${card} SVG px`)

await page.locator('[data-save-ease]').click()
await page.locator('[data-ease-section] input[placeholder="Название"]').fill('Перелёт 25')
await page.locator('[data-ease-section] input[placeholder="Название"]').press('Enter')
ok(await ev(() => window.__editor.getState().easePresets.some(p => p.name === 'Перелёт 25' && p.ease.amount === 0.25)), 'Своя кривая сохраняет параметры')
await ev(id => { window.__editor.setState({ selection: [id], keySelection: new Set([`${id}-rotation-a`]) }) }, ids[1])
await page.locator('[data-ease="Перелёт 25"]').click()
ok((await clip(ids[1])).props.rotation.keys[0].ease.amount === 0.25, 'Сохранённая кривая применяется к другому ключу')
await apply('outElastic')
ok((await clip(ids[1])).props.rotation.keys[0].ease.amount === undefined && (await clip(ids[1])).props.rotation.keys[0].ease.count === undefined, 'Выбор миниатюры сбрасывает настройки на прежние defaults')
await input(amount, 30); await input(count, 3)
await shot('v2-k1-elastic-library')
await apply('outBounce'); await input(amount, 40); await input(count, 2)
await shot('v2-k1-bounce-library')
ok((await clip(ids[1])).props.rotation.keys[0].ease.count === 2, 'Высота и число отскоков редактируются мышью и вводом')

// На Canvas записываем реальные команды рисования, а не модель графика.
const checkGraph = async mode => {
  await ev(({ id, mode }) => {
    const S = window.__editor, c = S.getState().clips.find(c => c.id === id)
    const props = { ...c.props, scale: { v: [0.5, 0.5, 1], keys: [] }, rotation: { v: [0, 0, 0], keys: [] } }
    S.setState({ clips: [{ ...c, props }], selection: [id], keySelection: new Set([`${id}-position-a`]), graphOpen: true, graphMode: mode, graphFocus: null })
  }, { id: ids[0], mode })
  await page.locator('[data-graph] canvas').waitFor()
  const result = await ev(async mode => {
    const ctx = document.querySelector('[data-graph] canvas').getContext('2d'), originals = {}, paths = []
    let points = []
    for (const name of ['beginPath', 'moveTo', 'lineTo', 'stroke']) {
      originals[name] = ctx[name]
      ctx[name] = function (...args) {
        if (name === 'beginPath') points = []
        if (name === 'moveTo' || name === 'lineTo') points.push(args)
        if (name === 'stroke' && this.lineWidth === 1.5 && points.length > 20) paths.push(points.slice())
        return originals[name].apply(this, args)
      }
    }
    window.__editor.setState(s => ({ keySelection: new Set(s.keySelection) }))
    await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame)
    for (const [name, fn] of Object.entries(originals)) ctx[name] = fn
    const s = window.__editor.getState(), A = window.__graph, c = A.graphData(s).curves[0], g = window.__graphView
    const sc = g.scales.byProp.get(c.prop.id), v = g.view, curve = paths[0] ?? []
    const slope = t => 12 * (t - 1) ** 2 + 6 * (t - 1)
    const f = t => 1 + 4 * (t - 1) ** 3 + 3 * (t - 1) ** 2
    const differences = [0.1, 0.25, 0.5, 0.75, 0.9].map(q => {
      const x = A.xOfFrame(c.prop.clip, q * 60, 30, v)
      const p = curve.reduce((a, b) => Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a, [Infinity, Infinity])
      const t = A.frameOfX(c.prop.clip, p[0], 30, v) / 60
      const value = mode === 'speed' ? 350 / 2 * slope(t) : 100 + 350 * f(t)
      return Math.abs(p[1] - A.yOf(sc, value, v))
    })
    return { paths: paths.length, differences }
  }, mode)
  // Скорость fn — центральная разность с h=0,001: ошибка кубики O(h²), <0,01 CSS px.
  ok(result.paths > 0 && result.differences.every(d => d < (mode === 'speed' ? 0.01 : 1e-6)), `Canvas, ${mode}, пять точек: ${JSON.stringify(result)}`)
  await shot(`v2-k1-graph-${mode}`)
}
await checkGraph('value'); await checkGraph('speed')

section('Копия, разрез, группа, папка и перезагрузка')
;[id] = await setup(page, { fn: 'outElastic', params: { amount: 0.3, count: 3 } })
const frames = [0, 11, 24, 47, 59], initial = await Promise.all(frames.map(f => hash(page, f)))
await ev(() => { window.__history.checkpoint(); window.__playback.seek(24 / 30); window.__cuts.splitAtPlayhead() })
ok((await Promise.all(frames.map(f => hash(page, f)))).every((h, i) => h === initial[i]), 'Разрез слоя с настроенными кривыми сохраняет кадры до байта')
await ev(() => window.__history.undo())
await ev(id => window.__editor.getState().select(id), id)
await page.keyboard.press('Meta+KeyD')
const copies = await ev(() => window.__editor.getState().clips)
ok(copies.length === 2 && copies.every(c => Object.values(c.props).filter(p => p.keys.length).every(p => p.keys[0].ease.amount === 0.3 && p.keys[0].ease.count === 3)), 'Копия слоя сохраняет все параметры кривых')
await ev(() => window.__history.undo())
await ev(id => window.__editor.getState().select(id), id)
await page.keyboard.press('Meta+KeyG')
ok((await Promise.all(frames.map(f => hash(page, f)))).every((h, i) => h === initial[i]), 'Группа с настроенными кривыми сохраняет кадры до байта')
const folder = await ev(async () => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-k1-project', { create: true })
  await window.__folder.saveTo(d)
  const { doc } = await window.__folder.readProject(d)
  await window.__folder.openFrom(d)
  return doc.clips.some(c => Object.values(c.props).some(p => p.keys.some(k => k.ease.amount === 0.3 && k.ease.count === 3)))
})
ok(folder && (await Promise.all(frames.map(f => hash(page, f)))).every((h, i) => h === initial[i]), 'Настоящая папка OPFS сохраняет параметры и все кадры')
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__folder && window.__editor.getState().clips.length > 0)
await load()
ok((await Promise.all(frames.map(f => hash(page, f)))).every((h, i) => h === initial[i]) && (await clip(id)).props.position.keys[0].ease.count === 3 && await ev(() => window.__editor.getState().easePresets.some(p => p.name === 'Перелёт 25' && p.ease.amount === 0.25)), 'Перезагрузка сохраняет параметры, свои кривые и кадры до байта')

section('Корректирующий слой, свет и замок')
await reset()
const special = await ev(async () => {
  const S = window.__editor, P = S.getState().project
  const clips = [window.__project.newAdjustClip(P, 0, { duration: 2 }), window.__project.newLightClip(P, 0, 'ambient', { duration: 2 }), window.__project.newShapeClip(P, 0, { duration: 2, locked: true })]
  for (const c of clips) {
    const path = c.kind === 'light' ? 'intensity' : 'opacity'
    c.props[path] = { v: 1, keys: [{ id: `${c.id}-a`, f: 0, v: 1, ease: { kind: 'fn', fn: 'outBack' } }, { id: `${c.id}-b`, f: 30, v: 0.5, ease: { kind: 'linear' } }] }
    S.getState().addClip(c)
    await new Promise(requestAnimationFrame)
  }
  S.setState({ selection: clips.map(c => c.id), keySelection: new Set(clips.map(c => `${c.id}-a`)) })
  window.__history.checkpoint()
  window.__keys.patchEaseParams({ amount: 0.25 })
  const values = S.getState().clips.map(c => ({ kind: c.kind, amount: Object.values(c.props).find(p => p.keys.length).keys[0].ease.amount }))
  window.__history.undo()
  return { values, undone: S.getState().clips.every(c => Object.values(c.props).filter(p => p.keys.length).every(p => p.keys[0].ease.amount === undefined)) }
})
ok(special.values.filter(c => c.kind !== 'shape').every(c => c.amount === 0.25) && special.values.find(c => c.kind === 'shape').amount === undefined, 'Общая правка работает у света и корректирующего слоя, замок пропускается')
ok(special.undone, 'Одна отмена возвращает параметры света и корректирующего слоя')

section('Превью равно настоящему экспорту')
await reset()
await setup(page, { fn: 'outElastic', params: { amount: 0.3, count: 3 } })
const exported = await ev(async frames => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map()
  proto.render = function (scene) {
    const r = original.call(this, scene), f = Math.round(scene.time * 30)
    if (this !== window.__comp && frames.includes(f)) {
      const gl = this.gl, data = new Uint8Array(scene.W * scene.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, scene.W, scene.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState(); got.set(f, data)
    }
    return r
  }
  try {
    const s = window.__editor.getState()
    await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
  } finally { proto.render = original }
  let different = 0
  for (const f of frames) {
    const a = got.get(f), b = (await window.__frame.framePixels(f)).data
    if (!a) return { n: got.size, different: -1 }
    different += a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0)
  }
  return { n: got.size, different }
}, [11, 24, 47])
ok(exported.n === 3 && exported.different === 0, `Три кадра настоящего MP4 до кодирования равны превью до байта: ${JSON.stringify(exported)}`)
await page.setViewportSize({ width: 1024, height: 800 })
await page.locator('[data-ease-params]').scrollIntoViewIfNeeded()
await shot('v2-k1-small-window')
await input(amount, 100); await input(count, 1)
await page.locator('[data-ease-section]').scrollIntoViewIfNeeded()
await shot('v2-k1-strong-elastic')
const bounds = await ev(() => {
  const svg = document.querySelector('[data-ease-preview]')
  const rect = svg.viewBox.baseVal, path = svg.querySelectorAll('path')[1].getBBox()
  return { y: path.y, bottom: path.y + path.height, height: rect.height }
})
ok(bounds.y >= -0.05 && bounds.bottom <= bounds.height + 0.05, 'Превью при размахе 100% вписано в карточку')
ok(errors.length === 0, `Нет ошибок консоли: ${errors.length}`)
await app.close()
finish()
