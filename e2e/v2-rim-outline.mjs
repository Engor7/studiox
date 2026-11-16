// Блики поверх обычной обводки: пиксели экранного наложения, интерфейс, ключи, текст, фото и экспорт.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const pixel = (name, x, y) => h.px(name, x / 1079, y / 1349)
  // ±1 — округление RGBA16F и единственный выходной дизеринг в 8 бит.
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1)
  const still = { placement: 1, width: 4, lines: 1, angle: 0, speed: 0, runSize: 0.2, glow: 0, c1: [0.2, 0.8, 1, 1] }
  const expected = strength => [0.2, 0.8, 1].map(c => Math.round((0.2 + 0.8 * c * strength) * 255)).concat(255)

  section('Обычная обводка фигуры и настоящий переключатель')
  await h.reset()
  const id = await h.shape([0.07, 0.08, 0.1, 1], [700, 460], { radius: 60, strokeWidth: 16, stroke: [0.2, 0.2, 0.2, 1] })
  await h.snap('base')
  const fx = await h.fx(id, 'rim', { ...still, placement: 0, amount: 0 })
  const path = `fx:rim:${fx}.placement`
  await h.snap('zero')
  await h.fxSet(id, 'rim', fx, { placement: 1, amount: 1e-8 })
  await h.snap('tiny')
  ok((await h.diff('base', 'zero')).count === 0 && (await h.diff('base', 'tiny')).count === 0, 'нулевая и малая сила сохраняют обычную обводку до байта')

  await h.fxSet(id, 'rim', fx, { placement: 0, amount: 1 })
  await h.select(id)
  await h.wait(350)
  const placement = h.page.locator(`[data-effect="${fx}"] [data-prop="${path}"] select`)
  await placement.selectOption({ label: 'Поверх обводки' })
  const fits = await placement.evaluate(el => {
    const style = getComputedStyle(el), ctx = document.createElement('canvas').getContext('2d')
    ctx.font = style.font
    return ctx.measureText(el.selectedOptions[0].textContent).width <= el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  })
  ok((await h.clip(id)).props[path].v === 1 && fits, '«Расположение → Поверх обводки» выбирается в интерфейсе и видно целиком')
  await h.undo()
  ok((await h.clip(id)).props[path].v === 0, 'переключение положения отменяется одним шагом')
  await placement.selectOption('1')
  await h.snap('over')
  const lit = await pixel('over', 895, 675), unlit = await pixel('over', 184, 675), beyond = await pixel('over', 900, 675)
  ok(near(lit, expected(1)) && near(unlit, [51, 51, 51, 255]) && near(beyond, [0, 0, 0, 255]), `блик по экранной формуле на обводке, между бликами прежний цвет, снаружи нет второй линии: ${JSON.stringify({ lit, unlit, beyond })}`)
  const fill = await pixel('over', 875, 675), center = await pixel('over', 540, 675)
  ok(fill.every((v, i) => v === [18, 20, 26, 255][i]) && center.every((v, i) => v === [18, 20, 26, 255][i]), 'заливка у обводки и центр фигуры до байта прежние')

  const amount = `fx:rim:${fx}.amount`
  await h.keys(id, amount, [[0, 0], [20, 1]])
  await h.snap('half', 10)
  const half = await pixel('half', 895, 675)
  ok(near(half, expected(0.5)), `сила по ключам 50% даёт экранное наложение по формуле: ${half}`)
  await h.fxSet(id, 'rim', fx, { amount: 1, lines: 2, angle: -135, speed: 0.2, runSize: 0.4, glow: 0.5, c1: [1, 1, 1, 1] })
  await h.stable(10)
  await h.moves(0, 20, 'блики движутся поверх неподвижной обводки')
  await placement.scrollIntoViewIfNeeded()
  await h.shot('v2-rim-outline-panel')

  section('Эффект «Обводка» перед «Кромкой»')
  await h.reset()
  const shape = await h.shape([0.07, 0.08, 0.1, 1], [700, 460], { radius: 60 })
  // У фигуры обводка встроенная; отдельный эффект доступен папке и медиа.
  const group = await h.add('Group')
  await h.ev(({ shape, group }) => window.__groups.moveIntoGroup([shape], group), { shape, group })
  await h.fx(group, 'outline', { width: 12, color: [0.2, 0.2, 0.2, 1] })
  await h.fx(group, 'rim', still)
  await h.snap('stack')
  const stack = await pixel('stack', 899, 675), outside = await pixel('stack', 904, 675), dark = await pixel('stack', 181, 675)
  ok(near(stack, expected(1)) && near(dark, [51, 51, 51, 255]) && near(outside, [0, 0, 0, 255]), `эффекты складываются в порядке «Обводка → Кромка» на одном краю: ${JSON.stringify({ stack, dark, outside })}`)

  section('Обводка текста')
  await h.reset()
  const text = await h.text('ОБВОДКА', { position: [540, 675, 0], fontSize: 160, textColor: [0.07, 0.08, 0.1, 1], strokeWidth: 12, strokeColor: [0.2, 0.2, 0.2, 1] })
  // Только белый силуэт показывает альфу: тёмные сглаженные пиксели округляются до чёрного.
  await h.set(text, 'textColor', [1, 1, 1, 1])
  await h.set(text, 'strokeColor', [1, 1, 1, 1])
  await h.snap('text-mask')
  await h.set(text, 'textColor', [0.07, 0.08, 0.1, 1])
  await h.set(text, 'strokeColor', [0.2, 0.2, 0.2, 1])
  await h.snap('text-base')
  const textFx = await h.fx(text, 'rim', still)
  await h.snap('text-over')
  const mask = await h.ev(() => {
    const a = window.__snaps['text-base'].data, b = window.__snaps['text-over'].data, mask = window.__snaps['text-mask'].data
    let fillChanged = 0, strokeLit = 0, outsideChanged = 0
    for (let i = 0; i < a.length; i += 4) {
      const changed = a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]
      if (a[i] === 18 && a[i + 1] === 20 && a[i + 2] === 26 && changed) fillChanged++
      if (a[i] === 51 && a[i + 1] === 51 && a[i + 2] === 51 && b[i + 2] > 100) strokeLit++
      if (mask[i] + mask[i + 1] + mask[i + 2] === 0 && changed) outsideChanged++
    }
    return { fillChanged, strokeLit, outsideChanged }
  })
  ok(mask.fillChanged === 0 && mask.strokeLit > 50 && mask.outsideChanged === 0, `свет на обводке букв, заливка и пустота прежние до байта: ${JSON.stringify(mask)}`)
  await h.fxSet(text, 'rim', textFx, { lines: 2, angle: -135, runSize: 0.4, speed: 0.2, glow: 0.5, c1: [1, 1, 1, 1] })
  await h.png('v2-rim-outline-text', 10)

  section('Экспорт до кодирования')
  await h.patch(text, { duration: 0.4 })
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    const state = window.__editor.getState(), frames = [0, 6], captured = new Map()
    proto.render = function(sc) {
      const result = original.call(this, sc), n = Math.round(sc.time * state.project.fps)
      if (this !== window.__comp && frames.includes(n)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        this.three.resetState()
        captured.set(n, pixels)
      }
      return result
    }
    try {
      await window.__exporter.startExport({ project: state.project, clips: state.clips, assets: state.assets, subjects: state.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally {
      proto.render = original
    }
    let changed = 0
    for (const n of frames) {
      const a = captured.get(n), b = (await window.__frame.framePixels(n)).data
      if (!a || a.length !== b.length) return { count: captured.size, changed: -1 }
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++
    }
    return { count: captured.size, changed }
  })
  ok(exported.count === 2 && exported.changed === 0, `оба кадра экспорта совпадают с превью до байта: ${JSON.stringify(exported)}`)

  section('Настоящая фотография с обводкой')
  await h.reset()
  const photo = await h.photo()
  await h.set(photo, 'scale', [0.65, 0.65, 1])
  await h.fx(photo, 'outline', { width: 12, color: [0.2, 0.2, 0.2, 1] })
  await h.snap('photo-base')
  await h.fx(photo, 'rim', { placement: 1, width: 4 })
  await h.snap('photo-over')
  const before = await pixel('photo-base', 540, 675), after = await pixel('photo-over', 540, 675)
  ok((await h.diff('photo-base', 'photo-over')).count > 0 && before.every((v, i) => v === after[i]), 'на фотографии блики освещают обводку, центр снимка прежний до байта')
  await h.png('v2-rim-outline-photo', 10)
  await h.reloadKeeps(10)
})
