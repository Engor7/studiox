/// Модель проекта: время слоёв, геометрия на холсте, фабрики слоёв.
import { withFreshKeys } from './anim'
import { effectiveHidden, effectiveMuted } from './tree'
import { frameAt } from './frames'
import { makeProps } from './props'
import type { Affine, Mat4 } from './transform'
import {
  DEFAULT_MATTE,
  type Asset,
  type AudioClip,
  type CameraClip,
  type Clip,
  type GroupClip,
  type ImageAsset,
  type ImageClip,
  type LightClip,
  type LightType,
  type Project,
  type Prop,
  type ShapeClip,
  type SourceClip,
  type TextClip,
  type Value,
  type VideoAsset,
  type VideoClip,
} from './types'

export const DEFAULT_PROJECT: Project = { width: 1080, height: 1920, fps: 30, background: '#000000', motionBlur: true, shutterAngle: 180, shutterPhase: -90 }

export const PROJECT_PRESETS: { label: string; title: string; width: number; height: number }[] = [
  { label: '9:16', title: 'Рилсы, Shorts, TikTok — 1080×1920', width: 1080, height: 1920 },
  { label: '4:5', title: 'Лента Instagram — 1080×1350', width: 1080, height: 1350 },
  { label: '1:1', title: 'Квадрат — 1080×1080', width: 1080, height: 1080 },
  { label: '16:9', title: 'Горизонтальное — 1920×1080', width: 1920, height: 1080 },
]

export const clipEnd = (c: Clip) => c.start + c.duration

export function isActive(c: Clip, t: number) {
  return !c.hidden && t >= c.start - 1e-4 && t < clipEnd(c) - 1e-4
}

/** Длина ролика: камера её не задаёт, она сама идёт через весь ролик. */
export function projectDuration(clips: Clip[]) {
  let d = 0
  for (const c of clips) if (c.kind !== 'camera') d = Math.max(d, clipEnd(c))
  return d
}

/** Время исходника для момента t на таймлайне. */
export const srcTime = (c: SourceClip, t: number) => c.srcIn + (t - c.start)

/** Слой играет кусок файла (видео или звук) — у него есть время исходника. */
export const hasSource = (c: Clip): c is SourceClip => c.kind === 'video' || c.kind === 'audio'

/** Самая большая громкость слоя (200%) */
export const VOLUME_MAX = 2

/** У слоя есть звук (может быть выключен): звуковой слой или видео со звуком, который не убран. */
export function hasSound(c: Clip, assets: Record<string, Asset>): boolean {
  if (c.kind === 'audio') return true
  if (c.kind !== 'video' || c.noAudio) return false
  const a = assets[c.assetId]
  return a?.kind === 'video' && a.hasAudio
}

export const volumeProp = (c: Clip) => c.props.volume as Prop<number>

/** Громкость хоть где-то больше нуля (с учётом ключей). */
export function hasVolume(c: Clip) {
  const p = volumeProp(c)
  if (!p) return false
  return p.keys.length ? p.keys.some((k) => k.v > 0) : p.v > 0
}

/** Слой сейчас слышно: звук есть, не выключен и не скрыт (сам или через группу), громкость больше нуля. */
export const audible = (clips: Clip[], c: Clip, assets: Record<string, Asset>): boolean =>
  hasSource(c) && hasSound(c, assets) && !effectiveMuted(clips, c) && !effectiveHidden(clips, c) && hasVolume(c)

/** Отрезок кадров исходника, который занимает видеослой. */
export function clipFrameRange(c: VideoClip, a: VideoAsset): [number, number] {
  const first = frameAt(a.frameTimes, c.srcIn + 1e-4)
  // Последний показанный кадр — тот, что начинается раньше конца клипа (на полкадра — с запасом на неточные метки)
  const last = frameAt(a.frameTimes, Math.max(c.srcIn, c.srcIn + c.duration - 0.5 / (a.fps || 30)))
  return [first, Math.max(first, last)]
}

// ---------------- геометрия ----------------

