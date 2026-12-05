// Этап 01: перезагрузка ничего не теряет. Состояние совпадает с точностью до глубокого сравнения, кадр — попиксельно.
// Маски, запас масок и «что осталось пересчитать» переживают перезагрузку. Запись во время перезагрузки не портит проект.
// Битый документ заменяется вторым, потерянный файл становится заглушкой, остальное работает. Уборка, вторая вкладка, новый проект.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { ctx, shot } = app
let page = app.page
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms) => page.waitForTimeout(ms)

const ready = () => page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
const reload = async () => {
  await page.reload()
  await ready()
}

/** Состояние, которое обязано пережить перезагрузку, в виде строки: порядок полей не важен. */
const stateOf = () =>
  ev(() => {
    const s = window.__editor.getState()
    const sort = (x) => (Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])])) : x)
    const assets = Object.values(s.assets).map(({ file, url, bitmap, frameTimes, ...a }) => ({ ...a, fileName: file?.name, size: file?.size, mime: file?.type, modified: file?.lastModified, times: frameTimes && [...frameTimes] }))
    return JSON.stringify(
      sort(
        JSON.parse(
          JSON.stringify({
            project: s.project,
            clips: s.clips,
            subjects: s.subjects,
            assets,
            time: s.time,
            selection: s.selection,
            keySelection: [...s.keySelection],
            rowView: s.rowView,
            sectionOpen: s.sectionOpen,
            zoom: s.zoom,
            stageView: s.stageView,
            space: s.space,
            graphOpen: s.graphOpen,
            graphMode: s.graphMode,
            graphFocus: s.graphFocus?.items ?? null,
            labelWidth: s.labelWidth,
            range: s.range,
            snapping: s.snapping,
            gizmoSpace: s.gizmoSpace,
            showGuides: s.showGuides,
          }),
        ),
      ),
    )
  })

const firstDiff = (a, b) => {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return `…${a.slice(Math.max(0, i - 60), i + 60)}… против …${b.slice(Math.max(0, i - 60), i + 60)}…`
}

/** Хеши кадров рендера. Плейхед двигается, поэтому состояние снимать раньше. */
const frameHashes = (frames) =>
  ev(async (frames) => {
    await document.fonts.ready
    const out = []
    for (const n of frames) {
      const { data } = await window.__frame.framePixels(n)
      const h = await crypto.subtle.digest('SHA-256', data)
      out.push([...new Uint8Array(h).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(''))
    }
    return out
  }, frames)

const listDir = (name) =>
  ev(async (name) => {
    const r = await navigator.storage.getDirectory()
    try {
      const d = await r.getDirectoryHandle(name)
      const out = []
      for await (const k of d.keys()) out.push(k)
      return out.sort()
    } catch {
      return null
    }
  }, name)

const readSlot = (slot) =>
  ev(async (slot) => {
    const r = await navigator.storage.getDirectory()
    const d = await r.getDirectoryHandle('autosave')
    try {
      return await (await (await d.getFileHandle(`doc-${slot}.json`)).getFile()).text()
    } catch {
      return null
    }
  }, slot)

const writeSlot = (slot, text) =>
  ev(async ({ slot, text }) => {
    const r = await navigator.storage.getDirectory()
    const d = await r.getDirectoryHandle('autosave')
    const w = await (await d.getFileHandle(`doc-${slot}.json`, { create: true })).createWritable()
    await w.write(text)
    await w.close()
  }, { slot, text })

const freshestSlot = async () => {
  const seqOf = (t) => {
    try {
      return JSON.parse(t).seq
    } catch {
      return -1
    }
  }
  const [a, b] = await Promise.all([readSlot('a'), readSlot('b')])
  return seqOf(a) >= seqOf(b) ? 'a' : 'b'
}

const mlWorkers = () => ev(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('ml.worker')).length)
const copied = () => page.waitForFunction(() => window.__editor.getState().mediaCopying === 0)
const clipByName = (name) => ev((name) => window.__editor.getState().clips.find((c) => c.name === name), name)

const reset = () =>
  ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, zoom: null, assets: {} })
    window.__playback.seek(0)
  })

// ---------------------------------------------------------------------------------------------
section('Первый запуск: пустой проект, на диске ничего лишнего')
{
  ok((await ev(() => window.__editor.getState().clips.length)) === 0, 'нет слоёв')
  ok(!(await ev(() => JSON.parse(localStorage.getItem('studiox-settings') ?? '{}').state?.project)), 'проект больше не в настройках приложения')
  ok(await ev(async () => !!navigator.locks && (await navigator.locks.query()).held.some((l) => l.name === 'studiox-project')), 'вкладка держит замок проекта')
}

// ---------------------------------------------------------------------------------------------
section('Проект из настроек прошлой версии не теряется, даже если правок не было')
{
  await ev(() => window.__persist.wipe())
  // Открытая страница пишет настройки при любом изменении стора и затёрла бы подложенные: у неё запись выключена
  await ev(() => window.__editor.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }))
  await ev(() => localStorage.setItem('studiox-settings', JSON.stringify({ version: 5, state: { project: { width: 720, height: 1280, fps: 25, background: '#112233', motionBlur: false, shutterAngle: 180, trailFrames: 2, trailGain: 1 } } })))
  await reload()
  await wait(1100)
  await reload()
  const p = await ev(() => window.__editor.getState().project)
  ok(p.width === 720 && p.height === 1280 && p.fps === 25 && p.background === '#112233', `после двух перезагрузок формат на месте: ${p.width}×${p.height}`)
  await ev(() => window.__editor.getState().setProject({ width: 1080, height: 1920, fps: 30, background: '#000000', motionBlur: true, shutterAngle: 360, trailFrames: 4 }))
}

