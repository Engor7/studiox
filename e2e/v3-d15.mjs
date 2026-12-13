// Световой сгиб: край фото загибается к зрителю и раскрывается веером света; края включаются кнопками, несколько сразу.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const { page } = h
  section('Эффект из меню, сгиб снизу')
  await h.reset()
  const id = await h.photo()
  await h.set(id, 'scale', [0.55, 0.55, 1])
  const box = await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id)
    const { w, h } = window.__project.baseSize(S.assets[c.assetId], S.project)
    return { x: S.project.width / 2, y: S.project.height / 2, w: w * 0.55, h: h * 0.55 }
  }, id)
  const top = box.y - box.h / 2, bottom = box.y + box.h / 2, left = box.x - box.w / 2, right = box.x + box.w / 2
  const Z = 0.3 * Math.min(box.w, box.h)
  const pixel = (name, x, y) => h.px(name, x / 1079, y / 1349)
  const luma = p => (p[0] + p[1] + p[2]) / 3
  await h.snap('base')

  await h.select(id)
  await page.locator('[data-side-tab="effects"]').click()
  await page.locator('[data-fx-search]').fill('сгиб')
  await page.locator('[data-fx-add="Световой сгиб"]').click()
  const fx = await h.ev((id) => window.__editor.getState().clips.find(c => c.id === id).effects.find(e => e.type === 'lumen')?.id, id)
  ok(!!fx, 'эффект добавлен кнопкой из списка')
  const card = page.locator(`[data-effect="${fx}"]`)
  const sides = card.locator('[data-lumen-side]')
  const pressed = () => sides.evaluateAll(els => els.filter(el => el.getAttribute('aria-pressed') === 'true').map(el => el.dataset.lumenSide).join(','))
  ok(await sides.count() === 4 && await pressed() === 'bottom', `в карточке ряд «Края» из четырёх кнопок, включён низ: ${await pressed()}`)
  const labels = await card.locator('[data-prop-label]').allTextContents()
  ok(labels.slice(1, 4).join(',') === 'Сила,Края,Длина сгиба' && !labels.includes('Снизу'), `под пресетом строки «Сила», «Края», «Длина сгиба», отдельных переключателей краёв нет: ${labels.join(', ')}`)
  await h.snap('on')

  const rows = await Promise.all([0.2, 0.5, 0.8].map(async x => [await pixel('base', left + x * box.w, top + box.h * 0.2), await pixel('on', left + x * box.w, top + box.h * 0.2)]))
  ok(rows.every(([a, b]) => a.every((v, i) => v === b[i])), `верх фото вне сгиба прежний до байта: ${JSON.stringify(rows)}`)
  // Начало зоны: сгиб входит с нулевой производной, шва нет
  const seam = await Promise.all([0.3, 0.6].map(async x => [await pixel('base', left + x * box.w, bottom - Z - 3), await pixel('on', left + x * box.w, bottom - Z - 3), await pixel('base', left + x * box.w, bottom - Z + 3), await pixel('on', left + x * box.w, bottom - Z + 3)]))
  ok(seam.every(([a, b]) => a.every((v, i) => v === b[i])), `в 3 единицах выше начала сгиба фото прежнее до байта: ${JSON.stringify(seam.map(s => s.slice(0, 2)))}`)
  ok(seam.every(([, , c, d]) => c.slice(0, 3).every((v, i) => Math.abs(v - d[i]) <= 6)), `в 3 единицах ниже начала сгиба цвет почти прежний (до 6 уровней), шва нет: ${JSON.stringify(seam.map(s => s.slice(2)))}`)

  const under = await pixel('on', box.x, bottom + Z * 0.5)
  ok(luma(under) > 90 && under[2] > under[0] + 25, `под фото на полдлины сгиба — веер холодного света: ${under}`)
  const far = await pixel('on', box.x, bottom + Z * 2 + Z * 1.3)
  ok(far.slice(0, 3).every(v => v <= 2), `за концом веера (вылет 100%) и ореолом пусто: ${far}`)
  const flank = await pixel('on', left - box.w * 0.08, bottom + Z * 0.2)
  await h.fxSet(id, 'lumen', fx, { flare: 0 })
  await h.snap('narrow')
  const flankNarrow = await pixel('narrow', left - box.w * 0.08, bottom + Z * 0.2)
  ok(luma(flank) > 60 && luma(flank) > luma(flankNarrow) * 3, `«Раскрытие» расширяет веер за боковой край фото: ${flank} против ${flankNarrow} без раскрытия`)
  await h.fxSet(id, 'lumen', fx, { flare: 0.7 })
  await h.png('v3-d15-lumen', 10)

  section('Нейтральное')
  await h.fxSet(id, 'lumen', fx, { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'нулевая сила сохраняет фотографию до байта')
  // Сила 1% сдвигает конец сгиба меньше чем на пиксель: фото выше сгиба прежнее с точностью до округления цели эффекта
  // (±1 уровень; ореол ложится только под слой, а крайний столбец фото полупрозрачен от сглаживания — под ним ореол виден законно)
  // линейно — сила 2% меняет кадр вдвое сильнее (сдвиг и подмешивание света пропорциональны силе), скачка от нуля нет
  const strength = async (amount) => {
    await h.fxSet(id, 'lumen', fx, { amount })
    await h.snap('a')
    return h.ev(({ from, x0, x1 }) => {
      const { data: A, W, H } = window.__snaps.base, B = window.__snaps.a.data
      let sum = 0, outside = 0
      for (let i = 0; i < A.length; i++) {
        const d = Math.abs(B[i] - A[i])
        sum += d
        const y = H - 1 - Math.floor((i >> 2) / W), x = (i >> 2) % W
        if (y < from && x >= x0 && x <= x1) outside = Math.max(outside, d)
      }
      return { sum, outside }
    }, { from: Math.floor(bottom - Z) - 1, x0: Math.ceil(left) + 1, x1: Math.floor(right) - 1 })
  }
  const s1 = await strength(0.01), s2 = await strength(0.02)
  ok(s1.sum > 0 && s1.outside <= 1 && s2.outside <= 1 && s2.sum / s1.sum > 1.6 && s2.sum / s1.sum < 2.4, `сила 1% и 2%: фото выше сгиба прежнее (до ${Math.max(s1.outside, s2.outside)} уровня), изменение растёт с силой линейно: ${s1.sum} → ${s2.sum}`)
  await h.fxSet(id, 'lumen', fx, { amount: 1 })

  section('Несколько краёв кнопками')
  await card.locator('[data-lumen-side="top"]').click()
  await card.locator('[data-lumen-side="left"]').click()
  await card.locator('[data-lumen-side="right"]').click()
  ok(await pressed() === 'bottom,top,left,right', `включены все четыре края: ${await pressed()}`)
  await h.snap('all')
  const around = [[box.x, top - Z * 0.4], [box.x, bottom + Z * 0.4], [left - Z * 0.4, box.y], [right + Z * 0.4, box.y]]
  const lit = await Promise.all(around.map(([x, y]) => pixel('all', x, y)))
  ok(lit.every(p => luma(p) > 120), `свет со всех четырёх сторон одновременно: ${JSON.stringify(lit)}`)
  const center = [await pixel('base', box.x, box.y), await pixel('all', box.x, box.y)]
  ok(center[0].every((v, i) => v === center[1][i]), `середина фото прежняя до байта: ${JSON.stringify(center)}`)
  await h.png('v3-d15-all', 10)
  await card.locator('[data-lumen-side="bottom"]').click()
  await h.wait()
  ok(await pressed() === 'top,left,right', 'низ выключается отдельно')
  await h.snap('no-bottom')
  ok(luma(await pixel('no-bottom', box.x, bottom + Z * 0.4)) < 40 && luma(await pixel('no-bottom', box.x, top - Z * 0.4)) > 120, 'без низа свет снизу ушёл, сверху остался')
  await h.undo()
  await h.wait()
  ok(await pressed() === 'bottom,top,left,right', 'отмена одним шагом возвращает низ')
  for (const s of ['top', 'left', 'right']) await card.locator(`[data-lumen-side="${s}"]`).click()
  ok(await pressed() === 'bottom', 'обратно только низ')
  await h.shot('v3-d15-panel')

  section('Цвет света и виды')
  const def = await h.fxDef('lumen')
  const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
  const warm = def.presets.find(p => p.label === 'Тёплый')
  await h.fxSet(id, 'lumen', fx, { ...defaults, ...warm.values })
  await h.snap('warm')
  const warmPx = await pixel('warm', box.x - box.w * 0.3, bottom + Z * 0.6)
  await h.fxSet(id, 'lumen', fx, defaults)
  await h.snap('cold')
  const coldPx = await pixel('cold', box.x - box.w * 0.3, bottom + Z * 0.6)
  ok(warmPx[0] > warmPx[2] + 20 && coldPx[2] > coldPx[0] + 10, `цвет света красит веер: тёплый ${warmPx}, холодный ${coldPx}`)

  section('Пятно в центре')
  // Ввод числом в поле карточки, как монтажёр: клик по значению, число, Enter
  const number = async (key, value) => {
    const row = card.locator(`[data-prop="fx:lumen:${fx}.${key}"]`).first()
    await row.locator('[data-numfield]').first().click()
    const input = row.locator('input').first()
    await input.fill(String(value)); await input.press('Enter')
    await h.wait()
  }
  const spotAt = async (name) => {
    await h.snap(name)
    const y = bottom + Z * 0.05
    return { mid: luma(await pixel(name, box.x, y)), side: luma(await pixel(name, left + box.w * 0.08, y)) }
  }
  const spot1 = await spotAt('spot100')
  await number('spot', 0)
  ok(await h.ev(({ id, fx }) => window.__editor.getState().clips.find(c => c.id === id).props[`fx:lumen:${fx}.spot`].v, { id, fx }) === 0, 'в поле «Пятно в центре» введено 0%')
  const spot0 = await spotAt('spot0')
  await number('spot', 200)
  const spot2 = await spotAt('spot200')
  ok(spot0.mid < spot1.mid - 25 && Math.abs(spot0.mid - spot0.side) < Math.abs(spot1.mid - spot1.side) / 2,
    `0% убирает пятно: середина темнее (${spot0.mid.toFixed(0)} против ${spot1.mid.toFixed(0)}), поперёк веера ровнее (разница ${Math.abs(spot0.mid - spot0.side).toFixed(0)} против ${Math.abs(spot1.mid - spot1.side).toFixed(0)})`)
  ok(spot2.mid > spot1.mid + 5 && spot2.mid - spot2.side > spot1.mid - spot1.side, `200% — пятно ярче и собраннее: середина ${spot2.mid.toFixed(0)}, сбоку ${spot2.side.toFixed(0)}`)
  await h.png('v3-d15-spot200', 0)
  await h.fxSet(id, 'lumen', fx, { spot: 0 })
  await h.png('v3-d15-spot0', 0)
  await h.fxSet(id, 'lumen', fx, { spot: 1 })

  const different = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'lumen', fx, { ...defaults, ...p.values })
    await h.snap(`p${i}`)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
  }
  ok(def.category === 'Свет' && def.presets.length === 6 && different.every(Boolean), 'шесть разных видов в разделе «Свет»')
  await h.fxSet(id, 'lumen', fx, defaults)

  section('Ключи силы')
  await h.keys(id, `fx:lumen:${fx}.amount`, [[0, 0], [20, 1.15], [30, 1]])
  await h.moves(0, 15, 'ключи силы поднимают сгиб от нуля')
  await h.strip('v3-d15-strip', [0, 4, 8, 12, 16, 20, 25, 30], { cols: 4, width: 300 })
  await h.stable(12)
  await h.reloadKeeps(12)
})
