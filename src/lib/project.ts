/// Модель проекта: время слоёв, геометрия на холсте, фабрики слоёв.
import { behaviorSeed, hasBehaviors } from './behaviors'
import { withFreshKeys } from './anim'
import { effectiveHidden, effectiveMuted } from './tree'
import { frameAt } from './frames'
import { makeProps } from './props'
import { isAudioFx } from './audioFx/types'
import { makeAnim } from './enterExit'
import { sCurve } from './lineShapes'
import type { Mat4 } from './transform'
import {
  DEFAULT_MATTE,
  type AdjustClip,
  type FocusClip,
  type Asset,
  type AudioAsset,
  type AudioClip,
  type Clip,
  type ClipCommon,
  type Effect,
  type CutClip,
  type MissingAsset,
  type GroupClip,
  type ImageAsset,
  type ImageClip,
  type LightClip,
  type LightType,
  type LineClip,
  type NullClip,
  type MaskLayerClip,
  type ModelAsset,
  type ModelClip,
  type Project,
  type Prop,
  type ShapeClip,
  type SourceClip,
  type TextClip,
  type Value,
  type VideoAsset,
  type VideoClip,
} from './types'

export const canCut = (c: Clip): c is CutClip => c.kind === 'video' || c.kind === 'image'

export const DEFAULT_PROJECT_NAME = 'Без названия'

export const DEFAULT_PROJECT: Project = { width: 1080, height: 1920, quality: 1, fps: 30, fpsAuto: true, background: '#000000', motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, masterVolume: 1, guides: { x: [], y: [] } }

export const PROJECT_PRESETS: { label: string; title: string; width: number; height: number }[] = [
  { label: '9:16', title: 'Рилсы, Shorts, TikTok — 1080×1920', width: 1080, height: 1920 },
  { label: '4:5', title: 'Лента Instagram — 1080×1350', width: 1080, height: 1350 },
  { label: '1:1', title: 'Квадрат — 1080×1080', width: 1080, height: 1080 },
  { label: '16:9', title: 'Горизонтальное — 1920×1080', width: 1920, height: 1080 },
  { label: '4:3', title: 'Классический — 1440×1080', width: 1440, height: 1080 },
  { label: '21:9', title: 'Широкий — 2520×1080', width: 2520, height: 1080 },
]

/** Частоты кадров на выбор */
export const FPS_OPTIONS = [24, 25, 30, 50, 60, 120]

export const CANVAS_MIN = 16
/** Большая сторона кадра: 8K не нужен, решение пользователя */
export const CANVAS_MAX = 4096

/** Сторона своего размера: чётная (H.264 4:2:0 требует чётных), вверх, в пределах. */
export const evenSide = (v: number) => Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, Math.ceil(v / 2) * 2))

/** Качество относительно короткой стороны стандартного формата (1080 единиц). */
export const QUALITY_OPTIONS = [
  { label: 'HD', value: 2 / 3 },
  { label: 'Full HD', value: 1 },
  { label: '2K', value: 4 / 3 },
  { label: '4K', value: 2 },
]

/** Кадр не выходит за 4K и сохраняет пропорции, в том числе у широких и своих форматов. */
export function outputSize(p: Pick<Project, 'width' | 'height' | 'quality'>) {
  const q = Math.min(p.quality ?? 1, CANVAS_MAX / Math.max(p.width, p.height))
  return { width: evenSide(p.width * q), height: evenSide(p.height * q) }
}

/** Тот же формат — меняется только разрешение; другие пропорции задают новые логические единицы. */
export function customSize(p: Project, width: number, height: number): Partial<Project> {
  const w = evenSide(width)
  const h = evenSide(height)
  // Чётные стороны могут отличаться от точной пропорции не больше чем на пиксель
  const q = w / p.width
  return Math.abs(h - p.height * q) <= 1 ? { quality: q } : { width: w, height: h, quality: 1 }
}

/** Размер исходника: знакомый формат сохраняет логические единицы, остальные задают свой формат. */
export function videoSize(width: number, height: number): Partial<Project> {
  const k = Math.min(1, CANVAS_MAX / Math.max(width, height))
  const w = evenSide(width * k)
  const h = evenSide(height * k)
  const preset = PROJECT_PRESETS.find((p) => p.width * h === p.height * w)
  return preset ? { width: preset.width, height: preset.height, quality: w / preset.width } : { width: w, height: h, quality: 1 }
}

