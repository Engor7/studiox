// Проверки подряд: каждый файл идёт до конца, даже если предыдущий упал, в конце короткая сводка.
//   pnpm e2e                   весь список SUITE (контрольный прогон)
//   pnpm e2e v2-11b-paint …    только названные файлы, в названном порядке («Прогнать» этапа)
//   pnpm e2e --from stage4     продолжить весь список с этого файла
//   pnpm e2e --v3              проверки возможностей v3 (e2e/v3-*.mjs), то же самое: pnpm smoke
// Полный вывод каждого файла: e2e/out/run/<файл>.log. Перед каждым файлом ждёт dev-сервер на :5174.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const LOGS = path.join(HERE, 'out', 'run')
const SERVER = process.env.STUDIOX_E2E_URL ?? 'http://localhost:5174/'

// Порядок прежнего скрипта e2e: в нём проверки шли все этапы. Новая проверка этапа — в конец.
const SUITE = [
  'stage1', 'stage1-keys', 'stage1-export', 'stage2', 'stage3', 'stage4', 'stage5', 'stage6',
  'stage7', 'stage8', 'v2-00a-camera', 'v2-00b-trail', 'v2-01-autosave', 'v2-02-folder',
  'v2-02-real-folder', 'v2-03-blend', 'v2-04-effects', 'v2-05-color', 'v2-p1-canvas',
  'v2-p2-quality', 'v2-p3-export', 'v2-05a-tool3d', 'v2-l1-multi-move', 'v2-m1-freeze',
  'v2-m2-cut-image', 'v2-l2-ladder', 'v2-l3-null', 'v2-l3-link-drag', 'v2-06-masks',
  'v2-06f-matte', 'v2-06f-size', 'v2-06a-vignette', 'v2-06a-vignette-shape',
  'v2-06a-vignette-path', 'v2-06b-adjust-scope', 'v2-06c-noise', 'v2-e1-motion', 'v2-e2-pixels',
  'v2-e3-film', 'v2-06d-radial', 'v2-06d-number-drag', 'v2-06e-backdrop', 'v2-a1-ascii-core',
  'v2-a2-ascii-styles', 'v2-a3-ascii-finish', 'v2-a4-ascii-particles', 'v2-a4a-particle-motion',
  'v2-a4b-particles-redesign', 'v2-a5-ascii-presets', 'v2-08-behaviors', 'v2-playback-controls',
  'v2-09-enter-exit', 'v2-09-multi-animation', 'v2-multi-properties', 'v2-multi-keys',
  'v2-multi-effects', 'v2-effect-shortcuts', 'v2-fx-reveal', 'v2-09a-animation-library',
  'v2-10-text', 'v3-knockout', 'v3-fonts', 'v2-text-animation-library', 'v2-11-shapes', 'v2-shape-picker', 'v2-11b-paint',
  'v2-11c-panel', 'v2-11d-color', 'v2-11e-gradient-stroke', 'v2-12-sfx', 'v2-sound-preview', 'v2-sound-scroll', 'v2-12b-sounds',
  'v2-13-audio', 'v2-13b-audio-looks', 'v2-multi-visibility', 'v2-14-line', 'v2-ascii-variety',
  'v2-15-line-tools', 'v2-g1-overlays',
  'v2-15b-line-heads', 'v2-15c-freehand', 'v2-15d-reveal-smooth',
  'v2-r1-handles-seeds',
  'v2-e3a-film-vignette',
  'v2-k1-ease-params',
  'v2-k1-flexible-finish',
  'v2-c0-local-models',
  'v2-k2-split-axes',
  'v2-l4-align',
  'v2-glass',
  'v2-l5-multi-resize',
  'v2-09b-anim-path',
  'v2-06g-shape-mask',
  'v2-06h-brush-mask',
  'v2-06h-mask-coverage', 'v3-write-on',
  'v2-06h-brush-performance',
  'v2-06f-matte-outline',
  'v2-media-import',
  'v2-multi-trim',
  'v2-c1-cut-select',
  'v2-c1-quality',
  'v2-c1-visible',
  'v2-w1-glass-edges',
  'v2-w2-warp',
  'v2-w3-warp-shapes',
  'v2-deep-glow',
  'v2-ripple',
  'v2-soft',
  'v2-c2-cut-region',
  'v2-s1-subs-speech',
  'v2-c4-cut-finish',
  'v2-s2-subs-highlight',
  'v2-s3-subs-style', 'v3-plate-opacity',
  'v2-16-final',
  'v2-16-project',
  'v2-color-wave',
  'v2-storage',
  'v2-nebula',
  'v2-glitch-screen',
  'v2-sparkles',
  'v2-thermal',
  'v2-rim-outline',
  'v2-cells-redesign',
  'v2-cells-grid',
  'v2-whip-duration',
  'v2-glitter',
  'v2-burn-timing',
  'v2-ink-timing',
  'v2-ink-patterns',
  'v2-pen-shape-ui',
  'v2-text-path-panel',
  'v2-text-path-endings',
  'v3-line3d',
  'v2-lens',
  'v2-carousel-main',
  'v2-empty-view',
  'v3-line-pins',
  'v3-jelly', 'v3-morph',
  'v3-handwriting',
  'v3-agent-terminal',
  'v3-layout',
  'v3-hotkeys-dialog',
  'v3-fx-groups',
  'v3-fx-search',
  'v3-side-tabs',
  'v3-time-popover',
  'v3-header-tools',
  'v3-filmstrip',
  'v3-filmstrip-toggle',
  'v3-timeline-look',
  'v3-timeline-reveal',
  'v3-paste',
  'v3-play-scroll',
  'v3-key-curves',
  'v3-speed',
  'v3-generation',
  'v3-rounded-ui',
  'v3-null-icon',
  'v3-meters',
  'v3-theme', 'v3-ui-palette',
  'v3-tall-layout',
  'v3-model-animations',
  'v3-model-thumbs',
  'v3-model-depth',
  'v3-color-dice',
  'v3-sunburst',
  'v3-heatmap-foil',
  'v3-heatmap-backgrounds',
  'v3-depth-color',
  'v3-depth-map',
  'v3-depth-pass',
  'v3-depth-front',
  'v3-depth-zone',
  'v3-model-floor',
  'compound-tools',
  'v3-carousel-motion',
  'v3-carousel-edges',
  'v3-carousel-order',
  'v3-empty-stage', 'v3-grade', 'v3-line-boil', 'v3-hsl-picker', 'v3-chroma-key',
  'v3-m3', 'v3-mcp-tools',
  'v3-technical-view', 'v3-layer-crop', 'v3-proximity', 'v3-proximity-effects',
]

