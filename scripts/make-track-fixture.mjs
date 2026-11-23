/// Проверочное видео трекинга (T1) с известной правдой: окно по фотографии e2e/fixtures/photo.jpg едет, приближается
/// и поворачивается по закону ниже. 4 с, 30 к/с, 1280×720. Размытие движения — среднее трёх подкадров 90 к/с вокруг
/// момента кадра (tmix), сверху шум. Второй файл — то же, но деталь 1 закрыта чёрным прямоугольником на кадрах 50–60.
/// Закон записан в t1-track.json: где обе детали на каждом кадре (непрерывные пиксели кадра: центр пикселя i — i + 0,5),
/// масштаб и поворот. Кадры рисует Chrome (canvas с точной матрицей), кодирует ffmpeg.
///   node scripts/make-track-fixture.mjs
/// Стабилизация (T3): `node scripts/make-track-fixture.mjs shaky` — t3-shaky.mp4: то же фото трясётся (сумма синусов
/// 1–5 Гц, сдвиг и поворот до 1,3°) поверх медленной панорамы; t3-shaky-car.mp4 — то же, но через кадр слева направо
/// проезжает кадр c2-car.mp4 размером в четверть кадра (не трясётся вместе с фоном). Закон — t3-shaky.json.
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
const SHAKY = process.argv[2] === 'shaky'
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

if (SHAKY) {
  await shaky()
  process.exit(0)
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

/** Тряска T3: опора фото A3 стоит в кадре в точке c, кадр повёрнут на r°, масштаб S3. */
function shakyLaw(u) {
  const k = u / 4, f = (hz, ph = 0) => Math.sin(2 * Math.PI * hz * u + ph)
  return {
    pan: [W / 2 + 180 - 360 * smooth(k), H / 2 + 15 - 30 * smooth(k)],
    shake: [12 * f(1.3) + 7 * f(2.9, 1) + 4 * f(4.6, 2), 10 * f(1.1, 0.5) + 6 * f(3.3, 2) + 3 * f(4.9)],
    r: 0.8 * f(1.6) + 0.5 * f(3.7, 1),
  }
}

async function shaky() {
  const A3 = [960, 560], S3 = 1.15
  /** Машина: кадр 576×324 едет слева направо, середина по высоте — 62% кадра */
  const CAR = { w: 576, h: 324, x0: 20, x1: W - 576 - 20, y: Math.round(H * 0.62 - 162) }
  fs.rmSync(TMP, { recursive: true, force: true })
  fs.mkdirSync(path.join(TMP, 'car'), { recursive: true })
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(FIX, 'c2-car.mp4'), path.join(TMP, 'car', 'c%03d.png')])
  const cars = fs.readdirSync(path.join(TMP, 'car')).sort().map((f) => fs.readFileSync(path.join(TMP, 'car', f)).toString('base64'))
  const photo = fs.readFileSync(path.join(FIX, 'photo.jpg')).toString('base64')
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  await page.setContent('<canvas></canvas>')
  await page.evaluate(async ({ src, cars }) => {
    const load = async (s, type) => { const img = new Image(); img.src = `data:${type};base64,${s}`; await img.decode(); return img }
    window.__img = await load(src, 'image/jpeg')
    window.__cars = await Promise.all(cars.map((c) => load(c, 'image/png')))
  }, { src: photo, cars })
  const subs = FRAMES * SUB
  for (const car of [false, true]) {
    const dir = path.join(TMP, car ? 'with-car' : 'plain')
    fs.mkdirSync(dir, { recursive: true })
    for (let n = 0; n < subs; n++) {
      const u = n / (FPS * SUB), l = shakyLaw(u)
      const box = car ? { x: CAR.x0 + (CAR.x1 - CAR.x0) * u / 4, y: CAR.y, w: CAR.w, h: CAR.h, i: Math.floor(u * 10) % 20 } : null
      const png = await page.evaluate(({ l, A3, S3, W, H, box }) => {
        const cv = document.querySelector('canvas')
        cv.width = W
        cv.height = H
        const ctx = cv.getContext('2d')
        ctx.fillStyle = '#404040'
        ctx.fillRect(0, 0, W, H)
        ctx.imageSmoothingQuality = 'high'
        const a = l.r * Math.PI / 180, cs = Math.cos(a) * S3, sn = Math.sin(a) * S3
        const cx = l.pan[0] + l.shake[0], cy = l.pan[1] + l.shake[1]
        ctx.setTransform(cs, sn, -sn, cs, cx - (cs * A3[0] - sn * A3[1]), cy - (sn * A3[0] + cs * A3[1]))
        ctx.drawImage(window.__img, 0, 0)
        if (box) {
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.drawImage(window.__cars[box.i % window.__cars.length], box.x, box.y, box.w, box.h)
        }
        return cv.toDataURL('image/png').slice(22)
      }, { l, A3, S3, W, H, box })
      fs.writeFileSync(path.join(dir, `s${String(n).padStart(4, '0')}.png`), Buffer.from(png, 'base64'))
    }
  }
  await browser.close()
  // Закон на кадре k — середина его подкадров (3k + 1)
  const frames = Array.from({ length: FRAMES }, (_, k) => {
    const l = shakyLaw((k * SUB + 1) / (FPS * SUB))
    return { pan: l.pan, shake: l.shake, r: l.r }
  })
  fs.writeFileSync(path.join(FIX, 't3-shaky.json'), JSON.stringify({ width: W, height: H, fps: FPS, anchor: A3, scale: S3, car: CAR, frames }, null, 1))
  const vf = `tmix=frames=3,select='eq(mod(n\\,3)\\,2)',setpts=N/(${FPS}*TB),noise=alls=5:allf=t`
  for (const [dir, out] of [['plain', 't3-shaky.mp4'], ['with-car', 't3-shaky-car.mp4']]) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS * SUB), '-i', path.join(TMP, dir, 's%04d.png'), '-vf', vf, '-r', String(FPS), '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-g', '30', '-movflags', '+faststart', path.join(FIX, out)])
  }
  fs.rmSync(TMP, { recursive: true, force: true })
  console.log('e2e/fixtures/t3-shaky.mp4, t3-shaky-car.mp4, t3-shaky.json')
}
