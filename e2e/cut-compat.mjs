// C1: настоящий автоматический вырез и края до байта против прошлого коммита; старые проекты.
import path from 'node:path'
import { open, importFile, ok, section, finish, FIX } from './lib.mjs'

const current = await open({ viewport: { width: 1512, height: 1100 } })
const baseline = await open({ url: process.env.C1_BASELINE_URL ?? 'http://localhost:5175/', viewport: { width: 1512, height: 1100 } })
const done = (page, id, layer = 'fine') => page.waitForFunction(({ id, layer }) => {
  const s = window.__editor.getState()
  return s.runtime[id]?.phase === 'error' || s.runtime[id]?.phase === 'idle' && window.__masks.has(id, 0, layer)
}, { id, layer }, { timeout: 180000 })
const digest = (page, id, layer) => page.evaluate(async ({ id, layer }) => {
  const bytes = window.__masks.packed(id, 0, layer)
  if (!bytes) return null
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('')
}, { id, layer })

try {
  section('Главный объект, без изменений')
  const ids = []
  for (const app of [current, baseline]) {
    await importFile(app.page, path.join(FIX, 'm2-portrait.jpg'), 1)
    const id = await app.page.evaluate(() => {
      const clip = window.__editor.getState().clips[0]
      window.__edit.openCutout(clip.id)
      window.__engine.removeSubject(window.__editor.getState().cut.subjectId)
      return window.__engine.createSubject(clip.id, 'auto').id
    })
    await done(app.page, id)
    ids.push(id)
  }
  const auto = await digest(current.page, ids[0], 'fine'), oldAuto = await digest(baseline.page, ids[1], 'fine')
  ok(auto?.length === 64 && oldAuto?.length === 64, 'оба коммита посчитали настоящий BEN2 на фотографии')
  ok(auto === oldAuto, 'главный объект — маска до байта как у прошлого коммита')

  section('Уточнение краёв с одинаковой настоящей входной маской')
  const coarse = await current.page.evaluate(async () => {
    const s = window.__editor.getState(), clip = s.clips[0]
    const out = await window.__engine.selectAt(clip.assetId, 0, { x: .5, y: .45, label: 1 })
    const { pack } = await import('/src/workers/compose.ts')
    const { objectVariant } = await import('/src/lib/cutRefine.ts')
    const pixels = out.masks[objectVariant(out.masks)].pixels
    if (pixels.length !== out.width * out.height) throw new Error('Нет настоящей входной маски SAM')
    return { bytes: [...new Uint8Array(pack(pixels))], w: out.width, h: out.height }
  })
  const tracked = []
  for (const app of [current, baseline]) {
    const id = await app.page.evaluate(({ bytes, w, h }) => {
      const S = window.__editor, clip = S.getState().clips[0]
      for (const s of [...S.getState().subjects]) window.__engine.removeSubject(s.id)
      const sub = window.__engine.createSubject(clip.id, 'tracked')
      S.setState(x => ({ subjects: x.subjects.map(s => s.id === sub.id ? { ...s, anchor: 0, keyframes: [{ frame: 0, points: [{ x: .5, y: .45, label: 1 }], box: null }] } : s) }))
      window.__masks.register(sub.id, w, h)
      window.__masks.set(sub.id, 0, 'coarse', new Uint8Array(bytes).buffer)
      window.__engine.resetEngine()
      window.__engine.refineSubject(sub.id, true)
      return sub.id
    }, coarse)
    await done(app.page, id)
    tracked.push(id)
  }
  ok(await digest(current.page, tracked[0], 'coarse') === await digest(baseline.page, tracked[1], 'coarse'), 'у уточнения одна и та же реальная маска SAM')
  ok(await digest(current.page, tracked[0], 'fine') === await digest(baseline.page, tracked[1], 'fine'), 'уточнение краёв BEN2 — до байта как у прошлого коммита')

  section('Настоящий старый вырез на точках и рамке')
  const legacyId = tracked[1]
  await baseline.page.evaluate(id => {
    window.__oldPrediction = window.__editor.getState().lastPredict
    window.__engine.addPoint(id, 0, { x: .5, y: .35, label: 1 })
  }, legacyId)
  await baseline.page.waitForFunction(() => window.__editor.getState().lastPredict !== window.__oldPrediction, null, { timeout: 120000 })
  await baseline.page.evaluate(id => {
    window.__oldPrediction = window.__editor.getState().lastPredict
    window.__engine.setBox(id, 0, { x0: .1, y0: .05, x1: .9, y1: .98 })
  }, legacyId)
  await baseline.page.waitForFunction(() => window.__editor.getState().lastPredict !== window.__oldPrediction, null, { timeout: 120000 })
  const legacy = await baseline.page.evaluate(id => {
    const sub = window.__editor.getState().subjects.find(s => s.id === id)
    return { sub, dims: window.__masks.dims(id), packed: [...new Uint8Array(window.__masks.packed(id, 0, 'coarse'))] }
  }, legacyId)
  ok(legacy.sub.keyframes[0].points.length === 2 && !!legacy.sub.keyframes[0].box && !legacy.sub.keyframes[0].edits, 'прошлый код создал вырез старого формата настоящей сетью')
  const id = await current.page.evaluate(({ sub, dims, packed }) => {
    const S = window.__editor, clip = S.getState().clips[0]
    window.__engine.resetEngine()
    const revived = { ...sub, clipId: clip.id, assetId: clip.assetId, detail: false }
    S.setState({ subjects: [revived], runtime: {}, cut: { ...S.getState().cut, clipId: null, subjectId: null } })
    window.__masks.register(revived.id, dims.w, dims.h)
    window.__masks.set(revived.id, 0, 'coarse', new Uint8Array(packed).buffer)
    window.__masks.touch()
    return revived.id
  }, legacy)
  const oldHash = await digest(current.page, id, 'coarse')
  await current.page.evaluate(() => window.__persist.flush())
  await current.page.reload()
  await current.page.waitForFunction(() => !!window.__cutSelect && window.__editor.getState().subjects.length === 1)
  ok(await digest(current.page, id, 'coarse') === oldHash, 'маска старого проекта после перезагрузки прежняя до байта')
  ok(await current.page.evaluate(() => !window.__editor.getState().subjects[0].keyframes[0].edits), 'обычное открытие старого проекта не меняет его данные')
  await current.page.evaluate(() => window.__edit.openCutout(window.__editor.getState().clips[0].id))
  ok(await current.page.evaluate(() => {
    const k = window.__editor.getState().subjects[0].keyframes[0]
    return k.edits?.length === 3 && k.edits[0].kind === 'box' && !k.result
  }), 'старые точки и рамка превращены в правки без пересчёта маски')
  ok(await digest(current.page, id, 'coarse') === oldHash, 'открытие окна не пересчитывает старый вырез')
  const r = await current.page.locator('[data-cut-preview]').boundingBox()
  await current.page.mouse.click(r.x + r.width * .5, r.y + r.height * .45)
  await current.page.waitForFunction(() => !!window.__editor.getState().subjects[0].keyframes[0].result, null, { timeout: 120000 })
  ok(await current.page.evaluate(() => window.__editor.getState().subjects[0].keyframes[0].edits.length === 4), 'новый выбор работает поверх старого проекта и сохраняет прежние правки')
  await current.page.keyboard.press('Meta+z')
  ok(await digest(current.page, id, 'coarse') === oldHash, 'локальная отмена возвращает старую маску до байта')
  await current.shot('v2-c1-legacy')
  ok(current.errors.length === 0 && baseline.errors.length === 0, `оба коммита без ошибок консоли: ${[...current.errors, ...baseline.errors].join(' | ')}`)
} finally { await current.close(); await baseline.close(); finish() }
