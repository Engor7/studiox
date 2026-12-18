// Цветные и трендовые анимации текста: палитра (один цвет, по очереди, градиент, перелив), свечение, RGB-расслоение,
// перебор знаков, рывки, наклон и перевороты букв с перспективой. Формулы, пиксели кадра по формуле, нейтральность,
// повтор кадра, экспорт против превью, отмена и перезагрузка, библиотека и цвет мышью, команда для нейросети, раскадровки.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const modules = () => ev(async () => { window.T = { ...await import('/src/lib/enterExit.ts'), ...await import('/src/lib/textAnimationPresets.ts'), ...await import('/src/lib/textAnimation.ts') } })
await modules()
const reset = (size = [640, 360]) => ev((size) => {
  const S = window.__editor; window.__playback.pause()
  S.setState({ clips: [], subjects: [], selection: [], rowView: {}, keySelection: new Set(), graphOpen: false, animPreview: null, range: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
  window.__playback.seek(0)
}, size)
const text = (partial = {}, values = {}) => ev(({ partial, values }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newTextClip(P, 0, { text: 'HHHH', fontFamily: 'Arial', fontWeight: 700, uppercase: false, duration: 3, ...partial }, { position: [P.width / 2, P.height / 2, 0], fontSize: 80, lineHeight: 1.3, textColor: [1, 1, 1, 1], ...values })
  S.getState().addClip(c); S.getState().setSelection([c.id]); return c.id
}, { partial, values })
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
/** Своя анимация: позиция статична, канал задан с начала, линейно; все буквы с одним прогрессом. */
const custom = (id, from, text = {}) => ev(({ id, from, text }) => {
  const T = window.T, a = T.makeAnim('text-rise', 30)
  a.from = { ...T.ANIM_NEUTRAL, ...from }; a.via = undefined; a.finish = undefined; a.ease = { kind: 'linear' }
  a.text = { unit: 'char', order: 'start', overlap: 1, clip: false, ...text }
  window.__editor.getState().updateClip(id, { enter: a, exit: null })
}, { id, from, text })
const hash = (f) => ev(async (f) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(f)).data))].join(','), f)
/** Сводка кадра: самый частый цвет непустых пикселей (это заливка внутри букв), число цветных пикселей по признакам. */
const stats = (f) => ev(async (f) => {
  const { data, W, H } = await window.__frame.framePixels(f), hist = new Map()
  let lit = 0, red = 0, cyan = 0, green = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    if (r + g + b < 6) continue
    lit++
    const k = `${r},${g},${b}`; hist.set(k, (hist.get(k) ?? 0) + 1)
    if (r > 150 && g < 90 && b < 140) red++
    if (b > 150 && g > 150 && r < 110) cyan++
    if (g > r + 15 && g > b + 15) green++
  }
  const mode = [...hist].sort((a, b) => b[1] - a[1])[0]?.[0].split(',').map(Number) ?? [0, 0, 0]
  return { lit, red, cyan, green, mode, W, H }
}, f)
const exportFrames = (frames) => ev(async (frames) => {
  const proto = Object.getPrototypeOf(window.__comp), orig = proto.render, got = new Map(), s = window.__editor.getState(), fps = s.project.fps
  proto.render = function (sc) {
    const r = orig.call(this, sc), f = Math.round(sc.time * fps)
    if (this !== window.__comp && frames.includes(f)) { const gl = this.gl, d = new Uint8Array(sc.W * sc.H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d); this.three.resetState(); got.set(f, d) }
    return r
  }
  try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise } finally { proto.render = orig }
  let diff = 0
  for (const f of frames) { const a = got.get(f), b = (await window.__frame.framePixels(f)).data; if (!a) return { got: got.size, diff: -1 }; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++ }
  return { got: got.size, diff }
}, frames)

