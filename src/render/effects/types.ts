/// Эффект — один модуль: описание параметров и реализация шейдером. Инспектор, строки таймлайна, ключи строятся из описания сами.
/// Здесь нет Three.js: описания нужны и там, где рендера нет.
import type { Color } from '../../lib/types'

/** Разделы меню «Добавить эффект», в порядке показа. */
export const EFFECT_CATEGORIES = ['Размытие', 'Цвет', 'Стилизация'] as const
export type EffectCategory = (typeof EFFECT_CATEGORIES)[number]

export interface EffectParam {
  key: string
  label: string
  /** select — выбор из списка: хранится числом, секундомера и строки на таймлайне нет */
  type: 'number' | 'angle' | 'percent' | 'color' | 'toggle' | 'select'
  min?: number
  max?: number
  step?: number
  digits?: number
  unit?: string
  def: number | Color
  /** Пункты списка у select */
  options?: { value: number; label: string }[]
  /** Подзаголовок в карточке: параметры подряд с одной группой сворачиваются под ним */
  group?: string
  /** Показывать, только если. Значения без привязки к кадру: см. fxShownValues */
  when?: (v: FxValues) => boolean
}

/** Значения параметров в момент кадра. */
export type FxValues = Record<string, number & Color>

/** Картинка в цепочке: цвет премультиплирован, строки сверху вниз, половинные плавающие числа, поэтому полос нет. */
export interface FxImage {
  readonly width: number
  readonly height: number
}

export type FxUniform = number | boolean | number[] | FxImage

export interface FxContext {
  /** Пикселей цели на единицу слоя: параметры задаются в единицах слоя и растут вместе с ним */
  pxPerUnit: number
  /** Поворот слоя в кадре, градусы: чтобы направление тени не крутилось вместе со слоем */
  rotation: number
  /** Где сам слой внутри цели с запасом, в долях: x, y, ширина, высота, строки сверху вниз. С учётом обрезки. У корректирующего и группы — весь кадр */
  rect: [number, number, number, number]
  /**
   * Один проход на всю картинку. Шейдер получает `vUv` и пишет в `o`; размер — как у первой картинки в uniforms.
   * Объявления `in vec2 vUv; out vec4 o;` и точность уже есть.
   */
  pass(fragment: string, uniforms: Record<string, FxUniform>): FxImage
  /**
   * Гауссово размытие: σ в пикселях цели. Любой размер, без ступеней при плавной смене σ.
   * За краем цели чтение прижато к крайнему пикселю; fade — там пусто, край уходит в прозрачность. Нужно цели без запаса вокруг слоя.
   */
  blur(input: FxImage, sigma: number, fade?: boolean): FxImage
  /** Расширение по альфе на радиус в пикселях цели: круглое, на любую величину. */
  grow(input: FxImage, radius: number): FxImage
}

/** Что эффекту важно знать о слое, когда его добавляют. */
export interface FxTarget {
  /** Сплошной прямоугольник без прозрачности: видео, непрозрачная картинка, корректирующий слой */
  solid: boolean
}

export interface EffectDef {
  type: string
  name: string
  category: EffectCategory
  params: EffectParam[]
  /** Значения по умолчанию, зависящие от слоя: поверх def у параметров */
  defaults?: (t: FxTarget) => Record<string, number>
  /** Запас вокруг слоя, единицы слоя: то, что эффект рисует за его краем */
  pad?: (v: FxValues) => number
  render: (ctx: FxContext, input: FxImage, v: FxValues) => FxImage
}
