/// Эффект — один модуль: описание параметров и реализация шейдером. Инспектор, строки таймлайна, ключи строятся из описания сами.
/// Здесь нет Three.js: описания нужны и там, где рендера нет.
import type { Color, PathValue } from '../../lib/types'

/** Разделы меню «Добавить эффект», в порядке показа. */
export const EFFECT_CATEGORIES = ['Размытие', 'Цвет', 'Стилизация', 'Свет', 'Фон', 'Переход', 'Частицы'] as const
export type EffectCategory = (typeof EFFECT_CATEGORIES)[number]

export interface EffectParam {
  key: string
  label: string
  /** select — выбор из списка: хранится числом, секундомера и строки на таймлайне нет */
  type: 'number' | 'angle' | 'percent' | 'color' | 'toggle' | 'select' | 'path'
  min?: number
  max?: number
  step?: number
  digits?: number
  unit?: string
  def: number | Color | PathValue
  /** Пункты списка у select */
  options?: { value: number; label: string }[]
  /** Подзаголовок в карточке: параметры подряд с одной группой сворачиваются под ним */
  group?: string
  /** Группа свёрнута, пока в ней всё по умолчанию */
  closed?: boolean
  /** Показывать, только если. Значения без привязки к кадру: см. fxShownValues */
  when?: (v: FxValues) => boolean
  /** Скорость: в значения кадра идёт ещё и накопленная фаза `<ключ>Phase` (lib/fxClock.ts). Время × значение при ключах на скорости даёт скачки */
  rate?: true
  /** Тянуть мышью по октавам, а не по шагу: частоты от 20 Гц до 20 кГц */
  log?: true
  /** Не анимируется: значение задаёт устройство узла (импульс реверба), ключей у него нет */
  fixed?: true
}

/** Значения параметров в момент кадра. */
export type FxValues = Record<string, number & Color>

/** Картинка в цепочке: цвет премультиплирован, строки сверху вниз, половинные плавающие числа, поэтому полос нет. */
export interface FxImage {
  readonly width: number
  readonly height: number
}

/** Таблица цвета: создаёт и хранит FxRunner, в шейдер идёт как текстура. */
export interface FxLut {
  readonly size: number
}

export type FxUniform = number | boolean | number[] | FxImage | FxLut

export interface FxAnchor {
  x: number
  y: number
  width: number
  height: number
  rotation: number
}

/** Своя область корректирующего (06b) в пикселях цели: центр, размер, скругление, поворот по часовой в градусах, растушёвка */
export interface FxRegion {
  x: number
  y: number
  width: number
  height: number
  radius: number
  rotation: number
  feather: number
}

