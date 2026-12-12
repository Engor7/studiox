/// K2: настоящая лента, швы 4K и сценарии форм через панель.
import { smoke, ok, section } from './smoke.mjs'

async function photos(h, count = 10) {
  const original = await h.photo()
  const data = await h.ev(({ id, count }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return Array.from({ length: count }, (_, i) => {
      const r = 1.5, canvas = document.createElement('canvas')
      canvas.height = 480
      canvas.width = Math.round(480 * r)
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + (i % 5) * 0.1), sw = Math.min(image.width, sh * r)
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 11) / 10, (image.height - sh) * ((i * 3) % 5) / 4, sw, sh, 0, 0, canvas.width, canvas.height)
      // Номер в углу: на раскадровке видно порядок карточек
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(0, 0, 92, 72)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 54px sans-serif'
      ctx.fillText(String(i + 1), 12, 56)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, { id: original, count })
  await h.reset([1920, 1080])
  const ids = []
  for (const [i, b64] of data.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Фото ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
  }
  for (const id of ids) await h.ev(id => window.__editor.getState().updateClip(id, { start: 0, duration: 4 }), id)
  return ids
}

const geometry = (h, id, frame = 0) => h.ev(({ id, frame }) => {
  const s = window.__editor.getState(), g = s.clips.find(c => c.id === id), P = s.project, t = frame / P.fps, C = window.__carousel, T = window.__transform
  const p = C.carouselPlaces(s.clips, g, t, P.fps, P)
  return p.cards.map(c => {
    const r = c.ribbon
    const pts = r.points.map(v => v.map(x => x * c.scale))
    const edge = x => T.applyMat4(c.m, P.width / 2 + C.ribbonPoint(r, x * r.width / 2, 0)[0], P.height / 2 + C.ribbonPoint(r, x * r.width / 2, 0)[1], C.ribbonPoint(r, x * r.width / 2, 0)[2])
    const length = pts.slice(1).reduce((a, v, i) => a + Math.hypot(...v.map((x, k) => x - pts[i][k])), 0)
    return { id: c.clip.id, s: c.s, w: c.w, scale: c.scale, p: c.p, left: edge(-1), right: edge(1), error: Math.abs(length / c.w - 1), pts }
  })
}, { id, frame })

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__carousel?.ribbonPoint)
  const number = async (path, value, axis = 0) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
  }
  const form = async value => { await page.locator('[data-carousel-forms] select').selectOption(`${value}`); await h.wait(180) }
  const fit = async () => { await page.locator('[data-carousel-fit]').click(); await h.wait(180) }
  const seat = async () => page.locator('[data-carousel-seat]').getByText('Лентой', { exact: true }).click()
  const lengthCheck = async (id, title, frame = 0) => {
    const g = await geometry(h, id, frame), error = Math.max(...g.map(c => c.error))
    ok(error <= 0.005, `${title}: длина карточки по 49 точкам отличается от ширины на ${(error * 100).toFixed(4)}%`)
    return g
  }

  section('Reel Flux: 10 фото, лента с изгибом от движения')
  await h.reset([1920, 1080])
  const ids = await photos(h)
  await h.select(ids); await h.wait()
  await page.locator('[data-carousel-create]').click(); await h.wait()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  await seat(); await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 9)
  await page.locator('[data-carousel-flex] [role=switch]').click()
  await number('car.settle', 0.5)
  // Позицию анимирует монтажёр секундомером, значения вводит в панели.
  const pos = page.locator('aside [data-prop="car.pos"]').first()
  await pos.locator('button[title^="Включить анимацию"]').click()
  await h.ev(() => window.__playback.seek(1))
  await number('car.pos', 3)
  await fit()
  // Крупный вид участка длинной ленты, как на образце.
  const scale = (await h.clip(group)).props.scale.v[0]
  await number('scale', scale * 2.7 * 100)
  await h.strip('v3-k2-reel-motion', [0, 8, 16, 24, 30, 36, 42, 46, 60])
  await h.png('v3-k2-reel', 20)
  await lengthCheck(group, 'Прямая на ходу', 20)
  const settle = await h.ev(id => { const s = window.__editor.getState(), g = s.clips.find(c => c.id === id); return window.__carousel.flexAt(g, 1.5, 30) * window.__anim.numAt(g, 'car.flex', 1.5, 30) * window.__anim.vecAt(g, 'car.cell', 1.5, 30)[1] }, group)
  ok(Math.abs(settle) < 0.5, `через 0,5 с после остановки амплитуда ${settle.toFixed(4)} px`)
  await h.ev(() => window.__playback.seek(0))
  // Геометрия следующих форм без движения: это подготовка нового исходного состояния.
  await h.set(group, 'car.pos', 0)

  section('Кольцо, спираль, вогнутая лента и полоборота скрутки')
  await form('ring'); await seat(); await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 0)
  await page.locator('[data-carousel-close] [role=switch]').click(); await fit()
  const ring = await lengthCheck(group, 'Кольцо')
  const sorted = ring.toSorted((a, b) => a.s - b.s)
  const seam = Math.max(...sorted.map((c, i) => Math.hypot(...c.right.map((v, k) => v - sorted[(i + 1) % sorted.length].left[k]))))
  ok(seam <= 0.05, `все стыки сомкнутого кольца: ${seam.toFixed(6)} px`)
  await h.png('v3-k2-ring'); await h.strip('v3-k2-ring-motion', [0, 10, 20, 30])
  await h.select(ids[0]); await h.wait(200); await h.shot('v3-k2-card-frame'); await h.select(group)
  await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 9)
  await form('helix'); await fit(); await lengthCheck(group, 'Спираль'); await h.png('v3-k2-helix')
  await form('inside'); await fit(); await lengthCheck(group, 'Изнутри'); await h.png('v3-k2-inside')
  await form('lens'); await fit(); await lengthCheck(group, 'Линза'); await h.png('v3-k2-lens')
  await form('twist'); await number('car.twists', 0.5); await fit(); await lengthCheck(group, 'Скрутка'); await h.png('v3-k2-twist')
  await form('sCurve'); await fit(); await lengthCheck(group, 'S-изгиб'); await h.png('v3-k2-s')

  section('Своя S-линия, нарисованная пером')
  await h.select([])
  await page.locator('[data-line-button]').click({ button: 'right' }); await page.locator('[data-line-tool="pen"]').click()
  await h.drag([0.12, 0.7], [0.21, 0.7]); await h.drag([0.5, 0.5], [0.53, 0.22]); await h.drag([0.88, 0.3], [0.94, 0.3])
  await page.keyboard.press('Enter')
  const line = await h.ev(() => window.__editor.getState().selection[0])
  await h.select(group); await form('custom'); await page.locator('[data-carousel-line] select').selectOption(line)
  // Уменьшаем карточки, чтобы весь ряд поместился на нарисованной линии. Саму карусель оставляем в её мировых осях.
  await number('car.cell', 80, 1)
  await number('scale', 100)
  await number('position', 960, 0); await number('position', 540, 1); await number('position', 0, 2)
  await h.png('v3-k2-line'); await h.shot('v3-k2-panel')
  await lengthCheck(group, 'Своя линия')
  const distance = await h.ev(async ({ group, line }) => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === group), l = s.clips.find(c => c.id === line), P = s.project, T = window.__transform
    const path = l.path, m = T.worldMat4(s.clips, l, 0, 30, P), gm = T.worldMat4(s.clips, g, 0, 30, P)
    const truth = []
    for (let j = 0; j < path.points.length - 1; j++) {
      const a = path.points[j], b = path.points[j + 1]
      for (let i = 0; i <= 4096; i++) {
        const u = i / 4096, v = 1 - u
        const p = [0, 1].map(k => v ** 3 * a.p[k] + 3 * v * v * u * (a.p[k] + a.o[k]) + 3 * v * u * u * (b.p[k] + b.i[k]) + u ** 3 * b.p[k])
        truth.push(T.applyMat4(m, ...p, 0))
      }
    }
    return Math.max(...window.__carousel.carouselPlaces(s.clips, g, 0, 30, P).cards.map(c => {
      const p = T.applyMat4(gm, ...c.p)
      return Math.min(...truth.map(q => Math.hypot(...p.map((v, k) => v - q[k]))))
    }))
  }, { group, line })
  ok(distance <= 1, `центры карточек на нарисованной линии: ошибка ${distance.toFixed(4)} px`)
  await h.stable(10); await h.reloadKeeps(10)

  section('4K: стык одинаковых участков без тёмной линии MSAA')
  await h.reset([3840, 2160])
  const cards = []
  for (let i = 0; i < 12; i++) cards.push(await h.shape([0.35, 0.6, 0.8, 1], [600, 450]))
  await h.select(cards); await page.locator('[data-carousel-create]').click()
  const cylinder = await h.ev(() => window.__editor.getState().selection[0])
  await form('ring'); await seat(); await h.ev(v => { const s = window.__editor.getState(); window.__keys.writeProp(s.selection[0], 'car.gap', v) }, 0)
  await page.locator('[data-carousel-close] [role=switch]').click(); await fit()
  await h.snap('seam4k'); await h.png('v3-k2-seams-4k')
  const pixelError = await h.ev(id => {
    const s = window.__editor.getState(), P = s.project, T = window.__transform, C = window.__carousel, S = window.__space, g = s.clips.find(c => c.id === id)
    const p = C.carouselPlaces(s.clips, g, 0, 30, P), wm = T.worldMat4(s.clips, g, 0, 30, P), pose = S.framePose(P)
    const { data, W, H } = window.__snaps.seam4k
    const px = (x, y) => { const i = ((H - 1 - Math.round(y)) * W + Math.round(x)) * 4; return Array.from(data.slice(i, i + 3)) }
    let error = 0, count = 0, lit = 0
    for (const c of p.cards) {
      if (c.p[2] > 0 || Math.abs(c.axes[2][2]) < 0.3) continue
      for (const y of [-0.25, 0, 0.25]) {
        const r = c.ribbon, v = C.ribbonPoint(r, r.width / 2, c.h * y / c.scale)
        const w = T.applyMat4(wm, ...T.applyMat4(c.m, P.width / 2 + v[0], P.height / 2 + v[1], v[2]))
        // Внешний силуэт цилиндра — край поверхности, а не стык двух видимых карточек.
        const cm = T.mulMat4(wm, c.m), tang = T.applyDir(cm, ...r.points[48].map((x, k) => x - r.points[47][k])), bin = T.applyDir(cm, ...r.bins[48])
        const normal = [tang[1] * bin[2] - tang[2] * bin[1], tang[2] * bin[0] - tang[0] * bin[2], tang[0] * bin[1] - tang[1] * bin[0]], view = w.map((x, k) => pose.eye[k] - x)
        const facing = Math.abs(normal.reduce((a, x, k) => a + x * view[k], 0)) / (Math.hypot(...normal) * Math.hypot(...view))
        if (facing < 0.2) continue
        const q = S.toScreen(pose, w, P)
        for (let dx = -1; dx <= 1; dx++) {
          const a = px(q.x - 4, q.y), b = px(q.x + 4, q.y), v = px(q.x + dx, q.y)
          if (v[0] + v[1] + v[2] > 100) lit++
          error = Math.max(error, ...v.map((x, k) => Math.min(Math.abs(x - a[k]), Math.abs(x - b[k])))); count++
        }
      }
    }
    return { error, count, lit }
  }, cylinder)
  ok(pixelError.lit === pixelError.count && pixelError.count > 20 && pixelError.error <= 12, `4K: ${pixelError.count} пикселей стыков, отклонение от соседей ${pixelError.error} уровней`)
})
