// K7: выравнивание выделения без папки. Шесть фото разных пропорций (одно повёрнуто, одно крупнее) →
// «В ряд» → «В колонку» → «Сеткой» → тяга ромба отступа мышью → «Один размер: Высота». Рамки — настоящие, из рендера.
import fs from 'node:fs'
import path from 'node:path'
import { ok, section, smoke, OUT } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

/** Шесть настоящих фото разных пропорций: вырезки одной фотографии с номером в углу. */
async function photos(h) {
  const original = await h.photo()
  const data = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return [0.75, 1.5, 0.62, 1.33, 1, 0.56].map((r, i) => {
      const canvas = document.createElement('canvas')
      canvas.height = 480
      canvas.width = Math.round(480 * r)
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + i * 0.08), sw = Math.min(image.width, sh * r)
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 11) / 10, (image.height - sh) * ((i * 3) % 5) / 4, sw, sh, 0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(0, 0, 92, 72)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 54px sans-serif'
      ctx.fillText(String(i + 1), 12, 56)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, original)
  await h.reset([1080, 1920])
  const ids = []
  for (const [i, b64] of data.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Фото ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
  }
  // Разбросаны по кадру; №3 повёрнут на 12°, №5 крупнее остальных
  const spots = [[260, 380], [800, 300], [520, 900], [230, 1450], [820, 1180], [600, 1600]]
  for (const [i, id] of ids.entries()) await h.ev(({ id, p, i }) => {
    window.__editor.getState().updateClip(id, { start: 0, duration: 4 })
    window.__keys.writeProp(id, 'position', [p[0], p[1], 0])
    const k = i === 4 ? 0.3 : 0.22
    window.__keys.writeProp(id, 'scale', [k, k, 1])
    if (i === 2) window.__keys.writeProp(id, 'rotation', [0, 0, 12])
  }, { id, p: spots[i], i })
  return ids
}

/** Настоящие рамки слоёв из рендера (с поворотом, масштабом и перспективой), пиксели кадра. */
const boxes = h => h.ev(() => {
  const s = window.__editor.getState(), c = window.__comp
  const result = c.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: s.time, W: c.W, H: c.H, video: () => null })
  return Object.fromEntries(result.map(b => [b.id, {
    x0: Math.min(...b.quad.map(p => p[0])), x1: Math.max(...b.quad.map(p => p[0])),
    y0: Math.min(...b.quad.map(p => p[1])), y1: Math.max(...b.quad.map(p => p[1])),
  }]))
})
const layout = h => h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().selectionLayout)))
const spread = list => Math.max(...list) - Math.min(...list)
const union = list => ({ x0: Math.min(...list.map(b => b.x0)), x1: Math.max(...list.map(b => b.x1)), y0: Math.min(...list.map(b => b.y0)), y1: Math.max(...list.map(b => b.y1)) })
const fmt = list => list.map(v => v.toFixed(2)).join(', ')

