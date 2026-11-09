/// Проект в папке: явное сохранение и открытие. Работа всегда идёт с копиями браузера (autosave.ts), папка — то, что можно перенести и открыть где угодно:
///   project.studiox — документ, тот же, что в автосохранении, плюс имена файлов
///   media/          — исходники с понятными именами
///   masks/<id>/     — маски выреза, журнал того же формата, что в браузере
/// Принимает любой FileSystemDirectoryHandle: в проверках вместо папки на диске подставляется каталог OPFS.
import { useEditor } from '../../store/editor'
import { masks, type MaskLayer, type Packed } from '../masks'
import type { VideoAsset, ImageAsset } from '../types'
import { resetHistory } from '../history'
import { contentRefs, markSaved, replaceProject, snapshot, uiFromStore } from './autosave'
import { DOC_VERSION, fromDoc, parseDoc } from './doc'
import { link, MASKS_DIR, MEDIA_DIR, PROJECT_FILE, rememberFolder } from './handle'
import { fileIn, maskBlob, names, put, putMaskFile, readMedia } from './opfs'
import { detachProject } from './session'

const st = () => useEditor.getState()
const LAYERS: MaskLayer[] = ['coarse', 'fine']

/** Ошибка, текст которой можно показать пользователю как есть. */
export class ProjectError extends Error {}

// ---------------- имена файлов ----------------

/** Для сравнения имён: на macOS регистр и форма букв по умолчанию не различаются. */
export const foldName = (name: string) => name.normalize('NFC').toLowerCase()

export function safeName(name: string) {
  const clean = name
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  return clean || 'файл'
}

function freeName(name: string, taken: Set<string>) {
  if (!taken.has(foldName(name))) return name
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let i = 2; ; i++) {
    const next = `${stem} (${i})${ext}`
    if (!taken.has(foldName(next))) return next
  }
}

// ---------------- сохранение ----------------

/** Какие маски уже в папке, по ссылкам на неизменяемые буферы. После перезагрузки этого не знаем: первое сохранение пишет маски заново. */
const inFolder = new Map<string, Map<number, Packed>>()
const maskKey = (id: string, layer: MaskLayer) => `${id}/${layer}`

function sameFrames(a: Map<number, Packed> | undefined, b: Map<number, Packed>) {
  if (!a || a.size !== b.size) return false
  for (const [f, d] of b) if (!a.has(f) || a.get(f) !== d) return false
  return true
}

/** Копия файла в папку. Исходник могли убрать с диска: тогда из копии браузера. */
async function copyFile(to: FileSystemDirectoryHandle, name: string, a: VideoAsset | ImageAsset) {
  try {
    await put(to, name, a.file)
  } catch (err) {
    const copy = await readMedia(a.id).catch(() => null)
    if (!copy || copy.size !== a.file.size) throw err
    await put(to, name, copy)
  }
}

/** Что записано: новые файлы и те, что уже лежали в папке. */
export interface SaveResult {
  copied: string[]
  kept: string[]
  masksWritten: number
}

async function oldMedia(dir: FileSystemDirectoryHandle): Promise<Record<string, string>> {
  const f = await fileIn(dir, PROJECT_FILE)
  if (!f) return {}
  try {
    const raw = JSON.parse(await f.text()) as { media?: Record<string, string> }
    return raw.media && typeof raw.media === 'object' ? raw.media : {}
  } catch {
    return {}
  }
}

/**
 * Записать проект в папку. Сначала файлы, потом документ: оборванная запись оставляет прошлую версию целой.
 * Файл, который уже лежит в папке с тем же именем и размером, не копируется повторно.
 */
