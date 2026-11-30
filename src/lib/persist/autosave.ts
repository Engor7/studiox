/// Автосохранение: запуск с того же места и запись на диск по ходу работы. Кнопок и диалогов нет.
/// Документ пишется через паузу после правки, маски — когда их расчёт закончен, файлы — один раз при импорте.
/// Вкладка закрывается быстрее, чем успевает асинхронная запись, поэтому последние правки ещё и синхронно ложатся в localStorage.
import { notify, useEditor } from '../../store/editor'
import { pendingWork, reviveSubjects } from '../engine'
import { maskGrid, probeVideo } from '../media'
import { masks, type MaskLayer, type Packed } from '../masks'
import { playback } from '../playback'
import { thumbs } from '../thumbs'
import { waveforms } from '../waveform'
import type { Asset, AssetMeta, AudioAsset, MediaAsset, ImageAsset, MissingAsset, ModelAsset, Subject, VideoAsset } from '../types'
import { loadModel } from '../model3d'
import { lostAssets } from '../project'
import { fromDoc, parseDoc, toDoc, type Doc, type DocUi, reviveClip } from './doc'
import { forgetFolder, hasAccess, link, mediaInFolder, recallFolder, rememberFolder } from './handle'
import * as disk from './opfs'
import type { DocSlot } from './opfs'

const st = () => useEditor.getState()

/** Пауза после последней правки перед записью */
const WRITE_DELAY = 800
/** Как часто сбрасывать маски, пока идёт долгий расчёт */
const MASK_FLUSH_EVERY = 20_000
const TAIL_KEY = 'studiox-doc-tail'
/** Заставка просит начать с чистого листа: флаг переживает перезагрузку */
const FRESH_KEY = 'studiox-fresh-start'
/** Сколько ждать стирания старого проекта при запуске с чистого листа */
const WIPE_WAIT_MS = 5000
/** Сколько ждать другую вкладку молча: при перезагрузке старая страница отпускает замок не сразу */
const LOCK_QUIET_MS = 1500
const LAYERS: MaskLayer[] = ['coarse', 'fine']

let enabled = false
let dirty = false
let timer: ReturnType<typeof setTimeout> | null = null
let seq = 0
let slot: DocSlot = 'a'
/** Все записи на диск идут по очереди */
let chain: Promise<unknown> = Promise.resolve()
let failed = false
/** Чем занят запуск: заставка показывает, если он затянулся */
let stage = ''
/** Файлы проекта, что ещё открываются при запуске */
const opening = new Set<string>()
export const bootStage = () => (opening.size ? `${stage}: ${[...opening].join(', ')}` : stage)

/** Кнопка заставки: сохранённый проект не открывается — перезапуск без него. Папка проекта на диске не трогается. */
export function freshStart() {
  localStorage.setItem(FRESH_KEY, '1')
  location.reload()
}

/** Стереть копию проекта в браузере и забыть папку, но не ждать вечно: зависшее хранилище не должно держать запуск. */
async function dropSaved() {
  localStorage.removeItem(FRESH_KEY)
  localStorage.removeItem(TAIL_KEY)
  const wait = new Promise((r) => setTimeout(r, WIPE_WAIT_MS))
  await Promise.race([Promise.all([disk.wipe().catch((err) => console.warn('Автосохранение: очистка', err)), forgetFolder()]), wait])
}

const enqueue = <T>(task: () => Promise<T>) => {
  const p = chain.then(task)
  chain = p.catch(() => {})
  return p
}

function report(what: string, err: unknown) {
  console.warn(`Автосохранение: ${what}`, err)
  if (failed) return
  failed = true
  const full = err instanceof DOMException && err.name === 'QuotaExceededError'
  notify(full ? 'Не хватает места на диске: автосохранение не работает' : 'Не удалось записать автосохранение')
}

// ---------------- документ ----------------

export const snapshot = () => toDoc(st(), ++seq, pendingWork(), link.media)

function clearTimer() {
  if (timer) clearTimeout(timer)
  timer = null
}

