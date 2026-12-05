// Этап 03: режимы наложения и корректирующий слой. Формулы всех режимов попиксельно, альфа, порядок стопки, группы,
// корректирующий слой (вне времени, скрыт, в группе, свободный вид), смаз и эффекты, монтаж, интерфейс, перезагрузка, экспорт до байта.
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const LV = 1.001 // Шум дизеринга меньше половины уровня, плюс округление

const reset = (size = [640, 360], background = '#000000', p = {}) =>
  ev(({ size, background, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background, motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, ...p })
    window.__playback.seek(0)
  }, { size, background, p })

/** Прямоугольник заданного цвета, цвет — в уровнях 0..255. rect — x, y, ширина, высота; по умолчанию весь кадр. */
const rect = (name, color, o = {}) =>
  ev(({ name, color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, o.alpha ?? 1]
    const c = window.__project.newShapeClip(P, o.start ?? 0, { name, duration: o.duration ?? 4, blend: o.blend ?? 'normal', motionBlur: !!o.blur }, { radius: 0, fill, size: [w, h, 0], position: [x + w / 2, y + h / 2, o.z ?? 0], opacity: o.opacity ?? 1, rotation: o.rotation ?? [0, 0, 0] })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { name, color, o })

const group = (name, o = {}) =>
  ev(({ name, o }) => {
    const S = window.__editor
    const c = window.__project.newGroupClip(S.getState().project, 0, { name, duration: 4, blend: o.blend ?? 'normal' }, { opacity: o.opacity ?? 1 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { name, o })
const into = (ids, g) =>
  ev(({ ids, g }) => {
    for (const id of ids) window.__groups.moveIntoGroup([id], g)
  }, { ids, g })

const adjust = (name, o = {}) =>
  ev(({ name, o }) => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, o.start ?? 0, { name, duration: o.duration ?? 4, blend: o.blend ?? 'normal' })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { name, o })
const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const setProp = (id, path, v, keys = []) =>
  ev(({ id, path, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, path, v, keys })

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

const snap = (name, n) =>
  ev(async ({ name, n }) => {
    await document.fonts.ready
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

/** Сколько пикселей отличается от фона: чтобы сверка «совпало с обычным режимом» не прошла на пустом кадре. */
const painted = (name, bg) =>
  ev(({ name, bg }) => {
    const A = window.__snaps[name]
    let cnt = 0
    for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - bg) + Math.abs(A[i + 1] - bg) + Math.abs(A[i + 2] - bg) > 12) cnt++
    return cnt
  }, { name, bg })

const close = (got, want, eps = LV) => want.every((v, i) => Math.abs(got[i] - v) <= eps)
const show = (a) => a.map((v) => (Number.isInteger(v) ? v : v.toFixed(1))).join(',')

const F = {
  normal: (b, s) => s,
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  softLight: (b, s) => {
    if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b)
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)
    return b + (2 * s - 1) * (d - b)
  },
  add: (b, s) => Math.min(1, b + s),
  darken: (b, s) => Math.min(b, s),
  lighten: (b, s) => Math.max(b, s),
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
}
const MODES = Object.keys(F)
const LABELS = { normal: 'Обычный', multiply: 'Умножение', screen: 'Экран', overlay: 'Перекрытие', softLight: 'Мягкий свет', add: 'Добавление', darken: 'Темнее', lighten: 'Светлее', difference: 'Разница', exclusion: 'Исключение' }
/** Смесь в уровнях: b, s — уровни 0..255. */
const mixLv = (mode, b, s) => b.map((v, i) => F[mode](v / 255, s[i] / 255) * 255)

section('Модель: значение по умолчанию, чтение старых проектов')
{
  const r = await ev(async () => {
    const { reviveClip } = await import('/src/lib/persist/doc.ts')
    const S = window.__editor
    const P = S.getState().project
    const pj = window.__project
    const made = [pj.newShapeClip(P, 0), pj.newTextClip(P, 0), pj.newGroupClip(P, 0), pj.newAdjustClip(P, 0)]
    const old = reviveClip({ id: 'x', kind: 'shape', track: 't', name: 'старый', start: 0, duration: 2, props: {} }, P)
    const odd = reviveClip({ id: 'y', kind: 'shape', track: 't', name: 'будущий', start: 0, duration: 2, blend: 'plasma', props: {} }, P)
    const kept = reviveClip({ id: 'z', kind: 'group', track: 't', name: 'г', start: 0, duration: 2, blend: 'multiply', props: {} }, P)
    const adj = reviveClip({ id: 'a', kind: 'adjust', track: 't', name: 'к', start: 0, duration: 2, props: {} }, P)
    return { made: made.map((c) => c.blend), old: old.blend, odd: odd.blend, kept: kept.blend, adjKind: adj?.kind, adjBlend: adj?.blend, adjProps: Object.keys(adj?.props ?? {}), newProps: Object.keys(pj.newAdjustClip(P, 0).props) }
  })
  ok(r.made.every((m) => m === 'normal'), `новые слои — режим «Обычный»: ${r.made}`)
  ok(r.old === 'normal', 'слой старого проекта без поля получает «Обычный»')
  ok(r.odd === 'normal', 'неизвестный режим читается как «Обычный»')
  ok(r.kept === 'multiply', 'сохранённый режим читается как есть')
  ok(r.adjKind === 'adjust' && r.adjBlend === 'normal', 'корректирующий слой читается из документа')
  ok(r.adjProps.join() === 'opacity' && r.newProps.join() === 'opacity', `у корректирующего слоя одно свойство: ${r.newProps}`)
}

section('Все режимы по формулам W3C')
{
  const pairs = [
    [[51, 128, 204], [204, 102, 26]],
    [[20, 60, 240], [100, 180, 128]],
    [[255, 0, 128], [255, 255, 0]],
  ]
  for (const mode of MODES) {
    let worst = 0
    let bad = ''
    for (const [b, s] of pairs) {
      await reset()
      await rect('Низ', b)
      await rect('Верх', s, { blend: mode, rect: [0, 0, 640, 180] })
      const [top, bottom, corner] = await pixels(0, [[320, 90], [320, 270], [0, 0]])
      const want = mixLv(mode, b, s)
      const err = Math.max(...want.map((v, i) => Math.abs(top[i] - v)), ...want.map((v, i) => Math.abs(corner[i] - v)), ...b.map((v, i) => Math.abs(bottom[i] - v)))
      if (err > worst) {
        worst = err
        bad = `${show(top)} при ${show(want)}, низ ${show(bottom)}`
      }
    }
    ok(worst <= LV, `${LABELS[mode]}: ошибка ${worst.toFixed(2)} уровня${worst > LV ? `, ${bad}` : ''}`)
  }
}

section('Ориентация и настоящая картинка: файл с самим собой в «Разнице» — чёрный')
{
  await reset([1080, 1920])
  await importFile(page, image, 1)
  await importFile(page, image, 2)
  const r = await ev(async () => {
    const S = window.__editor
    const [a, b] = S.getState().clips
    // Второй импорт получает другой масштаб: слои должны лечь один в один
    S.getState().updateClip(b.id, { blend: 'difference', duration: a.duration, props: { ...b.props, scale: a.props.scale } })
    const { data } = await window.__frame.framePixels(0)
    let max = 0
    for (let i = 0; i < data.length; i += 4) max = Math.max(max, data[i], data[i + 1], data[i + 2])
    S.getState().updateClip(b.id, { blend: 'normal' })
    const n = await window.__frame.framePixels(0)
    let lit = 0
    for (let i = 0; i < n.data.length; i += 4) if (n.data[i] + n.data[i + 1] + n.data[i + 2] > 30) lit++
    return { max, lit, kinds: [a.kind, b.kind] }
  })
  ok(r.kinds.join() === 'image,image' && r.lit > 100000, `в кадре два слоя с картинкой: ${r.lit} светлых пикселей`)
  ok(r.max <= 1, `картинка минус она же: самый яркий пиксель ${r.max} (перевёрнутый слой дал бы большое число)`)

  await reset([1080, 1920])
  await importFile(page, video, 1)
  await importFile(page, video, 2)
  const v = await ev(async () => {
    const S = window.__editor
    const [, b] = S.getState().clips
    S.getState().updateClip(b.id, { blend: 'difference' })
    const out = []
    for (const n of [0, 30, 75]) {
      const { data } = await window.__frame.framePixels(n)
      let max = 0
      for (let i = 0; i < data.length; i += 4) max = Math.max(max, data[i], data[i + 1], data[i + 2])
      out.push(max)
    }
    return out
  })
  ok(v.every((m) => m <= 1), `видео минус оно же на кадрах 0, 30, 75: ${v}`)
}

section('Альфа: непрозрачность слоя, прозрачная заливка, прозрачный фон')
{
  const b = [51, 128, 204]
  const s = [204, 102, 26]
  await reset()
  await rect('Низ', b)
  await rect('Верх', s, { blend: 'multiply', opacity: 0.5 })
  const p1 = await pixel(0, 320, 180)
  const w1 = mixLv('multiply', b, s).map((v, i) => 0.5 * v + 0.5 * b[i])
  ok(close(p1, w1, 1.5), `непрозрачность 50%: ${show(p1)} при ${show(w1)}`)

  await reset()
  await rect('Низ', b)
  await rect('Верх', s, { blend: 'difference', alpha: 0.5 })
  const p2 = await pixel(0, 320, 180)
  const w2 = mixLv('difference', b, s).map((v, i) => 0.5 * v + 0.5 * b[i])
  ok(close(p2, w2, 1.5), `заливка с альфой 50%: ${show(p2)} при ${show(w2)}`)

  // Полная формула: прозрачный фон, αb = 0,5; αs = 0,6
  await reset([640, 360], 'transparent')
  await rect('Низ', b, { alpha: 0.5 })
  await rect('Верх', s, { blend: 'multiply', alpha: 0.6 })
  const p3 = await pixel(0, 320, 180)
  const [ab, as] = [0.5, 0.6]
  const w3 = b.map((v, i) => {
    const Cb = v / 255
    const Cs = s[i] / 255
    return 255 * (Cs * as * (1 - ab) + as * ab * F.multiply(Cb, Cs) + (1 - as) * ab * Cb)
  })
  ok(close(p3, w3, 2), `оба слоя полупрозрачны, цвет: ${show(p3)} при ${show(w3)}`)
  ok(Math.abs(p3[3] - 255 * (as + ab * (1 - as))) <= 2, `альфа итога: ${p3[3]} при ${(255 * (as + ab * (1 - as))).toFixed(1)}`)

  // Там, где фона нет совсем, остаётся цвет слоя
  await reset([640, 360], 'transparent')
  await rect('Верх', s, { blend: 'multiply' })
  const p4 = await pixel(0, 320, 180)
  ok(close(p4, [...s, 255]), `на пустом месте режим не действует: ${show(p4)}`)

  // Текст: края с альфой. На чёрном «Разница» даёт то же, что обычный режим
  await reset([1280, 720])
  const t = await ev(() => {
    const S = window.__editor
    S.getState().addText({ name: 'Подпись', text: 'Кадр', duration: 4 })
    return S.getState().selection.at(-1)
  })
  await snap('text-normal', 0)
  await patch(t, { blend: 'difference' })
  await snap('text-diff', 0)
  const d = await diff('text-normal', 'text-diff')
  const lit = await painted('text-normal', 0)
  ok(lit > 2000 && d.max <= 1, `текст на чёрном: расхождение ${d.max} уровня, пикселей текста ${lit}`)
}

section('Порядок стопки: режим смотрит только на то, что ниже')
{
  const a = [40, 90, 200]
  const b = [200, 200, 100]
  const c = [30, 120, 60]
  const top = [250, 20, 20]
  await reset()
  await rect('Низ', a)
  await rect('Умножение', b, { blend: 'multiply' })
  await rect('Экран', c, { blend: 'screen', rect: [0, 0, 640, 180] })
  await rect('Обычный сверху', top, { rect: [0, 0, 100, 100] })
  const [p, q, r] = await pixels(0, [[320, 90], [320, 270], [50, 50]])
  const m = mixLv('multiply', a, b)
  ok(close(q, m, 1.5), `первый режим: ${show(q)} при ${show(m)}`)
  const sc = m.map((v, i) => F.screen(v / 255, c[i] / 255) * 255)
  ok(close(p, sc, 1.5), `второй режим считает по результату первого: ${show(p)} при ${show(sc)}`)
  ok(close(r, top), `обычный слой сверху режимов не видит: ${show(r)}`)

  // Обычные слои до и после режима идут отдельными сценами, но порядок прежний
  const ids = await ev(() => window.__editor.getState().clips.map((x) => x.name))
  ok(ids.length === 4, `порядок на таймлайне не менялся: ${ids}`)
}

section('Смаз, эффекты, 3D и свет работают: на чёрном и белом кадр как в обычном режиме')
{
  const scene = async (mode, background, withLight = false) => {
    await reset([1280, 720], background)
    const id = await rect('Летит', [230, 120, 40], { rect: [200, 200, 320, 200], blur: true, rotation: [15, 35, 10], z: 80 })
    await setProp(id, 'position', [360, 300, 80], [[0, [200, 300, 80]], [20, [1080, 420, -60]]])
    await setProp(id, 'opacity', 1, [[0, 0.4], [20, 1]])
    await addFx(id, 'dropShadow')
    if (withLight) await ev(() => window.__nav.addLight('point'))
    await patch(id, { blend: mode })
    await ev(() => window.__editor.getState().setSelection([]))
  }
  for (const withLight of [false, true]) {
    const tag = withLight ? ' со светом' : ''
    await scene('normal', '#000000', withLight)
    await snap('blur-normal', 8)
    const lit = await painted('blur-normal', 0)
    for (const mode of ['difference', 'screen', 'add', 'lighten', 'exclusion']) {
      await scene(mode, '#000000', withLight)
      await snap('blur-mode', 8)
      const d = await diff('blur-normal', 'blur-mode')
      ok(lit > 5000 && d.max <= 1, `${LABELS[mode]} на чёрном${tag}: расхождение ${d.max}, закрашено ${lit} пикселей`)
    }
    await scene('normal', '#ffffff', withLight)
    await snap('blur-normal-w', 8)
    for (const mode of ['multiply', 'darken']) {
      await scene(mode, '#ffffff', withLight)
      await snap('blur-mode-w', 8)
      const d = await diff('blur-normal-w', 'blur-mode-w')
      // «Темнее» на цветах с частичным покрытием отличается от обычного: сверяем только «Умножение», у него формула та же
      if (mode === 'multiply') ok(d.max <= 1, `Умножение на белом${tag}: расхождение ${d.max}`)
      else ok(d.max <= 24, `Темнее на белом${tag}: близко к обычному, расхождение ${d.max}`)
    }
  }
}

section('Группа с режимом')
{
  const a = [51, 128, 204]
  const x = [204, 102, 26]
  const y = [100, 180, 128]

  // Режим у группы: содержимое собирается в картинку и смешивается целиком
  await reset()
  await rect('Низ', a)
  const g = await group('Группа', { blend: 'multiply' })
  const k1 = await rect('Левый', x, { rect: [0, 0, 320, 360] })
  const k2 = await rect('Правый', y, { rect: [320, 0, 320, 360] })
  await into([k1, k2], g)
  const [l, r] = await pixels(0, [[160, 180], [480, 180]])
  ok(close(l, mixLv('multiply', a, x), 1.5) && close(r, mixLv('multiply', a, y), 1.5), `оба слоя группы умножены на фон: ${show(l)} и ${show(r)}`)

  await setProp(g, 'opacity', 0.5)
  const p = await pixel(0, 160, 180)
  const w = mixLv('multiply', a, x).map((v, i) => 0.5 * v + 0.5 * a[i])
  ok(close(p, w, 1.5), `непрозрачность группы 50%: ${show(p)} при ${show(w)}`)

  await setProp(g, 'opacity', 1)
  await addFx(g, 'dim')
  const q = await pixel(0, 160, 180)
  const dimmed = x.map((v) => v * 0.5)
  const wq = mixLv('multiply', a, dimmed)
  ok(close(q, wq, 1.5), `эффект группы, потом режим: ${show(q)} при ${show(wq)}`)

  // Группа без режима и без непрозрачности — не картинка: режим ребёнка видит кадр
  await reset()
  await rect('Низ', a)
  const g2 = await group('Сквозная')
  const k3 = await rect('Ребёнок', x, { blend: 'difference' })
  await into([k3], g2)
  const through = await pixel(0, 320, 180)
  ok(close(through, mixLv('difference', a, x)), `в сквозной группе режим ребёнка видит кадр: ${show(through)}`)

  // Группа-картинка: ребёнок смешивается только с содержимым группы
  await setProp(g2, 'opacity', 0.999)
  const inside = await pixel(0, 320, 180)
  ok(close(inside, x, 1.5), `в группе-картинке за ребёнком пусто, цвет свой: ${show(inside)}`)

  // Вложенный режим в группе с режимом
  await reset()
  await rect('Низ', a)
  const g3 = await group('Внешняя', { blend: 'multiply' })
  const k4 = await rect('Основа', x)
  const k5 = await rect('Верх', y, { blend: 'screen' })
  await into([k4, k5], g3)
  const nested = await pixel(0, 320, 180)
  const inner = mixLv('screen', x, y)
  const wn = mixLv('multiply', a, inner)
  ok(close(nested, wn, 1.5), `режим внутри группы, потом режим группы: ${show(nested)} при ${show(wn)}`)
}

section('Корректирующий слой: действует на всё, что ниже')
{
  const a = [200, 100, 50]
  const t = [40, 200, 120]
  await reset([640, 360], '#ffffff')
  await rect('Низ', a, { rect: [0, 0, 320, 360] })
  const adj = await adjust('Коррекция', { start: 1, duration: 1 })
  await rect('Верх', t, { rect: [0, 0, 100, 100] })
  const fx = await addFx(adj, 'dim')
  const inside = [[200, 180], [480, 180], [50, 50]]
  const half = a.map((v) => v / 2)
  const [low, bg, up] = await pixels(40, inside)
  ok(close(low, half, 1.5), `слой ниже затемнён: ${show(low)}`)
  ok(close(bg, [127.5, 127.5, 127.5], 1.5), `фон проекта ниже тоже: ${show(bg)}`)
  ok(close(up, t), `верхний слой не тронут: ${show(up)}`)
  ok(up[3] === 255 && low[3] === 255, 'кадр остаётся непрозрачным')

  // Вне времени клипа не действует, края точно по кадрам
  for (const [n, on, what] of [[29, false, 'кадр до начала'], [30, true, 'первый кадр'], [59, true, 'последний кадр'], [60, false, 'кадр после конца']]) {
    const p = await pixel(n, 200, 180)
    ok(close(p, on ? half : a, 1.5), `${what} (${n}): ${show(p)}`)
  }

  await patch(adj, { hidden: true })
  ok(close(await pixel(40, 200, 180), a), 'скрытый слой не действует')
  await patch(adj, { hidden: false, fxOn: false })
  ok(close(await pixel(40, 200, 180), a), 'выключатель fx выключает его эффекты')
  await patch(adj, { fxOn: true })
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id: adj, fx })
  ok(close(await pixel(40, 200, 180), a), 'выключенный эффект не действует')
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, true), { id: adj, fx })

  // Непрозрачность: смесь кадра и результата
  await setProp(adj, 'opacity', 0.5)
  const m = await pixel(40, 200, 180)
  const wm = a.map((v) => v * 0.75)
  ok(close(m, wm, 1.5), `непрозрачность 50%: ${show(m)} при ${show(wm)}`)
  // Ключи работают как у всех: шкала слоя начинается с его начала
  await setProp(adj, 'opacity', 1, [[0, 0], [20, 1]])
  const k = await pixel(40, 200, 180)
  const kw = a.map((v) => v * 0.75)
  ok(close(k, kw, 1.5), `ключи непрозрачности, середина: ${show(k)} при ${show(kw)}`)
  await setProp(adj, 'opacity', 1)

  // Режим у корректирующего: результат эффектов смешивается с кадром
  await patch(adj, { blend: 'multiply' })
  const mm = await pixel(40, 200, 180)
  const wmm = mixLv('multiply', a, half)
  ok(close(mm, wmm, 1.5), `режим и эффект: ${show(mm)} при ${show(wmm)}`)

  // Без эффектов режим работает с самим кадром
  await ev(({ id, fx }) => window.__effects.removeEffect(id, fx), { id: adj, fx })
  await patch(adj, { blend: 'screen' })
  const sc = await pixel(40, 200, 180)
  const wsc = mixLv('screen', a, a)
  ok(close(sc, wsc, 1.5), `без эффектов «Экран» осветляет кадр: ${show(sc)} при ${show(wsc)}`)
  await patch(adj, { blend: 'normal' })
  ok(close(await pixel(40, 200, 180), a), 'без эффектов и режима кадр не меняется')
}

