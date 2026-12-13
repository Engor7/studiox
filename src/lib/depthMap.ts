/// Глубина видео и фото — по файлу, а не по слою: нейросеть (`workers/depth.worker.ts`) считает карту каждого кадра,
/// который виден в слоях с эффектами глубины. Как анализ стабилизации: эффект появился — расчёт идёт сам, с ходом и «Стопом».
/// Это кэш, а не правка: в историю и документ не попадает, лежит рядом с копией файла (`media/<id>.depth`) и переживает
/// перезагрузку. Пока кадр не посчитан, рендер берёт ближайший готовый.
///
/// Шкала: 0 — ближе всего, 1 — дальше всего. Сеть даёт обратную глубину; по квантилям соседних кадров (±SMOOTH) она
/// переводится в долю: половина — равномерно по сцене (фокус 50% — середина того, что в кадре), половина — линейно.
/// Отдельно идёт линейная доля обратной глубины (рельеф для света и объёма).
import { create } from 'zustand'
import * as THREE from 'three'
import { useEditor } from '../store/editor'
import { decodeDepth, DEPTH_Q } from './depthCodec'
import { effectDef } from '../render/effects'
import { REVEAL_NEAR } from '../render/effects/reveal'
import { fxPath } from './props'
import { frameAt } from './frames'
import { srcTime } from './project'
import { layerFrames } from './tracking'
import { markModel, useModelFiles } from './modelStore'
import { appendDepth, opfsAvailable, readDepth } from './persist/opfs'
import type { DepthRequest, DepthResponse } from '../workers/depth.worker'
import type { Asset, Clip, ImageAsset, LayerMask, VideoAsset } from './types'

const SMOOTH = 8
const st = () => useEditor.getState()

interface Rec { w: number; h: number; min: number; max: number; q: Float32Array; data: Uint8Array }
interface Track { recs: Map<number, Rec>; sorted: number[] | null; version: number; state: 'none' | 'loading' | 'ready'; unsaved: [number, Rec][] }

export interface DepthRun { assetId: string; done: number; total: number; model: number | null }
interface DepthState {
  run: DepthRun | null
  /** Файлы, где расчёт остановили «Стопом»: сам он больше не начнётся, только кнопкой */
  stopped: string[]
  error: string | null
  /** Растёт с каждой пачкой готовых кадров: карточки и проверки видят ход */
  version: number
}

export const useDepth = create<DepthState>(() => ({ run: null, stopped: [], error: null, version: 0 }))

const tracks = new Map<string, Track>()
const track = (id: string) => {
  let t = tracks.get(id)
  if (!t) tracks.set(id, (t = { recs: new Map(), sorted: null, version: 0, state: 'none', unsaved: [] }))
  return t
}

// ---------------- кому нужна глубина ----------------

const keyedOrValue = (c: Clip, path: string, test: (v: number) => boolean) => {
  const p = c.props[path]
  return !!p && (test(p.v as number) || p.keys.some((k) => test(k.v as number)))
}

/** Эффекты слоя, которым нужна карта: свои эффекты глубины и переход «по глубине» у любого эффекта. */
export function usesDepth(c: Clip): boolean {
  if (c.kind !== 'video' && c.kind !== 'image') return false
  // Маска «Глубина» у слоя действует и без эффектов, у эффекта — пока он включён
  const byMask = (list?: LayerMask[]) => !!list?.some((m) => m.enabled && m.kind === 'depth')
  if (byMask(c.masks)) return true
  return c.fxOn && c.effects.some((e) => e.enabled && (byMask(e.masks) || !!effectDef(e.type)?.depthMap || keyedOrValue(c, fxPath(e.type, e.id, 'rvPattern'), (v) => Math.round(v) >= REVEAL_NEAR)))
}

const mediaOf = (assets: Record<string, Asset>, c: Clip) => {
  if (c.kind !== 'video' && c.kind !== 'image') return null
  const a = assets[c.assetId]
  return a && (a.kind === 'video' || a.kind === 'image') ? a as VideoAsset | ImageAsset : null
}

/** Кадры файлов, которые видны в слоях с эффектами глубины. */
function wanted(): Map<string, Set<number>> {
  const { clips, assets } = st()
  const out = new Map<string, Set<number>>()
  for (const c of clips) {
    if (!usesDepth(c)) continue
    const a = mediaOf(assets, c)
    if (!a) continue
    const set = out.get(a.id) ?? new Set<number>()
    out.set(a.id, set)
    if (a.kind === 'image' || c.kind !== 'video') set.add(0)
    else {
      const [from, to] = layerFrames(c, a)
      for (let f = from; f <= to; f++) set.add(f)
    }
  }
  return out
}

