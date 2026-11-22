// K1: карусель — особая папка. Сценарии мышью: кольцо, спираль, ряд → диагональ → дуга, обычная папка; места по хуку __carousel.
import path from 'node:path'
import { ok, section, smoke, OUT } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

/** Двенадцать настоящих фото разных пропорций: вырезки одной фотографии. */
async function photos(h, count = 12) {
  const original = await h.photo()
  const data = await h.ev(({ id, count }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    const ratios = [0.75, 1, 0.62, 1.33, 0.8, 0.56, 1.5, 0.7, 0.9, 1.2, 0.66, 1.1]
    return Array.from({ length: count }, (_, i) => {
      const r = ratios[i % ratios.length], canvas = document.createElement('canvas')
      canvas.height = 480
      canvas.width = Math.round(480 * r)
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + (i % 5) * 0.1), sw = Math.min(image.width, sh * r)
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 11) / 10, (image.height - sh) * ((i * 3) % 5) / 4, sw, sh, 0, 0, canvas.width, canvas.height)
      // Номер в углу: на раскадровке видно порядок карточек
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(0, 0, 92, 72)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 54px sans-serif'
      ctx.fillText(String(i + 1), 12, 56)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, { id: original, count })
  await h.reset([1080, 1920])
  const ids = []
  for (const [i, b64] of data.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Фото ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
  }
  for (const id of ids) await h.ev(id => window.__editor.getState().updateClip(id, { start: 0, duration: 4 }), id)
  return ids
}

/** Места карточек в кадре 0: геометрия пути и рамка в кадре камеры. */
const places = (h, group, frame = 0) => h.ev(({ group, frame }) => {
  const s = window.__editor.getState(), P = s.project, fps = P.fps, t = frame / fps
  const g = s.clips.find(c => c.id === group), C = window.__carousel, T = window.__transform, S = window.__space
  const p = C.carouselPlaces(s.clips, g, t, fps, P)
  const pose = S.framePose(P), world = T.worldMat4(s.clips, g, t, fps, P)
  const cards = p.cards.map(c => {
    const m = T.worldMat4(s.clips, c.clip, t, fps, P), size = C.cardSize(c.clip, t, fps, P)
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => S.toScreen(pose, T.applyMat4(m, x * size[0] / 2, y * size[1] / 2, 0), P))
    // Края карточки по её ширине в осях карусели: проверка мест по настоящей геометрии, а не по числам расчёта
    const local = T.invMat4(world)
    const edge = x => { const w = T.applyMat4(m, x * size[0] / 2, 0, 0); return T.applyMat4(local, ...w) }
    const local4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => { const w = T.applyMat4(m, x * size[0] / 2, y * size[1] / 2, 0); return T.applyMat4(local, ...w) })
    return { id: c.clip.id, s: c.s, half: c.half, w: c.w, h: c.h, opacity: c.opacity, corners, local4, left: edge(-1), right: edge(1) }
  })
  const num = k => window.__anim.numAt(g, k, t, fps)
  return { cards, radius: num('car.radius'), rise: num('car.rise'), dir: num('car.dir'), gap: num('car.gap'), pitch: p.pitch, wrap: p.wrap, scale: T.evalTransform(g, t, fps, P, T.IDENT4, s.clips).scale[0], form: g.carousel.form, W: P.width, H: P.height }
}, { group, frame })

