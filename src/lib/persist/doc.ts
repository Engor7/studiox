/// Документ проекта: то, что пишется на диск, и обратно. Снимок — только ссылки на неизменяемое состояние, поэтому дешёвый.
/// Всё, что читается из документа, идёт через revive*: старый проект открывается, даже если полей тогда ещё не было.
import { NIBS, GESTURES } from '../writeOn'
import { reactions, type Reaction } from '../proximity'
import { reviveCounter } from '../counter'
import { subjectColor } from '../subjectColors'
import { reviveFollow, reviveLinePins, reviveReframe, reviveTracks, TRACK_R } from '../trackData'
import { reviveMotion } from '../stabPath'
import { axisPath } from '../propAxes'
import { propDef } from '../props'
import { layoutDefs } from '../layout'
import { allCarDefs, CAR_EDGES, CAR_ORDERS, CAR_STARTS, CAR_SWIPES } from '../carousel/defs'
import { migrateCarouselMotion } from '../carousel/legacy'
import { migrateDof } from '../depth'
import { ANIM_NEUTRAL, TEXT_COLOR_MODES, canAnimate, makeAnim, type AnimFinish, type AnimVia } from '../enterExit'
import { EASE_FNS } from '../ease'
import { canCut, clipDefaults, DEFAULT_PROJECT, DEFAULT_PROJECT_NAME, hasSource, newId, SPEED_MAX, SPEED_MIN, VOLUME_MAX } from '../project'
import { isPathValue } from '../bezier'
import { allMasks, defsOfKind, defValue, effectDefs, maskDefs, paintDefs, type PropDef } from '../props'
import { isPainted, revivePaint } from '../paint'
import { BLEND_MODES, DEFAULT_MATTE, type Asset, type AssetMeta, type BokehShape, type Carousel, type Clip, type Ease, type Effect, type LayerMask, type LineClip, type ModelClip, type Project, type Prop, type Subject, type Value } from '../types'
import { lineName } from '../vectorShape'
import { effectDef } from '../../render/effects'
import { INK_WASH_VALUES } from '../../render/effects/ink'
import { LABEL_W_MAX, LABEL_W_MIN, type GraphMode, type MarkRange, type RowView } from '../../store/editor'
import type { SubjectWork } from '../engine'
import type { SpaceView } from '../space'
import type { StageView } from '../stageView'
import { sanitizeLinks } from '../transform'
import { sanitizeMattes } from '../matte'
import { normalize, trimFocusOverlaps } from '../tracks'
import { REMOVED_FINISH } from '../../render/effects/ascii/styles'
import { migrateParticles } from '../../render/effects/ascii/migrate'
import { reviveGuides, reviveOverlay, type OverlaySettings } from '../overlays'
import { isLineHead } from '../lineHeads'
import { reviveSubtitles, reviveWords } from '../subtitles'

export const DOC_VERSION = 1

/** Вид редактора: с него и продолжается работа. В отмену не попадает. */
export interface DocUi {
  time: number
  selection: string[]
  keySelection: string[]
  rowView: Record<string, RowView>
  sectionOpen: Record<string, boolean>
  zoom: number | null
  timelineScroll: { x: number; y: number }
  stageView: StageView
  space: SpaceView
  graphOpen: boolean
  graphMode: GraphMode
  /** Свойства, выбранные для графиков */
  graphFocus: string[] | null
  labelWidth: number
  range: MarkRange | null
  snapping: boolean
  loopPlayback: boolean
  previewQuality: 1 | 0.5 | 0.25
  showGuides: boolean
  overlay: OverlaySettings
}

export interface Doc {
  version: number
  /** Растёт с каждой записью: при чтении побеждает самый свежий целый документ */
  seq: number
  savedAt: number
  /** Название проекта */
  name: string
  /** Есть правки, которых нет в папке проекта */
  unsaved: boolean
  /** Имена файлов в media/ папки проекта по id файла */
  media: Record<string, string>
  project: Project
  clips: Clip[]
  subjects: Subject[]
  /** Что объектам осталось пересчитать */
  work: Record<string, SubjectWork>
  assets: Record<string, AssetMeta>
  ui: DocUi
}

// ---------------- запись ----------------

/** Описание файла без самого файла. У потерянного описание уже есть. */
export function assetMeta(a: Asset): AssetMeta {
  if (a.kind === 'missing') return a.meta
  const file = { size: a.file.size, mime: a.file.type, lastModified: a.file.lastModified }
  if (a.kind === 'image') {
    const { file: _f, bitmap: _b, ...meta } = a
    return { ...meta, ...file }
  }
  if (a.kind === 'audio') {
    const { file: _f, url: _u, ...meta } = a
    return { ...meta, ...file }
  }
  if (a.kind === 'model') {
    const { file: _f, ...meta } = a
    return { ...meta, ...file }
  }
  const { file: _f, url: _u, frameTimes: _t, ...meta } = a
  return { ...meta, ...file }
}

export interface DocSource extends Omit<DocUi, 'keySelection' | 'graphFocus'> {
  projectName: string
  unsaved: boolean
  project: Project
  clips: Clip[]
  subjects: Subject[]
  assets: Record<string, Asset>
  keySelection: ReadonlySet<string>
  graphFocus: { items: string[] } | null
}

export function toDoc(s: DocSource, seq: number, work: Doc['work'], media: Doc['media']): Doc {
  const assets: Record<string, AssetMeta> = {}
  for (const id in s.assets) assets[id] = assetMeta(s.assets[id])
  return {
    version: DOC_VERSION,
    seq,
    savedAt: Date.now(),
    name: s.projectName,
    unsaved: s.unsaved,
    media,
    project: s.project,
    clips: s.clips,
    subjects: s.subjects,
    work,
    assets,
    ui: {
      time: s.time,
      selection: s.selection,
      keySelection: [...s.keySelection],
      rowView: s.rowView,
      sectionOpen: s.sectionOpen,
      zoom: s.zoom,
      timelineScroll: s.timelineScroll,
      stageView: s.stageView,
      space: s.space,
      graphOpen: s.graphOpen,
      graphMode: s.graphMode,
      graphFocus: s.graphFocus?.items ?? null,
      labelWidth: s.labelWidth,
      range: s.range,
      snapping: s.snapping,
      loopPlayback: s.loopPlayback,
      previewQuality: s.previewQuality,
      showGuides: s.showGuides,
      overlay: s.overlay,
    },
  }
}

