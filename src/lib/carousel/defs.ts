/// Свойства карусели `car.*`: у каждой формы видны только свои числа.
import type { PropDef } from '../props'
import type { Carousel, CarouselEdge, CarouselForm, CarouselOrder, CarouselStart, CarouselSwipe, Clip } from '../types'

export const PATH_FORMS: CarouselForm[] = ['line', 'arc', 'circle', 'ring', 'helix', 'wave', 'inside', 'lens', 'sCurve', 'twist', 'custom']
export const isPathForm = (f: CarouselForm) => PATH_FORMS.includes(f)
/** Замкнутые пути: «По кругу» у них всегда */
export const CLOSED_FORMS: CarouselForm[] = ['circle', 'ring', 'twist']

export const CAR_EDGES: Record<CarouselEdge, string> = {
  none: 'Нет', trace: 'По пути', fade: 'Проявление', rise: 'Подъём', assemble: 'Сборка', pop: 'Пружина', turn: 'Разворот', depth: 'Из глубины', spin: 'Раскрутка',
  orbit: 'По кругу', wave: 'Волна', shutter: 'Жалюзи',
}
export const CAR_ORDERS: Record<CarouselOrder, string> = {
  start: 'С начала', end: 'С конца', down: 'Сверху вниз', up: 'Снизу вверх', main: 'От главной',
  forward: 'С первой строки', reverse: 'С последней строки', cw: 'По часовой', ccw: 'Против часовой',
}
export const CAR_STARTS: Record<CarouselStart, string> = { first: 'С первой', last: 'С последней', main: 'С главной' }
export function edgeOrder(car: Carousel, edge: 'enter' | 'exit'): CarouselOrder {
  const order = edge === 'enter' ? car.enterOrder : car.exitOrder
  const closed = CLOSED_FORMS.includes(car.form)
  if (order === 'cw' || order === 'ccw') return closed ? order : 'main'
  return closed && car[edge] === 'orbit' ? 'cw' : order ?? 'main'
}
export const CAR_SWIPES: Record<CarouselSwipe, string> = { side: 'Вбок', up: 'Вверх', diagonal: 'По диагонали' }

type CarDef = PropDef & { forms?: CarouselForm[]; motion?: Carousel['motion'] }
const S = 'Карусель' as const
const ROUND: CarouselForm[] = ['arc', 'circle', 'ring', 'helix', 'sphere', 'lens']