export async function saveTo(dir: FileSystemDirectoryHandle): Promise<SaveResult> {
  // Проект на момент начала: правка во время записи в этот снимок не попала и останется несохранённой
  const doc = snapshot()
  const refs = contentRefs()
  const assets = st().assets
  if (!link.dir || !(await link.dir.isSameEntry(dir))) inFolder.clear()
  useEditor.setState({ saving: { done: 0, total: 0 } })
  try {
    const used = new Set(doc.clips.flatMap((c) => ('assetId' in c ? [c.assetId] : [])))
    const mediaDir = await dir.getDirectoryHandle(MEDIA_DIR, { create: true })
    const present = new Map<string, number>()
    for (const name of await names(mediaDir)) {
      const f = await fileIn(mediaDir, name)
      if (f) present.set(name, f.size)
    }
    // Записи про файлы, которых больше нет, не тянем дальше. Файл снятого слоя остаётся: отмена может вернуть слой
    const media: Record<string, string> = {}
    const was = await oldMedia(dir)
    for (const id in was) if (present.has(was[id])) media[id] = was[id]
    const claimed = () => new Set(Object.values(media).map(foldName))
    const plan: { name: string; asset: VideoAsset | ImageAsset }[] = []
    const kept: string[] = []
    for (const id of used) {
      const a = assets[id]
      if (!a || a.kind === 'missing') continue
      if (media[id] && present.get(media[id]) === a.file.size) {
        kept.push(media[id])
        continue
      }
      delete media[id]
      const name = safeName(a.name)
      const free = !claimed().has(foldName(name))
      if (free && present.get(name) === a.file.size) {
        media[id] = name
        kept.push(name)
        continue
      }
      const target = freeName(name, new Set([...claimed(), ...[...present.keys()].map(foldName)]))
      media[id] = target
      plan.push({ name: target, asset: a })
    }
    useEditor.setState({ saving: { done: 0, total: plan.length } })
    for (const [i, p] of plan.entries()) {
      await copyFile(mediaDir, p.name, p.asset)
      useEditor.setState({ saving: { done: i + 1, total: plan.length } })
    }

    const masksDir = await dir.getDirectoryHandle(MASKS_DIR, { create: true })
    const alive = new Set(doc.subjects.map((s) => s.id))
    for (const name of await names(masksDir)) if (!alive.has(name)) await masksDir.removeEntry(name, { recursive: true }).catch(() => {})
    let masksWritten = 0
    const nowIn = new Map<string, Map<number, Packed>>()
    for (const s of doc.subjects) {
      if (!masks.dims(s.id)) continue
      const sub = await masksDir.getDirectoryHandle(s.id, { create: true })
      for (const layer of LAYERS) {
        const cur = masks.packedAll(s.id, layer)
        const key = maskKey(s.id, layer)
        nowIn.set(key, cur)
        if (sameFrames(inFolder.get(key), cur)) continue
        await put(sub, `${layer}.bin`, maskBlob([...cur].map(([frame, data]) => ({ frame, data }))))
        masksWritten++
      }
    }

    // Описания только нужных файлов: чего нет в слоях, того нет и в документе
    const out = { ...doc, unsaved: false, media, assets: Object.fromEntries(Object.entries(doc.assets).filter(([id]) => used.has(id))) }
    await put(dir, PROJECT_FILE, JSON.stringify(out))

    inFolder.clear()
    for (const [k, v] of nowIn) inFolder.set(k, v)
    link.dir = dir
    link.media = media
    await rememberFolder(dir)
    useEditor.setState({ projectFolder: dir.name })
    markSaved(refs)
    return { copied: plan.map((p) => p.name), kept, masksWritten }
  } finally {
    useEditor.setState({ saving: null })
  }
}

// ---------------- открытие ----------------

/** Прочитать проект и проверить, что его можно открыть. Текущий проект это не трогает. */
export async function readProject(dir: FileSystemDirectoryHandle) {
  const f = await fileIn(dir, PROJECT_FILE)
  if (!f) throw new ProjectError('В этой папке нет проекта StudioX')
  let raw: Record<string, unknown>
  try {
    raw = parseDoc(await f.text()).raw
  } catch {
    throw new ProjectError('Файл проекта повреждён')
  }
  if ((raw.version as number) > DOC_VERSION) throw new ProjectError('Проект сохранён в более новой версии StudioX: обнови страницу')
  try {
    // Сразу через тот же разбор, что и при запуске: всё, что читается, идёт через reviveClip
    return { raw, doc: fromDoc(raw, uiFromStore()) }
  } catch {
    throw new ProjectError('Файл проекта повреждён')
  }
}

/** Открыть проект из папки вместо текущего. Текущий будет стёрт, спрашивать об этом надо раньше. */
export async function openFrom(dir: FileSystemDirectoryHandle) {
  const { raw, doc } = await readProject(dir)
  inFolder.clear()
  const copyMasks = async () => {
    for (const s of doc.subjects) {
      for (const layer of LAYERS) {
        try {
          const sub = await (await dir.getDirectoryHandle(MASKS_DIR)).getDirectoryHandle(s.id)
          const f = await fileIn(sub, `${layer}.bin`)
          if (f) await putMaskFile(s.id, layer, f)
        } catch (err) {
          // Папку масок могли удалить: объект пересчитается, остальной проект цел
          console.warn(`Маски ${s.id} не открылись`, err)
        }
      }
    }
  }
  await replaceProject({ ...raw, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : dir.name, unsaved: false }, dir, { detach: detachProject, copyMasks })
  // Пока проект поднимался, история видела, как менялись слои
  resetHistory()
}