section('Корректирующий слой: прозрачный кадр, порядок, группы')
{
  const a = [200, 100, 50]
  // Прозрачный фон: альфа остаётся той же, полупрозрачное не уплотняется
  await reset([640, 360], 'transparent')
  await rect('Низ', a, { alpha: 0.5 })
  const adj = await adjust('Коррекция')
  await addFx(adj, 'dim')
  const p = await pixel(0, 320, 180)
  const w = a.map((v) => v * 0.5 * 0.5)
  ok(close(p, w, 2), `цвет на прозрачном: ${show(p)} при ${show(w)}`)
  ok(Math.abs(p[3] - 127.5) <= 2, `альфа та же: ${p[3]}`)
  await setProp(adj, 'opacity', 0.5)
  const q = await pixel(0, 320, 180)
  ok(Math.abs(q[3] - 127.5) <= 2 && close(q, a.map((v) => v * 0.5 * 0.75), 2), `непрозрачность 50% на прозрачном: ${show(q)}`)

  // Порядок: ниже слоя он на него больше не действует
  await reset()
  const low = await rect('Низ', a)
  const adj2 = await adjust('Коррекция')
  await addFx(adj2, 'dim')
  ok(close(await pixel(0, 320, 180), a.map((v) => v / 2), 1.5), 'над слоем: затемняет')
  await ev(({ id }) => window.__editor.getState().moveClip(id, -1), { id: adj2 })
  ok(close(await pixel(0, 320, 180), a), 'под слоем: не затемняет')
  ok(low.length > 0, 'слой на месте')

  // В сквозной группе действует на весь кадр ниже
  await reset()
  await rect('Низ', a)
  const g = await group('Сквозная')
  const adj3 = await adjust('Коррекция')
  await addFx(adj3, 'dim')
  await into([adj3], g)
  const r0 = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id), adj3)
  ok(r0.parent === g && !r0.props.position, 'корректирующий кладётся в группу, трансформа не появляется')
  ok(close(await pixel(0, 320, 180), a.map((v) => v / 2), 1.5), 'в сквозной группе действует на кадр')
  // В группе-картинке — только на содержимое группы
  const x = [40, 200, 120]
  const inside = await rect('В группе', x)
  await into([inside], g)
  // Верхний в группе — это «В группе»; корректирующий должен быть над ним
  await ev(({ id }) => window.__editor.getState().moveClip(id, 1), { id: adj3 })
  await setProp(g, 'opacity', 0.999)
  const [ins] = await pixels(0, [[320, 180]])
  ok(close(ins, x.map((v) => v / 2), 2), `в группе-картинке затемняет содержимое: ${show(ins)}`)
  await reset()
  await rect('Низ', a, { rect: [0, 0, 320, 360] })
  const g2 = await group('Картинка', { blend: 'multiply' })
  const child = await rect('Ребёнок', [255, 255, 255], { rect: [320, 0, 320, 360] })
  const adj4 = await adjust('Коррекция')
  await addFx(adj4, 'dim')
  await into([child, adj4], g2)
  const [left, right] = await pixels(0, [[160, 180], [480, 180]])
  ok(close(left, a), `слой под группой-картинкой не задет: ${show(left)}`)
  ok(close(right, [0, 0, 0], 1.5), `содержимое группы затемнено и умножено на чёрный фон: ${show(right)}`)

  // Над группой-картинкой действует на неё как на всё остальное
  await reset()
  await rect('Низ', a)
  const g3 = await group('Картинка', { opacity: 0.5 })
  const k = await rect('Ребёнок', x)
  await into([k], g3)
  const top = await adjust('Коррекция')
  await addFx(top, 'dim')
  const pg = await pixel(0, 320, 180)
  const wg = a.map((v, i) => (0.5 * x[i] + 0.5 * v) * 0.5)
  ok(close(pg, wg, 1.5), `над группой-картинкой: ${show(pg)} при ${show(wg)}`)
}