export const clipEnd = (c: Clip) => c.start + c.duration

export function isActive(c: Clip, t: number) {
  return !c.hidden && t >= c.start - 1e-4 && t < clipEnd(c) - 1e-4
}

/** Длина ролика. */
export function projectDuration(clips: Clip[]) {
  let d = 0
  for (const c of clips) d = Math.max(d, clipEnd(c))
  return d
}

/** Время исходника для момента t на таймлайне. */
export const srcTime = (c: SourceClip, t: number) => c.srcIn + (t - c.start) * c.speed
/** Обратно: момент таймлайна, в который слой показывает секунду s исходника. */
export const clipTime = (c: SourceClip, s: number) => c.start + (s - c.srcIn) / c.speed
/** Секунда исходника, на которой клип кончается. */
export const srcEnd = (c: SourceClip) => c.srcIn + c.duration * c.speed

/** Слой играет кусок файла (видео или звук) — у него есть время исходника. */
export const hasSource = (c: Clip): c is SourceClip => c.kind === 'video' || c.kind === 'audio'

/** Пределы скорости слоя */
export const SPEED_MIN = 0.1
export const SPEED_MAX = 10

/** Самая большая громкость слоя (200%) */
export const VOLUME_MAX = 2

/** У слоя есть звук (может быть выключен): звуковой слой или видео со звуком, который не убран. */
export function hasSound(c: Clip, assets: Record<string, Asset>): boolean {
  if (c.kind === 'audio') {
    const a = assets[c.assetId]
    return a?.kind === 'audio' || (a?.kind === 'video' && a.hasAudio)
  }
  if (c.kind !== 'video' || c.noAudio) return false
  const a = assets[c.assetId]
  return a?.kind === 'video' && a.hasAudio
}

export const volumeProp = (c: Clip) => c.props.volume as Prop<number>

/** Громкость хоть где-то больше нуля (с учётом ключей). */
export function hasVolume(c: Clip) {
  const p = volumeProp(c)
  if (!p) return false
  return hasBehaviors(p) || (p.keys.length ? p.keys.some((k) => k.v > 0) : p.v > 0)
}

/** Слой сейчас слышно: звук есть, не выключен и не скрыт (сам или через группу), громкость больше нуля. */
export const audible = (clips: Clip[], c: Clip, assets: Record<string, Asset>): boolean =>
  hasSource(c) && hasSound(c, assets) && !effectiveMuted(clips, c) && !effectiveHidden(clips, c) && hasVolume(c)

/** Потерянные файлы, которые нужны слоям. */
export function lostAssets(clips: Clip[], assets: Record<string, Asset>): MissingAsset[] {
  // Вызывается на каждое изменение стора: обычно потерянных нет, и считать слои незачем
  const lost = Object.values(assets).filter((a): a is MissingAsset => a.kind === 'missing')
  if (!lost.length) return lost
  const used = new Set(clips.flatMap((c) => ('assetId' in c ? [c.assetId] : [])))
  return lost.filter((a) => used.has(a.id))
}

/** Длина файла, с: у потерянного — из его описания. null — у файла нет длины. */
export function sourceDuration(a: Asset | undefined): number | null {
  if (a?.kind === 'video' || a?.kind === 'audio') return a.duration
  return a?.kind === 'missing' && (a.meta.kind === 'video' || a.meta.kind === 'audio') ? a.meta.duration : null
}