/** Размер медиа на холсте при scale = 1: вписано целиком (contain). */
export function baseSize(asset: { width: number; height: number }, p: Project) {
  const k = Math.min(p.width / asset.width, p.height / asset.height)
  return { w: asset.width * k, h: asset.height * k }
}

/** Масштаб, при котором медиа заполняет холст целиком (cover). */
export function coverScale(asset: { width: number; height: number }, p: Project) {
  const contain = Math.min(p.width / asset.width, p.height / asset.height)
  const cover = Math.max(p.width / asset.width, p.height / asset.height)
  return cover / contain
}

// ---------------- рамка слоя ----------------

/** Рамка слоя для выделения и попадания: прямоугольник в координатах слоя и матрица в пиксели проекта. */
export interface ClipBox {
  id: string
  /** Края слоя при масштабе 100%, пиксели проекта; (0,0) — центр слоя, у группы — её опорная ось */
  x0: number
  y0: number
  x1: number
  y1: number
  m: Affine
  /** Группы сверху вниз, в которых лежит слой */
  path: string[]
  /** Рамка группы: объединение рамок содержимого, в попадании не участвует */
  group: boolean
  /** Опорная точка в пикселях проекта и в координатах слоя */
  pivot: [number, number]
  anchor: [number, number]
  /** Углы на экране: у 3D-слоя — с учётом перспективы */
  quad: [number, number][]
  /** Слой живёт в пространстве: 3D сам или лежит на плоскости 3D-группы */
  spatial: boolean
  /** Матрица в мир (у 2D-слоя — плоская) */
  m4: Mat4
  /** Номер сцены: подряд идущие в стопке 3D-слои пересекаются друг с другом, отдельные сцены — нет */
  batch: number
}

/** Углы рамки в пикселях проекта: по часовой от левого верхнего. */
export const boxQuad = (b: ClipBox): [number, number][] => b.quad

// ---------------- фабрики ----------------