/** Хеш кадра с холста редактора: рендер перехватывается в момент рисования. */
const stageHash = () =>
  ev(
    () =>
      new Promise((res, rej) => {
        const comp = window.__comp
        const timer = setTimeout(() => {
          delete comp.render
          rej(new Error('холст не перерисовался'))
        }, 4000)
        comp.render = function (sc) {
          const r = Object.getPrototypeOf(comp).render.call(this, sc)
          delete comp.render
          clearTimeout(timer)
          const gl = this.gl
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          const d = new Uint8Array(sc.W * sc.H * 4)
          gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
          this.three.resetState()
          crypto.subtle.digest('SHA-256', d).then((h) => res(Array.from(new Uint8Array(h)).join()))
          return r
        }
        window.__editor.setState((s) => ({ showGuides: !s.showGuides }))
        window.__editor.setState((s) => ({ showGuides: !s.showGuides }))
      }),
  )

section('Свободный вид: корректирующий не применяется, обычные режимы работают')
{
  const a = [200, 100, 50]
  await reset([1280, 720])
  await rect('Низ', a)
  const adj = await adjust('Коррекция')
  await addFx(adj, 'dim')
  await wait(150)
  const onFrame = await stageHash()
  await patch(adj, { hidden: true })
  await wait(120)
  const offFrame = await stageHash()
  ok(onFrame !== offFrame, 'в виде «Камера» слой действует на холст')
  await page.locator('[data-view-btn="free"]').click()
  await wait(250)
  const offFree = await stageHash()
  await patch(adj, { hidden: false })
  await wait(120)
  const onFree = await stageHash()
  ok(onFree === offFree, 'в свободном виде его нет: кадр холста до байта тот же')
  const top = await rect('Верх', [40, 200, 120], { blend: 'difference', rect: [200, 200, 300, 300] })
  await wait(120)
  const withMode = await stageHash()
  ok(withMode !== onFree, 'слой с режимом в свободном виде рисуется')
  await shot('v2-03-free')
  ok(top.length > 0, 'и выбранный слой остаётся на месте')
  await page.locator('[data-view-btn="frame"]').click()
  await wait(150)
}

