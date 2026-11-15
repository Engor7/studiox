// C1: приёмочный выбор модели до переделки окна. Результат — e2e/out/cut-benchmark-*.json.
import fs from 'node:fs'
import path from 'node:path'
import { FIX, open, OUT } from './lib.mjs'

const candidates = process.argv.slice(2)
if (candidates.includes('--check')) {
  const app = await open()
  try {
    const count = await app.page.evaluate(async () => (await import('/e2e/cut-bench-browser.ts')).verifyBenchmark())
    if (app.errors.length) throw new Error(app.errors.join('\n'))
    console.log(`Основа замера: ${count} проверок, 0 провалов`)
  } finally { await app.close() }
  process.exit(0)
}
const allowed = ['current', 'current-pad', 'sam2', 'sam3', 'sam2-mask', 'sam2-mask-local', 'sam2-mask-object', 'sam2-mask-object-large', 'sam2-mask-object-context', 'sam3-q4-object-context']
if (!candidates.length) candidates.push(...allowed)
for (const name of candidates) if (!allowed.includes(name)) throw new Error(`Неизвестный кандидат ${name}`)
const manifest = JSON.parse(fs.readFileSync(path.join(FIX, 'cut/manifest.json'), 'utf8'))
const entries = (process.env.CUT_ALL_FRAMES ? manifest : manifest.filter(x => x.id.endsWith('00000'))).filter(x => !process.env.CUT_CASES || process.env.CUT_CASES.split(',').some(id => x.id.includes(id)))
for (const candidate of candidates) {
  const app = await open()
  app.page.on('console', m => { if (m.text().startsWith('CUT-BENCH ')) console.log(m.text()) })
  try {
    const rows = await app.page.evaluate(async ({ candidate, entries }) => {
      const { benchmark } = await import('/e2e/cut-bench-browser.ts')
      return benchmark(candidate, entries)
    }, { candidate, entries })
    fs.writeFileSync(path.join(OUT, `cut-benchmark-${candidate}.json`), JSON.stringify({ candidate, rows, errors: app.errors }, null, 2) + '\n')
    console.table(rows.map(x => ({ id: x.id, IoU1: x.curve[0]?.toFixed(4), IoU3: x.curve[2]?.toFixed(4), IoU10: x.curve[9]?.toFixed(4), IoU20: x.curve[19]?.toFixed(4), NoC90: x.curve.findIndex(v => v >= .9) + 1 || '>20', encMs: x.encodeMs.toFixed(1), decMs: x.decodeMedianMs?.toFixed(1) })))
    const shots = await app.page.evaluate(() => [...document.querySelectorAll('img[data-cut-shot]')].map(el => [el.dataset.cutShot, el.src.split(',')[1]]))
    for (const [id, png] of shots) fs.writeFileSync(path.join(OUT, `cut-${candidate}-${id}.png`), Buffer.from(png, 'base64'))
    const png = await app.page.evaluate(() => document.body.dataset.cutShot)
    if (png) fs.writeFileSync(path.join(OUT, `cut-benchmark-${candidate}.png`), Buffer.from(png, 'base64'))
  } finally { await app.close() }
}
