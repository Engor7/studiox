/// Действия над проектом, затрагивающие сразу несколько систем (слои, медиа, объекты выреза).
import { notify, useEditor } from '../store/editor'
import { probeVideo } from './media'
import { audible, clipEnd, cloneClip, hasSound, hasSource, newCutout, newId, newImageClip, newVideoClip } from './project'
import { commitClip, copySubjects, createSubject, moveSubjects, registerAsset, removeClipSubjects, removeSubject, syncClipSubjects, trackSubject, warmTracker } from './engine'
import { copyMedia } from './persist/autosave'
import { playback } from './playback'
import { isObject } from './props'
import { thumbs } from './thumbs'
import { waveforms } from './waveform'
import { cloneTree } from './groups'
import { normalize, siblingRows } from './tracks'
import { withDescendants } from './tree'
import type { Clip, ImageAsset, VideoClip } from './types'

const st = () => useEditor.getState()

/** Смешанное выделение включает инструмент у всех объектов, повторное нажатие выключает. */
export function toggleTool3d(ids = st().selection) {
  const list = st().clips.filter((c) => ids.includes(c.id) && isObject(c))
  if (!list.length) return
  const tool3d = !list.every((c) => c.tool3d)
  const set = new Set(list.map((c) => c.id))
  useEditor.setState((s) => ({ clips: s.clips.map((c) => set.has(c.id) ? { ...c, tool3d } : c) }))
}

export const isVideoFile = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name)
export const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif)$/i.test(f.name)