/** Сетка: промежутки между ячейками столбцов и строк, середины столбцов, выравнивание в строке. */
function gridGaps(B, order, cols) {
  const rows = Math.ceil(order.length / cols), cell = (r, c) => order[r * cols + c] && B[order[r * cols + c]]
  const colW = Array.from({ length: cols }, (_, c) => Math.max(...Array.from({ length: rows }, (_, r) => cell(r, c)).filter(Boolean).map(b => b.x1 - b.x0)))
  const colMid = c => Array.from({ length: rows }, (_, r) => cell(r, c)).filter(Boolean).map(b => (b.x0 + b.x1) / 2)
  const gx = [], gy = [], mids = []
  for (let c = 0; c < cols; c++) mids.push(spread(colMid(c)))
  for (let c = 0; c + 1 < cols; c++) gx.push(colMid(c + 1)[0] - colW[c + 1] / 2 - (colMid(c)[0] + colW[c] / 2))
  for (let r = 0; r + 1 < rows; r++) {
    const lo = Math.max(...order.slice(r * cols, (r + 1) * cols).map(id => B[id].y1)), hi = Math.min(...order.slice((r + 1) * cols, (r + 2) * cols).map(id => B[id].y0))
    gy.push(hi - lo)
  }
  const rowMid = Array.from({ length: rows }, (_, r) => spread(order.slice(r * cols, (r + 1) * cols).map(id => (B[id].y0 + B[id].y1) / 2)))
  return { gx, gy, mids, rowMid }
}

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout)
  const ids = await photos(h)
  await h.select(ids)
  await h.wait(400)

  section('Строка выравнивания и панель выделения')
  const arrange = await h.page.locator('[data-arrange]').evaluateAll(els => els.map(e => e.getAttribute('data-arrange')))
  ok(JSON.stringify(arrange) === JSON.stringify(['row', 'column', 'grid']), `в строке только «В ряд», «В колонку», «Сеткой»: ${arrange}`)
  const panelText = await h.page.locator('[data-selection-layout]').innerText()
  const banned = ['Раскладка', 'Свободно', 'Круг', 'Дуга', 'Спираль', 'Стопка', 'Кольцо', 'Винт', 'Сфера', 'Экран', 'Лента', 'Радиус', 'К краям', 'Поворот элементов', 'Хаос', 'Прокрутка']
  ok(!banned.some(w => panelText.includes(w)), `в панели выделения нет параметров каруселей: ${banned.filter(w => panelText.includes(w)).join(', ') || 'нет'}`)

  section('В ряд: равные промежутки между настоящими краями')
  await h.page.locator('[data-arrange="row"]').click()
  await h.wait(300)
  let B = await boxes(h), L = await layout(h)
  const rowOrder = L.ids
  const gaps = rowOrder.slice(1).map((id, i) => B[id].x0 - B[rowOrder[i]].x1)
  ok(gaps.length === 5 && gaps.every(g => Math.abs(g - L.gap) <= 0.5), `в ряд: 5 промежутков = ${L.gap} ±0,5 px, повёрнутый и крупный тоже: ${fmt(gaps)}`)
  ok(spread(rowOrder.map(id => (B[id].y0 + B[id].y1) / 2)) <= 0.5, 'в ряд по центру строки: середины по высоте совпадают ±0,5 px')
  const xs = ids.map(id => B[id].x0), order = [...ids].sort((a, b) => xs[ids.indexOf(a)] - xs[ids.indexOf(b)])
  ok(JSON.stringify(order) === JSON.stringify(rowOrder), 'порядок в ряду — по холсту слева направо')
  await h.page.locator('[data-selection-layout-align] button[title="По верху"]').click()
  await h.wait(250)
  B = await boxes(h)
  ok(spread(rowOrder.map(id => B[id].y0)) <= 0.5 && rowOrder.slice(1).every((id, i) => Math.abs(B[id].x0 - B[rowOrder[i]].x1 - L.gap) <= 0.5), '«По верху»: верхние края на одной линии, промежутки прежние')

  section('В колонку: по левому краю, промежутки равны')
  await h.page.locator('[data-arrange="column"]').click()
  await h.wait(250)
  await h.page.locator('[data-selection-layout-align] button[title="По левому краю"]').click()
  await h.wait(250)
  B = await boxes(h); L = await layout(h)
  const colGaps = L.ids.slice(1).map((id, i) => B[id].y0 - B[L.ids[i]].y1)
  ok(L.kind === 'column' && colGaps.every(g => Math.abs(g - L.gap) <= 0.5) && spread(L.ids.map(id => B[id].x0)) <= 0.5, `в колонку: промежутки ${fmt(colGaps)}, левые края ±0,5 px`)

  section('Сеткой: шесть фото, три столбца')
  await h.page.locator('[data-arrange="grid"]').click()
  await h.wait(250)
  await h.page.locator('[data-selection-layout-align] button[title="По центру"]').click()
  await h.wait(300)
  B = await boxes(h); L = await layout(h)
  let G = gridGaps(B, L.ids, 3)
  ok(L.kind === 'grid' && L.cols === 3 && G.gx.every(g => Math.abs(g - L.gap) <= 0.5) && G.gy.every(g => Math.abs(g - L.gapY) <= 0.5),
    `сетка: между столбцами ${fmt(G.gx)}, между рядами ${fmt(G.gy)} = ${L.gap}/${L.gapY} ±0,5 px`)
  ok(G.mids.every(v => v <= 0.5) && G.rowMid.every(v => v <= 0.5), `сетка: столбцы и строки по середине ±0,5 px: ${fmt(G.mids)} / ${fmt(G.rowMid)}`)
  await h.png('v3-k7-grid')

  section('Ромб отступа: тяга мышью на 0,03 кадра')
  const handles = await h.page.locator('[data-arrange-gap]').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { key: e.getAttribute('data-arrange-gap'), x: r.left + r.width / 2, y: r.top + r.height / 2 } }))
  ok(handles.length === 7, `у сетки 3×2 ромбов: 4 между столбцами и 3 между рядами — ${handles.length}`)
  // Каждый ромб внутри своего промежутка
  const frame = await h.ev(() => {
    const s = window.__editor.getState(), win = document.querySelector('[data-stage-window]').getBoundingClientRect()
    const box = window.__stageView.frameBox(win, s.project, s.stageView)
    return { left: win.left + box.left, top: win.top + box.top, k: box.w / s.project.width, w: box.w }
  })
  const toFrame = p => ({ x: (p.x - frame.left) / frame.k, y: (p.y - frame.top) / frame.k })
  const inside = handles.map(hd => {
    const p = toFrame(hd), [, r, c] = hd.key.match(/^[xy](\d+)-(\d+)$/).map(Number)
    if (hd.key[0] === 'x') { const a = B[L.ids[r * 3 + c]], b = B[L.ids[r * 3 + c + 1]]; return p.x > a.x1 - 1 && p.x < b.x0 + 1 && p.y > Math.max(a.y0, b.y0) && p.y < Math.min(a.y1, b.y1) }
    const a = B[L.ids[r * 3 + c]], b = B[L.ids[(r + 1) * 3 + c]]; return p.y > a.y1 - 1 && p.y < b.y0 + 1 && p.x > Math.max(a.x0, b.x0) && p.x < Math.min(a.x1, b.x1)
  })
  ok(inside.every(Boolean), `каждый ромб между своими соседями: ${inside.map(v => v ? '✓' : '✗').join('')}`)
  // Правый ромб первой строки: наружу — вправо
  const right = handles.find(hd => hd.key === 'x0-1')
  await h.page.mouse.move(right.x, right.y)
  await h.wait(200)
  await h.shot('v3-k7-window')
  const clipsBefore = await h.ev(() => JSON.stringify(window.__editor.getState().clips))
  const gapBefore = L.gap
  await h.page.mouse.down()
  await h.page.mouse.move(right.x + 0.03 * frame.w, right.y, { steps: 10 })
  await h.page.mouse.up()
  await h.wait(300)
  B = await boxes(h); L = await layout(h)
  G = gridGaps(B, L.ids, 3)
  const expected = gapBefore + Math.round(0.03 * 1080)
  ok(L.gap > gapBefore && Math.abs(L.gap - expected) <= 1 && G.gx.every(g => Math.abs(g - L.gap) <= 0.5) && G.gy.every(g => Math.abs(g - L.gapY) <= 0.5),
    `тяга наружу на 0,03 кадра: отступ ${gapBefore} → ${L.gap} (ждём ${expected}), промежутки ${fmt(G.gx)}, ряды не тронуты ${fmt(G.gy)}`)
  await h.png('v3-k7-gap')
  // Левый ромб наружу — влево: отступ тоже растёт
  const left = (await h.page.locator('[data-arrange-gap="x1-0"]').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })))[0]
  const gapMid = L.gap
  await h.page.mouse.move(left.x, left.y)
  await h.page.mouse.down()
  await h.page.mouse.move(left.x - 20, left.y, { steps: 5 })
  await h.page.mouse.up()
  await h.wait(250)
  L = await layout(h)
  ok(L.gap > gapMid, `левый ромб влево — тоже шире: ${gapMid} → ${L.gap}`)
  await h.undo()
  await h.wait(250)
  await h.undo()
  await h.wait(300)
  const clipsAfter = await h.ev(() => JSON.stringify(window.__editor.getState().clips))
  L = await layout(h)
  ok(clipsAfter === clipsBefore && L.gap === gapBefore, `по шагу отмены на тягу: слои как до тяги, отступ ${L.gap}`)
  await h.ev(() => window.__history.redo())
  await h.wait(300)

  section('Один размер: по высоте')
  B = await boxes(h); L = await layout(h)
  const ratio = Object.fromEntries(ids.map(id => [id, (B[id].x1 - B[id].x0) / (B[id].y1 - B[id].y0)]))
  const c0 = union(ids.map(id => B[id]))
  await h.page.locator('[data-same-size="height"]').click()
  await h.wait(600)
  B = await boxes(h); L = await layout(h)
  const heights = ids.map(id => B[id].y1 - B[id].y0), drift = ids.map(id => Math.abs((B[id].x1 - B[id].x0) / (B[id].y1 - B[id].y0) / ratio[id] - 1) * 100)
  ok(spread(heights) <= 0.5, `высоты равны ±0,5 px: ${fmt(heights)}`)
  ok(drift.every(d => d <= 0.5), `пропорции каждого ±0,5%: ${fmt(drift)}%`)
  G = gridGaps(B, L.ids, 3)
  const c1 = union(ids.map(id => B[id]))
  ok(G.gx.every(g => Math.abs(g - L.gap) <= 0.5) && G.gy.every(g => Math.abs(g - L.gapY) <= 0.5) && Math.abs((c0.x0 + c0.x1) - (c1.x0 + c1.x1)) / 2 <= 1 && Math.abs((c0.y0 + c0.y1) - (c1.y0 + c1.y1)) / 2 <= 1,
    `после «Один размер» сетка ровная (${fmt(G.gx)} / ${fmt(G.gy)}) вокруг прежнего центра`)
  await h.png('v3-k7-same')
  await h.shot('v3-k7-panel')
  const tile = (name, label) => ({ png: fs.readFileSync(path.join(OUT, `${name}.png`)).toString('base64'), label })
  await writeStrip(h.page, path.join(OUT, 'v3-k7-states.png'), [tile('v3-k7-grid', 'Сеткой'), tile('v3-k7-gap', 'Отступ ромбом'), tile('v3-k7-same', 'Один размер: высота')], { cols: 3 })
  console.log('  раскадровка: e2e/out/v3-k7-states.png')
  const undone = await h.ev(() => { window.__history.undo(); return true })
  await h.wait(300)
  B = await boxes(h)
  ok(undone && spread(ids.map(id => B[id].y1 - B[id].y0)) > 5, '«Один размер» отменяется одним шагом')
  await h.ev(() => window.__history.redo())
  await h.wait(300)

  section('Размер всего выделения в панели, замок пропорций')
  B = await boxes(h)
  const u0 = union(ids.map(id => B[id]))
  const target = Math.round((u0.x1 - u0.x0) * 0.8)
  await h.page.locator('[data-selection-size-width] [data-numfield]').click()
  await h.page.keyboard.press('Meta+A')
  await h.page.keyboard.type(String(target))
  await h.page.keyboard.press('Enter')
  await h.wait(400)
  B = await boxes(h); L = await layout(h)
  const u2 = union(ids.map(id => B[id]))
  G = gridGaps(B, L.ids, 3)
  ok(Math.abs(u2.x1 - u2.x0 - target) <= 0.5 && Math.abs((u2.y1 - u2.y0) / (u0.y1 - u0.y0) - target / (u0.x1 - u0.x0)) < 0.002 && G.gx.every(g => Math.abs(g - L.gap) <= 0.5),
    `ширина выделения из панели, высота по замку, отступ в панели вслед за рамкой (${L.gap}, промежутки ${fmt(G.gx)})`)
  await h.reloadKeeps(0)
})
