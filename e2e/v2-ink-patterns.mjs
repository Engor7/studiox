// По трём образцам: дымчатый рост, жидкие затёки и сухие волокна; единая карточка и миграция прежних Чернил.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  section('Одна «Гуашь»: прежние чернила и три новых рисунка')
  const def = await h.fxDef('ink')
  const menu = await h.ev(() => window.__fx.EFFECTS.filter(e => ['ink', 'inkWash'].includes(e.type)).map(e => e.name))
  ok(menu.length === 1 && menu[0] === 'Гуашь' && def.presets.some(p => p.label === 'Чернила'), 'в меню одна «Гуашь», «Чернила» доступны готовым видом')
  await h.ev(() => {
    const ink = window.__fx.EFFECTS.find(e => e.type === 'ink')
    // Складываем маски до 8-битного вывода: два отдельных кадра получают два независимых округления и дизеринга.
    window.__fx.EFFECTS.push({ ...ink, type: 'inkComplement', neutral: () => false, render(ctx, input, v, data) {
      const a = ink.render(ctx, input, { ...v, dir: 1 }, data)
      const b = ink.render(ctx, input, { ...v, dir: 0 }, data)
      return ctx.pass('uniform sampler2D uA, uB; void main() { o = texture(uA, vUv) + texture(uB, vUv); }', { uA: a, uB: b })
    } })
  })
  const styles = ['Дымчатое пятно', 'Чернильные пятна', 'Сухая кисть']
  const area = name => h.ev(name => {
    const { data, W, H } = window.__snaps[name]
    let sum = 0, partial = 0, solid = 0, empty = 0, xsum = 0, ysum = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const value = data[(y * W + x) * 4] / 255
      sum += value
      xsum += value * x
      ysum += value * (H - 1 - y)
      if (value > 0.05 && value < 0.95) partial++
      if (value >= 0.95) solid++
      if (value === 0) empty++
    }
    return { mean: sum / (W * H), partial: partial / (W * H), solid: solid / (W * H), empty: empty / (W * H), x: xsum / sum / W, y: ysum / sum / H }
  }, name)
  await h.reset([768, 432])
  const id = await h.shape([1, 1, 1, 1], [768, 432])
  await h.snap('white')
  const fx = await h.fx(id, 'ink')
  for (const [index, label] of styles.entries()) {
    section(label)
    await h.ev(({ id, fx, index }) => window.__effects.applyFxPreset(id, fx, index), { id, fx, index: def.presets.findIndex(p => p.label === label) })
    await h.fxSet(id, 'ink', fx, { auto: 0, dir: 1, p: 0, swirl: 0, spots: 1 })
    await h.snap('start')
    await h.fxSet(id, 'ink', fx, { p: 1 })
    await h.snap('end')
    ok((await h.stats('start')).mean.every(v => v === 0) && (await h.diff('white', 'end')).count === 0, `${label}: точные пустой и полный кадры`)
    for (const [n, p] of [[0, 0.35], [1, 0.6], [2, 0.85]]) {
      await h.fxSet(id, 'ink', fx, { p })
      await h.snap(`growth${n}`)
    }
    const areas = await Promise.all([0, 1, 2].map(n => area(`growth${n}`)))
    const reversals = await h.ev(() => {
      const a = window.__snaps.growth0.data, b = window.__snaps.growth1.data, c = window.__snaps.growth2.data
      let n = 0
      for (let i = 0; i < a.length; i += 4) if (a[i] > b[i] || b[i] > c[i]) n++
      return n
    })
    ok(reversals === 0 && areas[0].mean < areas[1].mean && areas[1].mean < areas[2].mean, `пятно растёт, ни один пиксель не исчезает: ${areas.map(a => a.mean.toFixed(3)).join(' → ')}`)
    ok(areas[1].solid > 0.01 && areas[1].empty > 0.1 && areas[1].partial > 0.03, `плотное ядро ${(areas[1].solid * 100).toFixed(1)}%, прозрачное окружение и неоднородная полупрозрачная кайма ${(areas[1].partial * 100).toFixed(1)}%`)
    await h.fxSet(id, 'ink', fx, { p: 0.6 })
    await h.snap(`style${index}`)
    await h.patch(id, { hidden: true })
    const complementId = await h.shape([1, 1, 1, 1], [768, 432])
    await h.fx(complementId, 'inkComplement', { ...def.presets.find(p => p.label === label).values, auto: 0, p: 0.6, spots: 1, swirl: 0 })
    await h.snap('complement')
    const complement = await h.diff('white', 'complement')
    ok(complement.max <= 1, `при исчезновении растёт то же пятно: сумма масок равна исходнику, ошибка ${complement.max}, допуск один уровень округления`)
    await h.patch(complementId, { hidden: true })
    await h.patch(id, { hidden: false })
    if (!index) {
      await h.png('v2-ink-patterns-cloud')
    } else {
      await h.ev(() => window.__editor.getState().setProject({ background: '#ffffff' }))
      await h.set(id, 'fill', [0, 0, 0, 1])
      await h.png(index === 1 ? 'v2-ink-patterns-liquid' : 'v2-ink-patterns-brush')
      await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
      await h.set(id, 'fill', [1, 1, 1, 1])
    }
  }
  ok((await h.diff('style0', 'style1')).count > 0 && (await h.diff('style1', 'style2')).count > 0, 'дымчатая, жидкая и сухая кромки различаются')

  section('Центр, количество, течение и интерфейс')
  const before = await area('style2')
  await h.fxSet(id, 'ink', fx, { cx: 0.25, cy: 0.65 })
  await h.snap('shifted')
  const after = await area('shifted')
  ok(after.x < before.x - 0.1 && after.y > before.y + 0.03, `центр переносит пятно влево и вниз: (${before.x.toFixed(2)}, ${before.y.toFixed(2)}) → (${after.x.toFixed(2)}, ${after.y.toFixed(2)})`)
  await h.fxSet(id, 'ink', fx, { pattern: 2, cx: 0.5, cy: 0.5, spots: 1 })
  await h.snap('single')
  await h.fxSet(id, 'ink', fx, { spots: 5 })
  await h.snap('five')
  await h.differs('single', 'five', 'пять очагов дают несколько сливающихся пятен')
  await h.fxSet(id, 'ink', fx, { spots: 1, swirl: 0.3 })
  await h.moves(0, 20, 'дымчатая кромка шевелится при неподвижном ходе')
  await h.stable(20)
  await h.fxSet(id, 'ink', fx, { swirl: 0 })
  await h.snap('frozen0', 0)
  await h.snap('frozen20', 20)
  await h.same('frozen0', 'frozen20', 'нулевое течение останавливает пятно до байта')
  await h.select(id)
  await h.wait(350)
  const card = h.page.locator(`[data-effect="${fx}"]`)
  await card.locator('select').first().selectOption(String(def.presets.findIndex(p => p.label === 'Чернила')))
  const c = await h.clip(id)
  ok(c.props[`fx:ink:${fx}.density`].v === 0.85 && c.props[`fx:ink:${fx}.pattern`].v === 0, 'выбор «Чернила» в той же карточке включает пигмент и прежние разводы')
  await h.undo()
  ok((await h.clip(id)).props[`fx:ink:${fx}.pattern`].v === 2, 'смена вида отменяется одним шагом')

  section('Новый рисунок на настоящем фото')
  await h.reset([768, 432])
  const photo = await h.photo()
  await h.fx(photo, 'ink', { ...def.presets.find(p => p.label === 'Чернильные пятна').values, spots: 1, auto: 0, dir: 1, p: 0.6, swirl: 0 })
  await h.png('v2-ink-patterns-photo')

  section('Старый проект с отдельными «Чернилами»')
  await h.reset([192, 192])
  const legacy = await h.shape([1, 1, 1, 1], [192, 192])
  await h.ev(() => {
    const def = window.__fx.EFFECTS.find(e => e.type === 'ink')
    const values = def.presets.find(p => p.label === 'Чернила').values
    window.__fx.EFFECTS.push({ ...def, type: 'inkWash', params: def.params.map(p => p.key in values ? { ...p, def: values[p.key] } : p) })
  })
  const oldFx = await h.fx(legacy, 'inkWash', { auto: 0, p: 0.5, swirl: 0 })
  await h.keys(legacy, `fx:inkWash:${oldFx}.density`, [[0, 0.4], [20, 0.9]])
  const beforeKeys = (await h.clip(legacy)).props[`fx:inkWash:${oldFx}.density`].keys
  await h.reloadKeeps(10, 'старые «Чернила» после объединения сохраняют кадр')
  const migrated = await h.clip(legacy)
  ok(migrated.effects[0].type === 'ink' && migrated.effects[0].id === oldFx && !Object.keys(migrated.props).some(p => p.startsWith('fx:inkWash:')) && JSON.stringify(migrated.props[`fx:ink:${oldFx}.density`].keys) === JSON.stringify(beforeKeys), 'тип и пути перенесены в «Гуашь», id эффекта и все ключи сохранены')
})
