// Этап 04: основа эффектов (меню с разделами, select, группы, условия показа, ctx.rect, строки таймлайна), размытие по Гауссу,
// виньетка у размытия и затемнения, обрезка: края, тень и размытие от обрезанного края, рамка, попадание, ключи, экспорт, перезагрузка.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video } = fixtures()
const split = path.join(FIX, 'v2-04-split.png')
const alpha = path.join(FIX, 'v2-04-alpha.png')
if (!fs.existsSync(split)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x360:d=0.1', '-f', 'lavfi', '-i', 'color=c=blue:s=320x360:d=0.1', '-filter_complex', 'hstack', '-frames:v', '1', split])
if (!fs.existsSync(alpha)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=white@0.0:s=64x64:d=0.1,format=rgba', '-frames:v', '1', alpha])

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (type, id, key) => `fx:${type}:${id}.${key}`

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
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, 1]
    const c = window.__project.newShapeClip(P, 0, { name, duration: 4, motionBlur: !!o.blur }, { radius: 0, fill, size: [w, h, 0], position: [x + w / 2, y + h / 2, 0], scale: o.scale ?? [1, 1, 1], strokeWidth: o.stroke ?? 0 })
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

/** Слой картинки 1:1 с кадром из уже загруженного файла. */
const imageLayer = (assetId, values = {}) =>
  ev(({ assetId, values }) => {
    const S = window.__editor
    const st = S.getState()
    const P = st.project
    const c = window.__project.newImageClip(P, st.assets[assetId], 0, { duration: 4 }, { scale: [1, 1, 1], ...values })
    st.setSelection([])
    st.addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { assetId, values })

const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const select = (id) => ev((id) => window.__editor.getState().setSelection(id ? [id] : []), id)
const setProp = (id, path, v, keys = []) =>
  ev(({ id, path, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${path}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, path, v, keys })
const setFx = async (id, type, fx, values) => {
  for (const k in values) await setProp(id, fxp(type, fx, k), values[k])
}
const setCrop = async (id, { top = 0, right = 0, bottom = 0, left = 0 }) => {
  await setProp(id, 'cropTop', top)
  await setProp(id, 'cropRight', right)
  await setProp(id, 'cropBottom', bottom)
  await setProp(id, 'cropLeft', left)
}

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
const snap = (name, n = 0) =>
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

/** Рамки текущего кадра: тот же рендер, что и на холсте. */
const boxes = (t = 0.0167) =>
  ev((t) => {
    const s = window.__editor.getState()
    const c = window.__comp
    const out = c.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: t, W: c.W, H: c.H, video: () => null })
    return out.map((b) => ({ id: b.id, quad: b.quad, pivot: b.pivot, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }))
  }, t)

/** Первый и второй моменты окна вокруг точки: по ним считается σ. */
const moments = (n, cx, cy, half) =>
  ev(async ({ n, cx, cy, half }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    let s = 0
    let sx = 0
    let sy = 0
    let sxx = 0
    let syy = 0
    for (let y = Math.max(0, cy - half); y < Math.min(H, cy + half); y++) {
      for (let x = Math.max(0, cx - half); x < Math.min(W, cx + half); x++) {
        const v = data[((H - 1 - y) * W + x) * 4]
        if (!v) continue
        s += v
        sx += v * (x + 0.5)
        sy += v * (y + 0.5)
        sxx += v * (x + 0.5) * (x + 0.5)
        syy += v * (y + 0.5) * (y + 0.5)
      }
    }
    const mx = sx / s
    const my = sy / s
    return { sum: s, mx, my, vx: sxx / s - mx * mx, vy: syy / s - my * my }
  }, { n, cx, cy, half })

/** Маска виньетки той же формулой, что в шейдере. u, v — доли прямоугольника слоя. */
const maskAt = (o, u, v) => {
  const qx = Math.abs(u - (o.vX ?? 0.5)) / 0.5
  const qy = Math.abs(v - (o.vY ?? 0.5)) / 0.5
  const n = 12 + (2 - 12) * (o.vRound ?? 1)
  const r = (qx ** n + qy ** n) ** (1 / n)
  const size = o.vSize ?? 1
  const soft = o.vSoft ?? 0.5
  const t = Math.min(1, Math.max(0, (r - size * (1 - soft)) / Math.max(size * soft, 1e-4)))
  return t * t * (3 - 2 * t)
}

await importFile(page, split, 1)
const splitId = await ev(() => Object.keys(window.__editor.getState().assets)[0])
await importFile(page, alpha, 2)
const alphaId = await ev((a) => Object.keys(window.__editor.getState().assets).find((k) => k !== a), splitId)

section('Меню «Добавить эффект»')
{
  await reset()
  const id = await rect('Фигура', [255, 255, 255], { rect: [200, 100, 240, 160] })
  await select(id)
  await wait(150)
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait()
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  const at = (s) => text.indexOf(s)
  ok(at('Размытие') >= 0 && at('Цвет') > at('Размытие') && at('Стилизация') > at('Цвет'), `разделы по порядку: ${text}`)
  ok(at('Размытие по Гауссу') < at('Цвет') && at('Затемнить') > at('Цвет') && at('Затемнить') < at('Стилизация') && at('Тень') > at('Стилизация'), 'эффекты в своих разделах')
  const buttons = await menu.locator('[data-fx-add]').count()
  // У фигуры своя обводка; стабилизация с T3 доступна только видео, эффекты по карте глубины — только видео и фото.
  const defs = await ev(() => window.__fx.EFFECTS.filter(d => d.type !== 'outline' && !d.stabilize && !d.depthMap).length)
  ok(buttons === defs, `нажимаются только эффекты, подписи разделов нет: ${buttons} из ${defs}`)
  await shot('v2-04-menu')
  await menu.getByRole('button', { name: 'Размытие по Гауссу' }).click()
  await wait(150)
  const c = await clipOf(id)
  ok(c.effects.length === 1 && c.effects[0].type === 'gaussBlur', 'эффект добавился')
  ok((await menu.count()) === 1, 'вкладка «Эффекты» остаётся открытой: можно добавить ещё')

  // Контекстное меню клипа: вложенное меню с теми же разделами
  // Названий внутри клипов нет (просьба 2026-11-24): клип — по id
  const block = page.locator(`[data-clip="${id}"]`)
  await block.click({ button: 'right' })
  await wait()
  ok((await page.getByText('Добавить эффект: Тень', { exact: true }).count()) === 0, 'длинного плоского списка в меню клипа нет')
  await page.locator('div.fixed.z-\\[60\\]').getByRole('button', { name: 'Добавить эффект' }).hover()
  await wait()
  const nested = page.locator('div.fixed.z-\\[60\\] div.fixed.z-\\[60\\]')
  ok((await nested.count()) === 1, 'при наведении раскрылось вложенное меню')
  const r0 = await page.locator('div.fixed.z-\\[60\\]').first().boundingBox()
  const r1 = await nested.boundingBox()
  ok(r1.x >= r0.x + r0.width - 8 && r1.x + r1.width <= 1512 && r1.y + r1.height <= 1100, 'оно рядом с родительским и в пределах окна')
  await shot('v2-04-context-menu')
  await page.locator('div.fixed.z-\\[60\\]').getByRole('button', { name: /Дублировать/ }).hover()
  await wait()
  ok((await nested.count()) === 0, 'наведение на другой пункт закрывает его')
  await page.locator('div.fixed.z-\\[60\\]').getByRole('button', { name: 'Добавить эффект' }).hover()
  await wait()
  await nested.getByRole('button', { name: 'Затемнить', exact: true }).click()
  await wait(150)
  const c2 = await clipOf(id)
  ok(c2.effects.length === 2 && c2.effects[1].type === 'dim', 'клик во вложенном меню добавляет эффект и не считается щелчком снаружи')
  ok((await page.locator('div.fixed.z-\\[60\\]').count()) === 0, 'и закрывает всё меню')
}

section('Параметры: select, группа, условие показа, ctx.rect')
{
  // Проверочные эффекты: в продукте select появится на этапе 05
  await ev(() => {
    const paint = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec3 uC;
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  o = q.x >= 0.0 && q.y >= 0.0 && q.x <= 1.0 && q.y <= 1.0 ? vec4(uC, 1.0) : vec4(0.0);
}`
    const E = window.__fx.EFFECTS
    if (E.some((e) => e.type === 'testFx')) return
    E.push({
      type: 'testFx',
      name: 'Проверка',
      category: 'Стилизация',
      params: [
        { key: 'mode', label: 'Режим', type: 'select', def: 0, options: [{ value: 0, label: 'Красный' }, { value: 1, label: 'Зелёный' }] },
        { key: 'extra', label: 'Настройки', type: 'toggle', min: 0, max: 1, def: 0 },
        { key: 'a', label: 'Первый', type: 'percent', min: 0, max: 1, def: 0.5, group: 'Подробно', when: (v) => v.extra >= 0.5 },
        { key: 'b', label: 'Второй', type: 'percent', min: 0, max: 1, def: 0.5, group: 'Подробно', when: (v) => v.extra >= 0.5 },
      ],
      pad: () => 30,
      render: (ctx, input, v) => ctx.pass(paint, { uInput: input, uRect: ctx.rect, uC: v.mode >= 0.5 ? [0, 1, 0] : [1, 0, 0] }),
    })
    E.push({
      type: 'testBig',
      name: 'Много параметров',
      category: 'Цвет',
      params: Array.from({ length: 12 }, (_, i) => ({ key: `p${i}`, label: `Параметр ${i}`, type: 'percent', min: 0, max: 1, def: 0 })),
      render: (ctx, input) => input,
    })
  })
  await reset()
  const id = await rect('Фигура', [10, 10, 10], { rect: [200, 100, 240, 160] })
  const fx = await addFx(id, 'testFx')
  await select(id)
  await wait(150)
  const mode = fxp('testFx', fx, 'mode')
  const line = page.locator(`[data-prop="${mode}"]`)
  ok((await line.locator('select').count()) === 1, 'у select в карточке выпадающий список')
  ok((await line.locator('button').count()) === 0, 'секундомера и навигации по ключам у него нет')
  const modeSelect = line.locator('select')
  await modeSelect.focus()
  await modeSelect.selectOption('1')
  ok(await modeSelect.evaluate((el) => el !== document.activeElement), 'после выбора список отдаёт фокус')
  await page.keyboard.press('Space')
  ok(await ev(() => window.__editor.getState().playing), 'первый пробел после выбора запускает воспроизведение')
  await page.keyboard.press('Space')
  ok(await ev(() => !window.__editor.getState().playing), 'следующий пробел ставит воспроизведение на паузу')
  await wait()
  const c = await clipOf(id)
  ok(c.props[mode].v === 1, `значение хранится числом: ${JSON.stringify(c.props[mode].v)}`)
  ok(c.props[mode].keys.length === 0, 'ключей нет')
  const px = await pixels(0, [[320, 180], [199, 180], [200, 180], [439, 180], [440, 180], [320, 99], [320, 100], [320, 259], [320, 260]])
  ok(px[0][1] === 255 && px[0][0] === 0, `значение дошло до рендера: ${px[0]}`)
  ok(px[1][1] === 0 && px[2][1] === 255 && px[3][1] === 255 && px[4][1] === 0 && px[5][1] === 0 && px[6][1] === 255 && px[7][1] === 255 && px[8][1] === 0, 'ctx.rect: закрашено ровно по рамке слоя, цель с запасом больше')

  const first = fxp('testFx', fx, 'a')
  ok((await page.locator(`[data-prop="${first}"]`).count()) === 0, 'условие: параметры скрыты, пока переключатель выключен')
  ok((await page.locator('[data-subgroup="Подробно"]').count()) === 0, 'и подзаголовка группы нет')
  await page.locator(`[data-prop="${fxp('testFx', fx, 'extra')}"] [role=switch]`).click()
  await wait()
  ok((await page.locator(`[data-prop="${first}"]`).count()) === 1, 'переключатель показал параметры')
  ok((await page.locator('[data-subgroup="Подробно"]').count()) === 1, 'с подзаголовком группы')
  await page.locator('[data-subgroup="Подробно"] > button[aria-expanded]').click()
  await wait()
  ok((await page.locator(`[data-prop="${first}"]`).count()) === 0, 'группа сворачивается')
  await page.locator('[data-subgroup="Подробно"] > button[aria-expanded]').click()
  await wait()

  // Анимированный переключатель: строки не прыгают при перемотке, параметр с ключами виден всегда
  await setProp(id, fxp('testFx', fx, 'extra'), 0, [[0, 0], [10, 1]])
  await ev(() => window.__playback.seek(0))
  await wait()
  ok((await page.locator(`[data-prop="${first}"]`).count()) === 1, 'анимированный переключатель: параметры видны на всём клипе')
  await setProp(id, fxp('testFx', fx, 'extra'), 0)
  await setProp(id, first, 0.5, [[0, 0], [10, 1]])
  await wait()
  ok((await page.locator(`[data-prop="${first}"]`).count()) === 1, 'параметр с ключами виден и при выключенном условии')
  await setProp(id, first, 0.5)

  // Таймлайн
  await select(null)
  await ev((track) => window.__keys.toggleExpanded(track), c.track)
  await wait(150)
  const onTl = (p) => page.locator(`[data-prop="${p}"]`).count()
  ok((await onTl(mode)) === 0, 'на таймлайне строки у select нет')
  ok((await onTl(fxp('testFx', fx, 'extra'))) === 1, 'у обычного параметра есть')
  ok((await onTl(first)) === 0, 'скрытого условием нет')
  const big = await addFx(id, 'testBig')
  await wait(120)
  ok((await onTl(fxp('testBig', big, 'p0'))) === 0, 'эффект с 12 параметрами: без ключей строк нет')
  await setProp(id, fxp('testBig', big, 'p5'), 0, [[0, 0], [10, 1]])
  await wait(120)
  ok((await onTl(fxp('testBig', big, 'p5'))) === 1, 'анимированный параметр получил строку')
  ok((await onTl(fxp('testBig', big, 'p0'))) === 0, 'остальных по-прежнему нет')
  await shot('v2-04-timeline-many', true)
  await select(id)
  await wait(150)
  ok((await page.locator(`[data-prop="${fxp('testBig', big, 'p0')}"]`).count()) === 1, 'в инспекторе параметры на месте')

  // ctx.rect на масштабированном слое и с обрезкой
  await reset()
  const s = await rect('Масштаб', [10, 10, 10], { rect: [220, 130, 200, 100], scale: [1.5, 1.5, 1] })
  await addFx(s, 'testFx')
  const q = await pixels(0, [[169, 180], [171, 180], [468, 180], [471, 180], [320, 104], [320, 106], [320, 254], [320, 256]])
  ok(q[0][0] === 0 && q[1][0] === 255 && q[2][0] === 255 && q[3][0] === 0 && q[4][0] === 0 && q[5][0] === 255 && q[6][0] === 255 && q[7][0] === 0, `ctx.rect следует за слоем при масштабе 150%: ${q.map((v) => v[0])}`)
  await reset()
  const cr = await imageLayer(splitId)
  await addFx(cr, 'testFx')
  await setCrop(cr, { left: 0.5, bottom: 0.25 })
  const q2 = await pixels(0, [[319, 100], [321, 100], [400, 268], [400, 271]])
  ok(q2[0][0] === 0 && q2[1][0] === 255 && q2[2][0] === 255 && q2[3][0] === 0, `ctx.rect учитывает обрезку: ${q2.map((v) => v[0])}`)
}

section('Размытие по Гауссу: σ совпадает с заданным')
{
  await reset([800, 800])
  const P = 400
  for (const sigma of [1.5, 3, 4.1, 6, 7.9, 8.1, 12, 16.1, 30, 60]) {
    await reset([800, 800])
    const n = Math.max(4, Math.round(sigma) * 2)
    const id = await rect('Точка', [255, 255, 255], { rect: [P - n / 2, P - n / 2, n, n] })
    const fx = await addFx(id, 'gaussBlur')
    await setFx(id, 'gaussBlur', fx, { amount: sigma })
    const want = Math.sqrt(sigma * sigma + (n * n - 1) / 12)
    const m = await moments(0, P, P, Math.ceil(want * 4.5))
    const got = Math.sqrt((m.vx + m.vy) / 2)
    const energy = m.sum / (255 * n * n)
    ok(Math.abs(got / want - 1) < 0.03, `σ ${sigma}: второй момент ${got.toFixed(2)} при ожидаемом ${want.toFixed(2)}`)
    ok(Math.abs(energy - 1) < 0.015 && Math.abs(m.mx - P) < 0.2 && Math.abs(m.my - P) < 0.2, `  яркость сохранена (${energy.toFixed(3)}), центр на месте, запаса хватает`)
  }

  // Растёт вместе со слоем
  await reset([800, 800])
  const id = await rect('Точка', [255, 255, 255], { rect: [P - 8, P - 8, 16, 16], scale: [2, 2, 1] })
  const fx = await addFx(id, 'gaussBlur')
  await setFx(id, 'gaussBlur', fx, { amount: 10 })
  const m = await moments(0, P, P, 110)
  const want = 2 * Math.sqrt(100 + 256 / 12)
  ok(Math.abs(Math.sqrt((m.vx + m.vy) / 2) / want - 1) < 0.03, `масштаб 200%: σ тоже вдвое больше: ${Math.sqrt((m.vx + m.vy) / 2).toFixed(2)} при ${want.toFixed(2)}`)

  // Анимация без ступеней: σ кадров плавно идёт по прямой через все уровни пирамиды
  await setProp(id, 'scale', [1, 1, 1])
  await setProp(id, fxp('gaussBlur', fx, 'amount'), 2, [[0, 2], [38, 40]])
  const series = []
  for (let f = 0; f <= 38; f += 2) {
    const s = 2 + f
    const w = Math.sqrt(s * s + 255 / 12)
    const q = await moments(f, P, P, Math.ceil(w * 4.5))
    series.push({ s, ratio: Math.sqrt((q.vx + q.vy) / 2) / w })
  }
  const worst = Math.max(...series.map((x) => Math.abs(x.ratio - 1)))
  ok(worst < 0.025, `ключи на σ: отклонение не больше ${(worst * 100).toFixed(1)}%`)

  // Ступеней нет: по разные стороны границы уровней пирамиды кадр почти тот же
  await reset([800, 800])
  const q = await rect('Квадрат', [255, 255, 255], { rect: [P - 150, P - 150, 300, 300] })
  const qf = await addFx(q, 'gaussBlur')
  for (const edge of [4, 8, 16, 32, 64]) {
    await setFx(q, 'gaussBlur', qf, { amount: edge - 0.01 })
    await snap('below')
    await setFx(q, 'gaussBlur', qf, { amount: edge + 0.01 })
    await snap('above')
    const step = await diff('below', 'above')
    ok(step.max <= 3, `σ ${edge}: на границе уровней наибольшее отличие ${step.max}`)
  }

  // Нейтральное значение
  await reset()
  const a = await rect('Фигура', [200, 100, 50], { rect: [150, 80, 300, 160] })
  await snap('clean')
  const b = await addFx(a, 'gaussBlur')
  await setFx(a, 'gaussBlur', b, { amount: 0, repeat: 1 })
  await snap('zero')
  let d = await diff('clean', 'zero')
  ok(d.cnt === 0, `размытие 0 не меняет кадр до байта: ${d.cnt}`)
  await setFx(a, 'gaussBlur', b, { amount: 0, repeat: 0, vignette: 1 })
  await snap('zero2')
  d = await diff('clean', 'zero2')
  ok(d.cnt === 0, `и с виньеткой: ${d.cnt}`)
}

section('Повторять края')
{
  await reset([640, 360])
  const shape = await rect('Фигура', [255, 255, 255], { rect: [200, 100, 240, 160] })
  const adj = await adjust('Коррекция')
  const img = await imageLayer(splitId)
  const hole = await imageLayer(alphaId)
  await ev(() => window.__editor.getState().addText({ name: 'Текст', text: 'Текст', duration: 2 }))
  const text = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'text').id)
  await page.locator('input[type=file]').first().setInputFiles(video)
  await page.waitForFunction(() => window.__editor.getState().clips.some((c) => c.kind === 'video') && !window.__editor.getState().importing, undefined, { timeout: 30000 })
  const vid = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
  const repeatOf = async (id) => {
    const fx = await addFx(id, 'gaussBlur')
    return (await clipOf(id)).props[fxp('gaussBlur', fx, 'repeat')].v
  }
  ok((await repeatOf(adj)) === 1, 'корректирующий слой: включено по умолчанию')
  ok((await repeatOf(vid)) === 1, 'видео: включено')
  ok((await repeatOf(img)) === 1, 'непрозрачная картинка: включено')
  ok((await repeatOf(hole)) === 0, 'картинка с прозрачностью: выключено')
  ok((await repeatOf(shape)) === 0, 'фигура: выключено')
  ok((await repeatOf(text)) === 0, 'текст: выключено')

  // Сброс и двойной клик возвращают значение этого слоя, а не общее
  const fxv = (await clipOf(vid)).effects[0].id
  const rp = fxp('gaussBlur', fxv, 'repeat')
  await setProp(vid, rp, 0)
  await ev(({ vid, fxv }) => window.__effects.resetEffect(vid, fxv), { vid, fxv })
  ok((await clipOf(vid)).props[rp].v === 1, 'сброс эффекта у видео: снова включено')
  await setProp(vid, rp, 0)
  await select(vid)
  await wait(150)
  await page.locator(`[data-prop="${rp}"] span.truncate`).dblclick()
  await wait()
  ok((await clipOf(vid)).props[rp].v === 1, 'двойной клик по подписи: тоже')

  // Корректирующий: край кадра не темнеет и не становится прозрачным
  await reset([640, 360])
  await rect('Красный', [255, 0, 0], { rect: [0, 0, 320, 360] })
  await rect('Синий', [0, 0, 255], { rect: [320, 0, 320, 360] })
  const a = await adjust('Коррекция')
  const fx = await addFx(a, 'gaussBlur')
  await setFx(a, 'gaussBlur', fx, { amount: 30 })
  let p = await pixels(0, [[0, 180], [0, 0], [639, 359], [320, 180]])
  ok(p[0][0] === 255 && p[0][3] === 255, `кадр, края повторяются: у края цвет и альфа полные: ${p[0]}`)
  ok(p[1][0] === 255 && p[1][3] === 255, `в углу тоже: ${p[1]}`)
  ok(p[2][2] === 255 && p[2][3] === 255, `и в другом: ${p[2]}`)
  ok(Math.abs(p[3][0] - 127) < 6 && Math.abs(p[3][2] - 127) < 6, `посередине цвета смешались: ${p[3]}`)
  await setFx(a, 'gaussBlur', fx, { repeat: 0 })
  p = await pixels(0, [[0, 180], [0, 0], [60, 180]])
  ok(Math.abs(p[0][3] - 127) < 10 && Math.abs(p[0][0] - 127) < 10, `выключено: у края половина альфы и яркости: ${p[0]}`)
  ok(Math.abs(p[1][3] - 64) < 10, `в углу четверть: ${p[1]}`)
  ok(p[2][3] > 245, `в глубине кадра почти полная: ${p[2]}`)
  await shot('v2-04-adjust-no-repeat')

  // Слой в кадре: края чёткие, наружу ничего не выходит
  await reset([640, 360])
  const s = await rect('Фигура', [255, 255, 255], { rect: [200, 100, 240, 160] })
  const f = await addFx(s, 'gaussBlur')
  await setFx(s, 'gaussBlur', f, { amount: 20, repeat: 1 })
  p = await pixels(0, [[200, 180], [199, 180], [320, 100], [320, 99], [200, 100], [439, 259], [440, 259]])
  ok(p[0][0] === 255 && p[1][0] === 0, `край слоя чёткий: ${p[0][0]} и ${p[1][0]}`)
  ok(p[2][0] === 255 && p[3][0] === 0, `верхний тоже: ${p[2][0]} и ${p[3][0]}`)
  ok(p[4][0] === 255 && p[5][0] === 255 && p[6][0] === 0, 'и углы')
  await setFx(s, 'gaussBlur', f, { repeat: 0 })
  p = await pixels(0, [[200, 180], [199, 180], [180, 180], [230, 180]])
  ok(Math.abs(p[0][0] - 127) < 8 && Math.abs(p[1][0] - 127) < 8, `выключено: на краю половина: ${p[0][0]} и ${p[1][0]}`)
  ok(p[2][0] > 30 && p[2][0] < 60 && p[3][0] > 210, `и размытие выходит наружу и заходит внутрь: ${p[2][0]} и ${p[3][0]}`)

  // Края считаются от обрезанной картинки: синяя половина за обрезкой не подмешивается
  await reset([640, 360])
  const im = await imageLayer(splitId)
  const g = await addFx(im, 'gaussBlur')
  await setFx(im, 'gaussBlur', g, { amount: 30 })
  await setCrop(im, { right: 0.5 })
  p = await pixels(0, [[318, 180], [321, 180], [160, 180], [0, 0]])
  ok(p[0][0] >= 253 && p[0][2] === 0, `у края обрезки чистый красный, синего нет: ${p[0]}`)
  ok(p[1][0] === 0 && p[1][2] === 0, `за обрезкой пусто: ${p[1]}`)
  ok(p[3][0] >= 253, `в углу картинки цвет полный: ${p[3]}`)
}

section('Виньетка')
{
  // Затемнение: маска по формуле на вертикальном слое
  const X = 170
  const Y = 30
  const W = 300
  const H = 500
  const at = (u, v) => [Math.floor(X + u * W), Math.floor(Y + v * H)]
  const uv = ([x, y]) => [(x + 0.5 - X) / W, (y + 0.5 - Y) / H]
  await reset([640, 560])
  const id = await rect('Вертикальный', [255, 255, 255], { rect: [X, Y, W, H] })
  const fx = await addFx(id, 'dim')
  await setFx(id, 'dim', fx, { amount: 1 })
  ok((await pixel(0, 320, 280))[0] === 0, 'затемнение без виньетки: сила на весь слой')
  const sets = [{}, { vSize: 0.8, vSoft: 0.3 }, { vRound: 0 }, { vRound: 0.5, vSoft: 0.8 }, { vX: 0.25, vY: 0.75 }, { vSize: 1.5, vSoft: 0.2 }, { vSoft: 0 }]
  const pts = [[0.5, 0.5], [0.25, 0.5], [0.5, 0.25], [0.75, 0.75], [0.1, 0.9], [0.02, 0.5], [0.5, 0.98], [0.6, 0.6], [0.9, 0.3]]
  for (const o of sets) {
    await setFx(id, 'dim', fx, { vignette: 1, vSize: 1, vSoft: 0.5, vRound: 1, vX: 0.5, vY: 0.5, ...o })
    const coords = pts.map(([u, v]) => at(u, v))
    const got = await pixels(0, coords)
    const errs = got.map((p, i) => {
      const [u, v] = uv(coords[i])
      return Math.abs(p[0] - 255 * (1 - maskAt(o, u, v)))
    })
    const max = Math.max(...errs)
    ok(max <= (o.vSoft === 0 ? 255 : 2), `форма ${JSON.stringify(o)}: совпадает с формулой, ошибка ${max.toFixed(1)}`)
  }
  await setFx(id, 'dim', fx, { vSize: 1, vSoft: 0.5, vRound: 1, vX: 0.5, vY: 0.5 })
  const pair = await pixels(0, [at(0.875, 0.5), at(0.5, 0.875)])
  ok(Math.abs(pair[0][0] - pair[1][0]) <= 2, `учитывает пропорции: 3/4 до края по ширине и по высоте дают одно: ${pair[0][0]} и ${pair[1][0]}`)
  const edge = await pixels(0, [[X + 1, 280], [320, Y + 1], [320, 280]])
  ok(edge[0][0] < 3 && edge[1][0] < 3, `края затемнены: ${edge[0][0]}, ${edge[1][0]}`)
  ok(edge[2][0] === 255, `середина не изменена: ${edge[2][0]}`)
  await setFx(id, 'dim', fx, { vSize: 0 })
  ok((await pixel(0, 320, 281))[0] < 3, 'размер 0: действует почти везде')
  await setFx(id, 'dim', fx, { vSize: 1, amount: 0.5 })
  ok(Math.abs((await pixel(0, X + 1, 280))[0] - 127) <= 2, 'сила умножается на маску')
  await select(id)
  await wait(180)
  await shot('v2-04-card-dim')

  // Затемнение без виньетки — как было; старый документ получает значения по умолчанию
  await reset()
  const s = await rect('Цвет', [200, 100, 50], { rect: [100, 60, 400, 240] })
  const f = await addFx(s, 'dim')
  const p = await pixel(0, 320, 180)
  ok(p[0] === 100 && p[1] === 50 && p[2] === 25, `без виньетки как раньше: ${p}`)
  await snap('dim-new')
  const old = await ev(({ s, f }) => {
    const S = window.__editor.getState()
    const c = S.clips.find((x) => x.id === s)
    const props = Object.fromEntries(Object.entries(c.props).filter(([k]) => !/vignette|vSize|vSoft|vRound|vX|vY/.test(k) && !k.startsWith('crop')))
    return { ...c, props, f }
  }, { s, f })
  const revived = await ev(async (old) => {
    const mod = await window.__persist.reviveClip?.(old, window.__editor.getState().project)
    return mod ?? null
  }, old)
  if (revived) {
    ok(revived.props.cropTop?.v === 0 && revived.props[fxp('dim', f, 'vignette')]?.v === 0, 'старый документ: обрезка и виньетка получили значения по умолчанию')
    await ev((r) => window.__editor.getState().updateClip(r.id, r), revived)
    await snap('dim-old')
    const d = await diff('dim-new', 'dim-old')
    ok(d.cnt === 0, `и кадр тот же до байта: ${d.cnt}`)
  } else {
    ok(false, 'reviveClip доступен из проверки')
  }

  // Размытие: в середине чётко, по краям как полное размытие
  await reset([640, 640])
  for (let i = 0; i < 8; i++) await rect(`Полоса ${i}`, [255, 255, 255], { rect: [i * 80 + 20, 0, 40, 640] })
  await snap('bars')
  const a = await adjust('Коррекция')
  const g = await addFx(a, 'gaussBlur')
  await setFx(a, 'gaussBlur', g, { amount: 16 })
  await snap('bars-blur')
  await setFx(a, 'gaussBlur', g, { vignette: 1 })
  await snap('bars-vig')
  const check = await ev(() => {
    const { 'bars': A, 'bars-blur': B, 'bars-vig': C } = window.__snaps
    const W = 640
    let center = 0
    let edge = 0
    let mid = 0
    let midCount = 0
    let diffBlur = 0
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const i = ((W - 1 - y) * W + x) * 4
        const u = (x + 0.5) / W
        const v = (y + 0.5) / W
        const r = Math.hypot((u - 0.5) / 0.5, (v - 0.5) / 0.5)
        if (r < 0.49) center = Math.max(center, Math.abs(C[i] - A[i]))
        else if (r > 1.01) edge = Math.max(edge, Math.abs(C[i] - B[i]))
        else {
          const t = Math.min(1, Math.max(0, (r - 0.5) / 0.5))
          const m = t * t * (3 - 2 * t)
          mid = Math.max(mid, Math.abs(C[i] - (A[i] * (1 - m) + B[i] * m)))
          midCount++
        }
        if (Math.abs(A[i] - B[i]) > 40) diffBlur++
      }
    }
    return { center, edge, mid, midCount, diffBlur }
  })
  ok(check.diffBlur > 50000, `полосы действительно размываются: ${check.diffBlur} пикселей`)
  ok(check.center <= 1, `в середине кадр не изменён: отличие ${check.center}`)
  ok(check.edge <= 1, `у краёв совпадает с полным размытием: отличие ${check.edge}`)
  ok(check.mid <= 2.5, `между ними смесь по маске: ошибка ${check.mid.toFixed(1)}`)
  await select(a)
  await wait(180)
  await shot('v2-04-card-blur')
  const card = page.locator(`[data-effect="${g}"]`)
  const cb = await card.boundingBox()
  await page.screenshot({ path: path.join(OUT, 'v2-04-card-blur-close.png'), clip: { x: cb.x - 12, y: cb.y - 12, width: cb.width + 24, height: Math.min(cb.height + 24, 1100 - cb.y) } })
  ok((await page.locator('[data-subgroup="Форма виньетки"]').count()) === 1, 'форма виньетки — подзаголовком в карточке')
  await page.locator(`[data-prop="${fxp('gaussBlur', g, 'vignette')}"] [role=switch]`).click()
  await wait()
  ok((await page.locator('[data-subgroup="Форма виньетки"]').count()) === 0, 'переключатель выключен — формы не видно')
}

section('Обрезка: пиксели')
{
  await reset([640, 360])
  const id = await imageLayer(splitId)
  await snap('whole')
  await setCrop(id, { left: 0.25 })
  let p = await pixels(0, [[159, 180], [160, 180]])
  ok(p[0][0] === 0 && p[1][0] >= 253, `слева 25%: граница на 160: ${p[0][0]} и ${p[1][0]}`)
  await setCrop(id, { right: 0.25 })
  p = await pixels(0, [[479, 180], [480, 180]])
  ok(p[0][2] === 255 && p[1][2] === 0, `справа 25%: граница на 480: ${p[0][2]} и ${p[1][2]}`)
  await setCrop(id, { top: 0.25 })
  p = await pixels(0, [[100, 89], [100, 90]])
  ok(p[0][0] === 0 && p[1][0] >= 253, `сверху 25%: граница на 90: ${p[0][0]} и ${p[1][0]}`)
  await setCrop(id, { bottom: 0.25 })
  p = await pixels(0, [[100, 269], [100, 270]])
  ok(p[0][0] >= 253 && p[1][0] === 0, `снизу 25%: граница на 270: ${p[0][0]} и ${p[1][0]}`)
  await setCrop(id, { left: (64 + 0.5) / 640 })
  p = await pixels(0, [[63, 180], [64, 180], [65, 180]])
  ok(p[0][0] === 0 && Math.abs(p[1][0] - 127) <= 2 && p[2][0] >= 253, `граница посреди пикселя сглажена: ${p.map((x) => x[0])}`)
  await setCrop(id, { left: 0.6, right: 0.6 })
  p = await pixels(0, [[320, 180]])
  ok(p[0][0] === 0 && p[0][2] === 0, 'края зашли друг за друга: слоя не видно')
  await setCrop(id, {})
  await snap('uncropped')
  const d = await diff('whole', 'uncropped')
  ok(d.cnt === 0, `вернули ноль: кадр до байта прежний: ${d.cnt}`)

  // На прозрачном фоне за обрезкой именно прозрачно
  await reset([640, 360], 'transparent')
  const t = await imageLayer(splitId)
  await setCrop(t, { top: 0.25, left: 0.25 })
  p = await pixels(0, [[100, 200], [200, 50], [200, 200]])
  ok(p[0][3] === 0 && p[1][3] === 0 && p[2][3] === 255, `на прозрачном фоне альфа за обрезкой 0: ${p.map((x) => x[3])}`)

  // У каких слоёв есть
  await reset()
  const kinds = await ev(() => {
    const S = window.__editor.getState()
    const P = S.project
    const pj = window.__project
    const a = Object.values(S.assets).find((x) => x.kind === 'image')
    const list = {
      image: pj.newImageClip(P, a, 0),
      text: pj.newTextClip(P, 0),
      shape: pj.newShapeClip(P, 0),
      group: pj.newGroupClip(P, 0),
      adjust: pj.newAdjustClip(P, 0),
      light: pj.newLightClip(P, 'spot', 0),
    }
    return Object.fromEntries(Object.entries(list).map(([k, c]) => [k, !!c.props.cropTop && !!c.props.cropRight && !!c.props.cropBottom && !!c.props.cropLeft]))
  })
  ok(kinds.image && kinds.text && kinds.shape, 'есть у картинки, текста и фигуры')
  ok(!kinds.group && !kinds.adjust && !kinds.light, 'нет у группы, корректирующего и света')
  const hasVideo = await ev(() => {
    const S = window.__editor.getState()
    const a = Object.values(S.assets).find((x) => x.kind === 'video')
    return !!window.__project.newVideoClip(S.project, a, 0).props.cropTop
  })
  ok(hasVideo, 'есть у видео')

  // Текст: первый процент не срезает скачком то, что вылезло за рамку
  await reset([640, 360])
  await ev(() => window.__editor.getState().addText({ name: 'Текст', text: 'Текст', duration: 2 }, { position: [320, 180, 0], fontSize: 100, textColor: [1, 1, 1, 1] }))
  const tx = await ev(() => window.__editor.getState().clips[0].id)
  await snap('text')
  await setCrop(tx, { top: 0.5 })
  const half = await ev(() => {
    const A = window.__snaps.text
    return A.length
  })
  const r = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    let top = 0
    let bottom = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 30) y < 180 ? top++ : bottom++
    return { top, bottom }
  })
  ok(half > 0 && r.top === 0 && r.bottom > 100, `текст сверху 50%: верхней половины нет: ${r.top}, нижняя есть: ${r.bottom}`)
  await setCrop(tx, { left: 0.001 })
  await snap('text-eps')
  const de = await diff('text', 'text-eps')
  ok(de.max < 90, `малая обрезка текста меняет кадр плавно: наибольшее отличие ${de.max}`)

  // Фигура с обводкой: то же
  await reset([640, 360])
  const sh = await rect('С обводкой', [255, 255, 255], { rect: [170, 80, 300, 200], stroke: 60 })
  await snap('stroke')
  await setCrop(sh, { left: 0.001 })
  await snap('stroke-eps')
  const ds = await diff('stroke', 'stroke-eps')
  ok(ds.max < 60, `у фигуры с обводкой тоже без скачка: ${ds.max}`)
}

section('Обрезка: тень, размытие, рамка, попадание')
{
  await reset([640, 360])
  const id = await imageLayer(splitId)
  await setCrop(id, { right: 0.5 })
  const fx = await addFx(id, 'dropShadow')
  await setFx(id, 'dropShadow', fx, { color: [0, 1, 0, 1], opacity: 1, direction: 90, distance: 40, softness: 0, size: 0 })
  let p = await pixels(0, [[318, 180], [325, 180], [355, 180], [362, 180], [500, 180]])
  ok(p[0][0] >= 253 && p[0][1] === 0, `слой обрезан: ${p[0]}`)
  ok(p[1][1] === 255 && p[2][1] === 255, `тень идёт от обрезанного края: ${p[1]}, ${p[2]}`)
  ok(p[3][1] === 0 && p[4][1] === 0 && p[4][2] === 0, `и заканчивается на расстоянии 40, от срезанного тени нет: ${p[3]}, ${p[4]}`)
  await reset([640, 360])
  const b = await imageLayer(splitId)
  await setCrop(b, { right: 0.5 })
  const g = await addFx(b, 'gaussBlur')
  await setFx(b, 'gaussBlur', g, { amount: 15, repeat: 0 })
  const row = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    let blue = 0
    for (let i = 0; i < data.length; i += 4) blue = Math.max(blue, data[i + 2])
    const at = (x, y) => data[((H - 1 - y) * W + x) * 4]
    return { blue, edge: at(320, 180), out: at(350, 180), far: at(380, 180), inside: at(280, 180) }
  })
  ok(row.blue === 0, `синего нет нигде: размытие идёт от обрезанной картинки: ${row.blue}`)
  ok(Math.abs(row.edge - 127) < 8 && row.out >= 3 && row.far === 0, `размытие растёт от края обрезки: ${JSON.stringify(row)}`)

  // Рамка
  await reset([640, 360])
  const c = await imageLayer(splitId)
  await select(null)
  const before = (await boxes()).find((x) => x.id === c)
  await setCrop(c, { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 })
  const after = (await boxes()).find((x) => x.id === c)
  const want = [[256, 36], [512, 36], [512, 252], [256, 252]]
  ok(after.quad.every((q, i) => Math.hypot(q[0] - want[i][0], q[1] - want[i][1]) < 0.01), `рамка совпадает с обрезкой: ${JSON.stringify(after.quad)}`)
  ok(Math.hypot(after.pivot[0] - before.pivot[0], after.pivot[1] - before.pivot[1]) < 1e-6, `опорная точка на месте: ${after.pivot}`)
  await setCrop(c, { left: 0.6, right: 0.6 })
  const none = (await boxes()).find((x) => x.id === c)
  ok(Number.isFinite(none.x0) && none.x1 >= none.x0, `края зашли друг за друга: рамка не вывернута: ${none.x0}…${none.x1}`)
  await setCrop(c, {})
  // Фигура: рамка не выходит за свой размер
  await reset([640, 360])
  const sh = await rect('Фигура', [255, 255, 255], { rect: [170, 80, 300, 200], stroke: 40 })
  await setCrop(sh, { left: 0.5 })
  const bb = (await boxes()).find((x) => x.id === sh)
  ok(Math.abs(bb.x0) < 0.01 && Math.abs(bb.x1 - 150) < 0.01, `фигура с обводкой, половина слева: рамка от середины до своего края: ${bb.x0}…${bb.x1}`)

  // Попадание мышью и трансформ
  await reset([640, 360])
  const low = await rect('Низ', [40, 40, 40])
  const top = await imageLayer(splitId)
  await setCrop(top, { right: 0.5 })
  await select(null)
  await wait(200)
  const box = await page.locator('[data-stage-input]').boundingBox()
  const toClient = (x, y) => [box.x + (x / 640) * box.width, box.y + (y / 360) * box.height]
  await page.mouse.click(...toClient(160, 180))
  await wait()
  ok((await ev(() => window.__editor.getState().selection.join())) === top, 'клик по оставшейся части выделяет слой')
  await select(null)
  await wait(120)
  await page.mouse.click(...toClient(480, 180))
  await wait()
  ok((await ev(() => window.__editor.getState().selection.join())) === low, 'клик по срезанной части попадает в слой под ним')
  await select(top)
  await wait(200)
  await shot('v2-04-crop-selected')

  // Поворот и движение: обрезка едет вместе со слоем, смаз и 3D не проявляют срезанное
  await reset([640, 360])
  const m = await imageLayer(splitId, { position: [320, 180, 0] })
  await setCrop(m, { right: 0.5 })
  await ev((id) => window.__editor.getState().updateClip(id, { motionBlur: true }), m)
  await setProp(m, 'position', [320, 180, 0], [[0, [120, 180, 0]], [30, [520, 180, 0]]])
  await setProp(m, 'rotation', [0, 30, 10])
  const blue = await ev(async () => {
    const { data } = await window.__frame.framePixels(15)
    let b = 0
    let r = 0
    for (let i = 0; i < data.length; i += 4) {
      b = Math.max(b, data[i + 2])
      r = Math.max(r, data[i])
    }
    return { b, r }
  })
  ok(blue.r > 200 && blue.b === 0, `смаз и поворот: красное видно, синего нет: ${JSON.stringify(blue)}`)
}

section('Обрезка: интерфейс и ключи')
{
  await reset([640, 360])
  const id = await imageLayer(splitId)
  await select(id)
  await wait(200)
  const sub = page.locator('[data-crop]')
  ok((await sub.count()) === 1, 'подгруппа «Обрезка» в Трансформе')
  ok((await sub.locator('[data-prop]').count()) === 0, 'свёрнута, пока не используется')
  await sub.getByRole('button', { name: 'Обрезка', exact: true }).click()
  await wait()
  const cells = sub.locator('[data-prop]')
  ok((await cells.count()) === 4, 'разворачивается: четыре значения')
  const rs = await cells.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width)]))
  ok(rs.length === 4 && rs.every((r, i) => r[0] === rs[0][0] && r[2] === rs[0][2] && r[1] === rs[0][1] + i * 28), `четыре строки по 28 px в общей колонке: ${JSON.stringify(rs)}`)
  await shot('v2-04-crop-open')
  ok((await page.locator('[data-prop="cropTop"]').count()) === 1, 'на таймлайне строки нет и строка не мешает')
  const labels = await cells.evaluateAll((els) => els.map((e) => e.querySelector('span.truncate').textContent))
  ok(labels.join() === 'Сверху,Справа,Снизу,Слева', `подписи короткие: ${labels}`)

  // Правка мышью: тянем значение
  const field = page.locator('[data-prop="cropLeft"] [data-numfield]')
  // Правая панель кончается у таймлайна (2026-12-05): поле сначала прокручивается в видимую часть, как рукой
  await field.scrollIntoViewIfNeeded()
  const fb = await field.boundingBox()
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await page.mouse.down()
  await page.mouse.move(fb.x + fb.width / 2 + 40, fb.y + fb.height / 2, { steps: 4 })
  await page.mouse.up()
  await wait(120)
  const v = (await clipOf(id)).props.cropLeft.v
  ok(Math.abs(v - 0.2) < 0.01, `перетаскивание меняет значение: ${v}`)
  await ev(() => window.__history.undo())
  await wait(120)
  ok((await clipOf(id)).props.cropLeft.v === 0, 'отмена работает')

  // Развёрнутая строка: строк обрезки нет, с ключами есть
  const c = await clipOf(id)
  await select(null)
  await ev((track) => window.__keys.toggleExpanded(track), c.track)
  await wait(150)
  ok((await page.locator('[data-prop="cropRight"]').count()) === 0, 'развёрнутая строка таймлайна без ключей обрезку не показывает')
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait(120)
  await sub.getByRole('button', { name: 'Обрезка', exact: true }).click()
  await wait()
  // Секундомер в ячейке
  await page.locator('[data-prop="cropRight"] button[title^="Включить анимацию"]').first().click()
  await wait(120)
  await setProp(id, 'cropRight', 0, [[0, 1], [30, 0]])
  await wait(150)
  const rows = await page.locator('[data-prop="cropRight"]').count()
  ok(rows === 2, `с ключами появилась строка на таймлайне: всего строк свойства ${rows}`)
  const fit = await sub.locator('[data-prop="cropRight"]').evaluate((el) => {
    const cell = el.parentElement.getBoundingClientRect()
    const kids = [...el.children].map((k) => k.getBoundingClientRect())
    return { over: Math.max(...kids.map((k) => k.right)) - cell.right, under: cell.left - Math.min(...kids.map((k) => k.left)), scroll: el.scrollWidth - el.clientWidth }
  })
  ok(fit.over <= 0.5 && fit.under <= 0.5 && fit.scroll <= 0, `навигация по ключам помещается в ячейку: ${JSON.stringify(fit)}`)
  // Самые широкие значения во всех ячейках: подписи не обрезаются
  for (const k of ['cropTop', 'cropRight', 'cropBottom', 'cropLeft']) await setProp(id, k, 0.125, [[0, 0.125], [30, 0.125]])
  await wait(150)
  const cut = await sub.locator('[data-prop]').evaluateAll((els) => els.map((el) => {
    const label = el.querySelector('span.truncate')
    return [label.textContent, label.scrollWidth - label.clientWidth]
  }))
  ok(cut.every(([, over]) => over <= 0), `подписи целиком при 12,5% с ключами: ${JSON.stringify(cut)}`)
  await shot('v2-04-crop-all-animated')
  await setCrop(id, {})
  await setProp(id, 'cropRight', 0, [[0, 1], [30, 0]])
  await wait(150)
  await shot('v2-04-crop-animated')
  const panel = await sub.boundingBox()
  await page.screenshot({ path: path.join(OUT, 'v2-04-crop-close.png'), clip: { x: panel.x - 8, y: panel.y - 8, width: panel.width + 16, height: panel.height + 16 } })
  const p0 = await pixel(0, 100, 180)
  const p15 = await pixels(15, [[300, 180], [340, 180]])
  ok(p0[0] < 40, `на первом кадре почти всё срезано: ${p0}`)
  ok(p15[0][0] >= 253 && p15[1][2] === 0, `в середине ключей граница посередине: ${p15}`)
}

section('Группа и видео')
{
  // Группа-картинка: цель размером с кадр, запаса нет
  await reset([640, 360])
  const s = await rect('В группе', [255, 255, 255], { rect: [240, 120, 160, 120] })
  const g = await ev(() => {
    const S = window.__editor
    const c = window.__project.newGroupClip(S.getState().project, 0, { name: 'Группа', duration: 4 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  })
  await ev(({ s, g }) => window.__groups.moveIntoGroup([s], g), { s, g })
  const fx = await addFx(g, 'gaussBlur')
  ok((await clipOf(g)).props[fxp('gaussBlur', fx, 'repeat')].v === 0, 'группа: края по умолчанию не повторяются')
  await setFx(g, 'gaussBlur', fx, { amount: 10 })
  let p = await pixels(0, [[320, 180], [240, 180], [215, 180], [190, 180]])
  ok(p[0][0] === 255 && Math.abs(p[1][0] - 127) < 8 && p[2][0] > 0 && p[2][0] < 40 && p[3][0] === 0, `размывается целиком: ${p.map((v) => v[0])}`)
  await setFx(g, 'gaussBlur', fx, { vignette: 1, vSize: 1.6, vSoft: 0.1 })
  p = await pixels(0, [[240, 180], [239, 180]])
  ok(p[0][0] === 255 && p[1][0] === 0, `виньетка считается от кадра: в середине кадра чётко: ${p.map((v) => v[0])}`)

  // Настоящее видео: альфа подменяется на полную, обрезка идёт поверх
  await reset([540, 960])
  const v = await ev(() => {
    const S = window.__editor.getState()
    const a = Object.values(S.assets).find((x) => x.kind === 'video')
    const c = window.__project.newVideoClip(S.project, a, 0, { duration: 2 }, { scale: [1, 1, 1] })
    S.setSelection([])
    S.addClip(c)
    window.__editor.getState().setSelection([])
    return c.id
  })
  await wait(300)
  await snap('video')
  const vf = await addFx(v, 'gaussBlur')
  await setFx(v, 'gaussBlur', vf, { amount: 25 })
  await snap('video-blur')
  const vd = await diff('video', 'video-blur')
  ok(vd.max > 40, `видео размывается: наибольшее отличие ${vd.max}`)
  p = await pixels(0, [[0, 480], [539, 0], [270, 959]])
  ok(p.every((x) => x[3] === 255), `края видео не прозрачные: ${p.map((x) => x[3])}`)
  await setFx(v, 'gaussBlur', vf, { amount: 0 })
  await setCrop(v, { top: 0.25, left: 0.5 })
  p = await pixels(0, [[400, 239], [400, 241], [269, 500], [271, 500]])
  ok(p[0][3] === 255 && p[0][0] + p[0][1] + p[0][2] === 0, `видео сверху обрезано: ${p[0]}`)
  ok(p[2][0] + p[2][1] + p[2][2] === 0, `и слева: ${p[2]}`)
  ok(p[1][0] + p[1][1] + p[1][2] > 0 || p[3][0] + p[3][1] + p[3][2] > 0, 'остальная часть видна')
}

section('Экспорт и перезагрузка')
{
  await reset([640, 360])
  const img = await imageLayer(splitId)
  await setProp(img, 'cropRight', 0, [[0, 0.8], [40, 0]])
  await setProp(img, 'cropTop', 0.1)
  const fx = await addFx(img, 'dropShadow')
  await setFx(img, 'dropShadow', fx, { color: [0, 1, 0, 1], opacity: 1, distance: 20, softness: 10, direction: 90 })
  const adj = await adjust('Коррекция')
  const g = await addFx(adj, 'gaussBlur')
  await setFx(adj, 'gaussBlur', g, { amount: 8, vignette: 1 })
  await setProp(adj, fxp('gaussBlur', g, 'amount'), 8, [[0, 2], [40, 12]])
  const d = await addFx(adj, 'dim')
  await setFx(adj, 'dim', d, { amount: 0.6, vignette: 1, vSize: 0.9 })
  await select(null)
  await wait(200)
  const frames = [0, 7, 20, 33, 40, 59]
  const r = await ev(async (frames) => {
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
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) cnt++
      out.push({ f, cnt })
    }
    return out
  }, frames)
  ok(r.every((x) => !x.missing), `кадры экспорта перехвачены: ${r.filter((x) => !x.missing).length} из ${frames.length}`)
  ok(r.every((x) => x.cnt === 0), `анимация обрезки и размытия в экспорте совпала с паузой до байта: ${JSON.stringify(r.filter((x) => x.cnt))}`)
  const file = await exportTo(page, 'v2-04-export')
  for (const n of [7, 33]) {
    const a = path.join(OUT, `v2-04-export-${n}.png`)
    const b = path.join(OUT, `v2-04-frame-${n}.png`)
    exportFrame(file, n, a)
    await hookPng(page, n, b)
    const db = psnrOf(a, b)
    ok(db > 36, `кадр ${n} файла против рендера: PSNR ${db.toFixed(1)} дБ`)
  }
  await snap('before-reload', 20)
  const a20 = await ev(() => Array.from(window.__snaps['before-reload']))
  const before = await ev(() => window.__editor.getState().clips.map((c) => [c.id, c.props]))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  await wait(500)
  const after = await ev(() => window.__editor.getState().clips.map((c) => [c.id, c.props]))
  ok(JSON.stringify(before) === JSON.stringify(after), 'после перезагрузки обрезка, эффекты и их ключи те же')
  const b20 = await ev(async () => Array.from((await window.__frame.framePixels(20)).data))
  let cnt = 0
  for (let i = 0; i < a20.length; i++) if (a20[i] !== b20[i]) cnt++
  ok(cnt === 0, `и кадр тот же до байта: ${cnt}`)
  await shot('v2-04-scene')
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length}`)
await app.close()
finish()