section('Холст: нет рамки и попадания у корректирующего, слой с режимом выделяется')
{
  await reset([1280, 720])
  const low = await rect('Низ', [200, 100, 50])
  const mode = await rect('С режимом', [40, 200, 120], { blend: 'multiply', rect: [340, 160, 600, 400] })
  const adj = await adjust('Коррекция')
  await addFx(adj, 'dim')
  await wait(200)
  const box = await page.locator('[data-stage-input]').boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.click(cx, cy)
  await wait()
  ok((await ev(() => window.__editor.getState().selection.join())) === mode, 'клик по холсту выделяет слой с режимом, а не корректирующий над ним')
  await ev((id) => window.__editor.getState().setSelection([id]), adj)
  await wait(150)
  const gizmo = await ev(() => document.querySelectorAll('[data-corner],[data-handle],[data-gizmo]').length)
  ok(gizmo === 0, `у выделенного корректирующего на холсте нет рамки и ручек: ${gizmo}`)
  await shot('v2-03-adjust-selected')
  // Горячие клавиши свойств и сдвиг не падают и ничего не добавляют
  for (const key of ['p', 's', 'r', 'a', 't', 'ArrowUp', 'ArrowLeft']) await page.keyboard.press(key)
  await wait()
  const c = await ev((id) => window.__editor.getState().clips.find((x) => x.id === id), adj)
  ok(Object.keys(c.props).filter((p) => !p.startsWith('fx:')).join() === 'opacity', 'горячие клавиши не добавили свойств')
  ok(low.length > 0, 'нижний слой на месте')
}

