// C3: фоны «Рельеф» и «Линии»: ноль, доля линий, движение, повтор, виды.
import { background, presetsDiffer } from './bg.mjs'
import { ok, section, smoke } from './smoke.mjs'

const changed = async (h, a, b) => {
  const d = await h.ev(({ a, b }) => {
    const A = window.__snaps[a].data, B = window.__snaps[b].data
    let n = 0
    for (let i = 0; i < A.length; i += 4) if (A[i] !== B[i] || A[i + 1] !== B[i + 1] || A[i + 2] !== B[i + 2]) n++
    return n / (A.length / 4)
  }, { a, b })
  return d
}

await smoke(async (h) => {
  section('Рельеф')
  await h.reset()
  const topo = await background(h, 'bgTopo', [0.05, 0.08, 0.14, 1])
  await h.snap('topo')
  const share = await changed(h, 'bgTopo-base', 'topo')
  ok(share > 0.02 && share < 0.3, `«Рельеф» — линии, а не заливка: изменено ${(share * 100).toFixed(1)}%`)
  await presetsDiffer(h, topo)
  await h.moves(0, 30, '«Рельеф» шевелится на месте')
  await h.stable(45)
  await h.png('v3-c3-topo')

  section('Линии')
  await h.reset()
  const lines = await background(h, 'bgLines', [0.05, 0.08, 0.14, 1])
  await presetsDiffer(h, lines)
  await h.moves(0, 30, '«Линии» шевелятся на месте')
  await h.stable(45)
  await h.png('v3-c3-lines')
  await h.reloadKeeps(45)
})