let counter = 0
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(++counter).toString(36)}`

const common = {
  /** Дорожку и цвет назначает addClip */
  track: '',
  parent: null,
  color: '',
  animIn: 0,
  hidden: false,
  locked: false,
  // Любой слой сразу в пространстве; false — закреплён в кадре
  is3D: true,
  material: { receivesLight: true, castsShadow: true, receivesShadow: true },
  scaleLock: true,
  effects: [],
  fxOn: true,
  motionBlur: false,
}

export function newVideoClip(project: Project, asset: VideoAsset, start: number, partial: Partial<VideoClip> = {}, values: Record<string, Value> = {}): VideoClip {
  return {
    ...common,
    id: newId('v'),
    kind: 'video',
    name: asset.name.replace(/\.[^.]+$/, ''),
    assetId: asset.id,
    start,
    duration: asset.duration,
    srcIn: 0,
    muted: false,
    noAudio: false,
    cutout: null,
    props: makeProps('video', project, values),
    ...partial,
  }
}

/** Звук видеослоя отдельным слоем — с тем же временем, исходником и громкостью (вместе с её ключами). */
export function newAudioClip(project: Project, v: VideoClip, partial: Partial<AudioClip> = {}): AudioClip {
  return withFreshKeys<AudioClip>({
    ...common,
    id: newId('s'),
    kind: 'audio',
    name: `${v.name.replace(/ · вырез$/, '')} · звук`,
    assetId: v.assetId,
    start: v.start,
    duration: v.duration,
    srcIn: v.srcIn,
    animIn: v.animIn,
    muted: v.muted,
    hidden: v.hidden,
    props: { ...makeProps('audio', project), volume: v.props.volume },
    ...partial,
  })
}

export function newImageClip(project: Project, asset: ImageAsset, start: number, partial: Partial<ImageClip> = {}, values: Record<string, Value> = {}): ImageClip {
  return {
    ...common,
    id: newId('i'),
    kind: 'image',
    name: asset.name.replace(/\.[^.]+$/, ''),
    assetId: asset.id,
    start,
    duration: 3,
    props: makeProps('image', project, { scale: [0.6, 0.6, 1], ...values }),
    ...partial,
  }
}

/** Фигура: прямоугольник со скруглением. По умолчанию — по центру холста, заметного размера, в любом формате. */
export function newShapeClip(project: Project, start: number, partial: Partial<ShapeClip> = {}, values: Record<string, Value> = {}): ShapeClip {
  const m = Math.min(project.width, project.height)
  return {
    ...common,
    id: newId('f'),
    kind: 'shape',
    name: 'Фигура',
    start,
    duration: 3,
    props: makeProps('shape', project, { size: [Math.round(m * 0.5), Math.round(m * 0.3), 0], radius: Math.round(m * 0.03), ...values }),
    ...partial,
  }
}

/** Группа; без содержимого — это пустой слой. */
export function newGroupClip(project: Project, start: number, partial: Partial<GroupClip> = {}, values: Record<string, Value> = {}): GroupClip {
  return {
    ...common,
    id: newId('g'),
    kind: 'group',
    name: 'Группа',
    muted: false,
    start,
    duration: 5,
    props: makeProps('group', project, values),
    ...partial,
  }
}

/** Камера одна на весь ролик: стартует с параметрами камеры по умолчанию, поэтому кадр не прыгает. */
export function newCameraClip(project: Project, start: number, partial: Partial<CameraClip> = {}, values: Record<string, Value> = {}): CameraClip {
  return {
    ...common,
    id: newId('c'),
    kind: 'camera',
    name: 'Камера',
    useTarget: true,
    start,
    duration: 5,
    props: makeProps('camera', project, values),
    ...partial,
  }
}

const LIGHT_NAME: Record<LightType, string> = { ambient: 'Окружающий свет', directional: 'Направленный свет', point: 'Точечный свет', spot: 'Прожектор' }

export const lightName = (t: LightType) => LIGHT_NAME[t]

/** Свет: новый источник сразу освещает сцену, прожектор и направленный — с тенями. */
export function newLightClip(project: Project, start: number, lightType: LightType, partial: Partial<LightClip> = {}, values: Record<string, Value> = {}): LightClip {
  return {
    ...common,
    id: newId('l'),
    kind: 'light',
    name: LIGHT_NAME[lightType],
    lightType,
    castShadow: lightType === 'spot' || lightType === 'directional',
    start,
    duration: 5,
    props: makeProps('light', project, lightType === 'ambient' ? { intensity: 0.4, ...values } : values),
    ...partial,
  }
}

/** Название текстового слоя по его тексту. */
export const textName = (text: string) => text.split('\n')[0].slice(0, 40) || 'Текст'

export function newTextClip(project: Project, start: number, partial: Partial<TextClip> = {}, values: Record<string, Value> = {}): TextClip {
  const size = Math.round((220 * Math.min(project.width, project.height)) / 1080)
  return {
    ...common,
    id: newId('t'),
    kind: 'text',
    name: textName(partial.text ?? 'ТЕКСТ'),
    start,
    duration: 3,
    text: 'ТЕКСТ',
    fontFamily: 'Montserrat',
    fontWeight: 900,
    italic: false,
    align: 'center',
    uppercase: true,
    props: makeProps('text', project, { position: [project.width / 2, project.height * 0.3, 0], fontSize: size, ...values }),
    ...partial,
  }
}

/**
 * Копия слоя: новый id, новые id ключей, цвет назначит тот, кто кладёт её в проект.
 * Части разреза копиями не считаются — они остаются тем же объектом с тем же цветом.
 */
export function cloneClip<C extends Clip>(c: C, partial: Partial<C> = {}): C {
  return withFreshKeys<C>({ ...c, id: newId(c.kind[0]), color: '', ...partial })
}

export const newCutout = () => ({ applied: false, matte: { ...DEFAULT_MATTE } })

export const clipLabel = (c: Clip) => c.name || (c.kind === 'text' ? 'Пустой текст' : 'Без названия')
