// Полоска кадров на таймлайне: сразу после импорта она заполнена по всей длине (опорные кадры
// раскладываются первыми), а после полной раскладки каждая плитка — точный кадр своего места.
// Ролик — сплошной цвет, вектор которого вращается в RGB (36° в секунду): угол цвета плитки (atan2) даёт её кадр.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { FIX, finish, ok, open, section } from './lib.mjs'

const video = path.join(FIX, 'filmstrip-hue.mp4')
const DUR = 60, FPS = 60, KEY = 60, DEG = 36
if (!fs.existsSync(video))
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black:size=16x16:rate=${FPS}:duration=${DUR}`, '-vf',
    [0, 1, 2].map((k) => `${'rgb'[k]}='128+90*cos(2*PI*${DEG}/360*T-${k}*2*PI/3)'`).join(':').replace(/^/, 'format=rgb24,geq=') + ',scale=1440:2560:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-g', String(KEY), '-keyint_min', String(KEY), '-sc_threshold', '0', video])

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, errors, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)

/** Плитки полоски: время левого края, показанное время (по тону), прозрачна ли (кадра нет). */
const tiles = () =>
  ev(({ DEG }) => {
    const { view } = window.__view
    const s = window.__editor.getState()
    const clip = s.clips.find((c) => c.kind === 'video')
    const cv = [...document.querySelectorAll(`[data-clip="${clip.id}"] canvas`)].find((c) => c.height > 20)
    const dpr = cv.width / cv.getBoundingClientRect().width
    const x0 = parseFloat(cv.style.left) || 0
    const ctx = cv.getContext('2d')
    const row = ctx.getImageData(0, Math.floor(cv.height * 0.2), cv.width, 1).data
    // Разделители плиток — тёмные столбцы на сплошном цвете
    const lum = (x) => row[x * 4] + row[x * 4 + 1] + row[x * 4 + 2]
    const seps = []
    for (let x = 1; x < cv.width - 1; x++) if (row[x * 4 + 3] > 200 && lum(x) < lum(x - 1) - 20 && lum(x) < lum(x + 1) - 20) seps.push(x)
    const tw = seps.length > 1 ? (seps.at(-1) - seps[0]) / (seps.length - 1) / dpr : 0
    const out = []
    if (!tw) return { tw, out, pps: view.pps }
    for (let i = Math.ceil(x0 / tw); (i + 1) * tw - x0 <= cv.width / dpr; i++) {
      const x = Math.round(((i + 0.5) * tw - x0) * dpr)
      const [r, g, b, a] = row.slice(x * 4, x * 4 + 4)
      // r = c + a·cos φ, g = c + a·cos(φ − 120°), b = c + a·cos(φ + 120°) ⇒ φ = atan2(3(g − b)/√3, 2r − g − b)
      const h = ((Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI + 360) % 360
      out.push({ t: (i * tw) / view.pps, shown: h / DEG, empty: a < 200 })
    }
    return { tw, out, pps: view.pps }
  }, { DEG })
/** Насколько показанный кадр далёк от своего места, с: тон повторяется каждые 10 с. */
const off = (p) => {
  const per = 360 / DEG
  const d = (((p.shown - p.t) % per) + per * 1.5) % per - per / 2
  return Math.abs(d)
}

section('Сразу после импорта')
const t0 = Date.now()
await page.locator('input[type=file]').first().setInputFiles(video)
await page.waitForFunction(() => window.__editor.getState().clips.length >= 1 && !window.__editor.getState().importing)
const id = await ev(() => Object.keys(window.__editor.getState().assets)[0])
const n = await ev((id) => window.__editor.getState().assets[id].frameCount, id)
await page.waitForFunction(() => {
  const s = window.__editor.getState()
  const c = s.clips.find((x) => x.kind === 'video')
  const cv = [...document.querySelectorAll(`[data-clip="${c.id}"] canvas`)].find((x) => x.height > 20)
  if (!cv) return false
  const row = cv.getContext('2d').getImageData(0, Math.floor(cv.height * 0.2), cv.width, 1).data
  for (let i = 3; i < row.length; i += 16) if (row[i] < 200) return false
  return true
}, null, { timeout: 15000, polling: 50 })
const filled = Date.now() - t0
await shot('v3-filmstrip-early', true)
ok(filled < 3000, `полоска заполнена через ${filled} мс после выбора файла (предел 3 с: опорные кадры — секунды)`)
const allKeys = ({ id, n, KEY }) => { for (let f = 0; f < n; f += KEY) if (!window.__thumbs.blob(id, f)) return false; return true }
await page.waitForFunction(allKeys, { id, n, KEY }, { timeout: 10000 })
const keysAt = Date.now() - t0
await page.waitForTimeout(400)
const readyEarly = await ev((id) => window.__thumbs.ready(id), id)
const early = await tiles()
ok(keysAt < 4000, `опорные кадры по всей длине разложены через ${keysAt} мс`)
ok(readyEarly < n * 0.5, `в этот момент разложено ${readyEarly} из ${n} кадров: картинка из опорных, а не из полной раскладки`)
ok(early.out.length >= 20 && early.out.every((p) => !p.empty), `все ${early.out.length} плиток с картинкой`)
const worst = Math.max(...early.out.map(off))
// Опорные кадры через секунду: ближайший не дальше половины промежутка; 0,05 с — сжатие цвета (≈ 2°)
const lim = KEY / FPS / 2 + 0.05
ok(worst <= lim, `плитка показывает ближайший опорный кадр: худшее отклонение ${worst.toFixed(2)} с ≤ ${lim.toFixed(2)} с`)

section('После полной раскладки')
await page.waitForFunction(({ id, n }) => window.__thumbs.ready(id) >= n, { id, n }, { timeout: 90000 })
await page.waitForTimeout(600)
const fin = await tiles()
await shot('v3-filmstrip-done', true)
const worstFin = Math.max(...fin.out.map(off))
// Точный кадр: тон после сжатия H.264 и JPEG — в пределах пары градусов, это меньше 0,1 с
ok(fin.out.length >= 20 && worstFin < 0.1, `каждая плитка — кадр своего места: худшее отклонение ${worstFin.toFixed(3)} с из ${fin.out.length} плиток`)

section('Крупный масштаб: плитки уже секунды')
await ev(() => window.__view.zoomTo(400))
await page.waitForTimeout(800)
const zoom = await tiles()
await shot('v3-filmstrip-zoom', true)
const worstZoom = Math.max(...zoom.out.map(off))
ok(zoom.out.length >= 10 && zoom.out.every((p) => !p.empty) && worstZoom < 0.1, `при увеличении точные кадры: ${zoom.out.length} плиток, отклонение ${worstZoom.toFixed(3)} с`)

ok(errors.length === 0, 'нет ошибок в консоли')
await app.close()
finish()
