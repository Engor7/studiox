// K2: независимые оси, сохранение прежнего кадра, настоящие жесты и жизнь проекта.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } }), { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const load = () => ev(async () => { window.A = { ...await import('/src/lib/anim.ts'), ...await import('/src/lib/splitAxes.ts'), ...await import('/src/lib/props.ts'), ...await import('/src/lib/behaviorActions.ts'), ...await import('/src/lib/behaviorDefs.ts') } })
await load()
const hash = (f, p = page) => p.evaluate(async f => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(f)).data))].join(','), f)
const hashes = async frames => { const out = []; for (const f of frames) out.push(await hash(f)); return out }
const state = () => ev(() => window.__editor.getState().clips)
const setup = (p = page) => p.evaluate(() => {
  const S = window.__editor
  window.__playback.pause()
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, graphFocus: null, range: null, zoom: 120, snapping: false, labelWidth: 410, fxEdit: null, maskSel: null, stageView: { scale: null, ox: 0, oy: 0 } })
  S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  const c = window.__project.newShapeClip(S.getState().project, 0, { id: 'axes', track: 'axes', name: 'Независимые оси', duration: 6 }, { position: [240, 160, 0], size: [180, 110, 0], radius: 12, fill: [0.2, 0.65, 0.9, 1], rotation: [15, 25, 10] })
  S.setState({ clips: [c], selection: [c.id], rowView: { axes: { mode: 'all' } } })
  window.__playback.seek(0)
  window.__history.resetHistory()
})
const split = path => ev(path => window.A.toggleSelectedAxes('axes', path), path)
const splitButton = path => page.locator(`[data-split-axes="${path}"]`).last()
const setKeys = (path, values, ease = { kind: 'bezier', x1: 0.2, y1: 0.1, x2: 0.7, y2: 1 }) => ev(({ path, values, ease }) => {
  const S = window.__editor, c = S.getState().clips[0]
  S.setState({ clips: [{ ...c, props: { ...c.props, [path]: { v: values[0][1], keys: values.map(([f, v]) => ({ id: window.A.newKeyId(), f, v, ease })) } } }] })
}, { path, values, ease })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

