/// Цельный силуэт куба в миниатюрах: углы и рёбра без просветов на разных ракурсах и в обеих темах.
import path from 'node:path'
import fs from 'node:fs'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

const cubeFile = path.join(FIX, 'models/cube6.glb')
if (!fs.existsSync(cubeFile)) await import('../scripts/make-test-model.mjs')

await smoke(async h => {
  const { page } = h
  await h.reset([640, 480])
  await h.media(cubeFile)
  await page.locator('[data-side-tab="anim"]').click()
  const card = page.locator('[data-animation="enter"]')
  const quick = card.locator('[data-anim-preset="model-rise"]')
  await quick.hover()
  await h.wait(150)
  ok(await h.ev(() => window.__editor.getState().animPreview?.animation.preset === 'model-rise'), 'миниатюра запускает предпросмотр настоящей мышью')
  await page.mouse.move(900, 80)

  /** Силуэт задаёт геометрию, а снимок независимо проверяет, что вся его внутренняя область заполнена. */
  const inspect = tile => tile.evaluate(button => {
    const svg = button.querySelector('[data-anim-model-thumb] svg'), matrix = svg.getScreenCTM()
    const points = Array.from(svg.querySelector('[data-model-silhouette]').points, p => p.matrixTransform(matrix))
    const rect = button.getBoundingClientRect(), ctx = new OffscreenCanvas(1, 1).getContext('2d')
    const rgb = css => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3) }
    const background = rgb(getComputedStyle(button).backgroundColor)
    const alpha = Number(svg.querySelector('[data-model-solid]').getAttribute('opacity'))
    const contrast = alpha * Math.min(...Array.from(svg.querySelectorAll('[data-anim-model-face]'), face => Math.max(...rgb(getComputedStyle(face).fill).map((v, i) => Math.abs(v - background[i])))))
    return { points: points.map(p => ({ x: p.x - rect.x, y: p.y - rect.y })), background, contrast, width: rect.width }
  })
  const holes = (png, geometry) => h.ev(async ({ png, geometry }) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0)), bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
    const sorted = geometry.points.sort((a, b) => a.x - b.x || a.y - b.y), lo = [], hi = []
    for (const p of sorted) { while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), p) <= 0) lo.pop(); lo.push(p) }
    for (const p of [...sorted].reverse()) { while (hi.length > 1 && cross(hi.at(-2), hi.at(-1), p) <= 0) hi.pop(); hi.push(p) }
    const hull = [...lo.slice(0, -1), ...hi.slice(0, -1)]
    const scale = canvas.width / geometry.width
    let missing = 0, inside = 0
    const samples = []
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const p = { x: (x + 0.5) / scale, y: (y + 0.5) / scale }
      // Один физический пиксель внутрь силуэта: отбрасываем только сглаживание внешней границы, внутренние стыки остаются.
      if (!hull.every((a, i) => { const b = hull[(i + 1) % hull.length]; return cross(a, b, p) / Math.hypot(b.x - a.x, b.y - a.y) >= 1 / scale })) continue
      inside++
      const at = (y * canvas.width + x) * 4
      // Даже самая тёмная грань закрытого куба имеет эту контрастность; меньшая — фон просвечивает через стык.
      // ±1 уровень оставлен только для округления цвета в композиторе Chrome.
      if (Math.max(...geometry.background.map((v, i) => Math.abs(pixels[at + i] - v))) < geometry.contrast - 1) {
        missing++
        if (samples.length < 2) samples.push({ p, rgb: Array.from(pixels.slice(at, at + 3)), expected: geometry.contrast, background: geometry.background, margin: Math.min(...hull.map((a, i) => { const b = hull[(i + 1) % hull.length]; return cross(a, b, p) / Math.hypot(b.x - a.x, b.y - a.y) })) * scale })
      }
    }
    bitmap.close()
    return { missing, inside, ...(missing ? { samples } : {}) }
  }, { png: png.toString('base64'), geometry })

  const angles = [[0, 0, 0], [25, 45, 0], [-35, 75, 12], [50, 130, -20], [90, 180, 0], [140, 230, 15], [210, 280, -30], [300, 330, 25]]
  for (const theme of ['dark', 'light']) {
    section(`Углы и рёбра: ${theme}`)
    await h.ev(async theme => (await import('/src/lib/theme.ts')).setTheme(theme), theme)
    await h.wait(180)
    const tiles = []
    for (const large of [false, true]) {
      if (large) await card.locator('[data-anim-library-open]').click()
      const tile = large ? page.locator('[data-anim-library] [data-anim-preset="model-fade"]') : quick
      const bad = [], counts = []
      for (const opacity of [1, 0.5]) for (const [x, y, z] of angles) {
        await tile.evaluate(async (button, { x, y, z, opacity }) => {
          const { drawModelCube } = await import('/src/components/props/ModelCube.tsx'), { ANIM_NEUTRAL } = await import('/src/lib/enterExit.ts')
          drawModelCube(button.querySelector('[data-anim-model-thumb] svg'), { ...ANIM_NEUTRAL, rotateX: x, rotateY: y, rotate: z, opacity })
        }, { x, y, z, opacity })
        const geometry = await inspect(tile), box = await tile.boundingBox()
        // У element.screenshot дробная обрезка сдвигает физические пиксели относительно DOM-проекции.
        // Целый clip сохраняет регистрацию геометрии и снимка без расширения допуска у границ.
        const clip = { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.x + box.width) - Math.floor(box.x), height: Math.ceil(box.y + box.height) - Math.floor(box.y) }
        geometry.points = geometry.points.map(p => ({ x: p.x + box.x - clip.x, y: p.y + box.y - clip.y }))
        geometry.width = clip.width
        const png = await page.screenshot({ clip })
        const result = await holes(png, geometry)
        if (result.missing) bad.push({ angle: [x, y, z], opacity, ...result })
        counts.push(result.inside)
        if (large) tiles.push({ png: png.toString('base64'), label: `${x}° / ${y}° / ${z}° · ${opacity * 100}%` })
      }
      ok(counts.every(n => n >= 100) && !bad.length, `${large ? 'Библиотека' : 'Быстрые'}: 8 ракурсов, 100% и 50% — без просветов внутри куба: ${JSON.stringify(bad)}`)
      if (large) {
        await h.shot(`v3-model-thumbs-${theme}-panel`)
        await page.keyboard.press('Escape')
        await page.mouse.move(900, 80)
      }
    }
    await writeStrip(page, path.join(OUT, `v3-model-thumbs-${theme}.png`), tiles, { cols: 4, width: 180 })
  }
})
