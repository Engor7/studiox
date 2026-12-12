/// K4: собрать кольцо и спираль ручками, проверить проекцию, направление тяги и одну отмену на жест.
import path from 'node:path'
import { smoke, ok, section, OUT } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__carousel?.handlesOf)
  const photo = await h.photo()
  const images = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return Array.from({ length: 10 }, (_, i) => {
      const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 400
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + i % 4 * 0.12), sw = sh * 1.5
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 9) / 8, (image.height - sh) * (i % 3) / 2, sw, sh, 0, 0, 600, 400)
      ctx.fillStyle = '#10121be0'; ctx.fillRect(14, 14, 66, 60)
      ctx.fillStyle = '#fff'; ctx.font = 'bold 42px sans-serif'; ctx.fillText(String(i + 1), 23, 60)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, photo)
  await h.reset([1920, 1080])
  const ids = []
  for (const [i, data] of images.entries()) {
    await page.locator('input[type=file]').first().setInputFiles({ name: `Берег ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })
    await page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
    await h.patch(ids.at(-1), { start: 0, duration: 8 })
  }
  await h.select(ids); await h.wait(); await page.locator('[data-carousel-create]').click(); await h.wait()
  // Ручкам не нужна библиотека готовых: свернуть, чтобы мышь после тяги не примеряла виды
  await page.locator('[data-carousel-presets]').click(); await h.wait()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  const form = async f => { await page.locator('[data-carousel-forms] select').selectOption(`${f}`); await h.wait(); await page.locator('[data-carousel-fit]').click(); await h.wait() }
  const states = []
  const state = async label => states.push({ png: await h.ev(() => window.__frame.framePng(0)), label })
  const read = () => h.ev(id => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === id)
    return JSON.stringify({ props: g.props, carousel: g.carousel })
  }, group)
  const undo = async () => { await page.keyboard.press('Meta+z'); await h.wait() }
  const redo = async () => { await page.keyboard.press('Meta+Shift+z'); await h.wait() }
  const placeValue = async (id, path, value) => {
    const points = await h.ev(({ group, id, path, value }) => {
      const s = window.__editor.getState(), P = s.project, C = window.__carousel, g = s.clips.find(c => c.id === group)
      const c = window.__anim.setPropValue(g, path, value, s.time, P.fps), clips = s.clips.map(x => x.id === group ? c : x)
      return [[s.clips, g], [clips, c]].map(([clips, c]) => {
        const h = C.handlesOf(clips, c, s.time, P.fps, P).handles.find(h => h.id === id), p = window.__space.toScreen(window.__space.framePose(P), h.world, P)
        return [p.x / P.width, p.y / P.height]
      })
    }, { group, id, path, value })
    await h.drag(points[0], points[1]); await h.wait()
  }
  const data = (id, path) => h.ev(({ group, id, path }) => {
    const s = window.__editor.getState(), P = s.project, C = window.__carousel, T = window.__transform, S = window.__space, g = s.clips.find(c => c.id === group)
    const screen = p => S.toScreen(S.framePose(P), p, P)
    const geom = C.handlesOf(s.clips, g, s.time, P.fps, P), handle = geom.handles.find(h => h.id === id)
    if (!handle) throw new Error(`Нет ручки ${id}`)
    const q = screen(handle.world), v = window.__anim.valueAt(g, path, s.time, P.fps)
    let changed = Array.isArray(v) ? v.map((x, i) => path === 'scale' || i < 2 ? x * 1.01 : x) : v + Math.max(1, Math.abs(v) * 0.01)
    const candidate = window.__anim.setPropValue(g, path, changed, s.time, P.fps), clips = s.clips.map(c => c.id === group ? candidate : c)
    const next = C.handlesOf(clips, candidate, s.time, P.fps, P).handles.find(h => h.id === id)
    const b = screen(next.world), delta = [b.x - q.x, b.y - q.y], len = Math.hypot(...delta)
    // Независимое совпадение с геометрией: путь / угол настоящей карточки / общая рамка.
    let error = Infinity
    const places = C.carouselPlaces(s.clips, g, s.time, P.fps, P), W = T.worldMat4(s.clips, g, s.time, P.fps, P)
    if (['radius', 'tilt', 'rise', 'direction', 'wave', 'gap'].includes(handle.kind) && places.path) {
      const pth = places.path
      const radius = window.__anim.numAt(g, 'car.radius', s.time, P.fps), rise = window.__anim.numAt(g, 'car.rise', s.time, P.fps)
      const reach = pth.closed ? pth.length : Math.max(...places.cards.map(c => Math.abs(c.s) + c.half), Math.hypot(Math.PI * 2 * radius, rise))
      for (let i = 0; i <= 8192; i++) {
        const p = pth.at(-reach + reach * 2 * i / 8192).p, b = screen(T.applyMat4(W, ...T.applyMat4(places.base, ...p)))
        error = Math.min(error, Math.hypot(b.x - q.x, b.y - q.y))
      }
    } else if (handle.kind === 'card') {
      const main = [...places.cards].sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0], c = main.clip
      const dims = C.cardSize(c, s.time, P.fps, P), m = T.worldMat4(s.clips, c, s.time, P.fps, P)
      let p = [dims[0] / 2, -dims[1] / 2, 0]
      if (main.ribbon) {
        const tf = T.evalTransform(c, s.time, P.fps, P, T.parentMat4(s.clips, c, s.time, P.fps, P), s.clips)
        p = C.ribbonLocal(main.ribbon, C.ribbonFrame(tf, P), ...p)
      }
      const b = screen(T.applyMat4(m, ...p)); error = Math.hypot(b.x - q.x, b.y - q.y)
    } else if (handle.kind === 'size') {
      const p = document.querySelector('[data-carousel-bounds]').points[Number(id.split(':')[1])]
      const svg = document.querySelector('[data-carousel-overlay]').getBoundingClientRect(), k = svg.width / P.width
      error = Math.hypot(p.x / k - q.x, p.y / k - q.y)
    } else if (handle.kind === 'radius') {
      const local = T.applyMat4(T.invMat4(places.base), ...T.applyMat4(T.invMat4(W), ...handle.world))
      error = Math.abs(Math.hypot(local[0], local[1]) - window.__anim.numAt(g, 'car.radius', s.time, P.fps))
    }
    return { from: [q.x / P.width, q.y / P.height], delta: delta.map(x => x / len), error, value: v }
  }, { group, id, path })
  const gesture = async (id, path, { mods = [], keep = false } = {}) => {
    const before = await read(), d = await data(id, path)
    ok(d.error < 2, `${id}: ручка на геометрии, ошибка ${d.error.toFixed(3)} px проекта`)
    const to = [d.from[0] + d.delta[0] * 0.05, d.from[1] + d.delta[1] * 0.05 * 1920 / 1080]
    const at = await h.at(...d.from)
    const hit = await h.ev(({ at, id }) => document.elementFromPoint(at.x, at.y)?.closest(`[data-carousel-handle="${id}"]`)?.getAttribute('data-carousel-handle'), { at, id })
    if (hit !== id) {
      const detail = await h.ev(({ at, id }) => {
        const el = document.elementFromPoint(at.x, at.y), knob = document.querySelector(`[data-carousel-handle="${id}"]`)
        return { hit: el?.outerHTML.slice(0, 300), knob: knob?.getBoundingClientRect().toJSON(), at }
      }, { at, id })
      await h.shot('v3-k4-miss')
      throw new Error(`Ручку ${id} нельзя схватить: ${JSON.stringify(detail)}`)
    }
    await h.drag(d.from, to, { mods }); await h.wait()
    const after = await read(), value = await h.ev(({ group, path }) => { const s = window.__editor.getState(); return window.__anim.valueAt(s.clips.find(c => c.id === group), path, s.time, s.project.fps) }, { group, path })
    const a = Array.isArray(d.value) ? d.value[0] : d.value, b = Array.isArray(value) ? value[0] : value
    ok(b > a + 1e-4, `${id}: тяга на 0,05 кадра увеличивает ${path}: ${a.toFixed(3)} → ${b.toFixed(3)}`)
    await undo()
    ok(await read() === before, `${id}: одна отмена возвращает весь жест`)
    if (keep) { await redo(); ok(await read() === after, `${id}: повтор возвращает результат`) }
    return b
  }

  section('Проба опасного места: радиус из замыкания и обратная проекция под перспективой')
  await form('ring')
  await page.locator('[data-carousel-seat]').getByText('Лентой', { exact: true }).click()
  await page.locator('[data-carousel-close] [role=switch]').click()
  await page.locator('[data-carousel-fit]').click(); await h.wait()
  // У замкнутого кольца исходное число радиуса отличается: проверяем настоящее изменение размера изображения.
  const beforeRadius = await h.ev(id => { const s = window.__editor.getState(), g = s.clips.find(c => c.id === id); return window.__carousel.carouselPlaces(s.clips, g, 0, 30, s.project).path.length }, group)
  const radius = await data('radius', 'car.gap')
  await h.drag(radius.from, [radius.from[0] + 0.05, radius.from[1]])
  await h.wait()
  ok(await h.ev(({ group, beforeRadius }) => { const s = window.__editor.getState(), g = s.clips.find(c => c.id === group); return !g.carousel.close && window.__carousel.carouselPlaces(s.clips, g, 0, 30, s.project).path.length > beforeRadius }, { group, beforeRadius }), 'тяга радиуса выключает замыкание и увеличивает реальное кольцо')
  await undo(); ok((await h.clip(group)).carousel.close, 'одна отмена возвращает замыкание и радиус')
  // Дальше кольцо с ручным радиусом: все действия настройки выполняются мышью.
  await page.locator('[data-carousel-close] [role=switch]').click(); await h.wait()
  await state('Кольцо · исходное')
  await gesture('radius', 'car.radius', { keep: true })
  await state('Радиус')
  await gesture('tilt', 'car.tilt', { keep: true })
  await state('Наклон')
  await gesture('card', 'car.cell')
  const cardSize = await data('card', 'car.cell')
  await h.drag(cardSize.from, [cardSize.from[0] - cardSize.delta[0] * 0.025, cardSize.from[1] - cardSize.delta[1] * 0.025 * 1920 / 1080]); await h.wait()
  await state('Размер карточки')
  await gesture('gap', 'car.gap', { keep: true })
  await state('Отступ')
  await gesture('size:2', 'scale')
  for (const corner of [0, 1, 3]) await gesture(`size:${corner}`, 'scale')
  // Заканчиваем почти сомкнутым кольцом, как в образце: после пробы большого отступа убираем наложение на шве.
  await h.ev(id => window.__keys.writeProp(id, 'car.gap', 20), group); await h.wait()
  const closingRadius = await h.ev(id => { const s = window.__editor.getState(), g = s.clips.find(c => c.id === id); return window.__carousel.carouselPlaces(s.clips, g, s.time, s.project.fps, s.project).cards.reduce((sum, c) => sum + c.w + 20, 0) / (2 * Math.PI) }, group)
  await placeValue('radius', 'car.radius', closingRadius)
  const resize = await data('size:2', 'scale')
  await h.drag(resize.from, [resize.from[0] - resize.delta[0] * 0.06, resize.from[1] - resize.delta[1] * 0.06 * 1920 / 1080]); await h.wait()
  await state('Общий размер · готово')
  await page.locator('[data-carousel-handle="tilt"]').hover()
  await h.shot('v3-k4-window')
  await writeStrip(page, path.join(OUT, 'v3-k4-ring.png'), states.splice(0), { cols: 3 })

  section('Спираль: высота витка и радиус')
  await form('helix')
  await state('Спираль · исходное')
  await gesture('rise', 'car.rise', { keep: true })
  await state('Высота витка')
  await gesture('radius', 'car.radius', { keep: true })
  await state('Радиус спирали')
  await page.locator('[data-carousel-fit]').click(); await h.wait()
  await h.shot('v3-k4-helix-window')
  await writeStrip(page, path.join(OUT, 'v3-k4-helix.png'), states.splice(0), { cols: 3 })

  section('Волна и направление, ⇧ по 15°, свободный размер')
  await form('wave')
  await gesture('wave', 'car.amp')
  await gesture('wave', 'car.waveLen')
  await gesture('direction', 'car.dir')
  const direction = await data('direction', 'car.dir')
  await h.drag(direction.from, [direction.from[0] + direction.delta[0] * 0.15, direction.from[1] + direction.delta[1] * 0.15 * 1920 / 1080], { mods: ['Shift'] }); await h.wait()
  const angle = (await h.clip(group)).props['car.dir'].v
  ok(angle !== 0 && Math.abs(angle / 15 - Math.round(angle / 15)) < 1e-6, `⇧ привязывает направление к 15°: ${angle}°`)
  await undo()
  await gesture('size:2', 'scale', { mods: ['Shift'] })
  await h.shot('v3-k4-wave-window')
  for (const f of ['line', 'arc', 'circle', 'sphere']) {
    await form(f)
    await gesture(f === 'line' ? 'direction' : 'radius', f === 'line' ? 'car.dir' : 'car.radius')
  }
  section('Линза: радиус и наклон')
  await form('lens')
  await gesture('radius', 'car.radius')
  const tilt = await gesture('tilt', 'car.tilt')
  ok(tilt < 89, 'короткая тяга наклона не упирается в ограничитель')
  await h.shot('v3-k4-lens-window')
  section('Ключи, собственный поворот карточки, вход в папку')
  await form('ring')
  await h.keys(group, 'car.radius', [[0, 600], [60, 800]])
  await h.ev(() => window.__playback.seek(1)); await h.wait()
  await gesture('radius', 'car.radius', { keep: true })
  const keyed = await h.clip(group)
  ok(keyed.props['car.radius'].keys.length === 3 && keyed.props['car.radius'].keys[1].f === 30, 'ручка пишет ключ в текущем кадре')
  await h.set(group, 'rotation', [12, 18, -8]); await h.wait()
  await gesture('radius', 'car.radius')
  const mainId = await h.ev(id => { const s = window.__editor.getState(), g = s.clips.find(c => c.id === id); return [...window.__carousel.carouselPlaces(s.clips, g, s.time, s.project.fps, s.project).cards].sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0].clip.id }, group)
  await h.set(mainId, 'rotation', [12, 18, 7]); await h.wait()
  await gesture('card', 'car.cell')
  await h.strip('v3-k4-keyed', [0, 15, 30, 45, 60], { cols: 5 })
  const card = await h.ev(id => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === id), places = window.__carousel.carouselPlaces(s.clips, g, s.time, s.project.fps, s.project)
    const c = [...places.cards].sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0], p = window.__transform.applyMat4(window.__transform.worldMat4(s.clips, c.clip, s.time, s.project.fps, s.project), 0, 0, 0)
    return window.__space.toScreen(window.__space.framePose(s.project), p, s.project)
  }, group)
  const point = await h.at(card.x / 1920, card.y / 1080)
  await page.mouse.dblclick(point.x, point.y); await h.wait()
  ok(!(await h.ev(() => window.__editor.getState().selection)).includes(group) && await page.locator('[data-carousel-overlay]').count() === 0, 'двойной клик входит в карточку, ручки папки не мешают')
  await h.select(group); await h.reloadKeeps(30)
})
