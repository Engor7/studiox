import type { ClipAnim } from './enterExit'
import type { FrameGuides, SafeZone } from './overlays'
import type { LineHead } from './lineHeads'

export interface MatteSettings {
  /** 0..1 — сглаживание маски между соседними кадрами (убирает мерцание краёв) */
  temporal: number
  /** Edge-aware уточнение краёв по исходному кадру (guided filter) */
  refine: boolean
  /** Радиус уточнения в пикселях маски */
  refineRadius: number
  /** 0..1 — насколько маска «прилипает» к реальным контурам кадра */
  refineDetail: number
  /** 0..1 — сила уточнения */
  refineAmount: number
  /** 0..0.6 — всё, что прозрачнее этого порога, становится полностью прозрачным */
  black: number
  /** 0.4..1 — всё, что плотнее этого порога, становится полностью непрозрачным */
  white: number
  /** Пиксели исходника: <0 — поджать край, >0 — расширить */
  choke: number
  /** Пиксели исходника: мягкость края */
  feather: number
  /** 0..1 — очистка цвета краёв от старого фона */
  decontaminate: number
}

export type ViewMode = 'cutout' | 'overlay' | 'matte' | 'original'

// ---------------- проект ----------------

export const MAX_SHUTTER = 1440
export const MAX_TRAIL_FRAMES = 12

export interface Project {
  /** Направляющие кадра в логических единицах проекта */
  guides: FrameGuides
  /** Логический размер холста, единицы проекта */
  width: number
  height: number
  /** Множитель разрешения кадра; значения слоёв остаются логическими */
  quality: number
  fps: number
  /** Частоту ещё не выбирали руками: её задаст первое видео */
  fpsAuto: boolean
  /** Цвет фона холста или 'transparent' */
  background: string
  /** Общий выключатель размытия в движении */
  motionBlur: boolean
  /** Размытие, угол затвора 0..1440°: выдержка = угол / 360 длительности кадра, по центру кадра. В интерфейсе проценты: 360° = 100% */
  shutterAngle: number
  /** След за объектом, кадры 0..12. 0 — следа нет */
  trailFrames: number
  /** Яркость следа, 0..2 */
  trailGain: number
  /** Общая громкость ролика поверх громкости слоёв, множитель 0..2 (2 ≈ +6 дБ): слышна в превью и попадает в экспорт */
  masterVolume: number
}


// ---------------- медиа ----------------

export interface VideoAsset {
  kind: 'video'
  id: string
  file: File
  url: string
  name: string
  width: number
  height: number
  duration: number
  fps: number
  frameCount: number
  /** Время начала каждого кадра (сек), по возрастанию — шкала кадров для масок */
  frameTimes: Float64Array
  /** Размер сетки масок (пропорции кадра, длинная сторона ≤ 1440) */
  maskW: number
  maskH: number
  codec: string | null
  hasAudio: boolean
  fingerprint: string
}

export interface ImageAsset {
  kind: 'image'
  id: string
  file: File
  name: string
  bitmap: ImageBitmap
  width: number
  height: number
}

export interface AudioAsset {
  kind: 'audio'
  id: string
  name: string
  file: File
  url: string
  duration: number
  sampleRate: number
  hasAudio: true
  /** Ссылка на источник: сам файл всегда хранится вместе с проектом. */
  lib?: string
}

/** 3D-модель glTF: файл всегда .glb (несколько файлов .gltf собираются в один при импорте). Сама сцена — в памяти, `lib/model3d.ts`. */
export interface ModelAsset {
  kind: 'model'
  id: string
  file: File
  name: string
  /** Для заглушки потерянного файла: квадрат */
  width: number
  height: number
}

export type SoundAsset = VideoAsset | AudioAsset
export type MediaAsset = VideoAsset | ImageAsset | AudioAsset | ModelAsset

/** Описание файла для документа проекта: всё, кроме самого файла и того, что из него получено. */
export type VideoMeta = Omit<VideoAsset, 'file' | 'url' | 'frameTimes'>
export type ImageMeta = Omit<ImageAsset, 'file' | 'bitmap'>
export type AudioMeta = Omit<AudioAsset, 'file' | 'url'>
export type ModelMeta = Omit<ModelAsset, 'file'>
export type AssetMeta = (VideoMeta | ImageMeta | AudioMeta | ModelMeta) & {
  /** По размеру видно, докопировался ли файл */
  size: number
  mime: string
  lastModified: number
}