/** Сколько кадров файла уже есть из нужных: для хода в карточке. */
export function depthProgress(assetId: string): { done: number; total: number } {
  const need = wanted().get(assetId)
  if (!need) return { done: 0, total: 0 }
  const t = tracks.get(assetId)
  let done = 0
  for (const f of need) if (t?.recs.has(f)) done++
  return { done, total: need.size }
}

// ---------------- журнал на диске ----------------

const HEAD = 4 + 2 + 2 + 4 + 4 + DEPTH_Q * 4 + 4

function recordsBlob(list: [number, Rec][]) {
  const parts: BlobPart[] = []
  for (const [frame, r] of list) {
    const head = new ArrayBuffer(HEAD)
    const v = new DataView(head)
    v.setInt32(0, frame, true)
    v.setUint16(4, r.w, true)
    v.setUint16(6, r.h, true)
    v.setFloat32(8, r.min, true)
    v.setFloat32(12, r.max, true)
    r.q.forEach((x, i) => v.setFloat32(16 + i * 4, x, true))
    v.setUint32(16 + DEPTH_Q * 4, r.data.byteLength, true)
    parts.push(head, r.data as Uint8Array<ArrayBuffer>)
  }
  return new Blob(parts)
}

function parseRecords(buf: ArrayBuffer, into: Map<number, Rec>) {
  const v = new DataView(buf)
  let o = 0
  while (o + HEAD <= buf.byteLength) {
    const len = v.getUint32(o + 16 + DEPTH_Q * 4, true)
    if (o + HEAD + len > buf.byteLength) break
    const q = new Float32Array(DEPTH_Q)
    for (let i = 0; i < DEPTH_Q; i++) q[i] = v.getFloat32(o + 16 + i * 4, true)
    into.set(v.getInt32(o, true), { w: v.getUint16(o + 4, true), h: v.getUint16(o + 6, true), min: v.getFloat32(o + 8, true), max: v.getFloat32(o + 12, true), q, data: new Uint8Array(buf, o + HEAD, len) })
    o += HEAD + len
  }
}

async function load(assetId: string) {
  const t = track(assetId)
  if (t.state !== 'none') return
  t.state = 'loading'
  const buf = opfsAvailable() ? await readDepth(assetId).catch(() => null) : null
  if (tracks.get(assetId) !== t) return
  if (buf) {
    const got = new Map<number, Rec>()
    parseRecords(buf, got)
    for (const [f, r] of got) if (!t.recs.has(f)) t.recs.set(f, r)
    t.sorted = null
    t.version++
  }
  t.state = 'ready'
  changed()
  schedule()
}

let saving = Promise.resolve()
function save(assetId: string) {
  const t = tracks.get(assetId)
  if (!t?.unsaved.length || !opfsAvailable()) return
  const list = t.unsaved.splice(0)
  saving = saving.then(() => appendDepth(assetId, recordsBlob(list))).catch((err) => console.warn('Глубина не сохранилась', err))
}

// ---------------- расчёт ----------------

let worker: Worker | null = null
let runId = 0
let current: { id: number; assetId: string } | null = null
let saveTimer = 0

function stopWorker() {
  worker?.terminate()
  worker = null
  runId++
  if (current) save(current.assetId)
  current = null
}

/** Следующий непрерывный кусок недостающих кадров файла. */
function missingRun(need: Set<number>, t: Track): number[] {
  const list = [...need].filter((f) => !t.recs.has(f)).sort((a, b) => a - b)
  const out: number[] = []
  for (const f of list) {
    if (out.length && f !== out[out.length - 1] + 1) break
    out.push(f)
  }
  return out
}

async function start(assetId: string, frames: number[]) {
  const a = st().assets[assetId]
  if (!a || (a.kind !== 'video' && a.kind !== 'image')) return
  const id = ++runId
  current = { id, assetId }
  worker ??= new Worker(new URL('../workers/depth.worker.ts', import.meta.url), { type: 'module' })
  const total = depthProgress(assetId)
  useDepth.setState({ run: { assetId, ...total, model: null }, error: null })
  worker.onmessage = (e: MessageEvent<DepthResponse>) => onMessage(e.data)
  if (a.kind === 'image') {
    const bitmap = await createImageBitmap(a.bitmap)
    if (current?.id !== id) return bitmap.close()
    const req: DepthRequest = { type: 'run', id, bitmap, times: [0], frames: [0], width: a.width, height: a.height }
    worker.postMessage(req, [bitmap])
    return
  }
  const req: DepthRequest = { type: 'run', id, file: a.file, times: frames.map((f) => a.frameTimes[f]), frames, width: a.width, height: a.height }
  worker.postMessage(req)
}

