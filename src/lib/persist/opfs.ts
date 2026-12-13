/// Диск проекта: приватная папка браузера (OPFS). Только чтение и запись, без знания о сторе.
///   autosave/doc-a.json, doc-b.json — документ, пишутся по очереди
///   media/<assetId>                  — копия файла, media/<assetId>.times — времена кадров видео, .depth — карты глубины
///   masks/<subjectId>/<coarse|fine>.bin — маски выреза, журнал записей
/// createWritable пишет во временный файл и подменяет целевой при close: оборванная запись старое содержимое не портит.
import type { MaskLayer, Packed } from '../masks'

export type DocSlot = 'a' | 'b'

export const opfsAvailable = () => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory

const root = () => navigator.storage.getDirectory()
const dir = async (name: string) => (await root()).getDirectoryHandle(name, { create: true })

/** Файл или null, если его нет. */
export async function fileIn(d: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await d.getFileHandle(name)).getFile()
  } catch {
    return null
  }
}

export async function put(d: FileSystemDirectoryHandle, name: string, data: FileSystemWriteChunkType) {
  const w = await (await d.getFileHandle(name, { create: true })).createWritable()
  try {
    await w.write(data)
    await w.close()
  } catch (err) {
    await w.abort().catch(() => {})
    throw err
  }
}

/** Просить браузер не вытеснять данные при нехватке места. */
export function requestPersist() {
  void navigator.storage?.persist?.().catch(() => {})
}

// ---------------- документ ----------------

const docName = (slot: DocSlot) => `doc-${slot}.json`

export async function readDocText(slot: DocSlot): Promise<string | null> {
  const f = await fileIn(await dir('autosave'), docName(slot))
  return f ? f.text() : null
}

export const writeDocText = async (slot: DocSlot, text: string) => put(await dir('autosave'), docName(slot), text)

// ---------------- медиа ----------------

/** Идущие копии файлов: новый проект их обрывает. */
const copies = new Set<{ abort: () => void; done: Promise<unknown> }>()

/** Копия файла. Читает его потоком, в память целиком не грузит. */
export function saveMedia(id: string, file: Blob): Promise<void> {
  let stopped = false
  let writer: FileSystemWritableFileStream | null = null
  const job = (async () => {
    const d = await dir('media')
    writer = await (await d.getFileHandle(id, { create: true })).createWritable()
    if (stopped) throw new DOMException('Копия файла прервана', 'AbortError')
    await writer.write(file)
    await writer.close()
    writer = null
  })()
  const entry = {
    abort: () => {
      stopped = true
      void writer?.abort().catch(() => {})
    },
    done: job.catch(() => {}),
  }
  copies.add(entry)
  void entry.done.finally(() => copies.delete(entry))
  return job
}

export const readMedia = async (id: string) => fileIn(await dir('media'), id)

export const saveTimes = async (id: string, times: Float64Array<ArrayBuffer>) => put(await dir('media'), `${id}.times`, times)

export async function readTimes(id: string): Promise<Float64Array | null> {
  const f = await fileIn(await dir('media'), `${id}.times`)
  if (!f || f.size % 8) return null
  return new Float64Array(await f.arrayBuffer())
}

// ---------------- глубина ----------------

/** Дописать кадры глубины файла в конец его журнала (`lib/depthMap.ts` знает формат). */
export async function appendDepth(id: string, blob: Blob) {
  const h = await (await dir('media')).getFileHandle(`${id}.depth`, { create: true })
  const size = (await h.getFile()).size
  const w = await h.createWritable({ keepExistingData: true })
  try {
    await w.seek(size)
    await w.write(blob)
    await w.close()
  } catch (err) {
    await w.abort().catch(() => {})
    throw err
  }
}

export async function readDepth(id: string): Promise<ArrayBuffer | null> {
  const f = await fileIn(await dir('media'), `${id}.depth`)
  return f ? f.arrayBuffer() : null
}

// ---------------- маски ----------------

/** data: кадр посчитан (null — объекта на нём нет); undefined — кадра больше нет. */
export interface MaskRecord {
  frame: number
  data: Packed | undefined
}

const HEAD = 8
const LEN_NONE = -1
const LEN_GONE = -2

export function maskBlob(records: MaskRecord[]) {
  const parts: ArrayBuffer[] = []
  for (const r of records) {
    const head = new ArrayBuffer(HEAD)
    const v = new DataView(head)
    v.setInt32(0, r.frame, true)
    v.setInt32(4, r.data === undefined ? LEN_GONE : r.data === null ? LEN_NONE : r.data.byteLength, true)
    parts.push(head)
    if (r.data) parts.push(r.data)
  }
  return new Blob(parts)
}

const subjectDir = async (id: string) => (await dir('masks')).getDirectoryHandle(id, { create: true })

/** Дописать записи в конец журнала. Весь файл читается заново только при следующем запуске. */
export async function appendMasks(id: string, layer: MaskLayer, records: MaskRecord[]) {
  const h = await (await subjectDir(id)).getFileHandle(`${layer}.bin`, { create: true })
  const size = (await h.getFile()).size
  const w = await h.createWritable({ keepExistingData: true })
  try {
    await w.seek(size)
    await w.write(maskBlob(records))
    await w.close()
  } catch (err) {
    await w.abort().catch(() => {})
    throw err
  }
}

