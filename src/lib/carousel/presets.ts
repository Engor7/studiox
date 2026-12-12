/// Готовые карусели: вид — только данные (форма, посадка, движение, числа `car.*`, глубина, края).
/// Числа формы, зависящие от карточек, считаются от их размеров: вид одинаково хорош на 6 и на 24 карточках.
/// Применение сохраняет карточки, «Размер карточки» и эффекты, вписывает карусель в кадр. Один шаг отмены.
import { useEditor } from '../../store/editor'
import { batchHistory } from '../history'
import { effectiveLocked } from '../tree'
import { allCarDefs, carDefault } from './defs'
import { DEPTH_DEFS } from '../depth'
import { axisPath } from '../propAxes'
import { cardMetrics, carWorld, FORM_SEAT, formValuesOf, fitted, putProp, VIEW_PATHS, type CarWorld } from './actions'
import type { Carousel, CarouselForm, Ease, GroupClip, Value } from '../types'

type Metrics = ReturnType<typeof cardMetrics>
export interface CarouselPreset {
  id: string
  name: string
  /** Образец, с которым вид сверен */
  ref?: string
  form: CarouselForm
  seat?: Carousel['seat']
  motion: Carousel['motion']
  loop?: boolean
  close?: boolean
  flex?: boolean
  edges?: boolean
  stepEase?: Ease
  swipe?: Carousel['swipe']
  /** Бесконечный ряд: сколько карточек вокруг главной вписать в кадр */
  frameCards?: number
  /** Отступ в долях средней ширины карточки; не задан — 6% */
  gap?: number
  values?: (m: Metrics) => Record<string, Value>
}

/** Плавный переезд шагом: быстрый уход и долгая доводка, как у образцов horizonx */
const SMOOTH: Ease = { kind: 'bezier', x1: 0.6, y1: 0, x2: 0.15, y2: 1 }

