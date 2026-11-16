// Этап 00 плана v3: сама быстрая проверка работает. Образец файла этапа — копировать и менять сценарий.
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

  section('Ключи, отмена, перезагрузка')
  await h.keys(id, 'opacity', [[0, 1], [30, 0.2]])
  await h.moves(0, 30)
  await h.reloadKeeps(15)
})
