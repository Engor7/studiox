// R1: настоящие жесты указателей и звука, независимые зёрна копий, непрерывность разреза.
import { finish, fixtures, importFile, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const settle = () => ev(() => new Promise(requestAnimationFrame))
const clip = id => ev(id => window.__editor.getState().clips.find(c => c.id === id), id)
const handle = (id, edge) => page.locator(`[data-clip="${id}"] [data-anim-handle=${edge}]`)
const center = async el => { const b = await el.boundingBox(); return { x: b.x + b.width / 2, y: b.y + 3 } }
const soundPoint = el => el.evaluate(el => {
  if (el instanceof SVGGeometryElement) {
    const p = el.getPointAtLength(el.getTotalLength() / 2)
    const q = new DOMPoint(p.x, p.y).matrixTransform(el.getScreenCTM())
    return { x: q.x, y: q.y }
  }
  const b = el.getBoundingClientRect()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
})
const reset = async () => ev(() => {
  const S = window.__editor
  window.__playback.pause()
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, range: null, zoom: 60, snapping: false, animPreview: null })
  S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
  window.__playback.seek(1)
  document.querySelector('[data-timeline-scroll]').scrollLeft = 0
  document.querySelector('[data-timeline-scroll]').scrollTop = 0
})
const seedText = async ({ preset = 'text-rise', zoom = 60, duration = 4, frames = 20, multi = false } = {}) => {
  await reset()
  await ev(async ({ preset, zoom, duration, frames, multi }) => {
    const { makeAnim } = await import('/src/lib/enterExit.ts')
    const S = window.__editor
    S.setState({ zoom })
    const clips = ['a', ...(multi ? ['b', 'c'] : [])].map((id, i) => window.__project.newTextClip(S.getState().project, i * 0.1,
      { id, track: id, name: `Текст ${id}`, text: 'Появление', fontFamily: 'Arial', duration, enter: makeAnim(preset, frames), exit: makeAnim(preset, frames) },
      { position: [320, 90 + i * 90, 0], fontSize: 36 }))
    S.setState({ clips, selection: clips.map(c => c.id) })
    window.__history.resetHistory()
  }, { preset, zoom, duration, frames, multi })
  await handle('a', 'enter').waitFor()
}
const freshShapes = async () => {
  await reset()
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: ['a', 'b', 'c'].map(id => window.__project.newShapeClip(S.getState().project, 0,
      { id, track: id, name: `Слой ${id}`, duration: 3 }, { position: [320, 180, 0], size: [90, 70, 0], fill: [0.2, 0.7, 1, 1] })), selection: ['a', 'b', 'c'] })
    window.__history.resetHistory()
  })
}
const seeds = () => ev(() => window.__editor.getState().clips.map(c => c.props.position.behaviors?.[0]?.seed))
const positions = () => ev(async () => {
  const { valueAt } = await import('/src/lib/anim.ts')
  return window.__editor.getState().clips.map(c => valueAt(c, 'position', 1, 30))
})
const separated = values => values.every((v, i) => values.slice(i + 1).every(w => Math.hypot(...v.map((n, axis) => n - w[axis])) > 1))
const pixels = f => ev(async f => Array.from((await window.__frame.framePixels(f)).data), f)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

