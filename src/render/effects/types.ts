/// Эффект — один модуль: описание параметров и реализация шейдером. Инспектор, строки таймлайна, ключи строятся из описания сами.
/// Здесь нет Three.js: описания нужны и там, где рендера нет.
import type { Color } from '../../lib/types'

export interface EffectParam {
  key: string
  label: string
  type: 'number' | 'angle' | 'percent' | 'color' | 'toggle'
  min?: number
  max?: number
  step?: number
  digits?: number
  unit?: string
  def: number | Color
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
  /**
   * Один проход на всю картинку. Шейдер получает `vUv` и пишет в `o`; размер — как у первой картинки в uniforms.
   * Объявления `in vec2 vUv; out vec4 o;` и точность уже есть.
   */
  pass(fragment: string, uniforms: Record<string, FxUniform>): FxImage
  /** Гауссово размытие: σ в пикселях цели. Любой размер, без ступеней при плавной смене σ. */
  blur(input: FxImage, sigma: number): FxImage
  /** Расширение по альфе на радиус в пикселях цели: круглое, на любую величину. */
  grow(input: FxImage, radius: number): FxImage
}

export interface EffectDef {
  type: string
  name: string
  params: EffectParam[]
  /** Запас вокруг слоя, единицы слоя: то, что эффект рисует за его краем */
  pad?: (v: FxValues) => number
  render: (ctx: FxContext, input: FxImage, v: FxValues) => FxImage
}