/** Отрезок кадров исходника, который занимает видеослой. */
export function clipFrameRange(c: VideoClip, a: VideoAsset): [number, number] {
  const first = frameAt(a.frameTimes, c.srcIn + 1e-4)
  // Последний показанный кадр — тот, что начинается раньше конца клипа (на полкадра — с запасом на неточные метки)
  const last = frameAt(a.frameTimes, Math.max(c.srcIn, srcEnd(c) - 0.5 / (a.fps || 30)))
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

/** Рамка слоя для выделения и попадания: прямоугольник в координатах слоя и матрица в мир. */
export interface ClipBox {
  id: string
  /** Края слоя при масштабе 100%, пиксели проекта; (0,0) — центр слоя, у группы — её опорная ось */
  x0: number
  y0: number
  x1: number
  y1: number
  /** Группы сверху вниз, в которых лежит слой */
  path: string[]
  /** Рамка группы: объединение рамок содержимого, в попадании не участвует */
  group: boolean
  /** Опорная точка в пикселях проекта и в координатах слоя */
  pivot: [number, number]
  anchor: [number, number]
  /** Углы на экране, с учётом перспективы */
  quad: [number, number][]
  outline?: [number, number][]
  /** Матрица в мир */
  m4: Mat4
  /** Номер сцены: подряд идущие в стопке слои пересекаются друг с другом, отдельные сцены — нет */
  batch: number
  /** Линия: попадание по её точкам (x, y, полутолщина в единицах слоя), а не по рамке */
  line?: Float32Array
  lineFill?: boolean
  /** Матрица самого слоя, если рамка на другой плоскости: у линии с глубиной рамка смотрит на камеру */
  layer?: Mat4
  /** 3D-модель: попадание по её силуэту, а не по рамке */
  mesh?: { asset: string; matrix: Mat4 }
}

/** Углы рамки в пикселях проекта: по часовой от левого верхнего. */
export const boxQuad = (b: ClipBox): [number, number][] => b.quad

// ---------------- фабрики ----------------

let counter = 0
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(++counter).toString(36)}`

const common: Omit<ClipCommon, 'id' | 'name' | 'start' | 'duration' | 'props'> = {
  /** Дорожку и цвет назначает addClip */
  track: '',
  parent: null,
  link: null,
  follow: null,
  followPath: null,
  color: '',
  animIn: 0,
  morph: null,
  enter: null,
  exit: null,
  hidden: false,
  locked: false,
  material: { receivesLight: true, castsShadow: true, receivesShadow: true },
  scaleLock: true,
  tool3d: false,
  depthRange: null,
  depthFocus: 'camera',
  effects: [],
  fxOn: true,
  fxTarget: 'self',
  masks: [],
  matteFrom: null,
  motionBlur: false,
  blend: 'normal',
}

type KindFields = { [K in Clip['kind']]: Omit<Extract<Clip, { kind: K }>, keyof ClipCommon | 'kind' | 'assetId'> }

/** Поля, которые есть только у этого типа слоя. По этим значениям слой и создаётся, и открывается из старого проекта. */
const KIND_FIELDS: KindFields = {
  video: { srcIn: 0, speed: 1, keepPitch: true, srcOut: null, muted: false, noAudio: false, cutout: null, fadeIn: 0, fadeOut: 0, motion: null, tracks: [], reframe: null },
  audio: { srcIn: 0, speed: 1, keepPitch: true, srcOut: null, muted: false, fadeIn: 0, fadeOut: 0 },
  image: { cutout: null },
  text: { counter: null, accent: null, text: 'Текст', fontFamily: 'Montserrat', fontWeight: 900, italic: false, align: 'center', uppercase: false, textPath: 'none', ringBack: 'dim', pathLine: null, pathClosed: false, pathEnds: 'hide', pathFit: false, pathInside: false, pathUpright: false, pathAnchor: 'baseline', pathReverse: false, pathRunEnd: 'stop', words: null, wordIndex: -1, subtitleMode: 'phrase', fillPaint: { on: true, mode: 'solid', stops: [] }, strokePaint: { on: true, mode: 'solid', stops: [] }, strokeDir: 'path' },
  shape: { geom: { kind: 'rect' }, fillPaint: { on: true, mode: 'solid', stops: [] }, strokePaint: { on: true, mode: 'solid', stops: [] }, strokeDir: 'path' },
  line: { path: { points: [], closed: false }, fillOn: false, fillPaint: { on: true, mode: 'solid', stops: [] }, cap: 'round', heads: { start: 'none', end: 'none' }, headsReveal: 'ride', stroke: null, strokePaint: { on: true, mode: 'solid', stops: [] }, pins: [] },
  group: { muted: false, subtitles: null, proximity: null, carousel: null, compound: null },
  light: { lightType: 'point', castShadow: false },
  adjust: { scope: 'all', scopeTrack: null, area: false },
  null: { iconWhenSelected: false },
  mask: {},
  focus: { aims: [], spot: [0.5, 0.5], bokehShape: 'disc' },
  model: { anim: null, animLoop: 'repeat', modelEnv: 'studio', floor: false, floorSpace: 'world' },
}

/** Значения по умолчанию для полей слоя, кроме свойств: для открытия сохранённого проекта. */
export const clipDefaults = (kind: Clip['kind']) => ({ ...common, name: '', start: 0, duration: 3, ...KIND_FIELDS[kind] })

export function newVideoClip(project: Project, asset: VideoAsset, start: number, partial: Partial<VideoClip> = {}, values: Record<string, Value> = {}): VideoClip {
  return {
    ...common,
    id: newId('v'),
    kind: 'video',
    name: asset.name.replace(/\.[^.]+$/, ''),
    assetId: asset.id,
    start,
    duration: asset.duration,
    ...KIND_FIELDS.video,
    props: makeProps('video', project, values),
    ...partial,
  }
}

/**
 * Звуковая часть слоя: громкость, панорама, звуковые эффекты с параметрами и поведениями этих чисел.
 * Переходит к звуковому слою при отделении и обратно к видео при соединении.
 */
export function soundPart(c: Clip): { effects: Effect[]; props: Record<string, Prop> } {
  const effects = c.effects.filter((e) => isAudioFx(e.type))
  const own = (path: string) => path === 'volume' || path === 'pan' || effects.some((e) => path.startsWith(`fx:${e.type}:${e.id}.`))
  const behaviors = Object.entries(c.props).flatMap(([path, p]) => (own(path) ? (p.behaviors ?? []).map((b) => `bh:${b.type}:${b.id}.`) : []))
  return { effects, props: Object.fromEntries(Object.entries(c.props).filter(([path]) => own(path) || behaviors.some((b) => path.startsWith(b)))) }
}

/** Звук видеослоя отдельным слоем — с тем же временем, исходником, громкостью, панорамой, появлением и звуковыми эффектами. */
export function newAudioClip(project: Project, v: VideoClip, partial: Partial<AudioClip> = {}): AudioClip {
  const sound = soundPart(v)
  return withFreshKeys<AudioClip>({
    ...common,
    id: newId('s'),
    kind: 'audio',
    name: `${v.name.replace(/ · вырез$/, '')} · звук`,
    assetId: v.assetId,
    start: v.start,
    duration: v.duration,
    srcIn: v.srcIn,
    speed: v.speed,
    keepPitch: v.keepPitch,
    srcOut: v.srcOut,
    animIn: v.animIn,
    muted: v.muted,
    hidden: v.hidden,
    fadeIn: v.fadeIn,
    fadeOut: v.fadeOut,
    fxOn: v.fxOn,
    effects: sound.effects,
    props: { ...makeProps('audio', project), ...sound.props },
    ...partial,
  })
}

export function newSoundClip(project: Project, asset: AudioAsset, start: number, partial: Partial<AudioClip> = {}): AudioClip {
  return { ...common, ...KIND_FIELDS.audio, id: newId('s'), kind: 'audio', name: asset.name.replace(/\.[^.]+$/, ''), assetId: asset.id, start, duration: asset.duration, props: makeProps('audio', project), ...partial }
}

export function newImageClip(project: Project, asset: ImageAsset, start: number, partial: Partial<ImageClip> = {}, values: Record<string, Value> = {}): ImageClip {
  return {
    ...common,
    id: newId('i'),
    kind: 'image',
    ...KIND_FIELDS.image,
    name: asset.name.replace(/\.[^.]+$/, ''),
    assetId: asset.id,
    start,
    duration: 3,
    props: makeProps('image', project, { scale: [0.6, 0.6, 1], ...values }),
    ...partial,
  }
}

/** Сторона рамки модели при масштабе 100%: меньшая сторона кадра, в любом формате. */
export const modelSide = (p: Pick<Project, 'width' | 'height'>) => Math.min(p.width, p.height)

/** Модель в центре кадра на половину меньшей стороны, чуть повёрнута: объём читается сразу. */
export function newModelClip(project: Project, asset: ModelAsset, start: number, partial: Partial<ModelClip> = {}, values: Record<string, Value> = {}): ModelClip {
  return {
    ...common,
    id: newId('o'),
    kind: 'model',
    ...KIND_FIELDS.model,
    name: asset.name.replace(/\.[^.]+$/, ''),
    assetId: asset.id,
    start,
    duration: 5,
    props: makeProps('model', project, { scale: [0.5, 0.5, 1], rotation: [12, 28, 0], ...values }),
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
    ...KIND_FIELDS.shape,
    name: 'Фигура',
    start,
    duration: 3,
    props: makeProps('shape', project, { size: [Math.round(m * 0.5), Math.round(m * 0.3), 0], radius: Math.round(m * 0.03), ...values }),
    ...partial,
  }
}

/** Линия: плавная S-кривая через кадр, в любом формате, и сразу прорисовка за секунду. */
export function newLineClip(project: Project, start: number, partial: Partial<LineClip> = {}, values: Record<string, Value> = {}): LineClip {
  const m = Math.min(project.width, project.height)
  return {
    ...common,
    id: newId('w'),
    kind: 'line',
    ...KIND_FIELDS.line,
    name: partial.path?.closed ? 'Своя фигура' : 'Линия',
    start,
    duration: 3,
    path: sCurve(project.width, project.height),
    enter: makeAnim('draw', Math.round(project.fps || 30)),
    props: makeProps('line', project, { strokeWidth: Math.max(1, Math.round(m * 0.016)), waveLength: Math.round(m * 0.16), ...values }),
    ...partial,
  }
}

/** Папка для слоёв. */
export function newGroupClip(project: Project, start: number, partial: Partial<GroupClip> = {}, values: Record<string, Value> = {}): GroupClip {
  return {
    ...common,
    id: newId('g'),
    kind: 'group',
    name: 'Папка',
    ...KIND_FIELDS.group,
    start,
    duration: 5,
    props: makeProps('group', project, values),
    ...partial,
  }
}

export function newNullClip(project: Project, start: number, partial: Partial<NullClip> = {}, values: Record<string, Value> = {}): NullClip {
  return { ...common, ...KIND_FIELDS.null, id: newId('n'), kind: 'null', name: 'Null', start, duration: 5, props: makeProps('null', project, values), ...partial }
}

/** Фокус камеры: слой без картинки, поверх всего. */
export function newFocusClip(project: Project, start: number, partial: Partial<FocusClip> = {}, values: Record<string, Value> = {}): FocusClip {
  return { ...common, ...KIND_FIELDS.focus, id: newId('f'), kind: 'focus', name: 'Фокус камеры', start, duration: 5, props: makeProps('focus', project, values), ...partial }
}

/** Слой «Маска» по центру кадра: картинка размером с кадр, её ограничивают маски. */
export function newMaskLayerClip(project: Project, start: number, partial: Partial<MaskLayerClip> = {}, values: Record<string, Value> = {}): MaskLayerClip {
  return { ...common, ...KIND_FIELDS.mask, id: newId('m'), kind: 'mask', name: 'Маска', start, duration: 5, props: makeProps('mask', project, values), ...partial }
}

/** Корректирующий слой: занимает весь кадр, поэтому свойство одно — непрозрачность. */
export function newAdjustClip(project: Project, start: number, partial: Partial<AdjustClip> = {}): AdjustClip {
  return {
    ...common,
    ...KIND_FIELDS.adjust,
    id: newId('a'),
    kind: 'adjust',
    name: 'Корректирующий слой',
    start,
    duration: 5,
    props: makeProps('adjust', project),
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
    name: textName(partial.text ?? KIND_FIELDS.text.text),
    start,
    duration: 3,
    ...KIND_FIELDS.text,
    props: makeProps('text', project, { position: [project.width / 2, project.height * 0.3, 0], fontSize: size, ...values }),
    ...partial,
  }
}

/**
 * Копия слоя: новый id, новые id ключей, цвет назначит тот, кто кладёт её в проект.
 * Части разреза копиями не считаются — они остаются тем же объектом с тем же цветом.
 */
export function cloneClip<C extends Clip>(c: C, partial: Partial<C> = {}): C {
  const counter = c.kind === 'text' && c.counter ? { counter: { ...c.counter, seed: c.counter.seed ?? behaviorSeed(c.id) } } : {}
  return withFreshKeys<C>({ ...c, ...counter, id: newId(c.kind[0]), color: '', ...partial }, true)
}

export const newCutout = () => ({ applied: false, matte: { ...DEFAULT_MATTE } })

export const clipLabel = (c: Clip) => c.name || (c.kind === 'text' ? 'Пустой текст' : 'Без названия')