section('Библиотека: новые разделы и пресеты')
const lib = await ev(() => ({ presets: window.T.TEXT_ANIM_PRESETS.map((p) => ({ id: p.id, name: p.name, group: p.textGroup, text: p.text })), groups: window.T.TEXT_ANIM_GROUPS.map((g) => g.id) }))
const byGroup = (g) => lib.presets.filter((p) => p.group === g).length
ok(lib.presets.length === 65 && new Set(lib.presets.map((p) => p.id)).size === 65 && new Set(lib.presets.map((p) => p.name)).size === 65, `65 текстовых анимаций с разными id и названиями: ${lib.presets.length}`)
ok(lib.groups.join() === 'type,hand,soft,spring,curtain,accent,color,glitch,flip' && byGroup('color') === 12 && byGroup('glitch') === 6 && byGroup('flip') === 8, `девять разделов, «Цвет» 12, «Глитч» 6, «Объём» 8: ${lib.groups.join()} ${byGroup('color')}/${byGroup('glitch')}/${byGroup('flip')}`)
ok(lib.presets.filter((p) => p.text.colors).every((p) => p.text.colors.every((c) => /^#[0-9a-f]{6}$/.test(c)) && p.text.colors.length <= 5 && p.text.colorMode), 'палитры пресетов — 1–5 цветов «#rrggbb» и режим')
const ends = await ev(() => {
  const T = window.T, bad = []
  for (const p of T.TEXT_ANIM_PRESETS) {
    const a = T.makeAnim(p.id, 30)
    for (let i = 0; i < 7; i++) for (const q of [0, 0.1, 0.45, 0.68, 0.9, 1]) {
      const v = T.textUnitPose(a, q, i, 7, 'fixed')
      if (Object.values(v).some((x) => !Number.isFinite(x))) bad.push(p.id)
      if (q === 1 && Object.keys(T.ANIM_NEUTRAL).some((k) => Math.abs(v[k] - T.ANIM_NEUTRAL[k]) > 1e-9)) bad.push(`${p.id}:end`)
      if (v.tint < 0 || v.tint > 1 || v.scramble < 0 || v.scramble > 1 || v.glow < 0 || v.split < 0) bad.push(`${p.id}:range`)
    }
  }
  return bad
})
ok(ends.length === 0, `все позы конечны, каналы в своих пределах и в конце точно нейтральны: ${JSON.stringify(ends)}`)

section('Формулы: палитра, порядок «С краёв», перебор знаков')
const math = await ev(() => {
  const T = window.T, rgb = (c) => c.map((v) => Math.round(v)).join(',')
  const g = { colors: ['#ff0000', '#00ff00', '#0000ff'], colorMode: 'gradient' }, f = { ...g, colorMode: 'flow' }
  const flow = [0, 0.13, 0.5, 0.87].map((x) => [rgb(T.textPaletteAt(f, 0, x, 0.3)), rgb(T.textPaletteAt(f, 0, x, 1.3)), rgb(T.textPaletteAt(f, 0, x, -0.7))])
  // Перелив замкнут: значение на круге без скачка в точке стыка
  const seam = Math.max(...[0, 1, 2].map((k) => Math.abs(T.textPaletteAt(f, 0, 0, 1e-6)[k] - T.textPaletteAt(f, 0, 0, -1e-6)[k])))
  return {
    solid: rgb(T.textPaletteAt({ colors: ['#123456', '#ffffff'], colorMode: 'solid' }, 3, 0.7, 0.2)),
    units: [0, 1, 2, 3, 4].map((i) => rgb(T.textPaletteAt({ ...g, colorMode: 'units' }, i, 0, 0))),
    grad: [0, 0.25, 0.5, 1].map((x) => rgb(T.textPaletteAt(g, 0, x, 0))),
    flowSame: flow.every(([a, b, c]) => a === b && b === c), seam,
    edges: T.textRanks(5, 'edges', 'x').join(), center: T.textRanks(5, 'center', 'x').join(),
    s0: T.scrambleText('Привет, MIR 42', 0, 'a', 3), s1: T.scrambleText('Привет, MIR 42', 1, 'a', 3), s1b: T.scrambleText('Привет, MIR 42', 1, 'a', 3), s2: T.scrambleText('Привет, MIR 42', 1, 'a', 4),
    half: Array.from({ length: 200 }, (_, k) => T.scrambleText('ABCDEFGHIJ', 0.5, `h${k}`, 0)).join('').split('').filter((c, i) => c !== 'ABCDEFGHIJ'[i % 10]).length / 2000,
  }
})
ok(math.solid === '18,52,86', `один цвет — первый из палитры: ${math.solid}`)
ok(math.units.join('|') === '255,0,0|0,255,0|0,0,255|255,0,0|0,255,0', `по очереди — индекс по кругу: ${math.units.join('|')}`)
ok(math.grad.join('|') === '255,0,0|128,128,0|0,255,0|0,0,255', `градиент — линейно между соседними цветами: ${math.grad.join('|')}`)
ok(math.flowSame && math.seam < 1e-3, `перелив периодичен по фазе (сдвиг на круг даёт тот же цвет) и замкнут без скачка: ${math.seam}`)
ok(math.edges === '0,2,4,3,1' && math.center === '3,1,0,2,4', `«С краёв» — от крайних к середине, при равном расстоянии левая первой (у «Из центра» наоборот): ${math.edges} / ${math.center}`)
ok(math.s0 === 'Привет, MIR 42' && math.s1 === math.s1b && math.s1 !== math.s2 && [...math.s1].length === 14, `перебор: 0 — исходный текст, тот же шаг — те же знаки, следующий — другие: «${math.s1}» / «${math.s2}»`)
ok([...math.s1].every((c, i) => !/\s/.test('Привет, MIR 42'[i]) || c === 'Привет, MIR 42'[i]) && [...math.s1].filter((c, i) => c !== 'Привет, MIR 42'[i]).length >= 10, 'пробелы на месте, остальные знаки заменены')
ok(Math.abs(math.half - 0.5) < 0.04, `при доле 50% случайны около половины знаков: ${math.half.toFixed(3)} (2000 знаков, σ ≈ 0,011)`)

section('Цвет в кадре по формуле')
await reset()
let id = await text()
await ev((id) => window.__editor.getState().updateClip(id, { enter: null, exit: null }), id)
const plain = await stats(0), plainHash = await hash(0)
ok(plain.mode.join() === '255,255,255', `без анимации заливка белая: ${plain.mode}`)
await custom(id, { tint: 1 }, { colors: ['#ff0000'], colorMode: 'solid' })
const t0 = await stats(0), t15 = await stats(15)
ok(t0.mode.join() === '255,0,0', `доля цвета 1 — буквы целиком в цвете палитры: ${t0.mode}`)
ok(t15.mode[0] === 255 && Math.abs(t15.mode[1] - 127.5) <= 1 && Math.abs(t15.mode[2] - 127.5) <= 1, `на середине — белый пополам с красным, (255, 127.5, 127.5) ±1 уровень округления: ${t15.mode}`)
await custom(id, { tint: 0.02 }, { colors: ['#ff0000'], colorMode: 'solid' })
const tiny = await stats(0)
ok(Math.abs(tiny.mode[1] - 249.9) <= 1 && tiny.mode[0] === 255, `доля 2% не съедается коротким путём: зелёный 255·0,98 = 249,9 ±1: ${tiny.mode}`)
await custom(id, {}, { colors: ['#ff0000'], colorMode: 'solid' })
ok(await hash(0) === plainHash, 'палитра без доли цвета не меняет кадр до байта')
await custom(id, { tint: 1 }, { colors: ['#ff0000', '#0000ff'], colorMode: 'gradient' })
const grad = await ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0), cols = []
  let bad = 0, n = 0
  for (let x = 0; x < W; x++) {
    let sum = 0, cnt = 0
    for (let y = 0; y < H; y++) {
      const i = ((H - 1 - y) * W + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2]
      // Только внутренность букв: у краевых пикселей сглаживание смешивает цвет с чёрным фоном
      const inner = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => { const j = ((H - 1 - y - dy) * W + x + dx) * 4; return data[j] + data[j + 2] >= 254 })
      if (r + b < 250 || !inner) continue
      n++
      // Сумма двух каналов: у каждого округление растра холста и дизеринг вывода по ±1 уровню, у суммы — до ±3
      if (Math.abs(r + b - 255) > 3 || g > 1) bad++
      sum += r; cnt++
    }
    if (cnt > 5) cols.push(sum / cnt)
  }
  const down = cols.slice(1).filter((v, i) => v > cols[i] + 2).length
  return { bad, n, first: cols[0], last: cols.at(-1), down, cols: cols.length }
})
ok(grad.n > 1000 && grad.bad === 0, `градиент: внутри букв красный + синий = 255 ±3 (дизеринг двух каналов), зелёного нет (${grad.n} пикс., отклонений ${grad.bad})`)
ok(grad.first > 230 && grad.last < 25 && grad.down === 0, `слева красный, справа синий, красный убывает без возвратов: ${grad.first?.toFixed(0)} → ${grad.last?.toFixed(0)}, ростов ${grad.down}`)
await custom(id, { tint: 1 }, { colors: ['#ff0000', '#00ff00'], colorMode: 'units' })
const units = await ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0), y = Math.round(H / 2), seen = []
  for (let x = 0; x < W; x++) {
    const i = ((H - 1 - y) * W + x) * 4, c = data[i] > 250 && data[i + 1] < 5 ? 'R' : data[i + 1] > 250 && data[i] < 5 ? 'G' : ''
    if (c && seen.at(-1) !== c) seen.push(c)
  }
  return seen.join('')
})
ok(units === 'RGRG', `по очереди: четыре буквы красная, зелёная, красная, зелёная: ${units}`)

