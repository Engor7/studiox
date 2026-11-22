/// K5: блок «Глубина» у карусели и 3D-слоя, «Края» карусели, перевод старого эффекта «Глубина резкости».
import fs from 'node:fs'
import path from 'node:path'
import { open, OUT } from './lib.mjs'
import { referenceServer } from './reference-server.mjs'
import { photoFile, smoke, ok, section } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

/** Разные кадры одной фотографии с номерами: карточки различимы на раскадровке. */
async function photos(h, count, size) {
  const original = await h.photo()
  const data = await h.ev(({ id, count }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return Array.from({ length: count }, (_, i) => {
      const r = 1.5, canvas = document.createElement('canvas')
      canvas.height = 480
      canvas.width = Math.round(480 * r)
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + (i % 5) * 0.1), sw = Math.min(image.width, sh * r)
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 11) / 10, (image.height - sh) * ((i * 3) % 5) / 4, sw, sh, 0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(0, 0, 92, 72)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 54px sans-serif'
      ctx.fillText(String(i + 1), 12, 56)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, { id: original, count })
  await h.reset(size)
  const ids = []
  for (const [i, b64] of data.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Фото ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
  }
  for (const id of ids) await h.ev(id => window.__editor.getState().updateClip(id, { start: 0, duration: 4 }), id)
  return ids
}

/** Карточки карусели в кадре: центр на экране, доля глубины, контур на экране (для перекрытий), швы ленты. */
const cards = (h, g, frame = 0) => h.ev(async ({ g, frame }) => {
  const D = await import('/src/lib/carousel/depth.ts')
  const s = window.__editor.getState(), P = s.project, t = frame / P.fps, C = window.__carousel, T = window.__transform, SP = window.__space
  const group = s.clips.find(c => c.id === g), pl = C.carouselPlaces(s.clips, group, t, P.fps, P), world = T.worldMat4(s.clips, group, t, P.fps, P)
  const pose = SP.framePose(P), scr = w => { const q = SP.toScreen(pose, w, P); return [q.x / P.width, q.y / P.height] }
  const bounds = D.carouselDepth(pl, world)
  return pl.cards.map(c => {
    const w = T.applyMat4(world, ...c.p), outline = C.cardOutline(s.clips, c, t, P.fps, P)
    return { id: c.clip.id, d: c.d, z: w[2], f: (w[2] - bounds.near) / (bounds.far - bounds.near), main: bounds.main, at: scr(w), poly: outline.map(scr), right: scr(outline[48] ?? outline[1]), rightLow: scr(outline[49] ?? outline[2]), zr: (outline[48] ?? outline[1])[2] }
  })
}, { g, frame })

const inside = (poly, [x, y]) => {
  let r = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = poly[i], [c, d] = poly[j]
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) r = !r
  }
  return r
}

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__carousel?.cardOutline && !!window.__space)
  const number = async (path, value, axis = 0) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
    await h.wait(120)
  }
  const openDepth = async () => {
    const button = page.locator('[data-depth-block] [data-disclosure="Глубина"] > button').first()
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
    await h.wait(120)
  }
  const form = async value => { await page.locator('[data-carousel-forms] select').selectOption(`${value}`); await h.wait(180) }
  const seat = async label => { await page.locator('[data-carousel-seat]').getByText(label, { exact: true }).click(); await h.wait(150) }
  const fit = async () => { await page.locator('[data-carousel-fit]').click(); await h.wait(180) }
  /** Яркость (сумма каналов / 3) в квадрате вокруг доли кадра, строки снимка снизу вверх. */
  const lum = (name, [x, y], r = 2) => h.ev(({ name, x, y, r }) => {
    const { data, W, H } = window.__snaps[name], cx = Math.round(x * W), cy = Math.round(y * H)
    let sum = 0, n = 0
    for (let yy = cy - r; yy <= cy + r; yy++) for (let xx = cx - r; xx <= cx + r; xx++) {
      const p = ((H - 1 - yy) * W + xx) * 4
      sum += (data[p] + data[p + 1] + data[p + 2]) / 3; n++
    }
    return sum / n
  }, { name, x, y, r })
  /** Резкость: средний модуль лапласиана в прямоугольнике (доли кадра). */
  const sharp = (name, [x0, y0, x1, y1]) => h.ev(({ name, x0, y0, x1, y1 }) => {
    const { data, W, H } = window.__snaps[name]
    const L = (x, y) => { const p = ((H - 1 - y) * W + x) * 4; return (data[p] + data[p + 1] + data[p + 2]) / 3 }
    let sum = 0, n = 0
    for (let y = Math.round(y0 * H) + 1; y < Math.round(y1 * H) - 1; y++) for (let x = Math.round(x0 * W) + 1; x < Math.round(x1 * W) - 1; x++) {
      sum += Math.abs(4 * L(x, y) - L(x - 1, y) - L(x + 1, y) - L(x, y - 1) - L(x, y + 1)); n++
    }
    return sum / Math.max(1, n)
  }, { name, x0, y0, x1, y1 })

  section('Спираль как у freeland: «Темнее вдали» и «Туман вдали»')
  const ids = await photos(h, 12, [1920, 1080])
  await h.select(ids); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  const helix = await h.ev(() => window.__editor.getState().selection[0])
  await form('helix'); await seat('Лентой'); await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 0); await fit()
  await h.snap('helix-base')
  await openDepth()
  await h.shot('v3-k5-panel-closed')
  await number('depth.dark', 70)
  await h.snap('helix-dark')
  const list = await cards(h, helix)
  // Центр карточки виден, если его не закрывает ближняя карточка
  const seen = list.filter(c => c.at.every(v => v > 0.02 && v < 0.98) && !list.some(o => o !== c && o.z < c.z - 1 && inside(o.poly, c.at)))
  const ratios = []
  for (const c of seen) {
    const base = await lum('helix-base', c.at), dark = await lum('helix-dark', c.at)
    if (base > 25) ratios.push({ f: c.f, r: dark / base, want: 1 - 0.7 * c.f })
  }
  ratios.sort((a, b) => a.f - b.f)
  const monotonic = ratios.every((v, i) => !i || v.r <= ratios[i - 1].r + 0.012)
  const error = Math.max(...ratios.map(v => Math.abs(v.r - v.want)))
  ok(ratios.length >= 6 && monotonic && ratios.at(-1).f - ratios[0].f > 0.5 && error < 0.04,
    `яркость центра карточки падает с долей глубины (${ratios.length} видимых): ${ratios.map(v => `${v.f.toFixed(2)}→${v.r.toFixed(3)}`).join(' ')}; отклонение от 1−0,7·доля ${error.toFixed(3)}`)

  // Стыки ленты: множитель яркости слева и справа от шва одинаковый
  let worst = 0, seams = 0
  for (const c of list) {
    const n = list.find(o => o.d > c.d && Math.abs(o.d - c.d - 1) < 0.01)
    if (!n) continue
    const mid = [(c.right[0] + c.rightLow[0]) / 2, (c.right[1] + c.rightLow[1]) / 2]
    if (!mid.every(v => v > 0.03 && v < 0.97) || list.some(o => o !== c && o !== n && o.z < c.zr - 1 && inside(o.poly, mid))) continue
    // Поперёк шва: вдоль ширины карточки на экране
    const dir = [c.right[0] - c.at[0], c.right[1] - c.at[1]], len = Math.hypot(dir[0] * 1920, dir[1] * 1080)
    if (len < 40) continue
    const k = 4 / len, L = [mid[0] - dir[0] * k, mid[1] - dir[1] * k], R = [mid[0] + dir[0] * k, mid[1] + dir[1] * k]
    const bl = await lum('helix-base', L, 1), br = await lum('helix-base', R, 1)
    if (bl < 30 || br < 30) continue
    const rl = await lum('helix-dark', L, 1) / bl, rr = await lum('helix-dark', R, 1) / br
    worst = Math.max(worst, Math.abs(rl - rr) * Math.max(bl, br)); seams++
  }
  ok(seams >= 3 && worst <= 2, `ступень яркости поперёк стыка ленты: ${worst.toFixed(2)} уровня на ${seams} видимых стыках`)

  await number('depth.fog', 40)
  await h.shot('v3-k5-panel')
  const helixPng = await h.png('v3-k5-helix')
  const ref = path.join(OUT, 'ref-freeland.png')
  if (fs.existsSync(ref)) {
    const tiles = await h.ev(async ([a, b]) => [{ png: a, label: 'StudioX: спираль, темнее 70%, туман 40%' }, { png: b, label: 'Образец: freeland' }],
      [fs.readFileSync(helixPng).toString('base64'), fs.readFileSync(ref).toString('base64')])
    await writeStrip(page, path.join(OUT, 'v3-k5-helix-ref.png'), tiles, { cols: 2, width: 720 })
  }

  section('«Ярче вблизи» без пересвета')
  await number('depth.fog', 0); await number('depth.dark', 0)
  await number('depth.bright', 100)
  await h.snap('helix-bright')
  const front = list.filter(c => seen.includes(c)).sort((a, b) => a.f - b.f)[0]
  const box = [front.at[0] - 0.05, front.at[1] - 0.08, front.at[0] + 0.05, front.at[1] + 0.08]
  const clip = await h.ev(({ box }) => {
    const count = name => {
      const { data, W, H } = window.__snaps[name]
      let full = 0, sum = 0, n = 0
      for (let y = Math.round(box[1] * H); y < Math.round(box[3] * H); y++) for (let x = Math.round(box[0] * W); x < Math.round(box[2] * W); x++) {
        const p = ((H - 1 - y) * W + x) * 4
        for (let c = 0; c < 3; c++) { if (data[p + c] >= 255) full++; sum += data[p + c]; n++ }
      }
      return { full: full / n, mean: sum / n }
    }
    return { base: count('helix-base'), bright: count('helix-bright') }
  }, { box })
  ok(clip.bright.mean > clip.base.mean * 1.08 && clip.bright.full - clip.base.full < 0.005,
    `ближняя карточка ярче на ${((clip.bright.mean / clip.base.mean - 1) * 100).toFixed(1)}%, белых каналов было ${(clip.base.full * 100).toFixed(2)}%, стало ${(clip.bright.full * 100).toFixed(2)}%`)
  await number('depth.bright', 0)

  section('Кольцо с фокусом на главной: резкая всегда передняя')
  const ring = await photos(h, 12, [1920, 1080])
  await h.select(ring); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  const rg = await h.ev(() => window.__editor.getState().selection[0])
  await form('ring'); await fit()
  await number('car.tilt', 12)
  await page.locator('[data-carousel-mode="drive"]').click(); await h.wait()
  const frames = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45]
  for (const f of frames) await h.snap(`ring-${f}`, f)
  await openDepth()
  await number('depth.blur', 40)
  const ringClip = await h.clip(rg)
  ok((ringClip.carousel.focus ?? 'main') === 'main', `фокус карусели по умолчанию — «На главной»: ${ringClip.carousel.focus ?? 'main'}`)
  await h.strip('v3-k5-focus', [0, 5, 10, 15, 20, 25, 30, 35])
  const kept = [], soft = []
  for (const f of frames) {
    await h.snap(`ringb-${f}`, f)
    const cs = await cards(h, rg, f), main = cs.reduce((m, c) => Math.abs(c.d) < Math.abs(m.d) ? c : m)
    const xs = main.poly.map(p => p[0]), ys = main.poly.map(p => p[1])
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, w = (Math.max(...xs) - Math.min(...xs)) * 0.3, hh = (Math.max(...ys) - Math.min(...ys)) * 0.3
    const r = [cx - w, cy - hh, cx + w, cy + hh]
    kept.push(await sharp(`ringb-${f}`, r) / Math.max(1e-6, await sharp(`ring-${f}`, r)))
    // Дальние видимые карточки размыты: берётся самая фактурная (гладкое небо резкость не меряет)
    const back = cs.filter(c => c.f > 0.75 && c.at.every(v => v > 0.05 && v < 0.95) && !cs.some(o => o !== c && o.z < c.z - 1 && inside(o.poly, c.at)))
    let best = null
    for (const c of back) {
      const rb = [c.at[0] - 0.02, c.at[1] - 0.02, c.at[0] + 0.02, c.at[1] + 0.02], base = await sharp(`ring-${f}`, rb)
      if (!best || base > best.base) best = { base, r: await sharp(`ringb-${f}`, rb) / Math.max(1e-6, base) }
    }
    soft.push(best && best.base > 1 ? best.r : 9)
  }
  ok(Math.min(...kept) >= 0.95, `главная карточка резкая на 10 кадрах движения: ${kept.map(v => v.toFixed(3)).join(' ')}`)
  ok(Math.max(...soft) < 0.6, `дальняя видимая карточка размыта: ${soft.map(v => v.toFixed(2)).join(' ')}`)
  // «На главной»: шкала есть, бегунок полый; жест по шкале переключает на свой фокус в том же шаге отмены
  await h.select(rg); await h.wait(200)
  ok(await page.locator('[data-focus-knob]').count() === 1, 'у кольца с фокусом на главной на холсте есть шкала фокуса')
  // Карусель шире кадра: шкала уходит за её рамку и ручки, а не ложится на них
  const ringScale = (await h.clip(rg)).props.scale.v
  await h.set(rg, 'scale', ringScale.map((v, i) => i < 2 ? v * 1.25 : v)); await h.wait(300)
  const hudBox = await page.locator('[data-focus-hud]').boundingBox()
  const drawn = [await page.locator('[data-carousel-bounds]').boundingBox(), ...await Promise.all((await page.locator('[data-carousel-handle]').all()).map(l => l.boundingBox()))].filter(Boolean)
  const hit = drawn.filter(b => b.x < hudBox.x + hudBox.width && b.x + b.width > hudBox.x && b.y < hudBox.y + hudBox.height && b.y + b.height > hudBox.y)
  ok(hit.length === 0, `шкала фокуса не ложится на рамку и ручки карусели шире кадра: пересечений ${hit.length}, шкала x ${Math.round(hudBox.x)}, рамка до ${Math.round(Math.max(...drawn.map(b => b.x + b.width)))}`)
  await h.shot('v3-k5-ring-hud')
  await h.set(rg, 'scale', ringScale); await h.wait(200)
  const rk = await page.locator('[data-focus-knob]').boundingBox()
  await page.mouse.move(rk.x + rk.width / 2, rk.y + rk.height / 2); await page.mouse.down()
  // Шкала вертикальная (дальше — вверх) или горизонтальная (дальше — вправо)
  const vertical = await page.locator('[data-focus-hud]').getAttribute('data-focus-orient') === 'v'
  await page.mouse.move(rk.x + rk.width / 2 + (vertical ? 0 : 60), rk.y + rk.height / 2 - (vertical ? 60 : 0), { steps: 6 }); await page.mouse.up(); await h.wait(200)
  const moved = await h.clip(rg)
  ok(moved.carousel.focus === 'free' && moved.props['depth.focus'].v > 0.1, `бегунок переключил фокус на свой: ${moved.carousel.focus}, ${(moved.props['depth.focus'].v * 100).toFixed(1)}%`)
  await h.undo()
  ok(((await h.clip(rg)).carousel.focus ?? 'main') === 'main', 'одна отмена возвращает фокус «На главной»')

  section('3D-слой: наклон 60°, ручка фокуса на холсте')
  await h.reset([1080, 1350])
  const source = await h.photo()
  // Фактура берега по всей площади: гладкое небо не показывает, где резко
  const detailed = await h.ev(id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), image = S.assets[c.assetId].bitmap
    const canvas = document.createElement('canvas')
    canvas.width = 1200; canvas.height = 900
    const ctx = canvas.getContext('2d')
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) ctx.drawImage(image, image.width * 0.65, image.height * 0.65, image.width * 0.3, image.height * 0.3, x * 400, y * 300, 400, 300)
    return canvas.toDataURL('image/png').split(',')[1]
  }, source)
  await h.ev(id => window.__editor.getState().removeClips?.([id]) ?? window.__editor.setState({ clips: [] }), source)
  await page.locator('input[type=file]').first().setInputFiles({ name: 'Берег.png', mimeType: 'image/png', buffer: Buffer.from(detailed, 'base64') })
  await page.waitForFunction(() => window.__editor.getState().clips.length === 1 && !window.__editor.getState().importing)
  const photo = await h.ev(() => window.__editor.getState().clips[0].id)
  await h.select(photo); await h.wait()
  await page.locator('[data-tool3d]').click(); await h.wait()
  await number('scale', 70, 0)
  await number('rotation', 60, 0)
  await openDepth()
  await number('depth.blur', 40)
  await h.snap('layer-near')
  ok(await page.locator('[data-focus-ruler]').count() === 1 && await page.locator('[data-focus-pick]').count() === 0, 'на холсте шкала фокуса «близко — далеко», без кнопки наведения')
  // Панель стоит рядом с кадром и не ложится на содержимое и рамку выделения
  const hud = await page.locator('[data-focus-hud]').boundingBox(), frameBox = await page.locator('[data-selection-frame]').first().boundingBox()
  ok(hud.x >= frameBox.x + frameBox.width + 4 || hud.x + hud.width <= frameBox.x - 4, `панель фокуса не заходит на рамку слоя: панель ${Math.round(hud.x)}…${Math.round(hud.x + hud.width)}, рамка ${Math.round(frameBox.x)}…${Math.round(frameBox.x + frameBox.width)}`)
  // Фото наклонено вокруг X: один край ближе, другой дальше. Пунктир фокуса тянем на 75% пути от ближнего края к дальнему
  const quad = await h.ev(id => {
    const s = window.__editor.getState(), P = s.project, c = s.clips.find(c => c.id === id), T = window.__transform, SP = window.__space
    const b = window.__project.baseSize(s.assets[c.assetId], P), m = T.worldMat4(s.clips, c, s.time, P.fps, P), w = b.w / 2, hh = b.h / 2, pose = SP.framePose(P)
    return [[-w, -hh], [w, -hh], [w, hh], [-w, hh]].map(([x, y]) => { const q = SP.toScreen(pose, T.applyMat4(m, x, y, 0), P); return [q.x / P.width, q.y / P.height, T.applyMat4(m, x, y, 0)[2]] })
  }, photo)
  const top = Math.min(quad[0][1], quad[1][1]), bottom = Math.max(quad[2][1], quad[3][1])
  // Верхний край (точки 0, 1) ближе или дальше — по Z; доля 0 — ближний
  const topNear = quad[0][2] < quad[2][2], rowAt = k => topNear ? top + (bottom - top) * k : bottom - (bottom - top) * k
  const target = [0.42, rowAt(0.75)]
  // Пунктир лежит на ближнем краю (фокус 0): берём его середину и ведём к цели
  const dash = await page.locator('[data-focus-line]').first().boundingBox(), to = await h.at(...target)
  await page.mouse.move(dash.x + dash.width * 0.42, dash.y + dash.height / 2); await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 10 }); await page.mouse.up(); await h.wait(250)
  const focus = (await h.clip(photo)).props['depth.focus'].v
  const far = Math.max(...quad.map(q => q[2])), near = Math.min(...quad.map(q => q[2]))
  ok(focus > 0.6 && focus < 0.9, `пунктир фокуса перетащен по слою: фокус ${(focus * 100).toFixed(1)}% глубины (ближний край ${near.toFixed(0)}, дальний ${far.toFixed(0)})`)
  await h.snap('layer-focus')
  const rows = [0.75, 0.45, 0.1].map(k => { const y = rowAt(k); return [0.35, y - (bottom - top) * 0.06, 0.65, y + (bottom - top) * 0.06] })
  const sh = []
  for (const r of rows) sh.push(await sharp('layer-focus', r) / Math.max(1e-6, await sharp('layer-near', r)))
  ok(sh[0] > 1.5 && sh[2] < 0.7, `резкость ушла к точке, куда утащили пунктир: там ×${sh[0].toFixed(2)}, середина ×${sh[1].toFixed(2)}, ближний край ×${sh[2].toFixed(2)} к прежнему`)
  await h.shot('v3-k5-layer')
  await h.png('v3-k5-layer-frame')
  await h.undo()
  ok(Math.abs((await h.clip(photo)).props['depth.focus'].v) < 1e-9, 'перетаскивание пунктира — один шаг отмены')
  await h.ev(() => window.__history.redo())
  // Шкала: бегунок до самого верха — «далеко»; шкала и бегунок не пропадают и на краю
  const knob = await page.locator('[data-focus-knob]').boundingBox()
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2); await page.mouse.down()
  // Конец шкалы с подписью «далеко»: у фото, наклонённого верхом к зрителю, он снизу
  const farLabel = await page.locator('[data-focus-hud] span', { hasText: 'далеко' }).boundingBox()
  await page.mouse.move(knob.x + knob.width / 2, farLabel.y + farLabel.height / 2, { steps: 8 }); await page.mouse.up(); await h.wait(200)
  const farFocus = (await h.clip(photo)).props['depth.focus'].v
  ok(farFocus === 1 && await page.locator('[data-focus-knob]').count() === 1, `шкала: бегунок к «далеко» до упора — фокус ${(farFocus * 100).toFixed(1)}%, бегунок на месте`)
  await h.shot('v3-k5-layer-far')
  await h.undo()
  ok(Math.abs((await h.clip(photo)).props['depth.focus'].v - focus) < 1e-9, 'жест по шкале — один шаг отмены')

  section('Смена формы — чистый готовый вид, «Сбросить вид», одна отмена')
  const forms = await photos(h, 8, [1920, 1080])
  await h.select(forms); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  const fg = await h.ev(() => window.__editor.getState().selection[0])
  const framed = () => h.ev(async g => {
    const s = window.__editor.getState(), P = s.project, C = window.__carousel, SP = window.__space, pose = SP.framePose(P)
    const pl = C.carouselPlaces(s.clips, s.clips.find(c => c.id === g), s.time, P.fps, P)
    const q = pl.cards.filter(c => c.opacity > 0.01).flatMap(c => C.cardOutline(s.clips, c, s.time, P.fps, P)).map(p => SP.toScreen(pose, p, P))
    const xs = q.map(v => v.x / P.width), ys = q.map(v => v.y / P.height)
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
  }, fg)
  // Монтажёр покрутил: размер, наклон, поворот папки
  await number('car.tilt', 50); await number('scale', 260, 0); await number('rotation', 30, 1)
  const messy = await h.clip(fg)
  const results = []
  for (const f of ['ring', 'helix', 'wave', 'stack', 'line']) {
    await form(f)
    const b = await framed(), c = await h.clip(fg)
    const inFrame = b.x0 > 0.01 && b.x1 < 0.99 && b.y0 > 0.01 && b.y1 < 0.99 && Math.max(b.x1 - b.x0, b.y1 - b.y0) > 0.8
    results.push({ f, inFrame, rot: c.props.rotation.v.every(v => v === 0), b: [b.x0, b.y0, b.x1, b.y1].map(v => v.toFixed(2)).join(' ') })
  }
  ok(results.every(r => r.inFrame && r.rot), `каждая форма вписана в кадр, поворот папки снят: ${results.map(r => `${r.f} [${r.b}]${r.rot ? '' : ' поворот!'}`).join('; ')}`)
  for (let i = 0; i < 5; i++) await page.keyboard.press('Meta+z'), await h.wait(350)
  const back = await h.clip(fg)
  ok(JSON.stringify(back.props) === JSON.stringify(messy.props) && back.carousel.form === messy.carousel.form, `⌘Z пять раз возвращает исходную карусель до последнего числа (форма ${back.carousel.form})`)
  await form('ring'); await number('car.radius', 2400); await number('car.tilt', -40)
  await page.locator('[data-carousel-reset]').click(); await h.wait(250)
  const reset = await h.clip(fg), rb = await framed()
  ok(reset.carousel.form === 'ring' && reset.props['car.tilt'].v === 14 && reset.props['car.radius'].v < 2400 && rb.x0 > 0.01 && rb.x1 < 0.99, `«Сбросить вид»: кольцо с наклоном ${reset.props['car.tilt'].v}°, радиус ${Math.round(reset.props['car.radius'].v)}, в кадре`)
  await h.undo()
  ok((await h.clip(fg)).props['car.radius'].v === 2400, '«Сбросить вид» — один шаг отмены')

  section('Края на ленте как reel-flux')
  const reel = await photos(h, 9, [1920, 1080])
  await h.select(reel); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  const rl = await h.ev(() => window.__editor.getState().selection[0])
  await seat('Лентой'); await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 0); await fit()
  await h.snap('reel-base')
  await page.locator('[data-carousel-edges] [data-disclosure="Края"] > button').click(); await h.wait()
  await page.locator('[data-carousel-edges-on] [role=switch]').click(); await h.wait(200)
  await h.snap('reel-edges')
  const rc = await cards(h, rl)
  const mainCard = rc.reduce((m, c) => Math.abs(c.d) < Math.abs(m.d) ? c : m)
  const mx = mainCard.poly.map(p => p[0]), my = mainCard.poly.map(p => p[1])
  const mainDiff = await h.ev(({ r }) => {
    const A = window.__snaps['reel-base'], B = window.__snaps['reel-edges']
    let max = 0
    for (let y = Math.round(r[1] * A.H) + 2; y < Math.round(r[3] * A.H) - 2; y++) for (let x = Math.round(r[0] * A.W) + 2; x < Math.round(r[2] * A.W) - 2; x++) {
      const p = ((A.H - 1 - y) * A.W + x) * 4
      for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(A.data[p + c] - B.data[p + c]))
    }
    return max
  }, { r: [Math.min(...mx), Math.min(...my), Math.max(...mx), Math.max(...my)] })
  ok(mainDiff <= 1, `главная карточка без краёв: отличие ${mainDiff} уровня`)

  const outer = rc.filter(c => Math.abs(c.d) >= 3 && c.at.every(v => v > 0 && v < 1))
  let fringe = 0
  for (const c of outer) fringe += await h.ev(({ at }) => {
    const A = window.__snaps['reel-base'], B = window.__snaps['reel-edges']
    let n = 0
    for (let y = Math.round((at[1] - 0.1) * A.H); y < Math.round((at[1] + 0.1) * A.H); y++) for (let x = Math.round((at[0] - 0.05) * A.W); x < Math.round((at[0] + 0.05) * A.W); x++) {
      const p = ((A.H - 1 - y) * A.W + x) * 4
      if (Math.abs(B.data[p] - B.data[p + 2]) > Math.abs(A.data[p] - A.data[p + 2]) + 8) n++
    }
    return n
  }, { at: c.at })
  ok(outer.length >= 2 && fringe > 500, `у дальних карточек цветная кайма: ${fringe} пикселей на ${outer.length} карточках`)
  await h.shot('v3-k5-edges-panel')
  const edgesPng = await h.png('v3-k5-edges')
  const reelRef = path.join(OUT, 'ref-reelflux.png')
  if (fs.existsSync(reelRef)) {
    const tiles = await h.ev(async ([a, b]) => [{ png: a, label: 'StudioX: лента, «Края» по умолчанию' }, { png: b, label: 'Образец: reel-flux' }],
      [fs.readFileSync(edgesPng).toString('base64'), fs.readFileSync(reelRef).toString('base64')])
    await writeStrip(page, path.join(OUT, 'v3-k5-edges-ref.png'), tiles, { cols: 2, width: 720 })
  }

  section('Края у карусели из трёх карточек: главная чистая')
  const three = await photos(h, 3, [1080, 1350])
  await h.select(three); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  const tg = await h.ev(() => window.__editor.getState().selection[0])
  await h.snap('three-base')
  await page.locator('[data-carousel-edges] [data-disclosure="Края"] > button').click(); await h.wait()
  await page.locator('[data-carousel-edges-on] [role=switch]').click(); await h.wait(200)
  await h.snap('three-edges')
  const tc = await cards(h, tg), tm = tc.reduce((m, c) => Math.abs(c.d) < Math.abs(m.d) ? c : m)
  const diffIn = (poly) => h.ev(({ r }) => {
    const A = window.__snaps['three-base'], B = window.__snaps['three-edges']
    let max = 0, sum = 0, n = 0
    for (let y = Math.round(r[1] * A.H) + 2; y < Math.round(r[3] * A.H) - 2; y++) for (let x = Math.round(r[0] * A.W) + 2; x < Math.round(r[2] * A.W) - 2; x++) {
      const p = ((A.H - 1 - y) * A.W + x) * 4
      for (let c = 0; c < 3; c++) { const d = Math.abs(A.data[p + c] - B.data[p + c]); max = Math.max(max, d); sum += d; n++ }
    }
    return { max, mean: sum / Math.max(1, n) }
  }, { r: [Math.min(...poly.map(p => p[0])), Math.min(...poly.map(p => p[1])), Math.max(...poly.map(p => p[0])), Math.max(...poly.map(p => p[1]))] })
  const md = await diffIn(tm.poly), sides = await Promise.all(tc.filter(c => c !== tm).map(c => diffIn(c.poly)))
  ok(md.max <= 1 && sides.every(d => d.mean > 3), `три карточки: главная отличается на ${md.max} уровня, крайние — в среднем на ${sides.map(d => d.mean.toFixed(1)).join(' и ')}`)
  await h.png('v3-k5-edges-three')

  section('Старый проект с «Глубиной резкости»')
  const reference = await referenceServer('4093985')
  let old
  try {
    const app = await open({ viewport: { width: 1512, height: 1100 }, url: reference.url })
    try {
      await app.page.waitForFunction(() => !!window.__editor && !!window.__effects && !!window.__frame && !!window.__groups)
      // Тот же сценарий, что в v3-a7: папка из трёх фото на разной глубине и наклонённое фото с каймой и растяжкой
      await app.page.evaluate(() => {
        window.__playback.pause()
        window.__editor.setState({ clips: [], subjects: [], selection: [] })
        window.__editor.getState().setProject({ width: 1200, height: 900, fps: 30, quality: 1, background: '#000000', motionBlur: false })
        window.__playback.seek(0)
      })
      await app.page.locator('input[type=file]').first().setInputFiles(photoFile())
      await app.page.waitForFunction(() => window.__editor.getState().clips.length === 1 && !window.__editor.getState().importing)
      old = await app.page.evaluate(async () => {
        const S = () => window.__editor.getState(), first = S().clips[0].id
        const copy = id => { const c = structuredClone(S().clips.find(c => c.id === id)); c.id = crypto.randomUUID(); c.track = c.id; S().addClip(c); return c.id }
        const set = (id, path, v) => { const c = S().clips.find(c => c.id === id); S().updateClip(id, { props: { ...c.props, [path]: { ...(c.props[path] ?? {}), v, keys: [] } } }) }
        const ids = [first, copy(first), copy(first)], tilt = copy(first)
        ids.forEach((id, i) => { set(id, 'position', [[300, 600, 900][i], 450, [-400, 0, 600][i]]); set(id, 'scale', [0.15, 0.15, 1]) })
        set(tilt, 'position', [600, 700, 0]); set(tilt, 'scale', [0.3, 0.3, 1]); set(tilt, 'rotation', [60, 0, 0])
        S().setSelection(ids)
        const group = window.__groups.groupSelection()
        const fx = window.__effects.addEffect(group, 'dof')
        const put = (id, type, fx, values) => { const c = S().clips.find(c => c.id === id); const props = { ...c.props }; for (const [k, v] of Object.entries(values)) props[`fx:${type}:${fx}.${k}`] = { v, keys: [] }; S().updateClip(id, { props }) }
        put(group, 'dof', fx, { amount: 100, focus: 0, range: 100 })
        const fx2 = window.__effects.addEffect(tilt, 'dof')
        put(tilt, 'dof', fx2, { amount: 100, range: 20, chroma: 0.25, stretch: 0.6, dim: 0.2 })
        const png = await window.__frame.framePng(0)
        return { png, clips: JSON.parse(JSON.stringify(S().clips)), project: JSON.parse(JSON.stringify(S().project)) }
      })
    } finally { await app.close() }
  } finally { await reference.close() }
  ok(old.clips.some(c => c.effects.some(e => e.type === 'dof')), `эталон ${'4093985'}: в старом проекте есть «Глубина резкости»`)
  await h.reset([1200, 900])
  await h.page.locator('input[type=file]').first().setInputFiles(photoFile())
  await h.page.waitForFunction(() => window.__editor.getState().clips.length === 1 && !window.__editor.getState().importing)
  const migrated = await h.ev(async ({ old }) => {
    const doc = await import('/src/lib/persist/doc.ts'), S = window.__editor.getState(), asset = S.clips[0].assetId
    const clips = old.clips.map(c => doc.reviveClip({ ...c, ...(c.assetId ? { assetId: asset } : {}) }, S.project)).filter(Boolean)
    window.__editor.setState({ clips, selection: [] })
    const png = await window.__frame.framePng(0)
    const decode = async b64 => { const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()); const cv = new OffscreenCanvas(bmp.width, bmp.height), cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0); return cx.getImageData(0, 0, bmp.width, bmp.height).data }
    const A = await decode(old.png), B = await decode(png)
    let max = 0, count = 0
    for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); if (d > 1) count++; max = Math.max(max, d) }
    const c = window.__editor.getState().clips
    return { max, count, len: A.length === B.length, fx: c.some(c => c.effects.some(e => e.type === 'dof')), block: c.filter(c => (c.props['depth.blur']?.v ?? 0) > 0).length, png }
  }, { old })
  fs.writeFileSync(path.join(OUT, 'v3-k5-legacy.png'), Buffer.from(migrated.png, 'base64'))
  ok(!migrated.fx && migrated.block === 2, `эффект переведён в блок «Глубина» у папки и наклонённого фото: ${migrated.block} блока, эффекта нет`)
  ok(migrated.len && migrated.max <= 1, `старый проект даёт тот же кадр ±1 уровень: наибольшая разница ${migrated.max}, каналов больше 1 — ${migrated.count}`)

  section('Повтор и перезагрузка')
  // Лента-кольцо в движении: глубина, фокус на главной и края вместе
  const again = await photos(h, 8, [1920, 1080])
  await h.select(again); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  await form('ring'); await seat('Лентой'); await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 0); await fit()
  await page.locator('[data-carousel-mode="drive"]').click(); await h.wait()
  await openDepth()
  await number('depth.dark', 50); await number('depth.blur', 30)
  await page.locator('[data-carousel-edges] [data-disclosure="Края"] > button').click(); await h.wait()
  await page.locator('[data-carousel-edges-on] [role=switch]').click(); await h.wait(200)
  await h.stable(10)
  await h.reloadKeeps(10)
})
