// Миниатюры пресетов эффекта плитками: node scripts/build-fx-thumbs.mjs <тип> [кадр, по умолчанию 15]. Общая сцена — фото e2e/fixtures/photo.jpg во весь кадр 1920×1080,
// эффект в настоящем размере, миниатюра — средний квадрат 112×112. Запускать с dev-сервером на :5174.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { open, importFile, hookPng, FIX, OUT } from '../e2e/lib.mjs'

const type = process.argv[2]
// Эффект с ходом во времени снимают на своём кадре: у «Цветной волны» на 15-м кольцо уже ушло за край миниатюры
const frameNo = Number(process.argv[3] ?? 15)
if (!type) throw new Error('Тип эффекта: node scripts/build-fx-thumbs.mjs ripple')
const dest = path.resolve('public/fx-presets', type)
fs.mkdirSync(dest, { recursive: true })
const app = await open({ viewport: { width: 1024, height: 900 } })
try {
  const { page } = app
  await page.evaluate(() => {
    const s = window.__editor
    s.setState({ clips: [], subjects: [], selection: [], playing: false })
    s.getState().setProject({ width: 1920, height: 1080, quality: 1, fps: 30, background: '#0D0D12', motionBlur: false })
  })
  // Фоны снимаем на их собственном слое: через прозрачные участки должна быть видна тёмная основа.
  const background = await page.evaluate(type => window.__background.addBackground(type), type)
  if (!background) await importFile(page, path.join(FIX, 'photo.jpg'), 1)
  const ids = await page.evaluate(({ type, background }) => {
    const S = window.__editor, c = S.getState().clips[0]
    if (background) return { id: c.id, fx: c.effects[0].id }
    window.__keys.writeProp(c.id, 'position', [960, 540, 0])
    S.getState().updateClip(c.id, { duration: 2 })
    return { id: c.id, fx: window.__effects.addEffect(c.id, type) }
  }, { type, background })
  const presets = await page.evaluate((type) => window.__fx.EFFECTS.find((e) => e.type === type).presets.map((p) => ({ id: p.id, label: p.label })), type)
  for (const [index, preset] of presets.entries()) {
    await page.evaluate(({ ids, index }) => {
      window.__effects.applyFxPreset(ids.id, ids.fx, index)
    }, { ids, index })
    const frame = path.join(OUT, `fx-thumb-${type}-${preset.id}.png`)
    await hookPng(page, frameNo, frame)
    // Системный ffmpeg бывает без libwebp: он уменьшает PNG, WebP кодирует сам Chrome
    const scaled = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', frame, '-vf', 'crop=1080:1080,scale=112:112:flags=lanczos', '-f', 'image2pipe', '-c:v', 'png', '-'])
    const webp = await page.evaluate(async (b64) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(112, 112)
      canvas.getContext('2d').drawImage(bitmap, 0, 0); bitmap.close()
      return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer()))
    }, scaled.toString('base64'))
    fs.writeFileSync(path.join(dest, `${preset.id}.webp`), Buffer.from(webp))
    console.log(`✓ ${preset.label}`)
  }
} finally {
  await app.close()
}
