/// `pnpm models` — ставит недостающие и битые файлы нейросетей в `public/models/`, докачивает оборванные.
/// `pnpm models --check` — только сверяет SHA-256 и называет, что не так. Имена моделей сужают список.
import { resolve } from 'node:path'
import { MODEL_PACKS, MODEL_PACK_ORDER } from '../src/lib/modelFiles.ts'
import { checkFile, installFile, modelsDir } from './models-core.ts'

const args = process.argv.slice(2)
const check = args.includes('--check')
const named = args.filter((a) => !a.startsWith('--'))
const unknown = named.filter((n) => !MODEL_PACK_ORDER.includes(n))
if (unknown.length) {
  console.error(`Нет такой модели: ${unknown.join(', ')}. Есть: ${MODEL_PACK_ORDER.join(', ')}`)
  process.exit(2)
}
const packs = named.length ? named : MODEL_PACK_ORDER
const dir = modelsDir(resolve(import.meta.dirname, '..'))
const files = packs.flatMap((p) => MODEL_PACKS[p].files)
const mb = (b) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} КБ` : `${(b / 1e6).toFixed(1).replace('.', ',')} МБ`)
const tty = process.stdout.isTTY

if (check) {
  let bad = 0
  for (const f of files) {
    const { state, size } = await checkFile(dir, f)
    if (state === 'ok') {
      console.log(`✓ ${f.path}  ${mb(f.size)}`)
      continue
    }
    bad++
    const why = state === 'missing' ? 'нет файла' : size === f.size ? 'SHA-256 не совпадает' : `размер ${mb(size)} вместо ${mb(f.size)}`
    console.log(`✗ ${f.path} — ${why}`)
  }
  console.log(bad ? `\nНе в порядке: ${bad} из ${files.length}. Починить: pnpm models` : `\nВсе ${files.length} файлов на месте и целы.`)
  process.exit(bad ? 1 : 0)
}

let fetched = 0
let fetchedBytes = 0
let failed = 0
for (const f of files) {
  const t0 = performance.now()
  let first = -1
  let shown = -1
  const line = (loaded) => {
    const pct = Math.floor((loaded / f.size) * 100)
    const secs = (performance.now() - t0) / 1000
    const speed = secs > 0.5 && first >= 0 ? `  ${mb((loaded - first) / secs)}/с` : ''
    return `↓ ${f.path}  ${String(pct).padStart(3)}%  ${mb(loaded)} из ${mb(f.size)}${speed}`
  }
  try {
    const got = await installFile(dir, f, (loaded) => {
      if (first < 0) first = loaded
      const pct = Math.floor((loaded / f.size) * 100)
      if (pct === shown) return
      shown = pct
      if (tty) process.stdout.write(`\r${line(loaded)}\x1b[K`)
      else if (pct % 25 === 0) console.log(line(loaded))
    })
    if (tty && shown >= 0) process.stdout.write('\r\x1b[K')
    if (!got) {
      console.log(`✓ ${f.path}  ${mb(f.size)}`)
      continue
    }
    fetched++
    fetchedBytes += f.size - Math.max(0, first)
    console.log(`✓ ${f.path}  ${mb(f.size)}${first > 0 ? `  (докачано с ${mb(first)})` : ''}  скачано`)
  } catch (e) {
    if (tty) process.stdout.write('\n')
    failed++
    console.log(`✗ ${f.path} — ${e instanceof Error ? e.message : e}`)
  }
}
const total = files.reduce((a, f) => a + f.size, 0)
if (failed) console.log(`\nНе удалось: ${failed} из ${files.length}. Запусти ещё раз — продолжит с места обрыва.`)
else if (fetched) console.log(`\nСкачано файлов: ${fetched} (${mb(fetchedBytes)}), всё сверено. В public/models/ ${mb(total)}.`)
else console.log(`\nВсе ${files.length} файлов на месте, ничего не скачано.`)
process.exit(failed ? 1 : 0)