// ---------------- чтение ----------------

/** Переход документа на следующую версию: ключ — с какой версии. Новых версий пока не было. */
const MIGRATIONS: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>> = {}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

function validEase(e: unknown, depth = 0): e is Ease {
  if (!isObj(e) || depth > 8) return false
  if (e.kind === 'linear' || e.kind === 'hold') return true
  if (e.kind === 'fn') return typeof e.fn === 'string' && Object.hasOwn(EASE_FNS, e.fn)
  if (e.kind === 'bezier') return ['x1', 'y1', 'x2', 'y2'].every(k => Number.isFinite(e[k]))
  if (e.kind !== 'finish' || !isObj(e.finish) || !validEase(e.base, depth + 1)) return false
  return ['none', 'overshoot', 'spring', 'bounce'].includes(String(e.finish.kind)) && ['amount', 'count', 'span', 'damping'].every(k => Number.isFinite((e.finish as Record<string, unknown>)[k]))
}
const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d)

function reviveProp(raw: unknown, d: PropDef, project: Project): Prop {
  const fallback = (): Value => {
    const v = defValue(d, project)
    return Array.isArray(v) ? ([...v] as Value) : v
  }
  if (!isObj(raw)) return { v: fallback(), keys: [] }
  if (d.path === 'lineDepth') return reviveDepth(raw)
  if (d.type === 'path') return revivePath(raw)
  const keys = Array.isArray(raw.keys) ? raw.keys.filter((k) => isObj(k) && typeof k.f === 'number' && k.v !== undefined && k.v !== null).map((k) => ({ ...k, id: typeof k.id === 'string' ? k.id : newId('e'), ease: isObj(k.ease) ? k.ease : { kind: 'linear' } })) : []
  return { ...raw, v: raw.v === undefined || raw.v === null ? fallback() : raw.v, keys } as Prop
}

/** Контур: длина кратна точке и одна у значения и всех ключей. Иначе ключи убираются, значение остаётся, если оно цело. */
function revivePath(raw: Record<string, unknown>): Prop {
  const v = isPathValue(raw.v) ? raw.v : []
  const list = Array.isArray(raw.keys) ? raw.keys : []
  const ok = list.every((k) => isObj(k) && typeof k.f === 'number' && isPathValue(k.v) && k.v.length === v.length)
  const keys = ok ? list.map((k) => ({ ...k, id: typeof k.id === 'string' ? k.id : newId('e'), ease: isObj(k.ease) ? k.ease : { kind: 'linear' } })) : []
  return { v, keys } as Prop
}

/** Глубина точек линии: по числу на точку, одна длина у значения и всех ключей. Несовпадение с точками добивается нулями при чтении. */
function reviveDepth(raw: Record<string, unknown>): Prop {
  const ok = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x))
  const v = ok(raw.v) ? raw.v : []
  const list = Array.isArray(raw.keys) ? raw.keys : []
  const keys = list.every((k) => isObj(k) && typeof k.f === 'number' && ok(k.v) && k.v.length === v.length)
    ? list.map((k) => ({ ...k, id: typeof k.id === 'string' ? k.id : newId('e'), ease: isObj(k.ease) ? k.ease : { kind: 'linear' } })) : []
  return { v, keys } as Prop
}

const MASK_KINDS = new Set(['rect', 'ellipse', 'linear', 'path', 'brush', 'draw', 'depth'])
const MASK_MODES = new Set(['add', 'subtract', 'intersect'])

/** Маски: непонятные пропускаются, поля по умолчанию. */
function reviveMasks(raw: unknown): LayerMask[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((m) => {
    if (!isObj(m) || typeof m.id !== 'string' || !MASK_KINDS.has(m.kind as string)) return []
    const mask: LayerMask = { id: m.id, kind: m.kind as LayerMask['kind'], mode: MASK_MODES.has(m.mode as string) ? (m.mode as LayerMask['mode']) : 'add', invert: m.invert === true, enabled: m.enabled !== false }
    if (m.kind === 'draw' && typeof m.drawGroup === 'string') mask.drawGroup = m.drawGroup
    if (m.kind === 'draw' && isObj(m.pen)) {
      const { nib, gesture, reverse } = m.pen
      mask.pen = {
        nib: typeof nib === 'string' && Object.hasOwn(NIBS, nib) ? nib as keyof typeof NIBS : 'round',
        gesture: typeof gesture === 'string' && Object.hasOwn(GESTURES, gesture) ? gesture as keyof typeof GESTURES : 'even',
        reverse: reverse === true,
      }
    }
    if (m.area === true && m.kind === 'rect') mask.area = true
    if (m.kind === 'brush') mask.strokes = Array.isArray(m.strokes) ? m.strokes.flatMap((s) => {
      if (!isObj(s) || !Array.isArray(s.pts) || s.pts.length < 2 || s.pts.length % 2 || !s.pts.every((v) => typeof v === 'number' && Number.isFinite(v)) || typeof s.size !== 'number' || !Number.isFinite(s.size) || s.size <= 0) return []
      return [{ pts: [...s.pts], size: s.size, ...(s.erase === true ? { erase: true as const } : {}) }]
    }) : []
    return [m.kind === 'path' ? { ...mask, closed: m.closed === true } : mask]
  })
}

const hasAsset = (kind: string) => kind === 'video' || kind === 'audio' || kind === 'image' || kind === 'model'
const BOKEH_SHAPES: BokehShape[] = ['soft', 'disc', 'hex', 'oval', 'ring', 'star', 'heart']
const KINDS = new Set<string>(['video', 'audio', 'image', 'text', 'shape', 'line', 'group', 'light', 'adjust', 'null', 'mask', 'focus', 'model'])

const point = (v: unknown): [number, number] | null => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) ? [v[0], v[1]] : null