section('Монтаж: разрезать, склеить, копия, группа, отмена')
{
  const a = [200, 100, 50]
  await reset()
  await rect('Низ', a)
  const adj = await adjust('Коррекция', { duration: 2 })
  await addFx(adj, 'dim')
  await patch(adj, { blend: 'multiply' })
  const half = mixLv('multiply', a, a.map((v) => v / 2))
  ok(close(await pixel(40, 320, 180), half, 1.5), 'до разреза')
  const parts = await ev((id) => {
    window.__cuts.splitAt(1, id)
    return window.__editor.getState().clips.filter((c) => c.kind === 'adjust').map((c) => ({ id: c.id, start: c.start, duration: c.duration, blend: c.blend, fx: c.effects.length }))
  }, adj)
  ok(parts.length === 2 && parts.every((c) => c.blend === 'multiply' && c.fx === 1), 'части разреза сохраняют режим и эффект')
  ok(close(await pixel(10, 320, 180), half, 1.5) && close(await pixel(40, 320, 180), half, 1.5), 'обе части действуют')
  await patch(parts[1].id, { blend: 'screen' })
  const noJoin = await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: parts[0].id, b: parts[1].id })
  ok(noJoin === false, 'части с разными режимами не склеиваются')
  await patch(parts[1].id, { blend: 'multiply' })
  const yes = await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: parts[0].id, b: parts[1].id })
  const after = await ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'adjust').length)
  ok(yes === true && after === 1, 'с одинаковыми склеиваются')

  // Копия и вставка
  const dup = await ev(async (id) => {
    const S = window.__editor
    S.getState().setSelection([id])
    window.__cuts.copyClips([id])
    window.__playback.seek(2.5)
    window.__cuts.paste()
    return S.getState().clips.filter((c) => c.kind === 'adjust').map((c) => ({ start: c.start, blend: c.blend, fx: c.effects.length, props: Object.keys(c.props).length }))
  }, parts[0].id)
  ok(dup.length === 2 && dup[1].blend === 'multiply' && dup[1].fx === 1, `копия сохраняет всё: ${JSON.stringify(dup[1])}`)
  ok(close(await pixel(80, 320, 180), half, 1.5), 'копия действует на своём месте')

  // ⌘G с корректирующим и разбор обратно
  await reset()
  const s1 = await rect('Фигура', a)
  const adj2 = await adjust('Коррекция')
  await addFx(adj2, 'dim')
  const before = await pixel(0, 320, 180)
  const g = await ev(({ s1, adj2 }) => {
    const S = window.__editor
    S.getState().setSelection([s1, adj2])
    return window.__groups.groupSelection()
  }, { s1, adj2 })
  const inGroup = await pixel(0, 320, 180)
  ok(!!g && close(inGroup, before, 1), `группировка с корректирующим кадр не меняет: ${show(inGroup)}`)
  await ev((g) => {
    window.__editor.getState().setSelection([g])
    window.__groups.ungroupSelection()
  }, g)
  const outGroup = await pixel(0, 320, 180)
  const props = await ev((id) => Object.keys(window.__editor.getState().clips.find((c) => c.id === id).props).filter((p) => !p.startsWith('fx:')).join(), adj2)
  ok(close(outGroup, before, 1) && props === 'opacity', `и разгруппировка: ${show(outGroup)}, свойства: ${props}`)

  // Отмена и дублирование
  await reset()
  const m = await rect('Фигура', a)
  await wait(320)
  await patch(m, { blend: 'difference' })
  await wait(320)
  await ev(() => window.__history.undo())
  ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).blend, m)) === 'normal', 'смена режима отменяется')
  await ev(() => window.__history.redo())
  ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).blend, m)) === 'difference', 'и возвращается')
}

