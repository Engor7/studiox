/// N1: сценарии через карточку, настоящий растр разрядов, переходы потока по отрезкам ключей и совпадение с обычным текстом.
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
  const prop = (path, value) => number(`:is(aside, [data-effects-panel]) [data-prop="${path}"]`, value)
  const seek = async frame => {
    const input = page.locator('input[title^="Перейти к моменту"]')
    await input.fill(`${frame}к`); await input.press('Enter')
  }
  const format = async () => {
    const button = page.locator('[data-counter] [data-disclosure="Формат числа"] > button')
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
  }
  const look = async name => {
    await page.locator('[data-counter-looks-open]').click()
    await page.locator('[data-counter-looks-group] button', { hasText: ['flow', 'slide', 'wave', 'cube', 'flip', 'blur', 'pop', 'scramble'].includes(name) ? 'Сразу к цели' : 'Все числа' }).click()
    await page.locator(`[data-counter-look="${name}"]`).click()
  }
  const enable = async () => (async () => { await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click())); await page.getByText('Счётчик', { exact: true }).last().click() })()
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
  await page.locator('[data-counter-text]').fill('1 000 000 подписчиков')
  await look('drum')
  c = await h.clip(id)
  ok(c.counter.suffix === ' подписчиков' && c.counter.prefix === '', `текст вокруг числа стал подписью после числа: «${c.counter.suffix}»`)
  ok(await h.ev(id => window.__counter.counterSettings(window.__editor.getState().clips.find(c => c.id === id)).minDigits, id) === 7 && c.props.count.keys.at(-1).f === 90 && c.props.count.keys.at(-1).v === 1000000, 'барабан резервирует семь разрядов, длительность задаёт расстояние между ключами')
  await h.strip('v3-n1-drum', [0, 12, 24, 36, 48, 60, 72, 81, 85, 88, 90, 99])
  const initial = await compareText(id, 0, '0 000 000 подписчиков')
  ok(initial.max <= 1, 'первый кадр барабана резкий и равен обычному тексту')
  for (const mode of ['drum', 'flow']) {
    await look(mode)
    const diff = await compareText(id, mode === 'flow' ? 120 : 90, '1 000 000 подписчиков')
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
  await look('flow')
  await seek(90); await prop('count', 9990)
  c = await h.clip(id)
  ok(JSON.stringify(c.props.count.keys.map(k => [k.f, k.v])) === JSON.stringify([[0, 980], [45, 12500], [90, 9990]]), 'три события числа созданы полями карточки и обычным вводом ключа')
  await page.locator('[data-counter-ease]').selectOption({ label: 'Пружина' })
  const spring = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id)
    return { kind: c.props.count.keys[0].ease.fn, moving: Array.from({ length: 44 }, (_, n) => window.__counter.counterAt(c, (46 + n) / 30, 30).moving).every(Boolean) }
  }, id)
  ok(spring.kind === 'outElastic' && spring.moving, 'пружина: движение идёт на всём отрезке, даже где кривая пересекает цель')
  await h.undo()
  await h.strip('v3-n1-flow', [0, 3, 6, 9, 12, 18, 24, 45, 48, 51, 54, 57, 63, 69, 78, 90])
  const span = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), at = f => window.__counter.counterAt(c, f / 30, 30)
    const ease = u => 1 - (1 - u) ** 3
    return { moving: [...Array(91).keys()].filter(f => at(f).moving), progress: Math.max(...[...Array(44).keys()].map(n => Math.abs(at(46 + n).progress - ease((1 + n) / 45)))) }
  }, id)
  ok(span.moving.length === 88 && span.moving[0] === 1 && span.moving.at(-1) === 89 && !span.moving.includes(45), `переход занимает весь отрезок между ключами, кадры 1–44 и 46–89: ${span.moving.length}`)
  ok(span.progress < 1e-6, `доля перехода идёт по кривой ключа: ${span.progress}`)
  await h.snap('hold-a', 90); await h.snap('hold-b', 140); await h.same('hold-a', 'hold-b', 'после последнего ключа число стоит')

  await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
    s.updateClip(id, { props: { ...c.props, count: { ...c.props.count, keys: c.props.count.keys.map((k, i) => i === 1 ? { ...k, f: 1 } : k) } } })
  }, id)
  const beforeCompression = (await h.clip(id)).props.count.keys
  await field('duration', 0.01)
  const compressed = (await h.clip(id)).props.count.keys
  await h.undo()
  ok(JSON.stringify(compressed.map(k => k.f)) === '[0,1,2]' && compressed.every((k, i) => k.id === beforeCompression[i].id && k.v === beforeCompression[i].v) && JSON.stringify((await h.clip(id)).props.count.keys) === JSON.stringify(beforeCompression), 'сжатие трёх событий сохраняет их порядок, значения, id и отменяется одним шагом')

  section('Цена: неизменившиеся ячейки и точность покоя')
  await h.reset([1200, 440])
  id = await text(110)
  await page.locator('[data-counter-text]').fill('$29,99')
  c = await h.clip(id)
  ok(c.counter.prefix === '$' && c.counter.decimals === 2 && c.props.count.keys.at(-1).v === 29.99, 'текст «$29,99»: знак перед числом, два знака после запятой, «До» 29,99')
  await field('from', '49,99'); await field('duration', 1.5)
  await look('flow')
  await seek(10); await h.shot('v3-n1-panel')
  const unchanged = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N1, rows = []
    for (let f = 1; f < 45; f++) {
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

  section('Рост и уменьшение: проявление и непрерывная раскладка по кривой')
  const morph = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const values = [980, 12500, 9990], strings = ['980', '12 500', '9 990']
    const c = { ...source, counter: { ...source.counter, prefix: '', decimals: 0 }, props: { ...source.props, fontSize: { v: 100, keys: [] }, count: { v: 980, keys: values.map((v, i) => ({ id: `a${i}`, f: i * 45, v, ease: { kind: 'fn', fn: 'outCubic' } })) } } }
    const ctx = new OffscreenCanvas(2, 2).getContext('2d'), result = []
    for (let event = 1; event <= 2; event++) {
      const p0 = T.textParams(c, event * 1.5, 30)
      const ordinary = i => T.layoutText(ctx, { ...c, counter: null, text: strings[i] }, { ...p0, counter: undefined }, 1, 'char')
      const old = ordinary(event - 1), next = ordinary(event)
      const tokens = i => window.__counter.counterTokens(values[i], c.counter).filter(t => t.text.trim())
      const oldMap = new Map(tokens(event - 1).map((t, i) => [t.id, old.units[i]])), newMap = new Map(tokens(event).map((t, i) => [t.id, next.units[i]]))
      let widthError = 0, cellError = 0, fade = [], widths = []
      for (let n = 0; n <= 45; n++) {
        const p = T.textParams(c, (event - 1) * 1.5 + n / 30, 30), layout = T.layoutText(ctx, c, p, 1, 'char')
        const u = n / 45, ease = 1 - (1 - u) ** 3
        const expectedWidth = old.boxW + (next.boxW - old.boxW) * ease
        widthError = Math.max(widthError, Math.abs(layout.boxW - expectedWidth))
        const current = p.counter.moving ? new Map(layout.units.map(u => [u.counter.id, u])) : n ? newMap : oldMap
        for (const [id, a] of oldMap) {
          const b = newMap.get(id), now = current.get(id)
          if (b) cellError = Math.max(cellError, now ? Math.abs(now.x - (a.x + (b.x - a.x) * ease)) : Infinity)
        }
        const leading = current.get('d4')
        fade.push(leading ? leading.counter?.opacity ?? 1 : 0)
        widths.push(layout.boxW)
      }
      result.push({ widthError, cellError, start: fade[0], end: fade.at(-1), fade: fade.every((v, i) => !i || (event === 1 ? v >= fade[i - 1] : v <= fade[i - 1])), width: widths.every((v, i) => !i || (event === 1 ? v >= widths[i - 1] : v <= widths[i - 1])) })
    }
    return result
  }, id)
  ok(morph.every(m => m.widthError <= 0.5 && m.cellError <= 0.5 && m.width), `ширина и ячейки обоих переходов совпадают с кривой обычных строк ±0,5 пкс: ${JSON.stringify(morph)}`)
  ok(morph[0].start === 0 && morph[0].end === 1 && morph[1].start === 1 && morph[1].end === 0 && morph.every(m => m.fade), 'новый старший разряд плавно проявляется, удаляемый затухает')

  section('Фиксированные разряды барабана и направление')
  const drum = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const c = { ...source, counter: { ...source.counter, mode: 'drum', prefix: '', decimals: 0, minDigits: 4 }, props: { ...source.props, fontSize: { v: 100, keys: [] }, countBlur: { v: 0, keys: [] }, count: { v: 0, keys: [{ id: 'a', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 'b', f: 300, v: 1000, ease: { kind: 'linear' } }] } } }
    const ctx = new OffscreenCanvas(2, 2).getContext('2d'), rows = []
    const base = T.layoutText(ctx, { ...c, counter: null, text: '0 000' }, { ...T.textParams(c, 0, 30), counter: undefined }, 1, 'char')
    const grid = base.units.filter(u => /\d/.test(u.text))
    let widthError = 0, cellError = 0
    for (let f = 0; f <= 300; f++) {
      const p = T.textParams(c, f / 30, 30), layout = T.layoutText(ctx, c, p, 1, 'char'), cells = layout.units.filter(u => /\d/.test(u.text))
      widthError = Math.max(widthError, Math.abs(layout.boxW - base.boxW))
      cellError = Math.max(cellError, cells.length !== grid.length ? Infinity : Math.max(...cells.map((u, i) => Math.abs(u.x - grid[i].x))))
      if (f > 0 && f <= 30) rows.push(cells.map(u => u.counter.position))
    }
    const longer = { ...c, counter: { ...c.counter, minDigits: 1 }, props: { ...c.props, count: { ...c.props.count, keys: [...c.props.count.keys, { id: 'more', f: 360, v: 1000000, ease: { kind: 'linear' } }] } } }
    const reserved = [0, 300, 360].map(f => T.layoutText(ctx, longer, T.textParams(longer, f / 30, 30), 1, 'char').boxW)
    return { widthError, cellError, monotone: rows.every((r, i) => !i || r.every((v, j) => v >= rows[i - 1][j])), reserved: Math.max(...reserved) - Math.min(...reserved) }
  }, id)
  ok(drum.widthError <= 0.5 && drum.cellError <= 0.5 && drum.reserved <= 0.5, `все 301 кадр, включая остановку: фиксированная сетка и запас под дополнительный ключ: ${JSON.stringify(drum)}`)
  ok(drum.monotone, 'на 30 кадрах непрерывные позиции разрядов барабана не разворачиваются')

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

  const hold = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N1
    const keys = [[0, 980], [30, 980], [60, 12500]].map(([f, v], i) => ({ id: `q${i}`, f, v, ease: { kind: 'fn', fn: 'outCubic' } }))
    const c = { ...source, counter: { ...source.counter, mode: 'flow', decimals: 0, prefix: '' }, props: { ...source.props, count: { v: 980, keys } } }
    const ctx = new OffscreenCanvas(2, 2).getContext('2d'), at = f => window.__counter.counterAt(c, f / 30, 30)
    const box = f => T.layoutText(ctx, c, T.textParams(c, f / 30, 30), 1, 'char').boxW
    return { still: [...Array(31).keys()].every(f => !at(f).moving && at(f).text === '980'), width: Math.abs(box(0) - box(30)), moving: at(31).moving && at(59).moving && !at(60).moving }
  }, id)
  ok(hold.still && hold.width < 1e-6 && hold.moving, 'два одинаковых ключа — пауза: число стоит, следующий переход идёт свой отрезок')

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
    const c = window.__project.newTextClip(P, 0, { duration: 1, fontFamily: 'Montserrat', fontWeight: 600, uppercase: false, counter: { ...window.__counter.COUNTER_DEFAULTS, mode: 'flow' }, enter: makeAnim('text-rise', 6) }, { fontSize: 62, position: [320, 180, 0], rotation: [8, -12, 0], strokeWidth: 2 })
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