function onMessage(r: DepthResponse) {
  if (!current || r.id !== current.id) return
  const assetId = current.assetId
  const run = useDepth.getState().run
  if (r.type === 'model') {
    if (run) useDepth.setState({ run: { ...run, model: r.total ? r.loaded / r.total : 0 } })
    return
  }
  if (r.type === 'frame') {
    const t = track(assetId)
    const rec: Rec = { w: r.w, h: r.h, min: r.min, max: r.max, q: Float32Array.from(r.q), data: new Uint8Array(r.data) }
    t.recs.set(r.frame, rec)
    t.unsaved.push([r.frame, rec])
    t.sorted = null
    t.version++
    if (run) useDepth.setState({ run: { ...run, done: Math.min(run.total, run.done + 1), model: null } })
    changed()
    if (!saveTimer) saveTimer = window.setTimeout(() => { saveTimer = 0; save(assetId) }, 1500)
    return
  }
  current = null
  save(assetId)
  if (r.type === 'error') {
    // Ошибка не модели — до «Досчитать»: иначе каждая правка запускала бы тот же сбой снова
    useDepth.setState((s) => (r.model ? { run: null, error: null } : { run: null, error: r.message, stopped: [...s.stopped, assetId] }))
    if (r.model) markModel('depth', r.model)
    else console.warn('Глубина:', r.message)
    return
  }
  useDepth.setState({ run: null })
  schedule()
}

let scheduled = false
/** Решить, что считать: недостающие кадры первого файла, где их нет и расчёт не остановлен. */
export function schedule() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    const need = wanted()
    if (current && !need.has(current.assetId)) {
      stopWorker()
      useDepth.setState({ run: null })
    }
    if (current) return
    if (useModelFiles.getState().depth?.state === 'missing' || useModelFiles.getState().depth?.state === 'corrupt' || useModelFiles.getState().depth?.state === 'installing') return
    const { stopped } = useDepth.getState()
    for (const [assetId, frames] of need) {
      const t = track(assetId)
      if (t.state === 'none') { void load(assetId); continue }
      if (t.state === 'loading' || stopped.includes(assetId)) continue
      const run = missingRun(frames, t)
      if (run.length) { void start(assetId, run); return }
    }
  })
}

/** «Стоп»: расчёт прерывается сразу, готовые кадры остаются; сам он для этого файла больше не начнётся. */
export function stopDepth() {
  const run = useDepth.getState().run
  if (!run) return
  stopWorker()
  useDepth.setState((s) => ({ run: null, stopped: [...s.stopped, run.assetId] }))
}

/** «Досчитать» после «Стопа» или ошибки. */
export function resumeDepth(assetId: string) {
  useDepth.setState((s) => ({ stopped: s.stopped.filter((x) => x !== assetId), error: null }))
  schedule()
}

let bump = 0
/** Новые кадры: холст и кэш просмотра должны их увидеть. Не чаще пяти раз в секунду. */
function changed() {
  useDepth.setState((s) => ({ version: s.version + 1 }))
  if (bump) return
  bump = window.setTimeout(() => {
    bump = 0
    useEditor.setState((x) => ({ maskVersion: x.maskVersion + 1 }))
  }, 200)
}

/** Новый проект: всё по id файлов забывается. */
export function resetDepth() {
  stopWorker()
  tracks.clear()
  luts.clear()
  decoded.clear()
  useDepth.setState({ run: null, stopped: [], error: null })
}

// Эффект появился — расчёт; эффект убрали — стоп. Модель поставили — продолжить
useEditor.subscribe((s, p) => {
  if (s.clips !== p.clips || s.assets !== p.assets) schedule()
})
useModelFiles.subscribe((s, p) => {
  if (s.depth?.state === 'ok' && p.depth?.state !== 'ok') schedule()
})

// ---------------- кадр для рендера ----------------

function sortedOf(t: Track) {
  t.sorted ??= [...t.recs.keys()].sort((a, b) => a - b)
  return t.sorted
}

/** Ближайший посчитанный кадр. */
function nearest(t: Track, frame: number): number | null {
  if (t.recs.has(frame)) return frame
  const s = sortedOf(t)
  if (!s.length) return null
  let lo = 0, hi = s.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (s[mid] < frame) lo = mid + 1
    else hi = mid
  }
  const b = s[lo], a = s[Math.max(0, lo - 1)]
  return Math.abs(a - frame) <= Math.abs(b - frame) ? a : b
}

