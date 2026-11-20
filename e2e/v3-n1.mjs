/// N1: сценарии через карточку, настоящий растр разрядов, события потока и совпадение с обычным текстом.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const number = async (selector, value) => {
    const row = page.locator(selector).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').first().fill(String(value))
    await row.locator('input').first().press('Enter')
  }
  const field = (name, value) => number(`[data-counter-${name}]`, value)
  const prop = (path, value) => number(`aside [data-prop="${path}"]`, value)
  const seek = async frame => {
    const input = page.locator('input[title^="Перейти к моменту"]')
    await input.fill(`${frame}к`); await input.press('Enter')
  }
  const format = async () => {
    const button = page.locator('[data-counter] [data-disclosure="Формат"] > button')
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
  }
  const enable = async () => page.getByRole('switch', { name: 'Счётчик', exact: true }).click()
  const text = async (size = 86, partial = {}) => {
    const id = await h.text('Текст', { fontSize: size, position: [600, 220, 0] }, { fontFamily: 'Montserrat', fontWeight: 600, uppercase: false, duration: 5, ...partial })
    await h.select(id); await enable()
    return id
  }
  const compareText = async (id, frame, string) => {
    await h.snap('counter', frame)
    const c = await h.clip(id)
    await h.patch(id, { counter: null, text: string })
    await h.snap('ordinary', frame)
    const diff = await h.diff('counter', 'ordinary')
    await h.patch(id, { counter: c.counter, text: c.text })
    return diff
  }
  await h.ev(async () => { window.N1 = { ...await import('/src/render/text.ts'), ...await import('/src/render/counter.ts'), ...await import('/src/lib/persist/doc.ts') } })

  section('Подписчики: карточка, ключи и одна отмена')
  await h.reset([1200, 440])
  let id = await text(52)
  let c = await h.clip(id)
  ok(c.name === 'Счётчик' && c.props.count.keys.length === 2 && c.props.count.keys[0].f === 0 && c.props.count.keys[1].f === 60, 'включение создаёт 0 → 1 000 за 2 с обычными ключами')
  await field('to', 1000000)
  await field('duration', 3)
  await h.undo()
  ok((await h.clip(id)).props.count.keys.at(-1).f === 60, 'одна отмена длительности возвращает второй ключ, сохраняя число 1 000 000')
  await field('duration', 3)
  await format(); await page.locator('[data-counter-suffix]').fill(' подписчиков')
  await page.locator('[data-counter-mode]').selectOption('drum')
  c = await h.clip(id)
  ok(c.counter.minDigits === 7 && c.props.count.keys.at(-1).f === 90 && c.props.count.keys.at(-1).v === 1000000, 'барабан резервирует семь разрядов, длительность задаёт расстояние между ключами')
  await h.strip('v3-n1-drum', [0, 12, 24, 36, 48, 60, 72, 81, 85, 88, 90, 99])
  for (const mode of ['drum', 'flow']) {
    await page.locator('[data-counter-mode]').selectOption(mode)
    const diff = await compareText(id, mode === 'flow' ? 120 : 99, '1 000 000 подписчиков')
    ok(diff.max <= 1, `${mode}: конечный кадр равен обычному тексту, максимальная разница ${diff.max}`)
  }

  section('Формат и шрифт без табличных цифр')
  const formats = await h.ev(() => {
    const { formatCounter: f, COUNTER_DEFAULTS: d } = window.__counter
    return [f(1234.5, { ...d, decimals: 1 }), f(7, { ...d, minDigits: 4 }), f(-5), f(12.5, { ...d, prefix: '$', suffix: '%', decimals: 2 })]
  })
  ok(JSON.stringify(formats) === JSON.stringify(['1 234,5', '0007', '−5', '$12,50%']), `формат: ${JSON.stringify(formats)}`)
  const fallback = await h.ev(async id => {
    await document.fonts.load('600 100px Oswald')
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const l = { ...c, fontFamily: 'Oswald' }, p = T.textParams(l, 0.6, 30), ctx = new OffscreenCanvas(2, 2).getContext('2d')
    return T.layoutText(ctx, l, { ...p, counter: { ...p.counter, mode: 'drum', moving: true } }, 1, 'char').units.filter(u => u.counter?.digit).map(u => u.width)
  }, id)
  ok(Math.max(...fallback) - Math.min(...fallback) < 1e-5, 'шрифт без tnum получает одинаковые ячейки по самой широкой цифре')

  section('Поток: 980 → 12 500 → 9 990 через ключи и поле числа')
  await h.reset([1200, 440])
  id = await text()
  await field('from', 980); await field('to', 12500); await field('duration', 1.5)
  await page.locator('[data-counter-mode]').selectOption('flow')
  await seek(90); await prop('count', 9990)
  c = await h.clip(id)
  ok(JSON.stringify(c.props.count.keys.map(k => [k.f, k.v])) === JSON.stringify([[0, 980], [45, 12500], [90, 9990]]), 'три события числа созданы полями карточки и обычным вводом ключа')
  await h.strip('v3-n1-flow', [45, 48, 51, 54, 57, 60, 63, 66, 90, 93, 96, 99, 102, 105, 108, 111])
  await h.snap('hold-a', 12); await h.snap('hold-b', 44); await h.same('hold-a', 'hold-b', 'до события число стоит')
  await h.snap('end-a', 68); await h.snap('end-b', 89); await h.same('end-a', 'end-b', 'после 0,75 с число стоит до следующего события')
  const transition = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id)
    return Array.from({ length: 26 }, (_, n) => ({ f: 45 + n, moving: window.__counter.counterAt(c, (45 + n) / 30, 30).moving }))
  }, id)
  ok(transition.filter(x => x.moving).length === 23 && !transition.find(x => x.f === 68).moving, '0,75 с: движение на 23 кадрах, остановка на следующем кадре')

  section('Цена: неизменившиеся ячейки и точность покоя')
  await h.reset([1200, 440])
  id = await text(110)
  await format(); await field('decimals', 2); await page.locator('[data-counter-prefix]').fill('$')
  await field('from', '49,99'); await field('to', '29,99'); await field('duration', 1.5)
  await page.locator('[data-counter-mode]').selectOption('flow')
  await seek(51); await h.shot('v3-n1-panel')
  const unchanged = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N1, rows = []
    for (let f = 46; f < 68; f++) {
      const p = T.textParams(c, f / 30, 30), cv = new OffscreenCanvas(2, 2), ctx = cv.getContext('2d'), layout = T.layoutText(ctx, c, p, 1, 'char')
      rows.push(layout.units.filter(u => u.text === '9').map(u => {
        const cell = new OffscreenCanvas(140, 180), cc = cell.getContext('2d')
        cc.font = ctx.font; cc.textBaseline = 'middle'; cc.fillStyle = '#fff'; cc.translate(70, 90)
        T.drawCounterUnit(cc, u, p, 1)
        return Array.from(cc.getImageData(0, 0, 140, 180).data).join(',')
      }))
    }
    return rows.every(r => JSON.stringify(r) === JSON.stringify(rows[0])) && rows[0].length === 3
  }, id)
  ok(unchanged, 'все три неизменившиеся девятки равны до байта на всём переходе')
  ok((await compareText(id, 72, '$29,99')).max <= 1, 'цена после перехода равна обычному тексту $29,99')

  section('Рост разрядов: прозрачность и непрерывная ширина')
  const growth = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const c = { ...source, counter: { ...source.counter, prefix: '', decimals: 0 }, props: { ...source.props, fontSize: { v: 100, keys: [] }, count: { v: 980, keys: [{ id: 'a', f: 0, v: 980, ease: { kind: 'fn', fn: 'outCubic' } }, { id: 'b', f: 45, v: 12500, ease: { kind: 'linear' } }] } } }
    const ctx = new OffscreenCanvas(2, 2).getContext('2d'), samples = []
    for (let i = 0; i <= 23; i++) {
      const p = T.textParams(c, 1.5 + i / 30, 30), layout = T.layoutText(ctx, c, p, 1, 'char')
      const u = layout.units.find(u => u.counter && u.text === '1')
      samples.push({ width: layout.boxW, opacity: u?.counter?.opacity ?? 1 })
    }
    return { min: Math.min(...samples.map(x => x.opacity)), max: Math.max(...samples.map(x => x.opacity)), monotone: samples.every((x, i) => !i || x.opacity >= samples[i - 1].opacity), jump: Math.max(...samples.slice(1).map((x, i) => Math.abs(x.width - samples[i].width))) }
  }, id)
  ok(growth.min === 0 && growth.max === 1 && growth.monotone && growth.jump <= 2, `новые знаки проявляются, ширина без скачков >2 пкс: ${JSON.stringify(growth)}`)

  section('Фиксированные разряды барабана и направление')
  const drum = await h.ev(async id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const c = { ...source, counter: { ...source.counter, mode: 'drum', prefix: '', decimals: 0, minDigits: 4 }, props: { ...source.props, fontSize: { v: 100, keys: [] }, countBlur: { v: 0, keys: [] }, count: { v: 0, keys: [{ id: 'a', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 'b', f: 300, v: 1000, ease: { kind: 'linear' } }] } } }
    const ctx = new OffscreenCanvas(2, 2).getContext('2d'), rows = [], ink = []
    for (let f = 0; f <= 300; f++) {
      const p = T.textParams(c, f / 30, 30), r = T.rasterText(c, p, 1), w = r.canvas.width, h = r.canvas.height
      const pixels = r.canvas.getContext('2d').getImageData(0, 0, w, h).data
      let lo = w, hi = -1
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (pixels[(y * w + x) * 4 + 3] > 0) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
      ink.push(hi - lo + 1)
    }
    for (let f = 1; f <= 30; f++) {
      const p = T.textParams(c, f / 30, 30), layout = T.layoutText(ctx, c, p, 1, 'char')
      rows.push({ width: layout.boxW, cells: layout.units.filter(u => u.counter?.digit).map(u => ({ x: u.x, p: u.counter.position })) })
    }
    return { ink: Math.max(...ink) - Math.min(...ink), width: Math.max(...rows.map(r => r.width)) - Math.min(...rows.map(r => r.width)), monotone: rows.every((r, i) => !i || r.cells.every((u, j) => u.p >= rows[i - 1].cells[j].p)), slots: rows.every(r => r.cells.every((u, j) => u.x === rows[0].cells[j].x)) }
  }, id)
  ok(drum.ink <= 1, `непустая область 0 → 1 000: разброс ${drum.ink} пкс при требовании ±1`)
  ok(drum.width <= 1 && drum.slots && drum.monotone, `30 кадров: ячейки не дрожат и барабан не разворачивается: ${JSON.stringify(drum)}`)

  const centres = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const c = { ...source, counter: { ...source.counter, mode: 'drum', decimals: 0, prefix: '', minDigits: 1 }, props: { ...source.props, fontSize: { v: 100, keys: [] }, countBlur: { v: 0, keys: [] }, countFade: { v: 0, keys: [] }, count: { v: 0, keys: [{ id: 'a', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 'b', f: 60, v: 1, ease: { kind: 'linear' } }] } } }
    const cv = new OffscreenCanvas(200, 240), ctx = cv.getContext('2d'), ys = []
    for (let f = 1; f <= 30; f++) {
      const p = T.textParams(c, f / 30, 30), layout = T.layoutText(ctx, c, p, 1, 'char'), u = layout.units[0]
      ctx.clearRect(0, 0, 200, 240); ctx.save(); ctx.translate(100, 120); ctx.fillStyle = '#fff'; T.drawCounterUnit(ctx, u, p, 1); ctx.restore()
      const data = ctx.getImageData(0, 0, 200, 240).data
      let sum = 0, ysum = 0
      // Левый штрих нуля не пересекается с узкой единицей: его центр отслеживает один и тот же глиф.
      for (let y = 0; y < 240; y++) for (let x = 100 - u.width / 2 + 5 | 0; x < 100 - u.width / 2 + 12; x++) { const a = data[(y * 200 + x) * 4 + 3]; sum += a; ysum += y * a }
      if (sum > 0) ys.push(ysum / sum)
    }
    return { samples: ys.length, monotone: ys.every((y, i) => !i || y <= ys[i - 1] + 0.1), distance: ys[0] - ys.at(-1) }
  }, id)
  ok(centres.samples === 30 && centres.monotone && centres.distance > 10, `центр массы одного глифа движется вверх на 30 кадрах: ${JSON.stringify(centres)}`)

  const interrupted = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const keys = [980, 12500, 9990].map((v, i) => ({ id: `q${i}`, f: i * 6, v, ease: { kind: 'fn', fn: 'outCubic' } }))
    const c = { ...source, counter: { ...source.counter, decimals: 0, prefix: '' }, props: { ...source.props, count: { v: 980, keys } } }
    const ctx = new OffscreenCanvas(2, 2).getContext('2d'), p = T.textParams(c, 12 / 30, 30)
    const a = T.layoutText(ctx, c, { ...p, counter: window.__counter.counterAt(c, 12 / 30, 30, 1) }, 1, 'char')
    const b = T.layoutText(ctx, c, p, 1, 'char')
    return { width: Math.abs(a.boxW - b.boxW), positions: a.units.every(u => {
      const hit = b.units.find(v => v.counter.id === u.counter.id)
      return hit && Math.abs(hit.x - u.x) < 1e-5 && Math.abs(hit.counter.position - u.counter.position) < 1e-5 && Math.abs(hit.counter.opacity - u.counter.opacity) < 1e-5
    }) }
  }, id)
  ok(interrupted.width < 1e-5 && interrupted.positions, 'частое событие подхватывает позиции, ширину и прозрачность незаконченного перехода')

  section('Совместимость, повтор и сохранение')
  const revive = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), T = window.N1
    const old = { ...c }; delete old.counter
    return T.reviveClip(c, s.project).counter?.mode === 'flow' && T.reviveClip(old, s.project).counter === null
  }, id)
  ok(revive, 'новый счётчик восстанавливается, старый проект остаётся обычным текстом')

  await h.reset([640, 360])
  id = await h.ev(async () => {
    const S = window.__editor, P = S.getState().project, { makeAnim } = await import('/src/lib/enterExit.ts')
    const c = window.__project.newTextClip(P, 0, { duration: 1, fontFamily: 'Montserrat', fontWeight: 600, uppercase: false, counter: { ...window.__counter.COUNTER_DEFAULTS, mode: 'flow' }, enter: makeAnim('text-rise', 6) }, { fontSize: 62, position: [320, 180, 0], rotation: [8, -12, 0], strokeWidth: 2, countTime: 0.5 })
    c.props.count.keys = [{ id: 'q0', f: 0, v: 980, ease: { kind: 'fn', fn: 'outCubic' } }, { id: 'q1', f: 1, v: 12500, ease: { kind: 'linear' } }]
    c.strokePaint.on = true
    S.setState({ clips: [c], selection: [c.id] })
    window.__groups.groupSelection(); window.__groups.attachToNewNull([c.id]); S.getState().setSelection([c.id])
    ;(await import('/src/lib/paintActions.ts')).setPaintMode(c.id, 'fill', 'linear')
    return c.id
  })
  await h.snap('combined', 8)
  ok((await h.stats('combined')).lit > 0.01, 'папка, Null, 3D, градиент, обводка и появление: цифры видны')
  await h.snap('before-cut', 12); await h.ev(id => window.__cuts.splitClip(id, 0.3), id); await h.snap('after-cut', 12)
  await h.same('before-cut', 'after-cut', 'разрез сохраняет текущий переход')
  const exported = await h.ev(async () => {
    const s = window.__editor.getState(), { blob } = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    const v = document.createElement('video'), url = URL.createObjectURL(blob)
    v.muted = true; v.src = url
    await new Promise((resolve, reject) => { v.onloadedmetadata = resolve; v.onerror = reject })
    v.currentTime = 0.401; await new Promise(resolve => { v.onseeked = resolve })
    const canvas = new OffscreenCanvas(640, 360), ctx = canvas.getContext('2d')
    ctx.drawImage(v, 0, 0)
    const a = ctx.getImageData(0, 0, 640, 360).data, b = (await window.__frame.framePixels(12)).data
    let mse = 0, lit = 0
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) for (let k = 0; k < 3; k++) {
      const z = a[(y * 640 + x) * 4 + k], d = z - b[((359 - y) * 640 + x) * 4 + k]
      lit += z > 10; mse += d * d
    }
    v.removeAttribute('src'); URL.revokeObjectURL(url)
    return { bytes: blob.size, lit, psnr: 10 * Math.log10(255 * 255 / (mse / (640 * 360 * 3))) }
  })
  ok(exported.lit > 1000 && exported.bytes > 3000 && exported.psnr > 35, `MP4 с видимыми цифрами совпадает с превью: ${JSON.stringify(exported)}`)
  await h.stable(20); await h.reloadKeeps(20)
})