section('Интерфейс: строка «Наложение», кнопка на панели, таймлайн')
{
  await reset([1080, 1920])
  await rect('Низ', [200, 100, 50])
  const id = await rect('Верх', [40, 200, 120], { rect: [200, 400, 680, 700] })
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait(150)
  const sel = page.locator('[data-blend] select')
  ok((await sel.count()) === 1, 'строка «Наложение» есть у фигуры')
  const order = await ev(() => {
    const row = document.querySelector('[data-blend]')
    const op = document.querySelector('[data-prop="opacity"]')
    return { above: !!(row.compareDocumentPosition(op) & Node.DOCUMENT_POSITION_FOLLOWING), adjacent: row.nextElementSibling?.querySelector('[data-prop="opacity"]') === op, options: [...row.querySelectorAll('option')].map((o) => o.textContent), label: row.querySelector('label').textContent.trim() }
  })
  ok(order.above && order.adjacent, 'над непрозрачностью, вплотную')
  ok(order.options.join() === MODES.map((m) => LABELS[m]).join(), `все режимы в списке: ${order.options.join(', ')}`)
  ok(order.label === 'Наложение', 'подпись на русском')
  await shot('v2-03-inspector')
  const panel = await ev(() => {
    const r = document.querySelector('[data-blend]').getBoundingClientRect()
    return { x: r.x - 12, y: r.y - 150, width: r.width + 24, height: 240 }
  })
  await page.screenshot({ path: path.join(OUT, 'v2-03-inspector-zoom.png'), clip: panel })

  const before = await pixel(0, 540, 800)
  await sel.selectOption('difference')
  await wait()
  ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).blend, id)) === 'difference', 'выбор из списка меняет режим слоя')
  const after = await pixel(0, 540, 800)
  ok(close(after, mixLv('difference', [200, 100, 50], [40, 200, 120])) && !close(after, before), `кадр изменился: ${show(after)}`)

  await page.waitForTimeout(320)
  await page.keyboard.press('Meta+z')
  await wait()
  ok((await sel.inputValue()) === 'normal', '⌘Z возвращает список и режим')
  await sel.selectOption('difference')
  await wait(320)

  await patch(id, { locked: true })
  await wait()
  ok(await sel.isDisabled(), 'у заблокированного слоя список выключен')
  await patch(id, { locked: false })

  for (const [kind, make] of [['текст', () => window.__editor.getState().addText({ name: 'Т', duration: 2 })], ['пустой слой', () => window.__groups.addEmptyLayer()]]) {
    await ev(make)
    await wait()
    ok((await page.locator('[data-blend] select').count()) === 1, `строка есть: ${kind}`)
  }
  const light = await ev(() => {
    window.__nav.addLight('point')
    return window.__editor.getState().selection.at(-1)
  })
  await wait()
  ok((await page.locator('[data-blend] select').count()) === 0, 'у света строки нет')
  ok(light.length > 0, 'свет добавлен')
  await ev((l) => window.__editor.getState().setSelection([l]) || window.__cuts.deleteClip(l, false), light)
  await ev(() => window.__editor.getState().setSelection([]))

  // Кнопка в шапке
  await reset([1080, 1920])
  await rect('Низ', [200, 100, 50])
  await page.locator('button[title^="Корректирующий слой"]').click()
  await wait(200)
  const made = await ev(() => {
    const S = window.__editor.getState()
    const c = S.clips.find((x) => x.kind === 'adjust')
    return { id: c?.id, name: c?.name, selected: S.selection.join() === c?.id, sections: [...document.querySelectorAll('section button')].map((b) => b.textContent.trim()).filter(Boolean) }
  })
  ok(!!made.id && made.name === 'Корректирующий слой' && made.selected, 'кнопка добавляет выделенный корректирующий слой')
  ok(made.sections.includes('Наложение') && made.sections.includes('Эффекты') && made.sections.includes('Время'), `разделы инспектора: ${made.sections.join(', ')}`)
  ok(!made.sections.includes('Трансформ') && !made.sections.includes('Анимация') && !made.sections.includes('Материал'), 'трансформа, анимации и материала нет')
  ok((await page.locator('[data-blend] select').count()) === 1 && (await page.locator('[data-prop="opacity"]').count()) >= 1, 'есть режим и непрозрачность')
  ok((await page.locator('[data-blend] label').textContent()).trim() === 'Режим', 'в разделе «Наложение» строка называется «Режим»')
  const zoom = await ev(() => {
    const r = document.querySelector('[data-blend]').closest('section').getBoundingClientRect()
    return { x: r.x, y: r.y - 70, width: r.width, height: r.height + 70 }
  })
  await page.screenshot({ path: path.join(OUT, 'v2-03-adjust-zoom.png'), clip: zoom })
  await shot('v2-03-adjust-inspector')

  // Цвет блока и меню эффектов на таймлайне
  const block = page.locator('.group\\/clip', { hasText: 'Корректирующий слой' })
  ok((await block.count()) === 1, 'на таймлайне есть блок')
  const bg = await block.evaluate((el) => getComputedStyle(el).backgroundColor)
  ok(/34, 211, 238|0\.133|22d3ee/.test(bg), `свой цвет блока: ${bg}`)
  await block.click({ button: 'right' })
  await wait()
  await page.getByRole('button', { name: 'Добавить эффект' }).last().hover()
  // Не пункт списка эффектов левой панели: он с тем же названием
  const item = page.getByRole('button', { name: 'Затемнить', exact: true }).and(page.locator(':not([data-effects-panel] *)'))
  ok((await item.count()) === 1, 'в меню клипа есть эффекты')
  await item.click()
  await wait(200)
  const fxCount = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.length, made.id)
  ok(fxCount === 1, 'эффект добавился через меню')
  const dimmed = await pixel(0, 540, 960)
  ok(close(dimmed, [100, 50, 25], 1.5), `и действует: ${show(dimmed)}`)
  await shot('v2-03-adjust-effect')
  // Строка таймлайна: развернуть свойства, в ней одна непрозрачность и эффекты
  await ev((id) => {
    const S = window.__editor.getState()
    window.__keys.toggleExpanded(S.clips.find((c) => c.id === id).track)
  }, made.id)
  await wait(200)
  const rows = await ev(() => [...document.querySelectorAll('[data-prop]')].map((x) => x.getAttribute('data-prop')).filter((p) => p === 'opacity' || p === 'position').join())
  ok(!rows.includes('position') && rows.includes('opacity'), `свойства на таймлайне без трансформа: ${rows}`)
  await shot('v2-03-adjust-timeline', true)
}

