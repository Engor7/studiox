// Этап F1: ход клипа по кадрам, фон внизу стопки, одна отмена и меню фонов.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  await h.page.waitForFunction(() => !!window.__background && !!window.__fx)
  await h.reset([960, 540])
  await h.ev(() => {
    window.__fx.EFFECTS.push({
      type: 't_cp', name: 'Проверочный переход', category: 'Переход', clipProgress: true, params: [],
      render: (ctx, input, v) => ctx.pass('uniform sampler2D src; uniform float cp; void main() { float a = texture(src, vUv).a; o = vec4(vec3(cp) * a, a); }', { src: input, cp: v.cp }),
    }, {
      type: 't_bg', name: 'Проверочный фон', category: 'Фон', params: [],
      render: (ctx, input) => ctx.pass('uniform sampler2D src; void main() { float a = texture(src, vUv).a; o = vec4(a, 0.0, 0.0, a); }', { src: input }),
    })
  })

  section('Ход по длине клипа: точные края и середина')
  const id = await h.add('Shape', { duration: 2 }, { size: [960, 540, 0], radius: 0, strokeWidth: 0 })
  await h.fx(id, 't_cp')
  for (const [frame, want] of [[0, 0], [59, 255], [30, 130]]) {
    await h.snap(`cp-${frame}`, frame)
    const px = await h.px(`cp-${frame}`, 0.5, 0.5)
    ok(px.slice(0, 3).every((v) => Math.abs(v - want) <= (frame === 30 ? 3 : 0)), `кадр ${frame}: серый ${px.slice(0, 3)}, ожидается ${want}`)
  }

  section('Фон: размер кадра, нижний слой и одна отмена')
  await h.reset([960, 540])
  await h.shape([0, 1, 0, 1], [200, 200], { strokeWidth: 0 })
  ok(await h.ev(() => window.__background.backgroundTypes().some((d) => d.type === 't_bg')), 'реестр фонов содержит проверочный фон')
  const before = await h.ev(() => window.__editor.getState().clips.length)
  const bg = await h.ev(() => window.__background.addBackground('t_bg'))
  const c = await h.clip(bg)
  const count = await h.ev(() => window.__editor.getState().clips.length)
  ok(count === before + 1 && c?.kind === 'shape' && c.name === 'Фон' && c.start === 0 && c.duration === 5
    && JSON.stringify(c.props.size.v) === '[960,540,0]' && c.props.radius.v === 0 && c.props.strokeWidth.v === 0
    && JSON.stringify(c.props.fill.v) === '[0.05,0.06,0.09,1]' && c.effects.some((e) => e.type === 't_bg'), 'фон — одна фигура во весь кадр с эффектом и нужными свойствами')
  ok(await h.ev((id) => {
    const clips = window.__editor.getState().clips
    return clips.find((c) => c.id === id)?.parent === null && clips[0].id === id
  }, bg), 'фон находится в самом низу стопки')
  await h.snap('background')
  const center = await h.px('background', 0.5, 0.5), corner = await h.px('background', 0.1, 0.1)
  ok(center[1] === 255 && center[0] === 0 && corner[0] === 255 && corner[1] === 0, `верхняя фигура видна на красном фоне: центр ${center}, край ${corner}`)
  await h.png('v3-f1-background')
  await h.undo()
  ok(await h.ev(({ before, bg }) => {
    const clips = window.__editor.getState().clips
    return clips.length === before && !clips.some((c) => c.id === bg)
  }, { before, bg }), 'одна отмена убирает фон целиком')

  section('Кнопка и меню фонов')
  const button = h.page.locator('[data-add-background]')
  ok(await button.isVisible(), 'кнопка «Фон» видна, когда есть фон в реестре')
  await button.click()
  ok(await h.page.getByText('Проверочный фон', { exact: true }).isVisible(), 'кнопка открывает меню с названием фона')
  await h.shot('v3-f1-menu')
})
