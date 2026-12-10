/// Шрифты программы на dev-сервере: свои файлы, скачивание из Google Fonts, удаление в корзину, образцы Google для списка.
// Каталог — public/library/fonts.json, файлы — public/library/fonts/ (вне git), удалённое — library-trash/fonts/.
import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { guessStyle, parseFont } from '../src/lib/fontFile.ts'
import type { GoogleFont, LibFamily } from '../src/lib/fontTypes.ts'
import { downloadGoogle, familyOf, googlePreviewUrl, slug, sortFamilies } from './fonts-core.ts'

const fail = (message: string, status = 400): never => { throw Object.assign(new Error(message), { status }) }
const exists = (p: string) => access(p).then(() => true, () => false)
const same = (a: number | [number, number], b: number | [number, number]) => JSON.stringify(a) === JSON.stringify(b)

export function fontsPlugin(options: { root?: string } = {}): Plugin {
  let lib = '', files = '', index = '', catalog = '', trash = ''
  let queue = Promise.resolve<unknown>(undefined)
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn)
    queue = next.catch(() => {})
    return next
  }
  // Путь из каталога не выходит за свою папку
  const inside = (base: string, rel: string) => {
    const p = resolve(base, rel)
    if (!p.startsWith(base + sep)) fail('Недопустимый путь')
    return p
  }
  const readIndex = async (): Promise<LibFamily[]> => await exists(index) ? JSON.parse(await readFile(index, 'utf8')) : []
  const writeIndex = async (list: LibFamily[]) => {
    const temp = `${index}.${randomUUID()}.tmp`
    try { await writeFile(temp, `[\n${sortFamilies(list).map((e) => JSON.stringify(e)).join(',\n')}\n]\n`, { flag: 'wx' }); await rename(temp, index) }
    finally { await rm(temp, { force: true }) }
  }
  const googleList = async (): Promise<GoogleFont[]> => JSON.parse(await readFile(catalog, 'utf8'))
  const free = async (p: string) => {
    const ext = extname(p), base = p.slice(0, -ext.length)
    for (let i = 2; await exists(p); i++) p = `${base}-${i}${ext}`
    return p
  }
  const body = async (req: IncomingMessage, limit: number) => {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) fail('Файл слишком большой (максимум 64 МБ)', 413)
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }

  const add = (name: string, bytes: Buffer) => serial(async () => {
    const ext = extname(name).toLowerCase()
    if (ext !== '.ttf' && ext !== '.otf') fail('Нужен файл TTF или OTF')
    let info
    try { info = parseFont(bytes) } catch (e) { fail(`Не читается как шрифт: ${(e as Error).message}`) }
    if (!info!.latin && !info!.cyr) fail('В шрифте нет ни латиницы, ни кириллицы')
    const { family } = familyOf(info!)
    const list = await readIndex()
    const weight = info!.range ?? info!.weight
    let fam = list.find((f) => f.family.toLowerCase() === family.toLowerCase())
    if (fam?.faces.some((f) => !!f.italic === info!.italic && same(f.weight, weight))) fail(`Такое начертание уже есть в «${fam.family}»`, 409)
    const google = (await googleList()).find((g) => g.family.toLowerCase() === info!.family.toLowerCase())
    const dir = fam?.faces[0] ? dirname(fam.faces[0].file) : slug(family)
    const target = await free(inside(files, `${dir}/${slug(name.slice(0, -ext.length))}${ext}`))
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes, { flag: 'wx' })
    const face = { file: target.slice(files.length + 1).split(sep).join('/'), weight, ...(info!.italic ? { italic: true } : {}) }
    if (fam) { fam.faces.push(face); fam.cyr ||= info!.cyr }
    else list.push(fam = { family, style: google?.style ?? guessStyle({ family, mono: info!.mono, panose: info!.panose }), cyr: info!.cyr, from: 'files', faces: [face] })
    await writeIndex(list)
    return fam
  })

  const installGoogle = (family: string) => serial(async () => {
    const g = (await googleList()).find((f) => f.family === family) ?? fail(`Нет «${family}» в каталоге Google Fonts`, 404)
    const list = await readIndex()
    const have = list.find((f) => f.family.toLowerCase() === family.toLowerCase())
    if (have) return have
    const { faces, cyr } = await downloadGoogle(g.family, join(files, 'google'), parseFont)
    const fam: LibFamily = { family: g.family, style: g.style, cyr, from: 'google', faces: faces.map((f) => ({ ...f, file: `google/${f.file}` })) }
    list.push(fam)
    await writeIndex(list)
    return fam
  })

  const remove = (family: string) => serial(async () => {
    const list = await readIndex()
    const fam = list.find((f) => f.family === family) ?? fail(`Нет «${family}» среди установленных`, 404)
    for (const f of fam.faces) {
      const from = inside(files, f.file), to = await free(inside(trash, f.file))
      if (!(await exists(from))) continue
      await mkdir(dirname(to), { recursive: true })
      await rename(from, to)
      // Пустая папка семейства не остаётся
      const dir = dirname(from)
      if (dir !== files && !(await readdir(dir)).some((n) => !n.startsWith('.') && !/^(OFL|LICENSE)/i.test(n))) await rm(dir, { recursive: true }).catch(() => rmdir(dir))
    }
    await writeIndex(list.filter((f) => f !== fam))
  })

  const send = (res: ServerResponse, status: number, data: unknown) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(data))
  }

  return {
    name: 'studiox-fonts',
    configResolved(config) {
      const root = options.root ?? config.root
      lib = join(root, 'public/library')
      files = join(lib, 'fonts')
      index = join(lib, 'fonts.json')
      catalog = join(lib, 'google-fonts.json')
      trash = join(root, 'library-trash/fonts')
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://x')
        if (!url.pathname.startsWith('/api/fonts/')) return next()
        try {
          if (req.method === 'GET' && url.pathname === '/api/fonts/google-preview') {
            const family = url.searchParams.get('family') ?? ''
            if (!(await googleList()).some((g) => g.family === family)) fail('Нет такого семейства', 404)
            const r = await fetch(await googlePreviewUrl(family))
            if (!r.ok) fail(`Google ответил ${r.status}`, 502)
            res.setHeader('Content-Type', 'font/ttf')
            res.setHeader('Cache-Control', 'max-age=604800')
            res.end(Buffer.from(await r.arrayBuffer()))
            return
          }
          if (req.method !== 'POST') fail('Нужен POST', 405)
          if (url.pathname === '/api/fonts/add') return send(res, 200, { family: await add(url.searchParams.get('name') ?? '', await body(req, 64 * 1024 * 1024)) })
          const input = JSON.parse((await body(req, 1024 * 1024)).toString('utf8') || '{}') as { family?: unknown }
          if (typeof input.family !== 'string' || !input.family) fail('Нужно имя семейства')
          if (url.pathname === '/api/fonts/google') return send(res, 200, { family: await installGoogle(input.family as string) })
          if (url.pathname === '/api/fonts/remove') { await remove(input.family as string); return send(res, 200, { ok: true }) }
          fail('Неизвестное действие', 404)
        } catch (e) {
          const err = e as Error & { status?: number; cause?: { code?: string } }
          const offline = err.cause?.code && /ENOTFOUND|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT/.test(err.cause.code)
          send(res, err.status ?? (offline ? 503 : 500), { error: offline ? 'Нет связи с Google Fonts' : err.message })
        }
      })
    },
  }
}
