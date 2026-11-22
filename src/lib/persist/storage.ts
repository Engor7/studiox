/// Место на диске: что программа держит в хранилище браузера и уборка того, что больше не понадобится.
/// Не нужен файл, которого нет ни у слоёв, ни в истории отмены, ни в буфере копирования; маска — объекта, которого нет нигде.
/// Файлы слоёв, удалённых в этом сеансе, держит отмена: они показываются отдельно и не удаляются, иначе отмена вернёт слой без файла.
/// При запуске такие файлы и так уходят сами (restore и sweep), поэтому здесь главное — остатки сеанса и нейросети в памяти.
import { useEditor } from '../../store/editor'
import { clipboardClips } from '../cuts'
import { closeAsset, modelsIdle, unloadModels } from '../engine'
import { filmstrip } from '../filmstrip'
import { historySnaps } from '../history'
import { speechIdle, unloadSpeech } from '../speech'
import { dropMedia } from '../stream'
import { thumbs } from '../thumbs'
import type { Asset, Clip } from '../types'
import { waveforms } from '../waveform'
import { dropModel } from '../model3d'
import { dropForeign, dropStored } from './autosave'
import { opfsAvailable, storedSizes } from './opfs'

export interface StoredFile {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio' | 'model'
  /** 0 — копии нет: файл не найден */
  bytes: number
}

export interface StorageReport {
  /** Копии файлов проекта: перезагрузка открывает их без доступа к папкам */
  media: number
  files: number
  masks: number
  autosave: number
  /** Записи прежних версий программы */
  foreign: number
  /** Всё на диске вместе */
  disk: number
  /** Кадры для перемотки: в памяти, до перезагрузки */
  frames: number
  /** Файлы, которые ничего не держит */
  unused: StoredFile[]
  /** Файлы слоёв, удалённых в этом сеансе: держат отмена и буфер копирования */
  held: StoredFile[]
  /** Маски объектов, которых нет ни в проекте, ни в истории */
  staleMasks: string[]
  staleMaskBytes: number
  /** Копии без файла в проекте и записи прежних версий программы */
  stray: string[]
  leftovers: number
  /** Нейросети в памяти, которые сейчас ничего не считают: выгрузятся и загрузятся снова при надобности */
  models: ('cut' | 'speech')[]
  /** Сколько можно освободить на диске */
  free: number
  /** Сколько браузер даёт программе всего */
  quota: number | null
}

function addAssets(clips: Clip[], into: Set<string>) {
  for (const c of clips) if ('assetId' in c) into.add(c.assetId)
}

const sum = (xs: Iterable<number>) => {
  let n = 0
  for (const x of xs) n += x
  return n
}

export async function storageReport(): Promise<StorageReport> {
  const s = useEditor.getState()
  const now = new Set<string>()
  addAssets(s.clips, now)
  for (const x of s.subjects) now.add(x.assetId)
  const later = new Set<string>()
  const subjects = new Set(s.subjects.map((x) => x.id))
  for (const snap of historySnaps()) {
    addAssets(snap.clips, later)
    for (const x of snap.subjects) {
      later.add(x.assetId)
      subjects.add(x.id)
    }
  }
  addAssets(clipboardClips(), later)
  const sizes = opfsAvailable() ? await storedSizes() : null
  const file = (a: Asset): StoredFile => ({ id: a.id, name: a.name, kind: a.kind === 'missing' ? a.meta.kind : a.kind, bytes: sizes?.media.get(a.id) ?? 0 })
  const rest = Object.values(s.assets).filter((a) => !now.has(a.id))
  const unused = rest.filter((a) => !later.has(a.id)).map(file).sort((a, b) => b.bytes - a.bytes)
  const held = rest.filter((a) => later.has(a.id)).map(file)
  const masks = sizes?.masks ?? new Map<string, number>()
  const staleMasks = [...masks.keys()].filter((id) => !subjects.has(id))
  const staleMaskBytes = sum(staleMasks.map((id) => masks.get(id)!))
  // Пока идёт копия, файл может лечь на диск раньше, чем появится в проекте
  const stray = s.mediaCopying ? [] : [...(sizes?.media.keys() ?? [])].filter((id) => !s.assets[id])
  const leftovers = sum(stray.map((id) => sizes!.media.get(id)!)) + (sizes?.foreign ?? 0)
  const quota = (await navigator.storage?.estimate?.().catch(() => null))?.quota ?? null
  const media = sum(sizes?.media.values() ?? [])
  const autosave = sizes?.autosave ?? 0
  const foreign = sizes?.foreign ?? 0
  return {
    media,
    files: sizes?.media.size ?? 0,
    masks: sum(masks.values()),
    autosave,
    foreign,
    disk: media + sum(masks.values()) + autosave + foreign,
    frames: thumbs.bytes(),
    unused,
    held,
    staleMasks,
    staleMaskBytes,
    stray,
    leftovers,
    models: [...(modelsIdle() ? (['cut'] as const) : []), ...(speechIdle() ? (['speech'] as const) : [])],
    free: sum(unused.map((f) => f.bytes)) + staleMaskBytes + leftovers,
    quota,
  }
}

/** Файл уходит из проекта вместе со всем, что из него получено в памяти. */
function forgetAsset(a: Asset) {
  thumbs.drop(a.id)
  waveforms.drop(a.id)
  filmstrip.drop(a.id)
  dropMedia(a.id)
  closeAsset(a.id)
  if (a.kind === 'video' || a.kind === 'audio') URL.revokeObjectURL(a.url)
  else if (a.kind === 'image') a.bitmap.close()
  else if (a.kind === 'model') dropModel(a.id)
}

/** Убрать всё ненужное по свежему подсчёту. Возвращает, сколько освобождено. */
export async function cleanStorage() {
  const r = await storageReport()
  if (r.unused.length) {
    const assets = { ...useEditor.getState().assets }
    for (const f of r.unused) {
      forgetAsset(assets[f.id])
      delete assets[f.id]
    }
    useEditor.setState({ assets })
  }
  await dropStored([...r.unused.map((f) => f.id), ...r.stray], r.staleMasks)
  if (opfsAvailable()) await dropForeign()
  unloadModels()
  unloadSpeech()
  return r.free
}

/** «2,4 ГБ»: десятичные единицы, как у Finder. */
export function bytesLabel(n: number) {
  const num = (v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: v < 10 ? 1 : 0 })
  if (n >= 1e9) return `${num(n / 1e9)} ГБ`
  if (n >= 1e6) return `${num(n / 1e6)} МБ`
  return `${Math.ceil(n / 1e3)} КБ`
}
