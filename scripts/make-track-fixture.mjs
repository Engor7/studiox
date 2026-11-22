/// Проверочное видео трекинга (T1) с известной правдой: окно по фотографии e2e/fixtures/photo.jpg едет, приближается
/// и поворачивается по закону ниже. 4 с, 30 к/с, 1280×720. Размытие движения — среднее трёх подкадров 90 к/с вокруг
/// момента кадра (tmix), сверху шум. Второй файл — то же, но деталь 1 закрыта чёрным прямоугольником на кадрах 50–60.
/// Закон записан в t1-track.json: где обе детали на каждом кадре (непрерывные пиксели кадра: центр пикселя i — i + 0,5),
/// масштаб и поворот. Кадры рисует Chrome (canvas с точной матрицей), кодирует ffmpeg.
///   node scripts/make-track-fixture.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIX = path.join(ROOT, 'e2e/fixtures')
const TMP = path.resolve(ROOT, '../studioX-tmp/track-fixture')
const W = 1280, H = 720, FPS = 30, SUB = 3, FRAMES = 120
/** Опора фото (в центре кадра в начале) и две детали: камень слева и камень справа */
const A = [1150, 640]
const D = [[1003, 650], [1330, 742]]
const COVER = [50, 60]

const smooth = (x) => x * x * (3 - 2 * x)
/** Закон движения в момент u, с: сдвиг середины, масштаб, поворот в градусах */
function law(u) {
  const k = u / 4
  return {
    c: [W / 2 + 240 * smooth(k) - 30 * Math.sin(u * 1.7) + 5 * Math.sin(u * 13), H / 2 - 70 * k + 26 * Math.sin(u * 2.3) + 4 * Math.cos(u * 11)],
    s: 1.25 + 0.35 * smooth(k),
    r: 10 * smooth(k) + 1.5 * Math.sin(u * 3),
  }
}
const place = ({ c, s, r }, q) => {
  const a = r * Math.PI / 180, x = q[0] - A[0], y = q[1] - A[1]
  return [c[0] + s * (Math.cos(a) * x - Math.sin(a) * y), c[1] + s * (Math.sin(a) * x + Math.cos(a) * y)]
}

fs.rmSync(TMP, { recursive: true, force: true })
fs.mkdirSync(TMP, { recursive: true })
const photo = fs.readFileSync(path.join(FIX, 'photo.jpg')).toString('base64')
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
await page.setContent('<canvas></canvas>')
await page.evaluate(async (src) => {
  const img = new Image()
  img.src = `data:image/jpeg;base64,${src}`
  await img.decode()
  window.__img = img
}, photo)
const subs = FRAMES * SUB
for (let n = 0; n < subs; n++) {
  // Подкадр n — момент n / 90; кадр k = среднее подкадров 3k, 3k+1, 3k+2, середина — 3k+1
  const l = law(n / (FPS * SUB))
  const png = await page.evaluate(({ l, A, W, H }) => {
    const cv = document.querySelector('canvas')
    cv.width = W
    cv.height = H
    const ctx = cv.getContext('2d')
    ctx.fillStyle = '#404040'
    ctx.fillRect(0, 0, W, H)
    ctx.imageSmoothingQuality = 'high'
    const a = l.r * Math.PI / 180, cs = Math.cos(a) * l.s, sn = Math.sin(a) * l.s
    ctx.setTransform(cs, sn, -sn, cs, l.c[0] - (cs * A[0] - sn * A[1]), l.c[1] - (sn * A[0] + cs * A[1]))
    ctx.drawImage(window.__img, 0, 0)
    return cv.toDataURL('image/png').slice(22)
  }, { l, A, W, H })
  fs.writeFileSync(path.join(TMP, `s${String(n).padStart(4, '0')}.png`), Buffer.from(png, 'base64'))
}
await browser.close()

const frames = Array.from({ length: FRAMES }, (_, k) => {
  const l = law((k * SUB + 1) / (FPS * SUB))
  return { p: D.map((q) => place(l, q)), s: l.s, r: l.r }
})
// Прямоугольник закрытия стоит на месте: вокруг детали 1 на середине закрытия, с запасом на её ход
const mid = frames[(COVER[0] + COVER[1]) >> 1].p[0]
const box = { x: Math.round(mid[0] - 110), y: Math.round(mid[1] - 110), w: 220, h: 220 }
const law0 = { width: W, height: H, fps: FPS, detail: D, anchor: A, cover: { frames: COVER, box }, frames }
fs.writeFileSync(path.join(FIX, 't1-track.json'), JSON.stringify(law0, null, 1))

const base = `tmix=frames=3,select='eq(mod(n\\,3)\\,2)',setpts=N/(${FPS}*TB)`
const noise = 'noise=alls=7:allf=t'
const encode = (vf, out) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS * SUB), '-i', path.join(TMP, 's%04d.png'), '-vf', vf, '-r', String(FPS), '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-g', '30', '-movflags', '+faststart', out])
encode(`${base},${noise}`, path.join(FIX, 't1-track.mp4'))
encode(`${base},drawbox=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}:color=black:t=fill:enable='between(n\\,${COVER[0]}\\,${COVER[1]})',${noise}`, path.join(FIX, 't1-track-cover.mp4'))
fs.rmSync(TMP, { recursive: true, force: true })
console.log('e2e/fixtures/t1-track.mp4, t1-track-cover.mp4, t1-track.json')