/** Путь линии: битые точки отбрасываются, ручки без чисел — в самой точке. */
function reviveLinePath(raw: unknown): LineClip['path'] {
  const points = isObj(raw) && Array.isArray(raw.points) ? raw.points.flatMap((q) => {
    const p = isObj(q) ? point(q.p) : null
    return p ? [{ p, i: point((q as Record<string, unknown>).i) ?? [0, 0], o: point((q as Record<string, unknown>).o) ?? [0, 0] }] : []
  }) : []
  return { points, closed: isObj(raw) && raw.closed === true && points.length > 1 }
}

/** Настройки эффекта приводит в порядок его модуль. Неизвестный тип не трогаем: он мог появиться в более новой версии. */
function reviveEffect(e: Effect): Effect {
  const data = effectDef(e.type)?.data
  const out = data ? { ...e, data: data.revive(e.data) } : { ...e }
  if (e.masks !== undefined) out.masks = reviveMasks(e.masks)
  if (typeof e.look !== 'string') delete out.look
  return out
}

/** Слой из документа: значения по умолчанию для всего, чего нет. null — слой не прочитать. */
const FORMS = ['line', 'arc', 'circle', 'ring', 'helix', 'wave', 'stack', 'sphere', 'inside', 'lens', 'sCurve', 'twist', 'custom'] as const

const option = <T extends string>(labels: Record<T, string>, value: unknown, fallback: T): T =>
  typeof value === 'string' && Object.hasOwn(labels, value) ? value as T : fallback

function reviveCarousel(raw: unknown): Carousel | null {
  if (!isObj(raw)) return null
  // «Туннель» и «Стена» убраны (пользователь, 2026-11-21): открываются кольцом и прямой
  const form = raw.form === 'tunnel' ? 'ring' : raw.form === 'wall' ? 'line' : FORMS.find(f => f === raw.form)
  if (!form) return null
  return {
    lineId: typeof raw.lineId === 'string' ? raw.lineId : null, flex: raw.flex === true,
    form, seat: raw.seat === 'face' || raw.seat === 'ribbon' ? raw.seat : 'path', fit: raw.fit === 'height' ? 'height' : 'contain',
    loop: raw.loop === true, close: raw.close === true, motion: raw.motion === 'drive' || raw.motion === 'steps' || raw.motion === 'keys' ? raw.motion : 'still',
    stepEase: validEase(raw.stepEase) ? raw.stepEase : undefined,
    enter: option(CAR_EDGES, raw.enter, 'none'), exit: option(CAR_EDGES, raw.exit, 'none'),
    enterOrder: option(CAR_ORDERS, raw.enterOrder, 'main'), exitOrder: option(CAR_ORDERS, raw.exitOrder, 'main'),
    enterStart: option(CAR_STARTS, raw.enterStart, 'main'), exitStart: option(CAR_STARTS, raw.exitStart, 'main'),
    swipe: option(CAR_SWIPES, raw.swipe, 'side'), fitSteps: raw.fitSteps === true,
    motionSpan: typeof raw.motionSpan === 'number' && Number.isFinite(raw.motionSpan) && raw.motionSpan > 0 ? raw.motionSpan : undefined,
    cutEnter: typeof raw.cutEnter === 'number' && Number.isFinite(raw.cutEnter) && raw.cutEnter > 0 ? raw.cutEnter : undefined,
    cutExit: typeof raw.cutExit === 'number' && Number.isFinite(raw.cutExit) && raw.cutExit > 0 ? raw.cutExit : undefined,
    motionVersion: raw.motionVersion === 1 ? 1 : undefined,
    fitScale: typeof raw.fitScale === 'number' && Number.isFinite(raw.fitScale) && raw.fitScale > 0 ? raw.fitScale : null,
    focus: raw.focus === 'free' ? 'free' : 'main', edges: raw.edges === true, ...(typeof raw.frameCards === 'number' && raw.frameCards >= 0 ? { frameCards: Math.min(100, raw.frameCards) } : {}),
  }
}

/** Папка с раскладкой (A1–A9) открывается каруселью ближайшей формы. */
const LEGACY_FORM: Record<string, Carousel['form']> = {
  row: 'line', column: 'line', grid: 'line', screen: 'line', circle: 'circle', arc: 'arc', spiral: 'helix', stack: 'stack', ring: 'ring', helix: 'helix', sphere: 'sphere', tunnel: 'ring',
}

function legacyLayout(raw: unknown, rawProps: unknown): Carousel | null {
  if (!isObj(raw) || typeof raw.kind !== 'string' || !LEGACY_FORM[raw.kind]) return null
  const form = LEGACY_FORM[raw.kind], props = isObj(rawProps) ? rawProps : {}
  const speed = isObj(props['lay.speed']) ? props['lay.speed'] : null
  const moving = !!speed && (num(speed.v, 0) !== 0 || Array.isArray(speed.keys) && speed.keys.length > 0)
  const ribbon = raw.ribbon === true && (form === 'ring' || form === 'helix')
  return {
    form, seat: ribbon ? 'ribbon' : raw.orient === 'none' && raw.ribbon !== true ? 'face' : 'path', fit: 'contain',
    loop: raw.loop === true, close: false, motion: raw.stepped === true ? 'steps' : moving ? 'drive' : 'still', fitScale: null,
  }
}

const LEGACY_PROPS: Record<string, string> = {
  'lay.cell': 'car.cell', 'lay.gap': 'car.gap', 'lay.cols': 'car.cols', 'lay.shift': 'car.pos', 'lay.radius': 'car.radius', 'lay.speed': 'car.speed',
  'lay.hold': 'car.hold', 'lay.bounce': 'car.bounce', 'lay.offset': 'car.offset', 'lay.fan': 'car.fan', 'lay.shrink': 'car.shrink',
  'lay.focusScale': 'car.mainScale', 'lay.focusLift': 'car.mainNear', 'lay.tilt': 'car.mainTilt', 'lay.visible': 'car.visible',
}

