/// Реестр свойств: по нему строятся инспектор, строки таймлайна, поля значений и ключи.
/// Новое свойство — одна запись здесь.
import { behaviorParam, bhPath } from './behaviorDefs'
import { layoutDef, layoutDefs } from './layout'
import { carDef, carouselDefs } from './carousel/defs'
import { DEPTH_DEFS } from './depth'
import { isDynamic } from './behaviors'
import { axisOf, axisPath, parentPath } from './propAxes'
import { isPainted, paintOf, paintPath, type PaintClip } from './paint'
import { isPathShape } from './vectorShape'
import { fxInfo } from './audioFx'
import { VIGNETTE_SHAPE } from '../render/effects/vignette'
import type { EffectParam, FxValues } from '../render/effects/types'
import type { Clip, Color, Effect, LayerMask, LightClip, MaskKind, Project, Prop, Value, Vec3 } from './types'

/** path — контур маски: не число, полей ввода и графика у него нет, ключи на таймлайне есть */
export type PropType = 'number' | 'angle' | 'percent' | 'vec3' | 'color' | 'toggle' | 'select' | 'path'
export type SectionName = 'Текст' | 'Фигура' | 'Линия' | 'Свет' | 'Наложение' | 'Трансформ' | 'Маски' | 'Эффекты' | 'Звук' | 'Раскладка' | 'Карусель' | 'Глубина' | 'Фокус' | 'Модель' | 'Влияние'

export interface PropDef {
  path: string
  label: string
  section: SectionName
  type: PropType
  /** Процент непрозрачности рядом с образцом цвета */
  alpha?: true
  min?: number
  max?: number
  /** Шаг значения на пиксель при перетаскивании числа */
  step?: number
  /** Сколько знаков после запятой показывать */
  digits?: number
  unit?: string
  /** Скорость: положение считается по накопленной фазе. */
  rate?: true
  /** Множитель при показе: у масштаба 1 → 100% */
  mul?: number
  def: Value | ((p: Project) => Value)
  /** Пространственное свойство: позиция, точка цели */
  spatial?: boolean
  /** vec3 всегда с двумя числами: у плоскости нет глубины */
  dims?: 2
  /** Подписи чисел, если это не X, Y, Z */
  letters?: string
  /** Параметр эффекта: какого */
  fx?: { id: string; type: string; name: string }
  /** Пункты списка у select */
  options?: EffectParam['options']
  /** Подзаголовок в карточке эффекта */
  group?: string
  closed?: boolean
  /** Показывать, только если */
  when?: EffectParam['when']
  strictWhen?: EffectParam['strictWhen']
  /** Редкое: на таймлайне строка только при ключах, в инспекторе своё место */
  rare?: boolean
  /** Число маски: какой */
  mask?: string
  /** Тянуть по октавам: частоты */
  log?: true
  /** Не анимируется: секундомера и строки на таймлайне нет */
  fixed?: true
  /** Список с ключами: дискретный выбор по последнему ключу. */
  keyed?: true
}

const center = (p: Project): Vec3 => [p.width / 2, p.height / 2, 0]

const PROXIMITY: PropDef[] = ([
  { path: 'prox.progress', label: 'Ход волны', type: 'percent', def: 0 },
  { path: 'prox.angle', label: 'Направление', type: 'angle', step: 1, def: 0 },
  { path: 'prox.center', label: 'Центр', type: 'vec3', dims: 2, step: 1, def: center },
  { path: 'prox.radius', label: 'Радиус', type: 'number', step: 1, min: 1, max: 20000, unit: ' px', def: (p: Project) => Math.round(Math.min(p.width, p.height) * .32) },
  { path: 'prox.soft', label: 'Мягкость', type: 'percent', def: 1 },
  { path: 'prox.amount', label: 'Сила', type: 'percent', def: 1 },
  { path: 'prox.scale', label: 'Масштаб', type: 'percent', max: 10, def: 1.4 },
  { path: 'prox.shift', label: 'Сдвиг', type: 'vec3', step: 1, def: [0, -60, 0] },
  { path: 'prox.turn', label: 'Поворот', type: 'vec3', step: .5, unit: '°', def: [0, 0, 45] },
  { path: 'prox.opacity', label: 'Непрозрачность', type: 'percent', def: .25 },
  { path: 'prox.tint', label: 'Цвет', type: 'color', alpha: true, def: [1, .45, .12, 1] },
  { path: 'prox.glow', label: 'Свечение', type: 'percent', max: 5, def: .8 },
  { path: 'prox.blur', label: 'Размытие', type: 'number', step: .25, min: 0, max: 500, def: 16 },
  { path: 'prox.pixels', label: 'Пикселизация', type: 'number', step: 1, min: 0, max: 500, def: 24 },
] satisfies Omit<PropDef, 'section'>[]).map(d => ({ section: 'Влияние', rare: true, digits: 1,
  ...(d.type === 'percent' ? { min: 0, max: 1, step: .005, digits: 0 } : {}), ...d }))

const MORPH: PropDef[] = [
  { path: 'morphProgress', label: 'Превращение', def: 0 },
  { path: 'morphForce', label: 'Искажение', def: 0.65 },
  { path: 'morphStart', label: 'Замах', def: 0.45 },
  { path: 'morphEnd', label: 'Отдача', def: 0.55 },
  { path: 'morphArc', label: 'Дуга', def: 0, min: -1 },
  { path: 'morphLight', label: 'Блик', def: 0.35 },
].map(d => ({ section: 'Трансформ', type: 'percent', step: 0.005, digits: 0, min: 0, max: 1, rare: true, ...d }))

