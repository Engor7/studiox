/// «Генерация»: монтажёр добавляет эффект, задаёт длительность, управляет ходом и ключами.
/// Концы до байта, прозрачность, фаза скорости без скачка, разрез, качество, экспорт и перезагрузка.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, hookPng, psnrOf } from './lib.mjs'
import { ok, OUT, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const { page, ev } = h
  const run = (name, args = {}) => ev(({ name, args }) => window.__commands.runCommand(name, args), { name, args })
  const black = name => ev(name => window.__snaps[name].data.every((v, i) => i % 4 === 3 || v === 0), name)
  let id, fx
  const key = k => `fx:generation:${fx}.${k}`
  const row = k => page.locator(`[data-effects-panel] [data-prop="${key(k)}"]`)
  const value = async k => (await h.clip(id)).props[key(k)].v
  const set = values => h.fxSet(id, 'generation', fx, values)
  const number = async (k, v) => {
    await row(k).locator('[data-numfield]').click()
    await row(k).locator('input').fill(String(v))
    await page.keyboard.press('Enter')
  }

  section('Фотография: добавление мышью, длительность и отмена')
  await h.reset([960, 600])
  id = await h.photo()
  await h.snap('photo', 60)
  await h.select(id)
  await page.locator('[data-side-tab="effects"]').click()
  const toggle = page.locator('[data-fx-list-toggle]')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  await page.locator('[data-fx-add="Генерация"]').click()
  fx = (await h.clip(id)).effects.find(e => e.type === 'generation')?.id
  ok(!!fx, '«Генерация» добавлена из списка эффектов')
  ok((await h.fxDef('generation')).category === 'Переход', 'эффект в разделе «Переход»')
  await ev(() => window.__history.checkpoint())
  await number('duration', '2')
  ok(await value('duration') === 2, 'длительность 2 с введена в карточке')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  ok(await value('duration') === 3, 'одна отмена возвращает длительность 3 с')
  await number('duration', '2')
  await h.snap('start', 0)
  await h.snap('first', 1)
  await h.snap('complete', 60)
  ok(await black('start'), 'первый кадр появления пустой')
  ok(!(await black('first')), 'поле видно уже на следующем кадре, пустой паузы нет')
  await h.same('photo', 'complete', 'ровно через 2 с исходная фотография')
  await h.strip('v3-generation-photo', [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 75])
  await ev(() => window.__playback.seek(0.9))
  await h.shot('v3-generation-panel')

  section('Сила и ручной ход: концы, ключи настоящими кнопками')
  await set({ amount: 0 })
  await h.snap('zero', 30)
  await h.same('photo', 'zero', 'сила 0 нейтральна')
  await set({ amount: 0.000001 })
  await h.snap('tiny', 30)
  ok((await h.diff('photo', 'tiny')).max <= 1, 'почти нулевая сила: не больше уровня округления RGBA16F')
  await set({ amount: 1 })
  await row('auto').getByRole('switch').click()
  ok(await value('auto') === 0 && await row('p').count() === 1 && await row('duration').count() === 0, 'ручной режим показывает «Ход» вместо длительности')
  await ev(() => window.__playback.seek(0))
  await number('p', '0')
  await row('p').locator('button[title^="Включить анимацию"]').click()
  await ev(() => window.__playback.seek(2))
  await number('p', '100')
  const keys = (await h.clip(id)).props[key('p')].keys
  ok(keys.length === 2 && keys[0].f === 0 && keys[1].f === 60 && keys[1].v === 1, 'секундомер и ввод ставят ключи 0% → 100% на кадрах 0 и 60')
  await h.snap('keyStart', 0)
  await h.snap('keyEnd', 60)
  ok(await black('keyStart'), 'ключ 0% прячет слой')
  await h.same('photo', 'keyEnd', 'ключ 100% возвращает фотографию')
  await h.stable(25, 'переход с ключами повторяется после прыжка')
  await h.reloadKeeps(25, 'фотография, эффект и ключи сохраняются после перезагрузки')

  section('Исчезновение: начало исходное, последний кадр пустой')
  await h.select(id)
  await row('mode').locator('select').selectOption('1')
  await row('auto').getByRole('switch').click()
  await h.snap('vanishStart', 0)
  await set({ amount: 0 })
  await h.snap('vanishPlain', 0)
  await set({ amount: 1 })
  await h.snap('vanishEnd', 119)
  await h.same('vanishPlain', 'vanishStart', 'исчезновение не трогает кадр до своего хода')
  ok(await black('vanishEnd'), 'последний кадр исчезновения пустой')
  await h.strip('v3-generation-vanish', [60, 72, 84, 96, 108, 119])

  section('Ровный ход проявления, прозрачность и масштаб')
  await h.reset([640, 480])
  id = await h.shape([1, 1, 1, 1], [640, 480])
  fx = await h.fx(id, 'generation', { auto: 0, bright: 0, speed: 0 })
  await set({ p: 0.5 })
  await h.snap('half', 0)
  const center = await h.px('half', 0.5, 0.5), corner = await h.px('half', 0.03, 0.03)
  ok(center.slice(0, 3).every(v => v >= 254) && corner.slice(0, 3).every(v => v === 0), 'на половине хода середина уже видна, углы ещё скрыты')
  const coverage = []
  for (const p of [0.2, 0.4, 0.6, 0.8, 1]) {
    await set({ p }); await h.snap('coverage')
    coverage.push((await h.stats('coverage')).mean[0])
  }
  ok(coverage.every((v, i) => !i || v > coverage[i - 1]) && coverage.at(-1) >= 254, `покрытие растёт на всём ходе: ${coverage.map(v => v.toFixed(1))}`)
  await set({ auto: 1, duration: 2, bright: 2, speed: 0.5 })
  await h.snap('beforeCut', 35)
  await ev(id => window.__cuts.splitClip(id, 0.5), id)
  await h.snap('afterCut', 35)
  await h.same('beforeCut', 'afterCut', 'разрез не перезапускает появление и движение поля')

  await h.reset([640, 480])
  id = await h.text('RGB', { fontSize: 200, position: [320, 240, 0] })
  await ev(() => document.fonts.ready)
  await h.snap('textPlain', 15)
  fx = await h.fx(id, 'generation', { mode: 2 })
  await h.snap('textField', 15)
  const outside = await ev(() => {
    const a = window.__snaps.textPlain.data, b = window.__snaps.textField.data
    let bad = 0
    for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] === 0 && b[i] + b[i + 1] + b[i + 2] > 3) bad++
    return bad
  })
  ok(outside === 0, `поле не заполняет прозрачные места вокруг букв: лишних пикселей ${outside}`)
  await h.strip('v3-generation-text', [0, 8, 16, 24, 32, 40])
  await ev(id => { window.__editor.getState().setSelection([id]); window.__groups.groupSelection() }, id)
  await h.snap('inGroup', 15)
  await h.same('textField', 'inGroup', 'слой в папке сохраняет поле до байта')
  await h.set(id, 'rotation', [12, 25, 8])
  await h.png('v3-generation-text-3d', 15)
  await h.stable(15, 'повёрнутый в 3D текст повторяет кадр')

  section('Поле: остановка, период, фаза скорости и команды агента')
  await h.reset([640, 480])
  id = await h.shape([1, 1, 1, 1], [640, 480])
  const catalog = await run('catalog', { what: 'effects' })
  ok(catalog.some(d => d.type === 'generation' && d.params.some(p => p.key === 'speed')), 'агент видит эффект и параметры в каталоге')
  const added = await run('effect_add', { clipId: id, type: 'generation' })
  fx = added.effectId
  ok(added.params.includes(key('p')) && added.params.includes(key('duration')), 'effect_add возвращает пути хода и длительности')
  await set({ mode: 2, speed: 0 })
  await h.snap('still0', 0); await h.snap('still30', 30)
  await h.same('still0', 'still30', 'скорость 0 останавливает поле')
  await set({ speed: 0.5 })
  await h.snap('loop0', 0); await h.snap('loop15', 15)
  await h.differs('loop0', 'loop15', 'кольца движутся', 1000)
  await h.patch(id, { duration: 3601 })
  await h.snap('hour', 3600 * 30)
  await h.same('loop0', 'hour', 'через 3600 с целый период повторяется без потери точности')
  await h.patch(id, { duration: 4 })
  // Площадь под ломаной равна 0,5; конечная скорость тоже 0,5. renderTime добавляет 1 мкс:
  // одинаковая конечная скорость сохраняет равенство фаз и в этот момент.
  await h.snap('constant', 30)
  await h.keys(id, key('speed'), [[0, 0.5], [10, 1], [20, 0], [30, 0.5]])
  await h.snap('ramp', 30)
  await h.same('constant', 'ramp', 'ключи скорости используют накопленную фазу')
  await h.select(id)
  const motion = page.locator(`[data-effect="${fx}"] [data-subgroup="Движение"] > button`)
  if (await motion.getAttribute('aria-expanded') === 'false') await motion.click()
  await page.locator('[data-motion-preset="Нет"]').click()
  ok((await h.clip(id)).props[key('speed')].keys.length === 4, '«Нет» при анимации сохраняет ключи скорости')
  await h.snap('stop32', 32); await h.snap('stop40', 40)
  await h.same('stop32', 'stop40', '«Нет» останавливает поле после последнего ключа')
  await set({ speed: 0.5 })
  await h.stable(15, 'поле повторяется после прыжка')
  await set({ palette: 1, color: [1, 0, 0, 1] })
  await h.snap('red', 15)
  const red = await h.stats('red')
  ok(red.mean[0] > 10 && red.mean[1] === 0 && red.mean[2] === 0, 'свой красный цвет не содержит зелёного и синего')
  await set({ color: [1, 0, 0, 0] })
  await h.snap('clearTint', 15)
  ok(await black('clearTint'), 'прозрачность своего цвета гасит поле')
  await set({ palette: 0 })

  section('Качество ×2 и настоящий экспорт')
  await set({ auto: 1, mode: 0, duration: 1, step: 16 })
  await h.patch(id, { duration: 1.5 })
  const low = path.join(OUT, 'v3-generation-quality1.png'), high = path.join(OUT, 'v3-generation-quality2.png'), scaled = path.join(OUT, 'v3-generation-quality2-small.png')
  await hookPng(page, 15, low)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await hookPng(page, 15, high)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', high, '-vf', 'scale=640:480:flags=area', scaled])
  // Разница выборки у края мелких круглых точек: средняя ошибка до 4,5 уровней (35 дБ).
  const quality = psnrOf(low, scaled)
  ok(quality > 35, `размер поля и точек при качестве ×2 прежний: PSNR ${quality.toFixed(1)} дБ`)
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  await h.snap('exportExpected', 15)
  await ev(() => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    window.__generationExport = { original, data: null }
    proto.render = function(sc) {
      const result = original.call(this, sc)
      if (this !== window.__comp && Math.round(sc.time * sc.project.fps) === 15) {
        const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        this.three.resetState()
        window.__generationExport.data = data
      }
      return result
    }
  })
  const file = await exportTo(page, 'v3-generation-export')
  const raw = await ev(() => {
    const { original, data } = window.__generationExport
    Object.getPrototypeOf(window.__comp).render = original
    const expected = window.__snaps.exportExpected.data
    return !!data && data.length === expected.length && data.every((v, i) => v === expected[i])
  })
  ok(raw, 'кадр экспорта до кодирования совпадает с превью до байта')
  const encoded = path.join(OUT, 'v3-generation-export-frame.png')
  exportFrame(file, 15, encoded)
  const score = psnrOf(low, encoded)
  // H.264 4:2:0 теряет часть мелкого RGB-рисунка; 30 дБ — ошибка до 8 уровней RMS.
  ok(score > 30, `экспорт совпадает с превью: PSNR ${score.toFixed(1)} дБ`)
  await h.reloadKeeps(15, 'экспортируемый переход переживает перезагрузку')
})