const luts = new Map<string, Float32Array>()
/**
 * Перевод хранимого значения кадра (0…1 между его min и max) в шкалу: 256 пар [глубина, линейная обратная глубина].
 * Квантили сглажены по соседним кадрам треугольником ±SMOOTH: одна и та же точка не мерцает от кадра к кадру.
 */
function lutOf(assetId: string, t: Track, frame: number): Float32Array {
  const key = `${assetId}:${frame}:${t.version}`
  const hit = luts.get(key)
  if (hit) return hit
  if (luts.size > 256) luts.clear()
  const r = t.recs.get(frame)!
  const knots = new Float64Array(DEPTH_Q)
  let total = 0
  for (let d = -SMOOTH; d <= SMOOTH; d++) {
    const n = t.recs.get(frame + d)
    if (!n) continue
    const w = SMOOTH + 1 - Math.abs(d)
    for (let i = 0; i < DEPTH_Q; i++) knots[i] += n.q[i] * w
    total += w
  }
  for (let i = 0; i < DEPTH_Q; i++) knots[i] /= total
  // Квантили не убывают: среднее по кадрам это сохраняет, но равные соседние делят доли поровну
  const lo = knots[1], hi = Math.max(knots[DEPTH_Q - 2], lo + 1e-6)
  const cdf = (x: number) => {
    if (x <= knots[0]) return 0
    if (x >= knots[DEPTH_Q - 1]) return 1
    let i = 0
    while (i < DEPTH_Q - 2 && knots[i + 1] < x) i++
    const a = knots[i], b = knots[i + 1]
    return (i + (b > a ? (x - a) / (b - a) : 0.5)) / (DEPTH_Q - 1)
  }
  const out = new Float32Array(512)
  for (let i = 0; i < 256; i++) {
    const raw = r.min + (i / 255) * (r.max - r.min)
    const lin = (raw - lo) / (hi - lo)
    const near = 0.5 * Math.min(1, Math.max(0, lin)) + 0.5 * cdf(raw)
    out[i * 2] = 1 - near
    out[i * 2 + 1] = lin
  }
  luts.set(key, out)
  return out
}

const decoded = new Map<string, Uint16Array>()
function valuesOf(assetId: string, frame: number, r: Rec): Uint16Array {
  const key = `${assetId}:${frame}:${r.data.byteLength}`
  let v = decoded.get(key)
  if (v) {
    decoded.delete(key)
    decoded.set(key, v)
    return v
  }
  v = decodeDepth(r.data, r.w, r.h)
  decoded.set(key, v)
  if (decoded.size > 12) decoded.delete(decoded.keys().next().value!)
  return v
}

/** Кадр файла под слоем в момент t (у фото — 0). */
export function depthFrameOf(c: Clip, assets: Record<string, Asset>, t: number): number {
  const a = mediaOf(assets, c)
  if (!a || a.kind === 'image' || c.kind !== 'video') return 0
  return frameAt(a.frameTimes, srcTime(c, t))
}

export interface DepthTex {
  /** 16 бит младшим и старшим байтом — RG8 w×h, строки сверху вниз */
  bytes: Uint8Array
  w: number
  h: number
  /** 256 пар в половинных числах: шкала глубины этого кадра */
  lut: Uint16Array
  key: string
}

const halves = (a: Float32Array) => {
  const out = new Uint16Array(256 * 4)
  for (let i = 0; i < 256; i++) {
    out[i * 4] = THREE.DataUtils.toHalfFloat(a[i * 2])
    out[i * 4 + 1] = THREE.DataUtils.toHalfFloat(a[i * 2 + 1])
    out[i * 4 + 3] = THREE.DataUtils.toHalfFloat(1)
  }
  return out
}

/** Карта для рендера: точный кадр или ближайший готовый. null — у файла ещё нет ни одного кадра. */
export function depthTex(assetId: string, frame: number): DepthTex | null {
  const t = tracks.get(assetId)
  if (!t) {
    schedule()
    return null
  }
  const f = nearest(t, frame)
  if (f === null) return null
  const r = t.recs.get(f)!
  const v = valuesOf(assetId, f, r)
  return { bytes: new Uint8Array(v.buffer, v.byteOffset, v.byteLength), w: r.w, h: r.h, lut: halves(lutOf(assetId, t, f)), key: `${assetId}:${f}:${t.version}` }
}