/** Числа старой раскладки → свойства карусели. Края (lay.edge*) и прочее остаются: их переводят следующие этапы. */
function legacyLayoutProps(props: Record<string, unknown>, layout: Record<string, unknown>) {
  const v = (path: string, def: number) => isObj(props[path]) ? num((props[path] as { v: unknown }).v, def) : def
  const kind = layout.kind
  const extra: Record<string, number> = {}
  if (kind === 'column') extra['car.dir'] = 90
  if (kind === 'helix') extra['car.rise'] = v('lay.pitch', 60) * 360 / Math.max(1, v('lay.step', 40))
  if (kind === 'spiral') extra['car.rise'] = 0
  if (kind === 'screen') extra['car.curve'] = v('lay.curve', 0.5) * 60
  if ((kind === 'ring' || kind === 'helix' || kind === 'sphere' || kind === 'tunnel') && !props['lay.radius']) extra['car.radius'] = 700
  for (const [from, to] of Object.entries(LEGACY_PROPS)) if (props[from]) { props[to] = props[from]; delete props[from] }
  for (const [path, value] of Object.entries(extra)) props[path] = { v: value, keys: [] }
  for (const path of ['lay.pitch', 'lay.step', 'lay.curve', 'lay.depthStep', 'lay.start', 'lay.arc', 'lay.turns', 'lay.inner', 'lay.gapY', 'lay.twist', 'lay.chaos', 'lay.seed', 'lay.focusWidth', 'lay.edgeScale', 'lay.edgeFade', 'lay.throw', 'lay.perRing']) delete props[path]
}

