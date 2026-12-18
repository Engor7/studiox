/// Действия над проектом, затрагивающие сразу несколько систем (слои, медиа, объекты выреза).
import { notify, useEditor } from '../store/editor'
import { probeAudio, probeVideo } from './media'
import { openImage } from './imageFile'
import { audible, canCut, clipDefaults, clipEnd, cloneClip, hasSound, hasSource, newCutout, newId, newImageClip, newModelClip, newVideoClip, srcEnd, srcTime } from './project'
import { dropModel, isModelFile, isOther3dFile, loadModel, OTHER_3D_MESSAGE, packModel, type PackedModel } from './model3d'
import { commitClip, copySubjects, createSubject, moveSubjects, registerAsset, removeClipSubjects, removeSubject, stopClip, syncClipSubjects } from './engine'
import { masks } from './masks'
import { copyMedia } from './persist/autosave'
import { playback } from './playback'
import { isObject } from './props'
import { thumbs } from './thumbs'
import { waveforms } from './waveform'
import { cloneTree, detachRemoved } from './groups'
import { sanitizeLinks } from './transform'
import { remapMattes } from './matte'
import { remapAdjustScopes } from './adjustScope'
import { normalize, siblingRows } from './tracks'
import { childLimits, effectiveLocked, growParents, withDescendants } from './tree'
import { frameStart, renderTime } from './timecode'
import { valueAt } from './anim'
import { captureFrame } from './stillFrame'
import { paste, shiftAfter, splitClip } from './cuts'
import { cutSiblings } from './cutRange'
import { videoPartAt } from './sameFile'
import { batchHistory, checkpoint } from './history'
import { resetCutSelection } from './cutSelect'
import { placeSound } from './soundLibrary'
import { clipboardImage } from './systemClipboard'
import type { AudioAsset, Clip, CutClip, ImageAsset, ImageClip, ModelAsset, VideoAsset, VideoClip } from './types'

const st = () => useEditor.getState()

export function canFreezeFrame(c: Clip, t: number, clips = st().clips, assets = st().assets) {
  return c.kind === 'video' && assets[c.assetId]?.kind === 'video' && !effectiveLocked(clips, c) && t >= c.start - 1e-4 && t < clipEnd(c) - 1e-4
}

export async function freezeFrame(clipId: string, mode: 'cut' | 'copy') {
  const s = st()
  const clip = s.clips.find((c) => c.id === clipId)
  const fps = s.project.fps || 30
  const t = frameStart(s.time, fps)
  if (!clip || clip.kind !== 'video' || !canFreezeFrame(clip, t)) return
  const asset = s.assets[clip.assetId]
  if (asset?.kind !== 'video') return
  if (mode === 'cut' && s.clips.some((c) => c.track === clip.track && effectiveLocked(s.clips, c))) {
    notify('На этой дорожке есть заблокированный клип')
    return
  }
  if (mode === 'cut' && Math.max(...s.clips.filter((c) => c.track === clip.track).map(clipEnd)) + 3 > childLimits(s.clips, clip).max + 1e-4) {
    notify('Для стоп-кадра не хватает места до следующей папки')
    return
  }
  playback.pause()
  try {
    const file = await captureFrame(clip, asset, renderTime(t, fps), s.subjects)
    const bitmap = await createImageBitmap(file)
    // За время декодирования мог смениться проект, слой, частота или материал: устаревший кадр не вставляем.
    if (st().session !== s.session || st().project !== s.project || st().clips !== s.clips || st().assets[asset.id] !== asset || !canFreezeFrame(clip, t)) {
      bitmap.close()
      return
    }
    const image: ImageAsset = { kind: 'image', id: newId('a'), file, name: file.name, bitmap, width: bitmap.width, height: bitmap.height }
    const inherited = Object.fromEntries(Object.keys(clipDefaults('image')).map((k) => [k, clip[k as keyof VideoClip]])) as Partial<ImageClip>
    const layer = newImageClip(s.project, image, t, { ...inherited, name: file.name.replace(/\.png$/, ''), start: t, duration: 3, animIn: 0, enter: null, exit: null, cutout: null })
    for (const path of Object.keys(clip.props)) {
      if (path in layer.props || path.startsWith('fx:')) layer.props[path] = { v: structuredClone(valueAt(clip, path, renderTime(t, fps), fps)), keys: [] }
    }
    checkpoint()
    useEditor.setState((x) => ({ assets: { ...x.assets, [image.id]: image } }))
    st().select(clipId)
    if (mode === 'cut') {
      // На последнем кадре вставляем после целого клипа, на первом — перед ним.
      const at = t >= clipEnd(clip) - 1 / fps - 1e-4 ? clipEnd(clip) : t
      layer.start = at
      splitClip(clipId, at)
      shiftAfter(new Set([clip.track]), at, 3)
      st().addClip(layer, { track: clip.track })
      if (clip.parent) {
        let clips = st().clips
        for (const c of clips.filter((c) => c.track === clip.track)) clips = growParents(clips, c.id, fps)
        useEditor.setState({ clips })
      }
    } else st().addClip(layer)
    checkpoint()
    copyMedia(image)
    playback.syncClips()
    return layer.id
  } catch (err) {
    notify(err instanceof Error ? err.message : 'Не удалось создать стоп-кадр')
  }
}

