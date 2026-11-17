// C4: фоны «Глубина» и «Мягкий градиент»: ноль, затемнение углов, движение, плавность, виды.
import { background, presetsDiffer } from './bg.mjs'
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Глубина')
  await h.reset()
  const deep = await background(h, 'bgDeep', [0.05, 0.06, 0.09, 1])
  await h.snap('deep')
  const corner = await h.px('deep', 0.02, 0.02), center = await h.px('deep', 0.5, 0.5)
  const sum = (c) => c[0] + c[1] + c[2]
  ok(sum(corner) < sum(center), `угол темнее центра: ${corner} < ${center}`)
  await presetsDiffer(h, deep)
  await h.moves(0, 60, '«Глубина» дышит')
  await h.stable(30)
  await h.png('v3-c4-deep', 30)
  await deep.preset('Спираль')
  await h.png('v3-c4-spiral', 30)

  section('Мягкий градиент')
  await h.reset()
  const mesh = await background(h, 'bgMesh', [0.05, 0.06, 0.09, 1])
  await presetsDiffer(h, mesh)
  await h.moves(0, 60, 'пятна плавают')
  await h.snap('mesh', 30)
  let jump = 0
  for (let i = 0; i < 40; i++) {
    const a = await h.px('mesh', 0.4 + i * 0.005, 0.5), b = await h.px('mesh', 0.4 + i * 0.005 + 1 / 1079, 0.5)
    jump = Math.max(jump, ...a.slice(0, 3).map((v, k) => Math.abs(v - b[k])))
  }
  ok(jump <= 4, `соседние пиксели в центре отличаются не больше чем на 4 уровня: ${jump}`)
  await h.stable(30)
  await h.png('v3-c4-mesh', 30)
  await h.reloadKeeps(30)
})
