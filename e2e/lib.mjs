// Общее для проверок: настоящий Chrome через Playwright, тестовые файлы, помощники.
// Запуск: dev-сервер на :5174 (pnpm dev --port 5174), затем node e2e/<файл>.mjs
import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const OUT = path.join(HERE, 'out')
export const FIX = path.join(HERE, 'fixtures')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(FIX, { recursive: true })

/** Тестовые файлы: видео со звуком (движущаяся картинка, 30 к/с) и картинка. Создаются один раз. */
export function fixtures() {
  const video = path.join(FIX, 'test.mp4')
  const image = path.join(FIX, 'image.png')
  if (!fs.existsSync(video)) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', video])
  }
  if (!fs.existsSync(image)) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'gradients=size=640x640:c0=0xff5577:c1=0x3355ff:duration=0.1:speed=0.01', '-frames:v', '1', image])
  }
  return { video, image }
}

let fails = 0
let checks = 0
export const failures = () => fails
export const log = (...a) => console.log(...a)
export const section = (t) => console.log(`\n— ${t}`)
export function ok(cond, msg) {
  checks++
  if (!cond) fails++
  console.log(cond ? '  ✓' : '  ✗ ПРОВАЛ', msg)
  return cond
}
export const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps

export function finish() {
  console.log(`\nПроверок: ${checks}, провалов: ${fails}`)
  process.exitCode = fails ? 1 : 0
}

/**
 * Профили Chrome проверок: в каждый грузятся модели, до 300 МБ. Лежат на виду, рядом с проектом в studioX-tmp/profiles,
 * а не в скрытом системном темпе: там их брошенные копии съели 6,7 ГБ незаметно. Упавшая или убитая проверка не доходит до close,
 * поэтому свои профили удаляются и при выходе процесса, а брошенные старше суток — при следующем запуске
 * (моложе не трогаем: рядом может идти чужой прогон).
 */
export const TMP = path.resolve(HERE, '../../studioX-tmp')
const PROFILES = path.join(TMP, 'profiles')
fs.mkdirSync(PROFILES, { recursive: true })
const profiles = new Set()
process.on('exit', () => { for (const dir of profiles) fs.rmSync(dir, { recursive: true, force: true }) })
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(130))
for (const base of [PROFILES, os.tmpdir()]) for (const name of fs.readdirSync(base)) {
  if (!name.startsWith('studiox-e2e-')) continue
  const dir = path.join(base, name)
  try { if (Date.now() - fs.statSync(dir).mtimeMs > 86400e3) fs.rmSync(dir, { recursive: true, force: true }) } catch {}
}
// Старые проверки тоже используют os.tmpdir(): все их копии и пробы должны оставаться рядом с проектом.
process.env.TMPDIR = TMP

/** Настоящий Chrome в отдельном временном профиле: редактор и публичные образцы используют один путь. */
export async function openBrowser({ viewport = { width: 1512, height: 945 }, dsf = 2 } = {}) {
  const dir = fs.mkdtempSync(path.join(PROFILES, 'studiox-e2e-'))
  profiles.add(dir)
  let ctx
  try {
    ctx = await chromium.launchPersistentContext(dir, {
      viewport,
      deviceScaleFactor: dsf,
      channel: 'chrome',
      headless: true,
      ignoreDefaultArgs: ['--hide-scrollbars'],
      args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required'],
    })
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    profiles.delete(dir)
    throw e
  }
  const close = async () => {
    await ctx.close()
    fs.rmSync(dir, { recursive: true, force: true })
    profiles.delete(dir)
  }
  return { ctx, close }
}

/** Открыть приложение в новом профиле. */
export async function open({ viewport = { width: 1512, height: 945 }, dsf = 2, url = process.env.STUDIOX_E2E_URL ?? 'http://localhost:5174/' } = {}) {
  const { ctx, close } = await openBrowser({ viewport, dsf })
  const page = ctx.pages()[0] ?? (await ctx.newPage())
  const errors = []
  page.on('console', (m) => {
    const t = m.type()
    if (t === 'error') {
      errors.push(m.text())
      console.log(`  [console.error] ${m.text().slice(0, 400)}`)
    }
  })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(`  [pageerror] ${e.message}\n${e.stack?.slice(0, 600)}`)
  })
  await page.goto(url)
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame)
  // Сразу после правки кода dev-сервер может перезагрузить страницу ещё раз
  await page.waitForTimeout(600)
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame)
  /** Снимок экрана, tl — только таймлайн. */
  const shot = async (name, tl = false) => {
    await page.waitForTimeout(150)
    const opts = { path: path.join(OUT, `${name}.png`) }
    if (tl) {
      const box = await page.locator('[data-timeline-scroll]').first().boundingBox()
      if (box) opts.clip = { x: box.x, y: box.y - 50, width: box.width, height: box.height + 50 }
    }
    await page.screenshot(opts)
  }
  return { ctx, page, errors, shot, close }
}

/** Импорт файла через поле выбора и ожидание его слоя. */
export async function importFile(page, file, count) {
  await page.locator('input[type=file]').first().setInputFiles(file)
  await page.waitForFunction((n) => window.__editor.getState().clips.length >= n && !window.__editor.getState().importing, count, { timeout: 30000 })
}

/** Экспорт через настоящий код экспорта. Файл — в e2e/out. */
export async function exportTo(page, name) {
  const b64 = await page.evaluate(async () => {
    const s = window.__editor.getState()
    const job = window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} })
    const { blob } = await job.promise
    const buf = new Uint8Array(await blob.arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(bin)
  })
  const file = path.join(OUT, `${name}.mp4`)
  fs.writeFileSync(file, Buffer.from(b64, 'base64'))
  return file
}

/** Кадр n экспорта в PNG. */
export function exportFrame(file, n, out) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-vsync', '0', '-frames:v', '1', out])
}

/** PSNR двух картинок, дБ. */
export function psnrOf(a, b) {
  try {
    const res = execFileSync('sh', ['-c', `ffmpeg -hide_banner -i "${a}" -i "${b}" -lavfi psnr -f null - 2>&1 | grep -o 'average:[0-9a-z.]*'`], { encoding: 'utf8' })
    const v = res.trim().split(':')[1]
    return v === 'inf' ? Infinity : Number(v)
  } catch {
    return NaN
  }
}

/** Кадр n из рендера в PNG: с ним сравнивается кадр экспорта. */
export async function hookPng(page, n, out) {
  fs.writeFileSync(out, Buffer.from(await page.evaluate((n) => window.__frame.framePng(n), n), 'base64'))
}
