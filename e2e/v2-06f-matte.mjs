// Этап 06f: маска по другому слою и слой «Маска». Альфа и яркость по формулам, инверсия, непрозрачность источника, пустой момент,
// глаз, удалённая строка, движение, Null, размытие, папка, режим наложения, корректирующий, циклы, привязка палочкой, монтаж, экспорт.
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const mp = (id, key) => `mask:${id}.${key}`

const reset = (size = [640, 360], background = '#000000', p = {}) =>
  ev(({ size, background, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, maskSel: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background, motionBlur: false, ...p })
    window.__playback.seek(0)
  }, { size, background, p })

/** Прямоугольник заданного цвета, цвет — в уровнях 0..255. rect — x, y, ширина, высота; по умолчанию весь кадр. */
const rect = (name, color, o = {}) =>
  ev(({ name, color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, 1]
    const c = window.__project.newShapeClip(P, 0, { name, duration: 4 }, { radius: 0, fill, size: [w, h, 0], position: [x + w / 2, y + h / 2, 0], scale: o.scale ?? [1, 1, 1], rotation: o.rotation ?? [0, 0, 0], strokeWidth: 0 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { name, color, o })

const adjust = (name) =>
  ev((name) => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, 0, { name, duration: 4 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, name)

const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const select = (id) => ev((id) => window.__editor.getState().setSelection(id ? [id] : []), id)
const setProp = (id, path, v, keys = [], ease = { kind: 'linear' }) =>
  ev(({ id, path, v, keys, ease }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${path}`, f, v: val, ease })) } } })
  }, { id, path, v, keys, ease })
/** Маска с числами: values по ключам параметров. effect — id эффекта для маски эффекта. */
const addMask = async (id, kind, values = {}, effect = null, size = { w: 640, h: 360 }) => {
  const mid = await ev(({ id, kind, effect, size }) => window.__layerMasks.addMask(id, kind, size, effect), { id, kind, effect, size })
  for (const k in values) await setProp(id, mp(mid, k), values[k])
  return mid
}
const updateMask = (id, mid, p) => ev(({ id, mid, p }) => window.__layerMasks.updateMask(id, mid, p), { id, mid, p })

/** Пиксели кадра n в точках (x, y сверху вниз). */
const pixels = (n, pts) =>
  ev(async ({ n, pts }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    return pts.map(([x, y]) => {
      const i = ((H - 1 - y) * W + x) * 4
      return [data[i], data[i + 1], data[i + 2], data[i + 3]]
    })
  }, { n, pts })
const pixel = async (n, x, y) => (await pixels(n, [[x, y]]))[0]
/** Строка кадра: красный канал от x0 до x1 на высоте y. */
const rowR = (n, y, x0, x1) =>
  ev(async ({ n, y, x0, x1 }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = []
    for (let x = x0; x < x1; x++) out.push(data[((H - 1 - y) * W + x) * 4])
    return out
  }, { n, y, x0, x1 })
const colR = (n, x, y0, y1) =>
  ev(async ({ n, x, y0, y1 }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = []
    for (let y = y0; y < y1; y++) out.push(data[((H - 1 - y) * W + x) * 4])
    return out
  }, { n, x, y0, y1 })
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
    return { max, cnt }
  }, { a, b })

const smooth = (t) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}
/** Покрытие края по формуле шейдера: d — расстояние со знаком (внутри меньше нуля), f — растушёвка. */
const cover = (d, f) => smooth(-d / Math.max(f, 1) + 0.5)
const lvl = (m) => Math.round(255 * m)
const maxErr = (got, want) => Math.max(...got.map((v, i) => Math.abs(v - want[i])))

const matte = (id, src, p = {}) => ev(({ id, src, p }) => {
  const S = window.__editor
  const track = S.getState().clips.find((c) => c.id === src).track
  return window.__layerMasks.setMatte([id], track, p)
}, { id, src, p })
const maskLayer = (values = {}) => ev((values) => {
  const S = window.__editor
  const c = window.__project.newMaskLayerClip(S.getState().project, 0, { duration: 4 }, values)
  S.getState().setSelection([])
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, values)
const R = (p) => p[0]

section('Альфа и яркость источника')
{
  await reset()
  await rect('Фон', [40, 90, 200])
  await snap('bg')
  const red = await rect('Красный', [255, 0, 0])
  const src = await rect('Источник', [255, 255, 255], { rect: [200, 100, 240, 160] })
  ok((await matte(red, src)) === 1, 'маска по слою выбрана')
  const [inside, outside] = await pixels(0, [[320, 180], [40, 40]])
  ok(inside.slice(0, 3).join() === '255,0,0' && outside.slice(0, 3).join() === '40,90,200', `внутри красный, снаружи фон, источника не видно: ${inside} | ${outside}`)
  await setProp(src, 'opacity', 0.5)
  const half = await pixel(0, 320, 180)
  ok(Math.abs(half[0] - (255 * 0.5 + 40 * 0.5)) <= 1 && Math.abs(half[2] - 200 * 0.5) <= 1, `источник 50%: смесь по формуле ${half}`)
  await setProp(src, 'opacity', 1)
  await ev(({ src }) => { const S = window.__editor; const c = S.getState().clips.find((x) => x.id === src); S.getState().updateClip(src, { props: { ...c.props, fill: { v: [128 / 255, 128 / 255, 128 / 255, 1], keys: [] } } }) }, { src })
  const alphaGray = await pixel(0, 320, 180)
  ok(alphaGray[0] === 255, `альфа серого источника — полная: ${alphaGray[0]}`)
  await ev(({ red }) => window.__layerMasks.patchMatte(red, { mode: 'luma' }), { red })
  const m = (0.299 + 0.587 + 0.114) * (128 / 255)
  const luma = await pixel(0, 320, 180)
  ok(Math.abs(luma[0] - (255 * m + 40 * (1 - m))) <= 1, `яркость: множитель ${m.toFixed(3)}, ${luma[0]}`)
  ok(R(await pixel(0, 40, 40)) === 40, 'яркость: прозрачное даёт 0')
  await ev(({ red }) => window.__layerMasks.patchMatte(red, { invert: true }), { red })
  const inv = await pixel(0, 320, 180)
  ok(Math.abs(inv[0] - (255 * (1 - m) + 40 * m)) <= 1 && R(await pixel(0, 40, 40)) === 255, `инверсия яркости: ${inv[0]}`)
  await ev(({ red }) => window.__layerMasks.patchMatte(red, { mode: 'alpha' }), { red })
  const [ia, ib] = await pixels(0, [[320, 180], [40, 40]])
  ok(R(ia) === 40 && R(ib) === 255, `инверсия альфы: внутри фон, снаружи слой ${R(ia)} ${R(ib)}`)
  // Без маски по слою — кадр как раньше: снять маску, убрать источник
  await ev(({ red }) => window.__layerMasks.setMatte([red], null), { red })
  ok(R(await pixel(0, 40, 40)) === 255 && R(await pixel(0, 320, 180)) === 128, 'снятая маска: слой целиком, серый источник снова виден')
}

section('Пустой момент, глаз, удалённая строка')
{
  await reset()
  await rect('Фон', [40, 90, 200])
  const red = await rect('Красный', [255, 0, 0])
  const src = await rect('Источник', [255, 255, 255], { rect: [200, 100, 240, 160] })
  await matte(red, src)
  await ev(({ src }) => window.__editor.getState().updateClip(src, { start: 2, duration: 2 }), { src })
  ok(R(await pixel(0, 320, 180)) === 40, 'на строке источника пусто: слоя не видно')
  ok(R(await pixel(75, 320, 180)) === 255 && R(await pixel(75, 40, 40)) === 40, 'источник появился: маска действует')
  await ev(({ red }) => window.__layerMasks.patchMatte(red, { invert: true }), { red })
  ok(R(await pixel(0, 320, 180)) === 255 && R(await pixel(0, 40, 40)) === 255, 'пусто с инверсией: слой весь')
  await ev(({ red }) => window.__layerMasks.patchMatte(red, { invert: false }), { red })
  await ev(({ src }) => window.__editor.getState().updateClip(src, { hidden: true }), { src })
  ok(R(await pixel(75, 40, 40)) === 255, 'глаз источника выключен: маска не действует, слой весь')
  await ev(({ src }) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== src) })), { src })
  const c = await clipOf(red)
  ok(R(await pixel(75, 40, 40)) === 255 && !!c.matteFrom, 'строка удалена: маска не действует, связь помнится')
}

section('Слой «Маска»: невидим, ограничивает несколько слоёв')
{
  await reset()
  await rect('Фон', [40, 90, 200])
  const a = await rect('Красный', [255, 0, 0], { rect: [0, 0, 320, 360] })
  const b = await rect('Зелёный', [0, 255, 0], { rect: [320, 0, 320, 360] })
  const ml = await maskLayer()
  await snap('beforeMaskLayer')
  await addMask(ml, 'ellipse', { size: [300, 200, 0] })
  await snap('maskLayerAlone')
  const dAlone = await diff('beforeMaskLayer', 'maskLayerAlone')
  ok(dAlone.max === 0, `слой «Маска» без привязок в кадре не виден (${dAlone.cnt})`)
  await matte(a, ml)
  await matte(b, ml)
  const [pa, pb, oa, ob] = await pixels(0, [[250, 180], [390, 180], [100, 30], [540, 30]])
  ok(pa.slice(0, 3).join() === '255,0,0' && pb.slice(0, 3).join() === '0,255,0' && R(oa) === 40 && R(ob) === 40, `одна маска на два слоя: ${pa} ${pb} | ${oa} ${ob}`)
  const edge = await rowR(0, 180, 160, 180)
  const want = edge.map((_, i) => lvl(cover(Math.abs(160 + i + 0.5 - 320) - 150, 0)) * 215 / 255 + 40)
  ok(maxErr(edge, want.map(Math.round)) <= 1, `край эллипса по формуле: ${maxErr(edge, want.map(Math.round))}`)
  // Движение слоя «Маска»: окно едет, слои стоят
  await setProp(ml, 'position', [320, 180, 0], [[0, [320, 180, 0]], [30, [420, 180, 0]]])
  ok(R(await pixel(30, 450, 180)) === 0 && (await pixel(30, 450, 180))[1] === 255 && R(await pixel(30, 175, 180)) === 40, 'ключи на маске: окно едет за ней')
  // За Null
  await setProp(ml, 'position', [320, 180, 0])
  const n = await ev(() => { const S = window.__editor; const c = window.__project.newNullClip(S.getState().project, 0, { duration: 4 }, { position: [320, 180, 0] }); S.getState().addClip(c); return c.id })
  await ev(({ ml, n }) => window.__groups.setLink([ml], n), { ml, n })
  await setProp(n, 'position', [320, 180, 0], [[0, [320, 180, 0]], [30, [320, 260, 0]]])
  ok(R(await pixel(30, 250, 340)) === 255 && R(await pixel(30, 250, 60)) === 40, 'маска за Null: едет вместе с ним')
}

section('Размытый источник, папка-источник, 3D')
{
  await reset()
  await rect('Фон', [0, 0, 0])
  const red = await rect('Белый', [255, 255, 255])
  const src = await rect('Источник', [255, 255, 255], { rect: [220, 80, 200, 200] })
  const fx = await addFx(src, 'gaussBlur')
  await setProp(src, `fx:gaussBlur:${fx}.amount`, 8)
  await matte(red, src)
  // Край источника на x = 220, σ = 8: покрытие по erf, слой белый на чёрном
  const erf = (x) => {
    const t = 1 / (1 + 0.3275911 * Math.abs(x))
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
    return x >= 0 ? y : -y
  }
  const r = await rowR(0, 180, 196, 246)
  const want = r.map((_, i) => lvl(0.5 * (1 + erf((196 + i + 0.5 - 220) / (8 * Math.SQRT2)))))
  ok(maxErr(r, want) <= 2, `размытие источника — мягкий край по гауссу σ = 8: ошибка ${maxErr(r, want)}`)
  // Папка из двух фигур — объединение
  await reset()
  await rect('Фон', [0, 0, 0])
  const w = await rect('Белый', [255, 255, 255])
  const s1 = await rect('A', [255, 255, 255], { rect: [100, 100, 100, 100] })
  const s2 = await rect('B', [255, 255, 255], { rect: [400, 100, 100, 100] })
  const g = await ev((ids) => { window.__editor.getState().setSelection(ids); return window.__groups.groupSelection() }, [s1, s2])
  await matte(w, g)
  const [g1, g2, g3] = await pixels(0, [[150, 150], [450, 150], [300, 150]])
  ok(R(g1) === 255 && R(g2) === 255 && R(g3) === 0, `папка-источник: две фигуры как одна ${R(g1)} ${R(g2)} ${R(g3)}`)
  // Повёрнутый в 3D источник: маска там же, где он был бы виден. Без слоя-фона: в общей сцене он перекрыл бы ушедшую вглубь половину
  await reset()
  const w3 = await rect('Белый', [255, 255, 255])
  const s3 = await rect('3D', [255, 255, 255], { rect: [170, 80, 300, 200], rotation: [0, 50, 0] })
  await ev((w3) => window.__editor.getState().updateClip(w3, { hidden: true }), w3)
  await snap('srcVisible')
  await ev((w3) => window.__editor.getState().updateClip(w3, { hidden: false }), w3)
  await matte(w3, s3)
  await snap('matte3d')
  const d3 = await diff('srcVisible', 'matte3d')
  ok(d3.max <= 1, `3D-источник: белое по белой маске = сам источник (${d3.cnt}, ${d3.max})`)
}

section('Режим наложения и корректирующий слой')
{
  await reset()
  await rect('Фон', [200, 150, 100])
  await snap('base')
  const mul = await rect('Умножение', [128, 255, 64])
  await ev(({ mul }) => window.__editor.getState().updateClip(mul, { blend: 'multiply' }), { mul })
  const src = await rect('Источник', [255, 255, 255], { rect: [200, 100, 240, 160] })
  await matte(mul, src)
  const [ins] = await pixels(0, [[320, 180]])
  ok(Math.abs(ins[0] - Math.round(200 * 128 / 255)) <= 1 && Math.abs(ins[2] - Math.round(100 * 64 / 255)) <= 1, `«Умножение» внутри по формуле: ${ins}`)
  const outside = await ev(async () => {
    const A = window.__snaps.base
    const { data } = await window.__frame.framePixels(0)
    let n = 0
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) {
      if (x >= 198 && x < 442 && y >= 98 && y < 262) continue
      const i = ((359 - y) * 640 + x) * 4
      if (data[i] !== A[i] || data[i + 1] !== A[i + 1] || data[i + 2] !== A[i + 2]) n++
    }
    return n
  })
  ok(outside === 0, `«Умножение» снаружи маски: кадр до байта (${outside})`)

  await reset()
  await rect('Фон', [200, 150, 100])
  await snap('base2')
  const adj = await adjust('Корр')
  const fx = await addFx(adj, 'dim')
  await setProp(adj, `fx:dim:${fx}.amount`, 1)
  const t = await rect('Источник', [255, 255, 255], { rect: [200, 100, 240, 160] })
  await matte(adj, t)
  await snap('adjMatte')
  ok(R(await pixel(0, 320, 180)) === 0, 'корректирующий по маске: внутри затемнено')
  const da = await ev(async () => {
    const A = window.__snaps.base2
    const { data, W, H } = await window.__frame.framePixels(0)
    let n = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const yy = H - 1 - y
      const inside = x >= 198 && x < 442 && y >= 98 && y < 262
      if (inside) continue
      const i = (yy * W + x) * 4
      if (data[i] !== A[i] || data[i + 1] !== A[i + 1] || data[i + 2] !== A[i + 2]) n++
    }
    return n
  })
  ok(da === 0, `снаружи кадр до байта (${da})`)
}

section('Нельзя: своя строка, папка, содержимое, цепочка; битый документ')
{
  await reset()
  const a = await rect('A', [255, 0, 0])
  const b = await rect('B', [0, 255, 0], { rect: [0, 0, 100, 100] })
  const c = await rect('C', [0, 0, 255], { rect: [100, 0, 100, 100] })
  ok((await matte(a, a)) === 0, 'своя строка нельзя')
  await matte(a, b)
  ok((await matte(b, c)) === 0, 'источник сам без маски по слою: цепочки нет')
  ok((await matte(c, a)) === 0, 'слой с маской не источник для других')
  const inner = await rect('Внутри', [255, 255, 255], { rect: [300, 0, 50, 50] })
  const g = await ev((ids) => { window.__editor.getState().setSelection(ids); return window.__groups.groupSelection() }, [inner])
  ok((await matte(inner, g)) === 0 && (await matte(g, inner)) === 0, 'своя папка и своё содержимое нельзя')
  const broken = await ev(async () => {
    const { fromDoc } = await import('/src/lib/persist/doc.ts')
    const s = window.__editor.getState()
    const cl = structuredClone(s.clips)
    const A = cl.find((x) => x.name === 'A')
    const B = cl.find((x) => x.name === 'B')
    const C = cl.find((x) => x.name === 'C')
    B.matteFrom = { track: C.track, mode: 'alpha', invert: false }
    C.matteFrom = { track: A.track, mode: 'nope', invert: 1 }
    const out = fromDoc({ version: 1, seq: 1, project: s.project, clips: cl }, s)
    window.__editor.setState({ clips: out.clips })
    await window.__frame.framePixels(0)
    const kept = out.clips.filter((x) => x.matteFrom)
    const chain = kept.some((x) => kept.some((y) => y.track === x.matteFrom.track))
    return { names: kept.map((x) => x.name), chain, modes: kept.map((x) => x.matteFrom.mode) }
  })
  ok(broken.names.length === 1 && !broken.chain && broken.modes.every((m) => m === 'alpha' || m === 'luma'), `битый документ: цепочки сняты по порядку, открывается (${JSON.stringify(broken)})`)
}

/** Кадры экспорта до кодирования против кадров рендера на паузе. */
const exportVsPause = (frames) =>
  ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const fps = window.__editor.getState().project.fps
    const got = new Map()
    proto.render = function (sc) {
      const r = orig.call(this, sc)
      const f = Math.round(sc.time * fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        const d = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
        this.three.resetState()
        got.set(f, d)
      }
      return r
    }
    const s = window.__editor.getState()
    try {
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally {
      proto.render = orig
    }
    let cnt = 0
    let max = 0
    for (const f of frames) {
      const a = got.get(f)
      const b = (await window.__frame.framePixels(f)).data
      for (let i = 0; i < a.length; i++) {
        if (i % 4 === 3) continue
        const d = Math.abs(a[i] - b[i])
        if (d) cnt++
        if (d > max) max = d
      }
    }
    return { cnt, max, got: got.size }
  }, frames)
const settle = () => ev(() => window.__history.checkpoint())
const centerOf = async (sel) => {
  const b = await page.locator(sel).first().boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const dragTo = async (from, to, mods = []) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  await page.mouse.move(to[0], to[1], { steps: 10 })
  const target = await page.locator('[data-link-drag]').getAttribute('data-link-target').catch(() => null)
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait(150)
  return target
}

const textLayer = (values = {}, partial = {}) => ev(async ({ values, partial }) => {
  await document.fonts.load('900 160px Montserrat')
  const S = window.__editor
  const c = window.__project.newTextClip(S.getState().project, 0, { duration: 4, text: 'MASK', ...partial }, { fontSize: 160, position: [320, 180, 0], ...values })
  S.getState().setSelection([])
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, { values, partial })

section('Текст как источник: край без каймы, клик по источнику, смаз')
{
  // На чёрном: белый слой в белых буквах = сами буквы
  await reset()
  const w = await rect('Белый', [255, 255, 255])
  const t = await textLayer()
  await ev((w) => window.__editor.getState().updateClip(w, { hidden: true }), w)
  await snap('textAlone')
  await ev((w) => window.__editor.getState().updateClip(w, { hidden: false }), w)
  await matte(w, t)
  await snap('textMatte')
  const d = await diff('textAlone', 'textMatte')
  ok(d.max <= 1, `белое в буквах = буквы, край тот же (${d.cnt}, ${d.max})`)
  // На белом: красное в буквах. Тёмной каймы нет — красный канал нигде не проседает
  await reset([640, 360], '#ffffff')
  const r = await rect('Красный', [255, 0, 0])
  const t2 = await textLayer()
  await matte(r, t2)
  const minR = await ev(async () => {
    const { data } = await window.__frame.framePixels(0)
    let m = 255
    for (let i = 0; i < data.length; i += 4) m = Math.min(m, data[i])
    return m
  })
  const inside = await ev(async () => {
    const { data } = await window.__frame.framePixels(0)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 1] < 10) n++
    return n
  })
  ok(minR >= 254 && inside > 1000, `край без тёмной каймы на белом: минимум красного ${minR}, красных пикселей ${inside}`)
  // Источник на холсте выделяется кликом, как обычный слой
  await select(null)
  await wait(150)
  const b = await page.locator('[data-stage-input]').boundingBox()
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5)
  await wait(150)
  const sel = await ev(() => window.__editor.getState().selection)
  ok(sel.length === 1 && sel[0] === t2, 'клик по невидимому источнику выделяет его')
  // Движущийся источник со смазом: край окна размыт по движению
  await reset([640, 360], '#000000', { motionBlur: true, shutterAngle: 360, trailFrames: 0, trailGain: 0 })
  const wb = await rect('Белый', [255, 255, 255])
  const src = await rect('Источник', [255, 255, 255], { rect: [270, 130, 100, 100] })
  await ev((src) => window.__editor.getState().updateClip(src, { motionBlur: true }), src)
  await setProp(src, 'position', [320, 180, 0], [[0, [200, 180, 0]], [10, [500, 180, 0]]])
  await matte(wb, src)
  const row = await rowR(5, 180, 300, 420)
  const soft = row.filter((v) => v > 5 && v < 250).length
  ok(soft >= 20, `смаз источника: мягких пикселей на краю ${soft}`)
}

section('Слой «Маска» мышью: кнопка, палочка, ⌘, строка в инспекторе, меню')
{
  await reset([1280, 720])
  await rect('Фон', [40, 90, 200])
  const red = await rect('Красный', [255, 0, 0], { rect: [0, 0, 640, 720] })
  const green = await rect('Зелёный', [0, 255, 0], { rect: [640, 0, 640, 720] })
  await select(null)
  await wait(150)
  await settle()
  await page.locator('button[title^="Маска —"]').click()
  await wait(250)
  const st = await ev(() => { const s = window.__editor.getState(); const c = s.clips.find((x) => x.kind === 'mask'); return { id: c?.id, track: c?.track, masks: c?.masks.map((m) => m.kind), sel: s.selection.at(-1), maskSel: s.maskSel?.clipId } })
  const ml = st.id
  ok(!!ml && st.masks.join() === 'ellipse' && st.sel === ml && st.maskSel === ml, 'кнопка «Маска»: новый слой с эллипсом, выбран, маска правится')
  ok((await page.locator('[data-mask-overlay="ellipse"]').count()) === 1, 'эллипс слоя «Маска» на холсте с ручками')
  await snap('noLinks')
  ok(R(await pixel(0, 100, 100)) === 255, 'без привязок слой «Маска» ничего не меняет')
  await shot('v2-06f-mask-layer')
  // Палочка со строки красного на строку маски
  await settle()
  const target = await dragTo(await centerOf(`[data-link="${red}"]`), await centerOf(`[data-layer-name="${ml}"]`))
  let c = await clipOf(red)
  ok(target === ml && c.matteFrom?.track === st.track && !c.link, `палочка на слой «Маска» ставит маску, а не родителя (${target})`)
  await settle()
  await ev(() => window.__history.undo())
  ok(!(await clipOf(red)).matteFrom, 'привязка маски отменяется одним шагом')
  await ev(() => window.__history.redo())
  // ⌘ + потянуть блок зелёного на блок маски
  const t2 = await dragTo(await centerOf(`[data-clip="${green}"]`), await centerOf(`[data-clip="${ml}"]`), ['Meta'])
  ok(t2 === ml && (await clipOf(green)).matteFrom?.track === st.track, '⌘ + потянуть блок на слой «Маска» — тоже маска')
  const [pin, gin, pout, gout] = await pixels(0, [[560, 360], [720, 360], [60, 60], [1220, 60]])
  ok(R(pin) === 255 && gin[1] === 255 && R(pout) === 40 && R(gout) === 40, `оба слоя видны только в эллипсе: ${R(pin)} ${gin[1]} | ${R(pout)} ${R(gout)}`)
  ok((await page.locator(`[data-matte-badge="${red}"]`).count()) === 1 && (await page.locator(`[data-layer-name="${ml}"]`).getAttribute('class')).includes('text-muted'), 'значок маски у слоя, приглушённое имя у источника')
  // Строка «По слою» в инспекторе
  await select(red)
  await wait(200)
  ok((await page.locator('[data-matte-row] [data-matte-source]').inputValue()) === st.track, 'инспектор: источник выбран')
  ok((await page.locator('[data-matte-outline]').count()) === 0, 'пунктир источника по умолчанию скрыт')
  await page.locator('[data-matte-outline-toggle]').click()
  ok((await page.locator('[data-matte-outline]').count()) >= 1, 'Показать контур маски включает пунктир источника')
  await page.locator('[data-matte-outline-toggle]').click()
  ok((await page.locator('[data-matte-outline]').count()) === 0, 'повторное выключение скрывает пунктир источника')
  await shot('v2-06f-inspector')
  await page.locator('[data-matte-row] [data-matte-mode]').selectOption('luma')
  await page.locator('[data-matte-row] [data-matte-invert]').click()
  c = await clipOf(red)
  ok(c.matteFrom.mode === 'luma' && c.matteFrom.invert, 'режим и инверсия из строки')
  await page.locator('[data-matte-row] [data-matte-source]').selectOption('')
  ok(!(await clipOf(red)).matteFrom && R(await pixel(0, 60, 60)) === 255, '«Нет» снимает маску')
  // Меню: верхний как маску для нижнего
  const text = await rect('Сверху', [255, 255, 255], { rect: [100, 100, 200, 200] })
  await ev((ids) => window.__editor.getState().setSelection(ids), [red, text])
  await wait(150)
  await page.locator(`[data-clip="${text}"]`).click({ button: 'right' })
  await page.getByText('Верхний как маску для нижнего').click()
  await wait(120)
  c = await clipOf(red)
  const textTrack = (await clipOf(text)).track
  ok(c.matteFrom?.track === textTrack && R(await pixel(0, 200, 200)) === 255 && R(await pixel(0, 60, 60)) === 40, 'меню «Верхний как маску для нижнего»')
}

section('Монтаж, копии, частота, перезагрузка, качество, экспорт')
{
  await reset()
  await rect('Фон', [40, 90, 200])
  const red = await rect('Красный', [255, 0, 0])
  const ml = await maskLayer()
  await addMask(ml, 'rect', { size: [200, 120, 0] })
  await setProp(ml, 'position', [320, 180, 0], [[0, [220, 180, 0]], [90, [420, 180, 0]]])
  await matte(red, ml)
  await snap('f45', 45)
  // Разрез источника и слоя: маска продолжается
  await ev(({ ml }) => window.__cuts.splitClip(ml, 1), { ml })
  await ev(({ red }) => window.__cuts.splitClip(red, 2), { red })
  await snap('f45cut', 45)
  let d = await diff('f45', 'f45cut')
  const parts = await ev(() => window.__editor.getState().clips.filter((c) => c.name === 'Красный').map((c) => !!c.matteFrom))
  ok(d.max === 0 && parts.length === 2 && parts.every(Boolean), `разрез источника и слоя: кадр до байта, у частей маска (${d.cnt})`)
  const pr = await ev(() => { const r = window.__editor.getState().clips.filter((c) => c.name === 'Красный').sort((a, b) => a.start - b.start); return window.__cuts.joinPair(r[0].id, r[1].id) })
  ok(pr === true, 'склейка частей с одной маской по слою')
  // Копия слоя — к тому же источнику; копия вместе с источником — к копии источника
  const copy = await ev((id) => window.__edit.duplicateClips([id])[0], red)
  const srcTrack = (await clipOf(ml)).track
  ok((await clipOf(copy)).matteFrom?.track === srcTrack, 'копия слоя берёт тот же источник')
  await ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), copy)
  const mlParts = await ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'mask').map((c) => c.id))
  const both = await ev((ids) => window.__edit.duplicateClips(ids), [red, mlParts[0]])
  const map = await ev((ids) => ids.map((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); return { kind: c.kind, track: c.track, mf: c.matteFrom?.track } }), both)
  const cr = map.find((x) => x.kind === 'shape')
  const cm = map.find((x) => x.kind === 'mask')
  ok(cr && cm && cr.mf === cm.track && cr.mf !== srcTrack, 'копия вместе с источником — к копии источника')
  await ev((ids) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => !ids.includes(c.id)) })), both)
  // Частота
  await ev(() => window.__edit.changeFps(60))
  await snap('f90at60', 90)
  d = await diff('f45', 'f90at60')
  ok(d.max === 0, `смена частоты: кадр 90 при 60 к/с = кадр 45 при 30 (${d.cnt})`)
  await ev(() => window.__edit.changeFps(30))
  // Экспорт до кодирования равен превью
  const ex = await exportVsPause([0, 45, 89])
  ok(ex.got === 3 && ex.max === 0, `экспорт до кодирования равен превью: ${ex.cnt} отличий`)
  const file = await exportTo(page, 'v2-06f-matte')
  exportFrame(file, 45, path.join(OUT, 'v2-06f-export.png'))
  await hookPng(page, 45, path.join(OUT, 'v2-06f-preview.png'))
  const psnr = psnrOf(path.join(OUT, 'v2-06f-preview.png'), path.join(OUT, 'v2-06f-export.png'))
  ok(psnr > 40, `H.264 близок к превью: PSNR ${psnr.toFixed(2)} дБ`)
  // Качество ×2: окно на том же месте
  const edge1 = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(45)
    const y = Math.floor(H / 2)
    for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 128) return x / W
    return -1
  })
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  const edge2 = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(45)
    const y = Math.floor(H / 2)
    for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 128) return x / W
    return -1
  })
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  ok(edge1 > 0 && Math.abs(edge1 - edge2) <= 1 / 640, `качество ×2: край окна на том же месте ${edge1.toFixed(4)} / ${edge2.toFixed(4)}`)
  // Свободный вид: маска по слою не применяется, рендер не падает
  const freeOk = await ev(() => {
    const s = window.__editor.getState()
    const c = window.__comp
    c.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: 1.5, W: c.W, H: c.H, video: () => null, view: { ...s.space, mode: 'free' } })
    return true
  })
  ok(freeOk, 'свободный вид с маской по слою рисуется')
  // Перезагрузка
  const before = await ev(() => JSON.stringify(window.__editor.getState().clips.map((c) => [c.kind, c.matteFrom, c.masks.length])))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__layerMasks && window.__editor.getState().clips.length > 0)
  await wait(400)
  const after = await ev(() => JSON.stringify(window.__editor.getState().clips.map((c) => [c.kind, c.matteFrom, c.masks.length])))
  ok(before === after, 'перезагрузка: слой «Маска» и маски по слою на месте')
  const px = await pixels(45, [[320, 180], [40, 40]])
  ok(R(px[0]) === 255 && R(px[1]) === 40, `после перезагрузки маска действует: ${R(px[0])} ${R(px[1])}`)
}

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
await app.close()
finish()
