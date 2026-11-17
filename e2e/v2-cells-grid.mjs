// Сетка поверх клеток: единый цвет, полная толщина у исчезнувших клеток, стыки без ярких квадратов.
import fs from 'node:fs'
import { ok, OUT, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const color = [0.2, 0.7, 0.4, 1], expected = [51, 179, 102, 255]
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1)
  const px = (name, x, y) => h.px(name, x / 1079, y / 719)
  const flatLine = async (name, points, want = expected) => (await Promise.all(points.map(([x, y]) => px(name, x, y)))).every(p => near(p, want))

  section('Горизонтали, вертикали, стыки и исчезнувшие клетки')
  await h.reset([1080, 720], 30)
  await h.shape([0.08, 0.08, 0.08, 1], [1080, 720])
  const id = await h.shape([0.8, 0.1, 0.12, 1], [1080, 720])
  const fx = await h.fx(id, 'cells', { auto: 0, p: 0.4, size: 270, order: 1, lines: 1, lineWidth: 4, lineColor: color })
  await h.snap('grid')
  ok(await flatLine('grid', [[539, 120], [540, 120], [809, 120], [810, 120], [900, 239], [900, 240]]), 'линии над пустой и оставшейся клеткой имеют выбранный цвет [51,179,102] ±1')
  ok(await flatLine('grid', [[539, 239], [540, 239], [539, 240], [540, 240], [809, 239], [810, 240]]), 'на стыке нет другого цвета или более светлого квадрата')
  ok(await flatLine('grid', [[269, 120], [270, 120], [400, 239], [400, 240], [269, 239], [270, 240]]), 'сетка непрерывна и между уже исчезнувшими клетками')
  await h.png('v2-cells-grid-flat')

  section('Ровно 1, 2 и 5 пикселей в обоих направлениях')
  for (const width of [1, 2, 5]) {
    await h.fxSet(id, 'cells', fx, { lineWidth: width })
    await h.snap(`w${width}`)
    const profiles = await h.ev(({ name, expected }) => {
      const { data, W, H } = window.__snaps[name]
      const isLine = (x, y) => {
        const i = ((H - 1 - y) * W + x) * 4
        return expected.every((v, c) => Math.abs(v - data[i + c]) <= 1)
      }
      const countX = (cx, y) => Array.from({ length: 17 }, (_, i) => isLine(cx - 8 + i, y)).filter(Boolean).length
      const countY = (x, cy) => Array.from({ length: 17 }, (_, i) => isLine(x, cy - 8 + i)).filter(Boolean).length
      return [countX(270, 100), countX(540, 100), countX(810, 100), countY(100, 240), countY(900, 240)]
    }, { name: `w${width}`, expected })
    ok(profiles.every(n => n === width), `толщина ${width} px одинакова у всех линий: ${profiles}`)
  }

  section('Прозрачность цвета не смешивает сетку с картинкой клетки')
  await h.fxSet(id, 'cells', fx, { lineWidth: 4, lineColor: [0.2, 0.7, 0.4, 0.5] })
  await h.snap('alpha')
  const translucent = [0.2, 0.7, 0.4].map(c => Math.round((c * 0.5 + 0.08 * 0.5) * 255)).concat(255)
  ok(await flatLine('alpha', [[539, 120], [540, 120], [809, 120], [810, 120], [900, 239], [900, 240], [539, 239], [540, 240]], translucent), `полупрозрачная сетка во всех местах равна цвету над нижним слоем: ${translucent} ±1`)
  await h.fxSet(id, 'cells', fx, { lineColor: color, lines: 0.7 })
  await h.snap('legacy')
  ok(await flatLine('legacy', [[539, 120], [809, 120], [900, 239], [539, 239]]), 'старое значение «Сетка 70%» включает ту же одноцветную сетку')
  await h.fxSet(id, 'cells', fx, { lines: 0.3 })
  await h.snap('legacy-off')
  await h.fxSet(id, 'cells', fx, { lines: 0 })
  await h.snap('off')
  await h.same('legacy-off', 'off', 'старое значение 30% выключено и в переключателе, и в рендере')
  await h.fxSet(id, 'cells', fx, { lines: 1 })
  await h.fxSet(id, 'cells', fx, { flash: 2, shrink: 1, p: 0.66 })
  await h.snap('flash')
  ok(await flatLine('flash', [[539, 120], [809, 120], [900, 239], [539, 239]]), 'вспышка и сжатие клетки не заходят на линии')
  await h.fxSet(id, 'cells', fx, { p: 1 })
  await h.snap('end')
  const end = await px('end', 540, 240)
  ok(near(end, [20, 20, 20, 255]), 'на последнем кадре исчезает вся сетка вместе с переходом')

  section('Настоящая фотография: цвет линии не зависит от её содержимого')
  await h.reset([1080, 720], 30)
  const lower = await h.shape([0.08, 0.08, 0.08, 1], [1080, 720])
  await h.patch(lower, { duration: 0.6 })
  const photo = await h.photo()
  await h.patch(photo, { start: 0, duration: 0.6 })
  await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), a = S.assets[c.assetId], P = S.project
    const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(id, 'scale', [scale, scale, 1])
  }, photo)
  const photoFx = await h.fx(photo, 'cells', { auto: 0, p: 0.4, size: 135, order: 0, lines: 1, lineWidth: 4, lineColor: color })
  await h.snap('photo')
  const linePoints = [[180, 60], [180, 300], [180, 600], [360, 60], [720, 300], [900, 600], [60, 180], [300, 180], [600, 180], [180, 180], [360, 360], [720, 540]]
  ok(await flatLine('photo', linePoints), 'на фотографии цвет одинаков на обеих осях и пересечениях [51,179,102] ±1')
  await h.png('v2-cells-grid-photo')
  await h.fxSet(photo, 'cells', photoFx, { lineWidth: 1 })
  await h.snap('thin')
  ok(await flatLine('thin', linePoints), 'стандартная тонкая сетка на масштабированном фото: тот же цвет на всех линиях и стыках ±1')
  await h.png('v2-cells-grid-thin')
  const zoom = await h.ev(() => {
    const { data, W, H } = window.__snaps.thin, source = new OffscreenCanvas(48, 48), ctx = source.getContext('2d')
    const patch = ctx.createImageData(48, 48)
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
      const i = ((H - 1 - (156 + y)) * W + 156 + x) * 4, j = (y * 48 + x) * 4
      patch.data.set(data.subarray(i, i + 4), j)
    }
    ctx.putImageData(patch, 0, 0)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 576
    const out = canvas.getContext('2d')
    out.imageSmoothingEnabled = false
    out.drawImage(source, 0, 0, 576, 576)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  fs.writeFileSync(`${OUT}/v2-cells-grid-junction.png`, Buffer.from(zoom, 'base64'))
  await h.ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await h.snap('thin-hi')
  ok(await flatLine('thin-hi', linePoints), 'при двойном качестве тонкие линии и стыки сохраняют выбранный цвет ±1')
  await h.ev(() => window.__editor.getState().setProject({ quality: 1 }))
  await h.set(photo, 'position', [540.3, 360.6, 0])
  await h.snap('fractional')
  ok(await flatLine('fractional', linePoints), 'дробный сдвиг фото сохраняет точную тонкую сетку на пикселях кадра ±1')
  await h.set(photo, 'position', [540, 360, 0])
  await h.stable(9)
  await h.fxSet(photo, 'cells', photoFx, { auto: 1 })
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    const state = window.__editor.getState(), frames = [0, 9, 17], captured = new Map()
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
    } finally { proto.render = original }
    let changed = 0
    for (const n of frames) {
      const a = captured.get(n), b = (await window.__frame.framePixels(n)).data
      if (!a || a.length !== b.length) return { count: captured.size, changed: -1 }
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++
    }
    return { count: captured.size, changed }
  })
  ok(exported.count === 3 && exported.changed === 0, `тонкая сетка в экспорте совпадает с превью до байта: ${JSON.stringify(exported)}`)
  await h.reloadKeeps(9)
})