/** Файла на диске нет: слой на месте, на холсте заглушка. Описание хранится, файл можно будет вернуть. */
export interface MissingAsset {
  kind: 'missing'
  id: string
  name: string
  width: number
  height: number
  meta: AssetMeta
}

export type Asset = MediaAsset | MissingAsset

// ---------------- анимация: свойства и ключи ----------------

export type Vec3 = [number, number, number]
/** sRGB 0..1, интерполируется в sRGB, как в AE */
export type Color = [number, number, number, number]
/** Контур маски: плоский массив [px, py, ix, iy, ox, oy, …], ручки относительно точки. Число точек у всех ключей одно */
export type PathValue = number[]
export type Value = number | Vec3 | Color | PathValue

/** Точные функции easing: Back / Elastic / Bounce кривой Безье не выразить. */
export type EaseFn =
  | 'inSine' | 'outSine' | 'inOutSine'
  | 'inQuad' | 'outQuad' | 'inOutQuad'
  | 'inCubic' | 'outCubic' | 'inOutCubic'
  | 'inQuart' | 'outQuart' | 'inOutQuart'
  | 'inExpo' | 'outExpo' | 'inOutExpo'
  | 'inCirc' | 'outCirc' | 'inOutCirc'
  | 'inBack' | 'outBack' | 'inOutBack'
  | 'inElastic' | 'outElastic' | 'inOutElastic'
  | 'inBounce' | 'outBounce' | 'inOutBounce'

/** Завершение независимо от исходной плавности отрезка. */
export interface EaseFinish {
  kind: 'none' | 'overshoot' | 'spring' | 'bounce'
  amount: number
  count: number
  span: number
  damping: number
}

/** Как значение идёт от этого ключа к следующему. Форма значка: linear — ромб, кривые — часы, hold — квадрат. */
export type Ease =
  | { kind: 'linear' }
  | { kind: 'hold' }
  /** Ручки — в долях отрезка, поэтому правка значения или времени ключа не ломает форму */
  | { kind: 'bezier'; x1: number; y1: number; x2: number; y2: number; smooth?: boolean }
  /** a, b — кусок функции; amount — доля изменения, count — колебания/отскоки. Без параметров — прежняя точная функция. */
  | { kind: 'fn'; fn: EaseFn; a?: number; b?: number; amount?: number; count?: number }
  /** Независимое завершение любой кривой; a/b сохраняют движение при вставке ключа. */
  | { kind: 'finish'; base: Ease; finish: EaseFinish; a?: number; b?: number }

/** Своя кривая, сохранённая как пресет */
export interface EasePreset {
  id: string
  name: string
  ease: Ease
}

export interface Key<V extends Value = Value> {
  /** Глобально уникален: выделение, перетаскивание */
  id: string
  /** Целый кадр в шкале слоя */
  f: number
  v: V
  ease: Ease
  /** Ручки траектории, только у пространственных свойств */
  path?: { in: Vec3; out: Vec3 }
}

/** keys пуст — свойство не анимировано, значение v */
export interface Prop<V extends Value = Value> {
  v: V
  keys: Key<V>[]
  behaviors?: Behavior[]
  split?: true
}

export type BehaviorType = 'loop' | 'pulse' | 'flicker' | 'wiggle' | 'spin'
export interface Behavior {
  id: string
  type: BehaviorType
  enabled: boolean
  seed: number
  mode?: string
}

// ---------------- слои (клипы на таймлайне) ----------------

/** Как 3D-слой ведёт себя со светом */
/** Эффект в стеке слоя. Что он делает — в его модуле (render/effects), значения — в props слоя. */
export interface Effect {
  id: string
  type: string
  enabled: boolean
  /** Обрабатывает каждого потомка папки по силе влияния. */
  proximity?: true
  /** Форма виньетки другого несвязанного эффекта этого слоя */
  vignetteFrom?: string
  /** Настройки, которые не числа и не анимируются: точки кривых. Формат знает модуль эффекта */
  data?: unknown
  /** Где действует эффект: снаружи масок слой остаётся каким был до эффекта */
  masks?: LayerMask[]
  /** Звуковой эффект пришёл из «Готовых звуков»: id набора (lib/audioFx/looks.ts) */
  look?: string
  /** Зона эффекта у depthZone или depthPass этого слоя (id) — см. `lib/depthFront.ts` */
  front?: DepthFront
}

/** edge — по краю перехода (у «Проходит» — волной); before, after — до волны и после неё; always — всегда в своей зоне */
export type FrontWhen = 'edge' | 'before' | 'after' | 'always'