// ---------------------------------------------------------------------------------------------
section('Сцена: видео, картинка, текст, фигура с ключами и эффектом, группа, разрез')
await importFile(page, video, 1)
await importFile(page, image, 2)
const scene = await ev(async () => {
  const S = window.__editor
  const k = window.__keys
  const pick = () => S.getState().selection.at(-1)
  S.getState().updateClip(S.getState().clips[0].id, { name: 'Видео' })
  S.getState().updateClip(S.getState().clips[1].id, { name: 'Картинка', duration: 6 })
  S.getState().addText({ name: 'Заголовок', text: 'Привет, мир', duration: 6 })
  const text = pick()
  S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name: 'Фигура', duration: 6 }))
  const shape = pick()
  window.__playback.seek(0)
  k.toggleAnim(shape, 'position')
  k.writeProp(shape, 'position', [200, 300, 0])
  window.__playback.seek(1)
  k.writeProp(shape, 'position', [800, 1400, 120])
  k.toggleAnim(shape, 'opacity')
  k.writeProp(shape, 'opacity', 0.5)
  window.__effects.addEffect(shape, 'dropShadow')
  S.getState().setSelection([text, shape])
  const group = window.__groups.groupSelection()
  S.getState().updateClip(group, { name: 'Группа' })
  const v = S.getState().clips.find((c) => c.kind === 'video')
  window.__cuts.splitAt(2, v.id)
  window.__playback.seek(2.5)
  S.getState().select(text)
  window.__keys.revealProps?.('KeyP', false)
  S.setState({ sectionOpen: { [`${S.getState().clips.find((c) => c.id === text).track}:Текст`]: true }, zoom: 200, labelWidth: 280, snapping: false, gizmoSpace: 'world', range: { a: 1, b: 3 } })
  S.setState({ stageView: { scale: 0.5, ox: 12, oy: -7 } })
  return { text, shape, group }
})
await copied()
await wait(1000)
const before = await stateOf()
const seq0 = await ev(() => window.__persist.state().seq)
ok(seq0 > 0, `документ записан сам, без действий: запись № ${seq0}`)
ok((await listDir('media')).length === 3, `на диске файлы и времена кадров: ${(await listDir('media')).join(', ')}`)
await shot('v2-01-before')

const beforeTime = await ev(() => window.__editor.getState().time)
const framesBefore = await frameHashes([0, 15, 45, 60, 100])
await ev((t) => window.__playback.seek(t), beforeTime)
// Прокрутку ставим после кадров: перемотка на кадр 0 уводит таймлайн к плейхеду
await ev(() => {
  const sc = document.querySelector('[data-timeline-scroll]')
  sc.scrollLeft = 180
  sc.scrollTop = 30
})
await wait(120)
const scrollBefore = await ev(() => {
  const sc = document.querySelector('[data-timeline-scroll]')
  return [sc.scrollLeft, sc.scrollTop]
})
await ev(() => window.__persist.flush())

// ---------------------------------------------------------------------------------------------
section('Перезагрузка: состояние и кадр те же')
await reload()
{
  const after = await stateOf()
  ok(after === before, after === before ? 'состояние совпадает до глубокого сравнения' : `расходится: ${firstDiff(before, after)}`)
  const scrollAfter = await ev(() => {
    const sc = document.querySelector('[data-timeline-scroll]')
    return [sc.scrollLeft, sc.scrollTop]
  })
  ok(near(scrollAfter[0], scrollBefore[0], 1) && near(scrollAfter[1], scrollBefore[1], 1), `прокрутка таймлайна на месте: ${scrollAfter} (было ${scrollBefore})`)
  await shot('v2-01-after')
  const framesAfter = await frameHashes([0, 15, 45, 60, 100])
  ok(framesAfter.join() === framesBefore.join(), framesAfter.join() === framesBefore.join() ? 'пять кадров совпали попиксельно' : `кадры разные: ${framesBefore} / ${framesAfter}`)
  const assets = await ev(() => Object.values(window.__editor.getState().assets).map((a) => ({ kind: a.kind, name: a.name, file: a.file.name, type: a.file.type, size: a.file.size })))
  ok(assets.every((a) => a.file === a.name), `имена файлов сохранены: ${assets.map((a) => a.file)}`)
  ok(assets.find((a) => a.kind === 'video').type === 'video/mp4', 'тип файла сохранён')
}

// ---------------------------------------------------------------------------------------------
section('История: отмена пуста, базовый снимок — восстановленное состояние')
{
  ok((await ev(() => window.__editor.getState().canUndo)) === false, 'отменять нечего')
  const name0 = (await clipByName('Заголовок')).name
  await page.keyboard.press('Meta+z')
  await wait(100)
  ok((await clipByName('Заголовок'))?.name === name0, '⌘Z ничего не делает')
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Заголовок 2' }), scene.text)
  await wait(400)
  ok((await ev(() => window.__editor.getState().canUndo)) === true, 'правка попадает в отмену')
  await page.keyboard.press('Meta+z')
  await wait(100)
  ok((await clipByName('Заголовок'))?.id === scene.text, 'отмена возвращает к восстановленному')
  const now = await stateOf()
  ok(now.includes('"name":"Заголовок"'), 'значение то же')
  await wait(50)
}

