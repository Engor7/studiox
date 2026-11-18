// A5: изгиб — геометрия, ноль сохраняет прежний кадр, глубина и ключи настоящие.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const W = 1200, H = 900
  await h.reset([W, H])
  const id = await h.photo()
  await h.set(id, 'scale', [0.75, 0.75, 1])

  section('Нулевой изгиб и дуга')
  // Отсутствующее свойство воспроизводит старый слой до добавления изгиба
  await h.ev(id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id)
    const props = { ...c.props }
    delete props.bend
    S.updateClip(id, { props })
  }, id)
  await h.snap('base')
  await h.set(id, 'bend', [0, 0, 0])
  await h.snap('zero')
  await h.same('base', 'zero', 'нулевой изгиб сохраняет плоский кадр')
  const box = await h.ev(() => {
    const { data, W, H } = window.__snaps.base
    let x0 = W, y0 = H, x1 = 0, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4
      if (data[i] + data[i + 1] + data[i + 2] <= 12) continue
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
    return { x0, y0, x1, y1 }
  })
  const lit = async (name, x, y) => (await h.px(name, x / W, y / H)).slice(0, 3).reduce((a, b) => a + b, 0) > 12
  await h.set(id, 'bend', [120, 0, 0])
  await h.snap('arc')
  ok((await h.diff('base', 'arc')).count > 0 && await lit('base', box.x0 + 5, H / 2) && !await lit('arc', box.x0 + 5, H / 2), 'дуга 120° меняет кадр и сужает фотографию')
  ok(!await lit('arc', box.x0 + 5, box.y0 + 5) && await lit('arc', W / 2, box.y0 + 5), 'верхняя кромка дугой: угол прежней рамки пуст, середина заполнена')
  await h.png('v3-a5-arc')
  await h.set(id, 'bend', [-120, 0, 0])
  await h.snap('negative')
  await h.differs('arc', 'negative', 'отрицательный изгиб выгибает в другую сторону')

  section('Кольцо и поворот')
  await h.set(id, 'bend', [360, 0, 0])
  await h.snap('ring0')
  await h.set(id, 'rotation', [0, 180, 0])
  await h.snap('ring180')
  ok((await h.diff('ring0', 'ring180')).count > 0 && (await h.stats('ring0')).lit > 0.02 && (await h.stats('ring180')).lit > 0.02, 'полное кольцо непустое с обеих сторон, поворот 180° меняет картинку')
  await h.set(id, 'rotation', [0, 30, 0])
  await h.png('v3-a5-ring')

  section('Общая глубина с плоской фигурой')
  await h.set(id, 'rotation', [0, 0, 0])
  await h.set(id, 'bend', [120, 0, 0])
  await h.snap('without-plane')
  const plane = await h.shape([0, 0.2, 1, 1], [W, H], { position: [W / 2, H / 2, 60] })
  await h.snap('depth')
  const blue = p => p[0] <= 1 && Math.abs(p[1] - 51) <= 1 && p[2] >= 254
  const center = await h.px('without-plane', 0.5, 0.5)
  ok(!blue(center) && (await h.px('depth', 0.5, 0.5)).every((v, i) => v === center[i]), 'середина фотографии перекрывает фигуру в глубине')
  ok(await lit('without-plane', W * 0.73, H / 2) && blue(await h.px('depth', 0.73, 0.5)), 'фигура перекрывает ушедший вглубь край фотографии')
  await h.set(plane, 'opacity', 0)

  section('Ключи и сохранение')
  await h.keys(id, 'bend', [[0, [0, 0, 0]], [30, [180, 0, 0]]])
  await h.moves(0, 30, 'ключи изгиба от 0° до 180° меняют геометрию')
  await h.stable(10)
  await h.reloadKeeps(0)
})