/** Зона глубины — доли карты: 0 — ближе всего, 1 — дальше всего (небо). Внутри [near, far] эффект целиком, soft — спад за краями */
export interface DepthFront {
  pass: string
  when: FrontWhen
  near: number
  far: number
  soft: number
}

/** depth — по карте глубины видео и фото (`lib/depthMap.ts`): ближе границы — внутри */
export type MaskKind = 'rect' | 'ellipse' | 'linear' | 'path' | 'brush' | 'draw' | 'depth'

/** Маска по слою: альфа источника или его яркость по премультиплированным значениям. */
export interface MatteFrom {
  track: string
  mode: 'alpha' | 'luma'
  invert: boolean
}
export type MaskMode = 'add' | 'subtract' | 'intersect'

/** Один векторный мазок; size — диаметр в единицах слоя. */
export interface BrushStroke {
  pts: number[]
  size: number
  erase?: true
}

/**
 * Маска слоя или эффекта. Числа — обычные свойства слоя с ключами, путь mask:<id>.<параметр>.
 * Координаты — единицы слоя, (0, 0) — его центр; у корректирующего и группы-картинки — пиксели проекта от центра кадра.
 */
export interface LayerMask {
  id: string
  kind: MaskKind
  /** Штрихи, добавленные вместе. Общая правка действует только внутри выделения. */
  drawGroup?: string
  pen?: Pick<import('./writeOn').WriteOn, 'nib' | 'gesture' | 'reverse'>
  mode: MaskMode
  invert: boolean
  enabled: boolean
  /** Контур замкнут. Пока перо рисует, он открыт и не действует, как в AE */
  closed?: boolean
  /** Сглаженные мазки в единицах слоя, размер — диаметр */
  strokes?: BrushStroke[]
  /** Собственная область корректирующего: в инспекторе заменяется тумблером */
  area?: boolean
}

export interface LayerMaterial {
  receivesLight: boolean
  castsShadow: boolean
  receivesShadow: boolean
}

/** Режимы наложения. Порядок — номера в шейдере смешивания: новый режим только в конец. */
export const BLEND_MODES = [
  { id: 'normal', label: 'Обычный' },
  { id: 'multiply', label: 'Умножение' },
  { id: 'screen', label: 'Экран' },
  { id: 'overlay', label: 'Перекрытие' },
  { id: 'softLight', label: 'Мягкий свет' },
  { id: 'add', label: 'Добавление' },
  { id: 'darken', label: 'Темнее' },
  { id: 'lighten', label: 'Светлее' },
  { id: 'difference', label: 'Разница' },
  { id: 'exclusion', label: 'Исключение' },
] as const

export type BlendMode = (typeof BLEND_MODES)[number]['id']

export interface ClipCommon {
  id: string
  name: string
  /** Дорожка (строка таймлайна). Клипы одной дорожки не перекрываются по времени. */
  track: string
  /** Группа, в которой лежит слой; null — верхний уровень */
  parent: string | null
  /** Родитель движения, независимо от папки и порядка слоёв */
  link: string | null
  /** Следовать за точкой слежения видео: слой едет (и, если надо, растёт и поворачивается) вместе с ней */
  follow: Follow | null
  /** Ориентация по движению и место в цепочке слоёв на линии. Числа — в props. */
  followPath: { onLine: boolean; orient: boolean; end: boolean; spacing: 'path' | 'seconds'; order: number } | null
  /** Начало на таймлайне, с (на границе кадра) */
  start: number
  /** Длительность на таймлайне, с */
  duration: number
  /** Сдвиг шкалы слоя, кадры (как srcIn): кадр шкалы в начале клипа. Двигаешь клип — ключи едут с ним. */
  animIn: number
  morph: { track: string; style: 'silk' | 'wave' | 'twist' | 'drop' | 'flow' | 'magic' | 'smear' | 'prism'; finish: 'spring' | 'bounce' | 'smooth' } | null
  enter: ClipAnim | null
  exit: ClipAnim | null
  /** Цвет объекта и его ключей. Назначается один раз; части разреза сохраняют его, копия получает новый. */
  color: string
  hidden: boolean
  /** Нельзя выделить, сдвинуть или изменить ни на холсте, ни на таймлайне */
  locked: boolean
  material: LayerMaterial
  /** Замок пропорций масштаба */
  scaleLock: boolean
  /** Стрелки и кольца на холсте. На изображение и значения не влияет */
  tool3d: boolean
  /** Границы блока «Глубина» в мировых Z, если он переведён из старого эффекта «Глубина резкости»; иначе — по самому слою */
  depthRange: [number, number] | null
  /** Размытие блока «Глубина» при включённом фокусе камеры: от камеры или своё */
  depthFocus: 'camera' | 'own'
  /** Стек эффектов снизу вверх. Значения параметров — в props, по пути fx:тип:id.параметр */
  effects: Effect[]
  /** Общий выключатель эффектов слоя */
  fxOn: boolean
  /** Эффекты на самом слое или на фоне внутри его силуэта */
  fxTarget: 'self' | 'back'
  /** Маски всего слоя: сверху вниз, порядок важен для вычитания и пересечения */
  masks: LayerMask[]
  /** Маска по другому слою: слой виден только там, где есть тот. Источник — строка таймлайна, поэтому связь переживает разрез */
  matteFrom: MatteFrom | null
  /** Размытие в движении: на группе — всему содержимому */
  motionBlur: boolean
  /** Режим наложения. Не анимируется */
  blend: BlendMode
  /** Все числовые и цветовые свойства — по реестру lib/props.ts */
  props: Record<string, Prop>
}

