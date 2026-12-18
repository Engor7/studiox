// Текст «От руки»: перо выводит буквы росчерками. Порядок письма, готовый текст до байта равен обычному, повтор кадра,
// экспорт против превью, стирание, свежие чернила, обводка; библиотека и поля карточки мышью; команда для нейросети.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const { page, ev } = h
  const apply = (id, preset, edge = 'enter', frames) => ev(({ id, preset, edge, frames }) => window.__animations.applyAnimation(id, edge, preset, frames), { id, preset, edge, frames })
  const change = (id, patch, edge = 'enter') => ev(({ id, patch, edge }) => window.__animations.changeSelectedAnimation(id, edge, patch), { id, patch, edge })
  const text = async (t, font, values = {}, partial = {}) => {
    const id = await h.text(t, { textColor: [1, 1, 1, 1], position: [540, 675, 0], fontSize: 240, ...values }, { fontFamily: font, fontWeight: 400, uppercase: false, duration: 5, ...partial })
    await h.select(id); await h.wait(400)
    return id
  }
  /** По кадрам: сколько написано, правый и левый край, сколько пикселей пропало с прошлого кадра и сколько их вне готового текста. */
  const writing = (frames, done) => ev(async ({ frames, done }) => {
    const full = (await window.__frame.framePixels(done)).data.slice(), out = []
    let prev = null
    for (const f of frames) {
      const { data, W, H } = await window.__frame.framePixels(f)
      let area = 0, right = -1, left = W, lost = 0, alien = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, v = data[i]
        if (v > 127) { area++; if (x > right) right = x; if (x < left) left = x }
        if (prev && prev[i] - v > 40) lost++
        if (v - full[i] > 8) alien++
      }
      prev = data.slice()
      out.push({ f, area, right: right / W, left: left / W, lost, alien })
    }
    return out
  }, { frames, done })
  const exported = (frames) => ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp), orig = proto.render, got = new Map(), s = window.__editor.getState(), fps = s.project.fps
    proto.render = function (sc) {
      const r = orig.call(this, sc), f = Math.round(sc.time * fps)
      if (this !== window.__comp && frames.includes(f)) { const gl = this.gl, d = new Uint8Array(sc.W * sc.H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d); this.three.resetState(); got.set(f, d) }
      return r
    }
    try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise } finally { proto.render = orig }
    let diff = 0
    for (const f of frames) { const a = got.get(f), b = (await window.__frame.framePixels(f)).data; if (!a) return -1; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++ }
    return diff
  }, frames)

  section('Перо пишет слово')
  await h.reset()
  let id = await text('Привет', 'Caveat')
  await h.snap('plain', 60)
  await apply(id, 'text-hand')
  const n = (await h.clip(id)).enter.frames
  ok(n === 32, `длительность по длине слова: 6 букв — ${n} кадра (0,4 с + 0,11 с на букву)`)
  const frames = Array.from({ length: n + 1 }, (_, i) => i), w = await writing(frames, n + 5)
  ok(w[0].area < w[n].area * 0.02, `в первом кадре слова ещё нет: ${w[0].area} из ${w[n].area}`)
  ok(w.every((v) => v.lost === 0), `написанное не пропадает: наибольшая потеря ${Math.max(...w.map((v) => v.lost))} пикселей`)
  ok(w.every((v) => v.alien === 0), 'ни одного пикселя вне готовых букв')
  const speed = w.slice(1).map((v, i) => (v.area - w[i].area) / w[n].area)
  ok(Math.max(...speed) < 0.09, `чернила ложатся ровно, без скачков: за кадр не больше ${(Math.max(...speed) * 100).toFixed(1)}% слова`)
  const span = w[n].right - w[n].left, quarter = w[Math.round(n / 4)], half = w[Math.round(n / 2)]
  const reach = (v) => (v.right - w[n].left) / span
  ok(reach(quarter) > 0.1 && reach(quarter) < 0.45 && reach(half) > 0.35 && reach(half) < 0.7, `перо идёт слева направо: за четверть ${(reach(quarter) * 100).toFixed(0)}% ширины, за половину ${(reach(half) * 100).toFixed(0)}%`)
  await h.snap('done', n); await h.same('plain', 'done', 'дописанное слово равно обычному тексту')
  await h.stable(13, 'кадр письма повторяется после прыжка')
  await h.strip('v3-handwriting', [2, 6, 10, 14, 18, 22, 27, n], { columns: 4 })

  section('Порядок росчерков: крышечка «й» последняя')
  await h.reset()
  id = await text('й', 'Caveat', { fontSize: 700 }); await apply(id, 'text-hand', 'enter', 30)
  const bands = await ev(async () => {
    const rows = async (f) => { const { data, W, H } = await window.__frame.framePixels(f), r = new Array(H).fill(0); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 127) r[y]++; return r }
    const full = await rows(40), top = full.findIndex((v) => v > 0)
    let gap = top; while (full[gap] > 0) gap++
    const part = (r, a, b) => r.slice(a, b).reduce((s, v) => s + v, 0), out = []
    for (const f of [5, 10, 15, 20, 24, 27, 30]) { const r = await rows(f); out.push([part(r, 0, gap) / part(full, 0, gap), part(r, gap) / part(full, gap)]) }
    return out
  })
  ok(bands.every(([hat, body]) => hat === 0 || body > 0.98), `крышечка появляется только после буквы: ${bands.map(([a, b]) => `${(a * 100).toFixed(0)}/${(b * 100).toFixed(0)}`).join(' ')}`)
  ok(bands.at(-1)[0] > 0.98, 'к концу крышечка дописана')

  section('Все пресеты: рукописный и печатный шрифт')
  const list = ['text-hand', 'text-signature', 'text-hand-lines', 'text-hand-letters', 'text-wet-ink', 'text-neon-pen']
  for (const font of ['Marck Script', 'Inter']) {
    await h.reset()
    id = await text('Доброе\nутро, Юля!', font, { fontSize: 170 })
    await h.snap('plain', 100)
    for (const p of list) {
      await apply(id, p, 'enter', 45); await h.snap('end', 45)
      const d = await h.diff('plain', 'end')
      await h.snap('mid', 20); const m = await h.stats('mid'), full = await h.stats('plain')
      ok(d.count === 0 && m.lit > 0.05 * full.lit && m.lit < 1.6 * full.lit, `${font}, ${p}: на середине написана часть, в конце — обычный текст до байта${d.count ? ` (${d.count})` : ''}`)
    }
  }
  await apply(id, 'text-hand-lines', 'enter', 45)
  const halves = await ev(async () => { const { data, W, H } = await window.__frame.framePixels(8); let a = 0, b = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4] > 127) { if (y > H / 2) a++; else b++ } return [a, b] })
  ok(halves[0] > 200 && halves[1] > 200, `«Строки разом»: пишутся обе строки (${halves.join(' и ')} пикселей)`)

  section('Свежие чернила, обводка, исчезновение')
  await h.reset()
  id = await text('Чернила', 'Marck Script', { fontSize: 260 })
  await apply(id, 'text-wet-ink')
  const ink = await ev(async (f) => { const { data, W, H } = await window.__frame.framePixels(f), c = { blue: [0, 0], white: [0, 0] }; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (data[i + 2] < 200) continue; const k = data[i] < 110 ? 'blue' : data[i] > 230 ? 'white' : null; if (k) { c[k][0]++; c[k][1] += x } } return { blue: c.blue[0], white: c.white[0], blueX: c.blue[1] / c.blue[0], whiteX: c.white[1] / c.white[0] } }, 24)
  ok(ink.blue > 300 && ink.white > 300 && ink.blueX > ink.whiteX + 80, `у пера чернила синие, позади высохли: ${ink.blue} синих правее ${ink.white} белых на ${Math.round(ink.blueX - ink.whiteX)} px`)
  await h.strip('v3-handwriting-ink', [6, 14, 24, 34, 50], { columns: 5 })
  await h.reset()
  id = await text('Пока, друг', 'Caveat', { fontSize: 220, strokeWidth: 12, strokeColor: [0.9, 0.1, 0.3, 1] })
  await h.snap('plain', 70)
  await apply(id, 'text-hand'); await apply(id, 'text-hand', 'exit', 45)
  await h.snap('mid', 70); await h.same('plain', 'mid', 'между письмом и стиранием — обычный текст с обводкой')
  const side = (f) => ev(async (f) => { const { data, W, H } = await window.__frame.framePixels(f); let l = W, r = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4] > 127) { l = Math.min(l, x); r = Math.max(r, x) } return [l, r] }, f)
  const whole = await side(70), back = await side(128)
  ok(Math.abs(back[0] - whole[0]) < 3 && back[1] < whole[1] - 150, `исчезновение уходит обратным ходом пера: правый край ${whole[1]} → ${back[1]}, левый на месте`)
  await change(id, { text: { write: { rhythm: 0.5, wipe: true } } }, 'exit')
  const wiped = await side(128)
  ok(Math.abs(wiped[1] - whole[1]) < 3 && wiped[0] > whole[0] + 150, `«Стирать с начала»: левый край ${whole[0]} → ${wiped[0]}, правый на месте`)
  ok(await exported([6, 20, 70, 128]) === 0, 'экспорт равен превью до байта')
  await h.strip('v3-handwriting-exit', [8, 20, 40, 112, 128, 140], { columns: 3 })
  await h.reloadKeeps(128, 'перезагрузка сохраняет письмо и стирание')

  section('Библиотека и карточка мышью')
  await h.reset()
  id = await text('С любовью,\nЮля', 'Marck Script', { fontSize: 190 })
  await ev(() => window.__playback.seek(0.6))
  await page.locator('[data-side-tab="anim"]').click()
  const card = page.locator('[data-animation=enter]')
  await card.scrollIntoViewIfNeeded()
  await card.locator('[data-anim-library-open]').click()
  const tabs = await page.locator('[data-anim-category]').evaluateAll((els) => els.map((e) => ({ name: e.textContent, cut: e.scrollWidth > e.clientWidth + 1, tall: e.clientHeight })))
  ok(tabs.length === 10 && tabs.every((t) => !t.cut && t.tall === tabs[0].tall), `десять вкладок помещаются в одну строку: ${tabs.filter((t) => t.cut || t.tall !== tabs[0].tall).map((t) => t.name).join() || 'все'}`)
  await page.locator('[data-anim-category=hand]').click()
  const tiles = page.locator('[data-anim-library] [data-anim-preset]')
  ok(await tiles.count() === 6 && await page.locator('[data-anim-library] [data-anim-hand-thumb]').count() === 6, 'раздел «От руки»: шесть карточек с росчерками')
  await page.locator('[data-anim-library] [data-anim-preset=text-neon-pen]').hover(); await page.waitForTimeout(900)
  ok(await ev(() => window.__editor.getState().animPreview?.animation.preset) === 'text-neon-pen', 'наведение показывает письмо на холсте')
  await h.shot('v3-handwriting-library')
  await ev(() => window.__history.resetHistory())
  await page.locator('[data-anim-library] [data-anim-preset=text-wet-ink]').click(); await page.mouse.move(700, 80)
  let c = await h.clip(id)
  ok(c.enter.preset === 'text-wet-ink' && c.enter.frames > 45, `клик применяет «Свежие чернила», длина по тексту: ${(c.enter.frames / 30).toFixed(1)} с`)
  const field = async (name, value) => { const row = card.locator(`[data-pen-${name}]`); await row.locator('[data-numfield]').click(); await row.locator('input').fill(String(value)); await row.locator('input').press('Enter') }
  await field('rhythm', 80); await field('trail', 7)
  c = await h.clip(id)
  ok(Math.abs(c.enter.text.write.rhythm - 0.8) < 1e-9 && c.enter.text.write.trail === 7, `«Живость» и «След» меняются числами: ${JSON.stringify(c.enter.text.write)}`)
  ok(await card.locator('[data-pen-wipe]').count() === 0, 'у появления нет «Стирать с начала»')
  await card.locator('[data-pen-settings]').scrollIntoViewIfNeeded()
  await h.shot('v3-handwriting-card')
  await ev(() => document.activeElement?.blur())
  for (let i = 0; i < 3; i++) await page.keyboard.press('Meta+KeyZ')
  ok(!(await h.clip(id)).enter, 'три шага отмены возвращают текст без анимации')

  section('Команда для нейросети')
  const cmd = await ev(async (id) => {
    const run = window.__commands.runCommand, get = () => window.__editor.getState().clips.find((c) => c.id === id), fail = async (a) => { try { await run('clip_animate', { id, ...a }); return '' } catch (e) { return String(e.message ?? e) } }
    await run('clip_animate', { id, edge: 'enter', preset: 'text-hand' })
    const auto = get().enter.frames
    await run('clip_animate', { id, edge: 'exit', preset: 'text-neon-pen', duration: 1, text: { write: { trail: 9, wipe: true } } })
    const exit = get().exit
    const rise = await fail({ edge: 'enter', preset: 'text-rise', text: { write: { rhythm: 1 } } }), wipe = await fail({ edge: 'enter', preset: 'text-hand', text: { write: { wipe: true } } })
    const cat = await run('catalog', { what: 'animations' })
    return { auto, write: exit.text.write, frames: exit.frames, rise, wipe, found: cat.some((x) => x.id === 'text-hand' && x.only === 'text') }
  }, id)
  ok(cmd.auto === 52, `без duration длина по тексту, 12 знаков: ${cmd.auto} кадра`)
  ok(cmd.frames === 30 && cmd.write.rhythm === 0.4 && cmd.write.trail === 9 && cmd.write.wipe === true, `write дополняет пресет: ${JSON.stringify(cmd.write)}`)
  ok(/От руки/.test(cmd.rise) && /исчезновения/.test(cmd.wipe) && cmd.found, 'неподходящие настройки отклоняются понятно, пресет есть в каталоге')
})
