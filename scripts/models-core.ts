/// Установка файлов нейросетей в `public/models/` — общий код `pnpm models` и dev-сервера.
/// Ставятся только файлы из `src/lib/modelFiles.ts` по их адресам; оборванная загрузка докачивается
/// с места обрыва, файл занимает своё место только после сверки SHA-256.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadable } from 'node:stream/web'
import { MODEL_PACKS, type ModelFile, type ModelPack } from '../src/lib/modelFiles.ts'

export type FileState = 'ok' | 'missing' | 'corrupt'
type Progress = (loaded: number, total: number) => void

export const modelsDir = (root: string) => join(root, 'public', 'models')

export const fail = (message: string, status = 400): never => {
  throw Object.assign(new Error(message), { status })
}

const KNOWN = new Map(Object.values(MODEL_PACKS).flatMap((p) => p.files.map((f) => [f.path, f] as const)))

const sizeOf = async (p: string) => {
  try {
    const s = await lstat(p)
    return s.isFile() ? s.size : null
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

/**
 * Путь внутри папки моделей: только простые имена, без `..` и без символических ссылок внутри.
 * Сама папка может быть ссылкой — например, на внешний диск, где пользователь её хранит.
 */
export async function safePath(dir: string, rel: string) {
  const parts = rel.split('/')
  if (parts.some((p) => !/^[a-zA-Z0-9_.-]{1,120}$/.test(p) || p === '.' || p === '..')) fail('Недопустимый путь')
  let cur = dir
  for (const part of parts) {
    cur = join(cur, part)
    try {
      if ((await lstat(cur)).isSymbolicLink()) fail('Символические ссылки не поддерживаются')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
  return cur
}

export async function sha256(p: string) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(p), hash)
  return hash.digest('hex')
}

/** Быстрая сверка по размеру — так её делает и воркер при загрузке. */
export async function fileState(dir: string, f: ModelFile): Promise<FileState> {
  const size = await sizeOf(await safePath(dir, f.path))
  return size === null ? 'missing' : size === f.size ? 'ok' : 'corrupt'
}

/** Полная сверка с контрольной суммой. */
export async function checkFile(dir: string, f: ModelFile): Promise<{ state: FileState; size: number | null }> {
  const p = await safePath(dir, f.path)
  const size = await sizeOf(p)
  if (size === null) return { state: 'missing', size }
  return { state: size === f.size && (await sha256(p)) === f.sha256 ? 'ok' : 'corrupt', size }
}

async function download(f: ModelFile, part: string, onProgress: Progress) {
  let from = (await sizeOf(part)) ?? 0
  if (from >= f.size) {
    await rm(part, { force: true })
    from = 0
  }
  const res = await fetch(f.url, { headers: from ? { Range: `bytes=${from}-` } : {} }).catch(() =>
    fail(`Нет связи с Hugging Face — ${f.path} не скачан. Проверь интернет и повтори`, 502),
  )
  if (from && res.status === 200) from = 0
  else if (res.status !== (from ? 206 : 200)) fail(`Не удалось скачать ${f.path}: HTTP ${res.status}`, 502)
  if (from && !res.headers.get('content-range')?.startsWith(`bytes ${from}-`)) fail(`Сервер прислал не тот кусок ${f.path}`, 502)
  if (!res.body) fail(`Пустой ответ на ${f.path}`, 502)
  let loaded = from
  onProgress(loaded, f.size)
  const body = Readable.fromWeb(res.body as WebReadable<Uint8Array>)
  body.on('data', (chunk: Buffer) => {
    loaded += chunk.length
    onProgress(loaded, f.size)
  })
  await pipeline(body, createWriteStream(part, { flags: from ? 'a' : 'w' })).catch(() =>
    fail(`Загрузка ${f.path} оборвалась — повтори, продолжится с места обрыва`, 502),
  )
}

/**
 * Ставит один файл. Принимает только запись из списка моделей целиком: путь и адрес не могут прийти извне.
 * Возвращает false, если файл уже был на месте и цел.
 */
export async function installFile(dir: string, f: ModelFile, onProgress: Progress = () => {}) {
  const known = KNOWN.get(f.path)
  if (!known || known.url !== f.url || known.size !== f.size || known.sha256 !== f.sha256) fail('Файла нет в списке моделей')
  const target = await safePath(dir, f.path)
  const part = await safePath(dir, `${f.path}.part`)
  await mkdir(dirname(target), { recursive: true })
  const have = await sizeOf(target)
  if (have === f.size && (await sha256(target)) === f.sha256) return false
  // Обрезанный файл — начало настоящего: докачиваем с его конца. Остальное битое качаем заново.
  if (have !== null) {
    if (have < f.size && ((await sizeOf(part)) ?? 0) < have) await rename(target, part)
    else await rm(target)
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    await download(f, part, onProgress)
    if ((await sizeOf(part)) === f.size && (await sha256(part)) === f.sha256) {
      await rename(part, target)
      return true
    }
    // Докачанное начало само могло быть испорчено: второй раз — целиком.
    await rm(part, { force: true })
  }
  return fail(`Контрольная сумма ${f.path} не совпала со списком`, 502)
}

/** Ставит недостающие и битые файлы модели; ход — суммарно по всем её файлам. */
export async function installPack(dir: string, pack: ModelPack, onProgress: Progress = () => {}) {
  const files = MODEL_PACKS[pack].files
  const total = files.reduce((a, f) => a + f.size, 0)
  let done = 0
  for (const f of files) {
    await installFile(dir, f, (loaded) => onProgress(done + loaded, total))
    done += f.size
  }
}