/** Записать документ на диск. Какой документ был последним целым, тот и останется, если запись оборвётся. */
function writeDoc(doc: Doc) {
  dirty = false
  void enqueue(async () => {
    await disk.writeDocText(slot, JSON.stringify(doc))
    slot = slot === 'a' ? 'b' : 'a'
    failed = false
    clearTail(doc.seq)
  }).catch((err) => {
    dirty = true
    report('документ', err)
  })
}

function schedule() {
  clearTimer()
  timer = setTimeout(() => {
    timer = null
    write()
  }, WRITE_DELAY)
}

function write() {
  if (!enabled || !dirty) return
  writeDoc(snapshot())
  if (settled()) void flushMasks()
}

// ---------------- есть ли что сохранять в папку ----------------

/** Содержимое проекта по ссылкам: отмена возвращает те же объекты, поэтому дошла до сохранённого — точка гаснет. */
export const contentRefs = () => {
  const s = st()
  return { name: s.projectName, project: s.project, clips: s.clips, subjects: s.subjects, assets: s.assets, masks: masks.revision }
}
export type ContentRefs = ReturnType<typeof contentRefs>

/** Что лежит в папке. null — неизвестно, такого там нет: проект с правками, сделанными до перезагрузки. */
let saved: ContentRefs | null = null

function trackUnsaved() {
  const s = st()
  const unsaved = !saved || s.projectName !== saved.name || s.project !== saved.project || s.clips !== saved.clips || s.subjects !== saved.subjects || s.assets !== saved.assets || masks.revision !== saved.masks
  if (unsaved !== s.unsaved) useEditor.setState({ unsaved })
}

/** Папка записана: refs — что было в проекте, когда запись началась. Правка во время записи остаётся несохранённой. */
export function markSaved(refs: ContentRefs) {
  saved = refs
  trackUnsaved()
  // Автосохранение тоже должно знать про папку
  dirty = true
  schedule()
}

// ---------------- хвост на случай закрытия вкладки ----------------

function clearTail(upTo: number) {
  try {
    const t = localStorage.getItem(TAIL_KEY)
    if (t && parseDoc(t).seq <= upTo) localStorage.removeItem(TAIL_KEY)
  } catch {
    localStorage.removeItem(TAIL_KEY)
  }
}

/** Страница уходит: успеть можно только синхронно. Асинхронная запись идёт следом и, если повезёт, уберёт хвост. */
function leave() {
  if (!enabled) return
  clearTimer()
  // Идущий расчёт сдвинулся с прошлой записи: продолжить его надо с нового места
  if (dirty || anyBusy()) {
    const doc = snapshot()
    try {
      localStorage.setItem(TAIL_KEY, JSON.stringify(doc))
    } catch {
      // Документ не влез: остаётся асинхронная запись
    }
    writeDoc(doc)
  }
  void flushMasks()
}

// ---------------- маски ----------------

interface Flushed {
  frames: Map<number, Packed>
  /** Записей в журнале, вместе с устаревшими */
  records: number
}
const flushedMasks = new Map<string, Record<MaskLayer, Flushed>>()

/** Что записано на диск по объекту. */
function flushedOf(id: string) {
  let f = flushedMasks.get(id)
  if (!f) {
    f = { coarse: { frames: new Map(), records: 0 }, fine: { frames: new Map(), records: 0 } }
    flushedMasks.set(id, f)
  }
  return f
}

/** Дописать на диск то, что изменилось: буферы масок неизменяемы, поэтому новое видно по ссылке. */
function flushMasks() {
  return enqueue(async () => {
    for (const s of st().subjects) {
      if (!masks.dims(s.id)) continue
      for (const layer of LAYERS) {
        const cur = masks.packedAll(s.id, layer)
        const was = flushedOf(s.id)[layer]
        const records: disk.MaskRecord[] = []
        for (const [frame, data] of cur) if (!was.frames.has(frame) || was.frames.get(frame) !== data) records.push({ frame, data })
        for (const frame of was.frames.keys()) if (!cur.has(frame)) records.push({ frame, data: undefined })
        if (!records.length) continue
        // Устаревшие записи не копятся: когда их стало больше живых, журнал пишется заново
        if (was.records + records.length > cur.size * 2 + 64) {
          await disk.rewriteMasks(s.id, layer, [...cur].map(([frame, data]) => ({ frame, data })))
          flushedOf(s.id)[layer] = { frames: cur, records: cur.size }
        } else {
          await disk.appendMasks(s.id, layer, records)
          flushedOf(s.id)[layer] = { frames: cur, records: was.records + records.length }
        }
      }
    }
  }).catch((err) => report('маски', err))
}

