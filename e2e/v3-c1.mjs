// C1: фон «Сетка», рисунок на заливке, создание фона, виды и движение.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Тонкая сетка и светящиеся узлы')
  await h.reset()
  const id = await h.shape([0.05, 0.2, 0.6, 1], [1080, 1350])
  await h.snap('base')
  const fx = await h.fx(id, 'bgGrid', { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 сохраняет заливку')
  await h.fxSet(id, 'bgGrid', fx, { amount: 1 })
  await h.snap('grid')
  const center = [0.5 + 34 / 1080, 0.5 + 34 / 1350]
  const base = await h.px('base', ...center), empty = await h.px('grid', ...center)
  ok(empty.every((v, i) => v === base[i]), `в центре клетки заливка прежняя: ${empty}`)
  const line = await h.px('grid', 0.5 + 68 / 1080, 0.5 + 34 / 1350)
  ok(line.slice(0, 3).every((v, i) => v > base[i] + 15), `тонкая линия светлее подложки: ${line}`)
  const node = await h.px('grid', 0.5, 0.5)
  ok(node.slice(0, 3).every((v) => v > 245), `крупный узел почти белый: ${node}`)
  await h.png('v3-c1-grid')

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
  ok(visible && await h.page.getByText('Сетка', { exact: true }).first().isVisible(), 'кнопка «Фон» видна, в меню есть «Сетка»')
  await h.page.keyboard.press('Escape')

  section('Движение, виды и сохранение')
  await h.fxSet(id, 'bgGrid', fx, { mDriftX: 60 })
  await h.moves(0, 15, '«Плывёт X» 60 двигает рисунок')
  await h.stable(15)
  const def = await h.fxDef('bgGrid')
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  let different = true
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'bgGrid', fx, { ...defaults, ...p.values })
    await h.snap(`p${i}`)
    if (i) different &&= (await h.diff(`p${i - 1}`, `p${i}`)).count > 0
  }
  ok(different && def.presets.length === 7, 'все семь видов рисуются и отличаются от соседнего')
  const floor = def.presets.find((p) => p.label === 'Пол вдаль')
  await h.fxSet(id, 'bgGrid', fx, { ...defaults, ...floor.values })
  await h.png('v3-c1-floor', 15)
  await h.reloadKeeps(15)
})
