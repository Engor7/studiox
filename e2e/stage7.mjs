// Этап 7: размытие в движении. Переключатели, формулы выдержки, нет видимых копий, Hold и края клипа, глубина, эффекты, группа, экспорт, 60 fps.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, log, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const settle = () => page.waitForTimeout(340)

const reset = (size = [1920, 1080], background = '#000000') =>
  ev(({ size, background }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background, motionBlur: true, shutterAngle: 180, trailFrames: 0, trailGain: 1 })
    window.__keys.clearKeyClipboard()
    window.__playback.seek(0)
  }, { size, background })

const shape = (name, vals = {}, extra = {}) =>
  ev(({ name, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name, duration: 6, motionBlur: true, ...extra }, vals))
    return S.getState().selection.at(-1)
  }, { name, vals, extra })
/** Ключи свойства: [[кадр, значение], ...]. */
const keys = (id, path, list) =>
  ev(({ id, path, list }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    list.forEach(([f, v], i) => {
      window.__playback.seek(c.start + f / 30 + 1e-4)
      if (i === 0) window.__keys.toggleAnim(id, path)
      window.__keys.writeProp(id, path, v)
    })
    window.__playback.seek(0)
  }, { id, path, list })
const none = () => ev(() => window.__editor.getState().select(null))
/** Положить слой в новую группу. */
const group = (id) =>
  ev((id) => {
    window.__editor.getState().setSelection([id])
    return window.__groups.groupSelection()
  }, id)
const setBlur = (id, on) => ev(({ id, on }) => window.__editor.getState().updateClip(id, { motionBlur: on }), { id, on })
const project = (p) => ev((p) => window.__editor.getState().setProject(p), p)
const pixel = (n, x, y) =>
  ev(async ({ n, x, y }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const i = ((H - 1 - Math.round(y)) * W + Math.round(x)) * 4
    return [data[i], data[i + 1], data[i + 2], data[i + 3]]
  }, { n, x, y })
/** Строка кадра; rows — среднее по нескольким строкам: шум сдвига сэмплов уходит. */
const row = (n, y, rows = 1, ch = 0) =>
  ev(async ({ n, y, rows, ch }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = new Array(W).fill(0)
    for (let r = 0; r < rows; r++) {
      const base = (H - 1 - (y + r)) * W * 4
      for (let x = 0; x < W; x++) out[x] += data[base + x * 4 + ch] / rows
    }
    return out
  }, { n, y, rows, ch })
const snap = (name, frames) =>
  ev(async ({ name, frames }) => {
    window.__snaps ??= {}
    const out = {}
    for (const n of frames) out[n] = (await window.__frame.framePixels(n)).data.slice()
    window.__snaps[name] = out
  }, { name, frames })
const diff = (name, frames) =>
  ev(async ({ name, frames }) => {
    let cnt = 0
    let max = 0
    for (const n of frames) {
      const a = window.__snaps[name][n]
      const b = (await window.__frame.framePixels(n)).data
      for (let i = 0; i < a.length; i++) {
        const d = Math.abs(a[i] - b[i])
        if (d) cnt++
        if (d > max) max = d
      }
    }
    return { cnt, max }
  }, { name, frames })
/** Где значение пересекает порог. */
const edges = (r, level = 128) => {
  const out = []
  for (let i = 1; i < r.length; i++) if (r[i - 1] < level !== r[i] < level) out.push(i)
  return out
}

// ---------------------------------------------------------------------------------------------
section('Переключатели: у слоя, у группы, на весь проект')
{
  await reset()
  const id = await shape('Едет', { size: [300, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [500, 540, 0] }, { motionBlur: false })
  await keys(id, 'position', [[0, [300, 540, 0]], [30, [1500, 540, 0]]])
  await page.waitForTimeout(150)
  const c = await clip(id)
  ok(c.motionBlur === false, 'по умолчанию выключено')
  const sw = page.locator(`[data-tl-row="t:${c.track}"] button[title^="Размытие в движении — имитирует выдержку затвора"]`)
  ok((await sw.count()) === 1, 'переключатель на строке слоя с подсказкой из задачи')
  await none()
  await page.waitForTimeout(100)
  await snap('off', [15])
  await sw.click()
  await page.waitForTimeout(100)
  ok((await clip(id)).motionBlur === true, 'клик включает')
  await none()
  await page.waitForTimeout(80)
  const d1 = await diff('off', [15])
  ok(d1.cnt > 1000, `движущийся слой смазался: отличий ${d1.cnt}`)
  await shot('700-switch-on')
  // Общий выключатель на панели таймлайна
  const allOn = page.locator('button[title^="Размытие в движении включено во всём проекте"]')
  ok((await allOn.count()) === 1, 'общий выключатель на панели: по умолчанию включён')
  await allOn.click()
  await page.waitForTimeout(100)
  const d2 = await diff('off', [15])
  ok(d2.cnt === 0, `выключен — как без размытия: отличий ${d2.cnt}`)
  await page.locator('button[title^="Размытие в движении выключено во всём проекте"]').click()
  await page.waitForTimeout(80)
  // Настройки проекта: в окне холста, размытие там свёрнуто
  await ev(() => window.__editor.getState().select(null))
  await page.locator('[data-canvas-btn]').click()
  await page.locator('[data-subgroup="Размытие в движении"] button').first().click()
  await page.waitForTimeout(100)
  ok((await page.locator('[data-motion="blur"] [data-numfield]').innerText()) === '50%', 'размытие в процентах: 180° это 50%')
  ok((await page.locator('[data-motion="trail"] [data-numfield]').innerText()) === '0 к', 'след в кадрах')
  await shot('701-project-panel')
  await page.keyboard.press('Escape')
  // На свете и звуке переключателя нет
  await ev(() => window.__nav.addLight('ambient'))
  await page.waitForTimeout(100)
  const lightRow = await ev(() => window.__editor.getState().clips.find((x) => x.kind === 'light').track)
  ok((await page.locator(`[data-tl-row="t:${lightRow}"] button[title^="Размытие в движении"]`).count()) === 0, 'у света переключателя нет')
  // Переключатель — у активного объекта строки: соседа по строке не трогает
  await reset()
  const first = await shape('Первый', { size: [200, 200, 0] }, { motionBlur: false, duration: 2 })
  const second = await ev(({ first }) => {
    const S = window.__editor
    const track = S.getState().clips.find((c) => c.id === first).track
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 3, { name: 'Второй', duration: 2, motionBlur: false }, { size: [200, 200, 0] }), { track })
    return S.getState().selection.at(-1)
  }, { first })
  await page.waitForTimeout(100)
  const trackOf = (await clip(first)).track
  ok((await clip(second)).track === trackOf, 'два объекта на одной строке')
  await page.locator(`[data-tl-row="t:${trackOf}"] button[title^="Размытие в движении"]`).click()
  await page.waitForTimeout(80)
  ok((await clip(second)).motionBlur === true && (await clip(first)).motionBlur === false, 'на строке меняется только активный объект')
  // Копия и разрез сохраняют флаг
  await reset()
  const piece = await shape('Режем', { size: [200, 200, 0] })
  await ev((id) => {
    window.__cuts.splitClip(id, 2)
    window.__cuts.copyClips([id])
    window.__cuts.paste(false, { t: 10, track: 'нет такой' })
  }, piece)
  await page.waitForTimeout(100)
  const parts = await ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'shape').map((c) => c.motionBlur))
  ok(parts.length >= 3 && parts.every(Boolean), `разрез и копия сохраняют размытие: ${parts}`)
  await reset()
  const g = await shape('Внутри', { size: [300, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [500, 540, 0] }, { motionBlur: false })
  await keys(g, 'position', [[0, [300, 540, 0]], [30, [1500, 540, 0]]])
  await ev((g) => {
    const S = window.__editor
    S.getState().setSelection([g])
    window.__groups.groupSelection()
    S.getState().select(null)
  }, g)
  await page.waitForTimeout(100)
  await snap('g0', [15])
  const grp = await ev(() => window.__editor.getState().clips.find((x) => x.kind === 'group').id)
  await setBlur(grp, true)
  await page.waitForTimeout(80)
  ok((await diff('g0', [15])).cnt > 1000, 'на группе включает размытие всему содержимому')
}

