/// Действия меню «Файл»: выбор папки, разрешения, вопрос о несохранённом. Сама запись и чтение — folder.ts.
import { hasUnsaved, notify, useEditor } from '../../store/editor'
import { DEFAULT_PROJECT_NAME } from '../project'
import { newProject } from './autosave'
import { foldName, openFrom, ProjectError, readProject, safeName, saveTo } from './folder'
import { askAccess, link } from './handle'
import { names } from './opfs'

const st = () => useEditor.getState()

async function pickFolder() {
  if (!window.showDirectoryPicker) {
    notify('Проект в папке работает только в Chrome')
    return null
  }
  try {
    return await window.showDirectoryPicker({ id: 'studiox-project', mode: 'readwrite', startIn: 'documents' })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null
    console.warn('Выбор папки', err)
    notify('Папку открыть не удалось')
    return null
  }
}

/** Куда сохранять: выбранная папка, а если там уже что-то лежит — новая папка внутри неё: чужое не затираем. */
async function targetFolder(picked: FileSystemDirectoryHandle) {
  if (link.dir && (await link.dir.isSameEntry(picked))) return picked
  const inside = (await names(picked)).filter((n) => n !== '.DS_Store')
  if (!inside.length) {
    // Пользователь сам назвал папку: безымянный проект берёт это имя
    if (st().projectName === DEFAULT_PROJECT_NAME) useEditor.setState({ projectName: picked.name })
    return picked
  }
  const base = safeName(st().projectName)
  const taken = new Set(inside.map(foldName))
  let name = base
  for (let i = 2; taken.has(foldName(name)); i++) name = `${base} ${i}`
  return picked.getDirectoryHandle(name, { create: true })
}

function failText(err: unknown) {
  if (err instanceof ProjectError) return err.message
  if (err instanceof DOMException && err.name === 'QuotaExceededError') return 'Не хватает места на диске: проект не сохранён'
  if (err instanceof DOMException && err.name === 'NotAllowedError') return 'Нет доступа к папке: проект не сохранён'
  return `Не удалось сохранить проект: ${err instanceof Error ? err.message : String(err)}`
}

async function chooseAndWrite() {
  const picked = await pickFolder()
  if (!picked) return false
  try {
    return await write(await targetFolder(picked))
  } catch (err) {
    console.warn('Сохранение проекта', err)
    notify(failText(err))
    return false
  }
}

async function write(dir: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    await saveTo(dir)
    notify(`Проект сохранён в папку «${dir.name}»`)
    return true
  } catch (err) {
    // Папку переместили или удалили: выбрать новую
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      notify(`Папка «${dir.name}» не найдена: выбери, куда сохранить`)
      return chooseAndWrite()
    }
    console.warn('Сохранение проекта', err)
    notify(failText(err))
    return false
  }
}

let running: Promise<boolean> | null = null
function exclusive(job: () => Promise<boolean>) {
  running ??= job().finally(() => {
    running = null
  })
  return running
}

/** ⌘S: в свою папку, а если её ещё нет — как «Сохранить как». После перезагрузки браузер спросит разрешение. */
export function saveProject() {
  return exclusive(async () => {
    const dir = link.dir
    if (!dir) return chooseAndWrite()
    let allowed = false
    try {
      allowed = await askAccess(dir)
    } catch (err) {
      console.warn('Разрешение на папку', err)
    }
    if (!allowed) {
      notify('Нет доступа к папке: проект не сохранён')
      return false
    }
    return write(dir)
  })
}

/** ⇧⌘S: в другую папку. Дальше проект работает с ней. */
export const saveProjectAs = () => exclusive(chooseAndWrite)

// ---------------- вопрос о несохранённом ----------------

export type SaveAnswer = 'save' | 'discard' | 'cancel'
let answer: ((a: SaveAnswer) => void) | null = null

export function answerSave(a: SaveAnswer) {
  useEditor.setState({ askSave: false })
  answer?.(a)
  answer = null
}

/** Можно ли уходить от текущего проекта: при несохранённых правках спрашивает. */
async function canLeave() {
  if (!hasUnsaved(st())) return true
  useEditor.setState({ askSave: true })
  const a = await new Promise<SaveAnswer>((resolve) => {
    answer = resolve
  })
  if (a === 'cancel') return false
  return a === 'discard' || saveProject()
}

export async function startNewProject() {
  if (await canLeave()) await newProject()
}

/** Сначала папка: передумал в окне выбора — вопросов нет. Папка без проекта тоже не тревожит текущий. */
export async function openProject() {
  const dir = await pickFolder()
  if (!dir) return
  try {
    await readProject(dir)
  } catch (err) {
    if (!(err instanceof ProjectError)) console.warn('Открытие проекта', err)
    notify(err instanceof ProjectError ? err.message : 'Проект не открылся')
    return
  }
  if (await canLeave()) await openFrom(dir)
}