export function reviveClip(raw: unknown, project: Project): Clip | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.kind !== 'string' || !KINDS.has(raw.kind)) return null
  const kind = raw.kind as Clip['kind']
  if (hasAsset(kind) && typeof raw.assetId !== 'string') return null
  const base = clipDefaults(kind)
  const clip = { ...base, ...raw, material: { ...base.material, ...(isObj(raw.material) ? raw.material : null) } } as Clip
  clip.followPath = isObj(raw.followPath) ? { onLine: raw.followPath.onLine === true, orient: raw.followPath.orient === true, end: raw.followPath.end === true,
    spacing: raw.followPath.spacing === 'seconds' ? 'seconds' : 'path', order: Math.max(0, Math.floor(num(raw.followPath.order, 0))) } : null
  if (clip.kind === 'text' || clip.kind === 'shape') {
    const width = isObj(raw.props) && isObj(raw.props.strokeWidth) ? raw.props.strokeWidth : {}
    const hasStroke = num(width.v, 0) > 0 || Array.isArray(width.keys) && width.keys.some(k => isObj(k) && num(k.v, 0) > 0) || Array.isArray(width.behaviors) && width.behaviors.some(b => isObj(b) && b.enabled !== false)
    clip.fillPaint = revivePaint(raw.fillPaint, clip.fillPaint)
    clip.strokePaint = revivePaint(raw.strokePaint, { ...clip.strokePaint, on: hasStroke })
    clip.strokeDir = clip.strokeDir === 'x' || clip.strokeDir === 'sequence' ? clip.strokeDir : 'path'
  }
  if (clip.kind === 'model') {
    clip.anim = typeof raw.anim === 'string' ? raw.anim : null
    clip.animLoop = raw.animLoop === 'once' || raw.animLoop === 'pingpong' ? raw.animLoop : 'repeat'
    clip.modelEnv = ['soft', 'contrast', 'dark', 'none'].includes(raw.modelEnv as string) ? raw.modelEnv as ModelClip['modelEnv'] : 'studio'
    clip.floor = raw.floor === true
  }
  if (clip.kind === 'null') {
    delete (clip as { tracker?: unknown }).tracker
    delete (clip as { camera?: unknown }).camera
  }
  if (hasSource(clip)) {
    clip.speed = Math.min(SPEED_MAX, Math.max(SPEED_MIN, num(raw.speed, 1)))
    clip.keepPitch = raw.keepPitch !== false
    clip.srcOut = typeof raw.srcOut === 'number' && Number.isFinite(raw.srcOut) ? raw.srcOut : null
  }
  clip.follow = reviveFollow(raw.follow)
  if (clip.kind === 'focus') {
    clip.aims = Array.isArray(raw.aims) ? raw.aims.filter((v): v is string => typeof v === 'string') : []
    clip.spot = Array.isArray(raw.spot) && raw.spot.length === 2 && raw.spot.every(v => typeof v === 'number' && Number.isFinite(v)) ? [raw.spot[0], raw.spot[1]] : [0.5, 0.5]
    clip.bokehShape = BOKEH_SHAPES.includes(raw.bokehShape as BokehShape) ? raw.bokehShape as BokehShape : 'disc'
  }
  if (clip.kind === 'group') {
    const p = raw.proximity
    clip.proximity = isObj(p) && Array.isArray(p.changes) ? {
      mode: p.mode === 'circle' || p.mode === 'layer' ? p.mode : 'wave',
      enabled: p.enabled !== false, keep: p.keep === true,
      track: typeof p.track === 'string' ? p.track : null,
      changes: [...new Set(p.changes.filter((k): k is Reaction => typeof k === 'string' && Object.hasOwn(reactions, k)))],
    } : null
    clip.subtitles = reviveSubtitles(raw.subtitles)
    clip.carousel = reviveCarousel(raw.carousel) ?? legacyLayout(raw.layout, raw.props)
    clip.compound = raw.compound === 'video' || raw.compound === 'audio' ? raw.compound : null
    delete (clip as { layout?: unknown }).layout
  }
  if (clip.kind === 'text') {
    // В старых проектах без настройки регистра текст выводился прописными
    if (raw.uppercase === undefined) clip.uppercase = true
    clip.counter = reviveCounter(raw.counter)
    clip.textPath = ['arc', 'circle', 'wave', 'own', 'layer', 'ring'].includes(String(raw.textPath)) ? raw.textPath as typeof clip.textPath : 'none'
    clip.ringBack = raw.ringBack === 'show' || raw.ringBack === 'hide' ? raw.ringBack : 'dim'
    // Ссылка «Позади объекта» из B3: объект кольца теперь находится сам
    delete (clip as { ringBehind?: unknown }).ringBehind
    clip.pathLine = typeof raw.pathLine === 'string' ? raw.pathLine : null
    clip.pathClosed = raw.pathClosed === true
    clip.pathEnds = raw.pathEnds === 'extend' ? 'extend' : 'hide'
    clip.pathFit = raw.pathFit === true
    clip.pathInside = raw.pathInside === true
    clip.pathUpright = raw.pathUpright === true
    clip.pathAnchor = raw.pathAnchor === 'center' || raw.pathAnchor === 'top' || raw.pathAnchor === 'bottom' ? raw.pathAnchor : 'baseline'
    clip.pathReverse = raw.pathReverse === true
    clip.pathRunEnd = raw.pathRunEnd === 'stop' || raw.pathRunEnd === 'fly' ? raw.pathRunEnd : 'exit'
    clip.words = reviveWords(raw.words)
    clip.wordIndex = clip.words && Number.isInteger(raw.wordIndex) ? Math.max(0, raw.wordIndex as number) : -1
    if (!['phrase', 'word', 'accumulate', 'highlight', 'both'].includes(clip.subtitleMode)) clip.subtitleMode = 'phrase'
  }
  if (clip.kind === 'line') {
    clip.path = reviveLinePath(raw.path)
    clip.name = lineName(clip)
    clip.fillOn = raw.fillOn === true
    clip.fillPaint = revivePaint(raw.fillPaint, clip.fillPaint)
    clip.cap = clip.cap === 'flat' ? 'flat' : 'round'
    const heads = isObj(raw.heads) ? raw.heads : {}
    const reviveHead = (v: unknown) => v === 'sketch' || v === 'double' ? 'flick' : isLineHead(v) ? v : 'none'
    clip.heads = { start: reviveHead(heads.start), end: reviveHead(heads.end) }
    clip.headsReveal = raw.headsReveal === 'end' ? 'end' : 'ride'
    const st = raw.stroke
    clip.stroke = isObj(st) && Array.isArray(st.pts) && st.pts.length >= 4 && st.pts.length % 2 === 0 && st.pts.every(Number.isFinite) && num(st.unit, 0) > 0
      ? { pts: st.pts as number[], smooth: Math.min(1, Math.max(0, num(st.smooth, 0.5))), unit: num(st.unit, 1) } : null
    clip.strokePaint = revivePaint(raw.strokePaint, clip.strokePaint, true)
    clip.pins = reviveLinePins(raw.pins, clip.path.points.length)
  }
  if (clip.kind === 'shape') {
    const g = clip.geom
    clip.geom = isObj(g) && g.kind === 'ellipse' ? { kind: 'ellipse' }
      : isObj(g) && g.kind === 'path' && typeof g.id === 'string' && typeof g.d === 'string' && Array.isArray(g.vb) && g.vb.length === 4 && g.vb.every(Number.isFinite) && g.vb[2] > 0 && g.vb[3] > 0
        ? { kind: 'path', id: g.id, d: g.d, vb: [...g.vb] } : { kind: 'rect' }
  }
  for (const edge of ['enter', 'exit'] as const) {
    const a = clip[edge]
    if (!canAnimate(clip) || !isObj(a) || !isObj(a.from)) { clip[edge] = null; continue }
    const base = makeAnim(typeof a.preset === 'string' ? a.preset : 'fade')
    const e = a.ease
    const from = { ...ANIM_NEUTRAL }
    for (const key of Object.keys(from) as (keyof typeof from)[]) from[key] = num(a.from[key], from[key])
    const via: AnimVia[] = []
    if (Array.isArray(a.via)) for (const v of a.via.slice(0, 8)) {
      if (!isObj(v) || !isObj(v.pose) || !Number.isFinite(v.at) || v.at <= (via.at(-1)?.at ?? 0) || v.at >= 1) continue
      const pose = Object.fromEntries((Object.keys(from) as (keyof typeof from)[]).flatMap(k => typeof v.pose[k] === 'number' && Number.isFinite(v.pose[k]) ? [[k, v.pose[k]]] : []))
      via.push({ at: v.at, pose })
    }
    const f = a.finish
    const finish: AnimFinish | undefined = isObj(f) && ['none', 'overshoot', 'spring', 'bounce'].includes(f.kind)
      ? { kind: f.kind, amount: Math.min(1, Math.max(0, num(f.amount, 0.12))), count: Math.max(1, Math.min(5, Math.round(num(f.count, 2)))) } : undefined
    const tx = a.text
    const text = clip.kind === 'text' && isObj(tx) ? {
      unit: (['char', 'word', 'line'] as const).find(v => v === tx.unit) ?? 'char',
      order: (['start', 'end', 'center', 'edges', 'random'] as const).find(v => v === tx.order) ?? 'start',
      overlap: Math.min(1, Math.max(0, num(tx.overlap, 0))), clip: tx.clip === true,
      ...(typeof tx.pattern === 'string' && ['alternate', 'fan', 'scatter'].includes(tx.pattern) ? { pattern: tx.pattern as 'alternate' | 'fan' | 'scatter' } : {}),
      ...(tx.timing === 'speech' ? { timing: 'speech' as const, wordDuration: Math.min(1, Math.max(0.01, num(tx.wordDuration, 0.15))) } : {}),
      ...(Array.isArray(tx.colors) && tx.colors.some(v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) ? {
        colors: tx.colors.filter((v): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)).slice(0, 5),
        colorMode: TEXT_COLOR_MODES.find(v => v === tx.colorMode) ?? 'solid' } : {}),
      ...(isObj(tx.write) ? { write: { rhythm: Math.min(1, Math.max(0, num(tx.write.rhythm, 0.5))),
        ...(Number.isFinite(tx.write.trail) ? { trail: Math.min(40, Math.max(0.1, num(tx.write.trail, 3))) } : {}), ...(tx.write.wipe === true ? { wipe: true } : {}) } } : {}),
    } : undefined
    clip[edge] = { preset: typeof a.preset === 'string' ? a.preset : base.preset, frames: Math.max(0, Math.round(num(a.frames, 12))), ease: validEase(e) ? e : base.ease,
      from, ...(via.length ? { via } : {}), ...(finish ? { finish } : {}), ...(text ? { text } : {}),
      ...(isObj(a.origin) && Number.isFinite(a.origin.x) && Number.isFinite(a.origin.y) ? { origin: { x: a.origin.x, y: a.origin.y } } : {}),
      ...(typeof a.bend === 'number' && Number.isFinite(a.bend) ? { bend: Math.max(-1, Math.min(1, a.bend)) } : {}) }
  }
  clip.effects = Array.isArray(clip.effects) ? clip.effects.map(reviveEffect) : []
  if (clip.kind === 'video' || clip.kind === 'audio') {
    clip.fadeIn = Math.max(0, num(clip.fadeIn, 0))
    clip.fadeOut = Math.max(0, num(clip.fadeOut, 0))
  }
  if (clip.kind === 'video') {
    clip.tracks = reviveTracks(raw.tracks)
    clip.reframe = reviveReframe(raw.reframe)
    clip.motion = reviveMotion(clip.motion)
    // Поле второй версии стабилизации: теперь это эффект «Стабилизация»
    delete (clip as { stab?: unknown }).stab
  }
  clip.fxTarget = clip.fxTarget === 'back' ? 'back' : 'self'
  clip.masks = reviveMasks(clip.masks)
  if (clip.kind === 'adjust') {
    if (!['all', 'below', 'track'].includes(clip.scope)) clip.scope = 'all'
    if (typeof clip.scopeTrack !== 'string') clip.scopeTrack = null
    clip.area = clip.area === true
    clip.masks = clip.masks.map((m) => m.area ? { ...m, enabled: clip.area } : m)
  }
  const mf = clip.matteFrom as unknown
  clip.matteFrom = isObj(mf) && typeof mf.track === 'string' ? { track: mf.track, mode: mf.mode === 'luma' ? 'luma' : 'alpha', invert: mf.invert === true } : null
  if (!BLEND_MODES.some((m) => m.id === clip.blend)) clip.blend = 'normal'
  if (!clip.track) clip.track = newId('k')
  const props: Record<string, unknown> = isObj(raw.props) ? { ...raw.props } : {}
  if (clip.kind === 'group' && clip.carousel && isObj(raw.layout) && !isObj(raw.carousel)) legacyLayoutProps(props, raw.layout)
  if (clip.kind === 'group' && clip.carousel && !props['car.outStagger'] && props['car.stagger']) props['car.outStagger'] = structuredClone(props['car.stagger'])
  // Края старых раскладок (lay.edge*) — блок «Края» карусели с теми же силами; «Откуда край» теперь считается от центра кадра
  if (clip.kind === 'group' && clip.carousel && ['Blur', 'Smear', 'Fringe', 'Flare'].some(k => isObj(props[`lay.edge${k}`]))) {
    for (const k of ['Zone', 'Blur', 'Smear', 'Fringe', 'Flare']) {
      if (isObj(props[`lay.edge${k}`])) props[`car.edge${k}`] = props[`lay.edge${k}`]
      else if (k !== 'Zone') props[`car.edge${k}`] = { v: 0, keys: [] }
    }
    for (const k of ['Zone', 'Blur', 'Smear', 'Fringe', 'Flare', 'Angle']) delete props[`lay.edge${k}`]
    clip.carousel = { ...clip.carousel, edges: true }
  }
  if (clip.kind === 'group' && clip.carousel && clip.carousel.motionVersion !== 1) {
    props['car.speed'] ??= { v: 0, keys: [] }
    props['car.bounce'] ??= { v: 0.3, keys: [] }
  }
  // «Чернила» объединены с «Гуашью»: переносим целые свойства, чтобы сохранить ключи, поведение и прежний вид.
  for (const e of clip.effects) if (e.type === 'inkWash') {
    const before = `fx:inkWash:${e.id}.`, after = `fx:ink:${e.id}.`
    for (const path of Object.keys(props)) if (path.startsWith(before)) {
      props[after + path.slice(before.length)] = props[path]
      delete props[path]
    }
    for (const [key, v] of Object.entries(INK_WASH_VALUES)) props[after + key] ??= { v, keys: [] }
    e.type = 'ink'
  }
  for (const e of clip.effects) if (e.type === 'ascii' && (e.data as { particleVersion: number }).particleVersion < 2) {
    migrateParticles(props,e.id)
    e.data = { ...(e.data as object), particleVersion: 2 }
  }
  // «Глубина резкости» больше не эффект: значения переходят в блок «Глубина» того же слоя
  const range = Array.isArray(raw.depthRange) && raw.depthRange.length === 2 && raw.depthRange.every(v => typeof v === 'number' && Number.isFinite(v)) && raw.depthRange[1] > raw.depthRange[0] ? raw.depthRange as [number, number] : null
  clip.depthRange = migrateDof(clip.effects, clip.fxOn !== false, props) ?? range
  clip.effects = clip.effects.filter(e => e.type !== 'dof')
  // Только снятые с поддержки эффекты. Неизвестные типы из новых версий сохраняем.
  clip.effects = clip.effects.filter(e => {
    if (e.type !== 'aura' && e.type !== 'bgAurora') return true
    const prefix = `fx:${e.type}:${e.id}.`
    for (const key of Object.keys(props)) if (key.startsWith(prefix)) delete props[key]
    return false
  })
  clip.depthFocus = raw.depthFocus === 'own' ? 'own' : 'camera'
  // Отделка ASCII отменена пользователем. Её старые ключи не должны возвращаться в график и документ.
  for (const e of clip.effects) if (e.type === 'ascii') for (const key of REMOVED_FINISH) delete props[`fx:ascii:${e.id}.${key}`]
  // Свойства из реестра и параметры эффектов. Чужие не трогаем: они могли появиться в более новой версии
  const defs = [...defsOfKind(kind), ...(clip.kind === 'group' && clip.carousel ? allCarDefs() : []), ...layoutDefs(clip), ...(isPainted(clip) ? paintDefs(clip) : []), ...allMasks(clip).flatMap(maskDefs), ...clip.effects.flatMap((e) => effectDefs(e.type, e.id, e.proximity))]
  for (const d of defs) {
    const p = reviveProp(props[d.path], d, project)
    props[d.path] = p
    if (d.type !== 'vec3' || !p.split) continue
    p.keys = []
    p.behaviors = []
    for (let i = 0; i < 3; i++) {
      const path = axisPath(d.path, i), axis = propDef(path, kind)!
      props[path] = reviveProp(props[path] ?? { v: (p.v as number[])[i] }, axis, project)
    }
  }
  clip.props = props as Clip['props']
  if (clip.kind === 'group' && clip.carousel) migrateCarouselMotion(clip, project.fps)
  if (canCut(clip) && clip.cutout) clip.cutout = { applied: !!clip.cutout.applied, matte: { ...DEFAULT_MATTE, ...clip.cutout.matte } }
  return clip
}