const TRANSFORM: PropDef[] = [
  { path: 'anchor', label: 'Опорная точка', section: 'Трансформ', type: 'vec3', dims: 2, step: 1, digits: 1, def: [0, 0, 0] },
  { path: 'position', label: 'Позиция', section: 'Трансформ', type: 'vec3', step: 1, digits: 1, def: center, spatial: true },
  { path: 'scale', label: 'Масштаб', section: 'Трансформ', type: 'vec3', dims: 2, step: 0.01, digits: 1, mul: 100, unit: '%', def: [1, 1, 1] },
  { path: 'rotation', label: 'Поворот', section: 'Трансформ', type: 'vec3', step: 0.5, digits: 1, unit: '°', def: [0, 0, 0] },
  { path: 'opacity', label: 'Непрозрачность', section: 'Трансформ', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  { path: 'pathProgress', label: 'Путь', section: 'Трансформ', type: 'percent', step: 0.005, digits: 1, def: 0, rare: true },
  { path: 'followNose', label: 'Нос смотрит', section: 'Трансформ', type: 'angle', step: 0.5, digits: 1, unit: '°', def: 0, rare: true },
  { path: 'followGap', label: 'Интервал', section: 'Трансформ', type: 'percent', min: 0, step: 0.005, digits: 1, def: 0.15, rare: true },
  { path: 'followDelay', label: 'Интервал', section: 'Трансформ', type: 'number', min: 0, step: 0.01, digits: 2, unit: 'с', def: 0.3, rare: true },
]

/** У корректирующего слоя трансформа нет: только непрозрачность, своим разделом. */
const ADJUST: PropDef[] = TRANSFORM.filter((d) => d.path === 'opacity').map((d) => ({ ...d, section: 'Наложение' }))

const cropDef = (path: string, label: string): PropDef => ({ path, label, section: 'Трансформ', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, rare: true })

/** Обрезка: доля нарисованной картинки слоя с каждой стороны. */
const CROP: PropDef[] = [cropDef('cropTop', 'Обрезка сверху'), cropDef('cropRight', 'Обрезка справа'), cropDef('cropBottom', 'Обрезка снизу'), cropDef('cropLeft', 'Обрезка слева')]

const BEND: PropDef[] = [
  { path: 'bend', label: 'Изгиб', section: 'Трансформ', type: 'vec3', dims: 2, letters: 'ГВ', unit: '°', min: -720, max: 720, step: 0.5, digits: 1, def: [0, 0, 0], rare: true },
]

const VOLUME: PropDef = { path: 'volume', label: 'Громкость', section: 'Звук', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 }
/** Панорама: −100% — только левый канал, 100% — только правый */
const PAN: PropDef = { path: 'pan', label: 'Панорама', section: 'Звук', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0 }

const trimDefs = (section: SectionName): PropDef[] => [
  { path: 'strokeStart', label: 'Начало обводки', section, type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, rare: true },
  { path: 'strokeEnd', label: 'Конец обводки', section, type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 1, rare: true },
  { path: 'strokeOffset', label: 'Сдвиг обводки', section, type: 'percent', step: 0.005, digits: 1, def: 0, rare: true },
]

export const WORD_DEFS: PropDef[] = [
  { path: 'wordHighlight', label: 'Выделять слово', type: 'toggle', def: 1 },
  { path: 'wordBackground', label: 'Подложка', type: 'toggle', def: 1 },
  { path: 'wordBackgroundColor', label: 'Цвет плашки', type: 'color', alpha: true, def: [0.44, 0.2, 1, 1] },
  { path: 'wordRadius', label: 'Скругление', type: 'number', min: 0, max: 1, step: 0.01, digits: 2, unit: ' em', def: 0.16 },
  { path: 'wordPadX', label: 'Отступ X', type: 'number', min: 0, max: 1, step: 0.01, digits: 2, unit: ' em', def: 0.12 },
  { path: 'wordPadY', label: 'Отступ Y', type: 'number', min: 0, max: 1, step: 0.01, digits: 2, unit: ' em', def: 0.08 },
  { path: 'wordColorOn', label: 'Цвет слова', type: 'toggle', def: 0 },
  { path: 'wordColor', label: 'Цвет', type: 'color', alpha: true, def: [1, 1, 0.25, 1] },
  { path: 'wordScale', label: 'Увеличение', type: 'percent', min: 1, max: 1.4, step: 0.01, digits: 0, def: 1 },
  { path: 'wordPast', label: 'Уже сказанные', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 1 },
  { path: 'wordFuture', label: 'Ещё не сказанные', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 1 },
  { path: 'wordTransition', label: 'Переход', type: 'select', keyed: true, options: [{ value: 0, label: 'Сразу' }, { value: 1, label: 'Плавно' }, { value: 2, label: 'Едет' }], def: 0 },
].map(d => ({ ...d, section: 'Текст', rare: true }) as PropDef)

const TEXT: PropDef[] = [
  { path: 'count', label: 'Число', section: 'Текст', type: 'number', step: 1, digits: 2, def: 0, rare: true },
  { path: 'countTick', label: 'Время смены', section: 'Текст', type: 'number', min: 0.08, max: 2, step: 0.01, digits: 2, unit: ' с', def: 0.45, rare: true },
  { path: 'countBounce', label: 'Отскок', section: 'Текст', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 0, rare: true },
  { path: 'countStagger', label: 'Волна', section: 'Текст', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 0, rare: true },
  { path: 'countBlur', label: 'Смаз', section: 'Текст', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 0.65, rare: true },
  { path: 'countFade', label: 'Растушёвка', section: 'Текст', type: 'percent', min: 0, max: 0.5, step: 0.01, digits: 0, def: 0.18, rare: true },
  { path: 'countNeighbors', label: 'Видно соседних', section: 'Текст', type: 'number', min: 0, max: 2, step: 1, digits: 0, def: 1, rare: true },
  { path: 'countDepth', label: 'Глубина', section: 'Текст', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 0.7, rare: true },
  { path: 'countPerspective', label: 'Перспектива', section: 'Текст', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 0.65, rare: true },
  { path: 'countFaceColor', label: 'Цвет плашки', section: 'Текст', type: 'color', def: [0.08, 0.1, 0.15, 1], rare: true },
  { path: 'countFaceRadius', label: 'Скругление', section: 'Текст', type: 'percent', min: 0, max: 0.5, step: 0.01, digits: 0, def: 0.12, rare: true },
  { path: 'tpPath', label: 'Контур текста', section: 'Текст', type: 'path', def: [], rare: true },
  ...([
    { path: 'tpBend', label: 'Изгиб', type: 'angle', min: -360, max: 360, step: 0.5, digits: 1, def: 120 },
    { path: 'tpRadius', label: 'Радиус', type: 'number', min: 1, max: 20000, step: 1, digits: 1, def: 180 },
    { path: 'tpStart', label: 'Начало', type: 'angle', step: 0.5, digits: 1, def: 0 },
    { path: 'tpTilt', label: 'Наклон', type: 'angle', min: -85, max: 85, step: 0.5, digits: 1, def: 20 },
    { path: 'tpRotation', label: 'Поворот кольца', type: 'angle', step: 0.5, digits: 1, def: 0 },
    { path: 'tpSpin', label: 'Скорость вращения', type: 'number', min: -720, max: 720, step: 0.5, digits: 1, unit: '°/с', rate: true, def: 30 },
    { path: 'tpBackOpacity', label: 'Прозрачность сзади', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 0.35 },
    { path: 'tpHeight', label: 'Высота', type: 'number', min: -4000, max: 4000, step: 0.5, digits: 1, def: 40 },
    { path: 'tpWavelength', label: 'Длина волны', type: 'number', min: 1, max: 20000, step: 1, digits: 1, def: 400 },
    { path: 'tpSpeed', label: 'Бег волны', type: 'number', min: -20, max: 20, step: 0.01, digits: 2, unit: ' /с', rate: true, def: 0 },
    { path: 'tpOffset', label: 'Отступ от линии', type: 'number', step: 0.5, digits: 1, def: 0 },
    { path: 'tpTwist', label: 'Наклон букв', type: 'angle', min: -180, max: 180, step: 0.5, digits: 1, def: 0 },
    { path: 'tpShift', label: 'Сдвиг по линии', type: 'number', step: 1, digits: 1, def: 0 },
    { path: 'tpLength', label: 'Длина дуги', type: 'number', min: 1, max: 20000, step: 1, digits: 1, def: 800 },
  ] as PropDef[]).map(d => ({ ...d, section: 'Текст' as const, rare: true })),
  ...WORD_DEFS,
  { path: 'accentSize', label: 'Размер подписи', section: 'Текст', type: 'percent', min: 0.1, max: 2, step: 0.01, digits: 0, def: 0.88, rare: true },
  { path: 'accentOverlap', label: 'Нахлёст', section: 'Текст', type: 'percent', min: -1, max: 0.8, step: 0.01, digits: 0, def: 0.16, rare: true },
  { path: 'accentGap', label: 'Просвет', section: 'Текст', type: 'percent', min: 0, max: 0.3, step: 0.005, digits: 1, def: 0.035, rare: true },
  { path: 'accentColor', label: 'Цвет подписи', section: 'Текст', type: 'color', alpha: true, def: [1, 0.86, 0.39, 1], rare: true },
  ...trimDefs('Текст'),
  { path: 'fontSize', label: 'Размер', section: 'Текст', type: 'number', min: 1, max: 4000, step: 1, digits: 1, def: 220 },
  { path: 'textColor', label: 'Заливка', section: 'Текст', type: 'color', alpha: true, def: [1, 1, 1, 1] },
  { path: 'letterSpacing', label: 'Межбуквенный', section: 'Текст', type: 'number', min: -500, max: 2000, step: 0.5, digits: 1, def: 0 },
  { path: 'lineHeight', label: 'Межстрочный', section: 'Текст', type: 'number', min: 0.1, max: 8, step: 0.01, digits: 2, def: 0.95 },
  { path: 'strokeWidth', label: 'Обводка', section: 'Текст', type: 'number', min: 0, max: 500, step: 0.5, digits: 1, def: 0 },
  { path: 'strokeColor', label: 'Цвет обводки', section: 'Текст', type: 'color', alpha: true, def: [0, 0, 0, 1] },
]

const SHAPE: PropDef[] = [
  ...trimDefs('Фигура'),
  { path: 'size', label: 'Размер', section: 'Фигура', type: 'vec3', dims: 2, letters: 'ШВ', min: 0, step: 1, digits: 1, def: [540, 320, 0] },
  { path: 'radius', label: 'Скругление', section: 'Фигура', type: 'number', min: 0, step: 1, digits: 1, def: 32 },
  { path: 'fill', label: 'Заливка', section: 'Фигура', type: 'color', alpha: true, def: [1, 1, 1, 1] },
  { path: 'strokeWidth', label: 'Обводка', section: 'Фигура', type: 'number', min: 0, max: 2000, step: 0.5, digits: 1, def: 0 },
  { path: 'stroke', label: 'Цвет обводки', section: 'Фигура', type: 'color', alpha: true, def: [0, 0, 0, 1] },
]

/**
 * Линия. Прорисовка — те же адреса, что у обводки фигуры и текста: общее выделение правит их вместе.
 * Толщина в начале и в конце — доли толщины, между ними ровный переход по длине; сужение к концам сводит оба конца в точку.
 * Размер наконечника — в долях толщины, сам вид наконечника — поле слоя. Волна — свёрнутая группа.
 * Сужение, сдвиг и волна редкие: на таймлайне строка появляется только с ключами, в инспекторе у них свои места.
 */
const LINE: PropDef[] = [
  { path: 'dashLength', label: 'Длина штриха', section: 'Линия', type: 'number', min: 0, step: 0.5, digits: 1, def: 0, rare: true },
  { path: 'dashGap', label: 'Пробел', section: 'Линия', type: 'number', min: 0, step: 0.5, digits: 1, def: 12, rare: true },
  { path: 'linePath', label: 'Контур линии', section: 'Линия', type: 'path', def: [], rare: true },
  { path: 'lineDepth', label: 'Глубина точек', section: 'Линия', type: 'path', def: [], rare: true },
  { path: 'strokeWidth', label: 'Толщина', section: 'Линия', type: 'number', min: 0, max: 2000, step: 0.5, digits: 1, def: 16 },
  { path: 'widthStart', label: 'Толщина в начале', section: 'Линия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, rare: true },
  { path: 'widthEnd', label: 'Толщина в конце', section: 'Линия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, rare: true },
  { path: 'widthTaper', label: 'Сужение к концам', section: 'Линия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, rare: true },
  { path: 'stroke', label: 'Цвет', section: 'Линия', type: 'color', alpha: true, def: [1, 1, 1, 1] },
  { path: 'fill', label: 'Заливка', section: 'Линия', type: 'color', alpha: true, def: [1, 1, 1, 1], rare: true },
  { path: 'headStartSize', label: 'Наконечник в начале', section: 'Линия', type: 'percent', min: 0, max: 6, step: 0.01, digits: 0, def: 1, rare: true },
  { path: 'headEndSize', label: 'Наконечник в конце', section: 'Линия', type: 'percent', min: 0, max: 6, step: 0.01, digits: 0, def: 1, rare: true },
  { path: 'strokeStart', label: 'Начало', section: 'Линия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0 },
  { path: 'strokeEnd', label: 'Конец', section: 'Линия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 1 },
  { path: 'strokeOffset', label: 'Сдвиг', section: 'Линия', type: 'percent', step: 0.005, digits: 1, def: 0, rare: true },
  { path: 'waveAmp', label: 'Размах', section: 'Линия', group: 'Волна', type: 'number', min: 0, max: 4000, step: 0.5, digits: 1, def: 0, rare: true },
  { path: 'waveLength', label: 'Длина волны', section: 'Линия', group: 'Волна', type: 'number', min: 1, max: 20000, step: 1, digits: 1, def: 170, rare: true },
  { path: 'waveSpeed', label: 'Скорость', section: 'Линия', group: 'Волна', type: 'number', min: -50, max: 50, step: 0.01, digits: 2, unit: ' /с', def: 0, rare: true },
  { path: 'waveEase', label: 'Плавность к концам', section: 'Линия', group: 'Волна', type: 'percent', min: 0, max: 0.5, step: 0.005, digits: 0, def: 0.25, rare: true },
]

/** Расстояние камеры, 50 мм: слой в Z = 0 и с масштабом 100% виден пиксель в пиксель при любом размере проекта. */
export const cameraZoom = (p: { width: number; height: number }) => (50 / 36) * Math.max(p.width, p.height)

const LIGHT: PropDef[] = [
  { path: 'lightColor', label: 'Цвет', section: 'Свет', type: 'color', def: [1, 1, 1, 1] },
  { path: 'intensity', label: 'Интенсивность', section: 'Свет', type: 'percent', min: 0, max: 10, step: 0.005, digits: 0, def: 1 },
  { path: 'position', label: 'Позиция', section: 'Свет', type: 'vec3', step: 1, digits: 1, def: (p) => [p.width * 0.35, p.height * 0.35, -cameraZoom(p) * 0.5], spatial: true },
  { path: 'target', label: 'Точка цели', section: 'Свет', type: 'vec3', step: 1, digits: 1, def: center, spatial: true },
  { path: 'coneAngle', label: 'Угол конуса', section: 'Свет', type: 'angle', min: 1, max: 170, step: 0.5, digits: 1, def: 60 },
  { path: 'coneSoft', label: 'Мягкость конуса', section: 'Свет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
  { path: 'shadowSoft', label: 'Мягкость тени', section: 'Свет', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 12 },
  { path: 'shadowDensity', label: 'Плотность тени', section: 'Свет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7 },
]

/** Фокус камеры. «На что» — номер объекта в `aims` (0 — расстояние): значения ключей дискретны, переезд считает `lib/cameraFocus`. */
const FOCUS: PropDef[] = [
  { path: 'focus.target', label: 'На что', section: 'Фокус', type: 'select', keyed: true, options: [], def: 0 },
  { path: 'focus.distance', label: 'Расстояние', section: 'Фокус', type: 'number', step: 1, digits: 0, def: 0 },
  { path: 'focus.blur', label: 'Размытие', section: 'Фокус', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.45 },
  { path: 'focus.zone', label: 'Зона резкости', section: 'Фокус', type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0.08 },
  { path: 'focus.bokeh', label: 'Блики', section: 'Фокус', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
  { path: 'focus.near', label: 'Ближе сильнее', section: 'Фокус', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0 },
  { path: 'focus.chroma', label: 'Цветная кайма', section: 'Фокус', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
]

/** 3D-модель: анимация файла, поворот на месте, окружение и пол. «Поворот на месте» — вокруг своей вертикали, внутри наклона слоя. */
const MODEL: PropDef[] = [
  { path: 'turn', label: 'Поворот на месте', section: 'Модель', type: 'angle', step: 0.5, digits: 1, def: 0 },
  { path: 'animSpeed', label: 'Скорость анимации', section: 'Модель', type: 'number', min: 0, max: 10, step: 0.01, digits: 2, unit: '×', rate: true, def: 1 },
  { path: 'animStart', label: 'Начать с', section: 'Модель', type: 'number', min: 0, step: 0.01, digits: 2, unit: ' с', def: 0 },
  { path: 'envLight', label: 'Сила окружения', section: 'Модель', type: 'percent', min: 0, max: 4, step: 0.005, digits: 0, def: 1 },
  { path: 'envTurn', label: 'Поворот окружения', section: 'Модель', type: 'angle', step: 0.5, digits: 0, def: 0 },
  { path: 'floorDensity', label: 'Плотность тени', section: 'Модель', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.75 },
  { path: 'floorSoft', label: 'Мягкость тени', section: 'Модель', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4 },
  { path: 'floorLift', label: 'Подъём над полом', section: 'Модель', type: 'percent', min: 0, max: 2, step: 0.002, digits: 0, def: 0 },
]

const DEFS: Record<Clip['kind'], PropDef[]> = {
  video: [...MORPH, ...TRANSFORM, ...CROP, ...BEND, ...DEPTH_DEFS, VOLUME, PAN],
  image: [...MORPH, ...TRANSFORM, ...CROP, ...BEND, ...DEPTH_DEFS],
  text: [...MORPH, ...TEXT, ...TRANSFORM, ...CROP, ...BEND, ...DEPTH_DEFS],
  audio: [VOLUME, PAN],
  shape: [...MORPH, ...SHAPE, ...TRANSFORM, ...CROP, ...BEND, ...DEPTH_DEFS],
  line: [...LINE, ...TRANSFORM, ...CROP, ...BEND, ...DEPTH_DEFS],
  group: [...TRANSFORM, ...PROXIMITY, ...WORD_DEFS, ...DEPTH_DEFS],
  light: LIGHT,
  adjust: ADJUST,
  null: TRANSFORM.filter((d) => d.path !== 'opacity'),
  mask: TRANSFORM,
  focus: FOCUS,
  model: [...TRANSFORM, ...MODEL, ...DEPTH_DEFS],
}

export const SECTIONS_OPEN: Record<SectionName, boolean> = { Текст: false, Фигура: true, Линия: true, Свет: true, Наложение: true, Трансформ: true, Маски: true, Эффекты: true, Звук: true, Раскладка: true, Карусель: true, Глубина: true, Фокус: true, Модель: true, Влияние: true }

export const defsOfKind = (kind: Clip['kind']) => DEFS[kind]

function paintDef(path: string, kind?: Clip['kind']): PropDef | undefined {
  const m = /^paint:(fill|stroke)(?::([\w-]+))?\.(color|pos|angle|center|scale)$/.exec(path)
  if (!m || (!!m[2] !== ['color', 'pos'].includes(m[3]))) return
  const section = kind === 'text' ? 'Текст' : kind === 'line' ? 'Линия' : 'Фигура', label = m[1] === 'fill' ? 'Заливка' : kind === 'line' ? 'Цвет' : 'Обводка'
  const fields: Record<string, Partial<PropDef>> = {
    color: { label: `${label} · Цвет точки`, type: 'color', alpha: true, def: [1, 1, 1, 1] },
    pos: { label: `${label} · Позиция точки`, type: 'percent', min: 0, max: 1, def: 0 },
    angle: { label: `${label} · Угол`, type: 'angle', step: 0.5, def: 0 },
    center: { label: `${label} · Центр`, type: 'vec3', dims: 2, mul: 100, unit: '%', step: 0.005, def: [0.5, 0.5, 0] },
    scale: { label: `${label} · Масштаб`, type: 'percent', min: 0.001, step: 0.005, def: 1 },
  }
  return { path, section, rare: true, step: 0.005, digits: 1, ...fields[m[3]] } as PropDef
}

export function paintDefs(c: PaintClip): PropDef[] {
  const kind = isPathShape(c) ? 'shape' : c.kind
  return (['fill', 'stroke'] as const).flatMap(side => {
    const p = paintOf(c, side)
    return p?.stops.length ? [...['angle', 'center', 'scale'].map(k => paintDef(paintPath(side, k), kind)!),
      ...p.stops.flatMap(s => ['color', 'pos'].map(k => paintDef(paintPath(side, k, s.id), kind)!))] : []
  })
}

// ---------------- параметры эффектов ----------------

/** Адрес параметра эффекта: работает как обычное свойство. Тип в адресе: описание находится без клипа. */
export const fxPath = (type: string, id: string, key: string) => `fx:${type}:${id}.${key}`

const proximityMix: EffectParam = { key: 'proxMix', label: 'Доля эффекта', type: 'percent', def: 1, min: 0, max: 1, digits: 0 }
export const proximityMixPath = (e: Effect) => fxPath(e.type, e.id, proximityMix.key)

const fxDefs = new Map<string, PropDef | null>()

function fxDef(path: string): PropDef | undefined {
  let d = fxDefs.get(path)
  if (d === undefined) {
    const m = /^fx:([^:]+):([^.]+)\.(.+)$/.exec(path)
    const def = m && fxInfo(m[1])
    const param = m?.[3] === proximityMix.key ? proximityMix : def?.params.find((p) => p.key === m![3])
    // Без шага поле берёт 1: у процентов это сразу 100 процентных пунктов на пиксель.
    const step = param?.step ?? (param?.type === 'percent' ? 0.005 : undefined)
    d = def && param ? { path, label: param.label, section: def.audio ? 'Звук' : 'Эффекты', type: param.type, alpha: param.alpha, min: param.min, max: param.max, step, digits: param.digits, unit: param.unit, def: param.def, fx: { id: m![2], type: m![1], name: def.name }, options: param.options, group: param.group, closed: param.closed, when: param.when, strictWhen: param.strictWhen, log: param.log, fixed: param.fixed } : null
    fxDefs.set(path, d)
  }
  return d ?? undefined
}

/** Описания параметров одного эффекта слоя. */
export function effectDefs(type: string, id: string, proximity = false): PropDef[] {
  const params = fxInfo(type)?.params ?? []
  return (proximity ? [proximityMix, ...params] : params).map((p) => fxDef(fxPath(type, id, p.key))!)
}

/** Значения для условий показа: не по кадру, у анимированного — наибольшее из ключей. */
export function shownFxValues(c: Clip, e: Effect): FxValues {
  const values: Record<string, unknown> = {}
  for (const d of effectDefs(e.type, e.id)) {
    const p = c.props[d.path]
    if (!p) continue
    const key = d.path.slice(d.path.lastIndexOf('.') + 1)
    values[key] = typeof p.v === 'number' && p.keys.length ? Math.max(...p.keys.map((k) => k.v as number)) : p.v
  }
  return values as FxValues
}

/**
 * Параметры эффекта, которые сейчас показываются. Условия смотрят не на кадр, а на всё сразу: у анимированного берётся
 * наибольшее из ключей, поэтому строки не прыгают при перемотке. Параметр с ключами виден всегда, кроме strictWhen:
 * там он принадлежит другому режиму, в который можно вернуться, чтобы править ключи.
 */
export function shownFxDefs(c: Clip, e: Effect, proximity = false): PropDef[] {
  const defs = effectDefs(e.type, e.id, proximity), values = shownFxValues(c, e)
  return defs.filter((d) => !linkedFxShape(c, d.path) && (!d.when || d.when(values as FxValues) || (!d.strictWhen && isDynamic(c.props[d.path]))))
}

/** Свои ключи формы сохраняются, но не правятся, пока форма взята у другого эффекта. */
export function linkedFxShape(c: Clip, path: string) {
  path = parentPath(path)
  if (!path.startsWith('fx:')) return false
  const d = fxDef(path)
  return !!d?.fx && VIGNETTE_SHAPE.includes(path.slice(path.lastIndexOf('.') + 1)) && !!c.effects.find((e) => e.id === d.fx!.id)?.vignetteFrom
}

// ---------------- числа масок ----------------

/** Адрес числа маски. Описание одно на все виды масок: какие числа есть у вида, решает MASK_KEYS. */
export const maskPath = (id: string, key: string) => `mask:${id}.${key}`

type MaskParam = Omit<PropDef, 'path' | 'section' | 'mask'> & { key: string }

const MASK_PARAMS: MaskParam[] = [
  { key: 'progress', label: 'Прорисовано', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 1 },
  { key: 'width', label: 'Толщина', type: 'number', min: 0, step: 1, digits: 1, def: 80 },
  { key: 'amount', label: 'Сила движения', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.65 },
  { key: 'fusion', label: 'Слияние', type: 'number', min: 0, max: 200, step: 0.5, digits: 1, def: 0 },
  { key: 'path', label: 'Контур', type: 'path', def: [] },
  // Маска по глубине: 0 — ближе всего, 1 — дальше всего; внутри всё, что ближе границы
  { key: 'split', label: 'Граница', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0.4 },
  { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0.06 },
  { key: 'center', label: 'Центр', type: 'vec3', dims: 2, step: 1, digits: 1, def: [0, 0, 0] },
  { key: 'size', label: 'Размер', type: 'vec3', dims: 2, letters: 'ШВ', min: 0, step: 1, digits: 1, def: [400, 400, 0] },
  { key: 'roundness', label: 'Скругление', type: 'number', min: 0, step: 1, digits: 1, def: 0 },
  { key: 'rotation', label: 'Поворот', type: 'angle', step: 0.5, digits: 1, def: 0 },
  // Предела сверху нет: широкая растушёвка — это градиентная маска, она может быть больше слоя
  { key: 'feather', label: 'Растушёвка', type: 'number', min: 0, step: 1, digits: 1, def: 0 },
  { key: 'expand', label: 'Расширение', type: 'number', step: 0.5, digits: 1, def: 0 },
  { key: 'opacity', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
]

/** Какие числа у какого вида маски, в порядке показа. */
export const MASK_KEYS: Record<MaskKind, string[]> = {
  rect: ['center', 'size', 'roundness', 'rotation', 'feather', 'expand', 'opacity'],
  ellipse: ['center', 'size', 'rotation', 'feather', 'expand', 'opacity'],
  linear: ['center', 'rotation', 'feather', 'expand', 'opacity'],
  path: ['path', 'feather', 'expand', 'opacity'],
  draw: ['path', 'width', 'progress', 'amount', 'feather', 'opacity'],
  brush: ['fusion', 'feather', 'expand', 'opacity'],
  depth: ['split', 'soft', 'feather', 'expand', 'opacity'],
}

const maskDefCache = new Map<string, PropDef | null>()

function maskDef(path: string): PropDef | undefined {
  let d = maskDefCache.get(path)
  if (d === undefined) {
    const m = /^mask:([^.]+)\.(.+)$/.exec(path)
    const p = m && MASK_PARAMS.find((x) => x.key === m[2])
    if (p) {
      const { key: _k, ...rest } = p
      d = { ...rest, path, section: 'Маски', mask: m![1], rare: true }
    } else d = null
    maskDefCache.set(path, d)
  }
  return d ?? undefined
}

export const maskDefs = (m: LayerMask): PropDef[] => MASK_KEYS[m.kind].map((k) => maskDef(maskPath(m.id, k))!)

/** Все маски слоя: свои и эффектов. */
export const allMasks = (c: Clip): LayerMask[] => [...c.masks, ...c.effects.flatMap((e) => e.masks ?? [])]

/** Название для списков без разделов: «Тень · Мягкость». */
export const propTitle = (d: PropDef): string => axisOf(d.path) ? `${propTitle(propDef(parentPath(d.path))!)} · ${d.label}` : (d.path.startsWith('bh:') ? `${behaviorParam(d.path)?.name} · ${d.label}` : d.fx ? `${d.fx.name} · ${d.label}` : d.mask ? `Маска · ${d.label}` : d.label)

/** Описание свойства. У разных типов слоёв одно и то же свойство описано одинаково. */
export function propDef(path: string, kind?: Clip['kind']): PropDef | undefined {
  const axis = axisOf(path)
  if (axis) {
    const d = propDef(axis.path, kind)
    if (d?.type !== 'vec3') return
    return { ...d, path, label: (d.letters ?? 'XYZ')[axis.axis] ?? 'Z', type: d.unit === '°' ? 'angle' : d.mul === 100 ? 'percent' : 'number', spatial: false,
      def: p => (defValue(d, p) as number[])[axis.axis] }
  }
  if (path.startsWith('paint:')) return paintDef(path, kind)
  if (path.startsWith('lay.')) return layoutDef(path)
  if (path.startsWith('car.')) return carDef(path)
  if (path.startsWith('bh:')) {
    const p = behaviorParam(path)
    return p ? { ...p, path, section: 'Трансформ', rare: true, digits: 2 } : undefined
  }
  if (path.startsWith('fx:')) return fxDef(path)
  if (path.startsWith('mask:')) return maskDef(path)
  if (kind) return DEFS[kind].find((d) => d.path === path)
  for (const k of Object.keys(DEFS) as Clip['kind'][]) {
    const d = DEFS[k].find((x) => x.path === path)
    if (d) return d
  }
  return undefined
}

export const defValue = (d: PropDef, p: Project): Value => (typeof d.def === 'function' ? d.def(p) : d.def)

/** Какие свойства есть у какого типа света. */
const LIGHT_PATHS: Record<LightClip['lightType'], string[]> = {
  ambient: ['lightColor', 'intensity'],
  directional: ['lightColor', 'intensity', 'position', 'target', 'shadowSoft', 'shadowDensity'],
  point: ['lightColor', 'intensity', 'position', 'shadowSoft', 'shadowDensity'],
  spot: ['lightColor', 'intensity', 'position', 'target', 'coneAngle', 'coneSoft', 'shadowSoft', 'shadowDensity'],
}

/** Свойство видно у этого слоя: у света — по его настройкам. */
export function defVisible(d: PropDef, c: Clip) {
  if (d.path.startsWith('prox.')) {
    if (c.kind !== 'group' || !c.proximity) return false
    const key = d.path.slice(5)
    if (key === 'progress') return c.proximity.mode !== 'layer'
    if (key === 'angle') return c.proximity.mode === 'wave'
    if (key === 'center') return c.proximity.mode === 'circle'
    return ['amount', 'radius', 'soft'].includes(key) || c.proximity.changes.some(k => k === key)
  }
  if (d.path.startsWith('accent')) return c.kind === 'text' && !!c.accent && !c.counter && c.textPath === 'none'
  if (d.path.startsWith('morph')) return !!c.morph
  if (d.path.startsWith('count')) return c.kind === 'text' && !!c.counter
  if (d.path.startsWith('tp')) {
    if (c.kind !== 'text' || !c.textPath || c.textPath === 'none') return false
    if (d.path === 'tpShift' || d.path === 'tpOffset') return true
    if (d.path === 'tpPath') return c.textPath === 'own'
    if (d.path === 'tpTwist') return c.textPath === 'layer'
    if (d.path === 'tpBend' || d.path === 'tpLength') return c.textPath === 'arc' && (d.path !== 'tpLength' || c.pathFit)
    if (['tpTilt', 'tpRotation', 'tpSpin', 'tpBackOpacity'].includes(d.path)) return c.textPath === 'ring' && (d.path !== 'tpBackOpacity' || c.ringBack === 'dim')
    if (d.path === 'tpRadius') return c.textPath === 'circle' || c.textPath === 'ring'
    if (d.path === 'tpStart') return c.textPath === 'circle'
    return c.textPath === 'wave'
  }
  if (d.path.startsWith('word') && (c.kind === 'text' ? !c.words : c.kind === 'group' && !c.subtitles)) return false
  if (c.kind === 'shape' && d.path === 'radius') return !c.geom || c.geom.kind === 'rect'
  if (c.kind === 'light') {
    if (!LIGHT_PATHS[c.lightType].includes(d.path)) return false
    return d.path.startsWith('shadow') ? c.castShadow : true
  }
  return true
}

/** Какие числа vec3 показаны. */
export const vecAxes = (d: PropDef): number[] => (d.dims === 2 ? [0, 1] : [0, 1, 2])

/** Слой с картинкой или группа: то, что двигают и вращают. Свет устроен иначе, у звука и корректирующего трансформа нет. */
export const isObject = (c: Clip) => c.kind !== 'audio' && c.kind !== 'light' && c.kind !== 'adjust' && c.kind !== 'focus'

/** Слой влияет на картинку кадра: у него есть режим наложения и эффекты. */
export const hasImage = (c: Clip) => c.kind !== 'audio' && c.kind !== 'light' && c.kind !== 'null' && c.kind !== 'focus'

/** Свойства, которые есть у этого слоя (в порядке показа). */
const baseClipDefs = (c: Clip) => [...DEFS[c.kind].filter((d) => defVisible(d, c)), ...carouselDefs(c), ...layoutDefs(c), ...(isPainted(c) ? paintDefs(c) : []), ...allMasks(c).flatMap(maskDefs), ...c.effects.flatMap((e) => effectDefs(e.type, e.id, e.proximity).filter((d) => !linkedFxShape(c, d.path)))]

export const clipDefs = (c: Clip): PropDef[] => {
  const defs = baseClipDefs(c).flatMap(d => [d, ...(c.props[d.path]?.split ? vecAxes(d).map(i => propDef(axisPath(d.path, i), c.kind)!) : [])])
  const shown = isPathShape(c) ? defs.map(d => d.section === 'Линия' ? { ...d, section: 'Фигура' as const, label: ({ linePath: 'Контур', stroke: 'Цвет обводки', strokeWidth: 'Обводка' } as Record<string, string>)[d.path] ?? d.label } : d) : defs
  return [...shown, ...defs.flatMap((d) => (c.props[d.path]?.behaviors ?? []).flatMap((b) =>
    Object.keys(c.props).filter((path) => path.startsWith(bhPath(b, ''))).map((path) => propDef(path)!).filter(Boolean)))]
}

/** Какие свойства открывает горячая клавиша. */
export function hotkeyPaths(code: 'KeyA' | 'KeyP' | 'KeyS' | 'KeyR' | 'KeyT', c: Clip): string[] {
  switch (code) {
    case 'KeyA':
      return c.kind === 'light' ? ['target'] : ['anchor']
    case 'KeyP':
      return ['position']
    case 'KeyS':
      return ['scale']
    case 'KeyR':
      return ['rotation']
    case 'KeyT':
      return c.kind === 'light' ? ['intensity'] : ['opacity']
  }
}

/** Свойства нового слоя: значения по умолчанию из реестра плюс заданные. */
export function makeProps(kind: Clip['kind'], project: Project, values: Record<string, Value> = {}): Record<string, Prop> {
  const props: Record<string, Prop> = {}
  for (const d of DEFS[kind]) {
    const v = values[d.path] ?? defValue(d, project)
    props[d.path] = { v: Array.isArray(v) ? ([...v] as Vec3 | Color) : v, keys: [] }
  }
  return props
}

// ---------------- показ значений ----------------

/** Как показывать значение этого свойства. */
export function displayOf(d: PropDef) {
  if (d.type === 'color') return { mul: 255, unit: '', digits: 0 }
  if (d.type === 'toggle') return { mul: 1, unit: '', digits: 0 }
  const mul = d.mul ?? (d.type === 'percent' ? 100 : 1)
  const unit = d.unit ?? (d.type === 'percent' ? '%' : d.type === 'angle' ? '°' : '')
  return { mul, unit, digits: d.digits ?? 1 }
}

/** Единица скорости для графика. */
export const speedUnit = (d: PropDef) => {
  const { unit } = displayOf(d)
  return unit ? `${unit}/с` : d.type === 'vec3' || (d.type === 'number' && d.path !== 'lineHeight') ? ' пкс/с' : '/с'
}

/** Число для людей: запятая как в русской записи, настоящий минус, лишние нули убраны. */
export function formatNumber(v: number, digits: number) {
  const r = v.toFixed(digits)
  const s = digits > 0 ? r.replace(/\.?0+$/, '') : r
  const n = s === '-0' ? '0' : s
  return n.replace('.', ',').replace('-', '−')
}

/** Ввод числа: запятая, минус любого вида, единицы измерения отбрасываются. null — не поняли. */
export function parseNumber(text: string): number | null {
  const s = text.trim().replace(/,/g, '.').replace(/[−–—]/g, '-').replace(/[%°\s]|px|пкс/gi, '')
  if (!s) return null
  const v = Number(s)
  return Number.isFinite(v) ? v : null
}

// ---------------- цвет ----------------

const to255 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)

export const colorToHex = (c: Color) => `#${[c[0], c[1], c[2]].map((v) => to255(v).toString(16).padStart(2, '0')).join('')}`

export function hexToColor(hex: string, alpha = 1): Color {
  const n = parseInt(hex.replace('#', ''), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha]
}

export const colorToCss = (c: Color) => `rgba(${to255(c[0])},${to255(c[1])},${to255(c[2])},${Math.min(1, Math.max(0, c[3]))})`