const isBusy = (phase: string) => phase === 'tracking' || phase === 'refining' || phase === 'queued'
const anyBusy = () => Object.values(st().runtime).some((r) => isBusy(r.phase))
/** Маски можно сбрасывать: окно выреза закрыто, расчётов нет. */
const settled = () => !st().cut.clipId && !anyBusy()

// ---------------- файлы ----------------

/** Копия файла на диск, в фоне: импорт её не ждёт. После этого перезагрузке не нужны разрешения на файл. */
export function copyMedia(a: MediaAsset) {
  if (!enabled) return
  const bump = (d: number) => useEditor.setState((s) => ({ mediaCopying: s.mediaCopying + d }))
  bump(1)
  void disk
    .saveMedia(a.id, a.file)
    .then(() => (a.kind === 'video' ? disk.saveTimes(a.id, a.frameTimes as Float64Array<ArrayBuffer>) : undefined))
    .catch((err) => {
      if (err instanceof DOMException && err.name === 'AbortError') return
      report(`файл ${a.name}`, err)
    })
    .finally(() => bump(-1))
}

/**
 * Убрать с диска копии файлов и маски, которых в проекте больше нет. Сначала пишется документ без них:
 * если уборка оборвётся, остаток уберёт уборка при запуске.
 */
export function dropStored(media: string[], subjects: string[]) {
  if (!enabled) return Promise.resolve()
  clearTimer()
  if (dirty) writeDoc(snapshot())
  for (const id of subjects) flushedMasks.delete(id)
  return enqueue(() => disk.removeStored(media, subjects))
}

/** Записи хранилища, которые программа больше не читает: от прежних версий. */
export const dropForeign = () => enqueue(disk.removeForeign)

// ---------------- запуск ----------------

/** После восстановления: уборка и фоновые копии файлов. Копировать после уборки: она смотрит на список файлов. */
function settle(kept: { keepMedia: Set<string>; keepSubjects: Set<string>; toCopy: MediaAsset[] }, showLost: boolean) {
  void disk
    .sweep(kept.keepMedia, kept.keepSubjects)
    .catch((err) => console.warn('Автосохранение: уборка', err))
    .then(() => kept.toCopy.forEach(copyMedia))
  const s = st()
  if (showLost && lostAssets(s.clips, s.assets).length) useEditor.setState({ relinkOpen: true })
}

/** Один проект на браузер: вторая вкладка ждёт, пока первая закроется, иначе они затрут работу друг друга. */
function takeLock(onWaiting: () => void) {
  if (!navigator.locks) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const quiet = setTimeout(onWaiting, LOCK_QUIET_MS)
    void navigator.locks.request('studiox-project', () => {
      clearTimeout(quiet)
      resolve()
      // Замок держим, пока страница открыта
      return new Promise(() => {})
    })
  })
}

async function readBest(): Promise<{ raw: Record<string, unknown>; seq: number } | 'broken' | null> {
  const found: { raw: Record<string, unknown>; seq: number; slot?: DocSlot }[] = []
  let any = false
  for (const s of ['a', 'b'] as const) {
    const text = await disk.readDocText(s).catch(() => null)
    if (text === null) continue
    any = true
    try {
      found.push({ ...parseDoc(text), slot: s })
    } catch (err) {
      console.warn(`Автосохранение: документ ${s} не читается, берём второй`, err)
    }
  }
  try {
    const tail = localStorage.getItem(TAIL_KEY)
    if (tail) found.push(parseDoc(tail))
  } catch {
    localStorage.removeItem(TAIL_KEY)
  }
  if (!found.length) return any ? 'broken' : null
  const best = found.reduce((a, b) => (b.seq > a.seq ? b : a))
  // Следующая запись идёт поверх старого: целый свежий документ остаётся на диске
  const disked = found.filter((f) => f.slot).reduce<(typeof found)[number] | null>((a, b) => (!a || b.seq > a.seq ? b : a), null)
  slot = disked?.slot === 'a' ? 'b' : 'a'
  // Документ из хвоста на диск ещё не попал
  if (!best.slot) dirty = true
  return best
}

