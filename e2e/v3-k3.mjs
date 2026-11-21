/// K3: сценарии движения карусели через панель и настоящую мышь, с измерением времени и точности.
import { smoke, ok, section } from './smoke.mjs'

async function cards(h) {
  const photo = await h.photo()
  const images = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return Array.from({ length: 9 }, (_, i) => {
      const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 400
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + i % 4 * 0.12), sw = sh * 1.5
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 9) / 8, (image.height - sh) * (i % 3) / 2, sw, sh, 0, 0, 600, 400)
      ctx.fillStyle = '#10121be0'; ctx.fillRect(14, 14, 66, 60)
      ctx.fillStyle = '#fff'; ctx.font = 'bold 42px sans-serif'; ctx.fillText(String(i + 1), 30, 60)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, photo)
  await h.reset([1920, 1080])
  const ids = []
  for (const [i, data] of images.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Берег ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    const id = await h.ev(() => window.__editor.getState().clips.at(-1).id)
    await h.patch(id, { start: 0, duration: 8 }); ids.push(id)
  }
  return ids
}

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__carousel?.velocityAt)
  const number = async (path, v, axis = 0) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').fill(String(v)); await row.locator('input').press('Enter')
  }
  const mode = async m => { await page.locator(`[data-carousel-mode="${m}"]`).click(); await h.wait() }
  const sample = (id, frames) => h.ev(({ id, frames }) => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === id)
    return frames.map(f => window.__carousel.positionAt(g, f / s.project.fps, s.project.fps))
  }, { id, frames })
  const ids = await cards(h)
  await h.select(ids); await h.wait(); await page.locator('[data-carousel-create]').click(); await h.wait()
  let group = await h.ev(() => window.__editor.getState().selection[0])

  section('Под музыку: 0,8 с стоянки, 0,4 с мягкого переезда')
  await mode('steps'); await number('car.stand', 0.8); await number('car.travel', 0.4)
  await page.locator('[data-carousel-ease="1"]').click()
  await page.locator('[data-carousel-loop] [role=switch]').click()
  // Укрупняем до пяти карточек в кадре, первая на главном месте.
  await number('scale', 85)
  await number('position', 960, 0); await number('position', 540, 1); await number('position', 0, 2)
  await h.strip('v3-k3-steps', Array.from({ length: 25 }, (_, i) => i * 3), { columns: 5 })
  await page.locator('[data-carousel-motion]').evaluate(el => el.scrollIntoView({ block: 'start' }))
  await h.shot('v3-k3-steps-panel')
  const frames = Array.from({ length: 73 }, (_, i) => i), p = await sample(group, frames)
  const pauses = [...p.slice(0, 25).map(v => Math.abs(v)), ...p.slice(36, 61).map(v => Math.abs(v - 1))]
  ok(Math.max(...pauses) < 1e-6, `в двух паузах дрожь позиции ${Math.max(...pauses).toExponential(2)} карточки`)
  const moving = p.slice(1, 37).map((v, i) => Math.abs(v - p[i]) > 1e-6 ? i + 1 : null).filter(v => v !== null)
  ok(Math.abs(moving.length - 12) <= 1 && Math.abs(p[36] - 1) < 1e-6, `переезд ${moving.length} кадров, на 36-м позиция ${p[36]}`)
  ok(await page.locator('[data-carousel-ease] svg path').count() >= 6, 'плавности выбираются по картинкам кривых общей библиотеки')
  const pauseDrift = await h.ev(id => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === id), C = window.__carousel
    const at = f => C.carouselPlaces(s.clips, g, f / 30, 30, s.project).cards.map(c => c.p)
    const a = at(36), b = at(58)
    return Math.max(...a.map((p, i) => Math.hypot(...p.map((v, k) => v - b[i][k]))))
  }, group)
  ok(pauseDrift < 0.1, `геометрия в паузе неподвижна: ${pauseDrift.toFixed(6)} px`)

  section('Опасное место: интеграл разгона/торможения и целая конечная позиция')
  await mode('drive'); await number('car.speed', 0.5); await number('car.accel', 1.5); await number('car.brake', 1.5)
  const ramp = await sample(group, Array.from({ length: 240 }, (_, i) => i)), speeds = ramp.slice(1).map((v, i) => (v - ramp[i]) * 30)
  const jump = Math.max(...speeds.slice(1).map((v, i) => Math.abs(v - speeds[i])))
  ok(speeds.every(v => v >= -1e-8), 'разгон и торможение монотонны на всём клипе')
  ok(jump / 0.5 < 0.05, `скачок скорости между кадрами ${(jump / 0.5 * 100).toFixed(3)}% от полной`)
  ok(Math.abs(ramp.at(-1) - Math.round(ramp.at(-1))) < 1e-4, `конец ровно на карточке: ${ramp.at(-1).toFixed(6)}`)
  console.log('График позиции по секундам:', [0, 30, 60, 90, 120, 150, 180, 210, 239].map(f => `${f}:${ramp[f].toFixed(4)}`).join(' → '))
  await h.strip('v3-k3-drive', [0, 15, 30, 45, 60, 120, 180, 210, 225, 239])
  await page.locator('[data-carousel-direction]').click()
  const reverse = await sample(group, [0, 60, 180, 239])
  ok(reverse.every((v, i) => !i || v <= reverse[i - 1]), 'кнопка направления разворачивает движение и торможение')
  await mode('still')
  const still = await sample(group, [0, 60, 120])
  ok(still.every(v => v === still[0]), '«Стоит» отключает автоматическую скорость')

  section('На холсте карусель только двигают: тяга за карточку не листает её')
  // Решение пользователя 2026-11-21: позиция и движение — только в панели. Тяга за карточку сдвигает всю карусель.
  await h.ev(() => window.__playback.seek(0)); await h.wait()
  await page.locator('[data-carousel-loop] [role=switch]').click()
  await page.locator('[data-carousel-fit]').click(); await h.wait()
  const before = await h.clip(group)
  const card = await h.ev(({ group, child }) => {
    const s = window.__editor.getState(), P = s.project, T = window.__transform, c = s.clips.find(c => c.id === child)
    const q = window.__space.toScreen(window.__space.framePose(P), T.applyMat4(T.worldMat4(s.clips, c, s.time, P.fps, P), 0, 0, 0), P)
    return [q.x / P.width, q.y / P.height]
  }, { group, child: ids[3] })
  await h.select(group); await h.wait()
  await h.drag(card, [card[0] + 0.1, card[1] + 0.05], { steps: 12 }); await h.wait(300)
  const after = await h.clip(group)
  const moved = after.props.position.v.map((v, i) => v - before.props.position.v[i])
  ok(JSON.stringify(after.props['car.pos']) === JSON.stringify(before.props['car.pos']) && Math.abs(moved[0] - 192) < 2 && Math.abs(moved[1] - 54) < 2,
    `тяга за карточку: позиция карусели не изменилась, папка сдвинулась на ${moved.slice(0, 2).map(v => v.toFixed(1)).join(', ')}`)
  await page.keyboard.press('Meta+z'); await h.wait()
  ok(JSON.stringify((await h.clip(group)).props.position) === JSON.stringify(before.props.position), 'сдвиг — одна отмена')

  section('Сборка за 0,8 с, уход, лента и исходные часы после разреза')
  await mode('still'); await h.ev(() => window.__playback.seek(0))
  // Подготовка другого исходного клипа без прежней анимации позиции.
  await h.set(group, 'car.pos', 0)
  await page.locator('[data-carousel-loop] [role=switch]').click()
  await number('scale', 85); await number('position', 960, 0); await number('position', 540, 1)
  await page.locator('[data-carousel-motion]').getByText('Появление и уход', { exact: true }).click()
  await page.locator('[data-carousel-edge="enter"] select').selectOption('assemble')
  await number('car.inDur', 0.8); await number('car.stagger', 50)
  await h.strip('v3-k3-assemble', [0, 3, 6, 9, 12, 15, 18, 21, 24])
  await page.locator('[data-carousel-motion]').evaluate(el => el.scrollIntoView({ block: 'start' }))
  await h.shot('v3-k3-appearance-panel')
  const appearances = await h.ev(id => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === id), C = window.__carousel
    return [0, 6, 12, 24].map(f => Array.from({ length: 9 }, (_, i) => C.appearanceAt(g, f / 30, 30, i, 9)))
  }, group)
  ok(appearances[0].every(a => a.opacity === 0) && appearances[1][0].opacity > appearances[1][8].opacity && appearances[3].every(a => a.opacity === 1 && a.shift === 0 && a.depth === 0), 'сборка начинается пустым кадром, идёт по очереди, закончена ровно за 0,8 с')
  await page.locator('[data-carousel-edge="exit"] select').selectOption('depth'); await number('car.outDur', 0.8)
  await h.strip('v3-k3-depth-exit', [210, 216, 222, 228, 234, 239])
  await page.locator('[data-carousel-edge="enter"] select').selectOption('spin')
  await h.strip('v3-k3-spin', [0, 4, 8, 12, 18, 24])
  await page.locator('[data-carousel-edge="enter"] select').selectOption('none')
  await page.locator('[data-carousel-edge="exit"] select').selectOption('none')
  await page.locator('[data-carousel-seat]').getByText('Лентой', { exact: true }).click()
  await page.locator('[data-carousel-flex] [role=switch]').click()
  await mode('drive'); await number('car.speed', 0.5); await number('car.accel', 1.5); await number('car.brake', 1.5)
  await h.strip('v3-k3-ribbon', [0, 15, 30, 60, 180, 210, 239])
  const original = await h.clip(group), expected = await sample(group, [30, 90, 120, 180, 239])
  await h.ev(() => window.__playback.seek(4)); await h.wait(); await page.keyboard.press('Meta+b'); await h.wait()
  const pieces = await h.ev(() => window.__editor.getState().clips.filter(c => c.kind === 'group' && c.carousel).map(c => c.id))
  const actual = []
  for (const f of [30, 90, 120, 180, 239]) actual.push((await sample(f < 120 ? original.id : pieces.find(id => id !== original.id), [f]))[0])
  ok(actual.every((v, i) => Math.abs(v - expected[i]) < 1e-8), 'разрез сохраняет позицию разгона, основной ход и исходное торможение')
  const legacy = await h.ev(async original => {
    const { reviveClip } = await import('/src/lib/persist/doc.ts'), P = window.__editor.getState().project
    const raw = structuredClone(original)
    raw.carousel.motion = 'steps'; delete raw.carousel.motionVersion
    raw.props['car.pos'] = { v: 0, keys: [] }; raw.props['car.speed'] = { v: 1, keys: [] }
    raw.props['car.hold'] = { v: 0.6, keys: [] }; raw.props['car.bounce'] = { v: 0.3, keys: [] }
    const restored = reviveClip(raw, P)
    return { mode: restored.carousel.motion, p: [0, 24, 30, 54].map(f => window.__carousel.positionAt(restored, f / 30, 30)) }
  }, original)
  ok(legacy.mode === 'keys' && legacy.p.every((p, i) => Math.abs(p - [0, 1.0026185, 1, 2.0026185][i]) < 1e-8), 'старые скорость, пауза-доля и перелёт переведены в ключи с сохранением прежних кадров')
  await h.stable(10); await h.reloadKeeps(10)
})