const fill = pl => {
  const xs = pl.cards.filter(c => c.opacity > 0.01).flatMap(c => c.corners.map(q => q.x)), ys = pl.cards.filter(c => c.opacity > 0.01).flatMap(c => c.corners.map(q => q.y))
  return Math.max((Math.max(...xs) - Math.min(...xs)) / pl.W, (Math.max(...ys) - Math.min(...ys)) / pl.H)
}

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__carousel && !!window.__groups && !!window.__transform && !!window.__space)
  await h.reset([1080, 1920])
  const ids = await photos(h)

  section('Сценарий 1: кольцо как у agenciex')
  await h.select(ids)
  await h.wait(200)
  await h.page.locator('[data-carousel-create]').click()
  await h.page.waitForFunction(() => window.__editor.getState().clips.some(c => c.kind === 'group' && c.carousel))
  const group = await h.ev(() => window.__editor.getState().clips.find(c => c.kind === 'group' && c.carousel).id)
  const made = await h.clip(group)
  ok(made.name === 'Карусель' && made.carousel.form === 'line', `карусель создана из выделения: «${made.name}», форма ${made.carousel.form}`)
  await h.wait(300)
  await h.page.locator('[data-carousel-forms] select').selectOption('ring')
  await h.wait(300)
  await h.page.locator('[data-carousel-panel] [role=switch]').first().click()
  const tilt = h.page.locator('[data-prop="car.tilt"] [data-numfield]').first()
  await tilt.click()
  await h.page.keyboard.press('Meta+A')
  await h.page.keyboard.type('14')
  await h.page.keyboard.press('Enter')
  await h.wait(300)
  await h.page.locator('[data-carousel-fit]').click()
  await h.wait(300)
  const ring = await h.clip(group)
  ok(ring.carousel.form === 'ring' && ring.carousel.close, `кольцо сомкнуто: ${ring.carousel.form}, close=${ring.carousel.close}`)
  await h.png('v3-k1-ring', 0)
  await h.shot('v3-k1-panel')

  section('Сценарий 2: спираль')
  await h.page.locator('[data-carousel-forms] select').selectOption('helix')
  await h.wait(300)
  const turn = h.page.locator('[data-carousel-hint="helix"] [data-numfield]').first()
  await turn.click()
  await h.page.keyboard.press('Meta+A')
  await h.page.keyboard.type('6')
  await h.page.keyboard.press('Enter')
  await h.wait(300)
  await h.page.locator('[data-carousel-fit]').click()
  await h.wait(300)
  await h.png('v3-k1-helix', 0)

  section('Сценарий 3: ряд → диагональ → дуга')
  await h.page.locator('[data-carousel-forms] select').selectOption('line')
  await h.wait(300)
  await h.png('v3-k1-line', 0)
  const dir = h.page.locator('[data-prop="car.dir"] [data-numfield]').first()
  await dir.click()
  await h.page.keyboard.press('Meta+A')
  await h.page.keyboard.type('-20')
  await h.page.keyboard.press('Enter')
  await h.wait(200)
  await h.page.locator('[data-carousel-fit]').click()
  await h.wait(300)
  await h.png('v3-k1-diag', 0)
  await h.page.locator('[data-carousel-forms] select').selectOption('arc')
  await h.wait(300)
  await h.png('v3-k1-arc', 0)

  const fs = await import('node:fs')
  const tile = (name, label) => ({ png: fs.readFileSync(path.join(OUT, `${name}.png`)).toString('base64'), label })
  await writeStrip(h.page, path.join(OUT, 'v3-k1-forms.png'), [tile('v3-k1-line', 'Прямая'), tile('v3-k1-diag', 'Направление −20°'), tile('v3-k1-arc', 'Дуга')], { cols: 3 })
  const undoForm = await h.ev(() => { window.__history.undo(); return window.__editor.getState().clips.find(c => c.kind === 'group').carousel.form })
  ok(undoForm === 'line', `смена формы отменяется одним шагом: ${undoForm}`)
  await h.ev(() => window.__history.redo())

  section('Зазор между краями соседей по пути — «Отступ»')
  const unwrap = a => Math.atan2(Math.sin(a), Math.cos(a))
  const param = {
    line: (pl, q) => q[0] * Math.cos(pl.dir * Math.PI / 180) + q[1] * Math.sin(pl.dir * Math.PI / 180),
    arc: (pl, q, c) => c.s + pl.radius * unwrap(Math.atan2(q[0], pl.radius - q[1]) - c.s / pl.radius),
    ring: (pl, q, c) => c.s + pl.radius * unwrap(Math.atan2(q[0], -q[2]) - c.s / pl.radius),
    helix: (pl, q, c) => { const ca = 2 * Math.PI * pl.radius / Math.hypot(2 * Math.PI * pl.radius, pl.rise); return c.s + pl.radius / ca * unwrap(Math.atan2(q[0], -q[2]) - c.s * ca / pl.radius) },
  }
  for (const form of ['line', 'arc', 'ring', 'helix']) {
    await h.page.locator('[data-carousel-forms] select').selectOption(`${form}`)
    await h.wait(200)
    await h.set(group, 'car.tilt', 0)
    await h.set(group, 'car.gap', 26)
    if (form === 'ring') await h.patch(group, { carousel: { ...(await h.clip(group)).carousel, close: true } })
    const pl = await places(h, group)
    const f = param[form]
    // Прямая лицом к зрителю: край — дальний угол по направлению; на кривых жёсткая карточка касается пути серединой края
    const ends = pl.cards.map(c => form === 'line' ? [Math.min(...c.local4.map(q => f(pl, q, c))), Math.max(...c.local4.map(q => f(pl, q, c)))] : [f(pl, c.left, c), f(pl, c.right, c)])
    const order = pl.cards.map((c, i) => i).sort((a, b) => pl.cards[a].s - pl.cards[b].s)
    let worst = 0
    for (let k = 1; k < order.length; k++) worst = Math.max(worst, Math.abs((ends[order[k]][0] - ends[order[k - 1]][1]) - pl.gap) * pl.scale)
    if (form === 'ring') {
      const first = ends[order[0]], last = ends[order.at(-1)]
      const seam = (first[0] + 2 * Math.PI * pl.radius) - last[1]
      ok(Math.abs(seam - pl.gap) * pl.scale <= 0.5, `кольцо «Сомкнуть»: зазор на стыке ${(seam * pl.scale).toFixed(3)} px при отступе ${(pl.gap * pl.scale).toFixed(3)} px`)
    }
    ok(worst <= 0.5, `${form}: зазор между краями соседей отличается от «Отступа» не больше чем на ${worst.toFixed(3)} px`)
  }

  section('Все десять форм вписаны в кадр')
  for (const form of ['line', 'arc', 'circle', 'wave', 'ring', 'helix', 'stack', 'sphere']) {
    await h.page.locator('[data-carousel-forms] select').selectOption(`${form}`)
    await h.wait(250)
    const pl = await places(h, group)
    const k = fill(pl)
    ok(k >= 0.6 && k <= 0.94, `${form}: рамка карточек занимает ${(k * 100).toFixed(1)}% кадра по большей стороне`)
    await h.png(`v3-k1-form-${form}`, 0)
  }

  section('«По кругу»: шов за кадром')
  await h.page.locator('[data-carousel-forms] select').selectOption('line')
  await h.wait(200)
  await h.set(group, 'car.dir', 0)
  await h.page.locator('[data-carousel-loop] [role=switch]').click()
  await h.ev(id => { const g = window.__editor.getState().clips.find(c => c.id === id); window.__keys.writeProp(id, 'scale', g.props.scale.v.map(v => v * 3)) }, group)
  await h.keys(group, 'car.pos', [[0, 0], [60, 12]])
  const inFrame = c => { const xs = c.corners.map(q => q.x), ys = c.corners.map(q => q.y); return Math.max(...xs) > 0 && Math.min(...xs) < 1080 && Math.max(...ys) > 0 && Math.min(...ys) < 1920 }
  const touches = c => { const xs = c.corners.map(q => q.x); return Math.min(...xs) < 1 || Math.max(...xs) > 1079 }
  let prev = null, jumps = 0, inner = 0, counts = []
  for (let f = 0; f <= 60; f++) {
    const pl = await places(h, group, f)
    const seen = new Map(pl.cards.filter(inFrame).map(c => [c.id, c]))
    counts.push(seen.size)
    if (prev) {
      if (Math.abs(seen.size - prev.size) > 1) jumps++
      for (const id of [...seen.keys()].filter(id => !prev.has(id))) if (!touches(seen.get(id))) inner++
      for (const id of [...prev.keys()].filter(id => !seen.has(id))) if (!touches(prev.get(id))) inner++
    }
    prev = seen
  }
  ok(jumps === 0, `число видимых карточек меняется не больше чем на одну за кадр: ${counts.join(' ')}`)
  ok(inner === 0, `карточки появляются и уходят только у края кадра: внутри ${inner}`)
  await h.strip('v3-k1-loop', [0, 8, 16, 24, 32, 40, 48, 56])

  section('Сделать папкой: карточки остаются на месте')
  await h.ev(() => window.__playback.seek(20 / 30))
  const worlds = () => h.ev(ids => { const s = window.__editor.getState(); return ids.map(id => window.__transform.worldMat4(s.clips, s.clips.find(c => c.id === id), 20 / 30, 30, s.project)) }, ids)
  const before = await worlds()
  await h.select([group])
  await h.wait(200)
  await h.page.locator('[data-carousel-folder]').click()
  await h.wait(300)
  const folder = await h.clip(group)
  ok(folder.carousel === null && folder.name === 'Папка' && !Object.keys(folder.props).some(k => k.startsWith('car.')), `стала обычной папкой: «${folder.name}»`)
  const after = await worlds()
  // Матрицы карточек в мире: сдвиг углов карточки не больше 0,01 px
  const moved = Math.max(...before.map((m, i) => Math.max(...[[-200, -200], [200, 200]].map(([x, y]) => Math.hypot(...[0, 1, 2].map(k => (m[k] * x + m[4 + k] * y + m[12 + k]) - (after[i][k] * x + after[i][4 + k] * y + after[i][12 + k])))))))
  ok(moved < 0.01, `после «Сделать папкой» карточки на тех же местах: сдвиг ${moved.toExponential(2)} px`)

  section('Сценарий 4: обычная папка')
  await h.select([group])
  await h.ev(() => window.__groups.ungroupSelection())
  await h.select(ids)
  await h.wait(200)
  await h.page.locator('[data-group-selection]').click()
  await h.wait(300)
  const plain = await h.ev(() => window.__editor.getState().clips.find(c => c.kind === 'group'))
  ok(plain && plain.carousel === null && plain.name === 'Папка', 'кнопка «Папка» создала обычную папку')
  ok(await h.page.locator('[data-carousel-panel]').count() === 0, 'у обычной папки нет блока формы')
  await h.page.locator('[data-carousel-make]').click()
  await h.wait(300)
  ok(await h.page.locator('[data-carousel-forms]').count() === 1, '«Сделать каруселью» — блок формы появился')

  section('Старый проект с раскладкой «Кольцо 3D»')
  const legacy = await h.ev(async () => {
    const { reviveClip } = await import('/src/lib/persist/doc.ts')
    const s = window.__editor.getState(), g = s.clips.find(c => c.kind === 'group')
    const raw = JSON.parse(JSON.stringify(g))
    delete raw.carousel
    raw.layout = { kind: 'ring', orient: 'radial', loop: false, stepped: false, ribbon: false, fitCell: null }
    raw.props = Object.fromEntries(Object.entries(raw.props).filter(([k]) => !k.startsWith('car.')))
    raw.props['lay.radius'] = { v: 680, keys: [] }
    raw.props['lay.cell'] = { v: [360, 240, 0], keys: [] }
    raw.props['lay.speed'] = { v: 0.25, keys: [] }
    raw.props['lay.shift'] = { v: 0, keys: [] }
    const c = reviveClip(raw, s.project)
    const times = [0, 15, 30, 60].map(f => c.start + f / s.project.fps)
    return { form: c.carousel?.form, seat: c.carousel?.seat, motion: c.carousel?.motion, radius: c.props['car.radius']?.v, cell: c.props['car.cell']?.v, layout: 'layout' in c,
      motionError: Math.max(...times.map(t => Math.abs(window.__carousel.positionAt(c, t, s.project.fps) - t * 0.25))) }
  })
  ok(legacy.form === 'ring' && legacy.radius === 680 && legacy.cell[0] === 360 && legacy.seat === 'path' && legacy.motion === 'keys' && legacy.motionError < 1e-8 && !legacy.layout,
    `открылся каруселью: ${legacy.form}, радиус ${legacy.radius}, карточка ${legacy.cell}, посадка ${legacy.seat}, движение ${legacy.motion}, ошибка прежнего хода ${legacy.motionError}`)

  section('Воспроизведение 24 карточек')
  await h.reset([1080, 1920])
  const many = await photos(h, 24)
  await h.select(many)
  await h.wait(200)
  await h.page.locator('[data-carousel-create]').click()
  await h.wait(300)
  await h.page.locator('[data-carousel-forms] select').selectOption('ring')
  await h.wait(300)
  const big = await h.ev(() => window.__editor.getState().clips.find(c => c.kind === 'group').id)
  await h.set(big, 'car.speed', 0.5)
  await h.patch(big, { carousel: { ...(await h.clip(big)).carousel, motion: 'drive' } })
  await h.select([])
  await h.wait(400)
  const ms = await h.ev(async () => {
    window.__playback.seek(0)
    window.__playback.play()
    await new Promise(r => setTimeout(r, 400))
    const times = []
    let last = performance.now()
    const t0 = last
    await new Promise(done => {
      const tick = now => { times.push(now - last); last = now; if (now - t0 < 3000) requestAnimationFrame(tick); else done() }
      requestAnimationFrame(tick)
    })
    window.__playback.pause()
    return times.reduce((a, b) => a + b, 0) / times.length
  })
  ok(ms <= 20, `средний кадр превью ${ms.toFixed(2)} мс (${(1000 / ms).toFixed(1)} к/с)`)
  await h.strip('v3-k1-ring24', [0, 10, 20, 30, 40, 50, 60, 70])

  await h.stable(10)
  await h.reloadKeeps(10)
})