section('Свечение, расслоение, перебор знаков')
await custom(id, { glow: 0.5 }, { colors: ['#00ff00'], colorMode: 'solid' })
const glow = await stats(0)
ok(glow.green > 3000 && glow.lit > plain.lit * 1.5, `свечение цвета палитры вокруг букв: ${glow.green} зелёных пикс. вне белых букв, всего ${glow.lit} против ${plain.lit}`)
await custom(id, { glow: 0.5 })
const glowWhite = await stats(0)
ok(glowWhite.green === 0 && glowWhite.lit > plain.lit * 1.5, `без палитры свечение цвета букв: зелёных ${glowWhite.green}, всего ${glowWhite.lit}`)
await custom(id, { split: 0.1 })
const split = await stats(0)
ok(plain.red === 0 && plain.cyan === 0 && split.red > 300 && split.cyan > 300, `расслоение: красный слева и бирюзовый справа от букв: ${split.red} / ${split.cyan}`)
await custom(id, { scramble: 1 })
const sc0 = await hash(0)
await ev(() => window.__playback.seek(1.5)); await ev(() => window.__playback.seek(0))
ok(sc0 !== plainHash && sc0 === await hash(0), 'перебор знаков: кадр 0 другой, чем у обычного текста, и тот же после прыжка')
ok(await hash(10) !== await hash(14), 'перебор знаков меняется со временем')
await custom(id, { jitter: 0.5 })
ok(await hash(4) !== await hash(8) && await hash(4) === await hash(4), 'рывки детерминированы и меняются шагами')