/** Переписать журнал начисто: слишком много устаревших записей. */
export const rewriteMasks = async (id: string, layer: MaskLayer, records: MaskRecord[]) => put(await subjectDir(id), `${layer}.bin`, maskBlob(records))

/** Журнал масок готовым файлом: проект открывается из папки, формат там тот же. */
export const putMaskFile = async (id: string, layer: MaskLayer, file: Blob) => put(await subjectDir(id), `${layer}.bin`, file)

/** Прочитать журнал: у кадра действует последняя запись. Сломанный хвост отбрасывается. */
export async function readMasks(id: string, layer: MaskLayer): Promise<{ frames: Map<number, Packed>; records: number }> {
  const frames = new Map<number, Packed>()
  let records = 0
  let d: FileSystemDirectoryHandle
  try {
    d = await (await dir('masks')).getDirectoryHandle(id)
  } catch {
    return { frames, records }
  }
  const f = await fileIn(d, `${layer}.bin`)
  if (!f) return { frames, records }
  const buf = await f.arrayBuffer()
  const v = new DataView(buf)
  let o = 0
  while (o + HEAD <= buf.byteLength) {
    const frame = v.getInt32(o, true)
    const len = v.getInt32(o + 4, true)
    o += HEAD
    if (len >= 0 && o + len > buf.byteLength) break
    if (len < LEN_GONE) break
    records++
    if (len === LEN_GONE) frames.delete(frame)
    else if (len === LEN_NONE) frames.set(frame, null)
    else {
      frames.set(frame, buf.slice(o, o + len))
      o += len
    }
  }
  return { frames, records }
}

// ---------------- уборка ----------------

export async function names(d: FileSystemDirectoryHandle) {
  const out: string[] = []
  for await (const name of d.keys()) out.push(name)
  return out
}

/** Убрать всё, на что документ больше не ссылается. Только при запуске: отмены между запусками нет. */
export async function sweep(keepMedia: Set<string>, keepSubjects: Set<string>) {
  const media = await dir('media')
  for (const name of await names(media)) {
    if (keepMedia.has(name.replace(/\.(times|depth)$/, ''))) continue
    await media.removeEntry(name).catch(() => {})
  }
  const masks = await dir('masks')
  for (const name of await names(masks)) {
    if (!keepSubjects.has(name)) await masks.removeEntry(name, { recursive: true }).catch(() => {})
  }
}

/** Очистить всё: новый проект. Что не удалось удалить, уберёт sweep при запуске. */
export async function wipe() {
  for (const c of copies) c.abort()
  await Promise.all([...copies].map((c) => c.done))
  const r = await root()
  for (const name of OWN) await r.removeEntry(name, { recursive: true }).catch(() => {})
}

// ---------------- место ----------------

/** Папки программы в корне. Всё остальное в хранилище — от прежних версий. */
const OWN = ['autosave', 'media', 'masks']

async function sizeOf(h: FileSystemHandle): Promise<number> {
  if (h instanceof FileSystemFileHandle) return (await h.getFile()).size
  let n = 0
  for await (const child of (h as FileSystemDirectoryHandle).values()) n += await sizeOf(child)
  return n
}

/** Сколько занято: копии файлов по id (вместе с временами кадров и глубиной), маски по объектам, документ и чужие записи. */
export async function storedSizes() {
  const media = new Map<string, number>()
  for await (const h of (await dir('media')).values()) {
    const id = h.name.replace(/\.(times|depth)$/, '')
    media.set(id, (media.get(id) ?? 0) + (await sizeOf(h)))
  }
  const masks = new Map<string, number>()
  for await (const h of (await dir('masks')).values()) masks.set(h.name, await sizeOf(h))
  const autosave = await sizeOf(await dir('autosave'))
  let foreign = 0
  for await (const h of (await root()).values()) if (!OWN.includes(h.name)) foreign += await sizeOf(h)
  for (const name of (await globalThis.caches?.keys()) ?? []) {
    const cache = await caches.open(name)
    for (const req of await cache.keys()) foreign += (await (await cache.match(req))?.blob())?.size ?? 0
  }
  return { media, masks, autosave, foreign }
}

/** Удалить копии файлов и маски объектов. Файл, который ещё пишется, уберёт sweep при запуске. */
export async function removeStored(media: string[], subjects: string[]) {
  const m = await dir('media')
  for (const id of media) for (const name of [id, `${id}.times`, `${id}.depth`]) await m.removeEntry(name).catch(() => {})
  const k = await dir('masks')
  for (const id of subjects) await k.removeEntry(id, { recursive: true }).catch(() => {})
}

/** Удалить всё, что лежит в хранилище не от программы: чужие папки в корне и кэши. */
export async function removeForeign() {
  const r = await root()
  for (const name of await names(r)) if (!OWN.includes(name)) await r.removeEntry(name, { recursive: true }).catch(() => {})
  for (const name of (await globalThis.caches?.keys()) ?? []) await caches.delete(name)
}
