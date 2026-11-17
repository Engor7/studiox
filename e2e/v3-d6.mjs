// D6: серии вспышек на фотографии, точная пауза, пять видов и повторяемое случайное мерцание.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Нейтральность и серия из трёх вспышек при 30 к/с')
  await h.reset([1080, 1350], 30)
  const id = await h.photo()
  await h.snap('base')
  const base = await h.stats('base'), brightness = s => s.mean.reduce((a, b) => a + b, 0)
  const fx = await h.fx(id, 'flash', { amount: 0, rate: 6, count: 3, pause: 2 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 не меняет фотографию')
  await h.fxSet(id, 'flash', fx, { amount: 1, rate: 0 })
  await h.snap('stopped')
  await h.same('base', 'stopped', 'частота 0 не меняет фотографию')
  await h.fxSet(id, 'flash', fx, { rate: 6 })
  await h.snap('first', 0)
  ok(brightness(await h.stats('first')) > brightness(base), 'кадр 0 светлее исходной фотографии')
  await h.png('v3-d6-photo', 0)
  await h.snap('pause', 20)
  await h.same('base', 'pause', 'кадр 20 между сериями равен исходному')
  await h.snap('second', 75)
  ok(brightness(await h.stats('second')) > brightness(base), 'кадр 75: вторая серия снова осветляет фотографию')

  section('Мигание, экспозиция, негатив и затемнение')
  await h.fxSet(id, 'flash', fx, { mode: 4 })
  await h.snap('blink', 0)
  const center = await h.px('blink', 0.5, 0.5)
  ok(center.slice(0, 3).every(v => v === 0), `«Мигание слоя»: в момент вспышки центр чёрный, ${center}`)
  await h.fxSet(id, 'flash', fx, { amount: 0.4, bloom: 0 })
  for (const mode of [1, 2, 3]) {
    await h.fxSet(id, 'flash', fx, { mode })
    await h.snap(`mode${mode}`, 0)
  }
  ok(brightness(await h.stats('mode1')) > brightness(base)
    && (await h.diff('base', 'mode2')).count > 0
    && brightness(await h.stats('mode3')) < brightness(base), 'экспозиция осветляет, негатив меняет цвет, затемнение гасит')

  section('Случайность повторяется при перемотке и после сохранения')
  await h.fxSet(id, 'flash', fx, { mode: 0, amount: 1, rate: 5, count: 0, random: 0.8, bloom: 0.3 })
  await h.stable(1)
  await h.reloadKeeps(1)
})