// ---------------------------------------------------------------------------------------------
section('Воспроизведение и экспорт после перезагрузки')
{
  await ev(() => window.__playback.seek(0))
  const seq1 = await ev(() => window.__persist.state().seq)
  await ev(() => window.__playback.play())
  await wait(1200)
  const t = await ev(() => window.__editor.getState().time)
  await ev(() => window.__playback.pause())
  ok(t > 0.4, `время идёт: ${t.toFixed(2)} с`)
  const seq2 = await ev(() => window.__persist.state().seq)
  ok(seq2 - seq1 <= 1, `воспроизведение не пишет на диск: записей ${seq2 - seq1}`)
  const file = await exportTo(page, 'v2-01-export')
  const a = path.join(OUT, 'v2-01-export-frame.png')
  const b = path.join(OUT, 'v2-01-hook-frame.png')
  exportFrame(file, 20, a)
  await hookPng(page, 20, b)
  const psnr = psnrOf(a, b)
  ok(psnr > 34, `кадр экспорта совпадает с рендером: PSNR ${psnr}`)
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))
  ok(near(dur, 6, 0.1), `длина файла ${dur} с`)
}

// ---------------------------------------------------------------------------------------------
section('Последняя правка: перезагрузка сразу после неё ничего не теряет')
{
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Только что' }), scene.text)
  await page.reload()
  await ready()
  ok((await clipByName('Только что'))?.id === scene.text, 'правка быстрее паузы записи на месте')
  await wait(1100)
  ok((await ev(() => localStorage.getItem('studiox-doc-tail'))) === null, 'хвост в localStorage убран после записи на диск')
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Заголовок' }), scene.text)
}

