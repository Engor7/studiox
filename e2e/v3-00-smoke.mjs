/// Этапы 00/Q0: образец проверки по смыслу, действия мышью и обязательная раскадровка.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Кадр рисуется и повторяется')
  await h.reset()
  const id = await h.photo()
  await h.snap('base')
  const s = await h.stats('base')
  ok(s.lit > 0.2, `в кадре есть картинка: ${(s.lit * 100).toFixed(0)}% непустых пикселей`)
  await h.stable(0)

  section('Нейтральный эффект не меняет кадр, настоящий меняет')
  // У эффекта должно быть объявлено neutral: иначе одна пересэмплировка слоя меняет округление цвета на ±1 уровень
  const fx = await h.fx(id, 'soft', { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', '«Мягкость» с силой 0')
  await h.fxSet(id, 'soft', fx, { amount: 0.8 })
  await h.snap('on')
  await h.differs('base', 'on', '«Мягкость» 80%')
  await h.png('v3-00-soft')

  section('Ключи и перезагрузка')
  await h.keys(id, 'opacity', [[0, 1], [30, 0.2]])
  await h.moves(0, 30)
  await h.reloadKeeps(15)

  section('Мышь в долях кадра: 100%, увеличение и сдвиг холста')
  await h.reset([800, 600])
  const photo = await h.photo()
  await h.select([])
  await h.page.locator('[data-view-btn="zoom-100"]').click()
  await h.wait(260)
  await h.clickAt(0.45, 0.45)
  ok(await h.ev((id) => window.__editor.getState().selection.includes(id), photo), 'clickAt выбирает фотографию на холсте')

  for (const pct of [100, 200]) {
    if (pct === 200) {
      await h.page.keyboard.press('Meta+Equal')
      await h.page.keyboard.press('Meta+Equal')
      await h.wait(260)
      await h.drag([0.5, 0.5], [0.54, 0.53], { mods: ['Space'] })
      await h.wait(260)
    }
    const view = await h.ev(() => {
      const s = window.__editor.getState(), v = s.stageView
      return { pct: window.__stageView.scalePercent(v.scale) * 100, ox: v.ox, oy: v.oy }
    })
    ok(Math.abs(view.pct - pct) < 0.01 && (pct === 100 || (Math.abs(view.ox) > 1 && Math.abs(view.oy) > 1)), `холст ${pct}%, сдвиг (${view.ox.toFixed(1)}, ${view.oy.toFixed(1)})`)
    const before = (await h.clip(photo)).props.position.v
    const from = [before[0] / 800 - 0.03, before[1] / 600 - 0.05]
    await h.drag(from, [from[0] + 0.1, from[1]], { steps: 10, mods: ['Meta'] })
    const after = (await h.clip(photo)).props.position.v
    const dx = after[0] - before[0], dy = after[1] - before[1]
    ok(Math.abs(dx - 80) <= 1 && Math.abs(dy) <= 1, `drag на 0,1 ширины при ${pct}%: Δx=${dx.toFixed(3)}, Δy=${dy.toFixed(3)} px (нужно 80±1 и 0±1)`)
  }
  await h.shot('v3-00-mouse-panel')

  section('Раскадровка: движение фото и подписи времени')
  await h.page.locator('[data-view-btn="zoom-fit"]').click()
  await h.keys(photo, 'position', [[0, [240, 300, 0]], [60, [560, 300, 0]]])
  await h.strip('v3-00-strip', [0, 10, 20, 30, 40, 50, 60, 70])
})
