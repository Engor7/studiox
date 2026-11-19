// A9: все готовые карусели, движение, одна отмена, библиотека мышью и сохранение.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout && !!window.__groups)
  await h.reset([1080, 1920])
  const original = await h.photo()
  const photos = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return Array.from({ length: 7 }, (_, i) => {
      const canvas = document.createElement('canvas')
      canvas.width = 300
      canvas.height = 400
      const ctx = canvas.getContext('2d'), height = image.height * (0.65 + i * 0.045), width = height * 0.75
      ctx.drawImage(image, (image.width - width) * i / 6, image.height - height, width, height, 0, 0, 300, 400)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, original)
  await h.reset([1080, 1920])
  const ids = []
  for (const [i, data] of photos.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Фото ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })
    await h.page.waitForFunction(count => window.__editor.getState().clips.length === count && !window.__editor.getState().importing, i + 1)
    ids.push(await h.ev(() => window.__editor.getState().clips.at(-1).id))
  }
  for (const id of ids) await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), base = window.__project.baseSize(s.assets[c.assetId], s.project)
    window.__keys.writeProp(id, 'position', [s.project.width / 2, s.project.height / 2, 0])
    window.__keys.writeProp(id, 'scale', [300 / base.w, 400 / base.h, 1])
    s.updateClip(id, { start: 0, duration: 4 })
  }, id)
  await h.select(ids)
  const group = await h.ev(() => window.__groups.groupSelection())
  const presets = await h.ev(async () => {
    const { LAYOUT_PRESETS } = await import('/src/lib/layoutPresets.ts')
    return LAYOUT_PRESETS.map(p => ({ id: p.id, speed: p.values.speed ?? 0 }))
  })
  const apply = id => h.ev(async ({ group, id }) => (await import('/src/lib/layoutPresets.ts')).applyLayoutPreset(group, id), { group, id })
  const format = size => h.ev(({ group, ids, size }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === group)
    s.setProject({ width: size[0], height: size[1] })
    window.__keys.writeProp(group, 'position', [size[0] / 2, size[1] / 2, c.props.position.v[2]])
    for (const id of ids) {
      const child = s.clips.find(c => c.id === id), base = window.__project.baseSize(s.assets[child.assetId], window.__editor.getState().project)
      window.__keys.writeProp(id, 'position', [size[0] / 2, size[1] / 2, 0])
      window.__keys.writeProp(id, 'scale', [300 / base.w, 400 / base.h, 1])
    }
  }, { group, ids, size })
  const frames = [], moving = [], details = []
  let cell = null, cellKept = true

  section('Пятнадцать готовых каруселей')
  for (const [i, p] of presets.entries()) {
    const applied = await apply(p.id)
    const c = await h.clip(group)
    cell ??= c.props['lay.cell']
    cellKept &&= JSON.stringify(c.props['lay.cell']) === JSON.stringify(cell)
    await h.snap('current', 20)
    const lit = (await h.stats('current')).lit
    const diff = i ? (await h.diff('previous', 'current')).count : 1
    frames.push(applied && lit > 0.03 && diff > 0)
    details.push(`${p.id}: ${(lit * 100).toFixed(1)}%, Δ${diff}`)
    if (['reel', 'spiral', 'deck', 'ring'].includes(p.id)) await h.png(`v3-a9-${p.id}`, 20)
    await h.ev(() => { window.__snaps.previous = window.__snaps.current })
    if (p.speed) {
      await h.snap('move10', 10)
      await h.snap('move40', 40)
      const diff = (await h.diff('move10', 'move40')).count
      moving.push({ id: p.id, diff })
    }
  }
  ok(presets.length === 15 && frames.every(Boolean), `все 15 вариантов непустые (>3%) и разные: ${details.join('; ')}`)
  ok(moving.every(p => p.diff > 0), `варианты со скоростью движутся: ${moving.map(p => `${p.id} Δ${p.diff}`).join('; ')}`)
  ok(cellKept && JSON.stringify(cell.v) === '[300,400,0]', 'размер ячейки 300×400 сохраняется при каждом выборе')

  const column = await h.ev(({ group, ids }) => {
    const s = window.__editor.getState()
    return ids.every(id => {
      const c = s.clips.find(c => c.id === id), fx = c.effects.find(e => e.type === 'lumen')
      return fx && c.props[`fx:lumen:${fx.id}.amount`]?.keys.length > 0 && c.effects.filter(e => e.type === 'lumen').length === 1
    })
  }, { group, ids })
  await apply('wall')
  const build = (await h.clip(group)).props['lay.build'].keys
  await apply('ring')
  const ring = await h.clip(group), dof = ring.effects.find(e => e.type === 'dof')
  ok(column && build.length === 2 && build[0].f === 0 && build[1].f === 30 && dof && Math.abs(ring.props[`fx:dof:${dof.id}.focus`].v - (ring.props.position.v[2] - ring.props['lay.radius'].v)) < 0.01,
    'световые сгибы с ключами, секундная сборка и фокус на передней карточке настроены')
  await h.stable(25)

  section('Широкий кадр и одна отмена')
  await format([1920, 1080])
  const wide = []
  for (const p of presets) {
    await apply(p.id)
    await h.snap('wide', 20)
    wide.push({ id: p.id, lit: (await h.stats('wide')).lit })
  }
  ok(wide.every(p => p.lit > 0.03), `все варианты видимы в 1920×1080: ${wide.map(p => `${p.id} ${(p.lit * 100).toFixed(1)}%`).join('; ')}`)
  const before = await h.ev(() => JSON.stringify(window.__editor.getState().clips))
  await apply('orbit')
  await h.undo()
  ok(await h.ev(before => JSON.stringify(window.__editor.getState().clips) === before, before), 'одна отмена возвращает все слои, раскладку, эффекты и ключи')

  section('Библиотека настоящей мышью и перезагрузка')
  await format([1080, 1920])
  await h.ev(group => {
    const s = window.__editor.getState()
    window.__playback.seek(20 / 30)
    s.setSelection([group])
  }, group)
  await apply('deck')
  await h.page.locator('[data-layout-presets]').click()
  const dialog = h.page.locator('[data-layout-presets-window]')
  await dialog.waitFor({ state: 'visible' })
  ok(await dialog.locator('[data-layout-preset]').count() === 15, 'кнопка открывает окно с 15 плитками')
  await h.shot('v3-a9-window')
  await dialog.getByRole('button', { name: 'Орбита', exact: true }).click()
  ok((await h.clip(group)).layout.kind === 'circle' && await dialog.count() === 0, 'плитка «Орбита» выбирает круг и закрывает окно')
  await apply('ring')
  await h.reloadKeeps(20)
})