// ---------------------------------------------------------------------------------------------
section('Маски: объект с масками, запас, дозапись, поправленный кадр')
const maskInfo = await ev(async () => {
  const S = window.__editor
  const pack = async (fill) => {
    const a = Object.values(S.getState().assets).find((x) => x.kind === 'video')
    const px = new Uint8Array(a.maskW * a.maskH)
    for (let y = 0; y < a.maskH; y++) for (let x = 0; x < a.maskW; x++) px[y * a.maskW + x] = Math.hypot(x - a.maskW / 2, y - a.maskH / 2) < a.maskH * fill ? 255 : 0
    return new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
  }
  const vids = S.getState().clips.filter((c) => c.kind === 'video')
  const a = Object.values(S.getState().assets).find((x) => x.kind === 'video')
  const subject = (id, clip, range) => ({ id, clipId: clip.id, assetId: clip.assetId, name: id, color: '#fff', kind: 'tracked', start: range[0], end: range[1], keyframes: [{ frame: range[0], points: [{ x: 0.5, y: 0.5, label: 1 }], box: null }], anchor: range[0], detail: true, edge: 0.5, enabled: true })
  const out = []
  // Левая часть: применённый вырез, все кадры посчитаны и уточнены
  // Правая часть: начатый, не применённый, расчёт маски он не запускает
  for (const [i, id] of ['sub-left', 'sub-right'].entries()) {
    const c = vids[i]
    const r = window.__project.clipFrameRange(c, a)
    window.__masks.register(id, a.maskW, a.maskH)
    const m1 = await pack(0.3 + i * 0.02)
    const m2 = await pack(0.28 + i * 0.02)
    for (let f = r[0]; f <= r[1]; f++) {
      window.__masks.set(id, f, 'coarse', f === r[0] + 1 ? null : m1)
      window.__masks.set(id, f, 'fine', f === r[0] + 1 ? null : m2)
    }
    S.setState((s) => ({ subjects: [...s.subjects, subject(id, c, r)], runtime: { ...s.runtime, [id]: window.__editor.getState().runtime[id] ?? { phase: 'idle', dirtyFwd: null, dirtyBwd: null, done: 0, total: 0, error: null } } }))
    S.getState().updateClip(c.id, { cutout: { ...window.__project.newCutout(), applied: i === 0 } })
    out.push({ id, clip: c.id, range: r })
  }
  window.__masks.touch()
  S.setState((s) => ({ maskVersion: s.maskVersion + 1 }))
  return out
})
const maskDigest = (id) =>
  ev(async (id) => {
    const M = window.__masks
    const out = {}
    for (const layer of ['coarse', 'fine']) {
      const all = M.packedAll(id, layer)
      const rows = []
      for (const f of [...all.keys()].sort((a, b) => a - b)) {
        const d = all.get(f)
        if (d === null) rows.push(`${f}:0`)
        else {
          const h = await crypto.subtle.digest('SHA-256', d)
          rows.push(`${f}:${new Uint8Array(h).slice(0, 4).join('.')}`)
        }
      }
      out[layer] = rows.join(',')
    }
    return out
  }, id)
{
  await ev(() => window.__persist.flush())
  const d0 = await maskDigest('sub-left')
  const d1 = await maskDigest('sub-right')
  const framesBeforeMask = await frameHashes([10, 30])
  ok((await listDir('masks')).join() === 'sub-left,sub-right', 'на диске папки объектов')
  await ev(() => window.__persist.flush())
  await reload()
  const a0 = await maskDigest('sub-left')
  const a1 = await maskDigest('sub-right')
  ok(a0.coarse === d0.coarse && a0.fine === d0.fine && a0.coarse.length > 0, 'маски применённого выреза те же, кадр за кадром')
  ok(a1.coarse === d1.coarse && a1.fine === d1.fine, 'маски начатого выреза те же')
  ok(a0.coarse.includes(`${maskInfo[0].range[0] + 1}:0`), 'кадр «посчитан, объекта нет» отличается от непосчитанного')
  const framesAfterMask = await frameHashes([10, 30])
  ok(framesAfterMask.join() === framesBeforeMask.join(), 'кадр с вырезом совпал попиксельно')
  const rt = await ev(() => window.__editor.getState().runtime)
  ok(rt['sub-left'].phase === 'idle' && rt['sub-right'].phase === 'idle', 'всё посчитано: расчёты не запускаются')
  ok((await mlWorkers()) === 0, 'запуск проекта с вырезом не поднимает воркер с нейросетями')
  await shot('v2-01-cutout')

  // Запас: подрезали слой, кадры ушли в запас, после перезагрузки они возвращаются при расширении
  const right = maskInfo[1]
  await ev(({ right }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === right.clip)
    S.getState().updateClip(c.id, { duration: 1 })
    window.__engine.syncClipSubjects(c.id)
  }, { right })
  const trimmed = await ev(() => window.__masks.count('sub-right', 'coarse'))
  ok(trimmed < 40, `после обрезки в работе ${trimmed} кадров`)
  await ev(() => window.__persist.flush())
  await reload()
  ok((await ev(() => window.__masks.count('sub-right', 'coarse'))) === trimmed, 'те же кадры в работе после перезагрузки')
  const restored = await ev(({ right }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === right.clip)
    S.getState().updateClip(c.id, { duration: 4 })
    window.__engine.syncClipSubjects(c.id)
    return window.__masks.count('sub-right', 'coarse')
  }, { right })
  ok(restored === right.range[1] - right.range[0] + 1, `расширили: кадры из запаса вернулись (${restored})`)

  // Поправленный кадр: новая маска трекера отменяет старое уточнение на этом кадре. Последняя запись журнала побеждает
  const f = right.range[0] + 3
  const sizeBefore = await ev(async () => {
    const r = await navigator.storage.getDirectory()
    const d = await (await r.getDirectoryHandle('masks')).getDirectoryHandle('sub-right')
    return (await (await d.getFileHandle('coarse.bin')).getFile()).size
  })
  await ev(async (f) => {
    const a = Object.values(window.__editor.getState().assets).find((x) => x.kind === 'video')
    const px = new Uint8Array(a.maskW * a.maskH).fill(200)
    const m = await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    window.__masks.set('sub-right', f, 'coarse', m)
  }, f)
  await ev(() => window.__persist.flush())
  const sizeAfter = await ev(async () => {
    const r = await navigator.storage.getDirectory()
    const d = await (await r.getDirectoryHandle('masks')).getDirectoryHandle('sub-right')
    return (await (await d.getFileHandle('coarse.bin')).getFile()).size
  })
  ok(sizeAfter > sizeBefore && sizeAfter < sizeBefore + 200000, `дозапись: журнал вырос на ${sizeAfter - sizeBefore} байт, а не переписан`)
  const edited = await maskDigest('sub-right')
  await reload()
  const back = await maskDigest('sub-right')
  ok(back.coarse === edited.coarse, 'поправленный кадр: новая маска')
  ok(back.fine === edited.fine && !back.fine.split(',').some((r) => r.startsWith(`${f}:`)), 'старое уточнение этого кадра не вернулось')

  // Что осталось пересчитать, тоже сохраняется
  await ev(() => window.__editor.setState((s) => ({ runtime: { ...s.runtime, 'sub-right': { ...s.runtime['sub-right'], dirtyFwd: 42, dirtyBwd: null } }, zoom: 180 })))
  await ev(() => window.__persist.flush())
  await reload()
  const rt2 = await ev(() => window.__editor.getState().runtime['sub-right'])
  ok(rt2.dirtyFwd === 42 && rt2.dirtyBwd === null, 'кадр, с которого нужен пересчёт, на месте')
  ok(rt2.phase === 'idle', 'начатый вырез сам не считается')
  await ev(() => window.__editor.setState((s) => ({ runtime: { ...s.runtime, 'sub-right': { ...s.runtime['sub-right'], dirtyFwd: null } } })))

  // Применённый вырез с неактуальными кадрами ждёт, как и до перезагрузки: пересчёт никто не просил
  await ev(() => window.__editor.setState((s) => ({ runtime: { ...s.runtime, 'sub-left': { ...s.runtime['sub-left'], dirtyFwd: 7 } }, zoom: 170 })))
  await ev(() => window.__persist.flush())
  await reload()
  const rt3 = await ev(() => window.__editor.getState().runtime['sub-left'])
  ok(rt3.dirtyFwd === 7 && rt3.phase === 'idle', 'применённый вырез сам не пересчитывается')
  ok((await mlWorkers()) === 0, 'и нейросети не загружаются')
  await ev(() => window.__editor.setState((s) => ({ runtime: { ...s.runtime, 'sub-left': { ...s.runtime['sub-left'], dirtyFwd: null } } })))

  // Копия объекта (⌘D, разрез) получает свои файлы, хотя расчёта не было
  const copyId = await ev(() => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.kind === 'video' && x.cutout?.applied)
    return window.__edit.duplicateClip(c.id, false)
  })
  await ev(() => window.__persist.flush())
  await wait(50)
  const copySubject = await ev((id) => window.__editor.getState().subjects.find((s) => s.clipId === id)?.id, copyId)
  ok((await listDir('masks')).includes(copySubject), 'у копии свои маски на диске')
  const cd = await maskDigest(copySubject)
  await reload()
  const cb = await maskDigest(copySubject)
  ok(cb.coarse === cd.coarse && cb.coarse.length > 0, 'маски копии пережили перезагрузку')
  await ev((id) => window.__edit.removeClip(id), copyId)
}