const DEFS: CarDef[] = [
  { path: 'car.cell', label: 'Размер карточки', section: S, type: 'vec3', dims: 2, letters: 'ШВ', min: 1, step: 1, digits: 0, def: [300, 400, 0] },
  { path: 'car.gap', label: 'Отступ', section: S, type: 'number', min: -2000, max: 4000, step: 1, digits: 1, def: 20, forms: PATH_FORMS },
  { path: 'car.dir', label: 'Направление', section: S, type: 'angle', step: 0.5, digits: 1, def: 0, forms: ['line', 'wave', 'sCurve'] },
  { path: 'car.radius', label: 'Радиус', section: S, type: 'number', min: 1, max: 40000, step: 1, digits: 0, def: 600, forms: ROUND },
  { path: 'car.rise', label: 'Высота витка', section: S, type: 'number', min: -20000, max: 20000, step: 1, digits: 0, def: 500, forms: ['helix'] },
  { path: 'car.amp', label: 'Высота', section: S, type: 'number', min: -4000, max: 4000, step: 1, digits: 0, def: 120, forms: ['wave', 'sCurve'] },
  { path: 'car.waveLen', label: 'Длина волны', section: S, type: 'number', min: 20, max: 40000, step: 1, digits: 0, def: 1600, forms: ['wave', 'sCurve'] },
  { path: 'car.coverage', label: 'Охват', section: S, type: 'angle', min: 10, max: 175, step: 0.5, digits: 1, def: 140, forms: ['inside'] },
  { path: 'car.taper', label: 'Сужение краёв', section: S, type: 'percent', min: 0, max: 0.9, step: 0.01, digits: 0, def: 0.45, forms: ['lens'] },
  { path: 'car.twists', label: 'Оборотов скрутки', section: S, type: 'number', min: -8, max: 8, step: 0.05, digits: 2, def: 0.5, forms: ['twist'] },
  { path: 'car.ribbonWidth', label: 'Ширина ленты', section: S, type: 'number', min: 1, max: 20000, step: 1, digits: 0, def: 400, forms: ['twist', 'helix'] },
  { path: 'car.settle', label: 'Успокоение', section: S, type: 'number', min: 0.05, max: 4, step: 0.05, digits: 2, unit: 'с', def: 0.5, forms: ['line', 'wave'] },
  { path: 'car.flex', label: 'Сила изгиба', section: S, type: 'number', min: 0, max: 2, step: 0.01, digits: 2, def: 0.6, forms: ['line', 'wave'] },
  { path: 'car.offset', label: 'Сдвиг', section: S, type: 'vec3', dims: 2, step: 1, digits: 1, def: [24, -18, 0], forms: ['stack'] },
  { path: 'car.fan', label: 'Веер', section: S, type: 'angle', min: -45, max: 45, step: 0.5, digits: 1, def: 3, forms: ['stack'] },
  { path: 'car.fanCurve', label: 'Изгиб к концу', section: S, type: 'percent', min: -1, max: 1, step: 0.01, digits: 0, def: 0, forms: ['stack'], group: 'Изгиб веера', closed: true },
  { path: 'car.fanPivot', label: 'Центр веера', section: S, type: 'vec3', dims: 2, min: -2, max: 2, mul: 100, unit: '%', step: 0.01, digits: 0, def: [0, 0, 0], forms: ['stack'], group: 'Изгиб веера', closed: true },
  { path: 'car.shrink', label: 'Уменьшение', section: S, type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 1, def: 0.3, forms: ['stack'] },
  { path: 'car.pos', label: 'Позиция', section: S, type: 'number', min: -100000, max: 100000, step: 0.01, digits: 2, def: 0 },
  { path: 'car.speed', label: 'Скорость', section: S, type: 'number', min: -20, max: 20, step: 0.01, digits: 2, unit: 'карт/с', def: 0.5, rate: true, motion: 'drive' },
  { path: 'car.stand', label: 'Пауза', section: S, type: 'number', min: 0, max: 30, step: 0.05, digits: 2, unit: 'с', def: 0.8, motion: 'steps' },
  { path: 'car.travel', label: 'Смена', section: S, type: 'number', min: 0.05, max: 30, step: 0.05, digits: 2, unit: 'с', def: 0.4, motion: 'steps' },
  { path: 'car.step', label: 'Карточек за шаг', section: S, type: 'number', min: 1, max: 100, step: 1, digits: 0, def: 1, motion: 'steps' },
  { path: 'car.direction', label: 'Направление шага', section: S, type: 'number', min: -1, max: 1, step: 2, digits: 0, def: 1, motion: 'steps' },
  { path: 'car.bounce', label: 'Перелёт', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, motion: 'steps' },
  { path: 'car.accel', label: 'Разгон', section: S, type: 'number', min: 0, max: 30, step: 0.1, digits: 2, unit: 'с', def: 0, motion: 'drive' },
  { path: 'car.brake', label: 'Торможение', section: S, type: 'number', min: 0, max: 30, step: 0.1, digits: 2, unit: 'с', def: 0, motion: 'drive' },
  // Задержка последней карточки в долях всей длительности.
  { path: 'car.inDur', label: 'Длительность', section: S, type: 'number', min: 0.05, max: 60, step: 0.05, digits: 2, unit: 'с', def: 0.8, group: 'Появление', closed: true },
  { path: 'car.outDur', label: 'Длительность', section: S, type: 'number', min: 0.05, max: 60, step: 0.05, digits: 2, unit: 'с', def: 0.8, group: 'Уход', closed: true },
  { path: 'car.inAmount', label: 'Размах', section: S, type: 'percent', min: 0, max: 1.5, step: 0.01, digits: 0, def: 1, group: 'Появление', closed: true },
  { path: 'car.outAmount', label: 'Размах', section: S, type: 'percent', min: 0, max: 1.5, step: 0.01, digits: 0, def: 1, group: 'Уход', closed: true },
  { path: 'car.stagger', label: 'Задержка', section: S, type: 'percent', min: 0, max: 0.95, step: 0.01, digits: 0, def: 0.5, group: 'Появление', closed: true },
  { path: 'car.outStagger', label: 'Задержка', section: S, type: 'percent', min: 0, max: 0.95, step: 0.01, digits: 0, def: 0.5, group: 'Уход', closed: true },
  { path: 'car.tilt', label: 'Наклон', section: S, type: 'angle', min: -89, max: 89, step: 0.5, digits: 1, def: 0, group: 'Вид' },
  { path: 'car.turn', label: 'Поворот', section: S, type: 'angle', step: 0.5, digits: 1, def: 0, group: 'Вид' },
  { path: 'car.mainStraight', label: 'Главная ровно', section: S, type: 'toggle', min: 0, max: 1, def: 0, group: 'Главная карточка', closed: true, forms: [...PATH_FORMS, 'stack'] },
  { path: 'car.mainRotation', label: 'Поворот главной', section: S, type: 'vec3', min: -3600, max: 3600, unit: '°', step: 0.5, digits: 1, def: [0, 0, 0], group: 'Главная карточка', closed: true, forms: [...PATH_FORMS, 'stack'] },
  { path: 'car.mainScale', label: 'Крупнее', section: S, type: 'percent', min: 0.2, max: 4, step: 0.005, digits: 1, def: 1, group: 'Главная карточка', closed: true, forms: PATH_FORMS },
  { path: 'car.mainNear', label: 'Ближе', section: S, type: 'number', min: -4000, max: 4000, step: 1, digits: 0, def: 0, group: 'Главная карточка', closed: true, forms: PATH_FORMS },
  { path: 'car.mainDim', label: 'Остальные темнее', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, group: 'Главная карточка' },
  { path: 'car.mainTilt', label: 'Наклон соседей', section: S, type: 'angle', min: -89, max: 89, step: 0.5, digits: 1, def: 0, group: 'Главная карточка', closed: true, forms: PATH_FORMS },
  // Края: по месту карточки в кадре, 0 — центр, 100% — край кадра. Значения по умолчанию сверены с Spiral Flux: тонкая кайма и свет у краёв
  { path: 'car.edgeZone', label: 'Откуда край', section: S, type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 0, def: 0.5, group: 'Края', rare: true },
  { path: 'car.edgeFlare', label: 'Вспышка', section: S, type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.45, group: 'Края', rare: true },
  { path: 'car.edgeSmear', label: 'Смаз', section: S, type: 'number', min: 0, max: 1500, step: 1, digits: 0, def: 90, group: 'Края', rare: true },
  { path: 'car.edgeFringe', label: 'Цветная кайма', section: S, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, group: 'Края', rare: true },
  { path: 'car.edgeBlur', label: 'Размытие', section: S, type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 3, group: 'Края', rare: true },
  { path: 'car.visible', label: 'Видно карточек', section: S, type: 'number', min: 0, max: 100, step: 0.5, digits: 1, def: 0, group: 'Главная карточка', closed: true, forms: [...PATH_FORMS, 'stack'] },
]

export const carDef = (path: string): PropDef | undefined => DEFS.find(d => d.path === path)
export const carDefault = (path: string) => carDef(path)?.def as number | number[]

/** Числа, которые нужны этой карусели: форма и режим движения. */
export function formDefs(car: Pick<Carousel, 'form' | 'motion'>): PropDef[] {
  return DEFS.filter(d => (!d.forms || d.forms.includes(car.form)) && (!d.motion || d.motion === car.motion))
}

/** Свойства слоя: у карусели — её числа. Все `car.*` нужны и при чтении проекта, чтобы ключи не пропали при смене формы. */
export function carouselDefs(c: Clip): PropDef[] {
  if (c.kind !== 'group' || !c.carousel) return []
  const shown = formDefs(c.carousel)
  return [...shown, ...DEFS.filter(d => !shown.includes(d) && c.props[d.path]?.keys.length).map(d => ({ ...d, rare: true }))]
}

/** Все свойства карусели: для чтения документа. */
export const allCarDefs = (): PropDef[] => DEFS