section('Перевороты с перспективой и наклон')
await reset([640, 360])
id = await text({ text: 'H' }, { fontSize: 160 })
const shapeOf = () => ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0), rows = []
  for (let y = 0; y < H; y++) {
    let x0 = -1, x1 = -1
    for (let x = 0; x < W; x++) { const i = ((H - 1 - y) * W + x) * 4; if (data[i] > 128) { if (x0 < 0) x0 = x; x1 = x } }
    if (x0 >= 0) rows.push({ y, w: x1 - x0 + 1, x0, x1 })
  }
  return { top: rows[2], bottom: rows.at(-3), mid: rows[rows.length >> 1], height: rows.length }
})
await ev((id) => window.__editor.getState().updateClip(id, { enter: null }), id)
const flat = await shapeOf()
await custom(id, { rotateX: 60 })
const fx = await shapeOf()
// Высота: cos 60° = 0,5 от плоской с поправкой перспективы (ближняя половина длиннее, дальняя короче) — в пределах 0,45–0,62.
ok(fx.height / flat.height > 0.45 && fx.height / flat.height < 0.62, `rotateX 60°: высота ${fx.height} из ${flat.height} (≈ cos 60° с перспективой)`)
ok(fx.bottom.w > fx.top.w * 1.15, `низ ближе к зрителю и шире верха — трапеция, а не сплющивание: ${fx.top.w} → ${fx.bottom.w}`)
await custom(id, { rotateX: -60 })
const fxn = await shapeOf()
ok(fxn.top.w > fxn.bottom.w * 1.15, `при −60° шире верх: ${fxn.top.w} / ${fxn.bottom.w}`)
await custom(id, { rotateY: 60 })
const fy = await shapeOf()
// По середине высоты видны обе ножки: ширина — cos 60° от плоской; перспектива удлиняет ближнюю половину и укорачивает дальнюю, сумма растёт на доли процента.
ok(Math.abs(fy.mid.w / flat.mid.w - 0.5) < 0.06, `rotateY 60°: ширина по середине ≈ половина плоской: ${fy.mid.w} из ${flat.mid.w}`)
ok(fy.mid.x0 > flat.mid.x0 && fy.height > flat.height, `ближний к зрителю левый край выше плоской буквы: высота ${fy.height} против ${flat.height}`)
await custom(id, { rotateX: 60 })
const seams = await ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0), v = []
  // Середина левой ножки H по всем строкам, кроме трёх крайних сверху и снизу (сглаживание края)
  for (let y = 0; y < H; y++) {
    let x0 = -1
    for (let x = 0; x < W; x++) { const i = ((H - 1 - y) * W + x) * 4; if (data[i] > 128) { x0 = x; break } }
    if (x0 >= 0) v.push(data[((H - 1 - y) * W + x0 + 6) * 4])
  }
  const inner = v.slice(3, -3), mid = [...inner].sort((a, b) => a - b)[inner.length >> 1]
  return { mid, dev: Math.max(...inner.map((x) => Math.abs(x - mid))), rows: inner.length }
})
ok(Math.abs(seams.mid - 255 * (1 - 0.45 * Math.sin(Math.PI / 3))) <= 2 && seams.dev <= 2, `заливка повёрнутой на 60° буквы ровная, без швов: ${seams.mid} = 255·(1 − 0,45·sin 60°) = 155,6 ±2, разброс ${seams.dev} по ${seams.rows} строкам`)
await custom(id, { skew: 30 })
const sk = await shapeOf()
ok(sk.top.x0 - sk.bottom.x0 > 40 && Math.abs(sk.height - flat.height) <= 2, `наклон 30°: верх сдвинут вправо на ${sk.top.x0 - sk.bottom.x0} px, высота та же`)