export interface Cutout {
  /** Фон убран (слой показывает только вырезанные объекты) */
  applied: boolean
  matte: MatteSettings
}

/** Как слой играет свой файл. Время файла = srcIn + (t − start) · speed: считать через srcTime и clipTime (lib/project.ts). */
export interface Played {
  /** С какой секунды исходника начинается клип */
  srcIn: number
  /** Скорость: 2 — вдвое быстрее, 0,5 — вдвое медленнее */
  speed: number
  /** Высота звука не зависит от скорости. false — меняется вместе с ней, как у плёнки */
  keepPitch: boolean
  /** Где кончался кусок файла до округления длины клипа к кадру (lib/speed.ts): возврат скорости вернёт ту же длину */
  srcOut: number | null
}

export interface VideoClip extends ClipCommon, Played {
  kind: 'video'
  assetId: string
  muted: boolean
  /** Звук убран из слоя: удалён или отделён на свой звуковой слой */
  noAudio: boolean
  cutout: Cutout | null
  /** Появление и затухание звука, с: в начале и в конце клипа */
  fadeIn: number
  fadeOut: number
  /** Анализ движения кадра для стабилизации: хранится у видео, настройки стабилизации меняются без пересчёта */
  motion: VideoMotion | null
  /** Точки слежения: данные видео, а не слои; за ними едут слои с `follow` */
  tracks: VideoTrack[]
  /** «Держать в кадре»: видео едет и приближается так, что точка стоит в выбранном месте кадра */
  reframe: Reframe | null
}

/** Движение каждого кадра файла от прошлого (T3). */
export interface VideoMotion {
  /** Размер кадра файла, px: доли меньшей стороны переводятся в единицы слоя */
  w: number
  h: number
  /** Время кадров файла, с, по порядку */
  t: number[]
  /** По 4 числа на кадр: dx, dy (доли меньшей стороны файла, от середины кадра), dθ (рад), ds (логарифм масштаба). У первого — нули */
  m: number[]
}

/** Звуковой слой: звук видеофайла отдельно от картинки (отделён от видеослоя). */
export interface AudioClip extends ClipCommon, Played {
  kind: 'audio'
  assetId: string
  muted: boolean
  /** Появление и затухание звука, с */
  fadeIn: number
  fadeOut: number
}

/** Слои, которые играют кусок файла: у них есть время исходника. */
export type SourceClip = VideoClip | AudioClip

export interface ImageClip extends ClipCommon {
  kind: 'image'
  assetId: string
  cutout: Cutout | null
}

export type CutClip = VideoClip | ImageClip

/** 3D-модель — настоящий объект в сцене слоёв: свет проекта, тени и глубина. При масштабе 100% наибольший размер — меньшая сторона кадра. */
export interface ModelClip extends ClipCommon {
  kind: 'model'
  assetId: string
  /** Анимация из файла по имени; null — модель стоит в позе файла */
  anim: string | null
  /** Что после конца анимации: заново, замереть на последнем кадре, назад */
  animLoop: ModelLoop
  /** Свет вокруг объекта и отражения: готовые окружения, «none» — только свет проекта */
  modelEnv: ModelEnv
  /** Невидимый пол под моделью с мягкой контактной тенью */
  floor: boolean
  /** Пол горизонтален в кадре или поворачивается вместе со слоем */
  floorSpace: 'world' | 'local'
}

