/// Вход рендера: что и когда рисовать. Один и тот же у превью и экспорта.
import type { SpaceView } from '../lib/space'
import type { Asset, Clip, Project, Subject, VideoClip } from '../lib/types'

export interface SceneVideo {
  image: TexImageSource
  /** Меняется, когда в источнике новый кадр */
  key: string | number
  /** Кадр исходника, который сейчас в image (для маски) */
  frame: number
  width: number
  height: number
}

export interface Scene {
  project: Project
  clips: Clip[]
  assets: Record<string, Asset>
  subjects: Subject[]
  /** Время кадра (renderTime): превью и экспорт показывают одни и те же кадры проекта */
  time: number
  /** Размер вывода в пикселях (превью может быть меньше проекта) */
  W: number
  H: number
  /** time — другой момент (догон памяти эффектов со следом); не задан — время сцены */
  video: (clip: VideoClip, time?: number) => SceneVideo | null
  /** Кадр рисуется только ради памяти прошлых кадров (FrameRenderer.warmUp) */
  warm?: boolean
  /** Обычный кадр холста, который можно сохранить для повторного показа */
  cachePreview?: boolean
  /** Фоновый просчёт сохраняет кадр, оставляя холст на плейхеде */
  background?: boolean
  /** false — готовый кадр показать можно, а новый не сохранять (смаз упрощён ради скорости воспроизведения) */
  cacheKeep?: boolean
  /** Кадр плейхеда: кэш вытесняет самые дальние от него */
  cacheFocus?: number
  /** Холст редактора использует номера кадров исходников как ключи текстур */
  preview?: boolean
  playing?: boolean
  /** Экспорт до 2K: собрать вдвое крупнее, усреднить до вывода */
  supersample?: boolean
  /** Вид редактора. Не задан — кадр, как в экспорте */
  view?: SpaceView
  /** Размер окна свободного вида в пикселях проекта: оно шире кадра */
  viewSize?: { width: number; height: number }
  /** Сетка пола: только в редакторе, в экспорт не попадает */
  grid?: boolean
  /** Подсветка резкой зоны фокуса камеры, пока тянут его ползунки или прицел: только в редакторе */
  peaking?: boolean
  /** Сколько сэмплов смаза на пиксель при воспроизведении, если иначе не держится 60 fps. Не задано — полное качество */
  blurMax?: number
}