// ---------------------------------------------------------------------------------------------
section('Выдержка: длина смаза по формуле')
{
  await reset()
  // 900 пикселей в секунду: 30 за кадр. Прямоугольник 300 шириной, на кадре 15 центр в 960: края 810 и 1110
  const id = await shape('Едет', { size: [300, 400, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(id, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await none()
  await page.waitForTimeout(120)
  /** Идеальное покрытие столбца: доля выдержки, когда он внутри прямоугольника. */
  const ideal = (x, a, b) => {
    // Центр пикселя; сдвиг слоя за выдержку от a до b кадров относительно кадра
    const px = x + 0.5
    const s = (t) => 960 + 30 * t
    const lo = (t) => s(t) - 150
    const hi = (t) => s(t) + 150
    let n = 0
    const N = 400
    for (let i = 0; i < N; i++) {
      const t = a + ((b - a) * (i + 0.5)) / N
      if (px >= lo(t) && px <= hi(t)) n++
    }
    return (255 * n) / N
  }
  const worstAgainst = async (a, b, y = 400) => {
    const r = await row(15, y, 120)
    let worst = 0
    let at = -1
    for (let x = 700; x < 1250; x++) {
      const e = Math.abs(r[x] - ideal(x, a, b))
      if (e > worst) {
        worst = e
        at = x
      }
    }
    return { worst, at, e: edges(r) }
  }
  let w = await worstAgainst(-0.25, 0.25)
  ok(w.worst < 6, `180°, −90°: профиль как у честной выдержки ±¼ кадра: наибольшее отличие ${w.worst.toFixed(1)} уровня на ${w.at}`)
  ok(near(w.e[0], 810, 1) && near(w.e[1], 1110, 1), `центр смаза — там, где слой на этом кадре: края ${w.e}`)
  await shot('702-formula-180')
  // Склон короткого смаза в одной строке, без усреднения: ровный, без шума и ступеней. 15 пикселей на 255 уровней — 17 на пиксель
  const one = await row(15, 500, 1)
  let wobble = 0
  for (let x = 806; x < 815; x++) wobble = Math.max(wobble, Math.abs(one[x + 1] - one[x] - 17))
  ok(wobble <= 3, `склон короткого смаза ровный: шаг отличается от 17 не больше чем на ${wobble} уровня`)
  // В соседних строках он тот же: узора по пикселям нет
  const next = await row(15, 501, 1)
  let across = 0
  for (let x = 800; x < 820; x++) across = Math.max(across, Math.abs(one[x] - next[x]))
  ok(across <= 2, `узора между строками нет: ${across} уровня`)
  await project({ shutterAngle: 360 })
  await page.waitForTimeout(60)
  w = await worstAgainst(-0.5, 0.5)
  ok(w.worst < 6, `360°: выдержка на весь кадр: ${w.worst.toFixed(1)}`)
  await project({ shutterAngle: 720 })
  await page.waitForTimeout(60)
  w = await worstAgainst(-1, 1)
  ok(w.worst < 6, `720°: два кадра: ${w.worst.toFixed(1)}`)
  await project({ shutterAngle: 1440 })
  await page.waitForTimeout(60)
  w = await worstAgainst(-2, 2)
  ok(w.worst < 6, `1440°, предел: четыре кадра: ${w.worst.toFixed(1)}`)
  await project({ shutterAngle: 0 })
  await page.waitForTimeout(60)
  await setBlur(id, false)
  await snap('sharp', [15])
  await setBlur(id, true)
  await page.waitForTimeout(60)
  ok((await diff('sharp', [15])).cnt === 0, 'угол 0° — без размытия')
  await project({ shutterAngle: 180 })
}

// ---------------------------------------------------------------------------------------------
section('Нет видимых копий: быстрое движение и вращение')
{
  await reset()
  // Очень быстро: 300 пикселей за кадр, смаз 150
  const id = await shape('Очень быстро', { size: [300, 400, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(id, 'position', [[0, [-1500, 540, 0]], [30, [7500, 540, 0]]])
  await none()
  await page.waitForTimeout(120)
  const raw = await row(11, 540)
  let maxJump = 0
  for (let i = 1; i < raw.length; i++) maxJump = Math.max(maxJump, Math.abs(raw[i] - raw[i - 1]))
  ok(maxJump <= 9, `смаз 150 пикселей: в одной строке нет ступеней: наибольший скачок ${maxJump} уровней при наклоне 1,7`)
  await shot('703-fast')
  // Тонкие детали на большой скорости: полоски не дают гребёнку
  await reset()
  await ev(() => window.__editor.getState().addText({ text: 'IIIIIIIIIIII', duration: 6, motionBlur: true }, { fontSize: 200, position: [960, 540, 0] }))
  const t = await ev(() => window.__editor.getState().selection.at(-1))
  await keys(t, 'position', [[0, [260, 540, 0]], [30, [1660, 540, 0]]])
  await none()
  await page.waitForTimeout(150)
  await shot('704-thin-text')
  const lines = await row(15, 500, 80)
  let comb = 0
  for (let i = 2; i < lines.length; i++) comb = Math.max(comb, Math.abs(lines[i] - 2 * lines[i - 1] + lines[i - 2]))
  ok(comb < 24, `текст с тонкими штрихами: гребёнки нет: вторая разность ${comb.toFixed(1)}`)
  // Вращение: 720° за секунду — 12° за выдержку
  await reset()
  const bar = await shape('Палка', { size: [800, 60, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(bar, 'rotation', [[0, [0, 0, 0]], [30, [0, 0, 720]]])
  await none()
  await page.waitForTimeout(120)
  await shot('705-rotate')
  // По дуге: значения меняются плавно, без полос от копий
  const arc = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(15)
    const out = []
    for (let a = 0; a < 360; a += 0.25) {
      const x = Math.round(960 + 340 * Math.cos((a * Math.PI) / 180))
      const y = Math.round(540 + 340 * Math.sin((a * Math.PI) / 180))
      out.push(data[((H - 1 - y) * W + x) * 4])
    }
    return out
  })
  let arcJump = 0
  for (let i = 1; i < arc.length; i++) arcJump = Math.max(arcJump, Math.abs(arc[i] - arc[i - 1]))
  ok(arcJump <= 40 && arc.some((v) => v > 20 && v < 235), `вращение: по дуге нет полос от копий: наибольший скачок ${arcJump} уровней`)
  // Очень быстрое вращение: 120° за кадр, смаз 60°: путь кривой, ключей нужно больше
  await reset()
  const fast = await shape('Волчок', { size: [800, 60, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(fast, 'rotation', [[0, [0, 0, 0]], [30, [0, 0, 3600]]])
  await none()
  await page.waitForTimeout(120)
  await shot('706-rotate-fast')
  const plan = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__mb.blurPlan({ clips: s.clips, clip: c, project: s.project, W: 1920, H: 1080, t: 0.5, rect: { x0: -400, y0: -30, x1: 400, y1: 30 } }).keys
  }, fast)
  ok(plan >= 5, `кривой путь: ключей выдержки ${plan}`)
  const arc2 = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(15)
    const out = []
    for (let a = 0; a < 360; a += 0.25) {
      const x = Math.round(960 + 340 * Math.cos((a * Math.PI) / 180))
      const y = Math.round(540 + 340 * Math.sin((a * Math.PI) / 180))
      out.push(data[((H - 1 - y) * W + x) * 4])
    }
    return out
  })
  let bumps = 0
  // Плато и склоны без ряби: сглаженная кривая почти монотонна на каждом склоне
  const sm = arc2.map((_, i) => {
    let s = 0
    for (let j = -6; j <= 6; j++) s += arc2[(i + j + arc2.length) % arc2.length]
    return s / 13
  })
  for (let i = 2; i < sm.length - 2; i++) if (Math.sign(sm[i] - sm[i - 1]) !== Math.sign(sm[i + 1] - sm[i]) && Math.abs(sm[i] - sm[i - 1]) > 1.5) bumps++
  ok(bumps <= 8, `быстрое вращение: без ряби копий: перегибов ${bumps}`)
  // Простой слой: нужно мало ключей
  const easy = await ev(() => {
    const s = window.__editor.getState()
    s.addClip(window.__project.newShapeClip(s.project, 0, { name: 'Прямо', duration: 6, motionBlur: true }))
    const id = window.__editor.getState().selection.at(-1)
    window.__playback.seek(1e-4)
    window.__keys.toggleAnim(id, 'position')
    window.__playback.seek(1 + 1e-4)
    window.__keys.writeProp(id, 'position', [1500, 540, 0])
    const st = window.__editor.getState()
    return window.__mb.blurPlan({ clips: st.clips, clip: st.clips.find((x) => x.id === id), project: st.project, W: 1920, H: 1080, t: 0.5, rect: { x0: -100, y0: -100, x1: 100, y1: 100 } }).keys
  })
  ok(easy === 2, `прямая в плоскости: ключей ${easy}`)
}

// ---------------------------------------------------------------------------------------------
section('Неподвижный лишнего не считает, видео внутри не смазывается')
{
  await reset()
  const still = await shape('Стоит', { size: [400, 300, 0], fill: [0.8, 0.5, 0.3, 1], position: [500, 400, 0], rotation: [0, 20, 10] })
  await none()
  await page.waitForTimeout(100)
  await setBlur(still, false)
  await snap('still', [10, 20])
  await setBlur(still, true)
  await page.waitForTimeout(60)
  ok((await diff('still', [10, 20])).cnt === 0, 'неподвижный слой с включённым размытием: кадр тот же до байта')
  const p = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__mb.blurPlan({ clips: s.clips, clip: c, project: s.project, W: 1920, H: 1080, t: 0.5, rect: { x0: -200, y0: -150, x1: 200, y1: 150 } })
  }, still)
  ok(p === null, 'и никакого плана смаза')
  // Видео стоит: кадры сменяются, а смаза нет
  await reset([1080, 1080])
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  const v = await ev(() => window.__editor.getState().clips[0].id)
  await none()
  await page.waitForTimeout(150)
  await snap('video', [10, 40])
  await setBlur(v, true)
  await page.waitForTimeout(100)
  ok((await diff('video', [10, 40])).cnt === 0, 'видео стоит, кадры внутри меняются: содержимое не смазывается')
  // Видео едет: смазывается движение слоя, а кадр исходника один
  await keys(v, 'position', [[0, [240, 540, 0]], [30, [840, 540, 0]]])
  await none()
  await page.waitForTimeout(150)
  await shot('707-video-moving')
  // Центр слоя на кадре 15 — 540: синяя полоса тестового кадра начинается в 543, в канале B это переход от 0 к 255
  const s = await row(15, 300, 60, 2)
  ok(Math.min(...s.slice(560, 600)) > 200, `движущееся видео видно: синяя полоса ${Math.min(...s.slice(560, 600)).toFixed(0)}`)
  let softV = 0
  for (let i = 513; i < 573; i++) if (s[i] > 25 && s[i] < 230) softV++
  ok(softV >= 6 && softV <= 14, `движение слоя смазывает видео: край полосы ${softV} пикселей при расчётных 10 × 0,8`)
}

// ---------------------------------------------------------------------------------------------
section('Вырез смазывается своим силуэтом')
{
  await reset([1080, 1080], '#3060d0')
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  const v = await ev(async () => {
    const S = window.__editor
    const V = S.getState().clips.find((x) => x.kind === 'video')
    const asset = S.getState().assets[V.assetId]
    S.getState().updateClip(V.id, { motionBlur: true, cutout: { applied: true, matte: { temporal: 0, refine: false, refineRadius: 5, refineDetail: 0.5, refineAmount: 0, black: 0, white: 1, choke: 0, feather: 0, decontaminate: 0 } } })
    const id = 'sub-mb'
    const mw = 135
    const mh = 240
    const px = new Uint8Array(mw * mh)
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) px[y * mw + x] = (x - mw / 2) ** 2 + (y - mh / 2) ** 2 < (mw * 0.4) ** 2 ? 255 : 0
    const packed = await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    window.__masks.register(id, mw, mh)
    for (let f = 0; f < asset.frameCount; f++) window.__masks.set(id, f, 'coarse', packed)
    S.setState({ subjects: [{ id, clipId: V.id, assetId: V.assetId, name: 'Круг', color: '#fff', kind: 'tracked', start: 0, end: asset.frameCount - 1, keyframes: [], anchor: 0, detail: false, edge: 0.5, enabled: true }] })
    return V.id
  })
  await keys(v, 'position', [[0, [240, 540, 0]], [30, [840, 540, 0]]])
  await none()
  await page.waitForTimeout(500)
  await shot('708-cutout-moving')
  // Круг радиусом 243 с центром в 540: левый край в 297. Фон там 208 в канале B, красная полоса видео — 0. Смаз 10 пикселей, порог берёт 77% перехода
  const mid = await row(15, 530, 20, 2)
  let softC = 0
  for (let i = 267; i < 327; i++) if (mid[i] > 25 && mid[i] < 185) softC++
  ok(softC >= 6 && softC <= 11, `край круга смазан: ${softC} пикселей при расчётных 8`)
  // Выше круга кадр видео есть, но маска его убирает: ни прямоугольника, ни его смаза
  const top = await row(15, 100, 1, 2)
  ok(top.every((x) => Math.abs(x - 208) <= 1), 'смаз идёт по силуэту, а не по прямоугольнику')
  await ev(() => window.__editor.setState({ subjects: [] }))
}

// ---------------------------------------------------------------------------------------------
section('Края клипа и ключи удержания')
{
  await reset()
  const id = await shape('Едет', { size: [400, 300, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(id, 'position', [[0, [300, 540, 0]], [180, [1620, 540, 0]]])
  await none()
  await page.waitForTimeout(120)
  // Центр прямоугольника всегда внутри: первый и последний кадры не полупрозрачные
  const first = await pixel(0, 300, 540)
  ok(first[0] === 255, `первый кадр: слой непрозрачный: ${first[0]}`)
  const r0 = await row(0, 400, 120)
  const leftEdge = edges(r0)[0]
  ok(near(leftEdge, 100, 2), `первый кадр: левый край на месте, выдержка не заходит за начало: ${leftEdge}`)
  const lastN = 179
  const pos = 300 + (1320 * lastN) / 180
  const last = await pixel(lastN, Math.round(pos), 540)
  ok(last[0] === 255, `последний кадр: слой непрозрачный: ${last[0]}`)
  await ev((id) => {
    const S = window.__editor
    S.getState().updateClip(id, { start: 2 })
  }, id)
  await page.waitForTimeout(100)
  const before = await pixel(59, 300, 540)
  ok(before[0] === 0, `кадр до начала клипа пустой: ${before[0]}`)
  const firstLate = await pixel(60, 300, 540)
  ok(firstLate[0] === 255, `первый кадр клипа не полупрозрачный: ${firstLate[0]}`)
  // Группа: выдержка не выходит и за её окно
  await reset()
  const inner = await shape('Внутри', { size: [400, 300, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(inner, 'position', [[0, [300, 540, 0]], [180, [1620, 540, 0]]])
  await ev((id) => {
    const S = window.__editor
    S.getState().setSelection([id])
    window.__groups.groupSelection()
    const g = S.getState().selection.at(-1)
    S.getState().updateClip(g, { start: 1, duration: 3, animIn: 30 })
    S.getState().select(null)
  }, inner)
  await page.waitForTimeout(100)
  const gx = 300 + (1320 * 30) / 180
  const atG = await pixel(30, Math.round(gx), 540)
  ok(atG[0] === 255, `первый кадр окна группы не полупрозрачный: ${atG[0]}`)
  // Ключ удержания: скачок не смазывается
  await reset()
  const h = await shape('Скачок', { size: [300, 200, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(h, 'position', [[0, [400, 540, 0]], [15, [1400, 540, 0]]])
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set([c.props.position.keys[0].id]) })
    window.__keys.setKeyType('hold')
    S.setState({ keySelection: new Set(), selection: [] })
  }, h)
  await page.waitForTimeout(100)
  await setBlur(h, false)
  await snap('hold', [14, 15, 16])
  await setBlur(h, true)
  await page.waitForTimeout(80)
  const dh = await diff('hold', [14, 15, 16])
  ok(dh.cnt === 0, `Hold: кадры у скачка те же, что без размытия: отличий ${dh.cnt}`)
  // Hold сразу после движения: движение смазано до скачка, через него — нет
  await reset()
  const hh = await shape('До и после', { size: [300, 200, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(hh, 'position', [[0, [300, 540, 0]], [20, [900, 540, 0]], [21, [1500, 540, 0]], [40, [1600, 540, 0]]])
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set([c.props.position.keys[1].id]) })
    window.__keys.setKeyType('hold')
    S.setState({ keySelection: new Set(), selection: [] })
  }, hh)
  await page.waitForTimeout(100)
  const rr = await row(21, 500, 80)
  ok(rr[1000] === 0 && rr[800] === 0, `смаз не тянется через скачок: между старым и новым местом пусто: ${rr[1000]}, ${rr[800]}`)
  // Группа с ключом удержания: тоже скачок
  await reset()
  const st = await shape('Сцена', { size: [400, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  const holdGroup = await group(st)
  await keys(holdGroup, 'position', [[0, [960, 540, 0]], [15, [300, 300, 200]]])
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set([c.props.position.keys[0].id]) })
    window.__keys.setKeyType('hold')
    S.setState({ keySelection: new Set(), selection: [] })
  }, holdGroup)
  await page.waitForTimeout(100)
  await setBlur(st, false)
  await snap('camhold', [14, 15])
  await setBlur(st, true)
  await page.waitForTimeout(80)
  ok((await diff('camhold', [14, 15])).cnt === 0, 'скачок группы на ключе удержания тоже не смазывается')
  // Непрозрачность интегрируется: стоит на месте, быстро появляется
  await reset()
  const fade = await shape('Появление', { size: [400, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(fade, 'opacity', [[0, 0], [2, 1]])
  await none()
  await page.waitForTimeout(100)
  const f1 = await pixel(1, 960, 540)
  ok(near(f1[0], 128, 1), `непрозрачность по выдержке: среднее на кадре 1: ${f1[0]}`)
  // Шума от сдвига сэмплов нет: площадка ровная
  const flat = await row(1, 500, 1)
  const plateau = flat.slice(800, 1120)
  ok(Math.max(...plateau) - Math.min(...plateau) <= 1, `плавное появление без шума: разброс ${Math.max(...plateau) - Math.min(...plateau)} уровня`)
  // Ключ внутри выдержки: 0 до кадра 10, потом рост: на кадре 10 средняя по второй половине выдержки
  await reset()
  const late = await shape('Ключ внутри', { size: [400, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(late, 'opacity', [[0, 0], [10, 0], [12, 1]])
  await none()
  await page.waitForTimeout(100)
  const f10 = await pixel(10, 960, 540)
  // Выдержка ±¼ кадра: первая половина — ноль, вторая — от 0 до ⅛, в среднем (0 + 1/8) / 2 / 2 = 1/32
  ok(near(f10[0], 8, 2), `ключ внутри выдержки: ${f10[0]} при расчётных 8`)
}

// ---------------------------------------------------------------------------------------------
section('Движение группы и глубина')
{
  await reset()
  // Слой стоит, едет его группа: смазывается
  const st = await shape('Сцена', { size: [500, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [700, 540, 0] })
  const g = await group(st)
  await keys(g, 'position', [[0, [1200, 540, 0]], [30, [200, 540, 0]]])
  await none()
  await page.waitForTimeout(120)
  await shot('710-group-motion')
  const r = await row(15, 480, 60)
  // Группа едет 33,3 пикселя за кадр: смаз ~16,7
  const e = edges(r)
  let softL = 0
  for (let i = e[0] - 30; i < e[0] + 30; i++) if (r[i] > 8 && r[i] < 247) softL++
  ok(softL >= 12 && softL <= 22, `движение группы смазывает слой: край шириной ${softL} пикселей при расчётных 17`)
  // Слой приближается: край расходится, центр резче
  await reset()
  const z = await shape('Едет на нас', { size: [600, 400, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(z, 'position', [[0, [960, 540, 2000]], [30, [960, 540, -1000]]])
  await none()
  await page.waitForTimeout(100)
  await shot('711-toward-camera')
  // На кадре 15 глубина 500: половина ширины 300 × 2667 / (3167 ± 25), смаз края 3,9 пикселя. Центр не двигается
  const zr = await row(15, 540, 1)
  let softZ = 0
  for (let i = 690; i < 725; i++) if (zr[i] > 8 && zr[i] < 247) softZ++
  ok(softZ >= 3 && softZ <= 6, `едет на камеру: край ${softZ} пикселя при расчётных 4`)
  // Масштаб: края расходятся, центр резкий
  await reset()
  const sc = await shape('Растёт', { size: [600, 400, 0], radius: 0, fill: [1, 1, 1, 1], position: [960, 540, 0] })
  await keys(sc, 'scale', [[0, [0.5, 0.5, 1]], [30, [1.5, 1.5, 1]]])
  await none()
  await page.waitForTimeout(100)
  const sr = await row(15, 540, 1)
  // Масштаб 1/30 за кадр, выдержка ±¼ кадра: 1 ± 1/120, левый край 660 ± 2,5
  let softS = 0
  for (let i = 645; i < 675; i++) if (sr[i] > 8 && sr[i] < 247) softS++
  ok(softS >= 3 && softS <= 6, `масштаб смазывает края: ${softS} пикселя при расчётных 5`)
  ok(sr[960] === 255, 'в центре резко')
  // Перекрытие: движущаяся плоскость за неподвижной ближней её не закрывает
  await reset()
  const nearPlane = await shape('Ближняя', { size: [300, 300, 0], radius: 0, fill: [1, 0, 0, 1], position: [960, 540, -300] }, { motionBlur: false })
  const moving = await shape('За ней', { size: [300, 300, 0], radius: 0, fill: [0, 1, 0, 1] })
  await keys(moving, 'position', [[0, [0, 540, 300]], [30, [1920, 540, 300]]])
  await none()
  await page.waitForTimeout(100)
  await shot('712-behind')
  const inFront = await pixel(15, 960, 540)
  ok(inFront[0] > 250 && inFront[1] < 5, `дальняя смазанная не просвечивает сквозь ближнюю: ${inFront.slice(0, 3)}`)
  void nearPlane
  // Движущаяся ближе неподвижной — поверх неё
  await reset()
  await shape('Дальняя', { size: [400, 400, 0], radius: 0, fill: [1, 0, 0, 1], position: [960, 540, 300] }, { motionBlur: false })
  const front = await shape('Перед ней', { size: [200, 200, 0], radius: 0, fill: [0, 1, 0, 1] })
  await keys(front, 'position', [[0, [960, 240, -300]], [30, [960, 840, -300]]])
  await none()
  await page.waitForTimeout(100)
  const onTop = await pixel(15, 960, 540)
  ok(onTop[1] > 250, `ближняя смазанная поверх дальней: ${onTop.slice(0, 3)}`)
  // Равная глубина: порядок стопки
  await reset()
  const low = await shape('Снизу', { size: [300, 300, 0], radius: 0, fill: [1, 0, 0, 1] })
  await keys(low, 'position', [[0, [860, 540, 0]], [30, [1060, 540, 0]]])
  await shape('Сверху', { size: [300, 300, 0], radius: 0, fill: [0, 1, 0, 1], position: [960, 540, 0] }, { motionBlur: false })
  await none()
  await page.waitForTimeout(100)
  const stack = await pixel(15, 960, 540)
  ok(stack[1] > 250 && stack[0] < 5, `одна глубина: смазанный под верхним в стопке: ${stack.slice(0, 3)}`)
  // Наоборот: смазанный сверху стопки — поверх верхнего соседа
  await reset()
  await shape('Снизу', { size: [300, 300, 0], radius: 0, fill: [1, 0, 0, 1], position: [960, 540, 0] }, { motionBlur: false })
  const upper = await shape('Сверху', { size: [300, 300, 0], radius: 0, fill: [0, 1, 0, 1] })
  await keys(upper, 'position', [[0, [860, 540, 0]], [30, [1060, 540, 0]]])
  await none()
  await page.waitForTimeout(100)
  const stackUp = await pixel(15, 960, 540)
  ok(stackUp[1] > 250 && stackUp[0] < 5, `одна глубина: смазанный сверху стопки поверх соседа: ${stackUp.slice(0, 3)}`)
  // Совпавшие наклонные плоскости внутри повёрнутой группы: сравнение глубины не шумит по всей площади
  await reset()
  const bottom = await shape('Снизу', { size: [500, 400, 0], radius: 0, fill: [1, 0, 0, 1], position: [960, 540, 0] })
  await keys(bottom, 'position', [[0, [900, 540, 0]], [30, [1020, 540, 0]]])
  const cover = await shape('Сверху', { size: [800, 600, 0], radius: 0, fill: [0, 1, 0, 1], position: [960, 540, 0] }, { motionBlur: false })
  await ev(({ bottom, cover }) => {
    const S = window.__editor
    S.getState().setSelection([bottom, cover])
    window.__groups.groupSelection()
    const g = S.getState().selection.at(-1)
    window.__keys.writeProp(g, 'rotation', [25, 35, 10])
    S.getState().select(null)
  }, { bottom, cover })
  await page.waitForTimeout(120)
  await shot('715-tilted-equal-depth')
  const red = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(15)
    let n = 0
    for (let y = 340; y < 740; y++) for (let x = 760; x < 1160; x++) if (data[((H - 1 - y) * W + x) * 4] > 3) n++
    return n
  })
  ok(red === 0, `наклонные совпавшие плоскости: нижняя не просвечивает: ${red} пикселей`)
  // Свет: яркость смазанной плоскости та же
  await reset([1080, 1080])
  const lit = await shape('Плашка', { size: [500, 300, 0], radius: 0, fill: [0.8, 0.6, 0.4, 1] })
  await keys(lit, 'position', [[0, [240, 540, 0]], [30, [840, 540, 0]]])
  await ev(() => {
    const s = window.__editor.getState()
    s.addClip(window.__project.newLightClip(s.project, 0, 'directional', { duration: 6, castShadow: false }, { position: [540, 540, -1000], target: [540, 540, 0], intensity: 0.5 }))
    window.__editor.getState().select(null)
  })
  await page.waitForTimeout(120)
  const litP = await pixel(15, 540, 540)
  ok(near(litP[0], 102, 2) && near(litP[1], 77, 2), `освещённая плашка смазана и освещена так же: ${litP.slice(0, 3)}`)
  await shot('714-lit-blurred')
  // С обратной стороны — как обычная плоскость: двусторонняя, свет с камеры её освещает
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 180, 0]), lit)
  await none()
  await page.waitForTimeout(100)
  const litB = await pixel(15, 540, 540)
  ok(near(litB[0], 102, 2) && near(litB[1], 77, 2), `и с обратной стороны: ${litB.slice(0, 3)}`)
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), lit)
  // Непрозрачность не применяется дважды: при запекании её нет
  await ev((id) => window.__keys.writeProp(id, 'opacity', 0.5), lit)
  await none()
  await page.waitForTimeout(100)
  const litO = await pixel(15, 540, 540)
  ok(near(litO[0], 51, 2) && near(litO[1], 38, 2), `освещённая плашка с непрозрачностью 50%: ${litO.slice(0, 3)}`)
  // Тень от смазанной плоскости на месте: отбрасывает по центру выдержки
  await reset([1080, 1080])
  await shape('Стена', { size: [3000, 3000, 0], radius: 0, fill: [0.8, 0.8, 0.8, 1], position: [540, 540, 500] }, { motionBlur: false })
  const caster = await shape('Плашка', { size: [300, 300, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(caster, 'position', [[0, [240, 540, 0]], [30, [840, 540, 0]]])
  await ev(() => {
    const s = window.__editor.getState()
    s.addClip(window.__project.newLightClip(s.project, 0, 'directional', { duration: 6, castShadow: true }, { position: [40, 540, -1000], target: [540, 540, 500], shadowSoft: 2, shadowDensity: 1 }))
    window.__editor.getState().select(null)
  })
  await page.waitForTimeout(120)
  await shot('713-shadow-of-blurred')
  const shadowRow = await row(15, 540, 1)
  ok(shadowRow.some((v) => v < 15), `смазанная плоскость отбрасывает тень: минимум ${Math.min(...shadowRow)}`)
}

// ---------------------------------------------------------------------------------------------
section('Эффекты и группа смазываются вместе со слоем')
{
  await reset([1920, 1080], '#3060d0')
  const id = await shape('С тенью', { size: [300, 300, 0], radius: 0, fill: [1, 1, 1, 1] })
  await keys(id, 'position', [[0, [510, 400, 0]], [30, [1410, 400, 0]]])
  await ev((id) => {
    const x = window.__effects.addEffect(id, 'dropShadow')
    const k = window.__keys
    k.writeProp(id, `fx:dropShadow:${x}.opacity`, 1)
    k.writeProp(id, `fx:dropShadow:${x}.direction`, 180)
    k.writeProp(id, `fx:dropShadow:${x}.distance`, 300)
    k.writeProp(id, `fx:dropShadow:${x}.softness`, 0)
    window.__editor.getState().select(null)
  }, id)
  await page.waitForTimeout(150)
  await shot('720-shadow-blurred')
  // Тень лежит ниже слоя: её края размазаны на те же 15 пикселей (30 за кадр, половина кадра); порог 15..195 из 0..208 берёт 87% перехода
  const sr = await row(15, 680, 40, 2)
  let soft = 0
  for (let i = 760; i < 860; i++) if (sr[i] > 15 && sr[i] < 195) soft++
  ok(soft >= 11 && soft <= 15, `тень смазана вместе со слоем: край ${soft} пикселей при расчётных 13`)
  // Группа: своё движение плюс движение группы
  await reset()
  const a = await shape('А', { size: [200, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [860, 540, 0] }, { motionBlur: false })
  await ev((a) => {
    const S = window.__editor
    S.getState().setSelection([a])
    window.__groups.groupSelection()
    S.getState().updateClip(S.getState().selection.at(-1), { motionBlur: true })
  }, a)
  const g = await ev(() => window.__editor.getState().selection.at(-1))
  const g0 = (await clip(g)).props.position.v
  await keys(g, 'position', [[0, [g0[0] - 450, g0[1], 0]], [30, [g0[0] + 450, g0[1], 0]]])
  await none()
  await page.waitForTimeout(100)
  const gr = await row(15, 500, 80)
  let softG = 0
  for (let i = 600; i < 1200; i++) if (gr[i] > 8 && gr[i] < 247) softG++
  ok(softG >= 25 && softG <= 31, `движение группы смазывает содержимое: два края ${softG} пикселей при расчётных 28`)
  // Группа-картинка: каждый объект смазан внутри неё, и непрозрачность к картинке целиком
  await ev((g) => window.__keys.writeProp(g, 'opacity', 0.5), g)
  await none()
  await page.waitForTimeout(100)
  const iso = await row(15, 500, 80)
  let softI = 0
  for (let i = 600; i < 1200; i++) if (iso[i] > 4 && iso[i] < 124) softI++
  ok(softI >= 25 && softI <= 31, `и в группе-картинке: два края ${softI} пикселей`)
  // Текст, картинка
  await reset()
  await importFile(page, image, 1)
  await ev(() => {
    const S = window.__editor
    const I = S.getState().clips[0].id
    S.getState().updateClip(I, { duration: 6, motionBlur: true })
    const k = window.__keys
    k.writeProp(I, 'scale', [0.5, 0.5, 1])
    window.__playback.seek(1e-4)
    k.toggleAnim(I, 'position')
    k.writeProp(I, 'position', [300, 300, 0])
    window.__playback.seek(1 + 1e-4)
    k.writeProp(I, 'position', [1600, 300, 0])
    window.__playback.seek(0)
    S.getState().addText({ text: 'ТЕКСТ', duration: 6, motionBlur: true }, { fontSize: 180, position: [300, 800, 0] })
    const T = S.getState().selection.at(-1)
    window.__playback.seek(1e-4)
    k.toggleAnim(T, 'position')
    window.__playback.seek(1 + 1e-4)
    k.writeProp(T, 'position', [1600, 800, 0])
    S.getState().select(null)
    window.__playback.seek(0.5 + 1e-4)
  })
  await page.waitForTimeout(200)
  await shot('721-image-text')
  // Картинка: 1300 пикселей за 30 кадров, смаз 21,7; край между нулём и почти постоянным цветом
  const imRow = await row(15, 300, 40)
  const imEdge = edges(imRow, 40)[0]
  const imTop = imRow[imEdge + 60]
  let softIm = 0
  for (let i = imEdge - 40; i < imEdge + 40; i++) if (imRow[i] > imTop * 0.1 && imRow[i] < imTop * 0.9) softIm++
  ok(softIm >= 14 && softIm <= 21, `картинка смазана: край ${softIm} пикселей при расчётных 17`)
  // Текст: те же 21,7 пикселя. Переходных пикселей заметно больше, чем у резкого
  const partial = (r) => r.filter((v) => v > 12 && v < 243).length
  const txBlur = partial(await row(15, 780, 1))
  await ev(() => {
    for (const c of window.__editor.getState().clips) window.__editor.getState().updateClip(c.id, { motionBlur: false })
  })
  await page.waitForTimeout(80)
  const txSharp = partial(await row(15, 780, 1))
  ok(txBlur > txSharp + 40, `текст смазан: переходных пикселей ${txBlur} против ${txSharp} у резкого`)
}

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  section(`Пауза, повтор и экспорт совпадают: ${label}`)
  await reset([W, H], '#20242c')
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(({ W, H }) => {
    const S = window.__editor
    const P = window.__project
    const k = window.__keys
    const V = S.getState().clips[0].id
    S.getState().updateClip(V, { motionBlur: true })
    k.writeProp(V, 'scale', [0.5, 0.5, 1])
    window.__playback.seek(1e-4)
    k.toggleAnim(V, 'position')
    k.writeProp(V, 'position', [W * 0.2, H / 2, 300])
    window.__playback.seek(5.9)
    k.writeProp(V, 'position', [W * 0.8, H / 2, -300])
    window.__playback.seek(0)
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 6, motionBlur: true }, { size: [W * 0.3, H * 0.15, 0], fill: [1, 0.4, 0.3, 1], position: [W * 0.5, H * 0.25, 0] }))
    const a = S.getState().selection.at(-1)
    const x = window.__effects.addEffect(a, 'dropShadow')
    k.writeProp(a, `fx:dropShadow:${x}.distance`, 40)
    window.__playback.seek(1e-4)
    k.toggleAnim(a, 'rotation')
    window.__playback.seek(5.9)
    k.writeProp(a, 'rotation', [0, 0, 1800])
    window.__playback.seek(0)
    S.getState().addText({ text: 'ПОЛЁТ', duration: 6, motionBlur: true }, { position: [W / 2, H * 0.75, 0] })
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'ambient', { duration: 6 }, { intensity: 1 }))
    // Движется вся сцена: все плоскости в одной группе
    S.getState().setSelection(S.getState().clips.filter((c) => c.kind !== 'light').map((c) => c.id))
    const g = window.__groups.groupSelection()
    const p0 = window.__anim.vecAt(S.getState().clips.find((c) => c.id === g), 'position', 0, 30)
    const m = Math.max(W, H) * (50 / 36)
    window.__playback.seek(1e-4)
    k.toggleAnim(g, 'position')
    k.writeProp(g, 'position', [p0[0] + 300, p0[1], p0[2]])
    window.__playback.seek(5.9)
    k.writeProp(g, 'position', [p0[0] - 300, p0[1] - 100, p0[2] + m * 0.2])
    S.getState().select(null)
    window.__playback.seek(2 + 1e-4)
  }, { W, H })
  await page.waitForTimeout(700)
  await shot(`730-export-${label}`)
  // Два рендера одного кадра — один и тот же результат до байта
  await snap('rep', [30, 90])
  const rep = await diff('rep', [30, 90])
  ok(rep.cnt === 0, `кадр на паузе повторяется до байта: отличий ${rep.cnt}`)
  const file = await exportTo(page, `stage7-${label}`)
  const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',')
  ok(Number(info[0]) === W && Number(info[1]) === H, `размер файла: ${info[0]}×${info[1]}`)
  let worst = Infinity
  let at = -1
  for (const n of [0, 30, 66, 90, 120, 149]) {
    const a = path.join(OUT, 'tmp-hook.png')
    const b = path.join(OUT, 'tmp-exp.png')
    await hookPng(page, n, a)
    exportFrame(file, n, b)
    const p = psnrOf(a, b)
    if (p < worst) {
      worst = p
      at = n
    }
  }
  ok(worst >= 34, `пауза = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
  // Общий выключатель и в экспорте
  await project({ motionBlur: false })
  await page.waitForTimeout(80)
  const off = await exportTo(page, `stage7-off-${label}`)
  const aOff = path.join(OUT, 'tmp-hook.png')
  const bOff = path.join(OUT, 'tmp-exp.png')
  await hookPng(page, 90, aOff)
  exportFrame(off, 90, bOff)
  ok(psnrOf(aOff, bOff) >= 34, 'выключено в проекте — и в экспорте без размытия')
  const blurred = path.join(OUT, 'tmp-exp2.png')
  exportFrame(file, 90, blurred)
  ok(psnrOf(blurred, bOff) < 60, 'а файл с размытием от него отличается')
  await project({ motionBlur: true })
}

/** Экспорт с подсмотром: кадры прямо с холста экспорта, до кодирования, и они же через рендер на паузе. */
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

section('Пауза и экспорт совпадают до кодирования')
{
  await reset([1280, 720], '#20242c')
  await importFile(page, image, 1)
  await ev(() => {
    const S = window.__editor
    const P = window.__project
    const k = window.__keys
    const I = S.getState().clips[0].id
    S.getState().updateClip(I, { duration: 6, motionBlur: true })
    k.writeProp(I, 'scale', [0.4, 0.4, 1])
    window.__playback.seek(1e-4)
    k.toggleAnim(I, 'position')
    k.writeProp(I, 'position', [200, 200, 200])
    window.__playback.seek(5.9)
    k.writeProp(I, 'position', [1100, 300, -200])
    window.__playback.seek(0)
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 6, motionBlur: true }, { size: [300, 160, 0], fill: [1, 0.4, 0.3, 1], position: [640, 200, 0] }))
    const a = S.getState().selection.at(-1)
    const x = window.__effects.addEffect(a, 'dropShadow')
    k.writeProp(a, `fx:dropShadow:${x}.distance`, 30)
    window.__playback.seek(1e-4)
    k.toggleAnim(a, 'rotation')
    window.__playback.seek(5.9)
    k.writeProp(a, 'rotation', [0, 0, 1800])
    window.__playback.seek(0)
    S.getState().addText({ text: 'ПОЛЁТ', duration: 6, motionBlur: true }, { fontSize: 120, position: [640, 540, 0] })
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'directional', { duration: 6, castShadow: true }, { position: [100, 100, -900], target: [640, 360, 0], intensity: 0.8 }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'ambient', { duration: 6 }, { intensity: 0.4 }))
    // Движется вся сцена: все плоскости в одной группе
    S.getState().setSelection(S.getState().clips.filter((c) => c.kind !== 'light').map((c) => c.id))
    const g = window.__groups.groupSelection()
    const p0 = window.__anim.vecAt(S.getState().clips.find((c) => c.id === g), 'position', 0, 30)
    window.__playback.seek(1e-4)
    k.toggleAnim(g, 'position')
    k.writeProp(g, 'position', [p0[0] + 300, p0[1], p0[2]])
    window.__playback.seek(5.9)
    k.writeProp(g, 'position', [p0[0] - 300, p0[1] - 100, p0[2] + 278])
    S.getState().select(null)
    window.__playback.seek(2 + 1e-4)
  })
  await page.waitForTimeout(300)
  const dp = await exportVsPause([0, 30, 77, 149])
  ok(dp.got === 4 && dp.cnt === 0, `свет, тень, эффект, текст, картинка, движение сцены: кадров ${dp.got}, отличий ${dp.cnt}, наибольшее ${dp.max}`)
  // Видео: кадр приходит другим путём (VideoSample против <video>), допуск на декодирование
  await reset([1080, 1080], '#20242c')
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(() => {
    const S = window.__editor
    const k = window.__keys
    const V = S.getState().clips[0].id
    S.getState().updateClip(V, { motionBlur: true })
    window.__playback.seek(1e-4)
    k.toggleAnim(V, 'position')
    k.writeProp(V, 'position', [240, 540, 0])
    window.__playback.seek(5.9)
    k.writeProp(V, 'position', [840, 540, 0])
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(300)
  const dv = await exportVsPause([0, 45, 149])
  ok(dv.got === 3 && dv.max <= 3, `видео со смазом: кадров ${dv.got}, наибольшее отличие ${dv.max} уровня`)
}

section('Плавное воспроизведение: 60 fps с размытием на нескольких слоях')
{
  await reset([1080, 1920])
  await importFile(page, video, 1)
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const P = window.__project
    const k = window.__keys
    const c0 = S.getState().clips
    const V = c0.find((x) => x.kind === 'video').id
    const I = c0.find((x) => x.kind === 'image').id
    S.getState().updateClip(V, { motionBlur: true })
    S.getState().updateClip(I, { motionBlur: true, duration: 6 })
    k.writeProp(I, 'scale', [0.5, 0.5, 1])
    const fly = (id, a, b) => {
      window.__playback.seek(1e-4)
      k.toggleAnim(id, 'position')
      k.writeProp(id, 'position', a)
      window.__playback.seek(5.9)
      k.writeProp(id, 'position', b)
      window.__playback.seek(0)
    }
    fly(V, [240, 960, 300], [840, 960, -300])
    fly(I, [100, 400, 0], [980, 500, 0])
    for (let i = 0; i < 6; i++) {
      window.__playback.seek(0)
      S.getState().addText({ text: `Строка ${i + 1}`, duration: 6, motionBlur: true }, { fontSize: 110 })
      const t = S.getState().selection.at(-1)
      fly(t, [200, 300 + i * 220, 0], [900, 300 + i * 220, 0])
      const x = window.__effects.addEffect(t, 'dropShadow')
      k.writeProp(t, `fx:dropShadow:${x}.softness`, 20)
    }
    // И вся сцена едет: все плоскости в одной группе
    S.getState().setSelection(S.getState().clips.filter((c) => c.kind !== 'light').map((c) => c.id))
    const g = window.__groups.groupSelection()
    const p0 = window.__anim.vecAt(S.getState().clips.find((c) => c.id === g), 'position', 0, 30)
    window.__playback.seek(1e-4)
    k.toggleAnim(g, 'position')
    window.__playback.seek(5.9)
    k.writeProp(g, 'position', [p0[0], p0[1] - 300, p0[2] + 300])
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(900)
  await shot('740-perf-scene')
  const measure = () => ev(async () => {
    const comp = window.__comp
    const pb = window.__playback
    let frames = 0
    const times = []
    const orig = comp.render.bind(comp)
    comp.render = (sc) => {
      const a = performance.now()
      const x = orig(sc)
      times.push(performance.now() - a)
      frames++
      return x
    }
    pb.seek(0.3)
    pb.play()
    await new Promise((res) => setTimeout(res, 700))
    const f0 = frames
    const t0 = performance.now()
    await new Promise((res) => setTimeout(res, 2500))
    const fps = ((frames - f0) * 1000) / (performance.now() - t0)
    pb.pause()
    comp.render = orig
    times.sort((a, b) => a - b)
    return { fps, p50: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)] }
  })
  const runs = []
  for (let i = 0; i < 3 && !(runs.at(-1)?.fps >= 55); i++) runs.push(await measure())
  const best = runs.reduce((a, b) => (b.fps > a.fps ? b : a))
  log(`  попытки: ${runs.map((x) => x.fps.toFixed(1)).join(', ')} к/с; рендер кадра p50 ${best.p50.toFixed(1)} мс, p95 ${best.p95.toFixed(1)} мс`)
  ok(best.fps >= 55, `60 fps: 9 слоёв со смазом, движение сцены: ${best.fps.toFixed(1)}`)
  // То же при значениях по умолчанию: размытие и след длиннее, на воспроизведении сэмплы убавляются сами
  await ev(() => window.__editor.getState().setProject({ shutterAngle: 360, trailFrames: 4 }))
  const runsD = []
  for (let i = 0; i < 3 && !(runsD.at(-1)?.fps >= 55); i++) runsD.push(await measure())
  const bestD = runsD.reduce((a, b) => (b.fps > a.fps ? b : a))
  log(`  со следом: ${runsD.map((x) => x.fps.toFixed(1)).join(', ')} к/с; рендер кадра p50 ${bestD.p50.toFixed(1)} мс, p95 ${bestD.p95.toFixed(1)} мс`)
  ok(bestD.fps >= 55, `60 fps: те же слои, размытие 100% и след 4 кадра: ${bestD.fps.toFixed(1)}`)
  await ev(() => window.__editor.getState().setProject({ fps: 30 }))
}

void settle
ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
