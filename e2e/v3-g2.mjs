/// G2: показ 3D-модели. «Витрина» мышью — шлем крутится на месте, тень повторяет форму; Fox с анимацией Walk из файла;
/// шлем в четырёх окружениях. Время анимации — без состояния: прыжок, скорость, разрез, «Один раз». Пол, «Вращать», окружения.
/// Модели в e2e/fixtures/models (вне git, README там же): cube6.glb, DamagedHelmet.glb, Fox.glb (Khronos glTF-Sample-Assets).
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const M = path.join(FIX, 'models')
const cube = path.join(M, 'cube6.glb')
if (!fs.existsSync(cube)) await import('../scripts/make-test-model.mjs')
const helmet = path.join(M, 'DamagedHelmet.glb'), fox = path.join(M, 'Fox.glb')
const BG = '#d9d6d0'

await smoke(async (h) => {
  const page = h.page
  const number = async (path, v) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(v))
    await row.locator('input').press('Enter')
    await h.wait()
  }
  const fresh = async (bg = BG) => {
    await h.reset([1080, 1350])
    await h.ev((bg) => { window.__editor.getState().setProject({ background: bg }); window.__playback.seek(0) }, bg)
  }
  const add = async (file) => {
    await h.ev(() => window.__playback.seek(0))
    const id = await h.media(file)
    await h.select(id)
    await h.wait(300)
    return id
  }
  /** Яркость пикселя снимка (среднее RGB) по пиксельным координатам кадра от левого верхнего угла */
  const lum = (name, x, y) => h.ev(({ name, x, y }) => {
    const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
    return (data[i] + data[i + 1] + data[i + 2]) / 3
  }, { name, x, y })

  section('Витрина: «Показ» → «Витрина» мышью, одна отмена')
  await fresh()
  let id = await add(helmet)
  await page.locator('[data-model-show="showcase"]').click()
  await h.wait()
  let c = await h.clip(id)
  const spin = c.props.turn.behaviors?.find((b) => b.type === 'spin')
  ok(c.floor && c.modelEnv === 'studio' && spin?.enabled, `пол, студия, вращение на месте: floor=${c.floor}, ${c.modelEnv}, ${spin?.type}`)
  await h.strip('v3-g2-showcase', [0, 15, 30, 45, 60, 75, 90, 105])
  await h.undo()
  c = await h.clip(id)
  ok(!c.floor && !c.props.turn.behaviors?.length, `одна отмена снимает всю подачу: floor=${c.floor}, поведений ${c.props.turn.behaviors?.length ?? 0}`)

  section('«Вращать»: куб за 1 с при 20°/с повернулся на 20°')
  await fresh()
  id = await add(cube)
  await h.set(id, 'rotation', [16, 0, 0])
  for (const deg of [19.5, 20, 20.5]) {
    await h.set(id, 'turn', deg)
    await h.snap(`turn${deg}`, 0)
  }
  await h.set(id, 'turn', 0)
  await page.locator('[data-model-spin] [role=switch]').click()
  await h.wait()
  c = await h.clip(id)
  const sb = c.props.turn.behaviors?.find((b) => b.type === 'spin')
  ok(sb?.enabled && Math.abs(c.props[`bh:spin:${sb.id}.speed`].v * 360 - 20) < 1e-9, `у «Поворота на месте» включено вращение 20°/с: ${sb?.type}, ${(c.props[`bh:spin:${sb?.id}.speed`]?.v * 360).toFixed(3)}°/с`)
  await h.snap('spin1s', 30)
  const d20 = await h.diff('spin1s', 'turn20'), d195 = await h.diff('spin1s', 'turn19.5'), d205 = await h.diff('spin1s', 'turn20.5')
  ok(d20.max <= 1, `кадр 1 с = неподвижный куб на 20°: отличие до ${d20.max} уровня`)
  ok(d195.count > 1000 && d205.count > 1000 && d195.max > 20 && d205.max > 20, `от 19,5° и 20,5° кадр заметно отличается: ${d195.count} / ${d205.count} каналов, до ${d195.max} / ${d205.max} уровней`)
  await page.locator('[data-model-spin] [role=switch]').click()
  await h.wait()
  ok(!(await h.clip(id)).props.turn.behaviors?.length, 'второй щелчок «Вращать» убирает вращение')

  section('Анимация файла: Fox → «Walk», скорость 1,5')
  await fresh()
  id = await add(fox)
  const options = await page.locator('[data-model-anim] option').allTextContents()
  ok(options.length === 4 && options[0] === 'Нет' && options.some((o) => o.startsWith('Walk')), `в списке «Нет» и анимации файла: ${options.join(', ')}`)
  await page.locator('select[data-model-anim]').selectOption('Walk')
  await h.wait()
  await number('animSpeed', 1.5)
  c = await h.clip(id)
  ok(c.anim === 'Walk' && c.props.animSpeed.v === 1.5, `слой играет Walk со скоростью ${c.props.animSpeed.v}`)
  await page.locator('[data-model-floor] [role=switch]').click()
  await h.wait()
  await h.strip('v3-g2-anim', [0, 4, 8, 12, 16, 20, 24, 28])
  await h.shot('v3-g2-panel')
  await h.moves(0, 8, 'лиса идёт: кадры 0 и 8 различаются')

  // Время задаётся заново на каждом кадре: подряд и после прыжка — одно и то же
  for (let f = 0; f <= 30; f++) await h.snap('seq', f)
  await h.snap('jumpFar', 90)
  await h.snap('jump', 30)
  await h.same('seq', 'jump', 'кадр 30 после прыжка = кадр 30 после проигрывания подряд')

  await h.set(id, 'animSpeed', 0)
  await h.snap('s0a', 0)
  await h.snap('s0b', 30)
  await h.same('s0a', 's0b', 'скорость 0 — стоп-кадр: кадры 0 и 30')
  await h.set(id, 'animSpeed', 2)
  await h.snap('s2', 15)
  await h.set(id, 'animSpeed', 1)
  await h.snap('s1', 30)
  const ds = await h.diff('s2', 's1')
  ok(ds.max <= 1, `скорость 2 на кадре 15 = скорость 1 на кадре 30: отличие до ${ds.max} уровня`)

  await h.set(id, 'animSpeed', 1.5)
  await h.snap('beforeCut', 25)
  await h.ev((id) => window.__cuts.splitClip(id, 20 / 30), id)
  await h.snap('afterCut', 25)
  const parts = await h.ev(() => window.__editor.getState().clips.length)
  ok(parts === 2, `клип разрезан на кадре 20: слоёв ${parts}`)
  await h.same('beforeCut', 'afterCut', 'после разреза кадр 25 тот же: анимация во второй части не начинается заново')
  await h.undo()

  const walk = await h.ev(() => window.__model3d.modelAnimations(window.__editor.getState().clips[0].assetId).find((a) => a.name === 'Walk').duration)
  await h.set(id, 'animSpeed', 1)
  await page.locator('[data-model-loop] button', { hasText: 'Один раз' }).click()
  await h.wait()
  const end = Math.ceil(walk * 30) + 2
  await h.snap('onceMid', Math.floor(walk * 15))
  await h.snap('onceA', end)
  await h.snap('onceB', end + 40)
  await h.same('onceA', 'onceB', `«Один раз»: после конца Walk (${walk.toFixed(2)} с) кадры ${end} и ${end + 40} стоят`)
  await h.differs('onceMid', 'onceA', 'а до конца поза другая', 100)
  await page.locator('select[data-model-anim]').selectOption('')
  await h.wait()
  await h.patch(id, { floor: false })
  await h.snap('noAnimA', 0)
  await h.snap('noAnimB', 20)
  await h.same('noAnimA', 'noAnimB', '«Нет»: модель стоит в позе файла')

  section('Пол с объектом: мягкая тень по форме объекта, на любом фоне')
  await fresh()
  id = await add(helmet)
  await h.set(id, 'scale', [0.4, 0.4, 1])
  await h.set(id, 'rotation', [16, 25, 0])
  await h.snap('floorOff', 0)
  await page.locator('[data-model-floor] [role=switch]').click()
  // Этот сценарий проверяет прежнюю наклонённую плоскость; горизонтальный пол — v3-model-floor.mjs.
  await page.locator('[data-model-floor-space]').selectOption('local')
  await h.wait()
  ok((await h.clip(id)).floor && (await h.clip(id)).floorSpace === 'local', 'мышью включён пол «С объектом»')
  await h.snap('floorOn', 0)
  await h.png('v3-g2-floor', 0)
  const floor = await h.ev(() => {
    const A = window.__snaps.floorOff, B = window.__snaps.floorOn, W = A.W, H = A.H
    const at = (S, x, y) => { const i = ((H - 1 - y) * W + x) * 4; return (S.data[i] + S.data[i + 1] + S.data[i + 2]) / 3 }
    const bg = at(A, 5, 5)
    const isBg = (x, y) => Math.abs(at(A, x, y) - bg) < 2
    // Нижний край модели: последний ряд, где кадр без пола отличается от фона
    let bottom = 0, bx = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x += 2) if (!isBg(x, y)) { bottom = y; bx = x }
    let under = 0
    for (let y = bottom + 2; y < bottom + 40; y++) for (let x = bx - 30; x <= bx + 30; x++) if (isBg(x, y)) under = Math.max(under, bg - at(B, x, y))
    const side = 1080 * 0.4, far = [[540, Math.round(675 + 1.5 * side)], [540, Math.round(675 - 1.5 * side)]]
    const farDiff = Math.max(...far.map(([x, y]) => Math.abs(at(B, x, y) - at(A, x, y))))
    // Перепад между соседними пикселями тени: только там, где без пола фон и до силуэта модели не меньше 3 px (его сглаженный край — не тень)
    const clear = (x, y) => { for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (!isBg(x + i, y + j)) return false; return true }
    let step = 0, where = null
    for (let y = 300; y < H - 4; y++) for (let x = 100; x < W - 101; x++) {
      if (!clear(x, y) || !clear(x + 1, y) || !clear(x, y + 1)) continue
      const d = at(B, x, y)
      const st = Math.max(Math.abs(d - at(B, x + 1, y)), Math.abs(d - at(B, x, y + 1)))
      if (st > step) { step = st; where = [x, y] }
    }
    return { bg, bottom, under, farDiff, step, where }
  })
  ok(floor.under >= 25, `под моделью (ниже ряда ${floor.bottom}) тень темнее фона на ${floor.under.toFixed(1)} уровней`)
  ok(floor.farDiff < 3, `на 1,5 размера модели от центра разница ${floor.farDiff.toFixed(1)} < 3`)
  ok(floor.step <= 6, `перепад плавный: наибольшая ступень между соседями ${floor.step.toFixed(1)} ≤ 6 (${floor.where})`)
  await h.set(id, 'floorLift', 0.2)
  await h.snap('lifted', 0)
  const lifted = await h.ev(() => {
    const B = window.__snaps.lifted, A = window.__snaps.floorOn, W = B.W, H = B.H
    let a = 0, b = 0
    for (let y = 700; y < H; y++) for (let x = 0; x < W; x++) { const i = ((H - 1 - y) * W + x) * 4; a += 255 - A.data[i]; b += 255 - B.data[i] }
    return { a, b }
  })
  ok(lifted.b < lifted.a, `на подъёме 20% тень светлее: темнота ${Math.round(lifted.a)} → ${Math.round(lifted.b)}`)

  section('Окружения: четыре разных света')
  await fresh('#2b2d31')
  const envs = ['studio', 'soft', 'contrast', 'dark']
  for (const [i, e] of envs.entries()) {
    const k = await add(helmet)
    await h.patch(k, { start: i, duration: 1 })
    await page.locator('select[data-model-env]').selectOption(e)
    await h.wait()
  }
  await h.strip('v3-g2-env', [0, 30, 60, 90])
  const meanModel = (name) => h.ev((name) => {
    const { data, W, H } = window.__snaps[name], bg = [0x2b, 0x2d, 0x31]
    let s = 0, n = 0
    for (let i = 0; i < W * H * 4; i += 4) if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 6) { s += (data[i] + data[i + 1] + data[i + 2]) / 3; n++ }
    return s / n
  }, name)
  await h.snap('envStudio', 0)
  await h.snap('envDark', 90)
  const ms = await meanModel('envStudio'), md = await meanModel('envDark')
  ok(md <= ms * 0.75, `в «Тёмном» модель темнее «Студии» на ${Math.round((1 - md / ms) * 100)}% (${ms.toFixed(1)} → ${md.toFixed(1)})`)
  const studio = (await h.ev(() => window.__editor.getState().clips.find((c) => c.start === 0).id))
  /** Центр самых ярких пикселей модели — где блик */
  const glint = (name) => h.ev((name) => {
    const { data, W, H } = window.__snaps[name], v = []
    for (let i = 0; i < W * H * 4; i += 4) v.push(data[i] + data[i + 1] + data[i + 2])
    const cut = [...v].sort((a, b) => b - a)[Math.floor(v.length * 0.002)]
    let x = 0, y = 0, n = 0
    v.forEach((s, j) => { if (s >= cut) { x += j % W; y += H - 1 - Math.floor(j / W); n++ } })
    return [x / n, y / n]
  }, name)
  const g0 = await glint('envStudio')
  await h.set(studio, 'envTurn', 90)
  await h.snap('envTurned', 0)
  const g1 = await glint('envTurned')
  const moved = Math.hypot(g1[0] - g0[0], g1[1] - g0[1])
  ok(moved > 25, `«Поворот окружения» 90°: блик на металле сместился на ${moved.toFixed(0)} px (${g0.map(Math.round)} → ${g1.map(Math.round)})`)
  await h.set(studio, 'envTurn', 0)

  section('Парение и Герой: готовые подачи')
  await fresh()
  id = await add(helmet)
  await page.locator('[data-model-show="float"]').click()
  await h.wait()
  await h.strip('v3-g2-float', [0, 15, 30, 45, 60, 75, 90, 105])
  c = await h.clip(id)
  ok(c.floor && c.props.floorLift.behaviors?.some((b) => b.type === 'pulse') && c.props.turn.behaviors?.some((b) => b.type === 'pulse'), '«Парение»: пол, покачивание подъёма и поворота — обычные поведения')
  await page.locator('[data-model-show="hero"]').click()
  await h.wait()
  c = await h.clip(id)
  const sk = c.props.scale.keys
  ok(c.modelEnv === 'contrast' && sk.length === 2 && Math.abs(sk[1].v[0] / sk[0].v[0] - 1.2) < 1e-9 && !c.props.floorLift.behaviors?.length, `«Герой»: контраст, наезд ×${(sk[1]?.v[0] / sk[0]?.v[0]).toFixed(2)} ключами на краях слоя, парение снято`)
  await h.ev(() => window.__editor.getState().setProject({ background: '#15171c' }))
  await h.strip('v3-g2-hero', [0, 30, 60, 90, 119])
  await page.locator('[data-model-show="showcase"]').click()
  await h.wait()

  section('Повтор и перезагрузка')
  await h.stable(12)
  await h.reloadKeeps(12)
})
