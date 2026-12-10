// Каталоги библиотек: public/library/shapes.json и sfx.json. Запуск: pnpm library.
// Существующие записи не перезаписываются: название звука создаётся один раз и хранится здесь,
// поэтому номера не сдвигаются при удалении, а переименование из интерфейса не теряется.
// Записи, файла которых больше нет, из каталога убираются: корзина хранит свои записи сама.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { join, extname, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = process.env.STUDIOX_LIBRARY_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..')
const LIB = join(ROOT, 'public', 'library')
const WORKERS = 8
const PEAKS = 64
const PEAK_RATE = 2000

/** Единственное число для названия: «Click 12». Порядок ключей — порядок категорий в интерфейсе. */
const SFX_SINGULAR = {
  whoosh: 'Whoosh', impact: 'Impact', riser: 'Riser', click: 'Click', ui: 'UI', notification: 'Notification',
  success: 'Success', error: 'Error', glitch: 'Glitch', typing: 'Typing', intro: 'Intro', meme: 'Meme', game: 'Game',
  scifi: 'Sci-Fi', fight: 'Fight', foley: 'Foley', drums: 'Drum', ambience: 'Ambience', music: 'Music',
}

const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback)
const dirs = (path) => readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
const files = (path) => readdirSync(path).filter((name) => !name.startsWith('.')).sort()
const round3 = (n) => Math.round(n * 1000) / 1000

/** Параллельный map с ограничением числа процессов; порядок результатов как у входа. */
async function pool(items, limit, work, onDone) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await work(items[i])
      onDone?.()
    }
  }))
  return out
}

// Фигуры: размеры берём из paths/<id>.json, там они точные.
function buildShapes() {
  const root = join(LIB, 'shapes')
  const path = join(LIB, 'shapes.json')
  const known = new Map(readJson(path, []).map((e) => [e.id, e]))
  const entries = []
  for (const cat of dirs(join(root, 'svg'))) {
    for (const name of files(join(root, 'svg', cat))) {
      if (extname(name) !== '.svg') continue
      const id = basename(name, '.svg')
      const old = known.get(id)
      if (old) { entries.push({ ...old, cat }); continue }
      const { width, height } = JSON.parse(readFileSync(join(root, 'paths', `${id}.json`), 'utf8'))
      entries.push({ id, cat, w: round3(width), h: round3(height) })
    }
  }
  writeFileSync(path, JSON.stringify(entries) + '\n')
  return entries.length
}

/** Длительность и пики: всё из одного прохода ffmpeg, f32le моно на 2 кГц. */
function analyse(file) {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(PEAK_RATE), '-f', 'f32le', '-']
    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    let err = ''
    ff.stdout.on('data', (c) => chunks.push(c))
    ff.stderr.on('data', (c) => { err += c })
    ff.on('error', reject)
    ff.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg ${code}: ${file}\n${err}`))
      const raw = Buffer.concat(chunks)
      const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2)
      resolve({ dur: round3(samples.length / PEAK_RATE), peaks: peaksOf(samples) })
    })
  })
}

/** 64 значения 0–255 в base64; у самого громкого столбика 255, чтобы волна читалась в маленькой строке. */
function peaksOf(samples) {
  const bins = new Float32Array(PEAKS)
  for (let i = 0; i < samples.length; i++) {
    const bin = Math.min(PEAKS - 1, Math.floor((i / samples.length) * PEAKS))
    const v = Math.abs(samples[i])
    if (v > bins[bin]) bins[bin] = v
  }
  let max = 0
  for (const v of bins) if (v > max) max = v
  const scale = max > 0 ? 255 / max : 0
  return Buffer.from(Array.from(bins, (v) => Math.round(v * scale))).toString('base64')
}

async function buildSfx() {
  const root = join(LIB, 'sfx')
  const path = join(LIB, 'sfx.json')
  const old = readJson(path, [])
  const known = new Map(old.map((e) => [e.id, e]))

  // Новый номер идёт после наибольшего выданного: существующие не сдвигаются.
  const nextNo = new Map()
  for (const e of old) {
    const no = Number(e.name.match(/(\d+)$/)?.[1] ?? 0)
    if (no >= (nextNo.get(e.cat) ?? 1)) nextNo.set(e.cat, no + 1)
  }

  const entries = []
  const todo = []
  for (const cat of dirs(root)) {
    const singular = SFX_SINGULAR[cat] ?? cat
    for (const name of files(join(root, cat))) {
      const ext = extname(name).slice(1).toLowerCase()
      if (ext !== 'mp3' && ext !== 'wav') continue
      const id = basename(name, extname(name))
      const prev = known.get(id)
      if (prev) { entries.push({ ...prev, cat }); continue }
      const no = nextNo.get(cat) ?? 1
      nextNo.set(cat, no + 1)
      const entry = { id, cat, ext, name: `${singular} ${no}`, dur: 0, size: statSync(join(root, cat, name)).size, peaks: '' }
      entries.push(entry)
      todo.push({ entry, file: join(root, cat, name) })
    }
  }

  let done = 0
  await pool(todo, WORKERS, async ({ entry, file }) => {
    const { dur, peaks } = await analyse(file)
    entry.dur = dur
    entry.peaks = peaks
  }, () => {
    if (++done % 100 === 0 || done === todo.length) process.stdout.write(`\r  звуки: ${done}/${todo.length}`)
  })
  if (todo.length) process.stdout.write('\n')

  // «По порядку» в окне звуков — порядок каталога: категории как в SFX_SINGULAR, внутри — по названию.
  const order = Object.keys(SFX_SINGULAR), rank = (cat) => (order.includes(cat) ? order.indexOf(cat) : order.length)
  entries.sort((a, b) => rank(a.cat) - rank(b.cat) || a.name.localeCompare(b.name, 'ru', { numeric: true }))

  // По записи на строку: каталог лежит в git, а названия правятся по одному.
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, `[\n${entries.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`, { flag: 'wx' })
  renameSync(temp, path)
  return { total: entries.length, added: todo.length }
}

const shapes = buildShapes()
console.log(`shapes.json: ${shapes}`)
const sfx = await buildSfx()
console.log(`sfx.json: ${sfx.total} (новых ${sfx.added})`)
