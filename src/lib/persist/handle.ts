/// Папка проекта на диске пользователя: что за папка и где в ней файлы. Дескриптор хранится в IndexedDB,
/// а разрешение на него браузер может отозвать между запусками, поэтому доступ всегда проверяется.
import { fileIn } from './opfs'

export const PROJECT_FILE = 'project.studiox'
export const MEDIA_DIR = 'media'
export const MASKS_DIR = 'masks'

const DB = 'studiox'
const STORE = 'handles'
const KEY = 'folder'

/** Папка текущего проекта и имена файлов в её media/ по id файла. */
export const link: { dir: FileSystemDirectoryHandle | null; media: Record<string, string> } = { dir: null, media: {} }

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function request<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

/** Запомнить папку. Не вышло — обойдёмся: после перезагрузки «Сохранить» просто спросит её заново. */
export const rememberFolder = (dir: FileSystemDirectoryHandle) => request('readwrite', (s) => s.put(dir, KEY)).catch((err) => console.warn('Папка проекта не запомнилась', err))

/** Папка прошлого сохранения или null. Без IndexedDB проект работает как без папки. */
export async function recallFolder() {
  try {
    return ((await request('readonly', (s) => s.get(KEY))) as FileSystemDirectoryHandle | undefined) ?? null
  } catch (err) {
    console.warn('Папка проекта не прочиталась', err)
    return null
  }
}

export async function forgetFolder() {
  link.dir = null
  link.media = {}
  await request('readwrite', (s) => s.delete(KEY)).catch((err) => console.warn('Папка проекта не забылась', err))
}

export const hasAccess = async (dir: FileSystemDirectoryHandle, mode: 'read' | 'readwrite' = 'read') => (await dir.queryPermission({ mode })) === 'granted'

/** Запросить доступ. Нужен жест пользователя: клавиша или клик. */
export async function askAccess(dir: FileSystemDirectoryHandle) {
  return (await hasAccess(dir, 'readwrite')) || (await dir.requestPermission({ mode: 'readwrite' })) === 'granted'
}

/** Файл из media/ папки по id или null, если его там нет. */
export async function mediaInFolder(dir: FileSystemDirectoryHandle, id: string) {
  const name = link.media[id]
  if (!name) return null
  try {
    return await fileIn(await dir.getDirectoryHandle(MEDIA_DIR), name)
  } catch {
    return null
  }
}
