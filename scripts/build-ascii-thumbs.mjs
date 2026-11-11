// Статичные миниатюры на общей сцене. Запускать с dev-сервером на :5174.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { open, importFile, hookPng, OUT } from '../e2e/lib.mjs'

const dest = path.resolve('public/ascii-presets')
fs.mkdirSync(dest, { recursive: true })
const app = await open({ viewport: { width: 1024, height: 900 } })
try {
  const { page } = app
  await page.evaluate(() => {
    const s = window.__editor
    s.setState({ clips: [], subjects: [], selection: [], playing: false })
    s.getState().setProject({ width: 256, height: 256, quality: 1, fps: 30, background: '#0D0D12', motionBlur: false })
  })
  const png = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(256, 256), c = canvas.getContext('2d')
    c.fillStyle = '#131022'; c.fillRect(0, 0, 256, 256)
    const body = c.createLinearGradient(80, 0, 160, 0)
    body.addColorStop(0, '#f3d9ff'); body.addColorStop(0.4, '#b672ff'); body.addColorStop(1, '#461386')
    c.fillStyle = body
    c.beginPath(); c.moveTo(128, 22); c.bezierCurveTo(94, 60, 93, 106, 99, 143)
    c.lineTo(72, 176); c.lineTo(105, 161); c.lineTo(151, 161); c.lineTo(184, 176)
    c.lineTo(157, 143); c.bezierCurveTo(163, 106, 162, 60, 128, 22); c.fill()
    c.fillStyle = '#f1ddff'; c.beginPath(); c.moveTo(107, 134); c.lineTo(88, 171); c.lineTo(112, 152); c.fill()
    c.beginPath(); c.moveTo(149, 134); c.lineTo(168, 171); c.lineTo(144, 152); c.fill()
    c.fillStyle = '#201030'; c.beginPath(); c.ellipse(134, 91, 12, 20, -0.15, 0, Math.PI * 2); c.fill()
    const flame = c.createLinearGradient(0, 167, 0, 240)
    flame.addColorStop(0, '#fff9e8'); flame.addColorStop(0.35, '#ff9c68'); flame.addColorStop(1, '#210900')
    c.fillStyle = flame; c.beginPath(); c.moveTo(110, 167); c.lineTo(146, 167); c.quadraticCurveTo(148, 209, 128, 240)
    c.quadraticCurveTo(108, 209, 110, 167); c.fill()
    return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()))
  })
  const source = path.join(OUT, 'ascii-thumb-source.png')
  fs.writeFileSync(source, Buffer.from(png))
  await importFile(page, source, 1)
  const ids = await page.evaluate(() => {
    const id = window.__editor.getState().clips[0].id
    return { id, fx: window.__effects.addEffect(id, 'ascii') }
  })
  const presets = await page.evaluate(async () => (await import('/src/render/effects/ascii/presets.ts')).ASCII_PRESETS.map(p => ({ id: p.id, label: p.label })))
  for (const [index, preset] of presets.entries()) {
    await page.evaluate(async ({ ids, index }) => {
      const { applyAsciiPreset } = await import('/src/lib/asciiPresets.ts')
      applyAsciiPreset(ids.id, ids.fx, index)
    }, { ids, index })
    const frame = path.join(OUT, `ascii-thumb-${preset.id}.png`)
    await hookPng(page, 30, frame)
    // Системный ffmpeg бывает без libwebp: он уменьшает PNG, WebP кодирует сам Chrome.
    const scaled = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', frame, '-vf', 'scale=112:112:flags=lanczos', '-f', 'image2pipe', '-c:v', 'png', '-'])
    const webp = await page.evaluate(async b64 => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'image/png' }))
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
