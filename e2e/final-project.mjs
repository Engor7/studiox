// Сцена финальной приёмки. Вызывается внутри настоящей страницы, использует только код редактора.
export async function buildFinalProject(input) {
  const S = window.__editor, P = window.__project
  const { addEffect } = await import('/src/lib/effects.ts')
  const { addMask, updateMask, setAdjustArea, setMatte } = await import('/src/lib/maskEdit.ts')
  const { addBehavior } = await import('/src/lib/behaviorActions.ts')
  const { splitProp } = await import('/src/lib/splitAxes.ts')
  const { makeAnim } = await import('/src/lib/enterExit.ts')
  const { attachToNewNull } = await import('/src/lib/groups.ts')
  const { applyLadder, ladderSteps } = await import('/src/lib/ladder.ts')
  const { addSubtitleFolder, autoBreaks } = await import('/src/lib/subtitles.ts')
  const { styledDoc, subtitleStyles } = await import('/src/lib/subtitleStyles.ts')
  const { ensureFonts } = await import('/src/lib/text.ts')
  const { propDef } = await import('/src/lib/props.ts')
  const project = { ...P.DEFAULT_PROJECT, width: 1920, height: 1080, fps: 60, fpsAuto: false, quality: 2, motionBlur: true, background: '#10131b' }
  S.setState({ project, clips: [], selection: [], range: null, time: 0, previewQuality: 1 / 3, rowView: {}, sectionOpen: {}, maskSel: null, fxEdit: null, keySelection: new Set(), graphOpen: false, projectName: 'Финал StudioX · 4K 60', stageView: { scale: null, ox: 0, oy: 0 } })
  const prop = (id, path, v, keys = [], ease = { kind: 'linear' }) => {
    const c = S.getState().clips.find(c => c.id === id)
    if (!propDef(path, c.kind)) throw new Error(`Неизвестное свойство ${id}: ${path}`)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, v], i) => ({ id: `${id}-${path}-${i}`, f, v, ease })) } } })
  }
  const add = c => { S.setState({ clips: [...S.getState().clips, { ...c, track: c.track || c.id }] }); return c.id }
  const shape = (id, start, duration, values, extra = {}) => add(P.newShapeClip(project, start, { id, track: id, duration, name: id, ...extra }, values))
  const text = (id, start, duration, value, values, extra = {}) => add(P.newTextClip(project, start, { id, track: id, duration, name: value, text: value, ...extra }, values))
  const video = (id, assetId, start, duration, values = {}, extra = {}) => add(P.newVideoClip(project, S.getState().assets[assetId], start, { id, track: id, duration, muted: true, ...extra }, values))
  const image = (id, assetId, start, duration, values, extra = {}) => add(P.newImageClip(project, S.getState().assets[assetId], start, { id, track: id, duration, ...extra }, values))
  const fx = (id, type, values = {}) => {
    const eid = addEffect(id, type)
    if (!eid) throw new Error(`Неизвестный эффект ${type}`)
    for (const [path, v] of Object.entries(values)) prop(id, `fx:${type}:${eid}.${path}`, v)
    return eid
  }
  const clip = id => S.getState().clips.find(c => c.id === id)
  const retain = (c, start, duration, values) => {
    add({ ...c, start, duration, parent: null, track: c.id })
    for (const [path, v] of Object.entries(values)) prop(c.id, path, v)
    window.__engine.syncClipSubjects(c.id)
    return c.id
  }

  video('flower', input.flower, 0, 4)
  const blur = fx('flower', 'gaussBlur', { amount: 1.5, vignette: 1 })
  const film = fx('flower', 'film', { mix: .2, vignette: 1 })
  S.getState().updateClip('flower', { effects: clip('flower').effects.map(e => e.id === film ? { ...e, vignetteFrom: blur } : e) })
  const radial = fx('flower', 'radialBlur', { zoom: 0 })
  prop('flower', `fx:radialBlur:${radial}.zoom`, 0, [[0, 0], [90, .12], [180, 0]])
  add(P.newAdjustClip(project, 0, { id: 'grade', track: 'grade', duration: 4, scope: 'track', scopeTrack: 'flower' }))
  fx('grade', 'colorCorrect', { exposure: .12, contrast: .08 })
  fx('grade', 'lut', { look: 2, amount: .35 })
  setAdjustArea('grade', true)
  const area = clip('grade').masks.find(m => m.area)
  prop('grade', `mask:${area.id}.size`, [1500, 850, 0])
  prop('grade', `mask:${area.id}.feather`, 120)

  shape('glass-plate', 0, 4, { position: [960, 280, 0], size: [1200, 180, 0], radius: 32, fill: [.02, .04, .08, .45] }, { fxTarget: 'back' })
  const plateBlur = fx('glass-plate', 'gaussBlur', { amount: 18 })
  fx('glass-plate', 'noise', { amount: .08 })
  const brush = addMask('glass-plate', 'brush', { w: 1200, h: 180 }, plateBlur)
  updateMask('glass-plate', brush, { strokes: [{ pts: [-470, -20, 460, -20], size: 120, erase: false }, { pts: [-450, 40, 480, 40], size: 120, erase: false }] })
  prop('glass-plate', `mask:${brush}.fusion`, 40)
  prop('glass-plate', `mask:${brush}.feather`, 12)
  text('title', 0, 4, 'Свет. Движение. История.', { position: [960, 280, 0], fontSize: 68, textColor: [1, 1, 1, 1] }, { enter: makeAnim('text-rise', 40) })

  image('particles', input.photo, 0, 3, { position: [1550, 650, 0], scale: [.22, .22, 1] })
  const ascii = fx('particles', 'ascii', { style: 11, pSplash: 1.4, pReach: .7, pBehavior: 1, pSpeed: 1, bgMode: 4 })
  prop('particles', `fx:ascii:${ascii}.pDisperse`, 0, [[0, 0], [100, 0], [170, 1]])
  const line = add(P.newLineClip(project, 0, { id: 'line', track: 'line', duration: 4, name: 'Линия · прорисовка', enter: makeAnim('draw', 90) }, { position: [960, 520, 0], scale: [.7, .6, 1], strokeWidth: 7, strokeColor: [.56, .94, .82, 1] }))
  shape('pixels', 0, 4, { position: [250, 800, 0], size: [100, 100, 0], fill: [.9, .5, .25, 1] })
  fx('pixels', 'pixels', { size: 24, gap: .3, mFlicker: .8, fkAlpha: 1, fkHue: .4 })
  addBehavior('pixels', 'opacity', 'flicker')

  image('pen-photo', input.photo, 1, 2, { position: [390, 650, 0], scale: [.23, .23, 1] })
  const pen = addMask('pen-photo', 'path', { w: 900, h: 650 })
  updateMask('pen-photo', pen, { closed: true })
  const path = [-450, -300, 0, 0, 0, 0, 450, -300, 0, 0, 0, 0, 450, 300, 0, 0, 0, 0, -450, 300, 0, 0, 0, 0]
  prop('pen-photo', `mask:${pen}.path`, path, [[0, path], [90, path.map((v, i) => i % 6 < 2 ? v * .8 : v)]])
  image('freeze-copy', input.freezeCopy, 2, 1, { position: [700, 650, 0], scale: [.2, .2, 1] })
  retain(input.freezeCut, 2.5, 1, { position: [1100, 650, 0], scale: [.2, .2, 1] })
  retain(input.photoCut, 3, 1, { position: [500, 650, 0], scale: [.35, .35, 1] })

  text('video-type', 3, 1, 'STUDIOX', { position: [1420, 650, 0], fontSize: 160 }, { enter: makeAnim('text-rise', 30) })
  video('inside-type', input.flower, 3, 1, { position: [1420, 650, 0], scale: [.5, .5, 1] })
  setMatte(['inside-type'], 'video-type')
  const { addLibraryShape } = await import('/src/lib/shapeLibrary.ts')
  S.setState({ time: 3, selection: [] })
  await addLibraryShape('star', [960, 540, 0])
  const star = S.getState().selection.at(-1)
  S.getState().updateClip(star, { duration: 1 })
  prop(star, 'size', [240, 240, 0])
  video('star-video', input.flower, 3, 1, { position: [960, 540, 0], scale: [.3, .3, 1] })
  setMatte(['star-video'], clip(star).track)

  const badges = []
  for (let i = 0; i < 3; i++) {
    const id = `badge-${i}`
    badges.push(shape(id, 0, 3, { position: [650 + i * 300, 900, 0], size: [180, 70, 0], fill: [.14, .55 + .12 * i, .55, 1], radius: 20 }, { enter: { ...makeAnim('fade', 45), origin: { x: 200, y: 150 }, bend: .65, finish: { kind: 'overshoot', amount: .2, count: 1 } } }))
  }
  const { index } = ladderSteps(badges, badges.at(-1))
  S.setState({ clips: applyLadder(S.getState().clips, index, 'body', 10, 60) })
  const nullId = attachToNewNull(badges)
  prop(nullId, 'position', clip(nullId).props.position.v, [[0, clip(nullId).props.position.v], [150, clip(nullId).props.position.v.map((v, i) => i === 1 ? v - 25 : v)]])
  shape('axes', 1, 2.5, { position: [1630, 340, 0], size: [170, 100, 0], rotation: [8, 0, -8], fill: [.7, .25, .95, 1] }, { tool3d: true })
  S.setState({ clips: S.getState().clips.map(c => c.id === 'axes' ? splitProp(c, 'rotation') : c) })
  prop('axes', 'rotation@y', 0, [[0, 0], [45, 40]])
  addBehavior('axes', 'rotation@y', 'loop')
  prop('axes', 'scale', [.8, .8, 1], [[0, [.6, .6, 1]], [90, [1, 1, 1]]], { kind: 'fn', fn: 'outElastic', amount: .3, count: 3 })

  retain(input.carBase, 4, 2, { position: [960, 540, 0] })
  text('car-title', 4, 2, 'Движение', { position: [960, 300, 0], fontSize: 150 }, { enter: makeAnim('fade', 35) })
  retain(input.carCut, 4, 2, { position: [960, 540, 0] })
  fx(input.carCut.id, 'colorCorrect', { saturation: .2, contrast: .12 })
  prop(input.carBase.id, 'opacity', 1, [[0, 0], [30, 0], [60, 1]])
  prop(input.carCut.id, 'opacity', 1, [[0, 0], [20, 1]])
  retain(input.personBase, 6, 2, { position: [960, 540, 0] })
  text('behind-person', 6, 2, 'В КАДРЕ', { position: [960, 470, 0], fontSize: 200, textColor: [1, .9, .35, 1] }, { enter: makeAnim('fade', 24) })
  retain(input.personCut, 6, 2, { position: [960, 540, 0] })
  prop(input.personBase.id, 'opacity', 1, [[0, 0], [18, 0], [48, 1]])
  prop(input.personCut.id, 'opacity', 1, [[0, 0], [12, 1]])

  const styles = subtitleStyles(project)
  for (const [lang, words, source, style] of [['ru', input.ru, input.ruAudio, 'background'], ['en', input.en, input.enAudio, 'one']]) {
    const start = lang === 'ru' ? 0 : 4
    const a = S.getState().assets[source]
    const c = P.newSoundClip(project, a, start, { id: `speech-${lang}`, track: `speech-${lang}`, duration: 3 })
    add(c)
    const doc = styledDoc({ lang, model: lang === 'ru' ? 'gigaam-v3' : 'parakeet-tdt-v3', words, breaks: autoBreaks(words), source: { clipIds: [c.id], tracks: [c.track] } }, styles.find(s => s.id === style))
    const out = addSubtitleFolder(S.getState().clips, doc, [c], project)
    S.setState({ clips: out.clips })
  }
  add(P.newSoundClip(project, S.getState().assets[input.music], 0, { id: 'music', track: 'music', duration: 8 }))
  prop('music', 'volume', .08)
  fx('music', 'a-eq', { lowCut: 100 })
  fx('music', 'a-reverb', { mix: .08 })
  const sfx = S.getState().assets[input.sfx]
  add(P.newSoundClip(project, sfx, .2, { id: 'sfx', track: 'sfx', duration: Math.min(.6, sfx.duration) }))
  prop('sfx', 'volume', .3)
  fx('sfx', 'a-echo', { mix: .15 })
  S.setState({ selection: [], maskSel: null, fxEdit: null, time: 0 })
  window.__playback.syncClips()
  await ensureFonts(S.getState().clips)
  window.__history.resetHistory()
  return { ids: S.getState().clips.map(c => c.id), brush, pen, nullId, badges, line, area: area.id }
}