try {
  section('Указатель под мышью: по 1 px, оба края, текст и весь слой')
  for (const [name, options] of [
    ['весь слой', { preset: 'slide' }], ['по буквам', {}],
    ['увеличение', { zoom: 240 }], ['короткий клип, окна сошлись', { duration: 0.8, frames: 20, zoom: 90 }],
    ['три выделенных', { multi: true }], ['у края клипа', { frames: 1 }],
  ]) {
    for (const edge of ['enter', 'exit']) {
      await seedText(options)
      const h = handle('a', edge), p = await center(h), before = await clip('a')
      const startFrames = Number(await h.getAttribute('aria-valuenow'))
      const pps = await ev(() => window.__view.view.pps), sign = edge === 'enter' ? 1 : -1
      for (const [dx, dy] of [[-18, 0], [18, 0], [0, -18], [0, 18]]) {
        await page.mouse.move(p.x + dx, p.y + dy)
        await page.mouse.move(p.x, p.y)
      }
      const hoverStable = same(before, await clip('a'))
      await page.mouse.down()
      let worst = 0, formula = true
      const other = Number(await handle('a', edge === 'enter' ? 'exit' : 'enter').getAttribute('aria-valuenow'))
      const max = Math.round(before.duration * 30) - 1 - other
      for (const dx of [...Array.from({ length: 40 }, (_, i) => i + 1), ...Array.from({ length: 41 }, (_, i) => 39 - i)]) {
        await page.mouse.move(p.x + dx, p.y)
        await settle()
        const raw = dx * 30 / pps * sign
        const expected = Math.min(max, Math.max(1, startFrames + Math.round(raw)))
        formula &&= Number(await h.getAttribute('aria-valuenow')) === expected
        if (startFrames + raw >= 1 && startFrames + raw <= max) worst = Math.max(worst, Math.abs((await center(h)).x - (p.x + dx)))
        if (edge === 'enter' && dx === 40 && ['увеличение', 'короткий клип, окна сошлись'].includes(name)) await shot(`v2-r1-${options.zoom}-during-drag`, true)
      }
      // Пауза не должна разрывать один жест истории.
      await page.waitForTimeout(310)
      await page.mouse.move(p.x + sign * pps / 30, p.y)
      await page.mouse.up()
      const after = await clip('a')
      await page.mouse.move(p.x + 25, p.y + 18)
      const still = same(after, await clip('a'))
      const together = !options.multi || await ev(edge => new Set(window.__editor.getState().clips.map(c => c[edge].frames)).size === 1, edge)
      ok(hoverStable && formula && worst <= 1 && still && together, `${name}, ${edge}: наведение/отпускание стабильны, формула точна, отрыв ${worst.toFixed(3)} px, выделенные вместе`)
      if (name === 'увеличение' && edge === 'enter') await shot('v2-r1-handle-drag', true)
      await ev(() => window.__history.undo())
      if (name === 'по буквам') ok(same(before, await clip('a')) && !await ev(() => window.__editor.getState().canUndo), `${edge}: весь жест с паузой отменяется одним шагом`)
    }
  }

  section('Захват потерян, отпускание вне окна, отмена и blur')
  for (const edge of ['enter', 'exit']) {
    await seedText()
    const h = handle('a', edge), p = await center(h)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(p.x + 8, p.y)
    await settle()
    await h.evaluate(el => el.releasePointerCapture(1))
    await page.mouse.move(-20, -20)
    await page.mouse.up()
    const beforeHover = await clip('a'), q = await center(h)
    await page.mouse.move(q.x + 3, q.y)
    await page.mouse.move(q.x - 3, q.y)
    ok(same(beforeHover, await clip('a')), `${edge}: потеря захвата, отпускание снаружи и возврат на ручку не продолжают жест`)
    await page.mouse.move(q.x, q.y)
    await page.mouse.down()
    await page.mouse.move(q.x + 10, q.y)
    await settle()
    await page.mouse.move(-20, -20)
    await page.mouse.up()
    const outside = await clip('a')
    await page.mouse.move((await center(h)).x, q.y)
    ok(same(outside, await clip('a')), `${edge}: обычное отпускание за пределами окна завершает жест`)
  }
  let guardsStop = true
  for (const type of ['pointercancel', 'pointermove']) {
    await seedText()
    const h = handle('a', 'enter'), p = await center(h)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(p.x + 8, p.y)
    await settle()
    const before = await clip('a')
    await h.dispatchEvent(type, { pointerId: 1, buttons: 0, clientX: p.x + 40, clientY: p.y })
    await page.mouse.move(p.x + 14, p.y)
    await page.mouse.up()
    guardsStop &&= same(before, await clip('a'))
  }
  ok(guardsStop, 'pointercancel и движение с buttons:0 закрывают жест без записи нового значения')
  await seedText()
  const h = handle('a', 'enter'), p = await center(h)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 8, p.y)
  await settle()
  await ev(() => window.dispatchEvent(new Event('blur')))
  const blurred = await clip('a')
  await page.mouse.move(p.x + 12, p.y)
  await page.mouse.up()
  ok(same(blurred, await clip('a')), 'потеря фокуса завершает жест даже при зажатой кнопке')
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.some(c => c.id === 'a'))
  ok(same(blurred.enter, (await clip('a')).enter), 'перезагрузка сохраняет изменённую длину')

  section('Ручки звука используют те же границы жеста')
  await reset()
  await importFile(page, fixtures().video, 1)
  const audioId = await ev(() => {
    const S = window.__editor, c = S.getState().clips[0]
    S.getState().updateClip(c.id, { fadeIn: 0.4, fadeOut: 0.4 })
    S.getState().select(c.id)
    return c.id
  })
  for (const selector of ['[data-fade-handle=fadeIn]', '[data-fade-handle=fadeOut]', '[data-volume-line]']) {
    const el = page.locator(`[data-clip="${audioId}"] ${selector}`)
    const { x, y } = await soundPoint(el)
    await ev(() => window.__history.resetHistory())
    const before = await clip(audioId)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + (selector.includes('Out') ? -12 : 12), y - 3)
    await settle()
    await el.evaluate(el => { if (el.hasPointerCapture(1)) el.releasePointerCapture(1) })
    await page.mouse.move(-20, -20)
    await page.mouse.up()
    const after = await clip(audioId)
    const next = await soundPoint(el)
    await page.mouse.move(next.x + 2, next.y)
    await settle()
    const stable = same(after, await clip(audioId))
    await ev(() => window.__history.undo())
    ok(!same(before, after) && stable && same(before, await clip(audioId)), `${selector}: настоящий жест, конец при потере захвата, одна отмена`)
  }
  await shot('v2-r1-audio-handles', true)

  section('У каждого поведения своё зерно, новое зерно у всех выделенных')
  await freshShapes()
  await page.locator('[data-prop=position] [data-behavior-button]').last().click()
  await page.locator('[data-behavior-add="Хаос на месте"]').click()
  const initialSeeds = await seeds()
  ok(new Set(initialSeeds).size === 3 && separated(await positions()), 'один клик на трёх выделенных: три зерна и позиции каждой пары отличаются >1 px')
  ok(await ev(async () => {
    const { behaviorSeed } = await import('/src/lib/behaviors.ts')
    return window.__editor.getState().clips.every(c => { const b = c.props.position.behaviors[0]; return b.seed === behaviorSeed(b.id) })
  }), 'зерно нового поведения равно FNV-1a своего id')
  const deterministic = await ev(async () => {
    const reference = (await window.__frame.framePixels(30)).data.slice()
    await window.__frame.framePixels(2)
    for (let f = 0; f <= 30; f++) await window.__frame.framePixels(f)
    const current = (await window.__frame.framePixels(30)).data
    return reference.every((v, i) => v === current[i])
  })
  ok(deterministic, 'повтор, прыжок и последовательные кадры дают один кадр до байта')
  await ev(async () => {
    const { changeBehavior } = await import('/src/lib/behaviorActions.ts')
    for (const c of window.__editor.getState().clips) changeBehavior(c.id, 'position', c.props.position.behaviors[0].id, { seed: 1 })
    window.__history.resetHistory()
  })
  const legacy = await pixels(30), legacyProps = await ev(() => window.__editor.getState().clips.map(c => c.props))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.length === 3)
  ok(same(await seeds(), [1, 1, 1]) && same(legacy, await pixels(30)) && same(legacyProps, await ev(() => window.__editor.getState().clips.map(c => c.props))), 'старый проект с seed:1 открывается с прежними полями и кадром до байта')
  await page.locator('[data-prop=position] [data-behavior-button]').last().click()
  await page.locator('[data-behavior-seed]').click()
  const renewed = await seeds()
  ok(new Set(renewed).size === 3 && renewed.every(n => n !== 1) && separated(await positions()), '«Новое зерно» разносит три одинаковых старых поведения')
  await shot('v2-r1-behavior-seeds')
  await ev(() => window.__history.undo())
  ok(same(await seeds(), [1, 1, 1]), 'общее новое зерно отменяется одним шагом')
  await ev(() => window.__history.redo())
  await page.locator('[aria-label="Закрыть поведения"]').click()

  section('Копии получают новое зерно; части разреза сохраняют рисунок')
  await ev(() => window.__editor.getState().select('a'))
  const source = await clip('a')
  await page.keyboard.press('Meta+KeyD')
  const duplicate = await ev(() => window.__editor.getState().selection.at(-1))
  const duplicatePositions = await ev(async duplicate => {
    const { valueAt } = await import('/src/lib/anim.ts')
    return ['a', duplicate].map(id => valueAt(window.__editor.getState().clips.find(c => c.id === id), 'position', 1, 30))
  }, duplicate)
  ok((await clip(duplicate)).props.position.behaviors[0].seed !== source.props.position.behaviors[0].seed && separated(duplicatePositions), '⌘D: новая копия имеет другое зерно и рисунок')
  await ev(() => window.__editor.getState().select('a'))
  await page.keyboard.press('Meta+KeyC')
  await page.keyboard.press('Meta+KeyV')
  const pasted = await ev(() => window.__editor.getState().selection.at(-1))
  ok(pasted !== 'a' && (await clip(pasted)).props.position.behaviors[0].seed !== source.props.position.behaviors[0].seed, '⌘C/⌘V: вставка получает новое зерно')
  await ev(() => window.__editor.getState().select('a'))
  const sourceBlock = page.locator('[data-clip=a]')
  await sourceBlock.scrollIntoViewIfNeeded()
  const sourceBox = await sourceBlock.boundingBox()
  await page.keyboard.down('Alt')
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(sourceBox.x + sourceBox.width / 2 + 25, sourceBox.y + sourceBox.height / 2, { steps: 5 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  const altCopy = await ev(() => window.__editor.getState().selection.at(-1))
  ok(altCopy !== 'a' && (await clip(altCopy)).props.position.behaviors[0].seed !== source.props.position.behaviors[0].seed, '⌥ и перетаскивание: новое зерно у копии')
  const treeSeeds = await ev(async () => {
    const { cloneTree } = await import('/src/lib/groups.ts')
    const S = window.__editor, all = S.getState().clips, child = all.find(c => c.id === 'a')
    const group = window.__project.newGroupClip(S.getState().project, 0, { id: 'group', track: 'group', duration: 3 })
    const copied = cloneTree([{ ...child, parent: group.id }, group], group).clips.find(c => c.kind === 'shape')
    return { original: child.props.position.behaviors[0].seed, copy: copied.props.position.behaviors[0].seed }
  })
  ok(treeSeeds.original !== treeSeeds.copy, 'копия папки меняет зерно вложенного слоя')
  // Для сравнения через стык оставляем один слой, все кадры по обе стороны известны заранее.
  await ev(() => {
    const S = window.__editor, c = S.getState().clips.find(c => c.id === 'a')
    S.setState({ clips: [c], selection: ['a'] })
  })
  const reference = await ev(async () => {
    const { valueAt } = await import('/src/lib/anim.ts')
    const c = window.__editor.getState().clips[0]
    return [44, 44.999, 45, 45.001, 46, 65].map(f => valueAt(c, 'position', f / 30, 30))
  })
  const cut = await ev(async () => {
    const { splitClip } = await import('/src/lib/cuts.ts')
    const { valueAt } = await import('/src/lib/anim.ts')
    const right = splitClip('a', 1.5), clips = window.__editor.getState().clips
    return { right, seeds: clips.map(c => c.props.position.behaviors[0].seed), values: [44, 44.999, 45, 45.001, 46, 65].map(f => valueAt(clips.find(c => c.id === (f < 45 ? 'a' : right)), 'position', f / 30, 30)) }
  })
  ok(new Set(cut.seeds).size === 1 && reference.every((v, i) => v.every((n, axis) => Math.abs(n - cut.values[i][axis]) <= 1e-9)), 'разрез: зерно сохранено, шесть значений у стыка совпадают до 1e−9')
  const joined = await ev(async right => {
    const { joinPair } = await import('/src/lib/cuts.ts')
    const { valueAt } = await import('/src/lib/anim.ts')
    joinPair('a', right)
    const c = window.__editor.getState().clips[0]
    return { seed: c.props.position.behaviors[0].seed, value: valueAt(c, 'position', 65 / 30, 30) }
  }, cut.right)
  ok(joined.seed === source.props.position.behaviors[0].seed && same(joined.value, reference.at(-1)), 'склейка сохраняет зерно и точное значение')

  await freshShapes()
  await ev(async () => {
    const { addBehavior } = await import('/src/lib/behaviorActions.ts')
    addBehavior('a', 'position', 'wiggle')
    addBehavior('b', 'position', 'wiggle')
  })
  ok(separated((await positions()).slice(0, 2)), 'назначение по очереди: у двух слоёв разный рисунок')
  const otherSeeds = await ev(async () => {
    const { addSelectedBehavior } = await import('/src/lib/effectSelection.ts')
    const { behaviorSeed } = await import('/src/lib/behaviors.ts')
    const S = window.__editor
    for (const c of S.getState().clips) S.getState().updateClip(c.id, { props: { ...c.props, radius: { v: 0, keys: [0, 30].map((f, i) => ({ id: `${c.id}-${f}`, f, v: i * 30, ease: { kind: 'linear' } })) } } })
    addSelectedBehavior('c', 'opacity', 'flicker')
    addSelectedBehavior('c', 'radius', 'loop', true)
    const all = S.getState().clips
    return ['opacity', 'radius'].every(path => {
      const bs = all.map(c => c.props[path].behaviors[0])
      return new Set(bs.map(b => b.seed)).size === 3 && bs.every(b => b.seed === behaviorSeed(b.id))
    })
  })
  ok(otherSeeds, '«Лампочка» и случайные повторы: свои зёрна при общем назначении')
  ok(errors.length === 0, `ошибок консоли: ${errors.length}`)
} finally {
  await app.close()
}
finish()
