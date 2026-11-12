/// Локальные операции над библиотекой. Журнал завершает прерванные операции до следующего запроса.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { spawn, execFile } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import type { SfxEntry } from '../src/lib/library.ts'
import { SFX_CATEGORIES } from '../src/lib/sfxCategories'

type State = { entries: SfxEntry[]; trash: (SfxEntry & { categoryName?: string })[]; categories: Record<string, string> }
type Move = { from: string; to: string }
type Transaction = { state: State; moves: Move[]; remove: string[] }
const valid = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v)
const exists = async (p: string) => access(p).then(() => true, () => false)
const fail = (message: string, status = 400): never => { throw Object.assign(new Error(message), { status }) }
const title = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 160 ? v.trim() : fail('Название должно содержать от 1 до 160 знаков')
const json = async <T,>(p: string, fallback: T): Promise<T> => await exists(p) ? JSON.parse(await readFile(p, 'utf8')) as T : fallback

export function libraryPlugin(options: { root?: string } = {}): Plugin {
  let root = '', lib = '', trash = '', journal = ''
  let queue = Promise.resolve<unknown>(undefined)
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn)
    queue = next.catch(() => {})
    return next
  }
  // Проверяем каждый существующий компонент: симлинк не может вывести операцию за библиотеку.
  const safe = async (p: string) => {
    const relative = p.slice(root.length + 1)
    if (!p.startsWith(root + sep) || relative.split(sep).includes('..')) fail('Недопустимый путь')
    let part = root
    for (const component of relative.split(sep)) {
      part = join(part, component)
      try { if ((await lstat(part)).isSymbolicLink()) fail('Символические ссылки не поддерживаются') }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
    }
    return p
  }
  const atomic = async (p: string, value: unknown) => {
    await safe(p); await mkdir(dirname(p), { recursive: true })
    const temp = `${p}.${randomUUID()}.tmp`
    const data = Array.isArray(value) ? `[\n${value.map((e) => JSON.stringify(e)).join(',\n')}\n]\n` : JSON.stringify(value, null, 2) + '\n'
    try { await writeFile(temp, data, { flag: 'wx' }); await rename(temp, p) }
    finally { await rm(temp, { force: true }) }
  }
  const audioPath = (e: SfxEntry, deleted = false) => {
    if (!valid(e.id) || !valid(e.cat) || !['mp3', 'wav'].includes(e.ext)) fail('Недопустимая запись каталога')
    return deleted ? join(trash, 'sfx', `${e.id}.${e.ext}`) : join(lib, 'sfx', e.cat, `${e.id}.${e.ext}`)
  }
  const readState = async (): Promise<State> => {
    for (const p of [join(lib, 'sfx.json'), join(lib, 'sfx-categories.json'), join(trash, 'sfx.json')]) await safe(p)
    const entries = await json<SfxEntry[]>(join(lib, 'sfx.json'), [])
    const categories = await json<Record<string, string>>(join(lib, 'sfx-categories.json'), { ...SFX_CATEGORIES, imports: 'Мои звуки' })
    for (const e of entries) if (!categories[e.cat]) categories[e.cat] = SFX_CATEGORIES[e.cat] ?? e.cat
    return { entries, categories, trash: await json<SfxEntry[]>(join(trash, 'sfx.json'), []) }
  }
  const complete = async (tx: Transaction) => {
    for (const move of tx.moves) {
      await safe(move.from); await safe(move.to)
      if (await exists(move.from)) { await mkdir(dirname(move.to), { recursive: true }); await rename(move.from, move.to) }
      else if (!(await exists(move.to))) fail('Не найден файл незавершённой операции', 500)
    }
    await atomic(join(lib, 'sfx.json'), tx.state.entries)
    await atomic(join(lib, 'sfx-categories.json'), tx.state.categories)
    await atomic(join(trash, 'sfx.json'), tx.state.trash)
    for (const p of tx.remove) { await safe(p); await rm(p, { force: true }) }
    await rm(journal, { force: true })
  }
  const recover = async () => {
    await safe(journal)
    if (await exists(journal)) await complete(await json<Transaction>(journal, null as unknown as Transaction))
  }
  const commit = async (state: State, moves: Move[] = [], remove: string[] = []) => {
    // В журнал попадает только полностью проверенная операция. После записи всегда завершаем её вперёд.
    for (const m of moves) { await safe(m.from); await safe(m.to); if (!(await exists(m.from))) fail('Файл звука не найден', 404); if (await exists(m.to)) fail('Файл назначения уже существует', 409) }
    const tx = { state, moves, remove }
    await atomic(journal, tx)
    await complete(tx)
    return state
  }
  const body = async (req: IncomingMessage, limit: number) => {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) fail('Файл слишком большой (максимум 128 МБ)', 413)
      chunks.push(chunk)
    }
    if (!req.complete) fail('Загрузка прервана')
    return Buffer.concat(chunks)
  }
  const analyse = async (path: string) => {
    const info = await new Promise<string>((done, reject) => execFile('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_entries', 'format=format_name,duration:stream=codec_type', '-of', 'json', path], { timeout: 30000 }, (e, out) => e ? reject(Object.assign(new Error('Не удалось прочитать аудиофайл'), { status: 400 })) : done(out)))
    const probe = JSON.parse(info)
    const dur = Number(probe.format?.duration)
    if (!Number.isFinite(dur) || dur <= 0 || !['mp3', 'wav'].includes(probe.format?.format_name) || !probe.streams?.length || probe.streams.some((s: { codec_type: string }) => s.codec_type !== 'audio')) fail('Нужен настоящий аудиофайл MP3 или WAV')
    const bins = new Float32Array(64)
    await new Promise<void>((done, reject) => {
      const ff = spawn('ffmpeg', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-i', path, '-ac', '1', '-ar', '2000', '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'ignore'] })
      let index = 0, tail = Buffer.alloc(0)
      const timer = setTimeout(() => ff.kill(), 120000)
      ff.stdout.on('data', (data: Buffer) => {
        const raw = Buffer.concat([tail, data]), end = raw.length - raw.length % 4
        for (let at = 0; at < end; at += 4) { const bin = Math.min(63, Math.floor(index++ / (dur * 2000) * 64)); bins[bin] = Math.max(bins[bin], Math.abs(raw.readFloatLE(at))) }
        tail = raw.subarray(end)
      })
      ff.on('error', (e) => { clearTimeout(timer); reject(e) })
      ff.on('close', (code) => { clearTimeout(timer); code === 0 ? done() : reject(new Error('Не удалось построить волну')) })
    })
    const max = Math.max(...bins)
    return { dur: Math.round(dur * 1000) / 1000, peaks: Buffer.from(Array.from(bins, (v) => max ? Math.round(v / max * 255) : 0)).toString('base64') }
  }
  const action = async (input: Record<string, unknown>) => {
    const s = await readState(), moves: Move[] = [], remove: string[] = []
    const ids = input.ids === undefined ? [] : input.ids
    if (!Array.isArray(ids) || ids.length > 10000 || !ids.every(valid)) fail('Недопустимый id')
    const selected = new Set(ids as string[])
    const category = () => valid(input.cat) && Object.hasOwn(s.categories, input.cat) ? input.cat : fail('Категория не найдена')
    const take = (deleted = false) => {
      const list = deleted ? s.trash : s.entries, rows = list.filter((e) => selected.has(e.id))
      if (!rows.length || rows.length !== selected.size) fail('Звук не найден', 404)
      return rows
    }
    const toTrash = (rows: SfxEntry[]) => {
      for (const e of rows) { moves.push({ from: audioPath(e), to: audioPath(e, true) }); s.trash.push({ ...e, categoryName: s.categories[e.cat] }) }
      const set = new Set(rows.map((e) => e.id)); s.entries = s.entries.filter((e) => !set.has(e.id))
    }
    switch (input.type) {
      case 'rename': { const rows = take(); if (rows.length !== 1) fail('Выбери один звук'); rows[0].name = title(input.name); break }
      case 'move': { const cat = category(); for (const e of take()) { if (e.cat !== cat) moves.push({ from: audioPath(e), to: audioPath({ ...e, cat }) }); e.cat = cat } break }
      case 'trash': toTrash(take()); break
      case 'restore': {
        for (const e of take(true)) {
          if (!Object.hasOwn(s.categories, e.cat)) s.categories[e.cat] = ('categoryName' in e ? e.categoryName as string : undefined) ?? SFX_CATEGORIES[e.cat] ?? 'Восстановленные'
          moves.push({ from: audioPath(e, true), to: audioPath(e) }); const { categoryName: _, ...restored } = e as SfxEntry & { categoryName?: string }; s.entries.push(restored)
        }
        s.trash = s.trash.filter((e) => !selected.has(e.id)); break
      }
      case 'purge': { for (const e of take(true)) remove.push(audioPath(e, true)); s.trash = s.trash.filter((e) => !selected.has(e.id)); break }
      case 'empty': { for (const e of s.trash) remove.push(audioPath(e, true)); s.trash = []; break }
      case 'category-create': { const name = title(input.name); if (Object.values(s.categories).includes(name)) fail('Такая категория уже есть'); s.categories[`cat_${randomUUID().replaceAll('-', '')}`] = name; break }
      case 'category-rename': s.categories[category()] = title(input.name); break
      case 'category-delete': { const cat = category(); toTrash(s.entries.filter((e) => e.cat === cat)); delete s.categories[cat]; break }
      default: fail('Неизвестное действие')
    }
    return commit(s, moves, remove)
  }
  const stream = async (req: IncomingMessage, res: ServerResponse, p: string) => {
    await safe(p)
    let stat
    try { stat = await lstat(p) } catch { res.statusCode = 404; res.end(); return }
    if (!stat.isFile()) { res.statusCode = 404; res.end(); return }
    const ext = extname(p)
    res.setHeader('Content-Type', ({ '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.json': 'application/json', '.svg': 'image/svg+xml' } as Record<string, string>)[ext] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Accept-Ranges', 'bytes')
    let start = 0, end = stat.size - 1
    if (req.headers.range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
      if (!m || (!m[1] && !m[2])) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return }
      if (m[1]) { start = +m[1]; end = m[2] ? Math.min(end, +m[2]) : end }
      else start = Math.max(0, stat.size - +m[2])
      if (start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return }
      res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`)
    }
    res.setHeader('Content-Length', stat.size ? end - start + 1 : 0)
    if (req.method === 'HEAD' || !stat.size) { res.end(); return }
    const source = createReadStream(p, { start, end })
    source.on('error', () => res.destroy()); res.on('close', () => source.destroy()); source.pipe(res)
  }
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const api = url.pathname.startsWith('/api/library/sfx/'), library = url.pathname.startsWith('/library/')
    if (!api && !library) { next(); return }
    const reply = (status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)) }
    void (async () => {
      if (api) {
        const host = req.headers.host ?? '', origin = req.headers.origin
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) || (origin && origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') fail('Доступ разрешён только локальному приложению', 403)
      }
      if (library) {
        if (!['GET', 'HEAD'].includes(req.method ?? '')) fail('Метод не поддерживается', 405)
        const parts = decodeURIComponent(url.pathname).slice('/library/'.length).split('/')
        if (parts.some((p) => !/^[a-zA-Z0-9_.-]+$/.test(p) || p === '.' || p === '..')) fail('Недопустимый путь')
        await serial(async () => { await recover(); await stream(req, res, join(lib, ...parts)) }); return
      }
      const route = url.pathname.slice('/api/library/sfx/'.length)
      if (req.method === 'GET' && route === 'state') { reply(200, await serial(async () => { await recover(); return readState() })); return }
      if (['GET', 'HEAD'].includes(req.method ?? '') && route.startsWith('trash/')) {
        const id = route.slice(6); if (!valid(id)) fail('Недопустимый id')
        await serial(async () => { await recover(); const e = (await readState()).trash.find((e) => e.id === id); if (!e) fail('Звук не найден', 404); await stream(req, res, audioPath(e!, true)) }); return
      }
      if (req.method !== 'POST') fail('Метод не поддерживается', 405)
      if (route === 'action') {
        if (!req.headers['content-type']?.startsWith('application/json')) fail('Нужен JSON', 415)
        const input = JSON.parse((await body(req, 1024 * 1024)).toString())
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Нужен объект')
        reply(200, await serial(async () => { await recover(); return action(input) })); return
      }
      if (route === 'upload') {
        const name = decodeURIComponent(String(req.headers['x-file-name'] ?? '')), ext = extname(name).slice(1).toLowerCase(), cat = url.searchParams.get('cat')
        if (!['wav', 'mp3'].includes(ext) || !valid(cat)) fail('Нужен файл MP3 или WAV и категория')
        const buffer = await body(req, 128 * 1024 * 1024)
        const id = createHash('sha256').update(buffer).digest('hex')
        reply(200, await serial(async () => {
          await recover(); const state = await readState()
          if (!Object.hasOwn(state.categories, cat!)) fail('Категория не найдена')
          if ([...state.entries, ...state.trash].some((e) => e.id === id)) return { duplicate: true }
          // Изначальная библиотека получила id другим способом: сверяем содержимое кандидатов того же размера.
          for (const [rows, deleted] of [[state.entries, false], [state.trash, true]] as const) {
            for (const e of rows) if (e.size === buffer.length) {
              const path = await safe(audioPath(e, deleted))
              if (await exists(path) && createHash('sha256').update(await readFile(path)).digest('hex') === id) return { duplicate: true }
            }
          }
          const temp = join(trash, 'uploads', `${randomUUID()}.${ext}`)
          await safe(temp); await mkdir(dirname(temp), { recursive: true }); await writeFile(temp, buffer, { flag: 'wx' })
          try {
            const e = { id, cat: cat!, ext, name: title(name.replace(/\.[^.]+$/, '')), size: buffer.length, ...await analyse(temp), added: Date.now() }
            state.entries.push(e)
            return await commit(state, [{ from: temp, to: audioPath(e) }])
          } finally { if (!(await exists(journal))) await rm(temp, { force: true }) }
        })); return
      }
      fail('Неизвестное действие', 404)
    })().catch((e: unknown) => { if (!res.headersSent && !res.destroyed) reply((e as { status?: number }).status ?? 500, { error: e instanceof Error ? e.message : 'Ошибка библиотеки' }) })
  }
  return {
    name: 'studiox-library',
    configResolved(config) { root = resolve(options.root ?? process.env.STUDIOX_LIBRARY_ROOT ?? config.root); lib = join(root, 'public', 'library'); trash = join(root, 'library-trash'); journal = join(trash, 'transaction.json') },
    configureServer(server) { server.middlewares.use(middleware) },
    configurePreviewServer(server) { server.middlewares.use(middleware) },
  }
}