export type ModelLoop = 'repeat' | 'once' | 'pingpong'
export type ModelEnv = 'studio' | 'soft' | 'contrast' | 'dark' | 'none'

export type PaintMode = 'solid' | 'linear' | 'radial' | 'conic' | 'along'
export interface Paint { on: boolean; mode: PaintMode; stops: { id: string }[] }
export interface Painted { fillPaint: Paint; strokePaint: Paint; strokeDir: 'path' | 'sequence' | 'x' }

export interface TextClip extends ClipCommon, Painted {
  kind: 'text'
  counter: CounterSettings | null
  text: string
  accent: { fontFamily: string; fontWeight: number; italic: boolean } | null
  fontFamily: string
  fontWeight: number
  italic: boolean
  align: 'left' | 'center' | 'right'
  uppercase: boolean
  textPath: 'none' | 'arc' | 'circle' | 'wave' | 'own' | 'layer' | 'ring'
  ringBack: 'dim' | 'show' | 'hide'
  pathLine: string | null
  pathClosed: boolean
  pathEnds: 'hide' | 'extend'
  pathFit: boolean
  pathInside: boolean
  pathUpright: boolean
  pathAnchor: 'baseline' | 'center' | 'top' | 'bottom'
  pathReverse: boolean
  pathRunEnd: 'stop' | 'exit' | 'fly'
  /** Фраза субтитров: слова со временем от начала клипа. null — обычный текст */
  words: TextWord[] | null
  /** Номер первого слова фразы в документе папки субтитров */
  wordIndex: number
  subtitleMode: SubtitleMode
}

export interface CounterSettings {
  /** Перебор цифр сохраняет рисунок при копии и разрезе. У старых слоёв — хэш id. */
  seed?: number
  mode: 'plain' | 'drum' | 'wheel' | 'flow' | 'slide' | 'cube' | 'flip' | 'blur' | 'pop' | 'scramble'
  format: 'number' | 'time' | 'compact'
  hours: boolean
  tenths: boolean
  compactLocale: 'ru' | 'en'
  wheelAll: boolean
  wheelStagger: boolean
  cubeFace: boolean
  decimals: number
  separator: 'space' | 'comma' | 'dot' | 'none'
  prefix: string
  suffix: string
  minDigits: number
  direction: 'auto' | 'up' | 'down'
  /** Пробегает все числа, а каждая смена цифры идёт выбранной анимацией (Поток, Куб, Табло…). Иначе — смена «От» → «До» одним переходом */
  counting: boolean
  /** Глаз в карточке «Счётчик» среди эффектов: выключен — слой показывает обычный текст */
  enabled: boolean
}

/** Слово фразы субтитров, с от начала текстового клипа. */
export interface TextWord {
  text: string
  t0: number
  t1: number
}

/** Слово документа субтитров, с от начала папки. id не меняется при правке текста: по нему фраза узнаётся при перестройке. */
export interface SubWord {
  id: string
  text: string
  t0: number
  t1: number
  /** Уверенность модели 0…1; правленное вручную — 1 */
  conf: number
}

/** Документ субтитров папки — источник истины: фразы-клипы строятся из него, правки фраз пишутся обратно. */
export interface SubtitleDoc {
  lang: 'ru' | 'en'
  model: string
  words: SubWord[]
  /** Номера первых слов фраз по возрастанию, первый — 0 */
  breaks: number[]
  /** Откуда речь: клипы и их строки, для «Распознать заново» */
  source: { clipIds: string[]; tracks: string[] }
  display?: SubtitleDisplay
  /** Импорт SRT: времена слов разделены по длине, а не распознаны. */
  approximate?: boolean
}

export type SubtitleMode = 'phrase' | 'word' | 'accumulate' | 'highlight' | 'both'
export interface SubtitleDisplay {
  mode: SubtitleMode
  maxWords: number
  /** Общие свойства подсветки; у фразы могут быть свои. Время ключей — от начала фразы. */
  props: Record<string, Prop>
  enter: ClipAnim | null
  exit: ClipAnim | null
  layout?: SubtitleLayout
  appearance?: SubtitleAppearance
  placement?: SubtitlePlacement
}

export interface SubtitleLayout {
  lines: 1 | 2
  chars: number
  pause: number
  sentences: boolean
  commas: boolean
  punctuation: 'keep' | 'none' | 'commas'
  casing: 'keep' | 'upper' | 'lower'
  fillers: boolean
}
export interface SubtitleAppearance {
  accent?: TextClip['accent']
  fontFamily: string
  fontWeight: number
  italic: boolean
  fillPaint: Paint
  strokePaint: Paint
  /** Только эффекты общего вида; остальные эффекты фразы сохраняются. */
  effects: Effect[]
}
export interface SubtitlePlacement {
  edge: 'bottom' | 'center' | 'top'
  offset: number
  width: number
  zone: SafeZone
}
export interface SubtitleStyle { id: string; name: string; group: string; display: SubtitleDisplay }

