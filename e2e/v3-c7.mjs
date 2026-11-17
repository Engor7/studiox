// C7: «Свет из окна» — листва, ветки, пальма, блики воды: рисунки различаются, густота, ветер, старые пункты на месте, виды.
import { ok, section, smoke } from './smoke.mjs'

const TYPE = 'windowLight'

await smoke(async (h) => {
  section('Новые рисунки на светлой стене')
  await h.reset()
  const id = await h.shape([0.85, 0.85, 0.87, 1], [1080, 1350])
  await h.snap('base')
  const fx = await h.fx(id, TYPE, {})
  const def = await h.fxDef(TYPE)
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  const show = (values) => h.fxSet(id, TYPE, fx, { ...defaults, ...values })
  for (const p of [3, 4, 5, 6]) {
    await show({ pattern: p })
    await h.snap(`pat${p}`, 10)
  }
  const pairs = []
  for (const a of [3, 4, 5, 6]) for (const b of [3, 4, 5, 6]) if (a < b && !(await h.diff(`pat${a}`, `pat${b}`)).count) pairs.push(`${a}=${b}`)
  ok(!pairs.length, `листва, ветки, пальма и блики воды рисуют разное${pairs.length ? ` — совпали ${pairs}` : ''}`)

  // Доля пикселей не в тени: свет только в просветах
  const litShare = (name) => h.ev(({ name }) => {
    const A = window.__snaps.base.data, B = window.__snaps[name].data
    let n = 0
    for (let i = 0; i < A.length; i += 4) if (B[i] > A[i] - 10) n++
    return n / (A.length / 4)
  }, { name })
  const share = []
  for (const density of [0.8, 0.5, 0.2]) {
    await show({ pattern: 3, density, clouds: 0 })
    await h.snap(`d${density}`, 10)
    share.push(await litShare(`d${density}`))
  }
  ok(share[0] < share[1] && share[1] < share[2], `реже крона — больше света: ${share.map((s) => (s * 100).toFixed(0) + '%').join(' < ')}`)

  section('Ветер')
  await show({ pattern: 3 })
  await h.moves(0, 30, 'листва шевелится от ветра')
  await show({ pattern: 3, wind: 0, clouds: 0, sway: 0, shimmer: 0 })
  await h.snap('calm0', 0)
  await h.snap('calm30', 30)
  await h.same('calm0', 'calm30', 'без ветра, облаков, покачивания и переливов кадры 0 и 30 равны')
  await show({ pattern: 3, still: 1 })
  await h.snap('still0', 0)
  await h.snap('still30', 30)
  await h.same('still0', 'still30', '«Замереть» при ветре останавливает свет')
  await h.stable(10)

  section('Виды')
  const leaves = def.presets.find((p) => p.label === 'Солнечные зайчики')
  await show(leaves.values)
  await h.png('v3-c7-leaves', 10)
  await show(def.presets.find((p) => p.label === 'Пальма').values)
  await h.png('v3-c7-palm', 10)
  const names = await h.ev(() => window.__fx.EFFECTS.find((e) => e.type === 'windowLight').params.find((p) => p.key === 'pattern').options.map((o) => o.label))
  ok(names.slice(0, 8).join() === 'Окно,Арка,Жалюзи,Листва,Ветки,Пальма,Блики воды,Окно и листва', `старые пункты на прежних номерах, новые в конце: ${names}`)

  section('Листва над синим фоном с сеткой')
  await h.reset()
  await h.page.waitForFunction(() => !!window.__background)
  const bg = await h.ev(() => window.__background.addBackground('bgGrid'))
  await h.set(bg, 'fill', [0.1, 0.38, 0.85, 1])
  await h.shape([1, 0.45, 0.1, 1], [220, 220], { radius: 110, position: [330, 420, 0] })
  await h.shape([0.55, 0.95, 0.2, 1], [200, 200], { radius: 100, position: [760, 960, 0] })
  const adj = await h.add('Adjust')
  const afx = await h.fx(adj, TYPE, {})
  await h.fxSet(adj, TYPE, afx, { ...defaults, ...leaves.values })
  await h.png('v3-c7-scene', 10)

  section('Слой с окном после перезагрузки')
  await h.fxSet(adj, TYPE, afx, { ...defaults, pattern: 0 })
  await h.reloadKeeps(10, 'рисунок «Окно» после перезагрузки тот же')
})