const args = process.argv.slice(2)
const fromAt = args.indexOf('--from')
const v3 = args.includes('--v3')
const unknown = args.filter((a) => a.startsWith('--') && a !== '--from' && a !== '--v3')
if (unknown.length || (fromAt >= 0 && !args[fromAt + 1])) quit(`Не понял: ${unknown.join(' ') || '--from без файла'}`)
const named = args.filter((a, i) => !a.startsWith('--') && !(fromAt >= 0 && i === fromAt + 1))
// Проверки v3 идут отдельным набором по имени файла; некоторые также входят в общий SUITE
const smokes = () => fs.readdirSync(HERE).filter((f) => /^v3-.*\.mjs$/.test(f)).sort().map((f) => f.slice(0, -4))
const tests = (named.length ? named : v3 ? smokes() : SUITE).map(resolve)
const start = fromAt >= 0 ? tests.findIndex((t) => t.label === resolve(args[fromAt + 1]).label) : 0
if (start < 0) quit(`${args[fromAt + 1]} нет в списке запуска`)
const list = tests.slice(start)
const missing = list.filter((t) => !fs.existsSync(t.file))
if (missing.length) quit(`Нет файлов: ${missing.map((t) => t.file).join(', ')}`)

if (!named.length && !v3) {
  const loose = fs.readdirSync(HERE).filter((f) => /^(stage|v2-).*\.mjs$/.test(f) && !SUITE.includes(f.slice(0, -4)))
  if (loose.length) console.log(`Нет в SUITE (e2e/run.mjs): ${loose.join(', ')}\n`)
}

fs.mkdirSync(LOGS, { recursive: true })
let child = null
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { child?.kill(sig); process.exit(130) })