export type ShapeGeom = { kind: 'rect' } | { kind: 'ellipse' } | { kind: 'path'; id: string; d: string; vb: [number, number, number, number] }

/** Контур хранится в документе: библиотека не нужна для повторного открытия проекта. */
export interface ShapeClip extends ClipCommon, Painted {
  kind: 'shape'
  geom: ShapeGeom
}

/**
 * Линия: путь по кривым Безье в координатах слоя, (0, 0) — центр слоя. Толщина, волна и прорисовка — свойства с ключами.
 * Своей заливки нет: окраска только у обводки, с режимом «Вдоль линии».
 */
/** Штрих от руки: точки x, y в координатах слоя, плавность 0…1 и единиц слоя на экранный пиксель в момент рисования. */
export interface LineStroke {
  pts: number[]
  smooth: number
  unit: number
}

export interface LineClip extends ClipCommon {
  kind: 'line'
  fillOn: boolean
  fillPaint: Paint
  path: { points: { p: [number, number]; i: [number, number]; o: [number, number] }[]; closed: boolean }
  cap: 'round' | 'flat'
  /** Наконечники на концах: свой у начала и у конца */
  heads: { start: LineHead; end: LineHead }
  /** Наконечники едут с прорисовкой или выскакивают, когда линия дорисована */
  headsReveal: 'ride' | 'end'
  /** Исходный штрих от руки: по нему меняется плавность готовой линии. Правка точек его отбрасывает */
  stroke: LineStroke | null
  strokePaint: Paint
  /** Точки, что едут за точкой слежения */
  pins: LinePin[]
}

/**
 * Группа — обычный слой: свой трансформ, ключи, глаз, замок. Пустой слой — это группа без содержимого.
 * Своей картинки нет: содержимое наследует трансформ, а окно времени группы — окно на содержимое.
 */
export type CarouselEdge = 'none' | 'fade' | 'spin' | 'assemble' | 'depth' | 'rise' | 'pop' | 'turn' | 'orbit' | 'wave' | 'shutter' | 'trace'
export type CarouselOrder = 'main' | 'forward' | 'reverse' | 'cw' | 'ccw' | 'start' | 'end' | 'down' | 'up'
export type CarouselStart = 'main' | 'first' | 'last'
export type CarouselSwipe = 'side' | 'up' | 'diagonal'
export type CarouselForm = 'line' | 'arc' | 'circle' | 'ring' | 'helix' | 'wave' | 'stack' | 'sphere' | 'inside' | 'lens' | 'sCurve' | 'twist' | 'custom'
/** Карусель — особая папка: карточки (строки содержимого сверху вниз) на пути. Числа — свойства `car.*`. */
export interface Carousel {
  form: CarouselForm
  /** Посадка: лицом к зрителю, жёстко по касательной или лентой (изгиб по пути) */
  seat: 'face' | 'path' | 'ribbon'
  /** Вписать каждую в размер карточки или одна высота у всех */
  fit: 'contain' | 'height'
  /** Незамкнутый путь: ушедшая за край карточка возвращается с другой стороны */
  loop: boolean
  /** Кольцо: радиус подбирается так, чтобы карточки с отступом ровно замкнули круг */
  close: boolean
  /** Позиция: своими ключами, едет со скоростью или шагами (из старых раскладок) */
  motion: 'still' | 'drive' | 'steps' | 'keys'
  stepEase?: Ease
  enter?: CarouselEdge
  exit?: CarouselEdge
  enterOrder?: CarouselOrder
  exitOrder?: CarouselOrder
  enterStart?: CarouselStart
  exitStart?: CarouselStart
  /** Показать по очереди все карточки один раз за время между появлением и уходом. */
  fitSteps?: boolean
  swipe?: CarouselSwipe
  /** Секунды исходной шкалы: разрез сохраняет исходный разгон и остановку */
  motionSpan?: number
  /** При разрезе слой теряет внутренние края, но часы показа помнят их в секундах. */
  cutEnter?: number
  cutExit?: number
  motionVersion?: 1
  /** Масштаб папки, который поставило последнее «Вписать в кадр»: другой — значит, размер менял пользователь */
  fitScale: number | null
  lineId?: string | null
  flex?: boolean
  /** Фокус блока «Глубина»: на главной карточке (едет с ней) или своя доля глубины */
  focus?: 'main' | 'free'
  /** Блок «Края»: вспышка, смаз, кайма и размытие от главной карточки вдоль пути */
  edges?: boolean
  /** Бесконечный ряд: «Вписать в кадр» берёт столько карточек вокруг главной, остальной ряд уходит за край кадра. 0 или нет — все */
  frameCards?: number
}

