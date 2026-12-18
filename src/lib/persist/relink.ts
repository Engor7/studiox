/// Привязать потерянный файл заново: заглушка с тем же id становится настоящим файлом, слои и маски остаются на месте.
import { notify, useEditor } from '../../store/editor'
import { isAudioFile, isImageFile, isVideoFile } from '../edit'
import { openImage } from '../imageFile'
import { reopenAsset } from '../engine'
import { probeAudio, probeVideo } from '../media'
import { playback } from '../playback'
import { lostAssets } from '../project'
import { thumbs } from '../thumbs'
import type { AssetMeta, MediaAsset, ModelAsset, VideoAsset } from '../types'
import { isModelFile, loadModel, packModel } from '../model3d'
import { waveforms } from '../waveform'
import { contentRefs, copyMedia, markSaved } from './autosave'
import { ProjectError } from './folder'
import { askAccess, link, mediaInFolder } from './handle'

const st = () => useEditor.getState()

async function realAsset(id: string, picked: File, meta: AssetMeta): Promise<MediaAsset> {
  if (meta.kind === 'video') {
    if (!isVideoFile(picked)) throw new ProjectError('Это не видео')
    let probed: VideoAsset
    try {
      probed = await probeVideo(picked, id)
    } catch {
      throw new ProjectError('Этот файл не открывается как видео')
    }
    // Маски лежат по сетке кадра: на файле другого размера они просто не лягут
    if (st().subjects.some((s) => s.assetId === id) && (probed.maskW !== meta.maskW || probed.maskH !== meta.maskH)) {
      URL.revokeObjectURL(probed.url)
      throw new ProjectError(`Другой размер кадра: нужен ${meta.width}×${meta.height}, чтобы подошёл вырез`)
    }
    if (probed.frameCount !== meta.frameCount) notify(`Файл «${picked.name}» другой длины, чем исходный`)
    return probed
  }
  if (meta.kind === 'audio') {
    if (!isAudioFile(picked)) throw new ProjectError('Это не звуковой файл')
    return { ...await probeAudio(picked, id), ...(meta.lib ? { lib: meta.lib } : {}) }
  }
  if (meta.kind === 'model') {
    if (!isModelFile(picked)) throw new ProjectError('Это не 3D-модель: нужен файл .glb, .fbx, .obj или .stl')
    let model: ModelAsset
    try {
      model = { kind: 'model', id, file: (await packModel(picked, [])).file, name: picked.name, width: meta.width, height: meta.height }
      await loadModel(model)
    } catch (err) {
      throw new ProjectError(err instanceof Error ? err.message : 'Модель не открывается')
    }
    return model
  }
  if (!isImageFile(picked)) throw new ProjectError('Это не картинка')
  const { file, bitmap } = await openImage(picked).catch(() => { throw new ProjectError('Этот файл не открывается как картинка') })
  if (st().subjects.some((s) => s.assetId === id) && (bitmap.width !== meta.width || bitmap.height !== meta.height)) {
    bitmap.close()
    throw new ProjectError(`Другой размер картинки: нужен ${meta.width}×${meta.height}, чтобы подошёл вырез`)
  }
  return { kind: 'image', id, file, name: file.name, bitmap, width: bitmap.width, height: bitmap.height }
}

/** Заглушка становится файлом. Ошибка ProjectError — текст для пользователя, заглушка остаётся. */
export async function relinkAsset(id: string, picked: File) {
  const lost = st().assets[id]
  if (lost?.kind !== 'missing') return
  const real = await realAsset(id, picked, lost.meta)
  useEditor.setState((s) => ({ assets: { ...s.assets, [id]: real } }))
  copyMedia(real)
  if (real.kind !== 'audio' && real.kind !== 'model') reopenAsset(real)
  if (real.kind === 'video') thumbs.build(real)
  if (real.kind === 'video' || real.kind === 'audio') waveforms.build(real)
  playback.syncClips()
  const s = st()
  if (!lostAssets(s.clips, s.assets).length && s.relinkOpen) useEditor.setState({ relinkOpen: false })
}

/** Открыть доступ к папке проекта и вернуть всё, что в ней нашлось. Нужен жест пользователя. Сколько файлов вернулось. */
export async function relinkFromFolder() {
  const dir = link.dir
  if (!dir) return 0
  if (!(await askAccess(dir))) {
    notify('Нет доступа к папке проекта')
    return 0
  }
  const s = st()
  // В папке всё как было: возврат файлов не правка
  const clean = !s.unsaved
  let n = 0
  for (const a of lostAssets(s.clips, s.assets)) {
    const f = await mediaInFolder(dir, a.id)
    if (!f || f.size !== a.meta.size) continue
    await relinkAsset(a.id, new File([f], a.meta.name, { type: a.meta.mime, lastModified: a.meta.lastModified }))
    n++
  }
  if (clean) markSaved(contentRefs())
  return n
}