section('Нейтральность и экспорт')
await reset()
id = await text({ text: 'ЯРКИЕ ИДЕИ' }, { fontSize: 60 })
await ev((id) => window.__editor.getState().updateClip(id, { enter: null, exit: null }), id)
const base30 = await hash(30)
const neutral = await ev(async ({ id, list }) => {
  const S = window.__editor, T = window.T, c = S.getState().clips.find((c) => c.id === id), bad = []
  const h = async (f) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(f)).data))].join(',')
  for (const p of list) { S.setState({ clips: [{ ...c, enter: T.makeAnim(p, 30), exit: T.makeAnim(p, 30) }] }); bad.push([p, await h(30)]) }
  S.setState({ clips: [c] })
  return bad
}, { id, list: lib.presets.slice(30).map((p) => p.id) })
ok(neutral.every(([, h]) => h === base30), `после появления все ${neutral.length} анимаций после первых тридцати равны обычному тексту до байта: ${neutral.filter(([, h]) => h !== base30).map(([p]) => p)}`)
for (const p of ['text-neon', 'text-tumble', 'text-glitch']) {
  await ev(({ id, p }) => window.__animations.applyAnimation(id, 'enter', p, 30), { id, p })
  await ev(({ id }) => window.__animations.applyAnimation(id, 'exit', 'text-flow', 30), { id })
  const ex = await exportFrames([3, 8, 14, 20, 70, 80])
  ok(ex.got === 6 && ex.diff === 0, `${p}: шесть кадров настоящего экспорта (с переливом на исчезновении) равны превью до байта`)
}

