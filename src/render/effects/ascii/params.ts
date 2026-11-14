/// Редкие настройки свёрнуты, числа и цвета — обычные свойства.
import type { EffectParam, FxValues } from '../types'
import { MOTION_PARAMS } from '../motion'
import { VIGNETTE_PARAMS } from '../vignette'
import { hasOutlines, isParticles, STYLES } from './styles'
import { PALETTES, rgb } from './palettes'

const tone = { group: 'Тон', closed: true }
const color = { group: 'Цвет', closed: true }
const over = { group: 'Поверх картинки', closed: true }
const symbols = { group: 'Символы', closed: true, when: (v: FxValues) => STYLES[Math.round(v.style)]?.kind === 'ramp' }
const tiles = { group: 'Плитки', closed: true, when: (v: Record<string, number>) => Math.round(v.style) === 10 }
const edges = { group: 'Контуры', closed: true, when: (v: Record<string, number>) => hasOutlines(v.style) }
const edgeValues = { ...edges, when: (v: Record<string, number>) => hasOutlines(v.style) && v.edges >= 0.5 }
const particles = { group: 'Частицы', when: (v: Record<string, number>) => isParticles(v.style) }
const particleMotion = { group: 'Движение частиц', when: particles.when }
const select = (labels: string[]) => labels.map((label, value) => ({ value, label }))
export const PARAMS: EffectParam[] = [
  { key: 'style', label: 'Стиль', type: 'select', def: 0, options: select(STYLES.map((s) => s.label)) },
  { key: 'mix', label: 'Сила', type: 'percent', min: 0, max: 1, digits: 0, def: 1 },
  { key: 'cols', label: 'Колонки', type: 'number', min: 20, max: 400, step: 1, digits: 0, def: 130, when: (v) => !isParticles(v.style) },
  { key: 'spacing', label: 'Расстояние', type: 'number', min: 0.4, max: 0.9, step: 0.005, digits: 2, def: 0.5, when: (v) => v.style < 4.5 },
  { key: 'variety', label: 'Разнообразие', type: 'percent', min: 0, max: 1, def: 0, ...symbols },
  { key: 'variant', label: 'Вариант', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 0, ...symbols, when: (v) => symbols.when(v) && v.variety > 0 },
  { key: 'font', label: 'Шрифт', type: 'select', def: 0, options: select(['Geist Mono', 'Системный']), group: 'Сетка', closed: true, when: (v) => v.style < 4.5 || Math.round(v.style) === 10 },
  { key: 'dither', label: 'Дизеринг', type: 'select', def: 0, options: select(['Байер 4', 'Байер 8', 'Шум']), when: (v) => Math.round(v.style) === 8 },
  { key: 'tileGap', label: 'Зазор', type: 'percent', min: 0, max: 1, def: 0.3, ...tiles },
  { key: 'tileSoft', label: 'Мягкие края', type: 'percent', min: 0, max: 1, def: 0.5, ...tiles },
  { key: 'tileInk', label: 'Цвет букв', type: 'select', def: 0, options: select(['Авто', 'Белый', 'Чёрный']), ...tiles },
  { key: 'tileAccent', label: 'Цветные буквы', type: 'percent', min: 0, max: 1, def: 1, ...tiles },
  { key: 'tileFlip', label: 'Обратные буквы', type: 'percent', min: 0, max: 1, def: 1, ...tiles },
  { key: 'pSize', label: 'Размер точек', type: 'percent', min: 0.25, max: 3, def: 1, ...particles },
  { key: 'pDisperse', label: 'Распад', type: 'percent', min: 0, max: 1, def: 0, ...particles },
  { key: 'pSplash', label: 'Количество вылетающих', type: 'percent', min: 0, max: 4, def: 1, ...particleMotion },
  { key: 'pAngle', label: 'Направление', type: 'angle', min: 0, max: 360, step: 1, digits: 0, def: 0, ...particleMotion },
  { key: 'pReach', label: 'Разлёт', type: 'percent', min: 0, max: 3, def: 1, ...particleMotion },
  { key: 'pSpeed', label: 'Скорость', type: 'percent', min: 0, max: 3, def: 1, rate: true, ...particleMotion },
  { key: 'pBehavior', label: 'Движение', type: 'select', def: 0, options: select(['Прямо', 'Ветер', 'Волны', 'Вихрь', 'Куски']), ...particleMotion },
  { key: 'pChunk', label: 'Размер кусков', type: 'percent', min: 0.01, max: 0.3, def: 0.08, ...particleMotion, when: (v) => isParticles(v.style) && Math.round(v.pBehavior) === 4 },
  { key: 'overlay', label: 'Поверх картинки', type: 'toggle', def: 0, ...over },
  { key: 'underlay', label: 'Видимость картинки', type: 'percent', min: 0, max: 1, def: 1, ...over, when: (v) => v.overlay >= 0.5 },
  { key: 'glyphOp', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, def: 0.7, ...over, when: (v) => v.overlay >= 0.5 },
  { key: 'glyphFade', label: 'Гаснуть в тенях', type: 'percent', min: 0, max: 1, def: 0, ...over, when: (v) => v.overlay >= 0.5 },
  { key: 'blend', label: 'Наложение', type: 'select', def: 0, options: select(['Обычный', 'Перекрытие', 'Мягкий свет', 'Экран', 'Умножение']), ...over, when: (v) => v.overlay >= 0.5 },
  { key: 'brightness', label: 'Яркость', type: 'number', min: -100, max: 100, step: 0.5, digits: 0, def: 0, ...tone },
  { key: 'contrast', label: 'Контраст', type: 'number', min: -100, max: 100, step: 0.5, digits: 0, def: 0, ...tone },
  { key: 'gamma', label: 'Гамма', type: 'number', min: 0.4, max: 2.5, step: 0.01, digits: 2, def: 1, ...tone },
  { key: 'cutoff', label: 'Скрыть тени', type: 'percent', min: 0, max: 0.6, def: 0.06, ...tone },
  { key: 'scatter', label: 'Неровность', type: 'percent', min: 0, max: 1, def: 0, ...tone },
  { key: 'autoLevels', label: 'Автоуровни', type: 'toggle', def: 1, ...tone },
  { key: 'invert', label: 'Инверсия', type: 'toggle', def: 0, ...tone },
  { key: 'colorMode', label: 'Окраска', type: 'select', def: 1, options: select(['Один цвет', 'Как на картинке', 'Палитра']), ...color },
  { key: 'mono', label: 'Цвет', type: 'color', def: [...rgb('F4F4F7'), 1], ...color, when: (v) => v.colorMode < 0.5 },
  { key: 'palette', label: 'Палитра', type: 'select', def: 0, options: select(PALETTES.map((p) => p.label)), ...color, when: (v) => v.colorMode > 1.5 },
  { key: 'boost', label: 'Насыщенность', type: 'percent', min: -0.5, max: 1, def: 0.25, ...color, when: (v) => v.colorMode >= 0.5 && v.colorMode < 1.5 },
  { key: 'bgMode', label: 'Фон', type: 'select', def: 0, options: select(['Тёмный', 'Чёрный', 'Бумага', 'Свой', 'Прозрачный']), ...color },
  { key: 'bgColor', label: 'Цвет фона', type: 'color', def: [...rgb('0D0D12'), 1], ...color, when: (v) => v.bgMode > 2.5 && v.bgMode < 3.5 },
  { key: 'edges', label: 'Контуры', type: 'toggle', def: 0, ...edges },
  { key: 'edgeStrength', label: 'Сила', type: 'percent', min: 0, max: 1, def: 0.55, ...edgeValues },
  { key: 'edgeSmooth', label: 'Сглаживание', type: 'percent', min: 0, max: 1, def: 0.4, ...edgeValues },
  ...VIGNETTE_PARAMS,
  ...MOTION_PARAMS.map(p => ({ ...p, when: (v: FxValues) => !isParticles(v.style) && (p.when?.(v) ?? true) })),
]