export function reviveSubject(raw: unknown): Subject | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.clipId !== 'string' || typeof raw.assetId !== 'string') return null
  return { name: 'Объект', kind: 'tracked', start: 0, end: 0, keyframes: [], anchor: -1, detail: true, edge: 0.5, enabled: true, ...raw, color: subjectColor(raw.color) } as unknown as Subject
}

export function reviveProject(raw: unknown): Project {
  const p = { ...DEFAULT_PROJECT, ...(isObj(raw) ? raw : null), guides: reviveGuides(isObj(raw) ? raw.guides : null) }
  // Фокус камеры из первой версии K8 был в проекте; теперь это слой «Фокус камеры»
  delete (p as { focus?: unknown }).focus
  p.masterVolume = Math.max(0, Math.min(VOLUME_MAX, num(p.masterVolume, 1)))
  return p
}

function reviveAssets(raw: unknown): Record<string, AssetMeta> {
  const out: Record<string, AssetMeta> = {}
  if (!isObj(raw)) return out
  for (const id in raw) {
    const a = raw[id]
    if (isObj(a) && a.id === id && ((a.kind === 'audio' && num(a.duration, 0) > 0 && num(a.sampleRate, 0) > 0) || ((a.kind === 'video' || a.kind === 'image' || a.kind === 'model') && num(a.width, 0) > 0 && num(a.height, 0) > 0))) out[id] = a as unknown as AssetMeta
  }
  return out
}