export interface GroupClip extends ClipCommon {
  kind: 'group'
  proximity: import('./proximity').Proximity | null
  /** null — обычная папка */
  carousel: Carousel | null
  /** Динамик группы: выключает звук всего содержимого */
  muted: boolean
  /** Папка субтитров: слова со временем и деление на фразы */
  subtitles: SubtitleDoc | null
  /** Составной клип: части видео или звука одной дорожки одним блоком (кадры и волна на таймлайне); null — обычная папка */
  compound: 'video' | 'audio' | null
}

/** Корректирующий слой: своей картинки и трансформа нет, его эффекты действуют на всё, что под ним. */
export interface AdjustClip extends ClipCommon {
  kind: 'adjust'
  scope: 'all' | 'below' | 'track'
  scopeTrack: string | null
  area: boolean
}

/** Слой «Маска»: в кадре не виден, его картинка — белый прямоугольник размером с кадр, ограниченный его масками. Источник маски по слою. */
export interface MaskLayerClip extends ClipCommon {
  kind: 'mask'
}

/** Null передаёт движение по привязкам, своей картинки и содержимого нет. */
export interface NullClip extends ClipCommon {
  kind: 'null'
  /** Значок на холсте только у выделенного: иначе не мешает смотреть кадр */
  iconWhenSelected: boolean
}

/** «Держать в кадре» (бывшая «Камера за объектом»). */
export interface Reframe {
  /** Окно исходника при включении: разрез не меняет контекст сглаживания камеры. */
  sourceRange?: [number, number]
  /** Точка слежения этого видео; null — середина видео */
  trackId: string | null
  /** Где держать: доли кадра проекта */
  hold: [number, number]
  /** Плавность 0..1: 0 — точка стоит точно на месте, больше — мягче, как оператор */
  smooth: number
  /** Приблизить: 1 — видео ровно заполняет кадр (с «Без пустых краёв») */
  zoom: number
  /** Кадр никогда не выезжает за край видео */
  cover: boolean
  /** Только по горизонтали */
  horizontal: boolean
}

/**
 * Место рамки на кадре файла: t — секунды файла; x, y — середина в долях кадра файла (центр пикселя i — (i + 0,5) / ширина);
 * a, b — масштаб и поворот рамки от кадра, где её поставили: s·(cos, sin).
 * q: 2 — поставлено рукой, 1 — уверенно, 0,5 — под подозрением, 0 — точка потеряна здесь (проход остановился).
 */
export interface TrackSample { t: number; x: number; y: number; a: number; b: number; q: number }

/** Точка слежения видео. */
export interface VideoTrack {
  id: string
  /** «Точка 1», «Точка 2»… */
  name: string
  /** Полуразмер рамки в долях меньшей стороны файла; где искать — само, втрое шире */
  r: number
  /** Размер кадра файла, px: место точки в единицах слоя видео без файла под рукой */
  w: number
  h: number
  /** По времени файла */
  samples: TrackSample[]
  /** Сглаживание 0..1: симметричное, без отставания */
  smooth: number
}

/** Слой едет за точкой слежения. В момент `at` (секунды файла) поправка нулевая: привязка не сдвигает слой. */
export interface Follow {
  videoId: string
  trackId: string
  at: number
  /** Повторять масштаб точки (растёт и уменьшается вместе с объектом) */
  scale: boolean
  /** Повторять поворот точки */
  rotate: boolean
  /** Сила масштаба: 1 — как намерено, 2 — изменение размера вдвое сильнее (в логарифме), 0 — не меняется */
  scaleAmt: number
  /** Сила поворота: угол точки умножается на неё */
  rotateAmt: number
  /** Отлёт от точки при масштабе: 1 — расстояние до точки растёт вместе с объектом, 0 — остаётся прежним (слой растёт на месте) */
  distAmt: number
}

/** Точка линии (номер `point`) едет за точкой слежения: сдвиг объекта от момента `at` (секунды файла) добавляется к ней. */
export interface LinePin {
  point: number
  videoId: string
  trackId: string
  at: number
}

