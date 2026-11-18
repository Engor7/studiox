// A6: нейтральная лента, бегущая волна, усиление от прокрутки и цилиндр без щели.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout && !!window.__groups)
  const W = 1920, H = 1080
  const colors = [[1, 0.2, 0.3, 1], [1, 0.55, 0.15, 1], [1, 0.85, 0.15, 1], [0.15, 0.8, 0.5, 1], [0.1, 0.65, 1, 1], [0.45, 0.3, 1, 1], [0.8, 0.3, 1, 1], [1, 0.3, 0.65, 1]]
  const scene = async n => {
    await h.reset([W, H])
    const ids = []
    for (const c of colors.slice(0, n).reverse()) ids.push(await h.shape(c, [300, 300]))
    await h.select(ids)
    return h.ev(() => window.__groups.groupSelection())
  }
  const choose = (group, kind) => h.ev(({ group, kind }) => window.__layout.setLayout(group, kind), { group, kind })
  const flags = async (group, patch) => {
    const c = await h.clip(group)
    await h.patch(group, { layout: { ...c.layout, ...patch } })
  }

  section('Прежний ряд и нулевая лента')
  let group = await scene(6)
  await choose(group, 'row')
  await h.set(group, 'lay.cell', [300, 300, 0])
  await h.set(group, 'lay.gap', 0)
  await h.ev(group => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === group)
    const props = { ...c.props }, layout = { ...c.layout }
    for (const k of ['wave', 'waveLen', 'waveSpeed', 'waveBySpeed', 'ribbonTwist']) delete props[`lay.${k}`]
    delete layout.ribbon
    S.updateClip(group, { props, layout })
  }, group)
  await h.snap('a4-row')
  await h.set(group, 'lay.wave', 200)
  await h.set(group, 'lay.waveLen', 1400)
  await h.set(group, 'lay.waveSpeed', 0.3)
  await h.set(group, 'lay.waveBySpeed', 0)
  await h.set(group, 'lay.ribbonTwist', 0)
  await flags(group, { ribbon: false })
  await h.snap('off')
  await h.same('a4-row', 'off', 'выключенная лента сохраняет кадр A4 с новыми числами')
  await h.set(group, 'lay.wave', 0)
  await h.page.locator('[data-layout-ribbon] button').click()
  await h.snap('zero')
  await h.same('off', 'zero', 'лента с волной 0 совпадает с обычным рядом')

  section('Волна и скорость')
  await h.set(group, 'lay.wave', 200)
  await h.snap('wave', 20)
  await h.differs('zero', 'wave', 'волна 200 гнёт ленту')
  const holes = await h.ev(() => {
    const { data, W, H } = window.__snaps.wave
    const row = Array.from({ length: W }, (_, x) => {
      const i = (Math.floor(H / 2) * W + x) * 4
      return data[i] + data[i + 1] + data[i + 2] > 12
    })
    return row.slice(row.indexOf(true), row.lastIndexOf(true) + 1).filter(v => !v).length
  })
  ok(holes === 0, `внутри волны с отступом 0 нет щелей: ${holes} пустых пикселей`)
  await h.moves(0, 20, 'волна бежит без автопрокрутки')
  await h.stable(20)
  await h.png('v3-a6-ribbon', 20)
  await h.set(group, 'lay.speed', 2)
  await h.snap('speed', 10)
  await h.set(group, 'lay.waveBySpeed', 2)
  await h.snap('stronger', 10)
  await h.differs('speed', 'stronger', '«Сильнее на ходу» 2 усиливает волну при автопрокрутке 2')

  section('Лента выделения без папки')
  await h.reset([W, H])
  const ids = []
  for (let i = 0; i < 3; i++) ids.push(await h.shape(colors[i], [200 + i * 100, 300], { position: [600 + i * 360, H / 2, 0] }))
  await h.select(ids)
  await h.wait()
  await h.ev(() => window.__layout.changeSelectionLayout({ kind: 'row', gap: 0, ribbon: true, wave: 200 }))
  const bent = await h.ev(() => window.__editor.getState().clips.map(c => c.props.bend.v[0]))
  await h.ev(() => window.__layout.changeSelectionLayout({ ribbon: false }))
  ok(bent.some(v => Math.abs(v) > 1) && await h.ev(() => window.__editor.getState().clips.every((c, i) => c.parent === null && c.props.bend.v.every(v => v === 0)
    && c.props.size.v[0] === 200 + i * 100 && c.props.scale.v.every(v => v === 1))), 'выделение разных размеров гнётся без папки, выключение возвращает исходные изгиб и размеры')

  section('Кольцо из восьми карточек')
  group = await scene(8)
  await choose(group, 'ring')
  const R = 8 * 300 / (Math.PI * 2)
  await h.set(group, 'lay.cell', [300, 300, 0])
  await h.set(group, 'lay.radius', R)
  await h.set(group, 'position', [W / 2, H / 2, R])
  await h.set(group, 'lay.shift', 0.5)
  await flags(group, { orient: 'radial', ribbon: false })
  await h.snap('flat-ring')
  await flags(group, { ribbon: true })
  await h.snap('ribbon-ring')
  await h.differs('flat-ring', 'ribbon-ring', 'лента превращает многоугольник в цилиндр')
  const seam = await h.px('ribbon-ring', 0.5, 0.5)
  ok(seam.slice(0, 3).reduce((a, b) => a + b, 0) > 100, `стык передних карточек без щели: ${seam}`)
  await h.set(group, 'rotation', [12, 0, 0])
  await h.png('v3-a6-ring')
  await h.reloadKeeps(10)
})