/** Вид редактора: непонятное заменяется значением из стора, ничего не падает. */
function reviveUi(raw: unknown, cur: DocUi): DocUi {
  const u = isObj(raw) ? raw : {}
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
  const nullableNum = (x: unknown, d: number | null) => (x === null ? null : typeof x === 'number' && Number.isFinite(x) ? x : d)
  const scroll = isObj(u.timelineScroll) ? u.timelineScroll : {}
  const sv = isObj(u.stageView) ? u.stageView : {}
  const sp = isObj(u.space) ? u.space : {}
  const r = isObj(u.range) ? u.range : null
  return {
    time: Math.max(0, num(u.time, cur.time)),
    selection: strings(u.selection),
    keySelection: strings(u.keySelection),
    rowView: isObj(u.rowView) ? (u.rowView as DocUi['rowView']) : cur.rowView,
    sectionOpen: isObj(u.sectionOpen) ? (u.sectionOpen as DocUi['sectionOpen']) : cur.sectionOpen,
    zoom: nullableNum(u.zoom, cur.zoom),
    timelineScroll: { x: num(scroll.x, 0), y: num(scroll.y, 0) },
    stageView: { scale: nullableNum(sv.scale, null), ox: num(sv.ox, 0), oy: num(sv.oy, 0) },
    space: sp.mode === 'frame' || sp.mode === 'free' ? ({ ...cur.space, ...sp } as SpaceView) : cur.space,
    graphOpen: u.graphOpen === true,
    graphMode: u.graphMode === 'speed' ? 'speed' : 'value',
    graphFocus: Array.isArray(u.graphFocus) ? strings(u.graphFocus) : null,
    labelWidth: Math.min(LABEL_W_MAX, Math.max(LABEL_W_MIN, num(u.labelWidth, cur.labelWidth))),
    range: r && typeof r.a === 'number' && typeof r.b === 'number' ? { a: r.a, b: r.b } : null,
    snapping: typeof u.snapping === 'boolean' ? u.snapping : cur.snapping,
    loopPlayback: u.loopPlayback === true,
    previewQuality: u.previewQuality === 0.5 || u.previewQuality === 0.25 ? u.previewQuality : 1,
    showGuides: typeof u.showGuides === 'boolean' ? u.showGuides : cur.showGuides,
    overlay: reviveOverlay(u.overlay),
  }
}

/** Разобрать текст документа. Бросает ошибку, если это не документ: тогда берём второй. */
export function parseDoc(text: string): { seq: number; raw: Record<string, unknown> } {
  const raw = JSON.parse(text) as unknown
  if (!isObj(raw) || typeof raw.seq !== 'number' || typeof raw.version !== 'number' || !Array.isArray(raw.clips)) throw new Error('Это не документ проекта')
  return { seq: raw.seq, raw }
}

/**
 * Стабилизация первой версии жила в Null «Стабилизация» с ключами — теперь она внутри видео. Такой Null не читается,
 * видео возвращается к тому, за кем Null ехал (анализ той версии без размера кадра, стабилизировать заново).
 */
function dropStabNull(raw: unknown, all: unknown[]): unknown {
  const isOld = (c: unknown): c is Record<string, unknown> => isObj(c) && c.kind === 'null' && isObj(c.stab)
  if (isOld(raw)) return null
  if (!isObj(raw) || raw.kind !== 'video') return raw
  const host = all.find((c) => isOld(c) && c.id === raw.link) as Record<string, unknown> | undefined
  return host ? { ...raw, link: host.link ?? null } : raw
}

/**
 * Трекинг первой версии жил в слоях: Null «Трек» (точка) и Null «Камера» (держать в кадре), слои ехали за «Треком»
 * привязкой. Теперь точки и «Держать в кадре» — внутри видео, слои едут через `follow`. Две рамки → одна точка
 * с масштабом и поворотом по вектору между ними. Слой, что был привязан к «Треку», может сдвинуться: пересчёт
 * по старым ключам Null не делается (проекты той версии жили один день).
 */
