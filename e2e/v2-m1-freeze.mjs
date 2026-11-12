// M1: настоящий кадр, PNG без потерь, монтаж и сохранение обычного фотослоя.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, finish, fixtures, hookPng, importFile, near, ok, open, OUT, FIX, psnrOf, section } from './lib.mjs'

const { video } = fixtures()
const large = path.join(FIX, 'm1-large.mp4')
const rotated = path.join(FIX, 'm1-rotated.mp4')
if (!fs.existsSync(large)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=2560x1440:rate=30:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', large])
if (!fs.existsSync(rotated)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-display_rotation:v:0', '90', '-i', video, '-c', 'copy', rotated])
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(350)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const snapshot = () => ev(() => JSON.stringify(window.__editor.getState().clips))
const seek = (t) => ev((t) => window.__playback.seek(t + 1e-4), t)
const freeze = (id, mode) => ev(({ id, mode }) => window.__edit.freezeFrame(id, mode), { id, mode })
const selected = () => ev(() => window.__editor.getState().selection.at(-1))
const saveFrame = (key, n) => ev(async ({ key, n }) => {
  window.__m1 ??= {}
  window.__m1[key] = (await window.__frame.framePixels(n)).data
}, { key, n })
const diff = (key, n) => ev(async ({ key, n }) => {
  const a = window.__m1[key], b = (await window.__frame.framePixels(n)).data
  let max = 0, sum = 0
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); max = Math.max(max, d); sum += d }
  return { max, mean: sum / a.length }
}, { key, n })
const hash = (n) => ev(async (n) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(n)).data))].join(','), n)
let source
const reset = async (start = 1) => {
  const id = await ev(({ source, start }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), range: null, zoom: null, graphOpen: false, graphFocus: null })
    S.getState().setProject({ width: 540, height: 960, quality: 1, fps: 30, fpsAuto: false, motionBlur: false, background: '#000000' })
    const a = S.getState().assets[source]
    const c = window.__project.newVideoClip(S.getState().project, a, start)
    S.getState().addClip(c)
    window.__playback.syncClips()
    window.__playback.seek(start + 2 + 1e-4)
    return c.id
  }, { source, start })
  await wait()
  return id
}
try {
  await importFile(page, video, 1)
  source = await ev(() => window.__editor.getState().clips[0].assetId)

  section('Копией сверху: тот же кадр, свойства и одна отмена')
  let id = await reset()
  await saveFrame('original', 90)
  const original = await snapshot()
  await freeze(id, 'copy')
  let photo = await selected()
  let c = await clip(photo)
  let delta = await diff('original', 90)
  ok(delta.max <= 1, `кадр PNG равен видео, включая верх и низ: max ${delta.max}`)
  ok((await diff('original', 91)).max <= 1, 'фото остаётся тем же кадром на следующем кадре проекта')
  const copyInfo = await ev(({ id, photo }) => {
    const s = window.__editor.getState(), v = s.clips.find((c) => c.id === id), p = s.clips.find((c) => c.id === photo), a = s.assets[p.assetId]
    return { v: JSON.stringify([v]), above: window.__tracks.trackIds(s.clips).indexOf(p.track) > window.__tracks.trackIds(s.clips).indexOf(v.track), kind: a.kind, type: a.file.type, name: a.file.name, size: [a.bitmap.width, a.bitmap.height] }
  }, { id, photo })
  ok(copyInfo.v === original && copyInfo.above && c.start === 3 && c.duration === 3, 'видео до байта прежнее, фото строкой выше [3, 6)')
  ok(copyInfo.kind === 'image' && copyInfo.type === 'image/png' && !/[:/]/.test(copyInfo.name) && copyInfo.size.join() === '540,960', `обычный PNG полного размера: ${copyInfo.name}`)
  await page.keyboard.press('Meta+KeyZ')
  ok(await snapshot() === original && (await diff('original', 90)).max === 0, 'одна ⌘Z возвращает клипы и кадр до байта')
  ok((await diff('original', 91)).mean > 0.1, 'после отмены видео снова движется, соседний кадр отличается')
  await page.keyboard.press('Meta+Shift+KeyZ')
  ok((await diff('original', 90)).max <= 1, 'повтор возвращает фото')

  section('Наследование ключей, 3D, обрезки, эффектов и материала')
  id = await reset()
  await ev((id) => {
    const S = window.__editor
    const props = { ...S.getState().clips.find((c) => c.id === id).props }
    const keyed = (v0, v1) => ({ v: v0, keys: [v0, v1].map((v, i) => ({ id: window.__anim.newKeyId(), f: i * 120, v, ease: window.__ease.LINEAR })) })
    props.position = keyed([245, 460, 0], [285, 500, 90])
    props.scale = keyed([0.65, 0.65, 1], [0.95, 0.95, 1])
    props.rotation = { v: [23, 31, 12], keys: [] }
    props.cropLeft = { v: 0.13, keys: [] }
    S.getState().updateClip(id, { props, blend: 'screen', tool3d: true, material: { receivesLight: false, castsShadow: false, receivesShadow: false } })
    const fx = window.__effects.addEffect(id, 'gaussBlur')
    const c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [`fx:gaussBlur:${fx}.amount`]: keyed(1, 5) } })
  }, id)
  await saveFrame('inherit', 90)
  ok(await ev((id) => window.__playback.source(window.__editor.getState().clips.find((c) => c.id === id))?.image instanceof HTMLVideoElement, id), 'эталон с ключами взят из оригинального видео, без миниатюры')
  const expected = await ev((id) => {
    const c = window.__editor.getState().clips.find((c) => c.id === id)
    // Звуковые свойства (громкость, с этапа 13 и панорама) у картинки не нужны
    return Object.fromEntries(Object.keys(c.props).filter((p) => p !== 'volume' && p !== 'pan').map((p) => [p, window.__anim.valueAt(c, p, 3 + 1e-6, 30)]))
  }, id)
  await freeze(id, 'copy')
  photo = await selected()
  c = await clip(photo)
  ok(Object.entries(expected).every(([path, v]) => JSON.stringify(c.props[path]?.v) === JSON.stringify(v)) && Object.values(c.props).every((p) => p.keys.length === 0) && c.animIn === 0, 'все общие значения и параметры эффектов заморожены без ключей')
  const propsInfo = await ev(({ id, photo }) => {
    const s = window.__editor.getState(), v = s.clips.find((c) => c.id === id), p = s.clips.find((c) => c.id === photo)
    return { same: ['material', 'blend', 'effects', 'fxOn', 'scaleLock', 'tool3d'].every((k) => JSON.stringify(v[k]) === JSON.stringify(p[k])), baseV: window.__project.baseSize(s.assets[v.assetId], s.project), baseP: window.__project.baseSize(s.assets[p.assetId], s.project) }
  }, { id, photo })
  // Для сравнения оставляем по одному слою: полупрозрачные края двух слоёв иначе складываются.
  await ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), id)
  delta = await diff('inherit', 90)
  ok(propsInfo.same && JSON.stringify(propsInfo.baseV) === JSON.stringify(propsInfo.baseP) && delta.max <= 1, `размер основы, материал, 3D, crop, blend, Гаусс: max ${delta.max}`)
  await shot('v2-m1-inherited')

  section('Вырезать: три части, своя строка, звук, края и группа')
  id = await reset()
  await ev((id) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().addClip(window.__project.newVideoClip(S.getState().project, S.getState().assets[c.assetId], 8, { id: 'later', duration: 1 }), { track: c.track })
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 8, { id: 'other', duration: 1 }))
    S.getState().select(id)
    window.__playback.seek(3 + 1e-4)
  }, id)
  await wait()
  await saveFrame('cut', 90)
  const beforeCut = await snapshot()
  await freeze(id, 'cut')
  photo = await selected()
  const cut = await ev(({ id, photo }) => {
    const s = window.__editor.getState(), original = s.clips.find((c) => c.id === id)
    const pieces = s.clips.filter((c) => c.track === original.track).sort((a, b) => a.start - b.start)
    const sound = s.clips.filter((c) => window.__project.isActive(c, 4) && window.__project.audible(s.clips, c, s.assets))
    return { pieces: pieces.map((c) => [c.kind, c.start, c.duration, c.srcIn ?? null]), other: s.clips.find((c) => c.id === 'other').start, silent: sound.length === 0, selected: s.selection[0] === photo }
  }, { id, photo })
  ok(JSON.stringify(cut.pieces) === JSON.stringify([['video', 1, 2, 0], ['image', 3, 3, null], ['video', 6, 4, 2], ['video', 11, 1, 0]]) && cut.other === 8, 'точные части [1,3), фото [3,6), видео [6,10); сдвигается только своя строка')
  ok(cut.silent && cut.selected, 'на фото звучащего клипа нет (audible), выделено фото')
  ok((await diff('cut', 90)).max <= 1 && (await diff('cut', 180)).max === 0, 'стык фото и первый кадр правой части равны исходному кадру t')
  await shot('v2-m1-three-parts', true)
  await hookPng(page, 90, path.join(OUT, 'v2-m1-junction.png'))
  await page.keyboard.press('Meta+KeyZ')
  ok(await snapshot() === beforeCut && (await diff('cut', 90)).max === 0, 'разрез, сдвиг и PNG отменяются одним шагом')
  await page.keyboard.press('Meta+Shift+KeyZ')
  ok((await diff('cut', 90)).max <= 1, 'повтор восстанавливает разрыв с фото')

  id = await reset()
  const audioId = await ev((id) => window.__audio.detachAudio(id), id)
  const audio = await clip(audioId)
  await seek(3)
  await freeze(id, 'cut')
  ok(JSON.stringify(await clip(audioId)) === JSON.stringify(audio), 'отделённый звук остаётся на месте до байта')

  for (const [t, start, videoStart] of [[1, 1, 4], [1 + 179 / 30, 7, 1]]) {
    id = await reset()
    await seek(t)
    await freeze(id, 'cut')
    const edge = await ev((id) => {
      const s = window.__editor.getState()
      return { p: s.clips.find((c) => c.kind === 'image'), v: s.clips.filter((c) => c.kind === 'video'), original: s.clips.find((c) => c.id === id) }
    }, id)
    ok(edge.p.start === start && edge.v.length === 1 && edge.original.start === videoStart && near(edge.original.duration, 6), `край ${t === 1 ? 'первый' : 'последний'}: фото ${start}, видео целое`)
  }
  id = await reset()
  const groupId = await ev((id) => {
    window.__editor.getState().select(id)
    const g = window.__groups.groupSelection()
    window.__editor.getState().updateClip(g, { name: 'Папка' })
    return g
  }, id)
  await saveFrame('group', 90)
  await freeze(id, 'cut')
  photo = await selected()
  const grouped = await ev(({ photo, groupId }) => {
    const s = window.__editor.getState()
    return { parent: s.clips.find((c) => c.id === photo).parent, end: window.__project.clipEnd(s.clips.find((c) => c.id === groupId)), same: s.clips.filter((c) => c.kind !== 'group').every((c) => c.parent === groupId) }
  }, { photo, groupId })
  ok(grouped.parent === groupId && grouped.same && grouped.end === 10 && (await diff('group', 180)).max === 0, 'папка наследуется, расширяется до правой части, кадр сохранён')

  section('Недоступные действия и асинхронное удаление слоя')
  id = await reset()
  for (const kind of ['outside', 'locked', 'missing']) {
    await ev(({ id, kind }) => {
      const S = window.__editor
      if (kind === 'outside') window.__playback.seek(0)
      else window.__playback.seek(3 + 1e-4)
      S.getState().updateClip(id, { locked: kind === 'locked' })
      if (kind === 'missing') S.setState((s) => ({ assets: { ...s.assets, [s.clips[0].assetId]: { kind: 'missing', id: s.clips[0].assetId, name: 'Потерян', width: 540, height: 960, meta: { kind: 'video', width: 540, height: 960, duration: 6 } } } }))
    }, { id, kind })
    const prev = await snapshot()
    await freeze(id, 'copy')
    ok(await snapshot() === prev && await ev((id) => !window.__edit.canFreezeFrame(window.__editor.getState().clips.find((c) => c.id === id), window.__editor.getState().time), id), `${kind}: действие недоступно и проект прежний`)
  }
  // Возвращаем настоящий материал, чтобы остальные сцены пользовались тем же исходником.
  await importFile(page, video, 2)
  source = await ev(() => window.__editor.getState().clips.at(-1).assetId)
  id = await reset()
  const removed = await ev(async (id) => {
    const job = window.__edit.freezeFrame(id, 'copy')
    window.__edit.removeClip(id)
    await job
    return window.__editor.getState().clips.length
  }, id)
  ok(removed === 0, 'удаление во время чтения кадра не оставляет половину операции')

  section('Вырез запечён в PNG и не требует нейросетей')
  id = await reset(0)
  await ev(async (id) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId]
    const sid = 'm1-mask', pixels = new Uint8Array(a.maskW * a.maskH)
    for (let y = 0; y < a.maskH; y++) for (let x = 0; x < a.maskW; x++) pixels[y * a.maskW + x] = Math.hypot(x - a.maskW / 2, y - a.maskH / 2) < a.maskW * 0.35 ? 255 : 0
    const packed = await new Response(new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    window.__masks.register(sid, a.maskW, a.maskH)
    for (let f = 58; f <= 62; f++) window.__masks.set(sid, f, 'coarse', packed)
    S.setState({ subjects: [{ id: sid, clipId: id, assetId: a.id, name: 'Вырез', color: '#fff', kind: 'tracked', start: 0, end: 179, keyframes: [], anchor: -1, detail: false, edge: 0.5, enabled: true }] })
    S.getState().updateClip(id, { cutout: { applied: true, matte: { ...window.__project.newCutout().matte, refine: false, temporal: 0, feather: 1, decontaminate: 0 } } })
    S.getState().setProject({ background: 'transparent' })
    window.__playback.seek(2 + 1e-4)
  }, id)
  await saveFrame('mask', 60)
  await freeze(id, 'copy')
  photo = await selected()
  await ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), id)
  delta = await diff('mask', 60)
  // M2 добавляет cutout всем фото; у запечённого стоп-кадра он пуст, без повторной маски.
  const alpha = await ev(async () => {
    const s = window.__editor.getState(), p = s.clips[0], a = s.assets[p.assetId]
    const cv = new OffscreenCanvas(a.width, a.height), ctx = cv.getContext('2d')
    ctx.drawImage(a.bitmap, 0, 0)
    const d = ctx.getImageData(0, 0, a.width, a.height).data
    return [d[3], d[(Math.floor(a.height / 2) * a.width + Math.floor(a.width / 2)) * 4 + 3], p.cutout === null]
  })
  ok(delta.max <= 2 && alpha.join() === '0,255,true', `вырез запечён, снаружи alpha 0, внутри 255: max ${delta.max}`)
  await shot('v2-m1-cutout')
  // Слой без маски на выбранном кадре: ни PNG, ни монтажа.
  await ev((id) => {
    const S = window.__editor
    const a = S.getState().assets[Object.values(S.getState().assets).find((a) => a.kind === 'video').id]
    const v = window.__project.newVideoClip(S.getState().project, a, 0, { id, track: 'missing-mask', cutout: { ...window.__project.newCutout(), applied: true } })
    S.setState({ clips: [v], selection: [id], subjects: [] })
    window.__playback.seek(2 + 1e-4)
  }, id)
  const noMask = await snapshot()
  await freeze(id, 'copy')
  ok(await snapshot() === noMask && await ev(() => window.__editor.getState().notice?.text === 'На этом кадре вырез ещё считается'), 'нет маски: понятная подсказка и проект не изменён')

  section('Полное разрешение и поворот метаданных')
  await reset(0)
  await ev(() => window.__editor.setState({ clips: [], selection: [] }))
  await importFile(page, large, 1)
  id = await selected()
  await seek(0.5)
  await freeze(id, 'copy')
  const size = await ev(() => {
    const s = window.__editor.getState(), p = s.clips.find((c) => c.kind === 'image'), a = s.assets[p.assetId]
    return [a.width, a.height, a.bitmap.width, a.bitmap.height]
  })
  ok(size.join() === '2560,1440,2560,1440', `полный размер большого видео: ${size}`)
  await ev(() => window.__editor.setState({ clips: [], selection: [] }))
  await importFile(page, rotated, 1)
  id = await selected()
  await ev(() => window.__editor.getState().setProject({ width: 960, height: 540, background: '#000000' }))
  await saveFrame('rotated', 60)
  await freeze(id, 'copy')
  photo = await selected()
  const rotatedSize = await ev((photo) => {
    const s = window.__editor.getState(), a = s.assets[s.clips.find((c) => c.id === photo).assetId]
    return [a.bitmap.width, a.bitmap.height]
  }, photo)
  await ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), id)
  delta = await diff('rotated', 60)
  ok(rotatedSize.join() === '960,540' && delta.max <= 1, `поворот файла 90°: ${rotatedSize}, max ${delta.max}`)

  section('Меню настоящей мышью, перезагрузка, папка, экспорт')
  id = await reset()
  await page.locator(`[data-clip="${id}"]`).click({ button: 'right' })
  await page.getByRole('button', { name: 'Стоп-кадр', exact: true }).last().hover()
  await shot('v2-m1-menu')
  ok(await page.getByRole('button', { name: 'Вырезать из видео', exact: true }).isVisible() && await page.getByRole('button', { name: 'Копией сверху', exact: true }).isVisible(), 'меню клипа содержит оба варианта')
  await page.getByRole('button', { name: 'Копией сверху', exact: true }).click()
  await page.waitForFunction(() => window.__editor.getState().clips.some((c) => c.kind === 'image'))
  photo = await selected()
  await ev((id) => window.__editor.getState().select(id), id)
  const timing = page.locator('[data-section="Время"]')
  if (await timing.count() && !await page.locator('[data-freeze-frame]').isVisible()) await timing.locator('button').first().click()
  await page.locator('[data-freeze-frame] button').scrollIntoViewIfNeeded()
  await page.locator('[data-freeze-frame] button').click()
  await shot('v2-m1-inspector')
  ok(await page.getByRole('button', { name: 'Вырезать из видео', exact: true }).isVisible(), 'кнопка инспектора открывает те же действия без дыр в сетке')
  await page.getByRole('button', { name: 'Вырезать из видео', exact: true }).click()
  await page.waitForFunction(() => window.__editor.getState().clips.filter((c) => c.kind === 'image').length === 2)
  photo = await selected()
  await saveFrame('saved', 90)
  const savedHash = await hash(90)
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame && !!window.__edit)
  ok(await hash(90) === savedHash, 'PNG и кадр переживают перезагрузку до байта')
  const folder = await ev(async () => {
    const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('e2e-m1', { create: true })
    await window.__folder.saveTo(dir)
    const media = await dir.getDirectoryHandle('media'), png = []
    for await (const [name, file] of media.entries()) if (name.endsWith('.png')) png.push((await file.getFile()).type)
    await window.__folder.openFrom(dir)
    return png
  })
  ok(folder.length === 2 && folder.every((type) => type === 'image/png') && await hash(90) === savedHash, 'настоящий каталог OPFS: PNG в материалах, открытие проекта даёт тот же кадр')
  await ev(() => window.__edit.changeFps(60))
  ok((await clip(photo)).start === 3 && (await clip(photo)).duration === 3 && await hash(180) === savedHash, 'смена частоты сохраняет время и кадр фото')
  await ev(() => window.__edit.changeFps(30))
  const split = await ev((photo) => {
    const S = window.__editor, right = window.__cuts.splitClip(photo, 4)
    const copy = window.__edit.duplicateClip(right)
    return { right: S.getState().clips.find((c) => c.id === right), copy: S.getState().clips.find((c) => c.id === copy) }
  }, photo)
  ok(split.right.kind === 'image' && split.copy.assetId === split.right.assetId && split.right.start === 4 && split.right.duration === 2, 'разрез и копия фото работают как у импортированной картинки')
  // Короткая сцена с фото, экспорт до кодирования должен совпасть до байта.
  await ev((photo) => {
    const S = window.__editor, p = S.getState().clips.find((c) => c.id === photo)
    S.setState({ clips: [{ ...p, parent: null, start: 0, duration: 0.2 }], selection: [] })
  }, photo)
  // Full HD: обычный пользовательский размер экспорта, вдвое больше тестовых логических единиц.
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await hookPng(page, 0, path.join(OUT, 'v2-m1-export-reference.png'))
  const exportMax = await ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), orig = proto.render, s = window.__editor.getState()
    let actual
    proto.render = function (sc) {
      const result = orig.call(this, sc)
      if (sc.time < 0.01 && this !== window.__comp) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        actual = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, actual)
        this.three.resetState()
      }
      return result
    }
    try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: [], format: 'mp4', quality: 'max', onProgress: () => {} }).promise }
    finally { proto.render = orig }
    const expected = (await window.__frame.framePixels(0)).data
    return Math.max(...[0, 1, 2, 3].map((channel) => {
      let max = 0
      for (let i = channel; i < expected.length; i += 4) max = Math.max(max, Math.abs(actual[i] - expected[i]))
      return max
    }))
  })
  ok(exportMax === 0, 'экспорт до кодирования равен превью до байта')
  const movie = path.join(OUT, 'v2-m1-export.mp4')
  const bytes = await ev(async () => {
    const s = window.__editor.getState()
    const { blob } = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: [], format: 'mp4', codec: 'avc', bitrate: 24e6, onProgress: () => {} }).promise
    return [...new Uint8Array(await blob.arrayBuffer())]
  })
  fs.writeFileSync(movie, Buffer.from(bytes))
  exportFrame(movie, 0, path.join(OUT, 'v2-m1-export-decoded.png'))
  const psnr = psnrOf(path.join(OUT, 'v2-m1-export-reference.png'), path.join(OUT, 'v2-m1-export-decoded.png'))
  ok(psnr > 35, `настоящий H.264: PSNR ${psnr.toFixed(2)} дБ`)
  ok(errors.length === 0, `нет ошибок в консоли: ${errors.length}`)
} finally {
  await app.close()
}
finish()
