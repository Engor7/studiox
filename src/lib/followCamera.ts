/// «Камера за объектом» (T2) по точечному треку T1. Камера — Null «Камера», к которому привязано видео (без
/// компенсации: собственные ключи видео не меняются, удалил Null — видео на прежнем месте). Ключи камеры —
/// производное от настроек и трека (`cameraKeys.ts`).
import { useEditor } from '../store/editor'
import { batchHistory } from './history'
import { newNullClip } from './project'
import { DEFAULT_CAMERA, withCameraKeys } from './cameraKeys'
import { tracksOf } from './tracking'
import { stabOf } from './stabilize'
import type { Clip, NullCamera, NullClip, VideoClip } from './types'

const st = () => useEditor.getState()

export const isCamera = (c: Clip | undefined): c is NullClip & { camera: NullCamera } => !!c && c.kind === 'null' && !!c.camera

/** Камера видео: Null, к которому видео привязано и который его ведёт. */
export function cameraOf(clips: Clip[], videoId: string) {
  let v = clips.find((c) => c.id === videoId)
  // Между видео и камерой может стоять его стабилизация
  const above = v?.link ? clips.find((c) => c.id === v!.link) : undefined
  if (above?.kind === 'null' && above.stab?.videoId === videoId) v = above
  const cam = v?.link ? clips.find((c) => c.id === v!.link) : undefined
  return isCamera(cam) && cam.camera.videoId === videoId ? cam : undefined
}

/** Камера выделенного: сам Null «Камера» или камера выделенного видео. */
export function activeCamera(clips: Clip[], selection: string[]) {
  const sel = clips.find((c) => c.id === selection[selection.length - 1])
  if (isCamera(sel)) return sel
  return sel?.kind === 'video' ? cameraOf(clips, sel.id) : undefined
}

const unique = (base: string) => {
  const clips = st().clips
  let n = 1
  while (clips.some((c) => c.name === (n === 1 ? base : `${base} ${n}`))) n++
  return n === 1 ? base : `${base} ${n}`
}

/** Записать настройки камеры и пересобрать её ключи. */
function putCamera(id: string, camera: NullCamera) {
  const s = st()
  const nul = s.clips.find((c): c is NullClip => c.id === id && c.kind === 'null')
  if (!nul) return
  const next = withCameraKeys({ ...nul, camera }, s.clips, s.project, s.assets)
  useEditor.setState({ clips: s.clips.map((c) => c.id === id ? next : c) })
}

/**
 * «Камера за объектом»: Null «Камера» над видео, видео привязано к нему. Есть камера — меняются её настройки.
 * Один шаг отмены. Выделение остаётся на видео.
 */
export function addCamera(videoId: string, trackId: string | null, opts: Partial<NullCamera> = {}): string | null {
  const s = st()
  const v = s.clips.find((c): c is VideoClip => c.id === videoId && c.kind === 'video')
  if (!v) return null
  const old = cameraOf(s.clips, videoId)
  if (old) {
    batchHistory(() => putCamera(old.id, { ...old.camera, trackId, ...opts }))
    return old.id
  }
  let id: string | null = null
  batchHistory(() => {
    useEditor.setState({ selection: [v.id] })
    const camera: NullCamera = { ...DEFAULT_CAMERA, videoId, trackId, ...opts }
    // Камера живёт там же, где видео: в его папке и за тем, за кем видео ехало раньше
    // Стабилизация видео остаётся под камерой: камера ведёт уже ровный кадр
    const low = stabOf(s.clips, videoId) ?? v
    const nul = newNullClip(s.project, v.start, { name: unique('Камера'), duration: v.duration, animIn: 0, parent: v.parent, link: low.link, camera })
    st().addClip(nul)
    // Привязка без компенсации: собственные значения видео не трогаются, камера стоит своими ключами
    useEditor.setState((x) => ({ clips: x.clips.map((c) => c.id === low.id ? { ...c, link: nul.id } : c) }))
    putCamera(nul.id, camera)
    useEditor.setState({ selection: [v.id] })
    id = nul.id
  })
  return id
}

/** Настройки камеры из панели или ручки «Где держать». */
export function setCameraOptions(id: string, patch: Partial<NullCamera>) {
  const nul = st().clips.find((c) => c.id === id)
  if (isCamera(nul)) putCamera(id, { ...nul.camera, ...patch })
}

/** Трек, за которым по умолчанию идёт камера: выбранный трек видео, иначе последний. */
export function defaultTrack(videoId: string, active?: string) {
  const list = tracksOf(st().clips, videoId)
  return (list.find((c) => c.id === active) ?? list[list.length - 1])?.id ?? null
}