// ---------------------------------------------------------------------------------------------
section('Запись во время перезагрузки не портит проект')
{
  let last = 0
  for (let i = 0; i < 6; i++) {
    await ev((id) => {
      let n = Number(localStorage.getItem('v2-01-n') ?? 0)
      window.__storm = setInterval(() => {
        n++
        localStorage.setItem('v2-01-n', String(n))
        window.__editor.getState().updateClip(id, { name: `Счёт ${n}` })
      }, 7)
    }, scene.text)
    await wait(40 + i * 170)
    last = await ev(() => Number(localStorage.getItem('v2-01-n')))
    await page.reload()
    await ready()
    const name = (await ev((id) => window.__editor.getState().clips.find((c) => c.id === id)?.name, scene.text)) ?? ''
    const n = Number(name.replace('Счёт ', ''))
    if (!ok(n >= last, `цикл ${i + 1}: сохранено ${n}, перед перезагрузкой было ${last}`)) break
    for (const s of ['a', 'b']) {
      const t = await readSlot(s)
      if (t) JSON.parse(t)
    }
    ok((await ev(() => window.__editor.getState().clips.length)) >= 5, 'слои на месте')
  }
  ok(app.errors.length === 0, `ошибок в консоли нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Заголовок' }), scene.text)
}

// ---------------------------------------------------------------------------------------------
section('Битый документ: берём второй')
{
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Версия 1' }), scene.text)
  await ev(() => window.__persist.flush())
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Версия 2' }), scene.text)
  await ev(() => window.__persist.flush())
  await ev(() => window.__persist.pause())
  const fresh = await freshestSlot()
  ok(JSON.parse(await readSlot(fresh)).clips.some((c) => c.name === 'Версия 2'), 'свежий документ содержит последнюю правку')
  await writeSlot(fresh, '{"seq": 99999, "version": 1, "clips": [обрыв')
  await reload()
  ok(!!(await clipByName('Версия 1')), 'поднялась предыдущая версия')
  ok((await ev(() => window.__editor.getState().clips.length)) >= 5, 'все слои на месте')
  const next = await ev((id) => {
    window.__editor.getState().updateClip(id, { name: 'Версия 3' })
    return window.__persist.flush()
  }, scene.text)
  void next
  JSON.parse(await readSlot(fresh))
  ok(JSON.parse(await readSlot(fresh)).clips.some((c) => c.name === 'Версия 3'), 'запись идёт поверх битого, целый документ не тронут')
  ok(JSON.parse(await readSlot(fresh === 'a' ? 'b' : 'a')).clips.some((c) => c.name === 'Версия 1'), 'второй документ цел')

  await ev(() => window.__persist.pause())
  await writeSlot('a', 'мусор')
  await writeSlot('b', '{"clips": 1}')
  await reload()
  ok((await ev(() => window.__editor.getState().clips.length)) === 0, 'оба документа битые: чистый проект вместо падения')
  ok((await listDir('media')).length >= 2, 'файлы при этом не стёрты')
  ok(app.errors.length === 0, `приложение работает, ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
}

// ---------------------------------------------------------------------------------------------
section('Файл потерян: слой на месте с заглушкой, остальное работает')
{
  await importFile(page, video, 1)
  await importFile(page, image, 2)
  const made = await ev(() => {
    const S = window.__editor
    const [v, i] = S.getState().clips
    S.getState().updateClip(v.id, { name: 'Потерянное видео', cutout: null })
    S.getState().updateClip(i.id, { name: 'Живая картинка', duration: 6 })
    S.getState().addText({ name: 'Подпись', text: 'Текст поверх', duration: 6 })
    return { v: v.id, assetId: v.assetId, i: i.id }
  })
  await ev(() => window.__audio.detachAudio?.(window.__editor.getState().clips.find((c) => c.kind === 'video').id))
  await copied()
  await wait(100)
  await ev(() => window.__persist.flush())
  await ev(() => window.__persist.pause())
  await ev(async (id) => {
    const r = await navigator.storage.getDirectory()
    const d = await r.getDirectoryHandle('media')
    await d.removeEntry(id)
  }, made.assetId)
  await reload()
  const a = await ev((id) => {
    const x = window.__editor.getState().assets[id]
    return { kind: x?.kind, name: x?.name, w: x?.width, frames: x?.meta?.frameCount }
  }, made.assetId)
  ok(a.kind === 'missing' && a.name === 'test.mp4' && a.w === 540 && a.frames === 180, `заглушка знает, что за файл: ${a.name}, ${a.w} px, ${a.frames} кадров`)
  ok(!!(await clipByName('Потерянное видео')), 'слой на месте')
  const px = await ev(async () => {
    window.__editor.getState().clips.forEach((c) => c.kind !== 'video' && window.__editor.getState().updateClip(c.id, { hidden: true }))
    const { data, W, H } = await window.__frame.framePixels(5)
    const at = (u, v) => {
      const i = (Math.floor((1 - v) * (H - 1)) * W + Math.floor(u * (W - 1))) * 4
      return [data[i], data[i + 1], data[i + 2]]
    }
    window.__editor.getState().clips.forEach((c) => c.kind !== 'video' && window.__editor.getState().updateClip(c.id, { hidden: false }))
    return { corner: at(0.02, 0.02), middle: at(0.5, 0.5) }
  })
  ok(px.corner[0] > 15 && px.corner[0] < 50, `вместо кадра заглушка, не пустота: ${px.corner}`)
  await ev((id) => window.__editor.getState().select(id), made.v)
  await wait(300)
  await shot('v2-01-missing')
  await ev(() => window.__editor.getState().clips.forEach((c) => c.kind !== 'video' && window.__editor.getState().updateClip(c.id, { hidden: true })))
  await wait(300)
  await shot('v2-01-missing-alone')
  await ev(() => window.__editor.getState().clips.forEach((c) => c.kind !== 'video' && window.__editor.getState().updateClip(c.id, { hidden: false })))
  await wait(100)
  await shot('v2-01-missing-timeline', true)
  const label = await page.locator('text=файл не найден').count()
  ok(label >= 1, 'на клипе подпись «файл не найден»')
  // Раздела выреза в правой панели нет (2026-12-05): кнопка «Вырезать» в шапке неактивна
  ok(await page.locator('[data-cut-tool]').isDisabled(), 'вырезать нечего, кнопка выреза неактивна')
  await ev((id) => window.__edit.openCutout(id), made.v)
  ok((await ev(() => window.__editor.getState().cut.clipId)) === null, 'окно выреза не открывается')

  // Заглушка — обычный слой: двигается и попадает под мышь
  const box = await page.locator('canvas').first().boundingBox()
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5)
  await wait(100)
  ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'заглушку можно выделить на холсте')

  await ev(() => window.__playback.seek(0))
  await ev(() => window.__playback.play())
  await wait(700)
  const t = await ev(() => window.__editor.getState().time)
  await ev(() => window.__playback.pause())
  ok(t > 0.2, `воспроизведение идёт без файла: ${t.toFixed(2)} с`)
  const file = await exportTo(page, 'v2-01-missing-export')
  const pa = path.join(OUT, 'v2-01-missing-export-frame.png')
  const pb = path.join(OUT, 'v2-01-missing-hook-frame.png')
  exportFrame(file, 20, pa)
  await hookPng(page, 20, pb)
  const psnr = psnrOf(pa, pb)
  ok(psnr > 34, `экспорт работает и совпадает с превью: PSNR ${psnr}`)
  await ev(() => window.__editor.getState().setExportOpen(true))
  await wait(150)
  ok((await page.locator(':not([data-lost-files]):text("Не найдено файлов: 1")').count()) === 1, 'окно экспорта предупреждает о заглушке')
  await shot('v2-01-missing-export-dialog')
  await ev(() => window.__editor.getState().setExportOpen(false))
  await page.mouse.move(5, 5)

  // Описание файла не теряется при следующих записях
  await ev((id) => window.__editor.getState().updateClip(id, { name: 'Потерянное видео 2' }), made.v)
  await ev(() => window.__persist.flush())
  await reload()
  const again = await ev((id) => window.__editor.getState().assets[id]?.meta?.frameCount, made.assetId)
  ok(again === 180, 'после второй перезагрузки заглушка та же')
  ok(!!(await clipByName('Потерянное видео 2')), 'правка сохранена')
  ok(app.errors.length === 0, `ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)

  // Копия файла оборвалась: на диске есть, но короче
  const imageAsset = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).assetId, made.i)
  await ev(() => window.__persist.pause())
  await ev(async (id) => {
    const r = await navigator.storage.getDirectory()
    const d = await r.getDirectoryHandle('media')
    const w = await (await d.getFileHandle(id)).createWritable()
    await w.write(new Blob([new Uint8Array(10)]))
    await w.close()
  }, imageAsset)
  await reload()
  ok((await ev((id) => window.__editor.getState().assets[id]?.kind, imageAsset)) === 'missing', 'неполная копия считается потерянной, а не битой картинкой')
}

// ---------------------------------------------------------------------------------------------
section('Времена кадров кэшируются, без кэша файл читается заново')
{
  await reset()
  await importFile(page, video, 1)
  await copied()
  await wait(100)
  const id = await ev(() => Object.keys(window.__editor.getState().assets)[0])
  const times = await ev((id) => [...window.__editor.getState().assets[id].frameTimes], id)
  ok((await listDir('media')).includes(`${id}.times`), 'файл с временами рядом')
  await ev(() => window.__persist.flush())
  await ev(() => window.__persist.pause())
  await ev(async (id) => {
    const r = await navigator.storage.getDirectory()
    await (await r.getDirectoryHandle('media')).removeEntry(`${id}.times`)
  }, id)
  await reload()
  const t2 = await ev((id) => [...window.__editor.getState().assets[id].frameTimes], id)
  ok(t2.length === times.length && t2.every((v, i) => v === times[i]), `таблица кадров та же: ${t2.length}`)
  await wait(150)
  ok((await listDir('media')).includes(`${id}.times`), 'кэш записан снова')
}

// ---------------------------------------------------------------------------------------------
section('Уборка: неиспользуемое стирается при запуске, нужное — нет')
{
  const id = await ev(() => Object.keys(window.__editor.getState().assets)[0])
  await importFile(page, image, 2)
  await copied()
  const imgAsset = await ev((v) => Object.keys(window.__editor.getState().assets).find((k) => k !== v), id)
  await ev(() => {
    const S = window.__editor
    const img = S.getState().clips.find((c) => c.kind === 'image')
    window.__edit.removeClip(img.id)
  })
  await ev(() => window.__persist.flush())
  ok((await listDir('media')).includes(imgAsset), 'пока идёт работа, файл удалённого слоя на диске: нужен для отмены')
  await ev(async () => {
    await window.__persist.pause()
    const r = await navigator.storage.getDirectory()
    const media = await r.getDirectoryHandle('media')
    await (await media.getFileHandle('чужой-файл', { create: true })).createWritable().then((w) => w.close())
    const masks = await r.getDirectoryHandle('masks')
    const d = await masks.getDirectoryHandle('чужой-объект', { create: true })
    await (await d.getFileHandle('coarse.bin', { create: true })).createWritable().then((w) => w.close())
  })
  await reload()
  await wait(250)
  const media = await listDir('media')
  ok(!media.includes(imgAsset), 'файл удалённого слоя стёрт')
  ok(!media.includes('чужой-файл'), 'чужой файл стёрт')
  ok(media.includes(id), 'файл живого слоя на месте')
  ok(!(await listDir('masks')).includes('чужой-объект'), 'маски несуществующего объекта стёрты')
  ok(!(await ev(() => Object.keys(window.__editor.getState().assets))).includes(imgAsset), 'и в проект он не вернулся')
}

// ---------------------------------------------------------------------------------------------
section('Старый документ: значения по умолчанию, миграции по версии')
{
  const shape = await ev(() => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name: 'Старая фигура', duration: 4 }))
    S.getState().addText({ name: 'Старый текст', text: 'Кадр', duration: 4 })
    const shape = S.getState().clips.find((c) => c.name === 'Старая фигура').id
    window.__effects.addEffect(shape, 'dropShadow')
    return shape
  })
  await ev(() => window.__persist.flush())
  await ev(() => window.__persist.pause())
  const slot = await freshestSlot()
  const doc = JSON.parse(await readSlot(slot))
  const oldShape = doc.clips.find((c) => c.id === shape)
  const fxPath = Object.keys(oldShape.props).find((k) => k.startsWith('fx:'))
  const oldText = doc.clips.find((c) => c.name === 'Старый текст')
  doc.version = 0
  delete doc.project.trailFrames
  delete oldShape.fxOn
  delete oldShape.material
  delete oldShape.motionBlur
  delete oldShape.props.opacity
  delete oldShape.props[fxPath]
  delete oldShape.props.position.keys
  delete oldText.uppercase
  delete oldText.props.letterSpacing
  doc.clips.push({ id: 'неизвестный', kind: 'квант', props: {} }, { kind: 'text' }, 'мусор')
  doc.ui = { time: 'не число', selection: 'тоже', zoom: {}, space: 7 }
  delete doc.subjects
  doc.seq += 10
  await writeSlot(slot, JSON.stringify(doc))
  await reload()
  const s = await ev((id) => {
    const st = window.__editor.getState()
    const c = st.clips.find((x) => x.id === id)
    const t = st.clips.find((x) => x.name === 'Старый текст')
    return { fxOn: c.fxOn, material: c.material, blur: c.motionBlur, opacity: c.props.opacity, fxKeys: Object.keys(c.props).filter((k) => k.startsWith('fx:')).length, keys: c.props.position.keys, upper: t.uppercase, spacing: t.props.letterSpacing, trail: st.project.trailFrames, count: st.clips.length, ids: st.clips.map((x) => x.id), time: st.time, sel: st.selection }
  }, shape)
  ok(s.fxOn === true && s.material.castsShadow === true && s.blur === false, 'поля слоя получили значения по умолчанию')
  ok(s.opacity.v === 1 && s.opacity.keys.length === 0, 'пропавшее свойство из реестра вернулось')
  ok(s.fxKeys >= 3, `параметры эффекта вернулись: ${s.fxKeys}`)
  ok(Array.isArray(s.keys) && s.keys.length === 0, 'свойство без ключей не падает')
  ok(s.upper === true && s.spacing.v === 0, 'поля текста по умолчанию')
  ok(s.trail === 4, 'проект получил пропавшее поле')
  ok(!s.ids.includes('неизвестный') && s.ids.every((x) => typeof x === 'string'), 'нечитаемые слои отброшены, остальные на месте')
  ok(s.time === 0 && s.sel.length === 0, 'непонятный вид заменён значениями по умолчанию')
  const n = await ev(async () => {
    const { data } = await window.__frame.framePixels(1)
    return data.length
  })
  ok(n > 0, 'кадр рисуется')
  ok(app.errors.length === 0, `ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
}