section('Перезагрузка: режим и корректирующий слой сохраняются')
{
  await reset([1280, 720])
  await rect('Низ', [200, 100, 50])
  const g = await group('Группа', { blend: 'screen', opacity: 0.8 })
  const k = await rect('В группе', [10, 80, 40], { rect: [100, 100, 400, 300] })
  await into([k], g)
  await rect('С режимом', [40, 200, 120], { blend: 'overlay', rect: [640, 100, 400, 300] })
  const adj = await adjust('Коррекция')
  await addFx(adj, 'dim')
  await patch(adj, { blend: 'softLight' })
  await setProp(adj, 'opacity', 0.7)
  const state = () => ev(() => JSON.stringify(window.__editor.getState().clips.map((c) => ({ id: c.id, kind: c.kind, blend: c.blend, parent: c.parent, props: c.props, effects: c.effects }))))
  const was = await state()
  await snap('before', 0)
  const h0 = await ev(() => Array.from(window.__snaps.before.slice(0, 64)).join())
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  ok((await state()) === was, 'слои совпадают до глубокого сравнения')
  await snap('after', 0)
  const h1 = await ev(() => Array.from(window.__snaps.after.slice(0, 64)).join())
  ok(h0 === h1, 'начало кадра то же')
  // Первый снимок ушёл с перезагрузкой, сверяем кадр вторым рендером и по формуле
  const a = [200, 100, 50]
  const under = mixLv('overlay', a, [40, 200, 120])
  const adjusted = mixLv('softLight', under, under.map((v) => v / 2)).map((v, i) => 0.7 * v + 0.3 * under[i])
  ok(close(await pixel(0, 840, 250), adjusted, 2), `кадр по формуле: ${show(await pixel(0, 840, 250))} при ${show(adjusted)}`)
}

