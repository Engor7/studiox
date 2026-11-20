// A6: лента у выделения без папки. Лента карусели — этап K2.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout && !!window.__groups)
  const W = 1920, H = 1080
  const colors = [[1, 0.2, 0.3, 1], [1, 0.55, 0.15, 1], [1, 0.85, 0.15, 1], [0.15, 0.8, 0.5, 1], [0.1, 0.65, 1, 1], [0.45, 0.3, 1, 1], [0.8, 0.3, 1, 1], [1, 0.3, 0.65, 1]]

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

  await h.reloadKeeps(0)
})