// ---------------------------------------------------------------------------------------------
section('Запись дешёвая')
{
  const ms = await ev(() => {
    const S = window.__editor
    const list = []
    for (let i = 0; i < 150; i++) {
      S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name: `Ф${i}`, duration: 4 }))
      const id = S.getState().selection.at(-1)
      const c = S.getState().clips.find((x) => x.id === id)
      list.push(c)
    }
    const s = S.getState()
    const t0 = performance.now()
    const text = JSON.stringify({ clips: s.clips, subjects: s.subjects, project: s.project })
    return { ms: performance.now() - t0, kb: text.length / 1024 }
  })
  ok(ms.ms < 16, `150 слоёв (${ms.kb.toFixed(0)} КБ): JSON за ${ms.ms.toFixed(1)} мс`)
  await ev(() => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => !/^Ф\d+$/.test(c.name)) })))
}

// ---------------------------------------------------------------------------------------------
section('Вторая вкладка ждёт первую, проект не затирается')
{
  await ev((id) => {
    const c = window.__editor.getState().clips[0]
    window.__editor.getState().updateClip(c.id, { name: 'Из первой вкладки' })
  })
  await ev(() => window.__persist.flush())
  const second = await ctx.newPage()
  await second.setViewportSize({ width: 1512, height: 945 })
  await second.goto('http://localhost:5174/')
  await second.waitForFunction(() => (document.getElementById('boot-note')?.textContent ?? '').includes('другой вкладке'), undefined, { timeout: 8000 })
  ok(true, 'вторая вкладка показывает короткую подсказку')
  await second.screenshot({ path: path.join(OUT, 'v2-01-second-tab.png') })
  ok(await second.evaluate(() => !window.__editor), 'и ничего не запускает')
  await page.close()
  page = second
  await ready()
  ok(!!(await clipByName('Из первой вкладки')), 'первая закрылась: проект открылся во второй')
}

