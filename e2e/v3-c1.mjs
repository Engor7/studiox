// C1: фон «Сетка», узоры, знаки с отступом, создание фона, виды и движение.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Сетка, крупные линии и знаки с отступом')
  await h.reset()
  const id = await h.shape([0.05, 0.2, 0.6, 1], [1080, 1350])
  await h.snap('base')
  const fx = await h.fx(id, 'bgGrid', { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 сохраняет заливку')
  await h.fxSet(id, 'bgGrid', fx, { amount: 1 })
  await h.snap('grid')
  const at = (x, y) => [0.5 + x / 1080, 0.5 + y / 1350]
  const base = await h.px('base', ...at(32, 32)), empty = await h.px('grid', ...at(32, 32))
  const minor = await h.px('grid', ...at(64, 32)), major = await h.px('grid', ...at(0, 32))
  ok(minor[2] > base[2] + 6 && major[2] > minor[2] + 10, `крупная линия заметнее тонкой: ${major} > ${minor}`)
  const gap = await h.px('grid', ...at(0, 9)), node = await h.px('grid', ...at(0, 0))
  ok(empty.every((v, i) => v === base[i]) && gap.every((v, i) => Math.abs(v - base[i]) <= 2) && node[0] > major[0] + 20,
    `между линиями заливка прежняя: ${empty}; у плюса отступ: ${gap}, узел ${node}`)
  await h.png('v3-c1-grid')
  await h.set(id, 'fill', [0, 0, 0, 0])
  await h.snap('clear')
  await h.fxSet(id, 'bgGrid', fx, { where: 1 })
  await h.snap('inside')
  const [seen, hole, hidden] = [await h.px('clear', ...at(0, 32)), await h.px('clear', ...at(32, 32)), await h.px('inside', ...at(0, 32))]
  ok(seen[0] > 40 && hole[0] < 3 && hidden[0] < 3, `без заливки сетка видна: ${seen}, между линиями пусто: ${hole}; «По заливке» прячет: ${hidden}`)
  await h.fxSet(id, 'bgGrid', fx, { where: 0 })
  await h.set(id, 'fill', [0.05, 0.2, 0.6, 1])

  section('Фон на таймлайне')
  await h.page.waitForFunction(() => !!window.__background)
  const created = await h.ev(() => {
    const id = window.__background.addBackground('bgGrid')
    const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id)
    return !!c && c.kind === 'shape' && c.effects.some((e) => e.type === 'bgGrid')
      && c.props.size.v[0] === S.project.width && c.props.size.v[1] === S.project.height && S.clips[0].id === id
  })
  ok(created, 'addBackground создаёт фигуру с сеткой во весь кадр внизу стопки')
  const button = h.page.locator('[data-add-background]')
  const visible = await button.isVisible()
  if (visible) await button.click()
  ok(visible && await h.page.getByRole('button', { name: 'Сетка', exact: true }).and(h.page.locator(':not([data-effects-panel] *)')).isVisible(), 'кнопка «Фон» видна, в меню есть «Сетка»')
  await h.page.keyboard.press('Escape')

  section('Виды, движение и сохранение')
  const def = await h.fxDef('bgGrid')
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  let different = true
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'bgGrid', fx, { ...defaults, ...p.values })
    await h.snap(`p${i}`)
    if (i) different &&= (await h.diff(`p${i - 1}`, `p${i}`)).count > 0
  }
  ok(different, `все ${def.presets.length} видов рисуются и отличаются от соседнего`)
  const shot = async (label, name) => {
    await h.fxSet(id, 'bgGrid', fx, { ...defaults, ...def.presets.find((p) => p.label === label).values })
    await h.png(name, 15)
  }
  await shot('Перекрестья', 'v3-c1-cross')
  await shot('Подсветка', 'v3-c1-light')
  await shot('Пол', 'v3-c1-floor')
  await h.moves(0, 15, '«Пол» плывёт к зрителю')
  await h.stable(15)
  await h.reloadKeeps(15)
})