try {
  if (process.env.STUDIOX_BEFORE_URL) {
    const old = await open({ url: process.env.STUDIOX_BEFORE_URL })
    try {
      let equal = true
      for (const prop of ['position', 'rotation', 'scale']) {
        await setup(old.page); await setup()
        const c = await old.page.evaluate(prop => {
          const S = window.__editor, c = S.getState().clips[0], values = prop === 'position' ? [[170, 100, 0], [460, 240, 20]] : prop === 'rotation' ? [[15, 25, 10], [45, 385, 80]] : [[0.8, 0.6, 1], [1.3, 1.1, 1]]
          c.props[prop] = { v: values[0], keys: values.map((v, i) => ({ id: `old-${i}`, f: i * 60, v, ease: { kind: 'bezier', x1: 0.2, y1: 0.1, x2: 0.7, y2: 1 } })) }; S.setState({ clips: [c] }); return c
        }, prop)
        await ev(c => window.__editor.setState({ clips: [c] }), c)
        for (const f of [0, 17, 45, 90]) equal &&= await hash(f, old.page) === await hash(f)
      }
      ok(equal, '12 прежних кадров позиции/поворота/масштаба до байта совпали с f81aa66 на отдельном сервере')
    } finally { await old.close() }
  }
  await setup()
  const generic = await ev(async () => {
    const S = window.__editor, { addMask } = await import('/src/lib/maskEdit.ts'), m = addMask('axes', 'rect', { w: 150, h: 90 })
    const light = window.__project.newLightClip(S.getState().project, 0, 'spot', { id: 'light', track: 'light' })
    let all = [...S.getState().clips, light], valid = true
    all = all.map(c => {
      for (const d of window.A.clipDefs(c).filter(d => d.type === 'vec3')) {
        const before = [0, 0.5, 1].map(t => window.A.valueAt(c, d.path, t, 30))
        c = window.A.splitProp(c, d.path)
        valid &&= before.every((v, i) => JSON.stringify(v) === JSON.stringify(window.A.valueAt(c, d.path, [0, 0.5, 1][i], 30)))
        valid &&= window.A.propDef(`${d.path}@x`, c.kind).type !== 'vec3'
      }
      return c
    })
    const { addEffect } = await import('/src/lib/effects.ts')
    S.setState({ clips: all, selection: ['axes'] }); const fx = addEffect('axes', 'radialBlur')
    const cx = `fx:radialBlur:${fx}.cx`, cy = `fx:radialBlur:${fx}.cy`
    window.__keys.toggleAnim('axes', cx); window.__playback.seek(1); window.__keys.writeProp('axes', cx, 0.7)
    valid &&= S.getState().clips[0].props[cx].keys.length === 2 && !S.getState().clips[0].props[cy].keys.length
    const { mapVector } = await import('/src/lib/vectorMap.ts'), own = all[0], props = { ...own.props, 'position@x': { v: 277, keys: [] } }
    const mapped = mapVector({ ...own, props }, 'position', v => [-v[1], v[0], v[2]])
    valid &&= JSON.stringify(window.A.valueAt(mapped, 'position', 0, 30)) === '[-160,277,0]'
    const keyed = { ...own, props: { ...own.props, position: { v: [0, 0, 0], keys: [0, 60].map((f, i) => ({ id: `mix-${i}`, f, v: [i * 200, i * 100, 0], ease: { kind: 'bezier', x1: 0.2, y1: 0.1, x2: 0.7, y2: 1 } })) } } }
    const separated = window.A.splitProp(keyed, 'position'), mixed = mapVector(separated, 'position', v => [-v[1], v[0], v[2]])
    valid &&= [0, 0.25, 0.5, 1, 1.5, 2].every(t => { const a = window.A.valueAt(separated, 'position', t, 30), b = window.A.valueAt(mixed, 'position', t, 30); return Math.hypot(b[0] + a[1], b[1] - a[0], b[2] - a[2]) < 1e-12 })
    return valid && !all[0].props.fill.split && all[0].props[`mask:${m}.center`].split && all[0].props[`mask:${m}.size`].split && all[1].props.target.split
  })
  ok(generic, 'Размер, опорная точка, центр/размер маски и положение/цель света разделяются; цвет остаётся цельным')
  await page.locator('aside [data-prop^="mask:"][data-prop$=".center"]').last().scrollIntoViewIfNeeded()
  await shot('v2-k2-mask-effect')
  await page.locator('aside [data-effect]').last().scrollIntoViewIfNeeded()
  await shot('v2-k2-effect-center')
  section('Разделение без изменения результата')
  for (const [prop, behavior, values] of [
    ['position', null, [[0, [170, 100, 0]], [60, [460, 240, 20]]]],
    ['rotation', 'loop', [[0, [15, 25, 10]], [60, [45, 385, 80]]]],
    ['scale', 'pulse', [[0, [0.8, 0.6, 1]], [60, [1.3, 1.1, 1]]]],
    ['position', 'wiggle', [[0, [240, 160, 0]], [60, [360, 200, 0]]]],
  ]) {
    await setup(); await setKeys(prop, values)
    if (behavior) await ev(({ prop, behavior }) => window.A.addBehavior('axes', prop, behavior), { prop, behavior })
    const frames = [0, 17, 45, 90], before = await hashes(frames)
    await split(prop)
    const after = await hashes(frames)
    ok(before.every((h, i) => h === after[i]), `${prop}, ${behavior ?? 'Безье'}: четыре кадра до байта`)
    ok(await ev(prop => { const c = window.__editor.getState().clips[0]; return c.props[prop].split && !c.props[prop].keys.length && !c.props[prop].behaviors?.length && ['x', 'y', 'z'].every(a => typeof c.props[`${prop}@${a}`].v === 'number') }, prop), `${prop}: вектор пуст, оси — числовые свойства`)
    await split(prop)
    ok((await hashes(frames)).every((h, i) => h === before[i]), `${prop}: точное соединение сохранило кадры`)
  }
  section('Сочетания поведений и пространственная траектория')
  await setup(); await setKeys('position', [[0, [140, 100, 0]], [60, [460, 240, 40]]])
  const curved = await ev(() => {
    const S = window.__editor, c = S.getState().clips[0], p = c.props.position
    p.keys[0].path = { in: [0, 0, 0], out: [40, -180, 20] }; p.keys[1].path = { in: [-40, 180, -20], out: [0, 0, 0] }
    return Array.from({ length: 61 }, (_, f) => window.A.valueAt(c, 'position', f / 30, 30))
  })
  const anchorHandles = await ev(async () => {
    const c = window.__editor.getState().clips[0], { moveAnchor } = await import('/src/lib/path.ts')
    const moved = moveAnchor(c, 12, 9, 0, 30, true)
    return JSON.stringify(c.props.position.keys.map(k => k.path)) === JSON.stringify(moved.props.position.keys.map(k => k.path))
  })
  await split('position')
  const deviation = await ev(before => { const c = window.__editor.getState().clips[0]; return Math.max(...before.map((v, f) => Math.hypot(...window.A.valueAt(c, 'position', f / 30, 30).map((n, i) => n - v[i])))) }, curved)
  ok(anchorHandles && deviation <= 0.5, `Кривая траектория: максимальная ошибка ${deviation} единиц на 61 кадре`)
  await shot('v2-k2-path')
  await setup(); await setKeys('rotation', [[0, [0, 0, 0]], [60, [20, 360, 40]]])
  await ev(() => {
    for (const type of ['spin', 'wiggle', 'pulse', 'loop', 'flicker']) {
      const id = window.A.addBehavior('axes', 'rotation', type), b = { type, id }, key = window.A.BEHAVIORS[type].params[0].key, path = window.A.bhPath(b, key), S = window.__editor
      const c = S.getState().clips[0], p = c.props[path]
      S.setState({ clips: [{ ...c, props: { ...c.props, [path]: { ...p, keys: [0, 60].map((f, i) => ({ id: window.A.newKeyId(), f, v: p.v + i * 0.15, ease: { kind: 'linear' } })) } } }] })
    }
  })
  const chain = await hashes([0, 17, 45, 90]); await split('rotation')
  ok((await hashes([0, 17, 45, 90])).every((h, i) => h === chain[i]), 'Цепочка вращение/хаос/пульс/повтор/лампочка: кадры до байта')
  await split('rotation')
  ok((await hashes([0, 17, 45, 90])).every((h, i) => h === chain[i]), 'Порядок и ключи параметров цепочки восстановлены при соединении')

  section('Главный случай: Y повторяется, X останавливается')
  await setup(); await split('rotation')
  await setKeys('rotation@x', [[0, 0], [30, 30]], { kind: 'linear' }); await setKeys('rotation@y', [[0, 0], [60, 360]], { kind: 'linear' })
  await ev(() => window.A.addBehavior('axes', 'rotation@y', 'loop'))
  const turns = await ev(() => { const c = window.__editor.getState().clips[0]; return [60, 90, 150].map(f => window.A.valueAt(c, 'rotation', f / 30, 30)) })
  ok(turns.every((v, i) => v[0] === 30 && v[1] === [0, 180, 180][i]), `Поворот по формуле: ${JSON.stringify(turns)}`)
  await setup(); await split('position'); await ev(() => window.A.addBehavior('axes', 'position@y', 'wiggle'))
  const chaos = await ev(() => { const c = window.__editor.getState().clips[0]; return Array.from({ length: 120 }, (_, f) => window.A.valueAt(c, 'position', f / 30, 30)) })
  ok(chaos.every(v => v[0] === 240 && v[2] === 0) && new Set(chaos.map(v => v[1])).size > 100, '120 кадров хаоса только по Y: X и Z постоянны')

  section('Скрепка, общая правка, замок и секундомер оси')
  await setup()
  await splitButton('position').scrollIntoViewIfNeeded()
  await page.mouse.move(20, 80); await shot('v2-k2-joined-idle')
  await splitButton('position').hover(); await shot('v2-k2-joined-hover')
  await ev(() => { const S = window.__editor, c = S.getState().clips[0]; S.setState({ clips: [c, ...['b', 'c'].map(id => ({ ...structuredClone(c), id, track: id }))], selection: ['axes', 'b', 'c'] }) })
  await splitButton('position').click()
  ok((await state()).every(c => c.props.position.split), 'Скрепка мышью разделила позицию у трёх выделенных')
  await ev(() => window.__history.undo())
  ok((await state()).every(c => !c.props.position.split), 'Одно ⌘Z вернуло все три вектора')
  await ev(() => window.__history.redo())
  const xField = page.locator('[data-prop="position@x"] [data-prop-value]').last()
  await xField.click(); const input = page.locator('input:focus'); await input.fill('275'); await input.press('Enter')
  ok((await state()).every(c => c.props['position@x'].v === 275 && c.props['position@y'].v === 160), 'Число X мышью и вводом правит только X трёх выделенных')
  await setup(); await split('position')
  await ev(() => { window.__keys.toggleAnim('axes', 'position@x'); window.__playback.seek(1) })
  const drag = await page.locator('[data-selection-frame="axes"]').evaluate(el => {
    const points = el.getAttribute('points').split(' ').map(p => p.split(',').map(Number)), r = el.ownerSVGElement.getBoundingClientRect()
    return { x: r.x + points.reduce((s, p) => s + p[0], 0) / 4 + 15, y: r.y + points.reduce((s, p) => s + p[1], 0) / 4 + 10, sx: r.width / 640, sy: r.height / 360 }
  })
  await page.mouse.move(drag.x, drag.y); await page.mouse.down(); await page.mouse.move(drag.x + 40, drag.y + 25, { steps: 8 }); await page.mouse.up()
  const written = (await state())[0]
  ok(written.props['position@x'].keys.some(k => k.f === 30 && Math.abs(k.v - (240 + 40 / drag.sx)) <= 0.5 / drag.sx) && !written.props['position@y'].keys.length && Math.abs(written.props['position@y'].v - (160 + 25 / drag.sy)) <= 0.5 / drag.sy, 'Перетаскивание на холсте: ключ только у X, Y меняет значение по дельте мыши (округление ≤0,5 CSS px)'
)
  await split('rotation'); await split('scale')
  await page.locator('[data-tool3d]').last().click()
  const ring = await page.locator('[data-gizmo="rotate:1"] [data-ring]').evaluate(el => {
    const r = el.ownerSVGElement.getBoundingClientRect(), points = el.getAttribute('d').match(/-?[\d.]+/g).map(Number)
    for (let i = 0; i < 72; i++) {
      const x = r.x + points[i * 2], y = r.y + points[i * 2 + 1]
      if (document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') === 'rotate:1') return Array.from({ length: 9 }, (_, j) => ({ x: r.x + points[((i + j) % 72) * 2], y: r.y + points[((i + j) % 72) * 2 + 1] }))
    }
    throw new Error('Нет доступной точки кольца Y')
  })
  const oldRotation = (await state())[0].props['rotation@y'].v
  await page.mouse.move(ring[0].x, ring[0].y); await page.mouse.down(); for (const p of ring.slice(1)) await page.mouse.move(p.x, p.y); await page.mouse.up()
  ok(Math.abs((await state())[0].props['rotation@y'].v - oldRotation) > 5, 'Кольцо Gizmo мышью поворачивает разделённый Y')
  await page.keyboard.press('Meta+z')
  await page.locator('[data-tool3d]').last().click()
  await shot('v2-k2-inspector')
  await page.setViewportSize({ width: 1024, height: 768 }); await shot('v2-k2-narrow')
  const fits = await page.locator('aside').evaluate(el => { const r = el.getBoundingClientRect(); return [...el.querySelectorAll('[data-numfield]')].every(n => n.getBoundingClientRect().left >= r.left && n.getBoundingClientRect().right <= r.right) })
  await page.setViewportSize({ width: 1512, height: 1100 })
  await ev(async () => { const { writeSelectedProp } = await import('/src/lib/selectionActions.ts'); writeSelectedProp('axes', 'scale@x', 1.5) })
  ok(fits && await ev(() => { const c = window.__editor.getState().clips[0], v = window.A.baseAt(c, 'scale', 0); return v.every(n => n === 1.5) }), 'Замок пропорций разделённого масштаба связывает правку чисел')

  section('Соединение разных ключей: подтверждение и отмена')
  const beforeJoin = await state(); let dialog = ''
  page.once('dialog', async d => d.dismiss())
  await splitButton('position').click()
  const cancelled = same(beforeJoin, await state())
  page.once('dialog', async d => { dialog = d.message(); await d.accept() })
  await splitButton('position').click()
  const joined = (await state())[0]
  ok(cancelled && dialog.includes('Ключи осей разные') && !joined.props.position.split && joined.props.position.keys.some(k => k.f === 30 && k.v[0] === beforeJoin[0].props['position@x'].keys.find(k => k.f === 30).v && k.v[1] === beforeJoin[0].props['position@y'].v), 'Подтверждение и значения осей на общих кадрах')
  await page.keyboard.press('Meta+z')
  ok(same(beforeJoin, await state()), '⌘Z целиком возвращает разделение и собственные ключи')

  section('Таймлайн и график оси')
  await ev(() => window.__keys.revealAnimated())
  await shot('v2-k2-timeline', true)
  const paths = await page.locator('[data-tl-row] [data-prop]').evaluateAll(els => els.map(e => e.getAttribute('data-prop')))
  ok(paths.includes('position@x') && !paths.includes('position@y') && !paths.includes('position'), `U показывает анимированную ось: ${paths.join(', ')}`)
  const graph = await ev(async () => {
    const { graphData, curveAt } = await import('/src/lib/graph.ts')
    const S = window.__editor; S.setState({ graphOpen: true, graphMode: 'value' })
    const d = graphData(S.getState()), curve = d.curves.find(c => c.prop.path === 'position@x')
    return { paths: d.curves.map(c => c.prop.path), exists: !!curve, error: curve ? Math.max(...[0, 7, 15, 23, 30].map(f => Math.abs(curveAt(curve, f, 'value', 30) - window.A.valueAt(curve.prop.clip, 'position@x', f / 30, 30)))) : Infinity }
  })
  ok(graph.exists && graph.error === 0 && !graph.paths.includes('position'), 'Кривая оси в графике равна valueAt в пяти точках')
  await shot('v2-k2-graph')

  await ev(() => window.__editor.setState({ graphOpen: false }))
  await ev(() => {
    const S = window.__editor, c = S.getState().clips[0]
    S.setState({ clips: [c, ...['b', 'c'].map(id => ({ ...window.__project.cloneClip(c), id, track: id }))], selection: ['axes', 'b', 'c'] })
  })
  const axisKey = await ev(() => {
    const area = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect(), rows = document.querySelectorAll('[data-tl-row="p:axes:position@x"]'), r = rows[rows.length - 1].getBoundingClientRect(), pps = window.__view.view.pps
    return { x: area.x + 10 + pps, y: r.y + r.height / 2, pps }
  })
  await page.mouse.move(axisKey.x, axisKey.y); await page.mouse.down(); await page.mouse.move(axisKey.x + axisKey.pps * 5 / 30, axisKey.y, { steps: 5 }); await page.mouse.up()
  const movedAxis = (await state()).every(c => c.props['position@x'].keys.at(-1).f === 35)
  await page.keyboard.press('Meta+c'); await ev(() => window.__playback.seek(1.5)); await page.keyboard.press('Meta+v')
  const pastedAxis = (await state()).every(c => c.props['position@x'].keys.some(k => k.f === 45))
  ok(movedAxis && pastedAxis, 'Ключи той же оси трёх выделенных мышью сдвинуты на +5 кадров и скопированы на кадр 45')
  await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z')
  await ev(() => { const S = window.__editor; S.setState({ clips: S.getState().clips.filter(c => c.id === 'axes'), selection: ['axes'] }); window.__playback.seek(1) })

  section('Разрез, копия, частота, папка и перезагрузка')
  await ev(() => window.__editor.setState({ graphOpen: false }))
  const baseline = await hashes([0, 17, 45, 90])
  const original = (await state())[0]
  await ev(async () => { const { splitClip } = await import('/src/lib/cuts.ts'); splitClip('axes', 2) })
  ok((await state()).length === 2 && (await hashes([0, 17, 45, 90])).every((h, i) => h === baseline[i]), 'Разрез разделённых осей: кадры обеих частей до байта')
  ok(await ev(async () => { const { joinPair } = await import('/src/lib/cuts.ts'); const [a, b] = window.__editor.getState().clips; return joinPair(a.id, b.id) }), 'Части с разделёнными осями склеиваются')
  ok((await hashes([0, 17, 45, 90])).every((h, i) => h === baseline[i]), 'Склейка сохранила анимацию осей до байта')
  ok(await ev(c => { const copy = window.__project.cloneClip(c); return copy.props.position.split && copy.props['position@x'].keys.length === c.props['position@x'].keys.length && copy.props['position@x'].keys[0].id !== c.props['position@x'].keys[0].id }, original), 'Копия сохраняет разделение со своими id ключей')
  const retimed = await ev(() => { const S = window.__editor; S.getState().setFps(25); return S.getState().clips[0].props['position@x'].keys.map(k => k.f) })
  ok(retimed.includes(25), '30 → 25 к/с: ключ оси переносится на ту же секунду')
  await ev(() => window.__editor.getState().setFps(30))
  const nullKept = await ev(async () => {
    const S = window.__editor, p = S.getState().project, n = window.__project.newNullClip(p, 0, { id: 'parent-null', track: 'parent-null', duration: 6 }, { position: [320, 180, 0] })
    S.setState({ clips: [...S.getState().clips, n] })
    const { setLink } = await import('/src/lib/groups.ts'); setLink(['axes'], n.id)
    return S.getState().clips.find(c => c.id === 'axes').props.position.split
  })
  ok(nullKept && (await hashes([0, 17, 45, 90])).every((h, i) => h === baseline[i]), 'Слой у Null и в 3D сохраняет кадры разделённых осей')
  await ev(async () => {
    const S = window.__editor
    S.setState({ selection: ['axes'] })
    const { groupSelection } = await import('/src/lib/groups.ts'); groupSelection()
  })
  ok((await hashes([0, 17, 45, 90])).every((h, i) => h === baseline[i]), 'Слой в папке: разделение и кадры сохранены')
  await ev(async () => {
    const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('k2-axes', { create: true })
    await window.__folder.saveTo(dir); await window.__folder.openFrom(dir)
  })
  const persisted = await state(); await ev(async () => window.__persist.flush()); await page.reload(); await page.waitForFunction(() => !!window.__frame); await load()
  ok(same(persisted, await state()) && (await hashes([0, 17, 45, 90])).every((h, i) => h === baseline[i]), 'Настоящий OPFS и перезагрузка сохраняют оси, ключи и кадры до байта')

  section('Экспорт')
  await ev(() => window.__editor.setState({ range: { a: 0, b: 2 } }))
  const capture = await ev(async frames => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map()
    proto.render = function(sc) { const r = original.call(this, sc), f = Math.round(sc.time * 30); if (this !== window.__comp && frames.includes(f)) { const gl = this.gl, a = new Uint8Array(sc.W * sc.H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, a); this.three.resetState(); got.set(f, a) } return r }
    try { const s = window.__editor.getState(); await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise } finally { proto.render = original }
    let diff = 0
    for (const f of frames) { const a = got.get(f), b = (await window.__frame.framePixels(f)).data; if (!a) return { n: got.size, diff: -1 }; diff += a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0) }
    return { n: got.size, diff }
  }, [0, 17, 45])
  ok(capture.n === 3 && capture.diff === 0, 'Три кадра настоящего MP4 до кодирования равны превью до байта')
  ok(errors.length === 0, `Нет ошибок консоли: ${errors.join('; ')}`)
} finally { await app.close(); finish() }