const missing = (m: AssetMeta): MissingAsset => ({ kind: 'missing', id: m.id, name: m.name, width: m.kind === 'audio' ? 0 : m.width, height: m.kind === 'audio' ? 0 : m.height, meta: m })

/** Вернуть файл с тем же id: копия браузера, а если её ещё нет — файл из папки проекта. Что не вышло, становится заглушкой: остальной проект работает. */
async function reviveAsset(m: AssetMeta, folder: FileSystemDirectoryHandle | null, toCopy: Set<string>): Promise<Asset> {
  opening.add(m.name)
  try {
    let onDisk = await disk.readMedia(m.id)
    // Копия не доехала: страницу закрыли раньше или проект только что открыт из папки
    if (!onDisk || onDisk.size !== m.size) {
      onDisk = folder ? await mediaInFolder(folder, m.id) : null
      if (!onDisk || onDisk.size !== m.size) return missing(m)
      toCopy.add(m.id)
    }
    const file = new File([onDisk], m.name, { type: m.mime, lastModified: m.lastModified })
    if (m.kind === 'image') {
      const { size: _s, mime: _m, lastModified: _l, ...meta } = m
      return { ...meta, file, bitmap: await createImageBitmap(file) } as ImageAsset
    }
    if (m.kind === 'audio') {
      const { size: _s, mime: _m, lastModified: _l, ...meta } = m
      return { ...meta, file, url: URL.createObjectURL(file) } as AudioAsset
    }
    if (m.kind === 'model') {
      const { size: _s, mime: _m, lastModified: _l, ...meta } = m
      const model = { ...meta, file } as ModelAsset
      await loadModel(model)
      return model
    }
    const times = await disk.readTimes(m.id).catch(() => null)
    if (times && times.length === m.frameCount) {
      const { size: _s, mime: _m, lastModified: _l, ...meta } = m
      return { ...maskGrid(m.width, m.height), ...meta, file, url: URL.createObjectURL(file), frameTimes: times } as VideoAsset
    }
    const probed = await probeVideo(file, m.id)
    void disk.saveTimes(m.id, probed.frameTimes as Float64Array<ArrayBuffer>).catch(() => {})
    return { ...probed, name: m.name, fingerprint: m.fingerprint }
  } catch (err) {
    console.warn(`Файл ${m.name} не открылся`, err)
    return missing(m)
  } finally {
    opening.delete(m.name)
  }
}

/** Маски объектов: журнал читается целиком, кадры вне отрезка уходят в запас. */
async function reviveMasks(subjects: Subject[], assets: Record<string, Asset>) {
  await Promise.all(
    subjects.map(async (s) => {
      const a = assets[s.assetId]
      // У потерянного файла сетка масок та же: маски пригодятся, когда файл вернётся
      const grid = a?.kind === 'missing' ? a.meta : a
      if (!grid || grid.kind === 'audio') return
      const dims = grid.kind === 'video' ? grid : maskGrid(grid.width, grid.height)
      masks.register(s.id, dims.maskW, dims.maskH)
      for (const layer of LAYERS) {
        const { frames, records } = await disk.readMasks(s.id, layer)
        for (const [f, d] of frames) masks.set(s.id, f, layer, d)
        flushedOf(s.id)[layer] = { frames, records }
      }
      masks.fitRange(s.id, s.start, s.end)
    }),
  )
  masks.touch()
}

export function uiFromStore(): DocUi {
  const s = st()
  return { ...s, keySelection: [...s.keySelection], graphFocus: s.graphFocus?.items ?? null }
}