section('Библиотека и цвет мышью')
await reset([1080, 1080])
id = await text({ text: 'ЯРКИЕ\nИДЕИ' }, { fontSize: 150 })
await ev(() => window.__playback.seek(0.25))
await page.locator('[data-side-tab="anim"]').click()
const card = page.locator('[data-animation=enter]')
await card.scrollIntoViewIfNeeded()
await card.locator('[data-anim-library-open]').click()
ok(await page.locator('[data-anim-library-scope=text] [data-anim-preset]').count() === 65 && await page.locator('[data-anim-library-section]').count() === 9, 'в библиотеке 65 карточек в девяти разделах')
for (const [g, n] of [['color', 12], ['glitch', 6], ['flip', 8]]) {
  await page.locator(`[data-anim-category=${g}]`).click()
  const tiles = page.locator('[data-anim-library] [data-anim-preset]')
  ok(await tiles.count() === n, `раздел ${g}: ${n} карточек`)
  // Наведение проигрывает миниатюру и показывает анимацию на холсте
  await tiles.nth(1).hover(); await page.waitForTimeout(650)
  await shot(`v3-text-color-library-${g}`)
}
ok(await ev(() => !!window.__editor.getState().animPreview), 'наведение показывает анимацию на холсте')
await page.locator('[data-anim-category=color]').click()
await page.locator('[data-anim-library] [data-anim-preset=text-neon]').click()
await page.mouse.move(700, 80)
let c = await clip(id)
ok(c.enter.preset === 'text-neon' && c.enter.text.colors.join() === '#ff3cf2' && c.enter.text.colorMode === 'solid', 'клик применяет «Неон» с его цветом')
await ev(() => window.__history.resetHistory())
await card.locator('[data-text-color-mode]').selectOption('gradient')
c = await clip(id)
ok(c.enter.text.colorMode === 'gradient' && c.enter.text.colors.length === 2, `«Градиент» дополняет палитру до двух цветов: ${c.enter.text.colors}`)
await card.locator('[data-text-palette-add]').click()
c = await clip(id)
ok(c.enter.text.colors.length === 3 && await card.locator('[data-text-palette-color]').count() === 3, 'кнопка «+» добавляет цвет')
await card.locator('[data-text-palette-color="0"] [data-color-trigger]').click()
const input = page.locator('[data-color-popover] [data-color-input]')
await input.fill('#22ccff'); await input.press('Enter')
await page.keyboard.press('Escape')
c = await clip(id)
ok(c.enter.text.colors[0] === '#22ccff', `цвет меняется в окне цвета: ${c.enter.text.colors}`)
await card.scrollIntoViewIfNeeded()
await shot('v3-text-color-card')
await ev(() => document.activeElement?.blur())
for (let i = 0; i < 3; i++) await page.keyboard.press('Meta+KeyZ')
c = await clip(id)
ok(c.enter.text.colorMode === 'solid' && c.enter.text.colors.join() === '#ff3cf2', `три шага отмены возвращают «Неон» как был: ${c.enter.text.colorMode} ${c.enter.text.colors}`)
await card.locator('[data-text-color-mode]').selectOption('none')
c = await clip(id)
ok(!c.enter.text.colors && await card.locator('[data-text-palette]').count() === 0, '«Нет» убирает палитру')
await card.locator('[data-text-color-mode]').selectOption('flow')
c = await clip(id)
ok(c.enter.text.colorMode === 'flow' && c.enter.text.colors.length === 3, 'палитра включается снова')
await ev(() => window.__playback.seek(0.3))
const before = await hash(9), saved = JSON.stringify(c.enter)
await ev(() => window.__persist.flush()); await page.reload(); await page.waitForFunction(() => !!window.__editor && !!window.__frame); await modules()
c = await clip(id)
ok(JSON.stringify(c.enter) === saved && await hash(9) === before, 'перезагрузка сохраняет палитру, режим и кадр до байта')