/** Все нужные кадры файла посчитаны (или файлу глубина не нужна). */
export function depthReady(assetId?: string): boolean {
  const need = wanted()
  for (const [id, frames] of need) {
    if (assetId && id !== assetId) continue
    const t = tracks.get(id)
    if (!t || t.state !== 'ready') return false
    for (const f of frames) if (!t.recs.has(f)) return false
  }
  return true
}

/** Дождаться всех нужных кадров (экспорт). false — расчёт остановлен, сбой, нет модели или отмена: ждать нечего. */
export function waitDepth(cancelled: () => boolean = () => false): Promise<boolean> {
  schedule()
  return new Promise((resolve) => {
    let timer = 0
    const check = () => {
      if (depthReady()) return finish(true)
      const s = useDepth.getState(), m = useModelFiles.getState().depth?.state
      if (cancelled() || (!s.run && (s.error || s.stopped.length || m === 'missing' || m === 'corrupt'))) return finish(false)
      return false
    }
    const finish = (ok: boolean) => {
      off?.()
      window.clearInterval(timer)
      resolve(ok)
      return true
    }
    let off: (() => void) | undefined
    if (check()) return
    off = useDepth.subscribe(() => void check())
    timer = window.setInterval(check, 250)
  })
}

/**
 * Глубина в точке слоя (доли его рамки, строки сверху вниз) в момент t: 0 — ближе всего, 1 — дальше.
 * null — карты ещё нет. Для пипетки фокуса и команд.
 */
export function depthAt(c: Clip, t: number, qx: number, qy: number): number | null {
  const a = mediaOf(st().assets, c)
  const tr = a && tracks.get(a.id)
  if (!a || !tr) return null
  const f = nearest(tr, depthFrameOf(c, st().assets, t))
  if (f === null) return null
  const r = tr.recs.get(f)!
  const v = valuesOf(a.id, f, r)
  const x = Math.min(r.w - 1, Math.max(0, qx * r.w - 0.5)), y = Math.min(r.h - 1, Math.max(0, qy * r.h - 0.5))
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(r.w - 1, x0 + 1), y1 = Math.min(r.h - 1, y0 + 1)
  const fx = x - x0, fy = y - y0
  const at = (xx: number, yy: number) => v[yy * r.w + xx] / 65535
  const u = (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
  const lut = lutOf(a.id, tr, f), p = u * 255, i = Math.min(254, Math.floor(p))
  return lut[i * 2] + (lut[(i + 1) * 2] - lut[i * 2]) * (p - i)
}

/** Сколько точек кадра на каждой глубине: bins корзин от ближнего (0) к дальнему (1). null — карты кадра ещё нет */
export function depthHistogram(c: Clip, t: number, bins: number): Float64Array | null {
  const a = mediaOf(st().assets, c)
  const tr = a && tracks.get(a.id)
  if (!a || !tr) return null
  const f = nearest(tr, depthFrameOf(c, st().assets, t))
  if (f === null) return null
  const r = tr.recs.get(f)!
  const v = valuesOf(a.id, f, r)
  const lut = lutOf(a.id, tr, f)
  const hist = new Float64Array(bins)
  const step = Math.max(1, Math.floor(v.length / 40000))
  for (let i = 0; i < v.length; i += step) {
    const p = (v[i] / 65535) * 255, k = Math.min(254, Math.floor(p))
    const d = lut[k * 2] + (lut[(k + 1) * 2] - lut[k * 2]) * (p - k)
    hist[Math.min(bins - 1, Math.max(0, Math.floor(d * bins)))]++
  }
  return hist
}

/**
 * Граница между ближним и дальним планом кадра (метод Оцу по гистограмме глубины): с ней новая маска «Глубина»
 * сразу отделяет предмет от фона. null — карты кадра ещё нет.
 */
export function depthSplitAt(c: Clip, t: number): number | null {
  const BINS = 64
  const hist = depthHistogram(c, t, BINS)
  if (!hist) return null
  let total = 0, sum = 0
  for (let i = 0; i < BINS; i++) { total += hist[i]; sum += i * hist[i] }
  let w0 = 0, s0 = 0, best = -1, at = BINS / 2
  for (let i = 0; i < BINS - 1; i++) {
    w0 += hist[i]; s0 += i * hist[i]
    const w1 = total - w0
    if (!w0 || !w1) continue
    const between = w0 * w1 * (s0 / w0 - (sum - s0) / w1) ** 2
    if (between > best) { best = between; at = i + 1 }
  }
  return Math.round((at / BINS) * 500) / 500
}