export const CAROUSEL_PRESETS: CarouselPreset[] = [
  { id: 'reel', name: 'Лента-волна', ref: 'reel-flux', form: 'line', seat: 'ribbon', motion: 'steps', loop: true, flex: true, frameCards: 2.4, gap: 0.04, stepEase: SMOOTH,
    values: () => ({ 'car.stand': 0.7, 'car.travel': 0.9, 'car.flex': 0.9, 'car.settle': 0.6, 'car.mainScale': 1.0 }) },
  { id: 'spiral', name: 'Спираль', ref: 'spiral-flux', form: 'helix', seat: 'ribbon', motion: 'drive', loop: true, edges: true, gap: 0.02,
    values: m => ({ 'car.radius': 7 * m.avg / (2 * Math.PI), 'car.rise': m.ch * 1.25, 'car.ribbonWidth': m.ch, 'car.speed': 0.6, 'car.tilt': 12, 'depth.dark': 0.55 }) },
  { id: 'around', name: 'Спираль вокруг', ref: 'freeland', form: 'helix', seat: 'ribbon', motion: 'drive', loop: true, gap: 0.3,
    // Отдельные карточки, изогнутые по цилиндру, на частых витках; задняя сторона тонет во тьме
    values: m => ({ 'car.radius': 7 * (m.avg + m.gap) / (2 * Math.PI), 'car.rise': m.ch * 1.2, 'car.tilt': 6, 'car.speed': 0.3, 'depth.dark': 0.9, 'depth.blur': 4 }) },
  { id: 'ringTop', name: 'Кольцо сверху', ref: 'agenciex', form: 'ring', seat: 'ribbon', motion: 'drive', close: true, gap: 0.05,
    values: () => ({ 'car.tilt': 18, 'car.speed': 0.4, 'depth.dark': 0.35 }) },
  { id: 'dial', name: 'Циферблат', form: 'circle', seat: 'face', motion: 'drive',
    values: m => {
      // Прямые карточки проходят диагональ круга углами. Для малого числа карточек учитываем разницу хорды и дуги.
      const step = Math.PI / Math.max(2, m.n)
      const gap = Math.ceil(1.09 * Math.hypot(m.avg, m.ch) * step / Math.sin(step) - m.avg)
      return { 'car.gap': gap, 'car.radius': m.n * (m.avg + gap) / (2 * Math.PI), 'car.speed': -0.75, 'car.mainDim': 0.24, 'car.mainScale': 1.12 }
    } },
  { id: 'lens', name: 'Линза', form: 'lens', seat: 'ribbon', motion: 'steps', loop: true, frameCards: 3, gap: 0.045, stepEase: SMOOTH,
    values: m => ({ 'car.radius': m.avg * 0.9, 'car.stand': 1.05, 'car.travel': 0.85, 'depth.dark': 0.34 }) },
  { id: 'inside', name: 'Изнутри', ref: 'tunnel-fold-slider', form: 'inside', seat: 'ribbon', motion: 'still', gap: 0.02,
    values: () => ({ 'car.coverage': 150, 'depth.dark': 0.3 }) },
  { id: 'fold', name: 'Складка', ref: 'fold-carousel', form: 'line', seat: 'face', motion: 'steps', loop: true, frameCards: 3, edges: true, gap: 0.02, stepEase: SMOOTH,
    values: () => ({ 'car.mainTilt': 60, 'car.mainScale': 1.15, 'car.mainDim': 0.25, 'car.stand': 0.9, 'car.travel': 0.6, 'car.edgeSmear': 260, 'car.edgeZone': 0.25 }) },
  { id: 'deck', name: 'Колода из трёх', ref: 'orbit-deck', form: 'line', seat: 'face', motion: 'steps', loop: true, frameCards: 3, gap: -0.3, stepEase: SMOOTH,
    // Главная впереди, крупнее и светлее; две соседки выглядывают из-за неё с боков
    values: m => ({ 'car.visible': 3, 'car.mainScale': 1.3, 'car.mainNear': Math.round(m.cw * 0.6), 'car.mainDim': 0.55, 'car.stand': 1, 'car.travel': 0.55 }) },
  { id: 'skew', name: 'Ряд в перспективу', ref: 'skewed-carousel', form: 'line', seat: 'path', motion: 'drive', loop: true, frameCards: 6, gap: 0.08,
    // Ровный ряд, повёрнутый от зрителя: ближние карточки крупные, дальние уходят в глубину, все стоят одинаково
    values: () => ({ 'car.turn': -38, 'car.speed': 0.45, 'depth.dark': 0.5 }) },
  { id: 'fan', name: 'Веер-дуга', ref: 'orbit-cards', form: 'circle', seat: 'path', motion: 'drive', gap: 0.12,
    // Колесо, у которого видна верхняя половина: карточки выходят снизу слева, проходят дугой и уходят вниз справа
    values: () => ({ 'car.visible': 6, 'car.tilt': 24, 'car.speed': -0.4 }) },
  { id: 'orbit', name: 'Орбита', ref: 'pulse-orbit', form: 'circle', seat: 'path', motion: 'drive', gap: 0.3,
    values: () => ({ 'car.speed': 0.3, 'car.mainScale': 1.5 }) },
  { id: 'conveyor', name: 'Косой конвейер', ref: 'glass-exit-carousel', form: 'line', seat: 'face', motion: 'drive', loop: true, frameCards: 3, edges: true, gap: -0.25,
    values: () => ({ 'car.dir': 50, 'car.speed': 0.45, 'car.mainRotation': [0, 0, -12], 'car.edgeFringe': 1, 'car.edgeZone': 0.35 }) },
  { id: 'lumen', name: 'Световые карточки', ref: 'lumen-rise', form: 'line', seat: 'face', motion: 'steps', loop: true, frameCards: 3, gap: 0.1, stepEase: SMOOTH,
    // Колонка снизу вверх, взгляд чуть сверху: главная крупнее и светлее, соседи в темноте
    values: () => ({ 'car.dir': 90, 'car.tilt': -18, 'car.mainScale': 1.25, 'car.mainDim': 0.7, 'car.stand': 1, 'car.travel': 0.7 }) },
  { id: 'flip', name: 'Стопка-перелистывание', form: 'stack', motion: 'steps', stepEase: SMOOTH,
    values: m => ({ 'car.visible': 0, 'car.offset': [Math.round(m.cw * 0.06), -Math.round(m.ch * 0.05), 0], 'car.fan': 4, 'car.shrink': 0.35, 'car.stand': 0.9, 'car.travel': 0.7 }) },
  { id: 'postcards', name: 'Открытки', form: 'stack', motion: 'steps', swipe: 'diagonal', stepEase: SMOOTH,
    values: m => ({ 'car.visible': 4, 'car.offset': [Math.round(m.cw * 0.1), -Math.round(m.ch * 0.045), 0], 'car.fan': 7, 'car.shrink': 0.28, 'car.mainDim': 0.38, 'car.mainRotation': [0, 0, -6], 'car.stand': 1.15, 'car.travel': 0.65 }) },
  { id: 'cascade', name: 'Каскад', form: 'stack', motion: 'steps', swipe: 'up', stepEase: SMOOTH,
    values: m => ({ 'car.visible': 5, 'car.offset': [0, Math.round(m.ch * 0.14), 0], 'car.fan': 0, 'car.shrink': 0.55, 'car.mainDim': 0.46, 'car.stand': 1.05, 'car.travel': 0.65 }) },
  { id: 'sphere', name: 'Сфера', form: 'sphere', motion: 'drive',
    values: () => ({ 'car.speed': 0.3, 'car.tilt': 10, 'depth.dark': 0.6 }) },
  { id: 'mobius', name: 'Мёбиус', form: 'twist', seat: 'ribbon', motion: 'drive', gap: 0,
    values: () => ({ 'car.speed': 0.35, 'depth.dark': 0.4 }) },
  { id: 'scurve', name: 'Бегущая S-лента', form: 'sCurve', seat: 'ribbon', motion: 'drive', loop: true, frameCards: 6, gap: 0.02,
    values: m => ({ 'car.dir': -18, 'car.amp': m.ch * 0.9, 'car.speed': 0.6 }) },
  { id: 'coverflow', name: 'Витрина', form: 'line', seat: 'face', motion: 'steps', loop: true, frameCards: 5, gap: -0.3, stepEase: SMOOTH,
    // Как витрина обложек: главная прямо, крупнее и ближе, соседи развёрнуты к ней и стоят плотно
    values: m => ({ 'car.mainTilt': 58, 'car.mainScale': 1.25, 'car.mainNear': Math.round(m.cw * 0.5), 'car.mainDim': 0.35, 'car.stand': 1.1, 'car.travel': 0.6 }) },
  { id: 'column', name: 'Вертикальный ряд', form: 'line', seat: 'face', motion: 'still', gap: 0.04,
    values: () => ({ 'car.dir': 90 }) },
  { id: 'vreel', name: 'Вертикальная лента', form: 'line', seat: 'ribbon', motion: 'steps', loop: true, flex: true, frameCards: 2.4, gap: 0.04, stepEase: SMOOTH,
    // Лента снизу вверх, как сторис: на переезде изгибается, остановилась — ровная
    values: () => ({ 'car.dir': 90, 'car.stand': 0.8, 'car.travel': 0.8, 'car.flex': 0.9, 'car.settle': 0.6 }) },
  { id: 'wave', name: 'Волна', form: 'wave', seat: 'ribbon', motion: 'drive', loop: true, frameCards: 5, gap: 0.03,
    // Сплошная лента бежит по волне, карточки изгибаются на гребнях
    values: m => ({ 'car.amp': Math.round(m.ch * 0.35), 'car.waveLen': Math.round((m.avg + m.gap) * 3.2), 'car.speed': 0.5 }) },
  { id: 'hand', name: 'Веер карт', form: 'stack', motion: 'steps', stepEase: SMOOTH,
    // Карты в руке: веер из одной точки снизу, верхняя ровная и светлая
    values: () => ({ 'car.offset': [0, 0, 0], 'car.fan': 4.5, 'car.fanPivot': [0, 2.4, 0], 'car.shrink': 0, 'car.mainDim': 0.3, 'car.stand': 0.9, 'car.travel': 0.6 }) },
  { id: 'carousel3d', name: 'Карусель 3D', form: 'ring', seat: 'path', motion: 'steps', close: true, gap: 0.25, stepEase: SMOOTH,
    // Классическая 3D-карусель: кольцо в лоб, отдельные карточки, переезд на соседнюю, главная крупнее и светлее
    values: () => ({ 'car.tilt': 6, 'car.mainScale': 1.2, 'car.mainDim': 0.5, 'car.stand': 1, 'car.travel': 0.7 }) },
]