/** Добавить файлы в проект: каждый — новым слоем с текущего момента. */
export async function importFiles(files: File[]) {
  const usable = files.filter((f) => isVideoFile(f) || isImageFile(f))
  if (!usable.length) return
  useEditor.setState({ importing: true, importError: null })
  try {
    for (const f of usable) {
      const empty = st().clips.length === 0
      const start = empty ? 0 : st().time
      if (isVideoFile(f)) {
        const asset = await probeVideo(f, newId('a'))
        useEditor.setState((s) => ({ assets: { ...s.assets, [asset.id]: asset } }))
        copyMedia(asset)
        registerAsset(asset)
        thumbs.build(asset)
        waveforms.build(asset)
        if (empty && st().project.fpsAuto) st().setProject({ fps: Math.min(60, Math.max(24, Math.round(asset.fps))) })
        st().addClip(newVideoClip(st().project, asset, start))
      } else {
        const bitmap = await createImageBitmap(f)
        const asset: ImageAsset = { kind: 'image', id: newId('a'), file: f, name: f.name, bitmap, width: bitmap.width, height: bitmap.height }
        useEditor.setState((s) => ({ assets: { ...s.assets, [asset.id]: asset } }))
        copyMedia(asset)
        st().addClip(
          empty
            ? newImageClip(st().project, asset, 0, { duration: 5 }, { scale: [1, 1, 1] })
            : newImageClip(st().project, asset, start),
        )
      }
    }
    playback.syncClips()
  } catch (err) {
    useEditor.setState({ importError: err instanceof Error ? err.message : String(err) })
  } finally {
    useEditor.setState({ importing: false })
  }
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
  for (const c of list) {
    if (st().cut.clipId === c.id) closeCutout()
    if (c.kind === 'video') removeClipSubjects(c.id)
  }
  useEditor.setState((s) => ({ clips: s.clips.filter((c) => !ids.has(c.id)), selection: s.selection.some((x) => ids.has(x)) ? s.selection.filter((x) => !ids.has(x)) : s.selection }))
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
export function duplicateClip(id: string, say = true): string | null {
  const src = st().clips.find((c) => c.id === id)
  if (!src) return null
  const name = src.name.endsWith(' копия') ? src.name : `${src.name} копия`
  if (src.kind !== 'group') {
    const copy = cloneClip<Clip>(src, { name })
    st().select(id)
    st().addClip(copy)
    if (src.kind === 'video' && src.cutout) copySubjects(id, copy.id)
    muteIfOverlaps(copy.id, say)
    playback.syncClips()
    return copy.id
  }
  // Группа: новые id, новые строки содержимого, новые цвета. Встаёт на свою строку прямо над оригиналом
  const s = st()
  const track = newId('k')
  const { clips: list, ids } = cloneTree(s.clips, src, { track, name })
  const rank = siblingRows(s.clips, src.track).flatMap((r) => (r.id === src.track ? [r.id, track] : [r.id]))
  useEditor.setState({ clips: normalize([...s.clips, ...list], rank), selection: [ids.get(id)!], keySelection: new Set() })
  for (const c of withDescendants(s.clips, src)) if (c.kind === 'video' && c.cutout) copySubjects(c.id, ids.get(c.id)!)
  playback.syncClips()
  return ids.get(id)!
}

// ---------------- окно «Вырезать объект» ----------------

export function openCutout(clipId: string) {
  const clip = st().clips.find((c): c is VideoClip => c.id === clipId && c.kind === 'video')
  if (!clip) return
  if (st().assets[clip.assetId]?.kind !== 'video') {
    notify('Файл этого слоя не найден: вырезать не из чего')
    return
  }
  playback.pause()
  warmTracker()
  if (!clip.cutout) st().updateClip(clipId, { cutout: newCutout() })
  const subjects = st().subjects.filter((s) => s.clipId === clipId)
  // Начинаем с кадра под плейхедом (если он внутри слоя) — так проще кликнуть по нужному моменту
  const t = st().time
  const inside = t >= clip.start && t < clip.start + clip.duration
  st().setCut({
    clipId,
    subjectId: subjects[0]?.id ?? null,
    editing: subjects.length === 0,
    tool: 'add',
    view: 'overlay',
    srcTime: inside ? clip.srcIn + (t - clip.start) : clip.srcIn,
  })
  // Первый объект сразу — можно кликать по человеку без лишних шагов
  if (subjects.length === 0) createSubject(clipId, 'tracked')
}

export function closeCutout() {
  const { clipId } = st().cut
  if (clipId) {
    const clip = st().clips.find((c): c is VideoClip => c.id === clipId && c.kind === 'video')
    const hasSubjects = st().subjects.some((s) => s.clipId === clipId)
    // Пустой неприменённый вырез не храним
    if (clip?.cutout && !clip.cutout.applied && !hasSubjects) st().updateClip(clipId, { cutout: null })
  }
  st().setCut({ clipId: null, subjectId: null, editing: false })
}

/**
 * Применить вырез. 'apply' — фон убирается у самого слоя. 'layer' — вырез ложится новым слоем
 * над оригиналом (оригинал остаётся с фоном: между ними удобно ставить текст).
 */
export function applyCutout(mode: 'apply' | 'layer') {
  const { clipId } = st().cut
  const clip = st().clips.find((c): c is VideoClip => c.id === clipId && c.kind === 'video')
  if (!clip || !clip.cutout) return
  let layerId = clip.id
  if (mode === 'apply') {
    st().updateClip(clip.id, { cutout: { ...clip.cutout, applied: true } })
  } else {
    layerId = newId('v')
    const layer: VideoClip = cloneClip(clip, {
      id: layerId,
      name: `${clip.name} · вырез`,
      muted: true,
      cutout: { ...clip.cutout, applied: true },
    })
    st().select(clip.id)
    st().addClip(layer)
    moveSubjects(clip.id, layer.id)
    st().updateClip(clip.id, { cutout: null })
  }
  st().setCut({ clipId: null, subjectId: null, editing: false })
  playback.syncClips()
  // Что не досчитано — досчитается в фоне (уже посчитанное не трогается)
  for (const s of st().subjects) if (s.clipId === layerId) trackSubject(s.id)
}

/** Вернуть фон слою. Объекты и маски остаются — вырез можно снова применить. */
export function restoreBackground(clipId: string) {
  const clip = st().clips.find((c): c is VideoClip => c.id === clipId && c.kind === 'video')
  if (clip?.cutout) st().updateClip(clipId, { cutout: { ...clip.cutout, applied: false } })
}

/** Удалить вырез полностью (вместе с объектами и масками). */
export function deleteCutout(clipId: string) {
  for (const s of st().subjects.filter((x) => x.clipId === clipId)) removeSubject(s.id)
  st().updateClip(clipId, { cutout: null })
}