section('Экспорт совпадает с превью')
{
  await reset([1080, 1920])
  await importFile(page, video, 1)
  const ids = await ev(() => {
    const S = window.__editor
    const v = S.getState().clips.at(-1)
    S.getState().updateClip(v.id, { duration: 2, noAudio: true })
    return { v: v.id }
  })
  await rect('Умножение', [230, 200, 120], { blend: 'multiply', rect: [100, 200, 880, 700], duration: 2 })
  const fly = await rect('Экран', [40, 80, 200], { blend: 'screen', rect: [200, 900, 500, 500], duration: 2, blur: true, rotation: [0, 25, 0] })
  await setProp(fly, 'position', [450, 1150, 0], [[0, [250, 1150, 0]], [40, [830, 1450, 0]]])
  const g = await group('Группа', { blend: 'difference', opacity: 0.8 })
  await ev(({ g }) => window.__editor.getState().updateClip(g, { duration: 2 }), { g })
  const k = await rect('В группе', [200, 60, 90], { rect: [300, 1400, 400, 300], duration: 2 })
  await into([k], g)
  const adj = await adjust('Коррекция', { start: 0.5, duration: 1 })
  await addFx(adj, 'desaturate')
  await setProp(adj, 'opacity', 0.6)
  await ev(() => window.__editor.getState().addText({ name: 'Сверху', text: 'Кадр', duration: 2 }))
  await ev(() => window.__editor.getState().setSelection([]))
  await wait(200)
  const frames = [0, 14, 15, 30, 44, 45, 59]
  const r = await ev(async (frames) => {
    await document.fonts.ready
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const fps = window.__editor.getState().project.fps
    const got = new Map()
    proto.render = function (sc) {
      const res = orig.call(this, sc)
      const f = Math.round(sc.time * fps - 0.5)
      if (this !== window.__comp && frames.includes(f)) {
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
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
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
      const b = (await window.__frame.framePixels(f)).data
      let cnt = 0
      let max = 0
      for (let i = 0; i < a.length; i++) {
        const d = Math.abs(a[i] - b[i])
        if (d) cnt++
        if (d > max) max = d
      }
      out.push({ f, cnt, max })
    }
    return out
  }, frames)
  ok(r.every((x) => !x.missing), `кадры экспорта перехвачены: ${r.filter((x) => !x.missing).length} из ${frames.length}`)
  ok(r.every((x) => x.cnt === 0), `кадры экспорта до кодирования совпали с паузой до байта: ${JSON.stringify(r.filter((x) => x.cnt))}`)

  const file = await exportTo(page, 'v2-03-export')
  for (const n of [14, 30, 45]) {
    const a = path.join(OUT, `v2-03-export-${n}.png`)
    const b = path.join(OUT, `v2-03-frame-${n}.png`)
    exportFrame(file, n, a)
    await hookPng(page, n, b)
    const db = psnrOf(a, b)
    ok(db > 36, `кадр ${n} файла против рендера: PSNR ${db.toFixed(1)} дБ`)
  }
  await ev(() => window.__editor.getState().setSelection([]))
  await wait(200)
  await shot('v2-03-scene')
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length}`)
await app.close()
finish()