/** Движение и края: у вида свои, остальное — по умолчанию. */
const MOTION_PATHS = ['car.pos', 'car.speed', 'car.stand', 'car.travel', 'car.step', 'car.direction', 'car.bounce', 'car.accel', 'car.brake', 'car.settle', 'car.flex']
const EDGE_PATHS = allCarDefs().filter(d => d.group === 'Края').map(d => d.path)
const keyed = (g: GroupClip, path: string) => !!g.props[path]?.keys.length || [0, 1, 2].some(i => !!g.props[axisPath(path, i)]?.keys.length)
const free = (g: GroupClip, path: string, v: Value, w: CarWorld) => keyed(g, path) ? g : putProp(g, path, v, w)
const withGroup = (w: CarWorld, g: GroupClip): CarWorld => ({ ...w, clips: w.clips.map(c => c.id === g.id ? g : c) })

/** Карусель в готовом виде: чистая функция, ею пользуются применение, примерка и миниатюры. */
export function presetView(w: CarWorld, group: GroupClip, preset: CarouselPreset): GroupClip {
  const car = group.carousel!
  let g: GroupClip = { ...group, carousel: { ...car, form: preset.form, seat: preset.seat ?? FORM_SEAT[preset.form], motion: preset.motion, motionVersion: 1, fitSteps: false, swipe: preset.swipe,
    loop: !!preset.loop, close: !!preset.close, flex: !!preset.flex, edges: !!preset.edges, stepEase: preset.stepEase, focus: 'main', frameCards: preset.frameCards } }
  for (const path of [...VIEW_PATHS, ...MOTION_PATHS, ...EDGE_PATHS]) g = free(g, path, structuredClone(carDefault(path)) as Value, w)
  for (const d of DEPTH_DEFS) if (g.props[d.path] || (d.def as number) !== 0) g = free(g, d.path, structuredClone(d.def) as Value, w)
  if (!keyed(g, 'rotation')) g = putProp(g, 'rotation', [0, 0, 0], w)
  const avg = cardMetrics(withGroup(w, g), g).avg
  g = free(g, 'car.gap', Math.round(avg * (preset.gap ?? 0.06)), w)
  const m = cardMetrics(withGroup(w, g), g)
  const values = { ...formValuesOf(withGroup(w, g), g, preset.form), ...preset.values?.(m) }
  for (const [path, v] of Object.entries(values)) g = free(g, path, v, w)
  return fitted(w, g)
}

const st = () => useEditor.getState()
const carouselOf = (id: string) => {
  const g = st().clips.find(c => c.id === id)
  return g?.kind === 'group' && g.carousel && !effectiveLocked(st().clips, g) ? g : null
}

/** Применить готовую карусель: одна отмена. */
export function applyCarouselPreset(groupId: string, presetId: string) {
  const g = carouselOf(groupId), preset = CAROUSEL_PRESETS.find(p => p.id === presetId)
  if (!g || !preset) return
  const next = presetView(carWorld(), g, preset)
  batchHistory(() => st().updateClip(groupId, { carousel: next.carousel, props: next.props }))
}

/** Примерка: вид только для холста, без истории и без файла. */
export function previewCarouselPreset(groupId: string, presetId: string | null) {
  const g = presetId ? carouselOf(groupId) : null, preset = CAROUSEL_PRESETS.find(p => p.id === presetId)
  useEditor.setState({ carouselPreview: g && preset ? { group: presetView(carWorld(), g, preset), preset: preset.id } : null })
}