async function restore(raw: Record<string, unknown>, folder: FileSystemDirectoryHandle | null) {
  const doc = fromDoc(raw, uiFromStore())
  seq = Math.max(seq, doc.seq)
  link.media = doc.media
  // Файлы только тех слоёв, что есть в проекте: отмены между запусками нет, остальные не нужны
  const used = new Set(doc.clips.flatMap((c) => ('assetId' in c ? [c.assetId] : [])))
  const metas = Object.values(doc.assets).filter((m) => used.has(m.id))
  // Чего в браузере ещё нет: читается из папки, копируется в фоне
  const fromFolder = new Set<string>()
  const assets: Record<string, Asset> = {}
  stage = 'открываю файлы проекта'
  for (const a of await Promise.all(metas.map((m) => reviveAsset(m, folder, fromFolder)))) assets[a.id] = a
  stage = 'читаю маски объектов'
  await reviveMasks(doc.subjects, assets)
  stage = 'восстанавливаю проект'
  const { ui } = doc
  const selection = ui.selection
  // Папку забыли, а проект непустой: кроме браузера, он нигде не лежит
  const unsaved = doc.unsaved || (!link.dir && doc.clips.length > 0)
  useEditor.setState({
    projectName: doc.name,
    unsaved,
    projectFolder: link.dir?.name ?? null,
    project: doc.project,
    clips: doc.clips,
    assets,
    time: ui.time,
    selection,
    keySelection: new Set(ui.keySelection),
    rowView: ui.rowView,
    sectionOpen: ui.sectionOpen,
    zoom: ui.zoom,
    timelineScroll: ui.timelineScroll,
    stageView: ui.stageView,
    space: ui.space,
    graphOpen: ui.graphOpen,
    graphMode: ui.graphMode,
    // Выбор свойств действует, пока выделение — тот же массив
    graphFocus: ui.graphFocus ? { selection, items: ui.graphFocus } : null,
    labelWidth: ui.labelWidth,
    range: ui.range,
    snapping: ui.snapping,
    loopPlayback: ui.loopPlayback,
    previewQuality: ui.previewQuality,
    gizmoSpace: ui.gizmoSpace,
    showGuides: ui.showGuides,
    overlay: ui.overlay,
  })
  for (const a of Object.values(assets)) {
    if (a.kind === 'video') thumbs.build(a)
    if (a.kind === 'video' || a.kind === 'audio') waveforms.build(a)
  }
  reviveSubjects(doc.subjects, doc.work)
  playback.syncClips()
  playback.seek(ui.time)
  saved = unsaved ? null : contentRefs()
  const toCopy = Object.values(assets).filter((a): a is MediaAsset => a.kind !== 'missing' && fromFolder.has(a.id))
  return { keepMedia: new Set(metas.map((m) => m.id)), keepSubjects: new Set(doc.subjects.map((s) => s.id)), toCopy }
}

const WATCH = ['projectName', 'unsaved', 'project', 'clips', 'subjects', 'assets', 'selection', 'keySelection', 'rowView', 'sectionOpen', 'zoom', 'timelineScroll', 'stageView', 'space', 'graphOpen', 'graphMode', 'graphFocus', 'labelWidth', 'range', 'snapping', 'loopPlayback', 'gizmoSpace', 'showGuides', 'previewQuality', 'overlay'] as const