function migrateTracking(all: unknown[], assets: Record<string, unknown>): unknown[] {
  const rec = (c: unknown): c is Record<string, unknown> => isObj(c)
  const isTrackNull = (c: unknown): c is Record<string, unknown> => rec(c) && c.kind === 'null' && isObj(c.tracker) && typeof c.tracker.clipId === 'string'
  const isCamNull = (c: unknown): c is Record<string, unknown> => rec(c) && c.kind === 'null' && isObj(c.camera) && typeof c.camera.videoId === 'string'
  if (!all.some((c) => isTrackNull(c) || isCamNull(c))) return all
  const tracks = new Map<string, unknown[]>(), reframes = new Map<string, { link: unknown; reframe: unknown }>(), firstT = new Map<string, { video: string; t: number; two: boolean }>()
  for (const c of all) {
    if (isTrackNull(c)) {
      const tr = c.tracker as Record<string, unknown>
      const video = all.find((v) => rec(v) && v.id === tr.clipId) as Record<string, unknown> | undefined
      const meta = video && isObj(assets[video.assetId as string]) ? assets[video.assetId as string] as Record<string, unknown> : null
      if (!video || !meta) continue
      const boxes = Array.isArray(tr.boxes) ? tr.boxes as Record<string, unknown>[] : []
      const raws = (Array.isArray(tr.samples) ? tr.samples : []) as { t: number; p: [number, number][]; q: number }[]
      const two = boxes.length > 1
      const w = num(meta.width, 1), h = num(meta.height, 1)
      const ref = raws.find((s) => s.q >= 2) ?? raws[0]
      const vec = (p: [number, number][]) => [(p[1][0] - p[0][0]) * w, (p[1][1] - p[0][1]) * h]
      const samples = raws.flatMap((s) => {
        if (!Array.isArray(s.p) || !s.p.length) return []
        let a = 1, b = 0, x = s.p[0][0], y = s.p[0][1]
        if (two && s.p.length > 1 && ref?.p?.length > 1) {
          const v = vec(s.p), r = vec(ref.p), q = r[0] ** 2 + r[1] ** 2 || 1
          a = (v[0] * r[0] + v[1] * r[1]) / q; b = (v[1] * r[0] - v[0] * r[1]) / q
          if (tr.pivot !== 'first') { x = (s.p[0][0] + s.p[1][0]) / 2; y = (s.p[0][1] + s.p[1][1]) / 2 }
        }
        return [{ t: s.t, x, y, a, b, q: s.q }]
      })
      const list = tracks.get(tr.clipId as string) ?? []
      list.push({ id: c.id, name: `Точка ${list.length + 1}`, r: num(boxes[0]?.r, TRACK_R), w, h, samples, smooth: num(tr.smooth, 0) })
      tracks.set(tr.clipId as string, list)
      firstT.set(c.id as string, { video: tr.clipId as string, t: samples[0]?.t ?? 0, two })
    } else if (isCamNull(c)) {
      const cam = c.camera as Record<string, unknown>
      reframes.set(cam.videoId as string, { link: c.link ?? null, reframe: cam })
    }
  }
  return all.flatMap((c) => {
    if (isTrackNull(c) || isCamNull(c)) return []
    if (!rec(c)) return [c]
    let out: Record<string, unknown> = c
    if (c.kind === 'video') {
      const rf = reframes.get(c.id as string)
      out = { ...out, tracks: tracks.get(c.id as string) ?? out.tracks, ...(rf ? { reframe: rf.reframe, link: rf.link } : {}) }
    }
    const ft = typeof c.link === 'string' ? firstT.get(c.link) : undefined
    if (ft) out = { ...out, link: null, follow: { videoId: ft.video, trackId: c.link, at: ft.t, scale: ft.two, rotate: ft.two, scaleAmt: 1, rotateAmt: 1, distAmt: 1 } }
    return [out]
  })
}

/** Документ из разобранного текста: миграции по версии, затем значения по умолчанию. */
export function fromDoc(input: Record<string, unknown>, cur: DocUi): Doc {
  let raw = input
  for (let v = num(raw.version, 1); v < DOC_VERSION; v++) raw = MIGRATIONS[v]?.(raw) ?? raw
  const project = reviveProject(raw.project)
  const rawClips = migrateTracking((raw.clips as unknown[]).map((c) => dropStabNull(c, raw.clips as unknown[])), isObj(raw.assets) ? raw.assets : {})
  let clips = rawClips.flatMap((c) => reviveClip(c, project) ?? [])
  const ids = new Set(clips.map((c) => c.id))
  // Слой без своей группы выходит на верхний уровень, а не пропадает
  for (const c of clips) if (c.parent && !ids.has(c.parent)) c.parent = null
  clips = sanitizeMattes(sanitizeLinks(clips))
  // Фокус камеры в проектах до закрепления мог лежать где угодно в стопке и на нескольких строках внахлёст:
  // теперь он сверху своего уровня, одной строкой
  if (clips.some((c) => c.kind === 'focus')) clips = normalize(trimFocusOverlaps(clips, project.fps || 30))
  clips = clips.map(c => c.kind === 'text' && c.pathLine && !clips.some(line => line.id === c.pathLine && line.kind === 'line') ? { ...c, pathLine: null, textPath: 'none' } : c)
  const subjects = (Array.isArray(raw.subjects) ? raw.subjects : []).flatMap((s) => reviveSubject(s) ?? []).filter((s) => ids.has(s.clipId))
  for (const c of clips) {
    // Окно выреза закрылось вместе со страницей: пустой неприменённый вырез не храним
    if (canCut(c) && c.cutout && !c.cutout.applied && !subjects.some((s) => s.clipId === c.id)) c.cutout = null
  }
  const ui = reviveUi(raw.ui, cur)
  ui.selection = ui.selection.filter((id) => ids.has(id))
  const wanted = new Set(ui.keySelection)
  ui.keySelection = clips.flatMap((c) => Object.values(c.props).flatMap((p) => p.keys.filter((k) => wanted.has(k.id)).map((k) => k.id)))
  const media: Doc['media'] = {}
  if (isObj(raw.media)) for (const id in raw.media) if (typeof raw.media[id] === 'string') media[id] = raw.media[id]
  return {
    version: DOC_VERSION,
    seq: num(raw.seq, 0),
    savedAt: num(raw.savedAt, 0),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : DEFAULT_PROJECT_NAME,
    // Документ времён, когда папок ещё не было: непустой проект нигде, кроме браузера, не лежит
    unsaved: typeof raw.unsaved === 'boolean' ? raw.unsaved : clips.length > 0,
    media,
    project,
    clips,
    subjects,
    work: isObj(raw.work) ? (raw.work as Doc['work']) : {},
    assets: reviveAssets(raw.assets),
    ui,
  }
}