const results = []
const began = Date.now()
let stopped = null
for (const [i, t] of list.entries()) {
  if (!(await serverUp(60_000))) {
    stopped = i
    break
  }
  let r = await runOne(t)
  // Сервер пропал посреди файла (перезапуск Vite): провал не про код, файл повторяется целиком и это пишется
  if (!r.ok && !(await serverUp(0))) {
    console.log(`  ${t.label}: dev-сервер не отвечал, жду его и повторяю файл целиком`)
    if (!(await serverUp(60_000))) {
      results.push(r)
      stopped = i + 1
      break
    }
    r = { ...(await runOne(t)), retried: true }
  }
  results.push(r)
  report(r)
}

const checks = results.reduce((s, r) => s + r.checks, 0)
const fails = results.filter((r) => !r.ok)
console.log(`\nФайлов ${results.length} из ${list.length}, условий ${checks}, провалов ${results.reduce((s, r) => s + r.fails, 0)}, упавших файлов ${fails.length} — ${duration(Date.now() - began)}`)
if (fails.length) console.log(`Повторить упавшие: pnpm e2e ${fails.map((r) => r.arg).join(' ')}`)
if (stopped !== null) {
  const rest = list.slice(stopped)
  console.log(`Остановлено: dev-сервер на :5174 не отвечает минуту. Не запущены: ${rest.length}`)
  console.log(`Продолжить: pnpm e2e ${named.length ? rest.map((t) => t.arg).join(' ') : `--from ${rest[0].label}`}`)
}
process.exitCode = fails.length || stopped !== null ? 1 : 0

function resolve(arg) {
  // Путь к файлу вне списка тоже годится: так запускается временная проверка
  if (arg.endsWith('.mjs') && fs.existsSync(arg)) return { arg, label: path.basename(arg, '.mjs'), file: path.resolve(arg) }
  const label = path.basename(arg).replace(/\.mjs$/, '')
  return { arg: label, label, file: path.join(HERE, `${label}.mjs`) }
}

function runOne({ arg, label, file }) {
  const log = path.join(LOGS, `${label}.log`)
  const out = fs.createWriteStream(log)
  const t0 = Date.now()
  return new Promise((done) => {
    let text = ''
    child = spawn(process.execPath, [file], { cwd: path.dirname(HERE), stdio: ['ignore', 'pipe', 'pipe'] })
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { text += d; out.write(d) })
    child.on('close', (code) => {
      child = null
      out.end()
      // Итог пишет finish() из lib.mjs; нет строки итога — файл упал раньше
      const total = text.match(/Проверок: (\d+), провалов: (\d+)/)
      const lines = text.split('\n')
      done({
        arg, label, log, code,
        ms: Date.now() - t0,
        finished: !!total,
        checks: total ? +total[1] : lines.filter((l) => /^\s+[✓✗]/.test(l)).length,
        fails: total ? +total[2] : lines.filter((l) => l.includes('✗ ПРОВАЛ')).length,
        failLines: lines.filter((l) => l.includes('✗ ПРОВАЛ')),
        tail: lines.filter((l) => l.trim()).slice(-8),
        ok: code === 0 && !!total && +total[2] === 0,
      })
    })
  })
}

function report(r) {
  const again = r.retried ? ', повторён после перезапуска сервера' : ''
  if (r.ok) return console.log(`✓ ${r.label} — условий ${r.checks}, ${duration(r.ms)}${again}`)
  const what = r.finished ? `провалов ${r.fails} из ${r.checks}` : `упал с кодом ${r.code}, до падения условий ${r.checks}`
  console.log(`✗ ${r.label} — ${what}, ${duration(r.ms)}${again}`)
  const shown = r.finished && r.failLines.length ? r.failLines.slice(0, 8) : r.tail
  for (const l of shown) console.log(`    ${l.trim().slice(0, 220)}`)
  console.log(`    полный вывод: ${path.relative(process.cwd(), r.log)}`)
}

async function serverUp(wait) {
  const end = Date.now() + wait
  for (;;) {
    try {
      if ((await fetch(SERVER, { signal: AbortSignal.timeout(3000) })).ok) return true
    } catch {}
    if (Date.now() >= end) return false
    if (wait && Date.now() + wait - end < 1000) console.log(`  жду dev-сервер на :5174 (до ${wait / 1000} с)…`)
    await new Promise((r) => setTimeout(r, 1000))
  }
}

function duration(ms) {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} с` : `${Math.floor(s / 60)} мин ${s % 60} с`
}

function quit(msg) {
  console.log(msg)
  process.exit(1)
}