/** Смешанное выделение включает инструмент у всех объектов, повторное нажатие выключает. */
export function toggleTool3d(ids = st().selection) {
  const list = st().clips.filter((c) => ids.includes(c.id) && isObject(c))
  if (!list.length) return
  const tool3d = !list.every((c) => c.tool3d)
  const set = new Set(list.map((c) => c.id))
  useEditor.setState((s) => ({ clips: s.clips.map((c) => set.has(c.id) ? { ...c, tool3d } : c) }))
}

export const isVideoFile = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name)
export const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|tiff?)$/i.test(f.name)

export const isAudioFile = (f: File) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i.test(f.name)

let imports: { session: number; tail: Promise<void> } | null = null

/** Добавить пачку с одной позиции, выделить целиком и отменять одним шагом. at — место на таймлайне вместо плейхеда. */
export function importFiles(files: File[], at?: { t: number; track: string }) {
  const usable = files.filter((f) => isVideoFile(f) || isImageFile(f) || isAudioFile(f) || isModelFile(f))
  const foreign = files.filter(isOther3dFile)
  if (!usable.length) {
    if (files.length) useEditor.setState({ importError: foreign.length ? `${foreign.map((f) => f.name).join(', ')}: ${OTHER_3D_MESSAGE}` : `${files.map((f) => f.name).join(', ')}: такие файлы редактор не открывает` })
    return Promise.resolve()
  }
  const s = st(), session = s.session, start = at ? at.t : s.clips.length ? s.time : 0
  // Повторный drop ждёт предыдущий; новый проект не ждёт чтения файлов старого.
  if (imports?.session !== session) imports = { session, tail: Promise.resolve() }
  const queue = imports
  useEditor.setState({ importing: true, importError: null })
  const task = queue.tail.then(async () => {
    const assets: (ImageAsset | VideoAsset | AudioAsset | ModelAsset)[] = [], errors: string[] = foreign.map((f) => `${f.name}: ${OTHER_3D_MESSAGE}`)
    try {
      // Модели собираются первыми: файлы, которые они забрали себе (буферы, текстуры, .mtl), — их части, а не свои слои
      const packed = new Map<File, PackedModel | Error>(), parts = new Set<string>()
      for (const f of usable.filter(isModelFile)) {
        if (st().session !== session) return
        try {
          const p = await packModel(f, files)
          packed.set(f, p)
          for (const n of p.used) parts.add(n)
        } catch (err) {
          packed.set(f, err instanceof Error ? err : new Error(String(err)))
        }
      }
      for (const f of usable) {
        if (st().session !== session) return
        if (!isModelFile(f) && parts.has(f.name.toLowerCase())) continue
        try {
          if (isModelFile(f)) {
            const p = packed.get(f)!
            if (p instanceof Error) throw p
            const model: ModelAsset = { kind: 'model', id: newId('a'), file: p.file, name: f.name, width: 1000, height: 1000 }
            await loadModel(model)
            assets.push(model)
            if (p.missing.length) errors.push(`${f.name}: открыта без ${p.missing.map((n) => `«${n}»`).join(', ')} — брось эти файлы вместе с моделью`)
          } else if (isAudioFile(f)) assets.push(await probeAudio(f, newId('a')))
          else if (isVideoFile(f)) assets.push(await probeVideo(f, newId('a')))
          else {
            const { file, bitmap } = await openImage(f)
            assets.push({ kind: 'image', id: newId('a'), file, name: file.name, bitmap, width: bitmap.width, height: bitmap.height })
          }
        } catch (err) {
          errors.push(`${f.name}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (st().session !== session) return
      // Чтение асинхронное, а изменение документа целиком синхронное: история не делит пачку.
      if (assets.length) batchHistory(() => {
        const first = assets[0], ids: string[] = []
        const fullSize = !st().clips.length && first.kind === 'image'
        let anchor = (at ? st().clips.find((c) => c.track === at.track)?.id : st().selection.at(-1)) ?? null
        if (!st().clips.length && st().project.fpsAuto && first.kind === 'video') st().setProject({ fps: Math.min(60, Math.max(24, Math.round(first.fps))) })
        for (const asset of assets) {
          if (asset.kind === 'audio') {
            ids.push(placeSound(asset, start))
            continue
          }
          useEditor.setState((s) => ({ assets: { ...s.assets, [asset.id]: asset } }))
          copyMedia(asset)
          if (asset.kind === 'video') {
            registerAsset(asset)
            thumbs.build(asset)
            waveforms.build(asset)
          }
          const clip = asset.kind === 'video'
            ? newVideoClip(st().project, asset, start)
            : asset.kind === 'model'
            ? newModelClip(st().project, asset, start)
            : newImageClip(st().project, asset, start, {}, fullSize ? { scale: [1, 1, 1] } : {})
          // Звуковая строка не меняет папку и место следующего визуального слоя.
          st().select(anchor)
          st().addClip(clip, at)
          anchor = clip.id
          ids.push(clip.id)
        }
        st().setSelection(ids)
      })
      useEditor.setState({ importError: errors.length ? errors.join('\n') : null })
      playback.syncClips()
    } catch (err) {
      if (st().session === session) useEditor.setState({ importError: err instanceof Error ? err.message : String(err) })
    } finally {
      // После смены проекта прочитанные bitmap и URL больше никому не принадлежат.
      if (st().session !== session) for (const asset of assets) {
        if (asset.kind === 'image') asset.bitmap.close()
        else if (asset.kind === 'model') dropModel(asset.id)
        else URL.revokeObjectURL(asset.url)
      }
      if (st().session === session && queue.tail === task) useEditor.setState({ importing: false })
    }
  })
  queue.tail = task
  return task
}

export const CLIPBOARD_EMPTY = 'Буфер пуст — скопируй клип (⌘C) или картинку в другой программе'

/** «Вставить» из меню: события вставки здесь нет, буфер читается запросом — в первый раз Chrome спросит разрешение. */
export async function pasteFromMenu(at?: { t: number; track: string }) {
  const image = await clipboardImage().catch(() => undefined)
  if (image) return importFiles([image], at)
  if (!paste(false, at)) notify(image === null ? CLIPBOARD_EMPTY : 'Chrome не дал прочитать буфер — нажми ⌘V')
}

/** Выбор частоты: проект пересчитан, вырез следует за новыми границами, плейхед показывает кадр новой сетки. */
export function changeFps(fps: number) {
  st().setFps(fps)
  for (const c of st().clips) {
    if (c.kind !== 'video' || !c.cutout) continue
    const was = st().subjects
    syncClipSubjects(c.id)
    // Отрезок файла тот же: расчёт, который пользователь остановил, сам не запускается
    if (st().subjects !== was) commitClip(c.id)
  }
  playback.seek(st().time)
}

/** Удалить слой; группу — со всем содержимым. */
export function removeClip(id: string) {
  const root = st().clips.find((c) => c.id === id)
  if (!root) return
  const list = withDescendants(st().clips, root)
  const ids = new Set(list.map((c) => c.id))
  const clips = detachRemoved(st().clips, ids, renderTime(st().time, st().project.fps))
  for (const c of list) {
    if (st().cut.clipId === c.id) closeCutout()
    if (canCut(c)) removeClipSubjects(c.id)
  }
  useEditor.setState((s) => ({ clips, selection: s.selection.some((x) => ids.has(x)) ? s.selection.filter((x) => !ids.has(x)) : s.selection }))
  playback.syncClips()
}

/**
 * Копия легла поверх другого звучащего слоя — её звук выключаем, иначе он двоится со звуком оригинала
 * (как у слоя-выреза). Возвращает true, если выключили.
 */
export function muteIfOverlaps(id: string, say = true) {
  const s = st()
  const c = s.clips.find((x) => x.id === id)
  if (!c || !hasSource(c) || !hasSound(c, s.assets) || c.muted) return false
  const hit = s.clips.some((x) => x.id !== id && audible(s.clips, x, s.assets) && x.start < clipEnd(c) - 1e-4 && clipEnd(x) > c.start + 1e-4)
  if (!hit) return false
  s.updateClip(id, { muted: true })
  if (say) notify('Звук копии выключен, чтобы не двоился со звуком под ней. Включить — в инспекторе, «Звук»')
  return true
}

/** Дубль слоя прямо над ним (с готовым вырезом, если он есть); группа копируется со всем содержимым. */
export function duplicateClip(id: string, say = true, copies?: Map<string, string>): string | null {
  const src = st().clips.find((c) => c.id === id)
  if (!src) return null
  const name = src.name.endsWith(' копия') ? src.name : `${src.name} копия`
  if (src.kind !== 'group') {
    // Копия фокуса поверх оригинала ничего бы не дала: она встаёт на ту же строку, в первое свободное место после него
    const start = src.kind === 'focus' ? st().clips.filter((c) => c.track === src.track).sort((a, b) => a.start - b.start).reduce((t, c) => (c.start < t + src.duration - 1e-4 && clipEnd(c) > t + 1e-4 ? clipEnd(c) : t), clipEnd(src)) : src.start
    const copy = cloneClip<Clip>(src, { name, start })
    copies?.set(id, copy.id)
    st().select(id)
    st().addClip(copy, src.kind === 'focus' ? { track: src.track } : undefined)
    if (canCut(src) && src.cutout) copySubjects(id, copy.id)
    muteIfOverlaps(copy.id, say)
    playback.syncClips()
    return copy.id
  }
  // Группа: новые id, новые строки содержимого, новые цвета. Встаёт на свою строку прямо над оригиналом
  const s = st()
  const track = newId('k')
  const { clips: list, ids } = cloneTree(s.clips, src, { track, name })
  for (const [from, to] of ids) copies?.set(from, to)
  const rank = siblingRows(s.clips, src.track).flatMap((r) => (r.id === src.track ? [r.id, track] : [r.id]))
  useEditor.setState({ clips: normalize([...s.clips, ...list], rank), selection: [ids.get(id)!], keySelection: new Set() })
  for (const c of withDescendants(s.clips, src)) if (canCut(c) && c.cutout) copySubjects(c.id, ids.get(c.id)!)
  playback.syncClips()
  return ids.get(id)!
}

/** Общая карта копий нужна для привязок между разными выбранными строками. */
export function duplicateClips(ids = st().selection): string[] {
  const s = st()
  const roots = s.clips.filter((c) => ids.includes(c.id) && !effectiveLocked(s.clips, c) && !s.clips.some((g) => ids.includes(g.id) && g.kind === 'group' && withDescendants(s.clips, g).some((x) => x.id === c.id && x.id !== g.id)))
  const copies = new Map<string, string>()
  const selected = roots.flatMap((c) => duplicateClip(c.id, true, copies) ?? [])
  const added = new Set(copies.values())
  const clips = st().clips.map((c) => {
    if (!added.has(c.id)) return c
    const next = c.link && copies.has(c.link) ? { ...c, link: copies.get(c.link)! } : c
    if (next.kind === 'group' && next.carousel?.lineId && copies.has(next.carousel.lineId)) return { ...next, carousel: { ...next.carousel, lineId: copies.get(next.carousel.lineId)! } }
    return next.kind === 'text' && next.pathLine && copies.has(next.pathLine) ? { ...next, pathLine: copies.get(next.pathLine)! } : next
  })
  useEditor.setState({ clips: remapAdjustScopes(remapMattes(sanitizeLinks(clips), copies), copies), selection: selected, keySelection: new Set() })
  return selected
}

// ---------------- окно «Вырезать объект» ----------------

/** Часть составного клипа, с которой открывается вырез: видео под плейхедом, иначе первое. */
export function cutPartOf(id: string): VideoClip | null {
  const { clips, time } = st()
  return videoPartAt(clips, clips.find((c) => c.id === id), time)
}

/** Окно выреза: слой видео или фото; составной клип — его часть, вырез посчитается сразу по всем частям того же файла. */
export function openCutout(clipId: string) {
  clipId = cutPartOf(clipId)?.id ?? clipId
  const clip = st().clips.find((c): c is CutClip => c.id === clipId && canCut(c))
  if (!clip) return
  if (st().assets[clip.assetId]?.kind !== clip.kind) {
    notify('Файл этого слоя не найден: вырезать не из чего')
    return
  }
  playback.pause()
  resetCutSelection()
  if (!clip.cutout) st().updateClip(clipId, { cutout: newCutout() })
  // Старый документ меняется только при редактировании выреза, не при обычном открытии проекта.
  useEditor.setState(s => ({ subjects: s.subjects.map(sub => sub.clipId !== clipId || !sub.keyframes.some(k => !k.edits) ? sub : {
    ...sub,
    keyframes: sub.keyframes.map(k => ({ ...k, edits: k.edits ?? [
      ...(k.box ? [{ kind: 'box' as const, box: k.box }] : []),
      ...k.points.map((point, i) => ({ kind: 'click' as const, point, mode: i ? point.label ? 'add' as const : 'remove' as const : 'replace' as const, variant: -1 })),
    ] })),
  }) }))
  const subjects = st().subjects.filter((s) => s.clipId === clipId)
  // Начинаем с кадра под плейхедом (если он внутри слоя) — так проще кликнуть по нужному моменту
  const t = st().time
  const inside = t >= clip.start && t < clip.start + clip.duration
  st().setCut({
    clipId,
    subjectId: subjects[0]?.id ?? null,
    editing: subjects[0]?.kind !== 'auto',
    tool: 'add',
    view: 'overlay',
    srcTime: clip.kind === 'image' ? 0 : inside ? srcTime(clip, t) : clip.srcIn,
  })
  // Часть составного клипа: объекты на время окна тянутся на все его кадры этого файла
  if (clip.kind === 'video' && cutSiblings(st().clips, clip).length > 1) syncClipSubjects(clipId)
  // Первый объект сразу — можно кликать по человеку без лишних шагов
  if (subjects.length === 0) createSubject(clipId, 'tracked')
}

export function closeCutout() {
  const { clipId } = st().cut
  const parts = clipId ? shareFrom(clipId) : []
  batchHistory(() => {
    if (clipId) {
      stopClip(clipId)
      const clip = st().clips.find((c): c is CutClip => c.id === clipId && canCut(c))
      const hasSubjects = st().subjects.some((s) => s.clipId === clipId)
      // Пустой неприменённый вырез не храним
      if (clip?.cutout && !clip.cutout.applied && !hasSubjects) st().updateClip(clipId, { cutout: null })
      shareCutout(clipId, parts)
    }
    st().setCut({ clipId: null, subjectId: null, editing: false })
    for (const p of parts) syncClipSubjects(p.id)
  })
  resetCutSelection()
}

/** Части составного клипа того же файла, что и слой окна выреза (без него самого). */
function shareFrom(clipId: string): VideoClip[] {
  const clip = st().clips.find((c): c is VideoClip => c.id === clipId && c.kind === 'video')
  return clip ? cutSiblings(st().clips, clip).filter((c) => c.id !== clipId) : []
}

/**
 * Вырез части составного клипа — во все его части того же файла: копии объектов (маски общие, без пересчёта) и тот же
 * вырез. Вызывать, пока окно открыто (отрезок объектов — весь клип); после закрытия частям подогнать отрезки.
 */
function shareCutout(clipId: string, parts: VideoClip[]) {
  const cutout = st().clips.find((c): c is CutClip => c.id === clipId && canCut(c))?.cutout ?? null
  for (const p of parts) {
    for (const x of st().subjects.filter((x) => x.clipId === p.id)) removeSubject(x.id)
    if (cutout) copySubjects(clipId, p.id)
    st().updateClip(p.id, { cutout })
  }
}

/**
 * Применить вырез. 'apply' — фон убирается у самого слоя. 'layer' — вырез ложится новым слоем
 * над оригиналом (оригинал остаётся с фоном: между ними удобно ставить текст).
 */
export function applyCutout(mode: 'apply' | 'layer') {
  const { clipId } = st().cut
  const clip = st().clips.find((c): c is CutClip => c.id === clipId && canCut(c))
  if (!clip || !clip.cutout) return
  stopClip(clip.id)
  const parts = shareFrom(clip.id)
  if (parts.length) return applyCompoundCutout(clip as VideoClip, parts, mode)
  let layerId = clip.id
  if (mode === 'apply') {
    st().updateClip(clip.id, { cutout: { ...clip.cutout, applied: true } })
  } else {
    layerId = newId(clip.kind[0])
    const layer = cloneClip<CutClip>(clip, {
      id: layerId,
      name: `${clip.name} · вырез`,
      ...(clip.kind === 'video' ? { muted: true } : {}),
      cutout: { ...clip.cutout, applied: true },
    })
    const asset = st().assets[clip.assetId]
    if (layer.kind === 'video' && asset?.kind === 'video') {
      const frames = st().subjects.filter(s => s.clipId === clip.id && s.enabled)
        .flatMap(s => [...masks.frames(s.id, s.kind === 'auto' ? 'fine' : 'coarse')])
      if (!frames.length) return
      const first = Math.min(...frames), last = Math.max(...frames)
      const srcIn = Math.max(layer.srcIn, asset.frameTimes[first])
      const srcLast = Math.min(srcEnd(layer), asset.frameTimes[last + 1] ?? asset.duration)
      layer.start += (srcIn - layer.srcIn) / layer.speed
      layer.srcIn = srcIn
      layer.duration = (srcLast - srcIn) / layer.speed
    }
    st().select(clip.id)
    st().addClip(layer)
    moveSubjects(clip.id, layer.id)
    syncClipSubjects(layer.id)
    st().updateClip(clip.id, { cutout: null })
  }
  st().setCut({ clipId: null, subjectId: null, editing: false })
  resetCutSelection()
  playback.syncClips()
}

/**
 * Вырез части составного клипа. 'apply' — фон убирается у всех его частей того же файла. 'layer' — составной клип
 * копируется строкой выше с вырезом (звук копии выключен), у оригинала фон остаётся.
 */
function applyCompoundCutout(clip: VideoClip, parts: VideoClip[], mode: 'apply' | 'layer') {
  batchHistory(() => {
    st().updateClip(clip.id, { cutout: { ...clip.cutout!, applied: true } })
    shareCutout(clip.id, parts)
    st().setCut({ clipId: null, subjectId: null, editing: false })
    const all = [clip, ...parts]
    for (const p of all) syncClipSubjects(p.id)
    if (mode === 'layer') {
      const g = st().clips.find((c) => c.id === clip.parent)!
      const copies = new Map<string, string>()
      const copy = duplicateClip(g.id, false, copies)
      if (copy) {
        useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === copy ? { ...c, name: `${g.name} · вырез` } : [...copies.values()].includes(c.id) && hasSource(c) ? { ...c, muted: true } : c)) }))
        for (const p of all) {
          removeClipSubjects(p.id)
          st().updateClip(p.id, { cutout: null })
        }
        st().select(copy)
      }
    }
  })
  resetCutSelection()
  playback.syncClips()
}

/** Вернуть фон слою. Объекты и маски остаются — вырез можно снова применить. */
export function restoreBackground(clipId: string) {
  batchHistory(() => {
    for (const id of cutTargets(clipId)) {
      const clip = st().clips.find((c): c is CutClip => c.id === id && canCut(c))
      if (clip?.cutout) st().updateClip(id, { cutout: { ...clip.cutout, applied: false } })
    }
  })
}

/** Удалить вырез полностью (вместе с объектами и масками). */
export function deleteCutout(clipId: string) {
  batchHistory(() => {
    for (const id of cutTargets(clipId)) {
      for (const s of st().subjects.filter((x) => x.clipId === id)) removeSubject(s.id)
      st().updateClip(id, { cutout: null })
    }
  })
}

/** Слои, у которых меняется вырез: сам слой; составной клип или его часть — все его части того же файла. */
function cutTargets(clipId: string): string[] {
  const c = cutPartOf(clipId) ?? st().clips.find((x) => x.id === clipId)
  return c?.kind === 'video' ? cutSiblings(st().clips, c).map((x) => x.id) : c ? [c.id] : []
}
