/// Плавность «Краёв» при смене карточек. Порядок обхода сверяем с проекцией в кадре.
import { smoke, ok, section } from './smoke.mjs'
import { cards, exportMatches } from './carousel-photos.mjs'

await smoke(async h => {
  const page = h.page
  const ids = await cards(h, 9, [800, 500])
  await h.select(ids)
  await page.locator('[data-carousel-create]').click()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  const preset = async id => {
    if (!await page.locator('[data-carousel-library]').count()) await page.locator('[data-carousel-presets]').click()
    await page.locator(`[data-carousel-preset="${id}"]`).click()
    await page.mouse.move(10, 10)
    await page.locator('[data-carousel-presets]').click()
  }
  const phase = side => page.locator(`[data-carousel-phase="${side}"]`).click()
  const edge = async (side, kind) => {
    await phase(side)
    await page.locator(`[data-carousel-effect="${side}"]`).selectOption(kind)
  }
  const direction = (side, value) => page.locator(`[data-carousel-orbit="${side}"] [data-value="${value}"]`).click()

  section('Складка и края')
  await preset('fold')
  const frames = Array.from({ length: 18 }, (_, i) => 27 + i)
  await h.strip('carousel-fold', frames, { cols: 4, width: 340 })
  // По разные стороны центра, при сдвиге намного меньше пикселя, допустимо только округление 8-битного цвета.
  for (const dir of [0, 90, 35]) {
    await h.set(group, 'car.dir', dir)
    await h.set(group, 'car.pos', -0.00001)
    await h.snap('minus')
    await h.set(group, 'car.pos', 0.00001)
    await h.snap('plus')
    const { max } = await h.diff('minus', 'plus')
    ok(max <= 1, `проход через центр под углом ${dir}°, скачок не больше ${max} уровня`)
  }
  await h.set(group, 'car.dir', 0)
  await h.set(group, 'car.pos', 0)
  ok(await exportMatches(h, [27, 28, 34, 35, 44, 45]), 'смаз во время смены совпадает с экспортом до байта')
  const fold = await h.clip(group)
  const sample = [27, 30, 33, 34, 35, 36, 39, 42, 45]
  for (const f of sample) await h.snap('on' + f, f)
  await h.patch(group, { carousel: { ...fold.carousel, edges: false } })
  for (const f of sample) {
    await h.snap('off', f)
    const diff = await h.ev(f => {
      const { data: a, W, H } = window.__snaps['on' + f], b = window.__snaps.off.data
      const means = [0, 0]
      for (let y = H / 2 - 60; y < H / 2 + 60; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        for (let k = 0; k < 3; k++) means[+(x >= W / 2)] += Math.abs(a[i + k] - b[i + k]) / (120 * W / 2 * 3)
      }
      return means
    }, f)
    // На каждой стороне действие должно быть сильнее погрешности округления цвета (1 уровень) на всём переезде.
    ok(diff.every(v => v > 1), `кадр ${f}, вклад краёв слева и справа ${diff.map(v => v.toFixed(2)).join(' / ')}`)
  }

  section('Обход с выбранной карточки')
  await preset('ringTop')
  await phase('show')
  await page.locator('[data-carousel-card]').selectOption('2')
  await edge('enter', 'orbit')
  await h.set(group, 'car.inDur', 2)
  await h.set(group, 'car.stagger', 0.8)
  const panel = page.locator('[data-carousel-motion]')
  await panel.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await h.wait(180)
  await panel.screenshot({ path: 'e2e/out/carousel-orbit-panel.png' })
  const order = async (side, clockwise, name, first) => {
    const result = await h.ev(({ group, side }) => {
      const s = window.__editor.getState(), P = s.project, g = s.clips.find(c => c.id === group)
      const T = window.__transform, S = window.__space
      const at = f => window.__carousel.carouselPlaces(s.clips, g, f / P.fps, P.fps, P).cards
      const enter = side === 'enter', frame = enter ? 60 : 179, full = at(frame)
      const W = T.worldMat4(s.clips, g, frame / P.fps, P.fps, P)
      const pts = full.map(c => S.toScreen(S.framePose(P), T.applyMat4(W, ...c.p), P))
      const x = pts.reduce((sum, p) => sum + p.x / pts.length, 0), y = pts.reduce((sum, p) => sum + p.y / pts.length, 0)
      const times = Array(full.length).fill(-1)
      for (let i = 0; i <= 60; i++) {
        for (const c of at(enter ? i : frame + i)) {
          if (times[c.index] < 0 && (enter ? c.opacity > 0 : c.opacity === 0)) times[c.index] = i
        }
      }
      const indices = full.map(c => c.index).sort((a, b) => times[a] - times[b])
      const angle = indices.map(i => Math.atan2(pts[i].y - y, pts[i].x - x))
      const turns = angle.map((a, i) => Math.sin(angle[(i + 1) % angle.length] - a))
      return { indices, times, turns, main: full.toSorted((a, b) => Math.abs(a.d) - Math.abs(b.d))[0].index }
    }, { group, side })
    ok(result.indices[0] === (first ?? (side === 'enter' ? 2 : result.main)) && result.turns.every(v => clockwise ? v > 0 : v < 0),
      name + ' в кадре от главной, порядок ' + result.indices.join(' → '))
    // 80% от 60 кадров, 8 равных промежутков между 9 карточками.
    ok(result.times.sort((a, b) => a - b).every((f, i) => f === i * 6 + (side === 'enter' ? 1 : 12)), name + ' с интервалом 6 кадров')
  }
  const arc = [3, 10, 17, 24, 31, 38, 45, 52, 60]
  await order('enter', true, 'Кольцо по часовой')
  await h.strip('carousel-cw', arc, { cols: 3, width: 310 })
  const start = page.locator('[data-carousel-start=enter]')
  await start.selectOption('first')
  await order('enter', true, 'Кольцо с первой карточки', 0)
  await start.selectOption('last')
  await order('enter', true, 'Кольцо с последней карточки', 8)
  await panel.screenshot({ path: 'e2e/out/carousel-orbit-start.png' })
  await start.selectOption('main')
  await direction('enter', 'ccw')
  await order('enter', false, 'Кольцо против часовой')
  await h.strip('carousel-ccw', arc, { cols: 3, width: 310 })
  await h.set(group, 'car.tilt', -30)
  await order('enter', false, 'Кольцо с обратным наклоном')
  await h.set(group, 'car.tilt', 18)
  await edge('exit', 'orbit')
  await h.set(group, 'car.outDur', 2)
  await h.set(group, 'car.outStagger', 0.8)
  await order('exit', true, 'Уход по часовой')
  await h.strip('carousel-cw-out', arc.map(f => f + 179), { cols: 3, width: 310 })
  ok(await exportMatches(h, [12, 38, 90, 207]), 'появление и уход по кругу совпадают с экспортом до байта')
  await h.stable(23)
  await h.reloadKeeps(23)
  await h.select(group)
  await page.locator('[data-carousel-forms] select').selectOption('circle')
  await order('enter', false, 'Плоский круг против часовой')
  await edge('enter', 'wave')
  await order('enter', false, 'Волна против часовой')
  await h.strip('carousel-wave-in', arc, { cols: 3, width: 280 })
  await edge('enter', 'shutter')
  await page.locator('[data-carousel-sequence=enter]').selectOption('cw')
  await order('enter', true, 'Жалюзи по часовой')
  await h.strip('carousel-shutter', arc, { cols: 3, width: 280 })

  section('Линза')
  await edge('enter', 'none')
  await edge('exit', 'none')
  await h.ev(() => window.__playback.seek(0))
  await preset('lens')
  const setTaper = async n => {
    const row = page.locator('aside [data-prop="car.taper"]').first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(n))
    await row.locator('input').press('Enter')
  }
  const heights = () => h.ev(group => {
    const s = window.__editor.getState(), P = s.project, g = s.clips.find(c => c.id === group)
    const p = window.__carousel.carouselPlaces(s.clips, g, 0, P.fps, P)
    return p.cards.map(c => ({ h: Math.hypot(...c.ribbon.bins[24]), s: c.s / g.props['car.radius'].v }))
  }, group)
  await setTaper(0)
  ok((await heights()).every(c => Math.abs(c.h - 1) < 1e-8), 'нулевое сужение сохраняет высоту всех карточек')
  await setTaper(50)
  ok((await heights()).every(c => Math.abs(c.h - 0.5 - 0.5 / (1 + c.s ** 2)) < 1e-8), 'высота ленты по радиусу при сужении 50%')
  await h.strip('carousel-lens', [0, 33, 38, 41, 43, 46, 51, 57], { cols: 4, width: 360 })
  await h.reloadKeeps(41)
})