section('Команда для нейросети')
const cmd = await ev(async (id) => {
  const C = window.__commands, out = {}
  await C.runCommand('clip_animate', { id, edge: 'enter', preset: 'text-rise', duration: 0.8, colors: ['#ff8800', '#00ff88'], colorMode: 'units' })
  const a = window.__editor.getState().clips.find((c) => c.id === id).enter
  out.colors = a.text.colors; out.mode = a.text.colorMode; out.tint = a.from.tint
  try { await C.runCommand('clip_animate', { id, edge: 'enter', preset: 'fade', colors: ['#ff0000'] }) } catch (e) { out.err = String(e.message ?? e) }
  const cat = await C.runCommand('catalog', { what: 'animations' })
  out.catalog = ['text-neon', 'text-decode', 'text-flip'].every((p) => cat.some((x) => x.id === p && x.only === 'text'))
  return out
}, id)
ok(cmd.colors?.join() === '#ff8800,#00ff88' && cmd.mode === 'units' && cmd.tint === 1, `clip_animate кладёт свои цвета; у пресета без цвета буквы начинают в цвете: ${JSON.stringify(cmd)}`)
ok(/только у текстовых/.test(cmd.err ?? ''), `цвета у нетекстовой анимации — понятная ошибка: ${cmd.err}`)
ok(cmd.catalog, 'новые пресеты видны модели в catalog animations')

section('Раскадровки глазами')
await reset([960, 360])
id = await text({ text: 'ЯРКИЕ ИДЕИ', fontFamily: 'Inter', fontWeight: 800, uppercase: true }, { fontSize: 110 })
for (const g of ['color', 'glitch', 'flip', 'soft']) {
  const list = lib.presets.slice(30).filter((p) => p.group === g).map((p) => p.id)
  await ev(async ({ id, list }) => {
    const S = window.__editor, T = window.T, c = S.getState().clips.find((c) => c.id === id), frames = [5, 10, 15, 20], tiles = []
    for (const p of list) { S.setState({ clips: [{ ...c, enter: T.makeAnim(p, 30), exit: null }] }); for (const f of frames) tiles.push({ p, f, png: await window.__frame.framePng(f) }) }
    S.setState({ clips: [c] })
    const cv = document.createElement('canvas'), tw = 370, th = 139
    cv.width = 1512; cv.height = Math.ceil(tiles.length / 4) * (th + 16) + 8
    Object.assign(cv.style, { position: 'fixed', left: 0, top: 0, zIndex: 9999 }); cv.id = 'sheet'
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#222'; ctx.fillRect(0, 0, cv.width, cv.height)
    for (const [i, t] of tiles.entries()) {
      const img = new Image(); img.src = `data:image/png;base64,${t.png}`; await img.decode()
      const x = 4 + (i % 4) * (tw + 6), y = 4 + Math.floor(i / 4) * (th + 16)
      ctx.drawImage(img, x, y + 12, tw, th); ctx.fillStyle = '#ccc'; ctx.font = '11px sans-serif'; ctx.fillText(`${t.p} · кадр ${t.f}`, x, y + 10)
    }
    document.body.append(cv)
  }, { id, list })
  await shot(`v3-text-color-sheet-${g}`)
  await ev(() => document.getElementById('sheet').remove())
}

ok(errors.length === 0, `нет ошибок в консоли: ${errors.slice(0, 3)}`)
await app.close()
finish()