// ---------------------------------------------------------------------------------------------
section('Новый проект: с вопросом, стирает проект, настройки приложения остаются')
{
  const fileMenu = async (label) => {
    await page.locator('header button:has-text("Меню")').click()
    await page.locator(`body > div button:has-text("${label}")`).click()
  }
  await page.waitForTimeout(150)
  await ev(() => window.__editor.setState({ labelWidth: 300 }))
  await ev(() => window.__persist.flush())
  await fileMenu('Новый')
  await page.waitForSelector('[role=dialog]')
  await page.waitForTimeout(120)
  await page.screenshot({ path: path.join(OUT, 'v2-01-new-dialog.png') })
  const snap = await ev(() => window.__editor.getState().snapping)
  await page.keyboard.press('KeyN')
  await wait(60)
  ok((await ev(() => window.__editor.getState().snapping)) === snap, 'горячие клавиши не проходят сквозь вопрос')
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await page.locator('[role=dialog]').count()) === 0, 'Esc закрывает без последствий')
  ok((await ev(() => window.__editor.getState().clips.length)) > 0, 'проект цел')
  await fileMenu('Новый')
  await page.locator('[role=dialog] button:has-text("Не сохранять")').click()
  await page.waitForFunction(() => !!window.__editor && !!window.__persist && window.__editor.getState().clips.length === 0, undefined, { timeout: 15000 })
  await ready()
  await wait(300)
  const s = await ev(() => {
    const st = window.__editor.getState()
    return { clips: st.clips.length, assets: Object.keys(st.assets).length, w: st.project.width, h: st.project.height, labelWidth: st.labelWidth, canUndo: st.canUndo }
  })
  ok(s.clips === 0 && s.assets === 0, 'проект пуст')
  ok(s.w === 1080 && s.h === 1920, 'размер кадра по умолчанию')
  ok(s.labelWidth === 300, 'настройки приложения на месте')
  ok(!s.canUndo, 'отменять нечего')
  ok((await listDir('media') ?? []).length === 0 && (await listDir('masks') ?? []).length === 0, 'файлы и маски стёрты с диска')
  await page.screenshot({ path: path.join(OUT, 'v2-01-new-empty.png') })
  // Пункт у пустого проекта не нужен
  await page.locator('header button:has-text("Меню")').click()
  ok(await page.locator('body > div button:has-text("Новый")').isDisabled(), 'у пустого проекта пункт неактивен')
  await page.keyboard.press('Escape')
  await importFile(page, image, 1)
  await copied()
  await ev(() => window.__persist.flush())
  await reload()
  ok((await ev(() => window.__editor.getState().clips.length)) === 1, 'автосохранение снова работает')
}

ok(app.errors.length === 0, `в консоли за весь прогон ошибок нет${app.errors.length ? `: ${app.errors[0]}` : ''}`)
await app.close()
finish()