function watch() {
  useEditor.subscribe((s, p) => {
    if (!enabled) return
    trackUnsaved()
    if (WATCH.some((k) => s[k] !== p[k])) {
      dirty = true
      schedule()
    } else if (s.time !== p.time) {
      dirty = true
      // Во время воспроизведения пишем, только если вкладка уходит: время всё равно бежит
      if (!s.playing) schedule()
    } else if (p.playing && !s.playing) schedule()
    if (s.runtime !== p.runtime || s.cut.clipId !== p.cut.clipId) {
      const wasBusy = Object.values(p.runtime).some((r) => isBusy(r.phase))
      const busy = anyBusy()
      const closed = !!p.cut.clipId && !s.cut.clipId
      // Идёт ли расчёт, записано в документе: шедший продолжится после перезагрузки
      if (wasBusy !== busy) {
        dirty = true
        schedule()
      }
      // Расчёт масок закончился или окно выреза закрылось: сбросить новые кадры
      if ((closed || (wasBusy && !busy)) && settled()) {
        dirty = true
        schedule()
        void flushMasks()
      }
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leave()
  })
  window.addEventListener('pagehide', leave)
  setInterval(() => {
    if (enabled && anyBusy()) void flushMasks()
  }, MASK_FLUSH_EVERY)
}

/** Запуск приложения: дождаться своей очереди, восстановить проект, включить запись. */
export async function boot(onWaiting: () => void) {
  if (!disk.opfsAvailable()) {
    console.warn('Автосохранение недоступно: браузер не даёт доступа к диску')
    return
  }
  stage = 'жду другую вкладку StudioX'
  await takeLock(onWaiting)
  disk.requestPersist()
  enabled = true
  saved = contentRefs()
  if (localStorage.getItem(FRESH_KEY)) {
    stage = 'убираю старый проект'
    await dropSaved()
    link.dir = null
    dirty = true
    notify('Начат новый проект. Папка проекта на диске не тронута: её можно открыть через «Файл»')
    stage = 'запускаю редактор'
    watch()
    schedule()
    return
  }
  stage = 'ищу папку проекта'
  link.dir = await recallFolder()
  const readable = link.dir ? await hasAccess(link.dir).catch(() => false) : false
  try {
    stage = 'читаю сохранённый проект'
    const best = await readBest()
    if (best === 'broken') {
      notify('Автосохранение повреждено: начат новый проект')
    } else {
      // Документа ещё нет: записать сразу. Проект из настроек прошлых версий читается только один раз
      if (!best) dirty = true
      const kept = best ? await restore(best.raw, readable ? link.dir : null) : { keepMedia: new Set<string>(), keepSubjects: new Set<string>(), toCopy: [] }
      // Браузер отзывает доступ к папке при перезагрузке. Копии нет: без вопроса файл из папки не прочитать
      settle(kept, !!link.dir && !readable)
    }
  } catch (err) {
    console.error('Автосохранение: проект не восстановился', err)
    notify('Сохранённый проект не открылся: начат новый')
  }
  stage = 'запускаю редактор'
  watch()
  if (dirty) schedule()
}

/** Стереть проект из браузера: дождаться начатой записи, новых не будет. */
async function eraseProject() {
  enabled = false
  clearTimer()
  await chain
  await disk.wipe().catch((err) => console.warn('Автосохранение: очистка', err))
  localStorage.removeItem(TAIL_KEY)
}

/** Новый проект: всё сохранённое стирается, страница запускается заново. Настройки приложения остаются. */
export async function newProject() {
  await eraseProject()
  await forgetFolder()
  location.reload()
}

/**
 * Открыть проект из папки на этой же странице. Перезапускать её нельзя: браузер при этом отзывает доступ к папке,
 * а файлы читаются из неё, пока копируются в браузер. Что снять со старого проекта и как положить маски нового, знает вызывающий.
 */
export async function replaceProject(raw: Record<string, unknown>, dir: FileSystemDirectoryHandle, steps: { detach: () => void; copyMasks: () => Promise<void> }) {
  enabled = false
  clearTimer()
  await chain
  steps.detach()
  await eraseProject()
  dirty = false
  failed = false
  flushedMasks.clear()
  link.dir = dir
  link.media = {}
  await rememberFolder(dir)
  try {
    await steps.copyMasks()
    await disk.writeDocText('a', JSON.stringify(raw))
    slot = 'b'
    const kept = await restore(raw, dir)
    // Запись включается после: документ только что записан, а восстановление не правка
    enabled = true
    settle(kept, true)
  } catch (err) {
    console.error('Проект не открылся', err)
    notify('Проект не открылся: начат новый')
    saved = contentRefs()
  } finally {
    enabled = true
    useEditor.setState({ opening: false })
  }
}

/** Только для проверок. */
export const persistDebug = {
  /** Слой из документа: для сверки старых проектов */
  reviveClip,
  /** Запись выключена: можно править диск руками и перезагружать */
  pause: async () => {
    enabled = false
    clearTimer()
    await chain
  },
  /** Дождаться записи всего, что уже можно записать */
  flush: async () => {
    clearTimer()
    if (dirty) writeDoc(snapshot())
    await flushMasks()
    await chain
  },
  wipe: async () => {
    enabled = false
    clearTimer()
    await chain
    await disk.wipe()
    await forgetFolder()
    localStorage.removeItem(TAIL_KEY)
  },
  state: () => ({ seq, slot, dirty, failed, enabled, folder: link.dir?.name ?? null, media: link.media }),
}
