/// Рисующаяся стрелка, частота смен рисунка, отклонения вдоль прямой, фото и видео.
import { ok, smoke, OUT } from './smoke.mjs'
import { exportFrame, exportTo, fixtures, psnrOf } from './lib.mjs'

await smoke(async h => {
  const { page } = h
  await h.reset([640, 320])
  const id = await h.add('Line', { heads: { start: 'none', end: 'arrow' }, duration: 2 }, {
    strokeWidth: 10, strokeColor: [1, 0.8, 0.3, 1],
  })
  await h.select(id)
  await h.snap('plain', 30)
  const add = async () => {
    await page.keyboard.press('Meta+KeyE')
    await page.locator('[data-fx-picker-search]').fill('дрожание от руки')
    await page.locator('[data-fx-pick="Дрожание от руки"]').click()
    await h.wait()
  }
  await h.wait(350)
  await add()
  ok((await h.clip(id)).effects[0]?.type === 'lineBoil', 'добавлен через поиск')
  await h.undo()
  ok(!(await h.clip(id)).effects.length, 'одна отмена')
  await add()
  const fx = (await h.clip(id)).effects[0].id
  const set = values => h.fxSet(id, 'lineBoil', fx, values)
  await h.ev(() => window.__playback.seek(1.2))
  await h.wait()
  await h.shot('v3-line-boil-panel')
  await h.strip('v3-line-boil', [5, 12, 19, 30, 33, 35], { cols: 2, width: 580 })
  await h.snap('a', 30)
  await h.snap('b', 32)
  await h.same('a', 'b', 'при 12 сменах/с рисунок 12 держится три кадра')
  await h.moves(32, 33)
  await h.stable(35)
  const file = await exportTo(page, 'v3-line-boil')
  const own = await h.png('v3-line-boil-ref', 33), other = await h.png('v3-line-boil-next', 35)
  const encoded = OUT + '/v3-line-boil-export.png'
  exportFrame(file, 33, encoded)
  const db = psnrOf(own, encoded)
  ok(db > 35 && db > psnrOf(other, encoded), `экспорт совпадает со своим рисунком, ${db} дБ`)
  await set({ amount: 0 })
  await h.snap('off', 30)
  await h.same('plain', 'off', 'нулевая сила')
  await set({ amount: 0.00001 })
  await h.snap('tiny', 30)
  ok((await h.diff('plain', 'tiny')).max <= 1, 'почти ноль в пределах округления')
  await set({ amount: 4, rate: 0 })
  await h.snap('still', 55)
  await h.snap('still2', 30)
  await h.same('still', 'still2', 'остановка')
  await set({ rate: 6 })
  await h.snap('six', 30)
  await h.keys(id, `fx:lineBoil:${fx}.rate`, [[0, 0], [30, 12]])
  await h.snap('ramp', 30)
  await h.same('six', 'ramp', 'линейный разгон за секунду даёт шесть смен')
  await h.snap('before', 50)
  await h.ev(id => window.__cuts.splitClip(id, 1.4), id)
  await h.snap('after', 50)
  await h.same('before', 'after', 'разрез не сдвигает рисунок')
  await h.reloadKeeps(50)

  await h.reset([640, 320])
  const bar = await h.shape([1, 1, 1, 1], [560, 16])
  await h.fx(bar, 'lineBoil', { rate: 30 })
  await h.moves(0, 1)
  await h.snap('bar', 9)
  const bounds = await h.ev(() => {
    const { data, W, H } = window.__snaps.bar
    const top = [], bottom = []
    for (let x = 50; x < 590; x++) {
      const ys = []
      for (let y = 0; y < H; y++) if (data[((H - y - 1) * W + x) * 4] > 127) ys.push(y)
      top.push(ys[0] - 152)
      bottom.push(ys.at(-1) - 167)
    }
    return [top, bottom].map(a => [Math.min(...a), Math.max(...a)])
  })
  for (const [lo, hi] of bounds) ok(lo >= -4 && hi <= 4 && lo < 0 && hi > 0, `край отклоняется в обе стороны в пределах силы: ${lo}…${hi} px`)
  await h.patch(bar, { duration: 3601 })
  await h.moves(108000, 108001, 'через час по-прежнему смена каждый кадр')
  await h.snap('back', 9)
  await h.same('bar', 'back', 'возврат с часовой отметки')
  await h.ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await h.snap('double', 9)
  // Контур по порогу половинного покрытия. Округление до полупикселя в каждом из двух разрешений.
  const error = await h.ev(() => {
    const top = ({ data, W, H }, x) => {
      for (let y = 0; y < H; y++) if (data[((H - y - 1) * W + x) * 4] > 127) return y
      return Infinity
    }
    const { bar, double } = window.__snaps
    let max = 0
    for (let x = 50; x < 590; x++) max = Math.max(max, Math.abs(top(bar, x) - top(double, 2 * x) / 2))
    return max
  })
  ok(error <= 1, `при двойном качестве контур совпадает в пределах пикселя: ${error}`)
  await h.reset([640, 320])
  const text = await h.text('Штрих', { fontSize: 130 })
  await h.fx(text, 'lineBoil')
  await h.moves(0, 3)
  await h.strip('v3-line-boil-text', [0, 3], { cols: 2, width: 480 })
  await h.reset([960, 540])
  const photo = await h.photo()
  await h.fx(photo, 'lineBoil')
  await h.png('v3-line-boil-photo', 5)
  await h.moves(0, 5)
  await h.reset([640, 360])
  const video = await h.media(fixtures().video)
  await h.snap('source', 5)
  await h.fx(video, 'lineBoil')
  await h.snap('video', 5)
  await h.differs('source', 'video', 'обработан тот же кадр видео')
  await h.stable(5)
})
