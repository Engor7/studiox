/// Линии в 3D: глубина точек, перспектива по формуле, правка точек стрелками и числами, текст на 3D-линии,
/// вырез человека закрывает дальнюю половину линии и букв, движение слоя по линии в глубине.
import path from 'node:path'
import { smoke, ok, section, FIX } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const part = process.argv.find(a => a.startsWith('--part='))?.slice(7)
  const zoom = 50 / 36 * 1080
  /** Ряд или столбец кадра: где канал R выше порога (строки снизу вверх) */
  const scan = (name, { row, col }, thr = 127) => h.ev(({ name, row, col, thr }) => {
    const { data, W, H } = window.__snaps[name], out = []
    const n = row !== undefined ? W : H
    for (let k = 0; k < n; k++) {
      const x = row !== undefined ? k : col, y = row !== undefined ? row : k
      if (data[((H - 1 - y) * W + x) * 4] > thr) out.push(k)
    }
    return out.length ? [out[0], out.at(-1), out.length] : [-1, -1, 0]
  }, { name, row, col, thr })
  /** Покрытие края пикселем: доля по уровню канала R между фоном 0 и линией 255 */
  const extent = async (name, opts) => {
    const v = await h.ev(({ name, row, col }) => {
      const { data, W, H } = window.__snaps[name], n = row !== undefined ? W : H
      let s = 0
      for (let k = 0; k < n; k++) { const x = row !== undefined ? k : col, y = row !== undefined ? row : k; s += data[((H - 1 - y) * W + x) * 4] / 255 }
      return s
    }, { name, ...opts })
    return v
  }
  const line = (pts, values = {}, partial = {}) => h.add('Line', { path: { points: pts.map(p => ({ p, i: [0, 0], o: [0, 0] })), closed: false }, enter: null, cap: 'flat', ...partial },
    { strokeWidth: 20, position: [540, 540, 0], stroke: [1, 1, 1, 1], ...values })
  const k = 0.5523
  const ellipse = (R, r) => ({ points: [
    { p: [-R, 0], i: [0, r * k], o: [0, -r * k] }, { p: [0, -r], i: [-R * k, 0], o: [R * k, 0] },
    { p: [R, 0], i: [0, -r * k], o: [0, r * k] }, { p: [0, r], i: [R * k, 0], o: [-R * k, 0] },
  ], closed: false })

  if (!part || part === 'formula') {
    section('Перспектива по формуле, нейтральная глубина')
    await h.reset([1080, 1080])
    const id = await line([[-300, 0], [300, 0]])
    await h.snap('flat')
    await h.set(id, 'lineDepth', [0, 0]); await h.snap('zero')
    await h.same('flat', 'zero', 'глубина 0 у всех точек: кадр до байта прежний')
    await h.set(id, 'lineDepth', [0.01, 0.01]); await h.snap('tiny')
    // Чуть выше нуля линия рисуется уже проекцией: та же картинка с точностью до сглаживания края на новой сетке растра
    const [a, b] = [await extent('flat', { row: 540 }), await extent('tiny', { row: 540 })], [c, d] = [await extent('flat', { col: 540 }), await extent('tiny', { col: 540 })]
    ok(Math.abs(a - b) < 0.6 && Math.abs(c - d) < 0.1, `Z = 0,01: длина ${b.toFixed(2)} против ${a.toFixed(2)} px, толщина ${d.toFixed(2)} против ${c.toFixed(2)}`)
    await h.set(id, 'lineDepth', [1000, 1000]); await h.snap('far')
    const len = await extent('far', { row: 540 }), thick = await extent('far', { col: 540 }), f = zoom / (zoom + 1000)
    ok(Math.abs(len - 600 * f) < 0.6, `Z = 1000: длина на экране ${len.toFixed(2)} = 600·${f.toFixed(3)} = ${(600 * f).toFixed(2)} ±0,6 (край)`)
    ok(Math.abs(thick - 20 * f) < 0.15, `толщина ${thick.toFixed(3)} = 20·${f.toFixed(3)} = ${(20 * f).toFixed(3)} ±0,15`)
    await h.set(id, 'lineDepth', [-500, 1000]); await h.snap('slant')
    const ends = await scan('slant', { row: 540 }, 64)
    const x0 = 540 - 300 * zoom / (zoom - 500), x1 = 540 + 300 * zoom / (zoom + 1000)
    ok(Math.abs(ends[0] - x0) <= 1 && Math.abs(ends[1] + 1 - x1) <= 1, `наклон в глубину: концы ${ends[0]}…${ends[1] + 1} по формуле ${x0.toFixed(1)}…${x1.toFixed(1)} ±1`)
    // Толщина в столбце: точка линии, что проецируется в середину столбца, и её глубина
    const width = col => {
      let lo = 0, hi = 1
      for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (540 + (-300 + 600 * m) * zoom / (zoom - 500 + 1500 * m) < col + 0.5) lo = m; else hi = m }
      return 20 * zoom / (zoom - 500 + 1500 * lo)
    }
    const cn = Math.round(x0) + 12, cf = Math.round(x1) - 12
    const near = await extent('slant', { col: cn }), farW = await extent('slant', { col: cf })
    ok(Math.abs(near - width(cn)) < 0.2 && Math.abs(farW - width(cf)) < 0.2, `толщина по глубине: ближе ${near.toFixed(2)} = ${width(cn).toFixed(2)}, дальше ${farW.toFixed(2)} = ${width(cf).toFixed(2)} ±0,2`)
    await h.png('v3-line3d-slant', 0)
  }

  if (!part || part === 'edit') {
    section('Точки мышью: стрелка Z, число, вставка, удаление')
    await h.reset([1080, 1080])
    await h.photo()
    const id = await h.add('Line', { path: ellipse(350, 90), enter: null }, { strokeWidth: 16, position: [540, 540, 0], stroke: [1, 0.85, 0.2, 1] })
    await h.set(id, 'lineDepth', [0, 350, 0, -350])
    await h.select(id); await h.wait(250)
    await page.locator('[data-tool3d]').click()
    await page.locator('aside [data-disclosure="Контур"] > button').click()
    ok(await page.locator('aside [data-prop="lineDepth"]').count() === 1, 'в «Контуре» строка «Глубина точек» с секундомером')
    await page.locator('[data-line-edit]').click(); await h.wait(150)
    ok((await page.locator('[data-line-points-hint]').textContent()).startsWith('Выбери точку'), 'без выбранной точки — подсказка')
    const point = await page.locator('[data-path-point="3"]').boundingBox()
    // Передняя точка ближе камеры: на экране ниже, чем на плоскости слоя (Y = 90 → 540 + 90·zoom/(zoom − 350))
    const fy = await h.at(0.5, (540 + 90 * zoom / (zoom - 350)) / 1080)
    ok(Math.abs(point.y + point.height / 2 - fy.y) < 1.5, `точка с Z = −350 стоит на холсте в своей перспективе: ${(point.y + point.height / 2).toFixed(1)} против ${fy.y.toFixed(1)}`)
    await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2); await h.wait(150)
    ok(await page.locator('[data-line-points]').getAttribute('data-line-points') === '3', 'клик выбрал точку 4: в инспекторе её числа')
    ok(await page.locator('[data-point-gizmo]').count() === 3, 'у выбранной точки стрелки X, Y, Z (3D у слоя включено)')
    const zArrow = await page.locator('[data-point-gizmo="Z"] path').nth(3).boundingBox()
    const n = Math.hypot(0.4, 0.35), dir = [-0.4 / n, -0.35 / n], s = [zArrow.x + zArrow.width / 2, zArrow.y + zArrow.height / 2]
    const before = await h.clip(id)
    await page.mouse.move(...s); await page.mouse.down()
    await page.mouse.move(s[0] + dir[0] * 50, s[1] + dir[1] * 50, { steps: 10 }); await page.mouse.up(); await h.wait(150)
    const after = await h.clip(id)
    // 50 экранных пикселей вдоль стрелки на глубине точки: 50 · глубина / zoom · (пикселей проекта на экранный)
    const unit = await h.ev(() => { const s = window.__editor.getState(), w = document.querySelector('[data-stage-window]').getBoundingClientRect(); return s.project.width / window.__stageView.frameBox(w, s.project, s.stageView).w })
    const expect = 50 * unit * (zoom - 350) / zoom
    ok(Math.abs(after.props.lineDepth.v[3] + 350 - expect) < 0.6, `стрелка Z: точка ушла вглубь на ${(after.props.lineDepth.v[3] + 350).toFixed(2)} = ${expect.toFixed(2)} ±0,6`)
    ok(JSON.stringify(after.path) === JSON.stringify(before.path), 'стрелка Z не трогает X и Y точки')
    await h.undo()
    ok((await h.clip(id)).props.lineDepth.v[3] === -350, 'весь жест стрелкой — один шаг отмены')
    const field = page.locator('[data-line-point-axis="z"]')
    await field.click(); await field.locator('input').fill('-500'); await field.locator('input').press('Enter')
    ok((await h.clip(id)).props.lineDepth.v[3] === -500, 'число Z в инспекторе ставит глубину точки')
    const four = await h.clip(id)
    await h.ev(async id => { const m = await import('/src/lib/lineDraw.ts'); m.insertLinePoint(id, 1, 0.5) }, id)
    const ins = await h.clip(id)
    ok(ins.path.points.length === 5 && ins.props.lineDepth.v.length === 5 && ins.props.lineDepth.v[2] > 0 && ins.props.lineDepth.v[2] < 350,
      `вставка точки: глубина новой — на кривой между соседями (${ins.props.lineDepth.v[2].toFixed(1)})`)
    // X и Y делятся точно (де Кастельжо); ручки по глубине пересчитываются по новым соседям — кривая на экране почти та же
    const dev = await h.ev(async ({ a, b, zoom }) => {
      const L = await import('/src/lib/line3d.ts')
      const proj = q => [q[0] * zoom / (zoom + q[2]), q[1] * zoom / (zoom + q[2])]
      const pts = c => L.cubics3(c.path, c.props.lineDepth.v).flatMap(s => Array.from({ length: 200 }, (_, i) => proj(L.cubic3At(s, i / 200))))
      const A = pts(a), B = pts(b)
      return Math.max(...B.map(q => Math.min(...A.map(w => Math.hypot(w[0] - q[0], w[1] - q[1])))))
    }, { a: four, b: ins, zoom })
    ok(dev <= 2, `вставка почти не меняет кривую: отклонение на экране ${dev.toFixed(2)} px ≤ 2`)
    await page.locator('[data-path-point="2"]').click(); await page.keyboard.press('Delete'); await h.wait(150)
    const del = await h.clip(id)
    ok(del.path.points.length === 4 && JSON.stringify(del.props.lineDepth.v) === JSON.stringify([0, 350, 0, -500]), 'Delete убирает точку вместе с её глубиной')
    await h.shot('v3-line3d-edit')
    await page.getByRole('button', { name: 'Свободный', exact: true }).click(); await h.wait(500)
    await page.locator('[data-path-point="3"]').click(); await h.wait(150)
    await h.shot('v3-line3d-free')
    await page.getByRole('button', { name: 'Камера', exact: true }).click(); await h.wait(300)
    const kept = JSON.stringify((await h.clip(id)).props.lineDepth.v)
    await page.keyboard.press('Enter'); await h.wait(150)
    ok(await h.ev(() => window.__editor.getState().lineEdit) === null && await page.locator('[data-path-overlay]').count() === 0 && JSON.stringify((await h.clip(id)).props.lineDepth.v) === kept,
      'Enter при выбранной точке принимает правку и выходит, как Esc')
    await page.keyboard.press('Enter'); await h.wait(150)
    ok(await h.ev(() => window.__editor.getState().lineEdit) === id && await page.locator('[data-path-overlay="edit"]').count() === 1 && await h.ev(() => window.__editor.getState().renamingId) === null,
      'Enter на выделенной линии снова включает правку точек, а не переименование')
    await page.keyboard.press('Enter'); await h.wait(150)
    ok(await h.ev(() => window.__editor.getState().lineEdit) === null, 'следующий Enter её заканчивает')
    await h.reloadKeeps(0, 'перезагрузка сохраняет 3D-линию')
  }

  if (!part || part === 'text') {
    section('Текст на 3D-линии')
    await h.reset([1080, 1080])
    const id = await line([[-400, -100], [200, 100]], { stroke: [0, 0, 0, 1] })
    await h.set(id, 'lineDepth', [0, 1200])
    const t = await h.text('O', { fontSize: 90 }, { textPath: 'layer', pathLine: id, pathAnchor: 'center' })
    await h.snap('glyph')
    /** Центр и количество чернил белой буквы на чёрном */
    const ink = name => h.ev(name => {
      const { data, W, H } = window.__snaps[name]
      let sx = 0, sy = 0, s = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = data[((H - 1 - y) * W + x) * 4] / 255; sx += v * (x + 0.5); sy += v * (y + 0.5); s += v }
      return [sx / s, sy / s, s]
    }, name)
    // Буква по центру строки стоит на середине длины кривой в пространстве: (−100, 0, 600) слоя → экран
    const c = await ink('glyph')
    const ex = 540 - 100 * zoom / (zoom + 600)
    ok(Math.abs(c[0] - ex) < 2 && Math.abs(c[1] - 540) < 2, `буква на середине 3D-линии: центр ${c[0].toFixed(1)}, ${c[1].toFixed(1)} против ${ex.toFixed(1)}, 540 ±2`)
    await h.set(id, 'lineDepth', [0, 0]); await h.snap('flatText')
    await h.set(t, 'tpTwist', 0.001); await h.snap('twistTiny')
    await h.set(t, 'tpTwist', 0); await h.snap('twistZero')
    await h.same('flatText', 'twistZero', 'плоская линия и наклон 0: прежняя 2D-раскладка до байта')
    // Чуть выше нуля буква уже сеткой в пространстве: другое сглаживание, но то же место и тот же размер
    const [f0, f1] = [await ink('flatText'), await ink('twistTiny')]
    ok(Math.hypot(f0[0] - f1[0], f0[1] - f1[1]) < 0.3 && Math.abs(f1[2] / f0[2] - 1) < 0.02, `наклон 0,001°: буква на месте (сдвиг ${Math.hypot(f0[0] - f1[0], f0[1] - f1[1]).toFixed(3)} px), чернил ${(f1[2] / f0[2] * 100).toFixed(2)}%`)
    await h.set(t, 'tpTwist', 80); await h.snap('twisted')
    const f2 = await ink('twisted')
    // Буква поворачивается вокруг линии: видна почти ребром, площадь падает примерно до cos 80°
    ok(f2[2] / f0[2] < 0.3, `«Наклон букв» 80° кладёт букву: чернил ${(f2[2] / f0[2] * 100).toFixed(1)}% от плоской`)

    await h.reset([1080, 1080])
    await h.photo()
    const ring = await h.add('Line', { path: { ...ellipse(350, 90), closed: true }, enter: null }, { strokeWidth: 6, position: [540, 540, 0], stroke: [1, 0.85, 0.2, 1] })
    await h.set(ring, 'lineDepth', [0, 350, 0, -350])
    const tx = await h.text('ТЕКСТ ВОКРУГ • ТЕКСТ ВОКРУГ • ', { fontSize: 64 }, { fontWeight: 700 })
    await h.select(tx); await h.wait(200)
    await page.locator('[data-text-path-kind]').selectOption('layer')
    await page.locator('[data-text-path-source]').selectOption(ring)
    ok(await page.locator('[data-text-deep]').count() === 1, 'панель говорит, что линия в пространстве')
    await page.locator('[data-text-path-orient]').selectOption('upright')
    await h.patch(tx, { pathFit: true })
    await page.locator('[data-text-path-run]').click()
    ok((await h.clip(tx)).props.tpShift.keys.length === 2, '«Запустить по линии» ставит ключи и на 3D-линии')
    await h.strip('v3-line3d-text', [0, 10, 20, 30, 40, 50, 55, 59], { width: 420, cols: 4 })
    await h.moves(0, 30, 'буквы едут по 3D-линии')
    await page.locator('[data-text-path]').scrollIntoViewIfNeeded(); await h.shot('v3-line3d-panel')
  }

  if (!part || part === 'cut') {
    section('Вырез человека закрывает дальнюю половину линии и букв')
    await h.reset([1080, 1350])
    const photo = await h.media(path.join(FIX, 'm2-portrait.jpg'))
    await h.select(photo)
    await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
    await page.getByTitle('Автоматически вырезать главный объект', { exact: true }).click()
    await page.waitForFunction(() => {
      const s = window.__editor.getState(), sub = s.subjects.find(s => s.kind === 'auto')
      if (s.runtime[sub?.id]?.phase === 'error') throw new Error(s.runtime[sub.id].error)
      return sub && s.runtime[sub.id]?.phase === 'idle' && window.__masks.count(sub.id, 'fine') === sub.end - sub.start + 1
    }, null, { timeout: 240000 })
    await page.getByRole('button', { name: 'На новый слой', exact: true }).click()
    const cut = await h.ev(() => window.__editor.getState().clips.find(c => c.cutout?.applied).id)
    const ring = await h.add('Line', { path: { ...ellipse(320, 80), closed: true }, enter: null }, { strokeWidth: 14, position: [540, 600, 0], stroke: [1, 1, 1, 1] })
    await h.set(ring, 'lineDepth', [0, 320, 0, -320])
    /** Пиксели линии на силуэте: сзади (верх эллипса) закрыты — как кадр без линии, спереди видны белыми */
    const parts = async () => {
      await h.snap('full')
      await h.set(ring, 'opacity', 0); await h.snap('base'); await h.set(ring, 'opacity', 1)
      await h.ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
      await h.patch(photo, { hidden: true }); await h.patch(cut, { hidden: true }); await h.snap('ink')
      await h.patch(cut, { hidden: false }); await h.set(ring, 'opacity', 0); await h.snap('cut'); await h.set(ring, 'opacity', 1)
      await h.patch(photo, { hidden: false }); await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
      return h.ev(() => {
        const S = window.__snaps, F = S.full.data, B = S.base.data, I = S.ink.data, C = S.cut.data, { W, H } = S.full
        const out = { back: 0, backHidden: 0, front: 0, frontWhite: 0, err: 0 }
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = ((H - 1 - y) * W + x) * 4
          if (I[i + 3] < 254 || C[i + 3] < 253 || Math.abs(y - 600) < 40) continue
          if (y < 600) { out.back++; const d = Math.max(...[0, 1, 2].map(k => Math.abs(F[i + k] - B[i + k]))); if (d <= 3) out.backHidden++; out.err = Math.max(out.err, d) }
          else { out.front++; if (Math.min(F[i], F[i + 1], F[i + 2]) >= 254) out.frontWhite++ }
        }
        return out
      })
    }
    const r = await parts()
    ok(r.back > 300 && r.backHidden === r.back, `задняя половина линии на силуэте закрыта: ${r.backHidden} из ${r.back}, ошибка ${r.err} ≤3`)
    ok(r.front > 300 && r.frontWhite === r.front, `передняя половина на силуэте видна: ${r.frontWhite} из ${r.front}`)
    await h.png('v3-line3d-cut', 0)
    const tx = await h.text('STUDIO X • STUDIO X • ', { fontSize: 70 }, { fontWeight: 700, textPath: 'layer', pathLine: ring, pathFit: true, pathUpright: true })
    await h.strip('v3-line3d-cut-text', [0], { width: 600, cols: 1 })
    await h.set(tx, 'tpShift', 0)
    await h.select(tx)
    ok((await page.locator('[data-text-deep]').textContent()).includes('закрывает буквы'), 'панель называет вырезанный объект, который закрывает буквы')
    await h.set(ring, 'opacity', 0)
    await h.snap('textFull')
    await h.set(tx, 'opacity', 0); await h.snap('textBase'); await h.set(tx, 'opacity', 1)
    await h.ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
    await h.patch(photo, { hidden: true }); await h.patch(cut, { hidden: true }); await h.snap('textInk')
    await h.patch(photo, { hidden: false }); await h.patch(cut, { hidden: false }); await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
    const tr = await h.ev(() => {
      const S = window.__snaps, F = S.textFull.data, B = S.textBase.data, I = S.textInk.data, C = S.cut.data, { W, H } = S.textFull
      let back = 0, hidden = 0
      for (let y = 0; y < 560; y++) for (let x = 0; x < W; x++) {
        const i = ((H - 1 - y) * W + x) * 4
        if (I[i + 3] < 254 || C[i + 3] < 253) continue
        back++
        if (Math.max(...[0, 1, 2].map(k => Math.abs(F[i + k] - B[i + k]))) <= 3) hidden++
      }
      return { back, hidden }
    })
    ok(tr.back > 200 && tr.hidden === tr.back, `буквы за человеком закрыты силуэтом: ${tr.hidden} из ${tr.back}`)
    await h.png('v3-line3d-cut-text', 0)
  }

  if (!part || part === 'follow') {
    section('Слой едет по 3D-линии')
    await h.reset([1080, 1080])
    const id = await line([[-300, 0], [300, 0]])
    await h.set(id, 'lineDepth', [-200, 600])
    const sq = await h.shape([1, 0, 0, 1], [40, 40])
    await h.patch(sq, { link: id, followPath: { onLine: true, orient: false, end: false, spacing: 'path', order: 0 } })
    await h.set(sq, 'pathProgress', 0.5)
    const at = () => h.ev(async ({ sq }) => {
      const T = await import('/src/lib/transform.ts'), s = window.__editor.getState(), c = s.clips.find(c => c.id === sq)
      const m = T.worldMat4(s.clips, c, 0, 30, s.project)
      return [m[12], m[13], m[14]]
    }, { sq })
    const deep = await at()
    await h.set(id, 'lineDepth', [0, 0])
    const flat = await at()
    ok(Math.abs(deep[0] - flat[0]) < 0.01 && Math.abs(deep[1] - flat[1]) < 0.01 && Math.abs(deep[2] - flat[2] - 200) < 0.01,
      `середина 3D-линии: слой на 200 глубже, чем на плоской, X и Y те же (${deep.map(v => v.toFixed(2)).join(', ')})`)
  }
})
