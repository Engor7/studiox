// A4b: итоговый RGB, видимый поток, миграция ключей и приёмка во вписанном окне 1024 px.
import fs from 'node:fs'
import path from 'node:path'
import { setupParticles } from './ascii-particle-rig.mjs'
import { asciiPhoto, asciiVideo, rocketFixture } from './ascii-fixtures.mjs'
import { exportFrame, exportTo, finish, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1024, height: 900 }, dsf: 1 })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const fp = (fx, key) => `fx:ascii:${fx}.${key}`
const gpu = (name, values = {}, config = {}) => ev(({ name, values, config }) => window.__a4.run(name, values, config), { name, values, config })
const set = (id, path, v) => ev(({ id, path, v }) => window.__keys.writeProp(id, path, v), { id, path, v })
const setFx = async (id, fx, values) => { for (const [k, v] of Object.entries(values)) await set(id, fp(fx, k), v) }
const png = (name, f = 30) => hookPng(page, f, path.join(OUT, `v2-a4b-${name}.png`))
const seek = async f => { await ev(f => window.__playback.seek(f / 30 + .0001), f); await page.waitForTimeout(180) }
const reset = (width, height) => ev(({ width, height }) => {
  window.__playback.pause()
  const S = window.__editor
  S.setState({ clips: [], selection: [], subjects: [], sectionOpen: {}, rowView: {}, range: null, keySelection: new Set(), graphOpen: false, graphFocus: null, previewQuality: 1, stageView: { scale: null, ox: 0, oy: 0 } })
  S.getState().setProject({ width, height, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, { width, height })

async function scene(file, width, height, scale) {
  await reset(width, height)
  await importFile(page, file, 1)
  const id = await ev(() => {
    const s = window.__editor.getState(), id = s.clips[0].id
    s.updateClip(id, { duration: 3 })
    s.setSelection([])
    return id
  })
  await set(id, 'scale', [scale, scale, 1])
  await seek(30)
  const source = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(30)
    window.__a4bSource = { data, W, H }
    let sum = 0
    // Сравниваем исходный объект на тех же пикселях: новый фон и поток снаружи не поднимают его оценку.
    for (let i = 0; i < data.length; i += 4) if (Math.max(data[i],data[i+1],data[i+2]) >= 32) sum += data[i] + data[i + 1] + data[i + 2]
    return sum / (data.length / 4 * 765)
  })
  const fx = await ev(id => window.__effects.addEffect(id, 'ascii'), id)
  await setFx(id, fx, { style: 11 })
  return { id, fx, source }
}

try {
  section('RGB: покрытие роя и сохранение цвета')
  await setupParticles(page)
  // До измерения: полутон должен сохранять не менее 75% среднего RGB источника.
  // Верх 115% оставляет светлые пики роя, но обнаруживает общий пересвет.
  // Цвет = прежний цвет точки ×1,25, покрытие = 1-exp(-8·сумма плотностей).
  for (const [name, color] of [
    ['gray35', [.35, .35, .35]], ['gray60', [.6, .6, .6]], ['gray90', [.9, .9, .9]],
    ['red', [.8, .3, .3]], ['green', [.3, .8, .3]], ['blue', [.3, .3, .8]],
    ['violet', [.5, .08, .8]], ['deepBlue', [.08, .08, .8]], ['orange', [.8, .2, .04]],
  ]) {
    await gpu(name, { colorMode: 1 }, { pattern: 'white', color, W: 960, H: 540 })
    const result = await ev(({ name, color }) => {
      const { data, raw } = window.__a4.frames[name], sums = [0, 0, 0]
      let wrong = 0
      for (let i = 0; i < data.length; i += 4) {
        const a = 1 - Math.exp(-8 * raw[i + 3])
        for (let k = 0; k < 3; k++) {
          const expected = raw[i + 3] > 0 ? Math.min(1, Math.max(0, raw[i + k] / raw[i + 3])) * a : 0
          // Два прохода записи RGBA16F (COMPOSE и MIX): максимум два half-шага.
          const step = 2 ** (Math.floor(Math.log2(Math.max(expected, 2 ** -14))) - 10)
          wrong += Math.abs(data[i + k] - expected) > 2 * step + 1e-7
          sums[k] += data[i + k]
        }
      }
      const ratios = sums.map((v, k) => v / (data.length / 4) / (Math.round(color[k] * 255) / 255))
      return { wrong, ratios }
    }, { name, color })
    ok(result.wrong === 0 && result.ratios.every(r => r >= .75 && r <= 1.15), `${name}: итоговый RGB по модели и 75…115% источника: ${JSON.stringify(result)}`)
  }

  section('Количество: видимые точки снаружи и неизменные прежние частицы')
  const visible = []
  for (const amount of [0, .25, 1, 4]) {
    await gpu(`stream${amount}`, { pSplash: amount }, { W: 640, H: 360, frame: 30 })
    visible.push(await ev(name => {
      const { data, W, H } = window.__a4.frames[name]
      let count = 0, light = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const v = data[(y * W + x) * 4]
        if (x > W * .67 && v >= 16 / 255) count++
        if (x > W * .36 && x < W * .64 && y > H * .36 && y < H * .64) light += v
      }
      return { count, light }
    }, `stream${amount}`))
  }
  // Порог 16/255 — различимая точка на чёрном в обычном превью, а не half-underflow.
  // Между ступенями вчетверо больше частиц; даже с перекрытиями видимая площадь хотя бы удваивается.
  ok(visible[0].count === 0 && visible[1].count > 100 && visible[2].count > 2 * visible[1].count && visible[3].count > 2 * visible[2].count, `0/25/100/400%: видимый поток растёт: ${JSON.stringify(visible)}`)
  ok(visible.every(v => v.light >= visible[0].light), 'увеличение вылета не затемняет основной рисунок')
  for (const amount of [.25, 4]) await gpu(`prefix${amount}`, { pSplash: amount }, { W: 1024, H: 512, frame: 30, pattern: 'white', probe: true, probeStart: 1048352 })
  ok(await ev(() => window.__a4.delta('prefix0.25', 'prefix4') === 0), 'прежние вылетающие точки сохраняют координаты при увеличении количества')
  for (const amount of [.25, 4]) await gpu(`energy${amount}`, { pSplash: amount }, { W: 640, H: 360, frame: 30, pattern: 'white', rawPoints: true, pointFrom: 1048352, pointTo: 1048352 + 8192 })
  ok(await ev(() => window.__a4.delta('energy0.25','energy4') === 0), 'тот же префикс потока: размеры, RGB и альфа совпадают до half-бита')

  section('Переход со старого проекта и ключей A4a')
  const migrated = await ev(async () => {
    const { reviveClip } = await import('/src/lib/persist/doc.ts'), { evalProp } = await import('/src/lib/anim.ts')
    const S = window.__editor, project = S.getState().project, c = window.__project.newShapeClip(project, 0)
    c.effects = [{ id: 'old', type: 'ascii', enabled: true, data: { ramp: ' .@' } }]
    const path = k => `fx:ascii:old.${k}`
    const prop = (v, keys = []) => ({ v, keys: keys.map(([f, v], i) => ({ id: `old-${i}-${v}`, f, v, ease: { kind: 'linear' } })) })
    c.props[path('style')] = prop(11)
    c.props[path('pAmount')] = prop(1, [[0, 1], [30, 3]])
    c.props[path('pSplash')] = prop(.2, [[0, .2], [30, .8]])
    c.props[path('pAngle')] = prop(40)
    c.props[path('pMelt')] = prop(0, [[0, 0], [30, 1]])
    c.props[path('pSpeed')] = prop(2)
    c.props[path('animate')] = prop(0)
    for (const k of ['pGather', 'pDepth', 'pSeed', 'pSpread', 'pFlow', 'pDrift']) c.props[path(k)] = prop(1, [[0, 1], [30, 2]])
    const r = reviveClip(c, project), again = reviveClip(r, project)
    const quantity = [0, 7, 15, 29, 30].map(f => ({ f, actual: evalProp(r.props[path('pSplash')], f), expected: (1 + 2 * f / 30) * (.2 + .6 * f / 30) / 1.1 }))
    const removed = ['pAmount', 'pGather', 'pDepth', 'pSeed', 'pSpread', 'pFlow', 'pDrift', 'pMelt', 'animate'].every(k => !r.props[path(k)])
    return { quantity, removed, angle: [0, 14, 15, 30].map(f => evalProp(r.props[path('pAngle')], f)), speed: r.props[path('pSpeed')], data: r.effects[0].data, stable: JSON.stringify(r) === JSON.stringify(again) }
  })
  ok(migrated.quantity.every(v => Math.abs(v.actual - v.expected) < 1e-12), `старые ключи плотности и доли дают новое количество на каждом кадре: ${JSON.stringify(migrated.quantity)}`)
  ok(migrated.angle.join() === '40,40,90,90', 'старое Стекание, в том числе ключи, превращается в направление вниз')
  ok(migrated.speed.v === 0 && migrated.speed.keys.length === 0, 'старая выключенная Анимация становится нулевой скоростью')
  ok(migrated.removed && migrated.data.ramp === ' .@' && migrated.data.particleVersion === 2 && migrated.stable, 'старые ручки удалены с ключами; миграция однократная, свои символы сохранены')
  const defs = await ev(() => window.__fx.EFFECTS.find(e => e.type === 'ascii').params.filter(p => p.group === 'Движение частиц'))
  ok(defs.filter(p => p.key !== 'pChunk').map(p => p.key).join() === 'pSplash,pAngle,pReach,pSpeed,pBehavior', 'ровно пять основных настроек движения и один условный размер кусков')

  await ev(() => { window.__a4.runner.dispose(); window.__a4.renderer.dispose(); delete window.__a4 })
  section('Фото, ракета и снятое видео: вписанное окно, воспроизведение, MP4')
  let rocket
  for (const [name, file, width, height, scale] of [
    ['photo', asciiPhoto(), 960, 540, .72],
    ['video', asciiVideo(), 960, 540, .72],
    ['rocket', await rocketFixture(page), 700, 720, .95],
  ]) {
    const s = await scene(file, width, height, scale)
    if (name === 'rocket') rocket = s
    await seek(30)
    await shot(`v2-a4b-${name}-after-fit`)
    const mean = await ev(async () => {
      const { data } = await window.__frame.framePixels(30)
      let sum = 0
      const src = window.__a4bSource.data
      for (let i = 0; i < data.length; i += 4) if (Math.max(src[i],src[i+1],src[i+2]) >= 32) sum += data[i] + data[i + 1] + data[i + 2]
      return sum / (data.length / 4 * 765)
    })
    ok(mean / s.source >= .75 && mean / s.source <= 1.15, `${name}: средний RGB к исходнику 75…115%: ${(mean / s.source).toFixed(4)} (${s.source.toFixed(4)} → ${mean.toFixed(4)})`)
    for (const f of [0, 15, 30, 45, 60]) await png(`${name}-after-${f}`, f)
    await seek(0)
    await ev(() => window.__playback.play())
    for (const f of [15, 30, 45]) {
      await page.waitForFunction(f => window.__editor.getState().time >= f / 30, f)
      await page.screenshot({ path: path.join(OUT, `v2-a4b-${name}-after-play-${f}.png`) })
    }
    ok(await ev(() => window.__editor.getState().playing), `${name}: Chrome воспроизводит сцену`)
    await ev(() => window.__playback.pause())
    const movie = await exportTo(page, `v2-a4b-${name}-after`)
    ok(fs.statSync(movie).size > 1000, `${name}: настоящий MP4 на 3 секунды`)
    for (const f of [15, 30, 45]) exportFrame(movie, f, path.join(OUT, `v2-a4b-${name}-after-mp4-${f}.png`))
  }

  section('Все ручки: минимум, середина, максимум в одном масштабе')
  const { id, fx } = rocket
  for (const [key, values] of [
    ['pSplash', [0, 1, 4]], ['pAngle', [0, 90, 180, 270]], ['pReach', [0, 1, 3]],
    ['pSpeed', [0, 1, 3]], ['pSize', [.25, 1, 3]], ['pDisperse', [0, .5, 1]],
  ]) {
    for (const v of values) {
      await set(id, fp(fx, key), v)
      await seek(30)
      await shot(`v2-a4b-control-${key}-${v}`)
      if (key === 'pSpeed') {
        for (const f of [0,15,30,45,60]) {
          await seek(f)
          await shot(`v2-a4b-speed-${v}-${f}`)
        }
        await exportTo(page, `v2-a4b-speed-${v}`)
      }
    }
    await set(id, fp(fx, key), key === 'pAngle' || key === 'pDisperse' ? 0 : 1)
  }
  for (let behavior = 0; behavior < 5; behavior++) {
    await set(id, fp(fx, 'pBehavior'), behavior)
    for (const f of [0, 15, 30, 45, 60]) {
      await seek(f)
      await shot(`v2-a4b-motion-${behavior}-${f}`)
    }
    await exportTo(page, `v2-a4b-motion-${behavior}`)
  }
  for (const size of [.01, .08, .3]) {
    await set(id, fp(fx, 'pChunk'), size)
    await seek(30)
    await shot(`v2-a4b-control-pChunk-${size}`)
  }
  await setFx(id, fx, { pBehavior: 0, pChunk: .08 })
  await ev(id => window.__editor.getState().setSelection([id]), id)
  await page.locator(`[data-prop="${fp(fx, 'pSplash')}"]`).scrollIntoViewIfNeeded()
  await shot('v2-a4b-ui-narrow-open')
  const row = page.locator(`[data-prop="${fp(fx, 'pSplash')}"]`)
  const bounds = await row.evaluate(el => {
    const r = el.getBoundingClientRect(), field = el.querySelector('[data-numfield]').getBoundingClientRect()
    return { left: r.left, right: r.right, field: field.right, screen: innerWidth }
  })
  ok(bounds.field <= bounds.right && bounds.right <= bounds.screen, `поле количества помещается в панели окна 1024 px: ${JSON.stringify(bounds)}`)
  await page.getByRole('button', { name: 'Движение частиц', exact: true }).click()
  await shot('v2-a4b-ui-narrow-closed')
  await page.getByRole('button', { name: 'Движение частиц', exact: true }).click()
  await ev(id => window.__editor.getState().setSelection([]), id)
  await ev(() => window.__editor.setState({ previewQuality: .25 }))
  await page.waitForTimeout(700)
  await shot('v2-a4b-rocket-quarter-fit')
  await ev(() => window.__editor.setState({ previewQuality: 1 }))
  await page.setViewportSize({ width: 1512, height: 1100 })
  await ev(id => window.__editor.getState().setSelection([id]), id)
  await row.scrollIntoViewIfNeeded()
  await shot('v2-a4b-ui-wide')

  section('Один замер окончательного шейдера, максимальные куски, M1 Max')
  await setupParticles(page)
  const ms = await gpu('perf', { pBehavior: 4, pSplash: 4 }, { W: 1080, H: 1920, pattern: 'white', measure: true })
  ok(ms < 12, `2096704 точки с кусками, 1080×1920: ${ms.toFixed(2)} мс <12 мс`)
  await ev(() => { window.__a4.runner.dispose(); window.__a4.renderer.dispose(); delete window.__a4 })
  ok(errors.length === 0, `ошибок Chrome: ${errors.length}`)
} finally {
  await app.close()
}
finish()