export interface FxContext {
  /** Пикселей цели на единицу слоя: параметры задаются в единицах слоя и растут вместе с ним */
  pxPerUnit: number
  /** Пикселей вывода на пиксель проекта: привязка тонких линий не меняется между превью и 4K. */
  pixelRatio: number
  /** Тексели цели лежат точно на пикселях кадра: тонкие линии можно привязать к ним без второго сглаживания. */
  pixelAligned?: boolean
  /** Начало цели в пикселях кадра и направления её осей: x, y, знак X, знак Y. */
  pixelFrame?: [number, number, number, number]
  /** Поворот слоя в кадре, градусы: чтобы направление тени не крутилось вместе со слоем */
  rotation: number
  /** Где сам слой внутри цели с запасом, в долях: x, y, ширина, высота, строки сверху вниз. С учётом обрезки. У корректирующего и группы — кадр, у папки с запасом за кадром — кадр внутри большей цели */
  rect: [number, number, number, number]
  /** Видимый в кадре прямоугольник слоя, доли цели. При наклоне плоскости или повороте сетка остаётся в рамке самого слоя. */
  visibleRect?: [number, number, number, number]
  /** Где в цели настоящая картинка, доли x0, y0, x1, y1. У слоя и папки — вся цель; на фоне и у корректирующего с запасом — только кадр. За ней — правило «За краем» (edgeGlsl.ts) */
  real: [number, number, number, number]
  /** Своя область корректирующего, если включена */
  region?: FxRegion
  /** Секунды таймлайна, а не клипа: на разрезе клипа рисунок не прыгает */
  time: number
  /** Номер кадра проекта */
  frame: number
  /** Слой — сплошной прямоугольник без прозрачности: видео, непрозрачная картинка, кадр под корректирующим и папкой */
  solid: boolean
  /** Силуэт подложки в координатах input, сверху вниз. Есть только при обработке фона */
  cover?: FxImage
  /** Где слой в цели при обработке фона: центр и размер его рамки в пикселях цели, поворот в кадре в градусах. Рисунок стекла едет вместе со слоем */
  anchor?: FxAnchor
  /** Нарисовать под слоем, за его силуэтом: премультиплированная картинка размером с цель ложится на кадр до замены фона. Только при обработке фона */
  under?: (img: FxImage) => void
  /** Эффект действует на то, что под слоем (корректирующий, фон): где эффекта ещё нет, там кадр как был, а не пусто */
  beneath: boolean
  /** Эффект на самом слое: его картинка — только `rect`, вокруг пустой запас цели. У папки, корректирующего и фона — кадр */
  layer: boolean
  /** За целью ничего нет: у слоя, а у папки и корректирующего на цель окно с запасом доходит до конца содержимого. У «Всё ниже» и фона за `real` — неизвестно, там правило «За краем» */
  bounded: boolean
  /**
   * Один проход на всю картинку. Шейдер получает `vUv` и пишет в `o`; размер — как у первой картинки в uniforms.
   * Объявления `in vec2 vUv; out vec4 o;` и точность уже есть.
   */
  pass(fragment: string, uniforms: Record<string, FxUniform>): FxImage
  /** Тот же проход в цель заданного размера: таблицы по ячейкам, уменьшенные копии. */
  passTo(fragment: string, uniforms: Record<string, FxUniform>, width: number, height: number): FxImage
  /** Точки из gl_VertexID, премультиплированное сложение в прозрачную цель размером с base. */
  points(vertex: string, fragment: string, uniforms: Record<string, FxUniform>, count: number, base: FxImage): FxImage
  /**
   * Честное среднее пирамидой: половинами 2×2, пока следующая половина не станет меньше width×height. Каждый тексел — точное
   * среднее своего квадрата, за краем — прозрачно. Дальше среднее по ячейке считается по площади из этого уровня.
   */
  boxDown(input: FxImage, width: number, height: number): FxImage
  /**
   * Гауссово размытие: σ в пикселях цели. Любой размер, без ступеней при плавной смене σ.
   * За краем цели чтение прижато к крайнему пикселю; fade — там пусто, край уходит в прозрачность. Нужно цели без запаса вокруг слоя.
   */
  blur(input: FxImage, sigma: number, fade?: boolean): FxImage
  /** Расширение по альфе на радиус в пикселях цели: круглое, на любую величину. */
  grow(input: FxImage, radius: number): FxImage
  /**
   * Глубина внутри силуэта по альфе: в красном — пиксели цели до края, не больше radius; снаружи ноль. Край цели краем не считается:
   * эффект, которому нужен настоящий край формы за кадром, просит запас `overscan`, и силуэт рисуется в цель шире кадра
   */
  depth(input: FxImage, radius: number): FxImage
  /** Картинка, достроенная за `real` по правилу «За краем» (0 — отразить, 1 — продлить, 2 — прозрачно): для размытия у края кадра. Без запаса — та же */
  extend(input: FxImage, mode: number): FxImage
  /** Замкнутый контур: расстояние в красном, покрытие края в альфе, box — координаты текстуры в единицах контура */
  pathField(path: PathValue, density: number, sharp: boolean): { image: FxLut; box: [number, number, number, number] }
  /**
   * Кубическая таблица size³, RGBA, x — красный, z — синий: sampler3D с плавной выборкой. Отсчёт `(c·(N−1)+0,5)/N`.
   * key определяет содержимое: с тем же ключом make не вызывается.
   */
  lut3d(key: string, size: number, make: () => Float32Array): FxLut
  /** Таблица в строку size×1, RGBA: sampler2D с плавной выборкой. Отсчёт `(c·(N−1)+0,5)/N`, y = 0,5. */
  lut1d(key: string, make: () => Float32Array): FxLut
  /** Атлас символов из Canvas: 8 бит, мипмапы, линейная выборка. Кэш по содержимому, живёт как таблицы цвета. */
  atlas(key: string, make: () => OffscreenCanvas): FxLut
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
  /** Что можно править на холсте. Зоны с `unless` — пока select с этим ключом не равен значению, иначе — центр. Центр с `unless` при этом значении скрыт; `place` — клик по холсту ставит центр туда */
  canvas?: { vignette?: boolean; center?: { x: string; y: string; r?: string; place?: true; unless?: [string, number] }; zones?: { width: string; axis: string; sides: string; unless?: [string, number] } }
  /** Значения по умолчанию, зависящие от слоя: поверх def у параметров */
  defaults?: (t: FxTarget) => Record<string, number>
  /** Готовые виды, список сверху карточки. Первый — как у нового эффекта. Параметр, не названный в виде, берёт значение по умолчанию; параметры, которых нет ни в одном виде, не трогаются.
   * С `id` у всех видов карточка показывает их плитками с миниатюрой `/fx-presets/<тип>/<id>.webp` (scripts/build-fx-thumbs.mjs) и просмотром на холсте при наведении */
  presets?: { label: string; id?: string; values: Record<string, number | Color> }[]
  /** Запас вокруг слоя, единицы слоя: то, что эффект рисует за его краем. box — размер прямоугольника слоя в тех же единицах */
  pad?: (v: FxValues, box: { width: number; height: number }) => number
  /**
   * Запас за кадром у папки, корректирующего и фона: сколько пикселей цели эффекту нужно видеть за каждым краем кадра (px — пикселей цели на единицу,
   * frame — размер кадра в пикселях цели). Берётся максимум по стеку, не больше половины кадра и не дальше настоящего содержимого. Кадр внутри цели прежний до байта
   */
  overscan?: (v: FxValues, px: number, frame: { width: number; height: number }) => number
  /** Ширина входа для выборки при мелком превью, до родной плотности слоя; цепочка с масками сохраняет прежнюю фильтрацию. */
  sampleWidth?: (v: FxValues) => number
  /** В значения кадра идёт ещё `t` — секунды шкалы слоя, как у ключей: эффект сам идёт по времени (от «Начала» до «Конца»), разрез и обрезка его не двигают */
  layerTime?: true
  /** В значения кадра идёт `cp` — ход по длине клипа: 0 на первом кадре, 1 на последнем */
  clipProgress?: true
  /** В значения кадра идут `ct` — секунды от первого кадра клипа и `cd` — время его последнего кадра от первого. */
  clipTime?: true
  /** Нужна видимая часть прямоугольника слоя: рисунок помещается целиком и после «Заполнить». */
  frameBounds?: true
  /** Прошлые трансформы в координатах нынешнего слоя: по шесть чисел на отсчёт в values.hist. */
  history?: { seconds: (v: FxValues) => number; samples: number }
  /** Тонкий рисунок на прямой плоскости требует совпадения текселей эффекта с пикселями кадра. */
  pixelGrid?: (v: FxValues) => boolean
  /** Картинка зависит от времени и при тех же значениях: кэш слоя живёт один кадр */
  animated?: (v: FxValues) => boolean
  /** Шаг точно тождественен: можно пропустить и подготовку цели. Иначе одна только пересэмплировка SOURCE меняет округление цвета */
  neutral?: (v: FxValues) => boolean
  /** Переход (reveal.ts) эффект рисует сам по своим ячейкам. Иначе его делает FxRunner общим проходом после эффекта */
  ownReveal?: (v: FxValues) => boolean
  /** Настройки, которые не числа: лежат в effect.data, ключей у них нет. init — новые, revive — прочитанные из файла */
  data?: { init: () => unknown; revive: (raw: unknown) => unknown }
  render: (ctx: FxContext, input: FxImage, v: FxValues, data: unknown) => FxImage
}
