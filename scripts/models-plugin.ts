/// Папка нейросетей на dev-сервере: отдаёт `/models/…` с диска, сообщает, что установлено,
/// и ставит недостающее по кнопке «Установить» (только модели из списка, только в `public/models/`).
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { MODEL_PACKS, MODEL_PACK_ORDER, type ModelPack } from '../src/lib/modelFiles.ts'
import { fail, fileState, installPack, modelsDir, safePath } from './models-core.ts'

type Status = { state: 'ok' | 'missing' | 'corrupt' | 'installing'; loaded: number; total: number; error: string | null }

const isPack = (v: unknown): v is ModelPack => typeof v === 'string' && Object.hasOwn(MODEL_PACKS, v)

export function modelsPlugin(options: { root?: string } = {}): Plugin {
  let dir = ''
  let queue = Promise.resolve()
  const installing = new Map<ModelPack, { loaded: number; total: number }>()
  const errors = new Map<ModelPack, string>()

  const status = async (pack: ModelPack): Promise<Status> => {
    const run = installing.get(pack)
    if (run) return { state: 'installing', ...run, error: null }
    const states = await Promise.all(MODEL_PACKS[pack].files.map((f) => fileState(dir, f)))
    const state = states.includes('corrupt') ? 'corrupt' : states.includes('missing') ? 'missing' : 'ok'
    return { state, loaded: 0, total: 0, error: state === 'ok' ? null : (errors.get(pack) ?? null) }
  }

  const install = (pack: ModelPack) => {
    if (installing.has(pack)) return
    installing.set(pack, { loaded: 0, total: 0 })
    errors.delete(pack)
    queue = queue
      .then(() => installPack(dir, pack, (loaded, total) => installing.set(pack, { loaded, total })))
      .catch((e: unknown) => {
        errors.set(pack, e instanceof Error ? e.message : String(e))
      })
      .finally(() => installing.delete(pack))
  }

  const serveFile = async (req: IncomingMessage, res: ServerResponse, rel: string) => {
    const p = await safePath(dir, rel)
    const stat = await lstat(p).catch(() => null)
    if (!stat?.isFile()) fail('Файл модели не найден', 404)
    res.writeHead(200, {
      'Content-Type': rel.endsWith('.json') ? 'application/json' : 'application/octet-stream',
      'Content-Length': stat!.size,
      'Cache-Control': 'no-store',
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const source = createReadStream(p)
    source.on('error', () => res.destroy())
    res.on('close', () => source.destroy())
    source.pipe(res)
  }

  const body = async (req: IncomingMessage) => {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > 4096) fail('Слишком большой запрос', 413)
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString()
  }

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    // Разбор адреса склеивает `..`: решаем по сырому пути, чтобы `/models/../x` получил отказ, а не чужой файл
    const raw = (req.url ?? '/').split('?')[0]
    const url = new URL(req.url ?? '/', 'http://localhost')
    const api = url.pathname.startsWith('/api/models/')
    const file = raw.startsWith('/models/')
    if (!api && !file) {
      next()
      return
    }
    const reply = (code: number, value: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(value))
    }
    void (async () => {
      if (!['GET', 'HEAD', ...(api ? ['POST'] : [])].includes(req.method ?? '')) fail('Метод не поддерживается', 405)
      if (file) {
        await serveFile(req, res, decodeURIComponent(raw.slice('/models/'.length)))
        return
      }
      const host = req.headers.host ?? ''
      const origin = req.headers.origin
      if (
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ||
        (origin && origin !== `http://${host}`) ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        fail('Доступ разрешён только локальному приложению', 403)
      const route = url.pathname.slice('/api/models/'.length)
      if (route === 'state' && req.method === 'GET') {
        const packs = Object.fromEntries(await Promise.all(MODEL_PACK_ORDER.map(async (p) => [p, await status(p)] as const)))
        reply(200, { packs })
        return
      }
      if (route === 'install' && req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) fail('Нужен JSON', 415)
        let input: unknown
        try {
          input = JSON.parse(await body(req))
        } catch {
          fail('Нужен JSON')
        }
        // Только имя модели: путь и адрес берутся из списка, прислать их нельзя
        const keys = input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input) : []
        const model = (input as { model?: unknown } | null)?.model
        if (keys.length !== 1 || keys[0] !== 'model' || !isPack(model)) fail('Такой модели нет в списке')
        install(model as ModelPack)
        reply(202, { ok: true })
        return
      }
      fail('Неизвестное действие', 404)
    })().catch((e: unknown) => {
      if (!res.headersSent && !res.destroyed) reply((e as { status?: number }).status ?? 500, { error: e instanceof Error ? e.message : 'Ошибка папки моделей' })
    })
  }

  return {
    name: 'studiox-models',
    configResolved(config) {
      dir = modelsDir(resolve(options.root ?? config.root))
    },
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}