/** Форма пятен боке: мягкое — Гаусс, остальные — фигура диафрагмы. */
export type BokehShape = 'soft' | 'disc' | 'hex' | 'oval' | 'ring' | 'star' | 'heart'

/**
 * Фокус камеры — слой поверх всего: пока он идёт по времени, всё 3D размыто по глубине, как у объектива.
 * «На что» — ключи по объектам (номер в `aims`, 0 — своё расстояние): между ключами фокус переезжает с плавностью ключа.
 */
export interface FocusClip extends ClipCommon {
  kind: 'focus'
  /** Объекты фокуса: номер в «На что» минус один. Только дописываются — ключи не теряют смысла */
  aims: string[]
  /** Где на кадре прицел при фокусе на расстоянии, доли кадра */
  spot: [number, number]
  bokehShape: BokehShape
}

export type LightType = 'ambient' | 'directional' | 'point' | 'spot'

/** Свет — слой, влияет на все объекты. */
export interface LightClip extends ClipCommon {
  kind: 'light'
  lightType: LightType
  castShadow: boolean
}

export type Clip = VideoClip | ImageClip | TextClip | AudioClip | ShapeClip | LineClip | GroupClip | LightClip | AdjustClip | NullClip | MaskLayerClip | FocusClip | ModelClip

// ---------------- объекты внутри видеослоя (что вырезаем) ----------------

/** Точка-подсказка для нейросети, в долях кадра. label 1 — «это объект», 0 — «это не объект». */
export interface PromptPoint {
  x: number
  y: number
  label: 0 | 1
}

/** Рамка вокруг объекта, в долях кадра. */
export interface PromptBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Кадр исходника, на котором объект указан или поправлен. */
export interface Keyframe {
  frame: number
  points: PromptPoint[]
  box: PromptBox | null
  edits?: CutEdit[]
  result?: CutResult
}

export type CutEdit =
  | { kind: 'click'; point: PromptPoint; mode: 'replace' | 'add' | 'remove'; variant: number }
  | { kind: 'brush'; points: { x: number; y: number }[]; size: number; softness: number; erase: boolean }
  | { kind: 'variant'; index: number }
  | { kind: 'box'; box: PromptBox }
  | { kind: 'region'; points: { x: number; y: number }[]; tool: 'lasso' | 'pen' | 'objectBrush'; size: number; mode: 'replace' | 'add' | 'remove' }

export interface CutResult {
  /** Вероятности корректора; хранятся отдельно от непрозрачности предмета. */
  confidence?: string
  width: number
  height: number
  mask: string
  logits: string
}

/**
 * tracked — объект указан кликами и отслеживается SAM 2.1 по кадрам;
 * auto — «главный объект» кадра, который сам находит сеть матирования.
 */
export type SubjectKind = 'tracked' | 'auto'

export interface Subject {
  id: string
  /** Видеослой, которому принадлежит объект */
  clipId: string
  /** Исходный объект, от которого скопирован этот (при разрезании слоя) — по нему части склеиваются обратно */
  origin?: string
  assetId: string
  name: string
  color: string
  kind: SubjectKind
  /** Кадры исходника (включительно) — всегда совпадают с отрезком слоя */
  start: number
  end: number
  keyframes: Keyframe[]
  /** Опорный кадр — с него начинается отслеживание вперёд и назад. -1 — ещё не указан. */
  anchor: number
  /** Уточнять края (волосы, мелкие детали) сетью матирования по кропу объекта. */
  detail: boolean
  /** 0..1 — насколько далеко от контура SAM сеть матирования может менять маску. */
  edge: number
  enabled: boolean
}

export type SubjectPhase = 'idle' | 'queued' | 'tracking' | 'refining' | 'error'

export interface SubjectRuntime {
  phase: SubjectPhase
  /** Первый кадр (вперёд от опорного), который нужно пересчитать; null — всё актуально. */
  dirtyFwd: number | null
  /** Последний кадр (назад от опорного), который нужно пересчитать. */
  dirtyBwd: number | null
  done: number
  total: number
  error: string | null
}

export interface MaskPixels {
  data: Uint8Array
  width: number
  height: number
}

export const DEFAULT_MATTE: MatteSettings = {
  temporal: 0.5,
  refine: true,
  refineRadius: 5,
  refineDetail: 0.55,
  refineAmount: 0.85,
  black: 0.04,
  white: 0.96,
  choke: 0,
  feather: 0.6,
  decontaminate: 0.85,
}
