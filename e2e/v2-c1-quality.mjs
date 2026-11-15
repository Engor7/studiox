// Численная приёмка самого инструмента, включая автоматические рамки и сохранение правок.
import fs from 'node:fs'
import path from 'node:path'
import { open, importFile, FIX, OUT, section, ok, finish } from './lib.mjs'
const all = JSON.parse(fs.readFileSync(path.join(FIX, 'cut/manifest.json')))
// Два собственных грубых полигона Unsplash оставлены в диагностике, строгие пороги — на опубликованной GT.
const entries = all.filter(e => e.id.endsWith('00000') && !['photo-house-00000', 'photo-tree-00000'].includes(e.id) && (!process.env.CUT_CASES || process.env.CUT_CASES.split(',').some(id => e.id.includes(id))))
const app = await open({ viewport: { width: 1512, height: 1100 } })
const rows = []
try {
  section('Один клик и двадцать исправлений на опубликованной разметке')
  for (const [i, entry] of entries.entries()) {
    await importFile(app.page, path.join(FIX, 'cut', entry.image), i + 1)
    await app.page.evaluate(() => { const s = window.__editor.getState(); window.__edit.openCutout(s.clips.at(-1).id) })
    await app.page.waitForFunction(() => !!window.__editor.getState().cut.subjectId)
    const row = await app.page.evaluate(async entry => (await import('/e2e/cut-quality-browser.ts')).quality(entry), entry)
    for (const snapshot of row.snapshots) fs.writeFileSync(path.join(OUT, `v2-c1-native-${snapshot.phase}-${entry.id}.png`), Buffer.from(snapshot.png.split(',')[1], 'base64'))
    delete row.snapshots
    rows.push(row)
    const threshold = entry.id.includes('tree') && !entry.id.includes('bmx') ? .75 : .85
    ok(row.curve[0] >= threshold, `${entry.id}: первый клик ${row.curve[0]?.toFixed(4)}, порог ${threshold}`)
    ok(row.curve.at(-1) >= .92, `${entry.id}: после 20 ${row.curve.at(-1)?.toFixed(4)}, порог 0.92`)
    const drop = Math.max(0, ...row.curve.slice(1).map((v, k) => row.curve[k] - v))
    ok(drop <= .02, `${entry.id}: наибольшее падение ${drop.toFixed(4)}, предел 0.02`)
    console.log('  кривая', row.curve.map(v => v.toFixed(4)).join(' '))
    await app.shot(`v2-c1-quality-${entry.id}`)
    await app.page.evaluate(() => window.__edit.closeCutout())
  }
  const fast = rows.filter(r => { const i = r.curve.findIndex(v => v >= .9); return i >= 0 && i < 3 }).length
  ok(fast > rows.length / 2, `NoC@90 ≤3 на большинстве: ${fast}/${rows.length}`)
  ok(app.errors.length === 0, 'нет ошибок консоли')
  const suffix = process.env.CUT_CASES ? `-${process.env.CUT_CASES.replace(/[^a-z0-9-]/gi, '-')}` : ''
  fs.writeFileSync(path.join(OUT, `c1-quality${suffix}.json`), JSON.stringify({ rows, errors: app.errors }, null, 2))
} finally { await app.close() }
finish()
