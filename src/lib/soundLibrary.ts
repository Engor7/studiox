/// Звук попадает в документ обычным файлом. Ссылка на библиотеку нужна только для повторного добавления.
import { notify, useEditor } from '../store/editor'
import { checkpoint } from './history'
import { loadSfx, sfxUrl, type SfxEntry } from './library'
import { probeAudio } from './media'
import { pickColor } from './objectColors'
import { copyMedia } from './persist/autosave'
import { playback } from './playback'
import { newId, newSoundClip } from './project'
import { frameStart } from './timecode'
import { fits, normalize, trackIndex } from './tracks'
import { waveforms } from './waveform'
import type { AudioAsset } from './types'

export const SOUND_DRAG = 'application/x-studiox-sound'
export const soundDrag = { entry: null as SfxEntry | null }

/** Звуки занимают свободные звуковые строки; новая строка — снизу, без перестановки изображения. */
export function placeSound(asset: AudioAsset, time: number, preferred?: string, name?: string) {
  const s = useEditor.getState(), start = frameStart(time, s.project.fps || 30)
  const rows = [...trackIndex(s.clips).roots].reverse()
  const free = rows.filter((r) => r.clips.every((c) => c.kind === 'audio' && !c.locked) && fits(s.clips, r.id, start, start + asset.duration))
  const track = free.find((r) => r.id === preferred)?.id ?? free[0]?.id ?? newId('k')
  const c = newSoundClip(s.project, asset, start, { track, color: pickColor(s.clips, s.clips.filter((c) => c.track === track)), ...(name ? { name } : {}) })
  checkpoint()
  useEditor.setState((s) => ({ assets: { ...s.assets, [asset.id]: asset }, clips: normalize([...s.clips, c], trackIndex(s.clips).rows.has(track) ? trackIndex(s.clips).roots.map((r) => r.id) : [track, ...trackIndex(s.clips).roots.map((r) => r.id)]), selection: [c.id], keySelection: new Set() }))
  checkpoint()
  copyMedia(asset)
  waveforms.build(asset)
  playback.syncClips()
  return c.id
}

const loading = new Map<string, Promise<AudioAsset>>()
export const resetSoundLibrary = () => { loading.clear(); soundDrag.entry = null }
export const soundPath = (e: SfxEntry) => `sfx/${e.cat}/${e.id}.${e.ext}`

/** Файл звука библиотеки: уже в проекте — тот же, иначе скачивается один раз. null — нет такого звука. */
export async function loadLibraryAsset(id: string): Promise<{ entry: SfxEntry; asset: AudioAsset } | null> {
  const entry = (await loadSfx()).find((e) => e.id === id)
  if (!entry) return null
  const path = soundPath(entry)
  const have = Object.values(useEditor.getState().assets).find((a): a is AudioAsset => a.kind === 'audio' && a.lib === path)
  if (have) return { entry, asset: have }
  let pending = loading.get(path)
  if (!pending) {
    pending = (async () => {
      const res = await fetch(sfxUrl(entry))
      if (!res.ok) throw new Error('Не удалось загрузить звук')
      const blob = await res.blob(), file = new File([blob], `${entry.name}.${entry.ext}`, { type: blob.type })
      return { ...await probeAudio(file, newId('a')), lib: path }
    })()
    loading.set(path, pending)
  }
  try { return { entry, asset: await pending } } finally { if (loading.get(path) === pending) loading.delete(path) }
}

export async function addLibrarySound(id: string, time = useEditor.getState().time, track?: string) {
  const session = useEditor.getState().session
  try {
    const got = await loadLibraryAsset(id)
    if (!got || useEditor.getState().session !== session) return
    const { entry, asset } = got
    if (useEditor.getState().session !== session) { URL.revokeObjectURL(asset.url); return }
    const clip = placeSound(asset, time, track, entry.name)
    useEditor.setState((s) => ({ sfxRecent: [id, ...s.sfxRecent.filter((v) => v !== id)].slice(0, 30) }))
    return clip
  } catch (err) { if (useEditor.getState().session === session) notify(err instanceof Error ? err.message : 'Не удалось добавить звук') }
}
