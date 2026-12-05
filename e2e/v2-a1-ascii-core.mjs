// A1: настоящий Chrome/Metal. Формулы проходов, площадь атласа, сетка и цвет; затем настоящий проект, монтаж и экспорт.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 330) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:ascii:${id}.${key}`
const reset = (size = [640, 360], p = {}) => ev(({ size, p }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false, ...p })
  window.__playback.seek(0)
}, { size, p })
const rect = (color = [0.6, 0.6, 0.6, 1], size) => ev(({ color, size }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4 }, { size: [...(size ?? [P.width, P.height]), 0], fill: color, radius: 0, strokeWidth: 0 })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { color, size })
const addFx = (id, type = 'ascii') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) => ev(({ id, p, v, keys }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, v], i) => ({ id: `a1${p}${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, p, v, keys })
const setFx = async (id, fx, v) => { for (const k in v) await setProp(id, fxp(fx, k), v[k]) }
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  const f = await window.__frame.framePixels(n)
  window.__snaps ??= {}; window.__snaps[name] = f
}, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, cnt = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); cnt += d > 0 }
  return { max, cnt }
}, { a, b })

/** Отдельный FxRunner с тем же описанием эффекта. Чтение RGBA16F исключает дизеринг выхода сцены.
 * probe показывает реальные промежуточные цели, полученные перехватом passTo, без копии формулы эффекта. */
const rig = () => ev(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js')
  const { FxRunner } = await import('/src/render/FxRunner.ts')
  const { ensureAsciiFont, makeAtlas } = await import('/src/render/effects/ascii/atlas.ts')
  await ensureAsciiFont()
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(16, 16), antialias: false })
  const runner = new FxRunner(renderer)
  const def = window.__fx.EFFECTS.find((e) => e.type === 'ascii')
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  let serial = 0
  window.__ascii = { runner, renderer, defaults, frames: {}, makeAtlas, THREE,
    run(values = {}, config = {}) {
      const { W = 640, H = 320, color = [0.6, 0.6, 0.6, 1], gradient, probe = '', ramp, rect = [0, 0, 1, 1] } = config
      const bytes = new Uint8Array(W * H * 4)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = gradient ? gradient.map((a, k) => a + (color[k] - a) * x / (W - 1)) : color
        const i = (y * W + x) * 4
        bytes[i] = Math.round(c[0] * c[3] * 255); bytes[i + 1] = Math.round(c[1] * c[3] * 255); bytes[i + 2] = Math.round(c[2] * c[3] * 255); bytes[i + 3] = Math.round(c[3] * 255)
      }
      const tex = new THREE.DataTexture(bytes, W, H)
      tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true
      const v = { ...defaults, autoLevels: 0, cutoff: 0, boost: 0, cols: 20, spacing: 0.5, ...values }
      let cells, tone
      const impl = { ...def, render(ctx, input, v, data) {
        const out = def.render({ ...ctx, rect, passTo(fragment, uniforms, w, h) {
          const img = ctx.passTo(fragment, uniforms, w, h)
          if (fragment.includes('uSamples')) cells = img
          if (fragment.includes('uBrightness')) tone = img
          return img
        } }, input, v, data)
        if (!probe) return out
        const table = probe === 'tone' ? tone : cells
        return ctx.pass(`uniform sampler2D uInput, uTable; uniform vec4 uRect; uniform vec2 uGrid;
          void main() { ivec2 p = ivec2(floor((vUv - uRect.xy) / uRect.zw * uGrid)) + 1;
          vec4 c = texelFetch(uTable, clamp(p, ivec2(0), textureSize(uTable, 0)-1), 0);
          o = ${probe === 'tone' ? 'vec4(c.rrr, 1.0)' : 'c'}; }`, { uInput: input, uTable: table, uRect: rect, uGrid: [Math.round(v.cols), Math.max(1, Math.round(v.cols * rect[3] * H / (rect[2] * W) * v.spacing))] })
      } }
      renderer.resetState()
      runner.run('a1', String(++serial), [{ def: impl, values: v, data: { ramp: ramp ?? ' .:-=+*#%@' } }], { tex, x0: -W / 2, y0: -H / 2, x1: W / 2, y1: H / 2, opaque: false, frameSource: true }, 1, 1, 0, { frame: 0, time: 0 }, { width: W, height: H })
      const target = runner.cache.get('a1').img.rt
      const raw = new Uint16Array(W * H * 4)
      renderer.readRenderTargetPixels(target, 0, 0, W, H, raw)
      const data = Float32Array.from(raw, THREE.DataUtils.fromHalfFloat)
      tex.dispose(); runner.endFrame(() => true)
      return { data, W, H, v }
    },
    save(name, values, config) { this.frames[name] = this.run(values, config) },
    stats(name) {
      const { data, W, H, v } = this.frames[name]
      let sum = [0, 0, 0, 0], max = 0
      const means = Array.from({ length: Math.round(v.cols) }, () => [0, 0])
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        for (let k = 0; k < 4; k++) sum[k] += data[i + k]
        max = Math.max(max, data[i]); const col = Math.min(means.length - 1, Math.floor(x * means.length / W))
        means[col][0] += data[i]; means[col][1]++
      }
      return { mean: sum.map((s) => s / (W * H)), max, cols: means.map(([s, n]) => s / n) }
    },
    diff(a, b) { const A = this.frames[a].data, B = this.frames[b].data; let max = 0; for (let i = 0; i < A.length; i++) max = Math.max(max, Math.abs(A[i] - B[i])); return max },
  }
})
const gpu = (name, values = {}, config = {}) => ev(({ name, values, config }) => window.__ascii.save(name, values, config), { name, values, config })
const stats = (name) => ev((n) => window.__ascii.stats(n), name)
const delta = (a, b) => ev(([a, b]) => window.__ascii.diff(a, b), [a, b])
const sample = (name, x, y = 100) => ev(({ name, x, y }) => { const f = window.__ascii.frames[name]; return Array.from(f.data.slice((y * f.W + x) * 4, (y * f.W + x) * 4 + 4)) }, { name, x, y })
const closeTo = (a, b, e = 1 / 255) => Math.abs(a - b) <= e

try {
  section('Атлас, нейтральность, точные формулы тона')
  await rig()
  await gpu('base', { mix: 0 })
  await gpu('tiny', { mix: 0.0001 })
  await gpu('overlay0', { overlay: 1, glyphOp: 0, underlay: 1 })
  ok(await delta('base', 'overlay0') === 0 && await delta('base', 'tiny') <= 1 / 255, 'нулевые сила и символы — тождественно, 0,0001 ±1 уровень')
  const atlasInfo = await ev(() => {
    const { runner, THREE } = window.__ascii
    const l = [...runner.luts.values()][0]
    return { byte: l.tex.type === THREE.UnsignedByteType, mip: l.tex.minFilter === THREE.LinearMipmapLinearFilter && l.tex.generateMipmaps, flip: l.tex.flipY, count: runner.luts.size }
  })
  ok(atlasInfo.byte && atlasInfo.mip && !atlasInfo.flip, 'атлас 8 бит, мипмапы и правильное направление строк')
  let formula = true
  const tones = []
  for (const [key, vals] of [['brightness', [-100, 0, 100]], ['contrast', [-100, 0, 100]], ['gamma', [0.4, 1, 2.5]]]) {
    for (const val of vals) {
      await gpu('tone', { [key]: val }, { color: [0.25, 0.25, 0.25, 1], probe: 'tone' })
      let y = 64 / 255
      y = Math.min(1, Math.max(0, (y - 0.5) * 2 ** ((key === 'contrast' ? val : 0) / 50) + 0.5 + (key === 'brightness' ? val : 0) / 200))
      y **= 1 / (key === 'gamma' ? val : 1)
      const got = (await sample('tone', 200))[0]; formula &&= closeTo(got, y); tones.push([key, val, got, y])
    }
  }
  ok(formula, `яркость, контраст, гамма по формуле ±1 уровень: ${JSON.stringify(tones)}`)
  await gpu('invert', { invert: 1 }, { probe: 'tone' })
  ok(closeTo((await sample('invert', 200))[0], 0.4), 'инверсия тона = 1−y')
  await gpu('levels', { autoLevels: 1 }, { gradient: [0.4, 0.4, 0.4, 1], color: [0.6, 0.6, 0.6, 1], probe: 'tone' })
  const levels = [(await sample('levels', 16))[0], (await sample('levels', 624))[0]]
  ok(levels[0] <= 1 / 255 && levels[1] >= 1 - 1 / 255, `автоуровни растянули шкалу 40–60%: ${levels}`)
  await gpu('flatLevels', { autoLevels: 1 }, { probe: 'tone' })
  ok(closeTo((await sample('flatLevels', 200))[0], 0.5), 'ровный кадр с автоуровнями остаётся в середине, минимальный размах 0,08')
  await gpu('scatterA', { scatter: 1 }, { probe: 'tone' })
  await gpu('scatterB', { scatter: 1 }, { probe: 'tone' })
  ok(await delta('scatterA', 'scatterB') === 0 && (await stats('scatterA')).cols.some((v) => Math.abs(v - 0.6) > 0.1), 'неровность детерминирована по ячейке')

  section('Символы, тональная плотность, отсутствие швов и мелкое превью')
  let monotone = true, densityInfo = []
  // Допуск не произвольный: равен максимальной убыли площади соседних букв именно этого шрифта и набора.
  // Наборы заданы пользователем; например, % и @ имеют разную, не строго возрастающую площадь.
  for (let style = 0; style < 5; style++) {
    await gpu(`ramp${style}`, { style, colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1, cols: 20 }, { W: 1280, H: 640, gradient: [0, 0, 0, 1], color: [1, 1, 1, 1] })
    await gpu(`toneRamp${style}`, { style, cols: 20 }, { W: 1280, H: 640, gradient: [0, 0, 0, 1], color: [1, 1, 1, 1], probe: 'tone' })
    const d = await ev(async (style) => {
      const { STYLES } = await import('/src/render/effects/ascii/styles.ts')
      const a = window.__ascii, ramp = STYLES[style].ramp
      const cv = a.makeAtlas(ramp, false), c = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
      const areas = Array.from(ramp).map((_, n) => {
        let s = 0
        for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) s += c[((Math.floor(n / 16) * 128 + y) * cv.width + n % 16 * 64 + x) * 4 + 3] / 255
        return s / (64 * 96) * 0.64 * (64 / 96) / 0.5
      })
      const f = a.frames[`ramp${style}`], means = a.stats(`ramp${style}`).cols
      let maxError = 0
      for (let col = 0; col < 20; col++) {
        // Тон уже отдельно сверен с формулой; здесь проверяем выбор и площадь буквы, включая округление RGBA16F на пороге.
        const tone = a.frames[`toneRamp${style}`].data[(100 * 1280 + col * 64 + 32) * 4]
        const index = Math.round(tone * (areas.length - 1))
        maxError = Math.max(maxError, Math.abs(means[col] - areas[index]))
      }
      return { maxError, first: means[0], last: means.at(-1), mins: Math.min(...areas), maxs: Math.max(...areas), means }
    }, style)
    // Интеграл дискретного растра: ошибка края каждого штриха не больше одного пикселя; 2% площади клетки — запас 64×128 для сглаживания.
    monotone &&= d.maxError < 0.02 && d.last > d.first
    densityInfo.push([style, d.maxError, d.first, d.last])
  }
  ok(monotone, `пять наборов следуют плотности своих букв, общий рост: ${JSON.stringify(densityInfo)}`)
  let grids = true, means = []
  for (const cols of [20, 80, 130, 300, 400]) {
    await gpu(`grid${cols}`, { cols, colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1, style: 4 }, { W: 1600, H: 800, ramp: '@' })
    const s = await stats(`grid${cols}`); means.push([cols, s.mean[0]])
    // При дробной ширине клетки сравниваем полные дискретные периоды: одиночная клетка содержит разное число пикселей.
    const range = await ev((cols) => {
      const f = window.__ascii.frames[`grid${cols}`]
      const gcd = (a, b) => b ? gcd(b, a % b) : a
      const period = f.W / gcd(f.W, cols), means = []
      for (let x0 = 0; x0 < f.W; x0 += period) {
        let sum = 0
        for (let y = 0; y < f.H; y++) for (let x = x0; x < x0 + period; x++) sum += f.data[(y * f.W + x) * 4]
        means.push(sum / (period * f.H))
      }
      return Math.max(...means) - Math.min(...means)
    }, cols)
    grids &&= range < 1 / 255
  }
  ok(grids && Math.max(...means.map((p) => p[1])) - Math.min(...means.map((p) => p[1])) < 0.02, `сетка без швов, средняя яркость стабильна до 400 колонок: ${JSON.stringify(means)}`)
  await gpu('subpixel', { cols: 400, colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1, style: 4 }, { W: 800, H: 400, ramp: '@' })
  ok(Math.abs((await stats('subpixel')).mean[0] - means[1][1]) < 0.01, 'ячейка 2 px сохраняет среднюю площадь символа')
  const period = await ev(() => {
    const f = window.__ascii.frames.grid20
    const error = (d) => { let sum = 0; for (let y = 0; y < f.H; y++) for (let x = 0; x < f.W - 160; x++) sum += Math.abs(f.data[(y * f.W + x) * 4] - f.data[(y * f.W + x + d) * 4]); return sum }
    return [error(79), error(80), error(81)]
  })
  ok(period[1] === 0 && period[0] > 100 && period[2] > 100, `период ровно W/20=80 px: ${period}`)
  await gpu('cut', { cutoff: 0.6, colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1 }, { color: [0.2, 0.2, 0.2, 1] })
  ok((await stats('cut')).max === 0, 'cutoff скрывает тёмные ячейки полностью')

  section('Цвет, палитра, фон, наложение')
  await gpu('mono', { style: 4, colorMode: 0, mono: [0.8, 0.4, 0.2, 1], bgMode: 1 }, { ramp: '@' })
  const colorResult = await ev(() => {
    const f = window.__ascii.frames.mono; let err = 0
    for (let i = 0; i < f.data.length; i += 4) err = Math.max(err, Math.abs(f.data[i + 1] - f.data[i] * 0.5), Math.abs(f.data[i + 2] - f.data[i] * 0.25))
    return err
  })
  ok(colorResult <= 1 / 255, `один цвет: все пиксели на отрезке фон–цвет, ошибка ${colorResult}`)
  await gpu('originalColor', { style: 4, bgMode: 1 }, { color: [0.8, 0.4, 0.2, 1], ramp: '@' })
  await gpu('desat', { style: 4, bgMode: 1, boost: -0.5 }, { color: [0.8, 0.4, 0.2, 1], ramp: '@' })
  const cm = (await stats('originalColor')).mean, cd = (await stats('desat')).mean
  ok(closeTo(cm[1] / cm[0], 0.5) && closeTo(cm[2] / cm[0], 0.25) && closeTo((cd[0] - cd[2]) / (cm[0] - cm[2]), 0.5), 'исходный оттенок сохранён, −50% насыщенности по формуле')
  let paletteOK = true
  for (let palette = 0; palette < 7; palette++) {
    for (const y of [0, 1]) {
      await gpu('palette', { style: 4, colorMode: 2, palette, bgMode: 1 }, { color: [y, y, y, 1], ramp: '@' })
      const m = (await stats('palette')).mean
      const expected = await ev(async ({ palette, y }) => { const { PALETTES, rgb } = await import('/src/render/effects/ascii/palettes.ts'); return rgb(PALETTES[palette].colors[y * 3]) }, { palette, y })
      paletteOK &&= closeTo(m[1] / m[0], expected[1] / expected[0], 0.01) && closeTo(m[2] / m[0], expected[2] / expected[0], 0.01)
    }
  }
  ok(paletteOK, 'все семь палитр: крайние тона равны крайним опорным цветам')
  let backgrounds = true
  for (const [bgMode, color] of [[0, [13 / 255, 13 / 255, 18 / 255]], [1, [0, 0, 0]], [2, [242 / 255, 239 / 255, 232 / 255]], [3, [0.2, 0.3, 0.4]]]) {
    await gpu('bg', { style: 4, bgMode, bgColor: [0.2, 0.3, 0.4, 1] }, { ramp: ' ' })
    backgrounds &&= (await sample('bg', 200)).slice(0, 3).every((v, i) => closeTo(v, color[i]))
  }
  ok(backgrounds, 'Тёмный, Чёрный, Бумага, Свой — точные значения фона')
  await gpu('transparent', { style: 4, bgMode: 4, colorMode: 0, mono: [1, 1, 1, 1] }, { ramp: '@' })
  const alpha = await ev(() => {
    const f = window.__ascii.frames.transparent; let empty = 0, lit = 0, error = 0
    for (let i = 0; i < f.data.length; i += 4) { empty += f.data[i + 3] === 0; lit += f.data[i + 3] > 0.5; error = Math.max(error, Math.abs(f.data[i] - f.data[i + 3])) }
    return { empty, lit, error }
  })
  ok(alpha.empty > 10000 && alpha.lit > 1000 && alpha.error === 0, 'прозрачный фон: альфа только у символов, цвет премультиплирован')
  await gpu('paperDark', { bgMode: 2, colorMode: 0, mono: [0, 0, 0, 1] }, { color: [0.1, 0.1, 0.1, 1] })
  await gpu('paperLight', { bgMode: 2, colorMode: 0, mono: [0, 0, 0, 1] }, { color: [0.9, 0.9, 0.9, 1] })
  ok((await stats('paperDark')).mean[0] < (await stats('paperLight')).mean[0], 'на светлом фоне тёмные места получают плотные символы')
  let blendOK = true
  for (const [blend, mode] of [[0, 'normal'], [4, 'multiply']]) {
    await gpu('over', { style: 4, overlay: 1, glyphOp: 0.7, colorMode: 0, mono: [0.8, 0.4, 0.2, 1], blend }, { ramp: '@' })
    blendOK &&= await ev(({ mode }) => {
      const a = window.__ascii.frames.transparent.data, o = window.__ascii.frames.over.data
      let error = 0
      for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) {
        const c = [0.8, 0.4, 0.2][k], base = 153 / 255, expected = base + ((mode === 'multiply' ? base * c : c) - base) * a[i + 3] * 0.7
        error = Math.max(error, Math.abs(o[i + k] - expected))
      }
      return error <= 1 / 255
    }, { mode })
  }
  ok(blendOK, 'Обычный и Умножение поверх картинки по формуле ±1 уровень')
  await gpu('fade', { style: 4, overlay: 1, glyphOp: 0.7, glyphFade: 1, colorMode: 0, mono: [1, 1, 1, 1] }, { ramp: '@' })
  const fade = (await stats('fade')).mean[0], area = (await stats('transparent')).mean[3]
  ok(closeTo(fade, 0.6 + 0.4 * 0.7 * 0.6 * area), 'гаснуть в тенях умножает непрозрачность на тон')

  section('Движение сетки и независимое мерцание')
  await gpu('motion0', { style: 4, colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1 }, { ramp: '@' })
  await gpu('wholeCell', { style: 4, colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1, mX: 32 }, { ramp: '@' })
  ok(await delta('motion0', 'wholeCell') === 0, 'сдвиг на целую клетку сохраняет сетку')
  await gpu('flickA', { mFlicker: 0.5, mFlickerRatePhase: 2, mSoft: 0 }, { probe: 'tone' })
  await gpu('flickAgain', { mFlicker: 0.5, mFlickerRatePhase: 2, mSoft: 0 }, { probe: 'tone' })
  await gpu('flickB', { mFlicker: 0.5, mFlickerRatePhase: 3, mSoft: 0 }, { probe: 'tone' })
  const fa = (await stats('flickA')).cols, fb = (await stats('flickB')).cols
  ok(await delta('flickA', 'flickAgain') === 0 && await delta('flickA', 'flickB') > 0.1 && Math.abs(fa.reduce((a, b) => a + b) / fa.length - fb.reduce((a, b) => a + b) / fb.length) < 0.03, 'мерцание раздельное, детерминированное, средний тон устойчив')
  await gpu('fraction',{style:4,mDriftXPhase:0.25,mDriftYPhase:0.5},{ramp:'@'})
  await gpu('hour',{style:4,mDriftXPhase:3600000.25,mDriftYPhase:3600000.5},{ramp:'@'})
  ok(await delta('fraction','hour')===0,'3600 с при 1000 ед./с: дробный сдвиг сетки не потерян, кадр до half-бита')

  section('Кэш атласа по содержимому и освобождение')
  const cacheSize=await ev(()=>window.__ascii.runner.luts.size)
  await gpu('atlasReuse',{cols:80,style:4},{ramp:'@'})
  ok(await ev(()=>window.__ascii.runner.luts.size)===cacheSize,'колонки и расстояние используют тот же атлас')
  const release=await ev(()=>{
    const {runner}=window.__ascii;let disposed=0,count=runner.luts.size
    for(const l of runner.luts.values())l.tex.addEventListener('dispose',()=>disposed++)
    for(let n=0;n<241;n++)runner.endFrame(()=>false)
    return {count,disposed,left:runner.luts.size}
  })
  ok(release.count>0&&release.disposed===release.count&&release.left===0,`endFrame освобождает все неиспользуемые атласы: ${JSON.stringify(release)}`)
  await gpu('atlasRebuilt',{style:4},{ramp:'@'})
  const dispose=await ev(()=>{
    const {runner,renderer}=window.__ascii;let disposed=0,count=runner.luts.size
    for(const l of runner.luts.values())l.tex.addEventListener('dispose',()=>disposed++)
    runner.dispose();renderer.dispose();window.__ascii=null
    return {count,disposed}
  })
  ok(dispose.count>0&&dispose.count===dispose.disposed,'dispose освобождает атлас; глобального кэша по id нет')

  section('Проект: слой, прозрачный текст, маски, виньетка, папка и 3D')
  await reset()
  let id = await rect(), fx = await addFx(id)
  await setFx(id, fx, { cols: 20, autoLevels: 0, bgMode: 1, colorMode: 0, mono: [1, 1, 1, 1], cutoff: 0 })
  await ev(({ id, fx }) => window.__effects.setEffectData(id, fx, { ramp: '@' }), { id, fx })
  await setFx(id, fx, { style: 4 })
  await snap('plain')
  await setProp(id, 'scale', [0.5, 0.5, 1])
  await snap('half')
  const scalePeriod = await ev(() => {
    const { data, W, H } = window.__snaps.half
    const d = (shift) => { let s = 0; for (let y = 100; y < 260; y++) for (let x = 165; x < 460; x++) s += Math.abs(data[((H-1-y)*W+x)*4] - data[((H-1-y)*W+x+shift)*4]); return s }
    return [d(15), d(16), d(17)]
  })
  ok(scalePeriod[1] < scalePeriod[0] / 50 && scalePeriod[1] < scalePeriod[2] / 50, `масштаб 50%: период Wслоя/20×0,5 = 16 px: ${scalePeriod}`)
  await setProp(id, 'scale', [1, 1, 1])
  await setProp(id, 'rotation', [18, 30, 0])
  await snap('threeD')
  await hookPng(page, 0, path.join(OUT, 'v2-a1-3d.png'))
  // Эталон — растр плоского ASCII, превращённый в обычную картинку и повернутый тем же трансформом.
  await setProp(id, 'rotation', [0, 0, 0])
  const reference = path.join(OUT, 'v2-a1-grid-reference.png')
  await hookPng(page, 0, reference)
  await importFile(page, reference, 2)
  const refId = await ev(() => window.__editor.getState().clips.at(-1).id)
  await setProp(refId, 'scale', [1, 1, 1])
  await setProp(refId, 'rotation', [18, 30, 0])
  await ev((id) => window.__editor.getState().updateClip(id, { hidden: true }), id)
  await snap('threeDRef')
  const threeD = await ev(() => {
    const a = window.__snaps.threeD.data, b = window.__snaps.threeDRef.data
    let abs = 0, n = 0
    // Граница растра и выходной дизеринг не относятся к привязке сетки; сравниваем центральное окно.
    for (let y = 100; y < 260; y++) for (let x = 150; x < 490; x++) { const i = ((360-1-y)*640+x)*4; abs += Math.abs(a[i]-b[i]); n++ }
    return abs / n
  })
  ok(threeD < 1, `3D: сетка как у растра слоя с тем же поворотом, средняя ошибка ${threeD.toFixed(3)} уровня`)
  await ev(({ id, refId }) => { const s = window.__editor.getState(); s.updateClip(id, { hidden: false }); s.updateClip(refId, { hidden: true }) }, { id, refId })
  await setProp(id, 'rotation', [0, 0, 0])
  await snap('full')
  const shadow = await addFx(id, 'dropShadow')
  await setProp(id, `fx:dropShadow:${shadow}.opacity`, 0)
  await setProp(id, `fx:dropShadow:${shadow}.softness`, 100)
  await snap('padding')
  ok((await diff('full', 'padding')).max <= 1, 'смена запаса цели не сдвигает сетку')
  await ev(({ id, shadow }) => window.__effects.removeEffect(id, shadow), { id, shadow })
  const mask = await ev(({ id, fx }) => window.__layerMasks.addMask(id, 'rect', { w: 640, h: 360 }, fx), { id, fx })
  await snap('masked')
  await setFx(id, fx, { mix: 0 })
  await snap('maskBefore')
  const outside = await ev(() => {
    const a = window.__snaps.masked.data, b = window.__snaps.maskBefore.data
    let d = 0
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) if (x < 155 || x > 485 || y < 85 || y > 275) {
      const i = ((359-y)*640+x)*4; for(let k=0;k<4;k++) d=Math.max(d,Math.abs(a[i+k]-b[i+k]))
    }
    return d
  })
  ok(outside === 0, 'снаружи маски эффекта кадр прежний до байта')
  await ev(({ id, mask }) => window.__layerMasks.removeMask(id, mask), { id, mask })
  await setFx(id, fx, { mix: 1, vignette: 1, vSize: 0.8, vSoft: 0, vRound: 1 })
  await snap('vignette')
  const center = await ev(() => {
    const a = window.__snaps.vignette.data, b = window.__snaps.maskBefore.data; let d = 0
    for(let y=165;y<195;y++)for(let x=300;x<340;x++){const i=((359-y)*640+x)*4;for(let k=0;k<4;k++)d=Math.max(d,Math.abs(a[i+k]-b[i+k]))}return d
  })
  ok(center === 0, 'виньетка: в середине до байта исходник')
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait()
  const canvasButton = page.locator(`[data-fx-canvas="${fx}"]`)
  await canvasButton.click()
  ok(await canvasButton.getAttribute('aria-pressed') === 'true' && await page.locator('[data-fx-overlay]').count() > 0, 'кнопка открывает настоящую правку виньетки на холсте')
  await page.keyboard.press('Escape')
  await setFx(id, fx, { vignette: 0 })
  await snap('beforeGroup')
  await ev((id) => { window.__editor.getState().setSelection([id]); window.__groups.groupSelection() }, id)
  await snap('grouped')
  ok((await diff('beforeGroup', 'grouped')).cnt === 0, 'слой в папке сохраняет кадр до байта')

  await reset()
  await rect([0.6, 0.2, 0.1, 1])
  const adj = await ev(() => { const s=window.__editor.getState(), c=window.__project.newAdjustClip(s.project,0,{duration:4});s.setSelection([]);s.addClip(c);return c.id })
  const afx = await addFx(adj)
  await setFx(adj, afx, { cols: 20, autoLevels: 0, colorMode: 0, mono: [1,1,1,1], bgMode: 1 })
  await snap('adjust')
  const adjustStats = await ev(() => { const f=window.__snaps.adjust;let dark=0,lit=0;for(let i=0;i<f.data.length;i+=4){dark+=f.data[i]<2;lit+=f.data[i]>100}return {dark,lit} })
  ok(adjustStats.dark > 100000 && adjustStats.lit > 1000, 'на корректирующем слое символы рисуются по изображению снизу')
  await reset([960, 540])
  const text = await ev(() => {const s=window.__editor.getState();s.addText({text:'ASCII',duration:4},{fontSize:250,textColor:[1,1,1,1]});return window.__editor.getState().clips.at(-1).id})
  await setProp(text, 'position', [480, 270, 0])
  const tfx = await addFx(text)
  await setFx(text,tfx,{cols:50, bgMode:4, colorMode:0, mono:[1,1,1,1], autoLevels:0})
  await snap('text')
  const textStats = await ev(() => {const {data,W,H}=window.__snaps.text;let outside=0,lit=0;for(let y=0;y<H;y++)for(let x=0;x<W;x++){const v=data[((H-1-y)*W+x)*4];lit+=v>64;if(x<50||x>910||y<70||y>470)outside+=v>0}return {outside,lit}})
  ok(textStats.outside===0 && textStats.lit>1000,`прозрачный текст: символы в силуэте, далеко снаружи пусто: ${JSON.stringify(textStats)}`)
  await hookPng(page,0,path.join(OUT,'v2-a1-text.png'))

  section('Карточка, свой набор и шрифт, отмена, сохранение и монтаж')
  await reset()
  id = await rect([0.8,0.5,0.2,1]); fx = await addFx(id)
  await setFx(id,fx,{cols:40,autoLevels:0,cutoff:0})
  await ev((id)=>window.__editor.getState().setSelection([id]),id)
  await wait()
  await shot('v2-a1-card')
  await page.locator('[data-ascii-style="4"]').click()
  await wait()
  const rampInput=page.locator('[data-ascii-ramp]')
  await rampInput.fill(' .oO@')
  await rampInput.blur()
  await snap('custom')
  await wait()
  await rampInput.fill(' 01')
  await rampInput.blur()
  await snap('customChanged')
  const changed=await diff('custom','customChanged')
  await wait()
  await page.keyboard.press('Meta+KeyZ')
  await snap('customUndo')
  ok(changed.cnt>1000 && (await diff('custom','customUndo')).cnt===0,'свой набор через настоящее поле: другая картинка, одна отмена возвращает до байта')
  // В закрытой группе шрифт меняется настоящим select.
  await page.getByRole('button',{name:'Сетка',exact:true}).and(page.locator(':not([data-fx-add])')).click()
  const fontSelect=page.locator(`[data-prop="${fxp(fx,'font')}"] select`)
  await wait()
  await fontSelect.selectOption({label:'Системный'})
  await snap('system')
  await wait()
  await page.keyboard.press('Meta+KeyZ')
  await snap('fontUndo')
  ok((await diff('custom','system')).cnt>1000 && (await diff('custom','fontUndo')).cnt===0,'смена шрифта видна, одна отмена возвращает прежний атлас до байта')
  await setProp(id,fxp(fx,'cols'),40,[[0,30],[80,100]])
  await setProp(id,fxp(fx,'mix'),1,[[0,0.25],[80,1]])
  await setProp(id,fxp(fx,'mDriftX'),12,[[0,0],[30,24],[90,8]])
  await setFx(id,fx,{mFlicker:0.4,mFlickerRate:4,mSoft:0.6})
  for(const n of [12,44,59,60,61,70]) await snap(`d${n}`,n)
  await snap('twice',44);await snap('far',100);await snap('jump',44)
  ok((await diff('d44','twice')).cnt===0 && (await diff('d44','jump')).cnt===0,'повтор и прыжок с ключами и движением: до байта')
  // Проверяем фазу из настоящего fxSteps через перехват описания: скорость 0→24 за секунду даёт площадь 12.
  const phaseIntegral=await ev(async()=>{
    const def=window.__fx.EFFECTS.find(e=>e.type==='ascii'),orig=def.render;let got
    def.render=(ctx,input,v,data)=>{got=v.mDriftXPhase;return orig(ctx,input,v,data)}
    try{await window.__frame.framePixels(30)}finally{def.render=orig}return got
  })
  ok(closeTo(phaseIntegral,12,0.02),`скорость с ключами: путь по интегралу 0→24 равен 12, получено ${phaseIntegral}`)
  const hashBefore=await ev(async()=>Array.from((await window.__frame.framePixels(44)).data))
  const folder=await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('a1-ascii-stage',{create:true});await window.__folder.saveTo(dir);const {doc}=await window.__folder.readProject(dir);await window.__folder.openFrom(dir);return JSON.stringify(doc).includes(' .oO@')})
  const folderPixels=await ev(async()=>Array.from((await window.__frame.framePixels(44)).data))
  ok(folder && hashBefore.every((v,i)=>v===folderPixels[i]),'настоящая OPFS: проект в папке хранит свой набор, ключи и кадр до байта')
  await ev(()=>window.__persist.flush())
  await page.reload()
  await page.waitForFunction(()=>!!window.__editor&&!!window.__frame&&!!window.__fx&&!!window.__folder)
  await wait(500)
  const reload=await ev(async()=>({data:Array.from((await window.__frame.framePixels(44)).data),ramp:window.__editor.getState().clips[0].effects[0].data.ramp}))
  ok(reload.ramp===' .oO@' && hashBefore.every((v,i)=>v===reload.data[i]),'перезагрузка: data.ramp, шрифт и кадр сохранены до байта')
  for(const n of [44,59,60,61])await snap(`d${n}`,n)
  await ev((id)=>window.__cuts.splitAt(2,id),id)
  let cut=0
  for(const n of [44,59,60,61]){await snap(`cut${n}`,n);cut+=(await diff(`d${n}`,`cut${n}`)).cnt}
  ok(cut===0,'разрез: колонки, сила, скорость и мерцание без скачка по обе стороны до байта')
  const copy=await ev((id)=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id),copy=window.__project.cloneClip(c);s.setSelection([]);s.addClip(copy);s.updateClip(id,{hidden:true});return copy.id},id)
  await snap('copy',44)
  ok((await diff('d44','copy')).cnt===0,'копия хранит набор, числа и ключи: кадр до байта')

  section('Экспорт по кадрам, фотография и видео')
  const captureExport=async(frames)=>ev(async(frames)=>{
    const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,fps=window.__editor.getState().project.fps,got=new Map()
    proto.render=function(sc){const r=orig.call(this,sc),n=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(n)&&sc.supersample!==undefined){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const data=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();got.set(n,data)}return r}
    try{const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
    const out=[]
    for(const n of frames){const a=got.get(n),b=(await window.__frame.framePixels(n)).data;let cnt=0;if(a)for(let i=0;i<a.length;i++)cnt+=a[i]!==b[i];out.push({n,missing:!a,cnt})}return out
  },frames)
  const firstExport=await captureExport([3,30,44,70])
  ok(firstExport.every(v=>!v.missing&&v.cnt===0),`экспорт с ключами cols/mix и движением: ${JSON.stringify(firstExport)}`)
  await reset([640,640])
  const {video,image}=fixtures()
  await importFile(page,image,1)
  const imageId=await ev(()=>window.__editor.getState().clips[0].id),imageFx=await addFx(imageId)
  await setFx(imageId,imageFx,{cols:60,mFlicker:0.2,mDriftY:4})
  const imageExport=await captureExport([3,16,35])
  ok(imageExport.every(v=>!v.missing&&v.cnt===0),`картинка: экспорт равен превью до байта: ${JSON.stringify(imageExport)}`)
  const quality=await ev(async()=>{
    const s=window.__editor.getState();s.setProject({quality:1});const a=await window.__frame.framePixels(0);s.setProject({quality:2});const b=await window.__frame.framePixels(0);s.setProject({quality:1});
    // Среднее блока 2×2, целые периоды символов: сравниваем интеграл, не отдельные границы растра.
    let sa=0,sb=0;for(let i=0;i<a.data.length;i+=4)sa+=a.data[i];for(let i=0;i<b.data.length;i+=4)sb+=b.data[i]
    return {a:[a.W,a.H],b:[b.W,b.H],delta:Math.abs(sa/(a.W*a.H)-sb/(b.W*b.H))}
  })
  ok(quality.b[0]===quality.a[0]*2&&quality.delta<1,`качество ×2 сохраняет сетку и среднюю яркость: ${JSON.stringify(quality)}`)
  await reset([540,960])
  await importFile(page,video,1)
  const videoId=await ev(()=>window.__editor.getState().clips[0].id),videoFx=await addFx(videoId)
  await setFx(videoId,videoFx,{cols:60,style:1,mFlicker:0.2,mDriftX:8})
  await ev((id)=>window.__editor.getState().updateClip(id,{out:1.3}),videoId)
  const videoExport=await captureExport([3,16,30])
  ok(videoExport.every(v=>!v.missing&&v.cnt===0),`настоящее видео: экспорт равен превью до байта: ${JSON.stringify(videoExport)}`)
  await hookPng(page,16,path.join(OUT,'v2-a1-video.png'))
  await shot('v2-a1-video-ui')
  const mp4=await exportTo(page,'v2-a1-video')
  const decoded=path.join(OUT,'v2-a1-video-decoded.png'),preview=path.join(OUT,'v2-a1-video-preview.png')
  exportFrame(mp4,16,decoded);await hookPng(page,16,preview)
  const rawPsnr=psnrOf(decoded,preview)
  // H.264 экспортирует 4:2:0: цвет мелких букв усредняется на блоке 2×2 даже без потерь кодека.
  // Сравниваем кодирование с тем же неизбежным преобразованием цветности, а исходный RGB уже сверен до байта выше.
  const chroma=path.join(OUT,'v2-a1-video-chroma-reference.png')
  execFileSync('ffmpeg',['-y','-loglevel','error','-i',preview,'-vf','scale=out_color_matrix=bt709,format=yuv420p,scale=in_color_matrix=bt709,format=rgb24','-frames:v','1',chroma])
  const psnr=psnrOf(decoded,chroma)
  ok(psnr>30,`настоящий H.264 против RGB с цветностью 4:2:0: ${psnr.toFixed(2)} дБ (исходный RGB ${rawPsnr.toFixed(2)})`)

  section('Первый экспорт ждёт настоящий шрифт')
  const fontApp = await open({ viewport: { width: 1000, height: 800 } })
  const fresh = fontApp.page
  try {
    // Шрифт локальный (этап C0): задерживаем его файл из public/fonts
    await fresh.route('**/fonts/geist-mono/**', async(route)=>{await new Promise(r=>setTimeout(r,120));await route.continue()})
    await fresh.waitForFunction(()=>!!window.__editor&&!!window.__frame&&!!window.__fx&&!!window.__comp)
    const fontCheck=await fresh.evaluate(async()=>{
      const S=window.__editor,P={...S.getState().project,width:320,height:180,fps:30,quality:1,background:'#000000'}
      S.setState({clips:[],selection:[],project:P})
      const c=window.__project.newShapeClip(P,0,{duration:0.1},{size:[320,180,0],fill:[.8,.6,.3,1],radius:0,strokeWidth:0})
      S.getState().addClip(c)
      const before=document.fonts.check('400 90px "Geist Mono"','@Ж')
      window.__effects.addEffect(c.id,'ascii')
      const proto=Object.getPrototypeOf(window.__comp),orig=proto.render
      let first,ready
      proto.render=function(sc){const r=orig.call(this,sc);if(sc.supersample!==undefined&&sc.time<.03){ready=document.fonts.check('400 90px "Geist Mono"','@Ж');const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);first=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,first);this.three.resetState()}return r}
      try{const s=S.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
      const now=(await window.__frame.framePixels(0)).data
      return {before,ready,diff:first?first.reduce((s,v,i)=>s+(v!==now[i]),0):-1}
    })
    ok(!fontCheck.before&&fontCheck.ready&&fontCheck.diff===0,`первый экспорт нового документа ждёт Geist Mono и равен превью: ${JSON.stringify(fontCheck)}`)
  } finally { await fontApp.close() }

  section('Глазами: фото и градиент, все наборы и размеры сетки')
  for(const [media,file,size] of [['photo',path.join(FIX,'photo.jpg'),[1920,1080]],['image',image,[1080,1080]]]) {
    await reset(size)
    await importFile(page,file,1)
    const cid=await ev(()=>window.__editor.getState().clips[0].id),cfx=await addFx(cid)
    const thumbs=[]
    for(let style=0;style<5;style++)for(const cols of [60,130,300]){
      await setFx(cid,cfx,{style,cols})
      const name=`v2-a1-${media}-${style}-${cols}`
      await hookPng(page,0,path.join(OUT,`${name}.png`))
      const thumb=await ev(async()=>{
        const {data,W,H}=await window.__frame.framePixels(0),full=new OffscreenCanvas(W,H),g=full.getContext('2d'),flip=new Uint8ClampedArray(data.length)
        for(let y=0;y<H;y++)flip.set(data.subarray((H-1-y)*W*4,(H-y)*W*4),y*W*4)
        g.putImageData(new ImageData(flip,W,H),0,0)
        const cv=new OffscreenCanvas(640,360),c=cv.getContext('2d');c.fillStyle='#0d0d12';c.fillRect(0,0,640,360)
        const k=Math.min(640/W,360/H);c.drawImage(full,(640-W*k)/2,(360-H*k)/2,W*k,H*k)
        const blob=await cv.convertToBlob();return Array.from(new Uint8Array(await blob.arrayBuffer()))
      })
      thumbs.push({style,cols,data:thumb})
    }
    const contact=await ev(async(thumbs)=>{
      const cv=new OffscreenCanvas(1920,1900),c=cv.getContext('2d');c.fillStyle='#09090c';c.fillRect(0,0,1920,1900)
      for(let i=0;i<thumbs.length;i++){
        const t=thumbs[i],img=await createImageBitmap(new Blob([new Uint8Array(t.data)])),x=i%3*640,y=Math.floor(i/3)*380
        c.drawImage(img,x,y+20);img.close();c.fillStyle='#ffffff';c.font='14px sans-serif';c.fillText(['Классика','Подробный','Редкий','Двоичный','Свои символы'][t.style]+' · '+t.cols,x+8,y+16)
      }
      return Array.from(new Uint8Array(await(await cv.convertToBlob()).arrayBuffer()))
    },thumbs)
    fs.writeFileSync(path.join(OUT,`v2-a1-${media}-contact.png`),Buffer.from(contact))
    await ev((id)=>window.__editor.getState().setSelection([id]),cid)
    await setFx(cid,cfx,{style:1,cols:130})
    await page.locator(`[data-effect="${cfx}"]`).scrollIntoViewIfNeeded()
    await shot(`v2-a1-${media}-card`)
    if(media==='photo'){
      await page.getByRole('button',{name:'Тон',exact:true}).click()
      await page.getByRole('button',{name:'Цвет',exact:true}).click()
      await page.locator(`[data-effect="${cfx}"]`).scrollIntoViewIfNeeded()
      await shot('v2-a1-card-expanded')
      await setFx(cid,cfx,{overlay:1,underlay:0.7,glyphFade:0.5,blend:3,mFlicker:0.3,mDriftY:-8})
      await page.getByRole('button',{name:'Поверх картинки',exact:true}).click()
      await page.locator(`[data-prop="${fxp(cfx,'glyphOp')}"]`).scrollIntoViewIfNeeded()
      await shot('v2-a1-overlay-card')
      await hookPng(page,12,path.join(OUT,'v2-a1-photo-overlay.png'))
      await page.setViewportSize({width:1024,height:900})
      await shot('v2-a1-small-ui')
      await page.setViewportSize({width:1512,height:1100})
    }
  }

  section('Один замер: 1080×1920, 400 колонок')
  await reset([1080,1920])
  const bid=await rect([0.6,0.6,0.6,1]),bfx=await addFx(bid)
  await setFx(bid,bfx,{cols:400,mFlicker:0.5,mFlickerRate:5})
  const benchmark=await ev(async()=>{
    const proto=Object.getPrototypeOf(window.__comp),orig=proto.render;let comp
    proto.render=function(sc){if(this!==window.__comp)comp=this;return orig.call(this,sc)}
    try{await window.__frame.framePixels(0)}finally{proto.render=orig}
    const s=window.__editor.getState(),gl=comp.gl,px=new Uint8Array(4)
    const one=(n)=>{comp.render({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,time:n/30+1e-6,W:1080,H:1920,video:()=>null});gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);comp.three.resetState()}
    one(0);const runs=comp.stats.fxRuns,t=performance.now(),N=30
    for(let n=1;n<=N;n++)one(n)
    return {ms:(performance.now()-t)/N,runs:comp.stats.fxRuns-runs}
  })
  ok(benchmark.runs===30&&benchmark.ms<6,`1080×1920, 400 колонок: ${benchmark.ms.toFixed(2)} мс/кадр, цепочка ${benchmark.runs} раз (цель <6 мс)`)

  ok(errors.length === 0, 'нет ошибок консоли')
} finally {
  await ev(() => { window.__ascii?.runner.dispose(); window.__ascii?.renderer.dispose() }).catch(() => {})
  await app.close()
}
finish()
