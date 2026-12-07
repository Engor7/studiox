/// Масштаб холста в виде «Камера»: только вид редактора. В историю и экспорт не попадает, кадр рендера не меняется.
/// Кадр лежит в окне: у вписанного вокруг поля, увеличенный занимает окно до краёв и обрезается им, а не панелями.
import { useEditor } from '../store/editor'
import { outputSize } from './project'
import type { Project } from './types'
import { isObject } from './props'

/** scale — экранные (CSS) пиксели на пиксель проекта, null — вписать; ox, oy — сдвиг центра кадра от центра окна. */
export interface StageView {
  scale: number | null
  ox: number
  oy: number
}

export const FIT_VIEW: StageView = { scale: null, ox: 0, oy: 0 }

/** Проценты — пиксели экрана на пиксель кадра: на 100% кадр показан пиксель в пиксель, рендер в размере проекта. */
export const ZOOM_MIN = 0.1
export const ZOOM_MAX = 16
const STOPS = [0.1, 0.125, 1 / 6, 0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4, 6, 8, 12, 16]
/** С какого увеличения видны настоящие пиксели кадра: при меньшем они вышли бы разного размера */
export const PIXELATED_FROM = 2
/** Поля вокруг вписанного кадра, экранные пиксели */
export const PAD_X = 16
export const PAD_Y = 14
/** Сколько кадра всегда остаётся в окне, экранные пиксели: совсем его не увести */
const KEEP = 48

interface Size {
  width: number
  height: number
}

const st = () => useEditor.getState()
const dpr = () => window.devicePixelRatio || 1
const quality = (p: Project = st().project) => outputSize(p).width / p.width
/** Экранные пиксели на пиксель кадра → проценты */
export const scalePercent = (scale: number, p: Project = st().project) => scale * dpr() / quality(p)

let windowEl: HTMLElement | null = null
export const setStageWindow = (el: HTMLElement | null) => {
  windowEl = el
}

const windowRect = () => windowEl?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0 }

export const fitScale = (win: Size, p: Size) => Math.min(Math.max(0, win.width - PAD_X * 2) / p.width, Math.max(0, win.height - PAD_Y * 2) / p.height) || 0

/** Сдвиг, при котором кадр ещё виден. */
const clampPan = (o: number, win: number, size: number) => {
  const limit = Math.max(0, (win + size) / 2 - Math.min(KEEP, size))
  return Math.max(-limit, Math.min(limit, o))
}

/** Где лежит кадр в окне, экранные пиксели. Левый верхний угол — на границе пикселя экрана: на 100% кадр остаётся чётким. */
export function frameBox(win: Size, p: Size, v: StageView) {
  const fit = fitScale(win, p)
  const scale = v.scale ?? fit
  const round = v.scale === null ? Math.floor : Math.round
  const w = round(p.width * scale)
  // Холст и ручки используют один масштаб: отдельное округление высоты сдвигало их почти на пиксель.
  const h = p.height * w / p.width
  const d = dpr()
  const snap = (x: number) => Math.round(x * d) / d
  return {
    scale,
    w,
    h,
    left: snap((win.width - w) / 2 + clampPan(v.ox, win.width, w)),
    top: snap((win.height - h) / 2 + clampPan(v.oy, win.height, h)),
  }
}

const set = (stageView: StageView) => useEditor.setState({ stageView })

/** Масштаб с точкой, которая остаётся на месте; без точки — центр окна. */
function zoomTo(next: number, ax?: number, ay?: number) {
  const s = st()
  const r = windowRect()
  if (!r.width || !r.height) return
  const v = s.stageView
  const box = frameBox(r, s.project, v)
  // Окно меньше полей: кадра ещё нет
  if (!box.w || !box.h) return
  const d = dpr()
  const q = quality()
  const k = Math.max(ZOOM_MIN * q / d, Math.min(ZOOM_MAX * q / d, next))
  // Размеры кадра целые: опора считается по настоящим, иначе точка уезжает. Центр — без округления к пикселю экрана: при щипке ошибка копилась бы
  const p = s.project
  const cx = r.width / 2 + clampPan(v.ox, r.width, box.w)
  const cy = r.height / 2 + clampPan(v.oy, r.height, box.h)
  const wx = ax === undefined ? r.width / 2 : ax - r.left
  const wy = ay === undefined ? r.height / 2 : ay - r.top
  const w = Math.round(p.width * k)
  const h = p.height * w / p.width
  const ox = wx - ((wx - cx) * w) / box.w - r.width / 2
  const oy = wy - ((wy - cy) * h) / box.h - r.height / 2
  set({ scale: k, ox: clampPan(ox, r.width, w), oy: clampPan(oy, r.height, h) })
}

const currentScale = () => {
  const s = st()
  return s.stageView.scale ?? fitScale(windowRect(), s.project)
}

/** Щипок и ⌘ + колесо: f > 1 — крупнее. */
export const zoomStageAt = (f: number, x: number, y: number) => zoomTo(currentScale() * f, x, y)

/** ⌘= и ⌘−: к следующему круглому значению. */
export function zoomStageStep(dir: 1 | -1) {
  const pct = scalePercent(currentScale())
  const next = dir > 0 ? STOPS.find((p) => p > pct * 1.001) : [...STOPS].reverse().find((p) => p < pct * 0.999)
  zoomTo((next ?? (dir > 0 ? ZOOM_MAX : ZOOM_MIN)) * quality() / dpr())
}

/** ⇧1: настоящие пиксели. */
export const zoomStage100 = () => zoomTo(quality() / dpr())

/** ⌘0: вписать. */
export const fitStage = () => set(FIT_VIEW)

/** Сдвиг кадра, экранные пиксели. */
export function panStage(dx: number, dy: number) {
  const s = st()
  const r = windowRect()
  const v = s.stageView
  const box = frameBox(r, s.project, v)
  set({ scale: box.scale, ox: clampPan(clampPan(v.ox, r.width, box.w) + dx, r.width, box.w), oy: clampPan(clampPan(v.oy, r.height, box.h) + dy, r.height, box.h) })
}

/** Два пальца: двигают только то, что не помещается в окно. */
export function scrollStage(dx: number, dy: number) {
  const s = st()
  const r = windowRect()
  const box = frameBox(r, s.project, s.stageView)
  const x = box.w > r.width ? dx : 0
  const y = box.h > r.height ? dy : 0
  if (x || y) panStage(x, y)
}

// ---------------- Пробел: «рука» над холстом ----------------

let hover = false
let armed = false
let used = false

export const setStageHover = (on: boolean) => {
  hover = on
}

/** Пробел ведёт себя как рука: указатель над холстом. В «Камере» двигает холст, в свободном виде вращает и двигает вид. */
export function canHand() {
  const s = st()
  return hover && s.clips.some(isObject)
}

export function armHand() {
  armed = true
  used = false
  useEditor.setState({ stageHand: true })
}

/** Потянули: при отпускании Пробела это уже не play / pause. */
export const markHandUsed = () => {
  used = true
}

/** Отпустили Пробел. true — не тянули: это был обычный Пробел. */
export function releaseHand() {
  if (!armed) return false
  armed = false
  useEditor.setState({ stageHand: false })
  return !used
}

/** Окно потеряло фокус: отпускания не будет. */
export function cancelHand() {
  armed = false
  useEditor.setState({ stageHand: false })
}
