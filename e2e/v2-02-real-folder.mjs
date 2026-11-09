// Этап 02 на настоящем каталоге: заглушки не показывают, как браузер обращается с доступом к папке.
// Окно выбора в проверке не открыть, поэтому дескриптор берётся из перетаскивания через протокол отладки. Такой дескриптор даёт только чтение,
// а запрос на запись без интерфейса не отвечает: папку собирает сама проверка, запись проверяется в v2-02-folder.mjs на каталоге OPFS.
// Главное здесь: при перезагрузке браузер отзывает доступ (prompt), поэтому проект открывается на той же странице.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { finish, fixtures, importFile, ok, open, section } from './lib.mjs'

const { video, image } = fixtures()
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studiox-real-'))
const dir = path.join(root, 'Настоящая папка')
fs.mkdirSync(dir)

const app = await open()
const { ctx, page } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const cdp = await ctx.newCDPSession(page)

const catcher = () => {
  window.__dropped = null
  window.addEventListener(
    'drop',
    (e) => {
      // Дескриптор можно попросить только внутри самого события
      void [...e.dataTransfer.items][0]?.getAsFileSystemHandle?.().then((h) => (window.__dropped = h))
    },
    true,
  )
}
await ctx.addInitScript(catcher)
await ev(catcher)

const framesOf = () =>
  ev(async () => {
    await document.fonts.ready
    const out = []
    for (const n of [0, 30, 90]) {
      const { data } = await window.__frame.framePixels(n)
      const h = await crypto.subtle.digest('SHA-256', data)
      out.push([...new Uint8Array(h).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(''))
    }
    return out.join()
  })

section('Папка проекта на настоящем диске')
await importFile(page, video, 1)
await importFile(page, image, 2)
await ev(() => {
  const S = window.__editor
  S.getState().addText({ name: 'Текст', text: 'Настоящая папка', duration: 6 })
  S.getState().updateClip(S.getState().clips[1].id, { duration: 6 })
  S.setState({ projectName: 'Настоящий проект' })
})
await page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)
const framesBefore = await framesOf()
// Документ — настоящий результат saveTo, файлы — исходники
const text = await ev(async () => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('real-tmp', { create: true })
  await window.__folder.saveTo(d)
  return (await (await d.getFileHandle('project.studiox')).getFile()).text()
})
fs.writeFileSync(path.join(dir, 'project.studiox'), text)
fs.mkdirSync(path.join(dir, 'media'))
fs.copyFileSync(video, path.join(dir, 'media', 'test.mp4'))
fs.copyFileSync(image, path.join(dir, 'media', 'image.png'))

const data = { items: [], files: [dir], dragOperationsMask: 1 }
for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 400, y: 300, data })
await page.waitForFunction(() => !!window.__dropped, undefined, { timeout: 5000 })
const h = await ev(() => ({ kind: window.__dropped.kind, name: window.__dropped.name }))
ok(h.kind === 'directory' && h.name === 'Настоящая папка', `настоящий дескриптор: ${h.kind} «${h.name}»`)

section('Открыть: на той же странице, файлы читаются с диска')
{
  const session0 = await ev(() => window.__editor.getState().session)
  await ev(async () => {
    window.__same = true
    await window.__folder.openFrom(window.__dropped)
  })
  await page.waitForFunction((s0) => window.__editor.getState().session > s0 && !window.__editor.getState().opening, session0, { timeout: 30000 })
  const s = await ev(async () => {
    const x = window.__editor.getState()
    return { same: window.__same === true, name: x.projectName, folder: x.projectFolder, kinds: Object.values(x.assets).map((a) => a.kind), relink: x.relinkOpen, perm: await window.__dropped.queryPermission({ mode: 'read' }), clips: x.clips.length }
  })
  ok(s.same, 'страница не перезапускалась')
  ok(s.perm === 'granted', 'доступ к папке на месте')
  ok(s.folder === 'Настоящая папка' && s.name === 'Настоящий проект' && s.clips === 3, 'проект открыт')
  ok(s.kinds.every((k) => k !== 'missing') && !s.relink, 'файлы читаются с диска, окна нет')
  ok((await framesOf()) === framesBefore, 'кадры совпали попиксельно')
  await ev(() => window.__playback.seek(0))
  await ev(() => window.__playback.play())
  await page.waitForTimeout(700)
  const t = await ev(() => window.__editor.getState().time)
  await ev(() => window.__playback.pause())
  ok(t > 0.2, `воспроизведение идёт: ${t.toFixed(2)} с`)
  await page.waitForFunction(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('media')
    const have = []
    for await (const k of d.keys()) have.push(k)
    return window.__editor.getState().mediaCopying === 0 && have.length >= 3
  })
  const size = await ev(async () => {
    const a = Object.values(window.__editor.getState().assets).find((x) => x.kind === 'video')
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('media')
    return (await (await d.getFileHandle(a.id)).getFile()).size
  })
  ok(size === fs.statSync(video).size, 'файлы докопировались в браузер полностью')
}

section('Перезагрузка: браузер отзывает доступ, а копии хватает')
{
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__folder && !!window.__frame && !!document.querySelector('header'))
  const s = await ev(async () => {
    const x = window.__editor.getState()
    const stored = await window.__folder.recallFolder()
    return { kinds: Object.values(x.assets).map((a) => a.kind), relink: x.relinkOpen, perm: stored ? await stored.queryPermission({ mode: 'read' }) : null, folder: x.projectFolder }
  })
  ok(s.perm === 'prompt', `доступ отозван, как и ожидается: ${s.perm}. Если стало granted, браузер изменил поведение`)
  ok(s.kinds.every((k) => k !== 'missing') && !s.relink, 'файлы на месте, окна нет')
  ok(s.folder === 'Настоящая папка', 'папка помнится')
  ok((await framesOf()) === framesBefore, 'кадры те же')
}

ok(app.errors.length === 0, `ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
await app.close()
fs.rmSync(root, { recursive: true, force: true })
finish()
