/// Команды редактора для нейросетей (MCP): имя, описание для модели, схема параметров (JSON Schema) и действие.
/// Каждая команда — вызов существующей функции из lib/, на входе и выходе простые данные (проходят JSON.stringify),
/// правка — ровно один шаг отмены. Сервер MCP — тонкая обёртка: describeCommands() → инструменты, runCommand() → вызов.
///
/// ПРАВИЛО: добавил или изменил возможность редактора — допиши или поправь команду здесь и строку в EDITOR_GUIDE
/// (docs/GUIDE.md, раздел «Команды для нейросетей»). Проверка — e2e/v3-m3.mjs.
import { useEditor } from '../store/editor'
import { applyLadder, ladderLimits, ladderSteps, settleLadder, type LadderEdge } from './ladder'
import { linePathAt } from './contour'
import { alignSelected } from './alignActions'
import { alignCandidates, alignFolder, type AlignCommand, type AlignReference } from './align'
import { adjustCandidates } from './adjustScope'
import { addFocusLayer, applyFocusLook, BOKEH_SHAPES, FOCUS_LOOKS, pullFocus, setFocusTarget } from './cameraFocus'
import { detachAudio, rejoinPlan, removeAudio, restoreAudio } from './audio'
import { levelFor, measureClip, PEAK_CEILING, TARGET_LUFS, withLevel } from './loudness'
import { addBehavior, changeBehavior, removeBehavior } from './behaviorActions'
import { BEHAVIORS, bhPath } from './behaviorDefs'
import { canJoinAxes, toggleSelectedAxes } from './splitAxes'
import { axisPath } from './propAxes'
import { canLink, groupSelection, moveIntoGroup, setLink, takeOutOfGroup, ungroupSelection } from './groups'
import { combineClips } from './compound'
import { fxFilter } from './fxSearch'
import { effectMotionPresets } from './effectMotion'
import { applyAsciiPreset } from './asciiPresets'
import { ASCII_PRESETS } from '../render/effects/ascii/presets'
import { reviveAscii } from '../render/effects/ascii/styles'
import { CURVE_CHANNELS, MIN_GAP, reviveCurves, type CurvesData } from './toneCurve'
import { libraryShape, QUICK_NAMES, QUICK_SHAPES, shapeNames } from './shapeLibrary'
import { LINE_FORMS, lineForm, type LineFormId } from './lineShapes'
import { applyLineStyle, LINE_STYLES, type LineStyleId } from './lineStyles'
import { setLinePin } from './lineDraw'
import { isPainted, paintModes, paintOf, paintPath, type PaintSide } from './paint'
import { addPaintStop, removePaintStop, reversePaintStops, setPaintMode, setPaintOn } from './paintActions'
import { addSubtitleFolder, displayOf, layoutFolder, layoutOf, mergePhrase, placementOf, ranges as phraseRanges, replaceAll, setPhraseText, splitPhrase, SUB_MODES, withDisplay } from './subtitles'
import { BLEND_MODES, type BehaviorType, type LayerMask, type LightType, type PaintMode, type SubtitleDisplay, type SubtitleDoc } from './types'
import { outlineTargets } from './knockout'
import { subtitleStyles } from './subtitleStyles'
import { changeSubtitleDisplay, recognizedDoc, speechSources, subtitleParts, useSubEditor } from './subtitleEditor'
import { addMask, updateMask, setMatte, removeMask, moveMask, setAdjustArea } from './maskEdit'
import { DEPTH_MASK_MARGIN } from './layerMasks'
import { effectColors, shuffleColors } from './randomColors'
import { writeProp } from './keys'
import { revealClip } from './timelineView'
import { changeFps, duplicateClip, freezeFrame } from './edit'
import { NIBS, GESTURES } from './writeOn'
import { fromFlat, isPathValue, toFlat } from './bezier'
import { reactions, type Proximity, type Reaction } from './proximity'
import { setProximity, sources as proximitySources } from './proximityActions'
import { setMorph } from './morphActions'
import { MORPH_CONFLICT, morphOffset, morphTargets, styles, styleHints, finishes, type Morph } from './morph'
import { enableCounter, setCounterEnabled, setCounterSettings, setCounterRange, setCounterText, applyCounterLook } from './counterActions'
import { COUNTER_LOOKS, type CounterLookId } from './counterLooks'
import { carouselFromSelection, FORM_SEAT, patchCarousel, setCarouselForm, setCarouselMotion, fitToFrame } from './carousel/actions'
import { CAR_EDGES, CAR_ORDERS, CAR_STARTS, CAR_SWIPES, edgeOrder } from './carousel/defs'
import { CAROUSEL_PRESETS, applyCarouselPreset } from './carousel/presets'
import { MODEL_ENVS, MODEL_LOOPS, MODEL_SHOWS, applyModelShow, modelSpin, toggleModelSpin, type ModelShow } from './modelShow'
import { modelAnimations } from './model3d'
import { addTrack, moveTrackBox, resizeTrackBox, setTrackSmooth, removeTrack, runTrack, useTracking, setFollow, setFollowRepeat, setFollowAmount, setReframe, followCandidates } from './tracking'
import { LINE_HEADS, isLineHead } from './lineHeads'
import { bindMotionLine, patchFollow, motionTargets } from './motionPathActions'
import { bindTextLine, runTextPath, stopTextPath } from './textPathActions'
import { EFFECTS, effectDef } from '../render/effects'
import { depthAt, depthProgress, depthSplitAt, useDepth, waitDepth } from './depthMap'
import { refreshModels, useModelFiles } from './modelStore'
import { applyEditPlan, PAUSE_DEFAULTS, pauseSource, planTotal, type CutKind, type EditCut, type PauseMode } from './autoEdit'
import { ANIM_PRESETS, LINE_ANIM_PRESETS, MODEL_ANIM_PRESETS, TEXT_ANIM_PRESETS } from './animationPresets'
import { setAnimation } from './animationActions'
import { clipFrames, keyTime, newKeyId, setPropValue, valueAt, withProp } from './anim'
import { addBackground, backgroundTypes } from './background'
import { deleteClips, moveClipTime, settleClip, splitClip } from './cuts'
import { autoGrade } from './grade'
import { framePixels } from './debugFrame'
import { EASY_EASE, EASE_FNS as easeFunctions, HOLD, LINEAR } from './ease'
import { addEffect, canInfluence, addFrontEffect, addVoiceChain, applyFxPreset, applySoundLook, moveEffect, removeEffect, resetEffect, setEffectData, setEffectEnabled, setEffectFront, setFxTarget, setVignetteLink } from './effects'
import { canRide, isFrontHost, FRONT_WHEN, NEW_FRONT } from './depthFront'
import { AUDIO_FX, fxInfo } from './audioFx'
import { LOOKS } from './audioFx/looks'
import { loadShapes, SHAPE_CATEGORIES, decodePeaks, loadSfx, loadSfxCategories, type SfxEntry } from './library'
import { loadLibraryAsset, placeSound } from './soundLibrary'
import { FINISH_DEFAULTS, TEXT_COLOR_MODES, canAnimate, makeAnim, presetFrames, supportsAnimation, type AnimEdge, type TextAnim, type TextColorMode } from './enterExit'
import { batchHistory, redo, undo } from './history'
import { changeSelectionLayout, sameSize, type SameSize } from './layoutActions'
import { playback } from './playback'
import { coverScale, CANVAS_MAX, CANVAS_MIN, customSize, FPS_OPTIONS, outputSize, PROJECT_PRESETS, QUALITY_OPTIONS, newVideoClip, newImageClip, newSoundClip, newModelClip, newLineClip, newLightClip, newNullClip, newMaskLayerClip, newAdjustClip } from './project'
import { writeCrop } from './layerCrop'
import { hasSpeed, setKeepPitch, setSpeed, speedFor, speedPart } from './speed'
import { canCut, clipEnd, hasSound, newShapeClip, newTextClip, projectDuration, SPEED_MAX, SPEED_MIN, VOLUME_MAX } from './project'
import { fxPath, allMasks, vecAxes, hasImage, clipDefs, colorToHex, hexToColor, maskPath, propDef } from './props'
import { clipWords, planRoughCut } from './roughCut'
import { withSounds } from './roughText'
import { analyzeClip } from './autoEdit'
import { ensureFonts } from './text'
import { FONTS, fontDef, installGoogleFont, isInstalled, loadFontLibrary, loadGoogleCatalog, useFonts } from './fonts'
import { trackIndexOf } from './tracks'
import { stageBoxes } from './layerOverlay'
import { boxBounds } from './align'
import { ancestors } from './tree'
import { recognize, type SpeechLang } from './speech'
import { videoPartAt } from './sameFile'
import type { Clip, Color, DepthFront, Ease, EaseFn, Key, Value, Vec3, Carousel, CarouselForm, CounterSettings, ModelClip, VideoClip } from './types'

// ---------------- типы ----------------

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

/** Подмножество JSON Schema, которого хватает командам */
export interface Schema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  enum?: Json[]
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  default?: Json
  /** Значение — одно из (число, массив чисел или строка цвета) */
  anyOf?: Schema[]
  additionalProperties?: boolean | Schema
}

export interface Command {
  name: string
  /** Коротко, для людей */
  title: string
  /** Для модели: что делает, единицы, что вернёт */
  description: string
  params: Schema
  /** Правка проекта: один шаг отмены */
  edits: boolean
  run: (args: Record<string, unknown>) => Json | Promise<Json>
}

/** Ошибка с подсказкой, как исправить вызов */
export class CommandError extends Error {}
const fail = (msg: string): never => {
  throw new CommandError(msg)
}

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const r3 = (v: number) => Math.round(v * 1000) / 1000
const snap = (t: number) => Math.round(t * fps()) / fps()

// ---------------- проверка параметров ----------------

const typeOf = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v)

function check(v: unknown, s: Schema, at: string): string | null {
  if (s.anyOf) return s.anyOf.some((x) => !check(v, x, at)) ? null : `${at}: ${s.description ?? 'значение не подходит ни под один вид'}`
  if (s.enum && !s.enum.includes(v as Json)) return `${at}: одно из ${s.enum.map((x) => JSON.stringify(x)).join(', ')}, а не ${JSON.stringify(v)}`
  const t = s.type
  if (t === 'integer' && !(typeof v === 'number' && Number.isInteger(v))) return `${at}: нужно целое число, а не ${JSON.stringify(v)}`
  if (t === 'number' && !(typeof v === 'number' && Number.isFinite(v))) return `${at}: нужно число, а не ${JSON.stringify(v)}`
  if ((t === 'string' || t === 'boolean') && typeof v !== t) return `${at}: нужно ${t === 'string' ? 'строка' : 'true или false'}, а не ${JSON.stringify(v)}`
  if (t === 'array' && !Array.isArray(v)) return `${at}: нужен массив, а не ${typeOf(v)}`
  if (t === 'object' && (typeof v !== 'object' || v === null || Array.isArray(v))) return `${at}: нужен объект, а не ${typeOf(v)}`
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) return `${at}: не меньше ${s.minimum}`
    if (s.maximum !== undefined && v > s.maximum) return `${at}: не больше ${s.maximum}`
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) return `${at}: элементов не меньше ${s.minItems}`
    if (s.maxItems !== undefined && v.length > s.maxItems) return `${at}: элементов не больше ${s.maxItems}`
    if (s.items) for (let i = 0; i < v.length; i++) {
      const e = check(v[i], s.items, `${at}[${i}]`)
      if (e) return e
    }
  }
  if (t === 'object') {
    const o = v as Record<string, unknown>
    // Сначала то, что передано неверно, потом то, чего не хватает: так модель исправит всё за один круг
    for (const [k, x] of Object.entries(o)) {
      const ps = Object.hasOwn(s.properties ?? {}, k) ? s.properties![k]
        : typeof s.additionalProperties === 'object' ? s.additionalProperties : undefined
      if (!ps) {
        if (s.additionalProperties === false) return `${at === 'args' ? '' : `${at}: `}неизвестный параметр «${k}». Есть: ${Object.keys(s.properties ?? {}).join(', ')}`
        continue
      }
      if (x === undefined) continue
      const e = check(x, ps, at === 'args' ? k : `${at}.${k}`)
      if (e) return e
    }
    for (const k of s.required ?? []) if (o[k] === undefined) return `${at === 'args' ? '' : `${at}: `}нет обязательного параметра «${k}» — ${s.properties?.[k]?.description ?? ''}`.trim()
  }
  return null
}

// ---------------- общие куски ----------------

const KIND_NAMES: Record<Clip['kind'], string> = { video: 'видео', audio: 'звук', image: 'картинка', text: 'текст', shape: 'фигура', line: 'линия', group: 'папка', null: 'Null', adjust: 'корректирующий', light: 'свет', model: '3D-модель', mask: 'маска', focus: 'фокус камеры' } as Record<Clip['kind'], string>

function layerList(limit = 30) {
  const list = st().clips.slice(0, limit).map((c) => `${c.id} (${KIND_NAMES[c.kind] ?? c.kind} «${c.name}»)`)
  return list.length ? list.join(', ') + (st().clips.length > limit ? ' …' : '') : 'слоёв нет'
}

function clipOr(id: unknown): Clip {
  const c = st().clips.find((x) => x.id === id)
  return c ?? fail(`Нет слоя с id «${String(id)}». Есть: ${layerList()}. Список — project_info.`)
}

function editable(c: Clip): Clip {
  const locked = [...ancestors(st().clips, c), c].find(x => x.locked)
  if (locked) fail(`Слой «${locked.name}» (${locked.id}) заблокирован. Снять замок — clip_set {id: "${locked.id}", path: "locked", value: false}.`)
  return c
}

function kindOr<K extends Clip['kind']>(id: unknown, kind: K): Extract<Clip, { kind: K }> {
  const c = editable(clipOr(id))
  return c.kind === kind ? c as Extract<Clip, { kind: K }> : fail(`Нужен слой «${KIND_NAMES[kind]}», получен «${KIND_NAMES[c.kind]}»`)
}

/** Видео для трекинга: само видео или составной клип — его видео под плейхедом (точки у частей одного файла общие). */
function videoOr(id: unknown): VideoClip {
  const c = clipOr(id)
  const part = videoPartAt(st().clips, c, st().time)
  return part ? editable(part) as VideoClip : kindOr(id, 'video')
}

/** Действия панели применяются к выделению: команда с явными id не должна задевать соседнее выделение пользователя. */
function only<T>(ids: string[], run: () => T): T {
  const selection = st().selection
  st().setSelection(ids)
  try { return run() } finally { st().setSelection(selection.filter(id => st().clips.some(c => c.id === id))) }
}

function trackOr(video: VideoClip, id: unknown) {
  return video.tracks.find(t => t.id === id) ?? fail(`Нет точки «${String(id)}» у видео «${video.name}»: ${video.tracks.map(t => `${t.id} (${t.name})`).join(', ') || 'создай track_point'}`)
}

/** Время таймлайна в пределах ролика (с запасом в 10 мин для новых слоёв) */
function timeArg(v: unknown, name: string, max = Infinity): number {
  const t = v as number
  if (t < 0 || t > max + 1e-6) fail(`${name}: ${t} с вне ролика 0–${r3(max)} с`)
  return t
}

const maskSummary = (m: LayerMask) => ({ id: m.id, kind: m.kind, mode: m.mode, invert: m.invert, enabled: m.enabled, ...(m.area ? { area: true } : {}) })

/** Сводка слоя: всё, чтобы продолжить работу по id */
function summary(c: Clip): { [k: string]: Json } {
  const { clips, assets } = st()
  const out: { [k: string]: Json } = {
    id: c.id,
    kind: c.kind,
    name: c.name,
    start: r3(c.start),
    duration: r3(c.duration),
    end: r3(clipEnd(c)),
    layer: trackIndexOf(clips, c.id),
    parent: c.parent ?? null,
  }
  if (c.effects.some(e => e.type === 'knockout')) out.outlines = c.effects.filter(e => e.type === 'knockout').map(e => ({
    effectId: e.id, targetId: e.data ? clips.find(x => x.track === e.data)?.id ?? null : 'all',
  }))
  if (c.kind === 'group' && c.proximity) {
    const { track, ...p } = c.proximity
    out.proximity = { ...p, sourceId: clips.find(x => x.track === track)?.id ?? null }
  }
  if (c.morph) {
    const keys = c.props.morphProgress.keys
    const timing: Record<string, number> = keys.length < 2 ? {} : {
      start: r3((morphOffset(c, fps()) + keys[0].f) / fps()),
      end: r3((morphOffset(c, fps()) + keys.at(-1)!.f) / fps()),
      duration: r3((keys.at(-1)!.f - keys[0].f) / fps()),
    }
    out.morph = { ...timing, style: c.morph.style, finish: c.morph.finish, targetId: clips.find(x => x.track === c.morph?.track && x.parent === c.parent && x.start < clipEnd(c) && clipEnd(x) > c.start)?.id ?? null }
  }
  if ('assetId' in c) out.assetId = c.assetId
  if (c.link) out.link = c.link
  if (c.kind === 'group' && c.compound) out.compound = c.compound
  if (c.kind === 'line') out.line = { points: c.path.points.length, closed: c.path.closed, ...c.heads, reveal: c.headsReveal }
  if (c.kind === 'light') out.lightType = c.lightType
  if (c.kind === 'shape') out.shape = c.geom.kind === 'path' ? c.geom.id : c.geom.kind
  if (c.matteFrom) out.matte = { sourceId: clips.find(x => x.track === c.matteFrom?.track)?.id ?? null, mode: c.matteFrom.mode, invert: c.matteFrom.invert }
  if (c.kind === 'adjust') out.adjust = { scope: c.scope, targetId: clips.find(x => x.track === c.scopeTrack)?.id ?? null, area: c.area }
  if (c.kind === 'focus') out.aims = c.aims
  if (c.masks.length) out.masks = c.masks.map(maskSummary)
  if (c.hidden) out.hidden = true
  if (c.locked) out.locked = true
  if (c.kind === 'text') out.text = c.text
  if (c.kind === 'text' && c.accent) out.accent = { ...c.accent }
  if (c.kind === 'text' && c.counter) out.counter = { mode: c.counter.mode, format: c.counter.format, enabled: c.counter.enabled }
  if (c.kind === 'group' && c.carousel) out.carousel = { form: c.carousel.form, seat: c.carousel.seat, motion: c.carousel.motion, loop: c.carousel.loop,
    enter: c.carousel.enter ?? 'none', exit: c.carousel.exit ?? 'none', enterOrder: edgeOrder(c.carousel, 'enter'), exitOrder: edgeOrder(c.carousel, 'exit'),
    enterStart: c.carousel.enterStart ?? 'main', exitStart: c.carousel.exitStart ?? 'main',
    swipe: c.carousel.swipe ?? 'side', fitSteps: !!c.carousel.fitSteps, stepEase: easeName(c.carousel.stepEase ?? EASY_EASE) }
  if (c.kind === 'model') out.model = { anim: c.anim, loop: c.animLoop, environment: c.modelEnv, floor: c.floor, floorSpace: c.floorSpace }
  if (c.kind === 'video') {
    out.tracks = c.tracks.map(t => ({ id: t.id, name: t.name, samples: t.samples.length, good: t.samples.filter(s => s.q > 0).length, lost: t.samples.filter(s => s.q === 0).length }))
    if (c.reframe) out.reframe = { trackId: c.reframe.trackId, hold: c.reframe.hold, smooth: c.reframe.smooth, zoom: c.reframe.zoom, cover: c.reframe.cover }
  }
  if (c.kind === 'group' && c.subtitles) out.subtitles = true
  if (c.kind === 'video' || c.kind === 'audio') {
    out.sound = hasSound(c, assets)
    out.sourceIn = r3(c.srcIn)
    if (!c.keepPitch) out.keepPitch = false
    if (c.muted) out.muted = true
  }
  const speed = speedPart(clips, c)?.speed ?? 1
  if (speed !== 1) out.speed = r3(speed)
  if (c.effects.length) out.effects = c.effects.map(e => ({
    id: e.id, type: e.type, name: fxInfo(e.type)?.name ?? e.type, enabled: e.enabled,
    ...(e.masks?.length ? { masks: e.masks.map(maskSummary) } : {}),
    ...(e.proximity ? { proximity: true } : {}),
    ...(e.front ? { front: { ...e.front } } : {}),
    ...(e.type === 'curves' ? { curves: reviveCurves(e.data) } : {}),
    ...(e.type === 'ascii' ? { ramp: reviveAscii(e.data).ramp } : {}),
    ...(e.vignetteFrom ? { vignetteFrom: e.vignetteFrom } : {}),
  }))
  if (c.enter) out.enter = c.enter.preset ?? true
  if (c.exit) out.exit = c.exit.preset ?? true
  // Рамка на кадре под плейхедом: модель видит, влез ли текст и не вышел ли слой за кадр
  const b = st().space.mode === 'frame' ? stageBoxes().find((x) => x.id === c.id) : null
  if (b) {
    const { x0, y0, x1, y1 } = boxBounds(b)
    const { width: W, height: H } = st().project
    // У слоя нечётной высоты на целом центре край лежит на половине пикселя.
    out.box = { x: r3(x0), y: r3(y0), width: r3(x1 - x0), height: r3(y1 - y0) }
    if (x0 < -2 || y0 < -2 || x1 > W + 2 || y1 > H + 2) out.outside = true
  }
  return out
}

/** После правки: шрифты загружены и холст перерисован — рамки слоёв в ответе настоящие, а не по запасному шрифту */
async function refreshSummaries(v: Json): Promise<Json> {
  await ensureFonts(st().clips)
  for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r))
  const walk = (x: Json): Json => {
    if (Array.isArray(x)) return x.map(walk)
    if (x && typeof x === 'object') {
      const c = typeof x.id === 'string' && 'layer' in x ? st().clips.find((y) => y.id === x.id) : null
      if (c) {
        const { box, outside, ...rest } = x
        return { ...rest, ...summary(c) }
      }
      return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]))
    }
    return x
  }
  return walk(v)
}

/** Значение для модели: цвет — #rrggbb и прозрачность, контур — число точек */
function outValue(path: string, v: Value): Json {
  const d = propDef(path)
  if (d?.type === 'path') return { points: Array.isArray(v) ? v.length / (path === 'lineDepth' ? 1 : 6) : 0 }
  if (d?.type === 'color' && Array.isArray(v)) return { hex: colorToHex(v as Color), alpha: r3((v as number[])[3] ?? 1) }
  return Array.isArray(v) ? (v as number[]).map(r3) : r3(v as number)
}

/** Значение от модели: «#ff4d6d», [r,g,b(,a)] 0–1, число или [x, y(, z)] */
function inValue(c: Clip | null, path: string, v: unknown): Value {
  const d = propDef(path, c?.kind)
  if (!d) return fail(`У слоя нет свойства «${path}». Свойства — clip_props.`)
  if (d.type === 'path') return fail(`«${path}» — контур: правится в интерфейсе`)
  if (d.type === 'color') {
    if (typeof v === 'string') return /^#[0-9a-f]{6}$/i.test(v) ? hexToColor(v) : fail(`«${path}»: цвет строкой #rrggbb, а не «${v}»`)
    if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => typeof x === 'number' && x >= 0 && x <= 1)) return [v[0], v[1], v[2], v[3] ?? 1] as Color
    return fail(`«${path}»: цвет — «#rrggbb» или [r, g, b, a] от 0 до 1`)
  }
  if (d.type === 'vec3') {
    if (!Array.isArray(v) || v.length < 2 || v.length > 3 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return fail(`«${path}»: [x, y] или [x, y, z] числами`)
    const z = c ? valueAt<Vec3>(c, path, st().time, fps(), [0, 0, 0])[2] : 0
    return [v[0], v[1], v[2] ?? z] as Vec3
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`«${path}»: нужно число${d.type === 'percent' ? ' (доля: 1 = 100%)' : ''}`)
  if (d.type === 'toggle' && v !== 0 && v !== 1) fail(`«${path}»: 0 или 1`)
  if (d.options?.length && !d.options.some(o => o.value === v)) fail(`«${path}»: ${d.options.map(o => o.value + ' — ' + o.label).join(', ')}`)
  if (d.min !== undefined && v < d.min) fail(`«${path}»: не меньше ${d.min}`)
  if (d.max !== undefined && v > d.max) fail(`«${path}»: не больше ${d.max}`)
  return v
}

/** Начальные настройки проверяем до изменения проекта, в том числе до создания слоя фона. */
function effectValues(c: Clip | null, type: string, values: unknown) {
  const d = fxInfo(type)!
  const vals: Record<string, Value> = {}
  for (const [k, v] of Object.entries(values ?? {})) {
    if (!d.params.some(p => p.key === k)) fail(`У «${d.name}» нет параметра «${k}». Есть: ${d.params.map(p => p.key).join(', ')}`)
    vals[k] = inValue(c, fxPath(type, 'new', k), v)
  }
  return vals
}

/** Поля слоя, которые не свойства (не анимируются): текст, шрифт, имя, видимость */
const FIELDS: Record<string, { kinds?: Clip['kind'][]; type: 'string' | 'number' | 'boolean'; values?: Json[]; about: string }> = {
  name: { type: 'string', about: 'имя слоя' },
  hidden: { type: 'boolean', about: 'скрыт' },
  iconWhenSelected: { kinds: ['null'], type: 'boolean', about: 'значок Null на холсте только у выделенного (true) или всегда (false); на кадр и экспорт не влияет' },
  locked: { type: 'boolean', about: 'заблокирован' },
  muted: { kinds: ['video', 'audio', 'group'], type: 'boolean', about: 'без звука' },
  fadeIn: { kinds: ['audio', 'video'], type: 'number', about: 'появление звука, с от 0 до длительности слоя' },
  fadeOut: { kinds: ['audio', 'video'], type: 'number', about: 'затухание звука, с от 0 до длительности слоя' },
  blend: { kinds: ['video', 'image', 'text', 'shape', 'line', 'group', 'model', 'adjust'], type: 'string', values: BLEND_MODES.map(m => m.id), about: 'режим наложения, catalog blends' },
  fxOn: { type: 'boolean', about: 'весь стек эффектов, включая звуковые' },
  fxTarget: { kinds: ['video', 'image', 'shape', 'line', 'text'], type: 'string', values: ['self', 'back'], about: 'эффекты на свой слой или на фон под ним' },
  motionBlur: { kinds: ['video', 'image', 'shape', 'line', 'text', 'model', 'group'], type: 'boolean', about: 'смаз слоя, общий выключатель в project_set' },
  castShadow: { kinds: ['light'], type: 'boolean', about: 'тени от источника света' },
  bokehShape: { kinds: ['focus'], type: 'string', values: BOKEH_SHAPES.map(s => s.id), about: 'форма бликов фокуса' },
  cap: { kinds: ['line'], type: 'string', values: ['round', 'flat'], about: 'концы линии' },
  strokeDir: { kinds: ['text', 'shape'], type: 'string', values: ['path', 'sequence', 'x'], about: 'прорисовка обводки' },
  ringBack: { kinds: ['text'], type: 'string', values: ['dim', 'show', 'hide'], about: 'буквы на дальней стороне кольца' },
  depthFocus: { kinds: ['video', 'image', 'text', 'shape', 'line', 'group', 'model'], type: 'string', values: ['camera', 'own'], about: 'размытие глубины: camera — общий фокус камеры, own — свой фокус depth.* (ноль размытия оставляет слой резким)' },
  text: { kinds: ['text'], type: 'string', about: 'текст; \\n — новая строка' },
  fontFamily: { kinds: ['text'], type: 'string', about: 'шрифт: имя из catalog fonts или font_search (шрифт Google — сначала font_install)' },
  fontWeight: { kinds: ['text'], type: 'number', about: 'насыщенность: одна из weights шрифта (font_search, catalog fonts)' },
  italic: { kinds: ['text'], type: 'boolean', about: 'курсив' },
  uppercase: { kinds: ['text'], type: 'boolean', about: 'прописными' },
  align: { kinds: ['text'], type: 'string', values: ['left', 'center', 'right'], about: 'выравнивание' },
  pathFit: { kinds: ['text'], type: 'boolean', about: 'вписать строку в путь' },
  pathReverse: { kinds: ['text'], type: 'boolean', about: 'обратное направление по пути' },
  pathInside: { kinds: ['text'], type: 'boolean', about: 'текст с внутренней стороны пути' },
  pathUpright: { kinds: ['text'], type: 'boolean', about: 'сохранять буквы вертикальными' },
  pathAnchor: { kinds: ['text'], type: 'string', values: ['baseline', 'center', 'top', 'bottom'], about: 'опора букв' },
  pathEnds: { kinds: ['text'], type: 'string', values: ['hide', 'extend'], about: 'текст за концами пути' },
  pathRunEnd: { kinds: ['text'], type: 'string', values: ['stop', 'exit', 'fly'], about: 'завершение проезда' },
  textPath: { kinds: ['text'], type: 'string', values: ['none', 'arc', 'circle', 'wave', 'ring'], about: 'линия текста: дуга, круг, волна, кольцо в 3D; её числа — свойства tp* (tpBend, tpRadius, tpSpin…)' },
}

/** Шрифт есть в программе. Шрифт Google без font_install нарисовался бы запасным */
function checkFont(family: string) {
  if (isInstalled(family)) return
  const d = fontDef(family)
  fail(d.source === 'google' ? `«${family}» — из Google Fonts, ещё не в программе: сначала font_install { family: "${d.family}" }` : `нет шрифта «${family}»: имена — catalog fonts или font_search`)
}

function setField(c: Clip, path: string, v: unknown) {
  const f = FIELDS[path]
  if (f.kinds && !f.kinds.includes(c.kind)) fail(`«${path}» есть только у: ${f.kinds.join(', ')}`)
  if (typeof v !== f.type) fail(`«${path}»: нужно ${f.type}`)
  if (f.values && !f.values.includes(v as Json)) fail(`«${path}»: одно из ${f.values.join(', ')}`)
  if (path === 'fxTarget') return only([c.id], () => setFxTarget(c.id, v as Clip['fxTarget']))
  if ((path === 'fadeIn' || path === 'fadeOut') && !(typeof v === 'number' && v >= 0 && v <= c.duration)) fail(`${path}: от 0 до ${r3(c.duration)} с`)
  if (path === 'fontFamily') checkFont(v as string)
  if (path === 'fontWeight' && c.kind === 'text' && !fontDef(c.fontFamily).weights.includes(v as number)) fail(`«fontWeight» у «${c.fontFamily}»: одна из ${fontDef(c.fontFamily).weights.join(', ')}`)
  const patch: Record<string, unknown> = { [path]: v }
  if (path === 'text' && c.kind === 'text' && c.name === c.text.slice(0, 40)) patch.name = String(v).slice(0, 40)
  st().updateClip(c.id, patch as Partial<Clip>)
}

const EASES: Record<string, Ease> = { linear: LINEAR, hold: HOLD, ease: EASY_EASE, easeIn: { kind: 'bezier', x1: 0.42, y1: 0, x2: 1, y2: 1 }, easeOut: { kind: 'bezier', x1: 0, y1: 0, x2: 0.58, y2: 1 } }
const EASE_FNS = Object.keys(easeFunctions) as EaseFn[]
const easeOf = (name: string): Ease => (Object.hasOwn(EASES, name) ? EASES[name] : st().easePresets.find(p => p.id === name)?.ease) ?? (EASE_FNS.includes(name as EaseFn) ? { kind: 'fn', fn: name as EaseFn } : fail(`плавность «${name}» не знаю. Есть: ${[...Object.keys(EASES), ...EASE_FNS].join(', ')}`))
const easeName = (e: Ease) => (e.kind === 'fn' ? e.fn : e.kind === 'bezier' ? 'ease' : e.kind === 'finish' ? 'finish' : e.kind)

/** Характер звука по 64 пикам волны: удар, нарастание, ровный, несколько ударов, затухание */
function soundShape(e: SfxEntry): 'hit' | 'rise' | 'swell' | 'steady' | 'pulses' | 'fade' {
  const p = decodePeaks(e.peaks)
  const n = p.length || 1
  let top = 0
  let at = 0
  for (let i = 0; i < p.length; i++) if (p[i] > top) [top, at] = [p[i], i]
  if (top <= 0) return 'steady'
  const mean = (a: number, b: number) => {
    let s = 0
    for (let i = Math.floor(a * n); i < Math.max(Math.floor(a * n) + 1, Math.floor(b * n)); i++) s += p[i] ?? 0
    return s / Math.max(1, Math.floor(b * n) - Math.floor(a * n)) / top
  }
  let bumps = 0
  for (let i = 1; i + 1 < p.length; i++) if (p[i] > 0.6 * top && p[i] >= p[i - 1] && p[i] > p[i + 1] && (i < 3 || p.slice(i - 3, i).some((v) => v < 0.35 * top))) bumps++
  if (bumps >= 3) return 'pulses'
  if (at / n > 0.55 && mean(0, 0.3) < 0.45) return 'rise'
  if (at / n < 0.2 && mean(0.5, 1) < 0.3) return 'hit'
  if (mean(0.6, 1) < 0.45 && mean(0, 0.3) > 0.6) return 'fade'
  // Ровный — громкость почти везде близка к пику; иначе звук нарастает и спадает (свист, пролёт)
  if (mean(0, 1) > 0.55 && mean(0, 0.15) > 0.35 && mean(0.85, 1) > 0.35) return 'steady'
  return 'swell'
}

/** Ключ на кадре слоя: время таймлайна → кадр шкалы слоя */
const frameAt = (c: Clip, t: number) => Math.round((t - c.start) * fps()) + c.animIn

// ---------------- схемы ----------------

const cropSide = { type: 'number', minimum: 0, maximum: 1 } as const

const S = {
  id: { type: 'string', description: 'id слоя из project_info' } as Schema,
  time: { type: 'number', minimum: 0, description: 'секунды таймлайна от начала ролика' } as Schema,
  value: { anyOf: [{ type: 'number' }, { type: 'string' }, { type: 'boolean' }, { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 4 }], description: 'число; [x, y] или [x, y, z]; цвет «#rrggbb» или [r, g, b, a] 0–1; для полей — строка или true/false' } as Schema,
}
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, required, additionalProperties: false })

const timing = { start: S.time, duration: { type: 'number', minimum: 0.01, description: 'длительность в секундах' } } satisfies Record<string, Schema>
const idsSchema: Schema = { type: 'array', items: S.id, minItems: 1 }
const pointSchema: Schema = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3, description: '[x,y] или [x,y,z] в px' }
const pathSchema: Schema = { type: 'array', items: { type: 'number' }, minItems: 12, description: 'по 6 чисел на точку Безье [x,y,входX,входY,выходX,выходY,…] от центра слоя, ручки относительно точки' }
const idsOf = (ids: unknown) => [...new Set(ids as string[])].map(id => editable(clipOr(id)).id)
const startOf = (a: Record<string, unknown>) => snap(typeof a.start === 'number' ? a.start : st().time)
const durationOf = (a: Record<string, unknown>) => typeof a.duration === 'number' ? { duration: Math.max(1 / fps(), snap(a.duration)) } : {}

/** Явная команда создания — верхний уровень, даже если пользователь выделил слой внутри папки. */
function insertLayer(c: Clip) {
  batchHistory(() => {
    st().select(null)
    st().addClip(c)
  })
  return summary(clipOr(c.id))
}

function projectInfo() {
  const { project, clips, time, selection, playing, loopPlayback } = st()
  const { width, height, masterVolume, background, quality, motionBlur, shutterAngle, trailFrames, trailGain } = project
  return { width, height, fps: fps(), masterVolume, background, quality, output: outputSize(project), motionBlur, shutterAngle, trailFrames, trailGain,
    duration: r3(projectDuration(clips)), playhead: r3(time), playing, loopPlayback, selection: [...selection], layers: clips.map(summary) }
}

const range = (minimum: number, maximum: number): Schema => ({ type: 'number', minimum, maximum })
const curvePoints: Schema = { type: 'array', minItems: 2, items: { type: 'array', minItems: 2, maxItems: 2, items: range(0, 1) } }
const bezierSchema: Schema = { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: 'своя плавность [x1,y1,x2,y2], X от 0 до 1, вместо ease' }
function timingCurve({ ease, bezier }: { ease?: string; bezier?: number[] }): Ease {
  if (!bezier) return ease ? easeOf(ease) : EASY_EASE
  const [x1, y1, x2, y2] = bezier
  if (ease || x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) fail('bezier — вместо ease, координаты X от 0 до 1')
  return { kind: 'bezier', x1, y1, x2, y2 }
}

const animPose = obj({
  opacity: range(0, 1), x: range(-4, 4), y: range(-4, 4), z: range(-4, 4), blur: range(0, 500),
  rotate: range(-3600, 3600), rotateX: range(-3600, 3600), rotateY: range(-3600, 3600),
  scale: range(0.001, 10), scaleX: range(0.001, 10), scaleY: range(0.001, 10),
  tint: range(0, 1), glow: range(0, 4), split: range(0, 2), scramble: range(0, 1), jitter: range(0, 4), skew: range(-80, 80),
  drawStart: range(0, 1), drawEnd: range(0, 1), squash: range(-1, 1), sway: range(-1, 1), twist: range(-360, 360), liquid: range(0, 1),
})

const subOptions = {
  style: { type: 'string', description: 'id из catalog subtitle_styles' },
  mode: { type: 'string', enum: SUB_MODES.map(m => m.value) },
  maxWords: { type: 'integer', minimum: 1, maximum: 10 },
  layout: obj({
    lines: { type: 'integer', enum: [1, 2] }, chars: { type: 'integer', minimum: 12, maximum: 60 },
    pause: { type: 'number', minimum: 0.2, maximum: 2 }, sentences: { type: 'boolean' }, commas: { type: 'boolean' },
    punctuation: { type: 'string', enum: ['keep', 'none', 'commas'] }, casing: { type: 'string', enum: ['keep', 'upper', 'lower'] }, fillers: { type: 'boolean' },
  }),
  placement: obj({ edge: { type: 'string', enum: ['bottom', 'center', 'top'] }, offset: { type: 'number' }, width: { type: 'number', minimum: 0.1, maximum: 1 }, zone: { type: 'string', enum: ['reels', 'shorts', 'tiktok', 'titles'] } }),
} satisfies Record<string, Schema>

function subtitlePatch(doc: SubtitleDoc, { style, mode, maxWords, layout, placement }: Record<string, unknown>) {
  const patch: Partial<SubtitleDisplay> = {}
  if (style !== undefined) {
    const found = [...subtitleStyles(st().project), ...st().subtitleStyles].find(s => s.id === style) ?? fail('Нет стиля, запроси catalog subtitle_styles')
    Object.assign(patch, structuredClone(found.display))
  }
  if (mode) patch.mode = mode as SubtitleDisplay['mode']
  if (typeof maxWords === 'number') patch.maxWords = maxWords
  if (layout) patch.layout = { ...layoutOf(doc), ...patch.layout, ...layout }
  if (placement) patch.placement = { ...placementOf(st().project), ...displayOf(doc).placement, ...patch.placement, ...placement }
  return patch
}

const cutSchema: Schema = obj({
  start: { type: 'number', minimum: 0, description: 'начало выреза, с таймлайна' },
  end: { type: 'number', minimum: 0, description: 'конец выреза, с таймлайна' },
  kind: { type: 'string', enum: ['pause', 'filler', 'retake', 'manual'], description: 'вид: пауза, «э/мм» и связки, дубль, вручную' },
  on: { type: 'boolean', description: 'false — оставить в плане, но не вырезать' },
  text: { type: 'string', description: 'вырезаемые слова (для чтения)' },
}, ['start', 'end'])

// ---------------- команды ----------------

const textCmd = (s: string) => s

const FRONT_FIELDS = {
  when: { type: 'string', enum: FRONT_WHEN, description: 'edge — по краю перехода: у появления и исчезновения — пока точка проступает или уходит (вид перехода), у «Проходит» (dir 2) — волной; before — до волны; after — после волны (оба — для «Проходит»); always — всегда в зоне' },
  near: { type: 'number', minimum: 0, maximum: 1, description: 'ближний край зоны, доля глубины' },
  far: { type: 'number', minimum: 0, maximum: 1, description: 'дальний край зоны' },
  soft: { type: 'number', minimum: 0, maximum: 0.5, description: 'мягкий спад за краями' },
} as const
const FRONT_SCHEMA: Schema = { type: 'object', properties: { pass: { type: 'string', description: 'id «Перехода по глубине» или «Эффектов по глубине» этого слоя' }, ...FRONT_FIELDS }, required: ['pass'], description: 'зона эффекта на карте глубины, when только для depthPass' }

/** Зона эффекта по глубине из аргументов команды: переход этого слоя, тип, который может идти по глубине, границы по порядку */
function frontOf(c: Clip, type: string, raw: unknown): DepthFront {
  const f = { ...NEW_FRONT, ...(raw as Partial<DepthFront>) }
  const passes = c.effects.filter((e) => isFrontHost(e.type))
  if (!f.pass || !passes.some((e) => e.id === f.pass)) fail(passes.length ? `pass — id «Перехода по глубине» или «Эффектов по глубине» этого слоя: ${passes.map((e) => e.id).join(', ')}` : 'Сначала добавь effect_add depthZone для постоянного эффекта или depthPass для перехода')
  if (!canRide(type)) fail(`«${effectDef(type)?.name ?? type}» к переходу не прикрепить: только эффекты вида картинки (пиксели, глитч, ASCII, размытие, свет, цвет…) — не эффекты глубины, фоны, переходы, тени, обводки и прочее вокруг силуэта`)
  if (!FRONT_WHEN.includes(f.when)) fail(`when — одно из: ${FRONT_WHEN.join(', ')}`)
  for (const k of ['near', 'far', 'soft'] as const) if (typeof f[k] !== 'number' || !Number.isFinite(f[k])) fail(`${k} — число`)
  if (f.near > f.far) fail(`near (${f.near}) дальше far (${f.far}): ближний край зоны должен быть ближе`)
  return { ...f, pass: f.pass! }
}

export const COMMANDS: Command[] = [
  {
    name: 'editor_guide',
    title: 'Как устроен редактор',
    description: 'Описание редактора StudioX для модели: слои, время, единицы, свойства и ключи, эффекты, приёмы чернового монтажа и моушн-графики, что доступно только в интерфейсе. Вызови первым, если не знаешь редактор. Вернёт текст.',
    params: obj({}),
    edits: false,
    run: () => EDITOR_GUIDE,
  },
  {
    name: 'project_info',
    title: 'Проект и слои',
    description: 'Размер кадра (px), частота (кадров/с), masterVolume (общая громкость, множитель, 1 — как есть), длина ролика (с), плейхед, playing (идёт просмотр), loopPlayback (включён повтор) и все слои: id, kind (video, audio, image, text, shape, line, group, adjust…), name, start/end/duration (с таймлайна), layer (номер дорожки среди соседей, 0 — нижняя, рисуется под остальными), parent (id папки или null), text у текста, sound у видео и звука, effects, enter/exit (анимации появления), box — рамка на кадре под плейхедом { x, y, width, height } px и outside: true, если слой вылез за кадр. С этого начинается любая работа.',
    params: obj({}),
    edits: false,
    run: projectInfo,
  },
  {
    name: 'project_set', title: 'Холст и смаз',
    description: 'Формат холста, качество, частота, фон (#rrggbb или transparent) и общий смаз. format или пара width/height (px, чётные). При тех же пропорциях меняется только разрешение. fps сохраняет время. Вернёт project_info.',
    params: obj({
      format: { type: 'string', enum: PROJECT_PRESETS.map(p => p.label) },
      width: { type: 'integer', minimum: CANVAS_MIN, maximum: CANVAS_MAX }, height: { type: 'integer', minimum: CANVAS_MIN, maximum: CANVAS_MAX },
      quality: { type: 'string', enum: QUALITY_OPTIONS.map(p => p.label) }, fps: { type: 'integer', enum: FPS_OPTIONS }, background: { type: 'string' },
      motionBlur: { type: 'boolean' }, shutterAngle: { type: 'number', minimum: 0, maximum: 1440, description: 'градусы, 360 = один кадр' },
      trailFrames: { type: 'integer', minimum: 0, maximum: 12 }, trailGain: { type: 'number', minimum: 0, maximum: 2 },
    }),
    edits: true,
    run: ({ format, quality, width, height, background, fps, ...blur }) => {
      if (background !== undefined && background !== 'transparent' && !/^#[0-9a-f]{6}$/i.test(String(background))) fail('background — #rrggbb или transparent')
      const preset = PROJECT_PRESETS.find(p => p.label === format)
      const q = QUALITY_OPTIONS.find(p => p.label === quality)
      const patch: Partial<ReturnType<typeof st>['project']> = { ...blur }
      if (width !== undefined || height !== undefined) {
        if (typeof width !== 'number' || typeof height !== 'number' || width % 2 || height % 2 || format || quality) return fail('Укажи вместе чётные width и height без format и quality')
        Object.assign(patch, customSize(st().project, width, height))
      }
      if (preset) Object.assign(patch, { width: preset.width, height: preset.height })
      if (q) patch.quality = q.value
      if (typeof background === 'string') patch.background = background
      if (!Object.keys(patch).length && fps === undefined) fail('Задай настройку холста')
      batchHistory(() => {
        if (Object.keys(patch).length) st().setProject(patch)
        if (typeof fps === 'number') changeFps(fps)
      })
      return projectInfo()
    },
  },
  {
    name: 'technical_view', title: 'Технический просмотр',
    description: 'Показать (enabled=true) или скрыть (false) цветные рамки слоёв и серые траектории на холсте. При выделении видимого слоя или папки остальная разметка приглушается. Без параметров вернёт текущее состояние. Проект и экспорт не меняются.',
    params: obj({ enabled: { type: 'boolean' } }), edits: false,
    run: ({ enabled }) => {
      if (typeof enabled === 'boolean') useEditor.setState({ technicalView: enabled })
      return { enabled: st().technicalView }
    },
  },
  {
    name: 'playhead_set', title: 'Перейти к моменту',
    description: 'Остановить воспроизведение и поставить плейхед на time (с), например перед выравниванием, привязкой точки, стоп-кадром или автоцветом. Вернёт время на сетке кадров. Проект не меняется.',
    params: obj({ time: S.time }, ['time']), edits: false,
    run: ({ time }) => {
      const t = snap(timeArg(time, 'time', projectDuration(st().clips)))
      playback.pause()
      playback.seek(t)
      return { time: r3(st().time) }
    },
  },
  {
    name: 'playback_set', title: 'Воспроизведение и пауза',
    description: 'Запустить (playing=true) или остановить (false) просмотр с текущего места. У правого края таймлайн плавно прокручивается вперёд. loop меняет повтор всего ролика. Вернёт состояние и время в секундах.',
    params: obj({ playing: { type: 'boolean' }, loop: { type: 'boolean' } }, ['playing']), edits: false,
    run: ({ playing, loop }) => {
      if (playing && !st().clips.length) fail('Нет слоёв для воспроизведения. Добавь слой или фон.')
      if (typeof loop === 'boolean') useEditor.setState({ loopPlayback: loop })
      if (playing) playback.play()
      else playback.pause()
      return { playing: st().playing, loopPlayback: st().loopPlayback, playhead: r3(st().time) }
    },
  },
  {
    name: 'media_add', title: 'Положить материал на таймлайн',
    description: 'Создать новый слой из материала открытого проекта (assetId из catalog assets или project_info). start и duration в секундах, sourceIn — с начала исходного видео или звука. Для фото и видео fit задаёт масштаб. Вернёт сводку с id.',
    params: obj({ assetId: { type: 'string' }, ...timing, sourceIn: { type: 'number', minimum: 0 }, fit: { type: 'string', enum: ['contain', 'cover'] } }, ['assetId']),
    edits: true,
    run: a => {
      const { project, assets } = st()
      const asset = Object.hasOwn(assets, String(a.assetId)) ? assets[String(a.assetId)] : null
      if (!asset || asset.kind === 'missing') return fail('Файл недоступен. Выбери assetId из catalog assets или попроси добавить файл через «Медиа»')
      const t = startOf(a)
      if (a.fit && asset.kind !== 'video' && asset.kind !== 'image') fail('fit — только для видео и фото')
      if (a.sourceIn !== undefined && asset.kind !== 'video' && asset.kind !== 'audio') fail('sourceIn — только для видео и звука')
      if (asset.kind === 'model') return insertLayer(newModelClip(project, asset, t, durationOf(a)))
      if (asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio') {
        const k = a.fit === 'cover' && asset.kind !== 'audio' ? coverScale(asset, project) : 1
        const scale: Vec3 = [k, k, 1]
        if (asset.kind === 'image') return insertLayer(newImageClip(project, asset, t, durationOf(a), { scale }))
        const srcIn = Number(a.sourceIn ?? 0)
        const duration = Number(a.duration ?? (asset.duration - srcIn))
        if (duration <= 0 || srcIn + duration > asset.duration + 1e-6) fail(`Отрезок должен лежать в 0–${asset.duration} с исходника`)
        return insertLayer(asset.kind === 'audio' ? newSoundClip(project, asset, t, { srcIn, duration }) : newVideoClip(project, asset, t, { srcIn, duration }, { scale }))
      }
      return fail('Материал не найден в проекте')
    },
  },
  {
    name: 'layer_add', title: 'Добавить служебный слой или свет',
    description: 'Над слоями проекта создать adjust (корректирующий для effect_add), null (для clip_link), light (источник света) или mask (источник для matte_set, добавь mask_set). start и duration в секундах. Вернёт сводку.',
    params: obj({ kind: { type: 'string', enum: ['adjust', 'null', 'light', 'mask'] }, lightType: { type: 'string', enum: ['ambient', 'point', 'directional', 'spot'] }, ...timing }, ['kind']),
    edits: true,
    run: a => {
      if (a.lightType && a.kind !== 'light') fail('lightType доступен у light')
      const p = st().project, t = startOf(a), d = durationOf(a)
      if (a.kind === 'adjust') return insertLayer(newAdjustClip(p, t, d))
      if (a.kind === 'null') return insertLayer(newNullClip(p, t, d))
      if (a.kind === 'mask') return insertLayer(newMaskLayerClip(p, t, d))
      return insertLayer(newLightClip(p, t, (a.lightType ?? 'point') as LightType, d))
    },
  },
  {
    name: 'focus_set', title: 'Фокус камеры',
    description: 'Без id добавить фокус под плейхедом или выбрать имеющийся. С id настроить его. targetId — объект, пустая строка — ручная дистанция distance в px. duration в секундах для плавного перевода от текущего кадра. look из catalog focus_looks.',
    params: obj({ id: S.id, targetId: S.id, distance: { type: 'number', minimum: 0 }, duration: timing.duration, look: { type: 'string', enum: FOCUS_LOOKS.map(l => l.id) } }),
    edits: true,
    run: a => {
      const existing = a.id === undefined ? null : kindOr(a.id, 'focus')
      const target = a.targetId ? clipOr(a.targetId) : null
      if (target && (!target.props.position || target.kind === 'light')) fail('Укажи объект сцены или пустую строку для ручного фокуса')
      if (target && a.distance !== undefined) fail('Укажи targetId или distance')
      if (a.duration && !target && a.distance === undefined) fail('Для перевода укажи targetId или distance')
      let id = existing?.id
      batchHistory(() => {
        id ??= addFocusLayer(stageBoxes())
        kindOr(id, 'focus')
        if (a.look) applyFocusLook(id, String(a.look))
        if (a.duration) pullFocus(id, target?.id ?? null, st().time, Number(a.duration), EASY_EASE, a.distance as number | undefined)
        else if (a.targetId !== undefined || a.distance !== undefined) setFocusTarget(id, target?.id ?? null, a.distance as number | undefined)
      })
      return summary(clipOr(id))
    },
  },
  {
    name: 'clip_reveal', title: 'Показать слой на таймлайне',
    description: 'Выделить один незаблокированный слой, раскрыть его папки и плавно прокрутить к клипу. Из графика или цветокоррекции вернётся к дорожкам. Сохраняет время и масштаб, возвращает сводку слоя.',
    params: obj({ id: S.id }, ['id']), edits: false,
    run: ({ id }) => {
      const c = editable(clipOr(id))
      revealClip(c)
      return summary(c)
    },
  },
  {
    name: 'clip_get',
    title: 'Свойства слоя',
    description: 'Всё о слое: сводка как в project_info, поля (text, fontFamily…) и свойства: path → { value, keys? }. keys — ключи анимации [{ time (с таймлайна), value, ease }]. Цвет — { hex, alpha }, позиция — [x, y, z] в px кадра. Список того, что можно менять, — clip_props.',
    params: obj({ id: S.id }, ['id']),
    edits: false,
    run: ({ id }) => {
      const c = clipOr(id)
      const props: { [k: string]: Json } = {}
      for (const [path, p] of Object.entries(c.props)) {
        const item: { [k: string]: Json } = { value: outValue(path, p.v) }
        if (p.split) item.split = true
        if (p.behaviors?.length) item.behaviors = p.behaviors.map(b => ({ ...b }))
        if (p.keys.length) item.keys = p.keys.map((k: Key) => ({ time: r3(keyTime(c, k.f, fps())), value: outValue(path, k.v), ease: easeName(k.ease), ...(k.ease.kind === 'bezier' ? { bezier: [k.ease.x1, k.ease.y1, k.ease.x2, k.ease.y2] } : {}), ...(k.path ? { handles: { ...k.path } } : {}) }))
        props[path] = item
      }
      const fields: { [k: string]: Json } = {}
      for (const [k, f] of Object.entries(FIELDS)) if (!f.kinds || f.kinds.includes(c.kind)) fields[k] = ((c as unknown as Record<string, Json>)[k] ?? null)
      const details: Record<string, Json> = {}
      if (isPainted(c)) details.paint = { fill: { ...paintOf(c, 'fill') }, stroke: { ...paintOf(c, 'stroke') } }
      if (c.kind === 'line') {
        details.path = toFlat(linePathAt(c, st().time, fps()))
        details.depth = valueAt<number[]>(c, 'lineDepth', st().time, fps(), [])
        details.pins = c.pins.map(p => ({ ...p }))
      }
      if (c.kind === 'group' && c.subtitles) {
        const { mode, maxWords } = displayOf(c.subtitles)
        details.subtitleDisplay = { mode, maxWords, ...layoutOf(c.subtitles) }
      }
      for (const k of ['enter', 'exit', 'follow', 'followPath', 'material'] as const) if (c[k]) details[k + 'Settings'] = c[k] as unknown as Json
      return { ...summary(c), fields, props, ...details }
    },
  },
  {
    name: 'clip_props',
    title: 'Что можно менять у слоя',
    description: 'Схема свойств слоя для clip_set и clip_keys: path, label (по-русски), type (number, percent — доля 0–1, angle — градусы, vec3 — [x, y, z], color, toggle — 0/1, select — номер пункта), min/max, unit, options. Масштаб — vec3, 1 = 100%. Параметры эффектов — пути вида «fx:<тип>:<id>.<ключ>». Плюс поля (fields) — не анимируются.',
    params: obj({ id: S.id }, ['id']),
    edits: false,
    run: ({ id }) => {
      const c = clipOr(id)
      const props = clipDefs(c).filter((d) => d.type !== 'path').map((d) => {
        const o: { [k: string]: Json } = { path: d.path, label: d.fx ? `${d.fx.name}: ${d.label}` : d.label, type: d.type }
        if (d.min !== undefined) o.min = d.min
        if (d.max !== undefined) o.max = d.max
        if (c.props[d.path]?.split) o.split = true
        if (d.unit) o.unit = d.unit.trim()
        if (d.options) o.options = d.options.map((x) => ({ value: x.value, label: x.label }))
        return o
      })
      const fields = Object.entries(FIELDS).filter(([, f]) => !f.kinds || f.kinds.includes(c.kind)).map(([path, f]) => ({ path, type: f.type, about: f.about, ...(f.values ? { values: f.values } : {}) }))
      return { id: c.id, kind: c.kind, props, fields }
    },
  },
  {
    name: 'transcript_get',
    title: 'Расшифровка речи',
    description: 'Слова речи видео или звука со временем таймлайна: [{ i, text, start, end }], звуки раздумья без слова («э», «мм») — с sound: true, и паузы между словами длиннее 0,3 с. Если у слоя есть субтитры — слова из них, иначе распознавание (до минуты на минуту речи). По этому решай, что вырезать по смыслу, и вызывай cut_ranges. lang: auto, ru или en.',
    params: obj({ clipId: S.id, lang: { type: 'string', enum: ['auto', 'ru', 'en'], description: 'язык речи, по умолчанию auto' } }, ['clipId']),
    edits: false,
    run: async ({ clipId, lang }) => {
      const c = pauseSource(clipOr(clipId).id) ?? fail(`В слое ${String(clipId)} нет звука: расшифровка — только у видео и звука со звуком`)
      const lv = await analyzeClip(c, true)
      const cw = lv && (await clipWords(c, (lang as SpeechLang) ?? 'auto'))
      if (!lv || !cw) return fail('Анализ прерван (окно «Черновой монтаж» или субтитры заняли распознавание). Повтори вызов.')
      const words = withSounds(cw.words, lv, c.duration)
      const at = (t: number) => r3(c.start + t)
      const pauses: Json[] = []
      for (let i = 1; i < words.length; i++) if (words[i].t0 - words[i - 1].t1 >= 0.3) pauses.push({ start: at(words[i - 1].t1), end: at(words[i].t0) })
      return {
        clipId: c.id, lang: cw.lang, from: cw.from,
        text: words.filter((w) => !w.sound).map((w) => w.text).join(' '),
        words: words.map((w, i) => ({ i, text: w.text, start: at(w.t0), end: at(w.t1), ...(w.sound ? { sound: true } : {}) })),
        pauses,
      }
    },
  },
  {
    name: 'frame_png',
    title: 'Кадр картинкой',
    description: 'Кадр ролика в момент time как PNG base64, уменьшенный до maxSize по большей стороне (по умолчанию 512). Смотри на результат после правок. Плейхед не меняется. Вернёт { png, width, height, time }.',
    params: obj({ time: S.time, maxSize: { type: 'integer', minimum: 64, maximum: 2048, description: 'наибольшая сторона, px' } }, ['time']),
    edits: false,
    run: async ({ time, maxSize }) => {
      const t = timeArg(time, 'time', projectDuration(st().clips))
      const was = st().time
      const n = Math.min(Math.floor(t * fps() + 1e-6), Math.max(0, Math.round(projectDuration(st().clips) * fps()) - 1))
      const { data, W, H } = await framePixels(n)
      playback.seek(was)
      const k = Math.min(1, ((maxSize as number) ?? 512) / Math.max(W, H))
      const w = Math.max(1, Math.round(W * k))
      const h = Math.max(1, Math.round(H * k))
      const flip = new Uint8ClampedArray(W * H * 4)
      for (let y = 0; y < H; y++) flip.set(data.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4)
      const full = new OffscreenCanvas(W, H)
      full.getContext('2d')!.putImageData(new ImageData(flip, W, H), 0, 0)
      const small = new OffscreenCanvas(w, h)
      const g = small.getContext('2d')!
      g.imageSmoothingQuality = 'high'
      g.drawImage(full, 0, 0, w, h)
      const buf = new Uint8Array(await (await small.convertToBlob({ type: 'image/png' })).arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return { png: btoa(bin), width: w, height: h, time: r3(n / fps()) }
    },
  },
  {
    name: 'catalog',
    title: 'Что есть в редакторе',
    description: 'Списки из интерфейса. Для обзора эффектов и анимаций задай brief=true. Для поиска используй query (название или id), для точных настроек эффекта type. assets — доступные материалы проекта, shapes — фигуры, behaviors — поведения, lines — формы и стили линий, blends — режимы наложения. what: effects — эффекты картинки для effect_add (type, name, category, params: key, label, type, min, max, def); sound_effects — звуковые эффекты для effect_add; sound_looks — «Готовые звуки» для sound_look (обработка голоса и музыки одним набором); backgrounds — фоны для background_add; animations — появления и исчезновения для clip_animate (id, name, desc; only: text — только у текста, line — только у линии, model — только у 3D-модели; duration — рекомендуемая длительность в секундах); fonts — встроенные шрифты с кириллицей (есть всегда; шрифты пользователя и Google — font_search); eases — плавности ключей. Звуки из библиотеки — sound_list.',
    params: obj({
      what: { type: 'string', enum: ['effects', 'sound_effects', 'sound_looks', 'backgrounds', 'animations', 'fonts', 'eases', 'counter_looks', 'carousel_presets', 'carousel_forms', 'model_shows', 'model_assets', 'assets', 'shapes', 'lines', 'behaviors', 'blends', 'focus_looks', 'subtitle_styles'] },
      query: { type: 'string', description: 'поиск по названию, категории или id' },
      type: { type: 'string', description: 'точный тип для effects, sound_effects или backgrounds' },
      brief: { type: 'boolean', description: 'убрать параметры эффектов и описания анимаций' },
      offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1 },
    }, ['what']),
    edits: false,
    run: async ({ what, query, type, brief, limit, offset }) => {
      const q = String(query ?? '').trim().toLowerCase()
      const page = (rows: Json[], search = true) => {
        const list = q && search ? rows.filter(row => {
          const values = row && typeof row === 'object' ? Object.values(row) : [row]
          return values.some(v => typeof v === 'string' && v.toLowerCase().includes(q))
        }) : rows
        const start = Number(offset ?? 0)
        return list.slice(start, limit === undefined ? undefined : start + Number(limit))
      }
      if (what === 'effects' || what === 'backgrounds' || what === 'sound_effects') {
        const list = what === 'effects' ? EFFECTS.filter(d => d.category !== 'Фон') : what === 'backgrounds' ? backgroundTypes() : AUDIO_FX
        const entry = (d: { name: string; type: string; category: string }) => ({ label: d.name + ' ' + d.category, type: d.type })
        const match = fxFilter(q, list.map(entry))
        return page(list.filter(d => (type === undefined || type === d.type) && (!match || match(entry(d)))).map(d => {
          const info: Record<string, Json> = { type: d.type, name: d.name, category: d.category }
          if (what === 'effects') info.proximity = canInfluence(d.type)
          if (brief) return info
          const def = fxInfo(d.type)!
          // background_add создаёт фигуру. При добавлении значения могут отличаться от подстановки для старых проектов.
          const initial = what === 'backgrounds' ? effectDef(d.type)?.defaults?.({ solid: false }) : undefined
          info.params = def.params.filter(p => p.type !== 'path').map(p => ({
            key: p.key, label: p.label, type: p.type, def: initial?.[p.key] ?? p.def, ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}),
            ...(p.unit ? { unit: p.unit.trim() } : {}), ...(p.alpha ? { alpha: true } : {}), ...(p.options ? { options: p.options.map(o => o.value + ' — ' + o.label) } : {}),
          }))
          const presets = d.type === 'ascii' ? ASCII_PRESETS : def.presets
          if (presets?.length) info.presets = presets.map((p, index) => ({ index, name: p.label }))
          const motion = effectMotionPresets(d.type).presets
          if (motion.length) info.motion = motion.map(p => p.label)
          if (effectDef(d.type)?.canvas?.vignette) info.vignette = true
          return info
        }), false)
      }
      if (type !== undefined) fail('type — для effects, sound_effects или backgrounds')
      if (what === 'assets') return page(Object.values(st().assets).map(a => ({
        id: a.id, kind: a.kind, name: a.name, ...('duration' in a ? { duration: a.duration } : {}),
        ...('width' in a ? { width: a.width, height: a.height } : {}), ...(a.kind === 'video' ? { fps: a.fps, sound: a.hasAudio } : {}),
      })))
      if (what === 'shapes') {
        const entries = await loadShapes(), names = shapeNames(entries)
        return page([...QUICK_SHAPES.map(id => ({ id, name: QUICK_NAMES[id] })),
          ...entries.map(e => ({ id: e.id, name: names.get(e.id)!, category: SHAPE_CATEGORIES[e.cat] }))])
      }
      if (what === 'lines') return page([...LINE_FORMS.map(f => ({ ...f, kind: 'form' })), ...LINE_STYLES.map(s => ({ ...s, kind: 'style' })), ...LINE_HEADS.map(h => ({ id: h.id, name: h.name, kind: 'head' }))])
      if (what === 'blends') return page(BLEND_MODES.map(m => ({ ...m })))
      if (what === 'behaviors') return page(Object.entries(BEHAVIORS).map(([id, b]) => ({ id, name: b.name, modes: b.modes ?? [], params: b.params.map(p => ({ ...p })) })))
      if (what === 'focus_looks') return page(FOCUS_LOOKS.map(({ id, name, title }) => ({ id, name, title })))
      if (what === 'subtitle_styles') return page([...subtitleStyles(st().project), ...st().subtitleStyles].map(({ id, name, group }) => ({ id, name, group })))
      if (what === 'sound_looks') return page(LOOKS.map((l) => ({ id: l.id, name: l.name, group: l.group, hint: l.hint })))
      if (what === 'counter_looks') return page(COUNTER_LOOKS.map(l => ({ id: l.id, name: l.name, group: l.group })))
      if (what === 'carousel_presets') return page(CAROUSEL_PRESETS.map(p => ({ id: p.id, name: p.name, form: p.form, motion: p.motion })))
      if (what === 'carousel_forms') return page(Object.entries(FORM_SEAT).map(([id, seat]) => ({ id, seat })))
      if (what === 'model_shows') return page(MODEL_SHOWS.map(p => ({ ...p })))
      if (what === 'model_assets') return page(Object.values(st().assets).filter(a => a.kind === 'model').map(a => ({ id: a.id, name: a.name, animations: modelAnimations(a.id) })))
      if (what === 'fonts') return page(FONTS.map((f) => ({ family: f.family, weights: f.weights, style: f.style })))
      if (what === 'eases') return page([...Object.keys(EASES), ...EASE_FNS, ...st().easePresets.map(p => p.id)])
      const pick = (list: readonly { id: string; name: string; desc: string; duration?: number }[], only?: string) => list.map((p) => ({ id: p.id, name: p.name, ...(brief ? {} : { desc: p.desc }), ...(p.duration ? { duration: p.duration } : {}), ...(only ? { only } : {}) }))
      return page([...pick(ANIM_PRESETS), ...pick(TEXT_ANIM_PRESETS, 'text'), ...pick(LINE_ANIM_PRESETS, 'line'), ...pick(MODEL_ANIM_PRESETS, 'model')])
    },
  },

  {
    name: 'font_search',
    title: 'Найти шрифт',
    description: 'Шрифты программы и каталога Google Fonts по имени и категории. source: installed — в программе (встроенные, свои файлы пользователя, уже скачанные из Google, системные, если пользователь открывал их в окне шрифтов), google — каталог Google Fonts (перед использованием — font_install), favorites — избранное пользователя, recent — недавние. style: sans, serif, display, hand, mono. cyr: true — только с кириллицей (по умолчанию true). Вернёт до limit записей: family, weights, italic, style, cyr, source (builtin, library, system, google), installed.',
    params: obj({
      query: { type: 'string', description: 'часть имени, без учёта регистра' },
      source: { type: 'string', enum: ['installed', 'google', 'favorites', 'recent'] },
      style: { type: 'string', enum: ['sans', 'serif', 'display', 'hand', 'mono'] },
      cyr: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    }),
    edits: false,
    run: async ({ query, source = 'installed', style, cyr = true, limit = 40 }) => {
      await loadFontLibrary()
      if (source === 'google') await loadGoogleCatalog()
      const s = useFonts.getState(), q = String(query ?? '').toLowerCase()
      const list = source === 'google' ? (s.google ?? []).map((g) => fontDef(g.family))
        : source === 'favorites' ? s.favorites.map(fontDef) : source === 'recent' ? s.recent.map(fontDef)
        : [...FONTS.map((f) => fontDef(f.family)), ...s.library, ...(s.system ?? [])]
      return list.filter((d) => d.source && (!q || d.family.toLowerCase().includes(q)) && (!style || d.style === style) && (!cyr || d.cyr))
        .slice(0, limit as number)
        .map((d) => ({ family: d.family, weights: d.weights, italic: !!d.italic, style: d.style, cyr: !!d.cyr, source: d.source!, installed: isInstalled(d.family) }))
    },
  },
  {
    name: 'font_install',
    title: 'Скачать шрифт Google',
    description: 'Скачивает семейство из каталога Google Fonts (font_search source google) в программу: дальше оно работает без интернета и доступно в fontFamily. Уже установленное возвращается сразу. Вернёт family, weights, italic.',
    params: obj({ family: { type: 'string', description: 'точное имя из font_search' } }, ['family']),
    edits: false,
    run: async ({ family }) => {
      await Promise.all([loadFontLibrary(), loadGoogleCatalog()])
      const d = fontDef(family as string)
      if (!d.source) fail(`нет «${family}» ни в программе, ни в каталоге Google: font_search source google`)
      const def = await installGoogleFont(d.family)
      return { family: def.family, weights: def.weights, italic: !!def.italic }
    },
  },

  // ---------------- инструменты v3 ----------------
  {
    name: 'counter_set', title: 'Счётчик',
    description: 'Включить счётчик у текста и задать «От — До — Длительность» (секунды), текст вокруг числа, анимацию из catalog counter_looks и формат. Переход занимает весь отрезок ключей. enabled false выключает счётчик, сохраняя настройки. Один шаг отмены.',
    params: obj({ id: S.id, enabled: { type: 'boolean' }, look: { type: 'string', enum: COUNTER_LOOKS.map(l => l.id) }, from: { type: 'number' }, to: { type: 'number' }, duration: { type: 'number', minimum: 0.01 }, text: { type: 'string' }, format: { type: 'string', enum: ['number', 'time', 'compact'] }, decimals: { type: 'integer', minimum: 0, maximum: 6 }, prefix: { type: 'string' }, suffix: { type: 'string' }, minDigits: { type: 'integer', minimum: 1, maximum: 15 } }, ['id']), edits: true,
    run: ({ id, enabled, look, from, to, duration, text, ...settings }) => {
      const c = kindOr(id, 'text')
      batchHistory(() => only([c.id], () => {
        if (!c.counter) enableCounter(c.id, true)
        if (look !== undefined) applyCounterLook(c.id, look as CounterLookId)
        if (text !== undefined) setCounterText(c.id, text as string)
        if (Object.keys(settings).length) setCounterSettings(c.id, settings as Partial<CounterSettings>)
        const range = { ...(from !== undefined ? { from: from as number } : {}), ...(to !== undefined ? { to: to as number } : {}), ...(duration !== undefined ? { duration: duration as number } : {}) }
        if (Object.keys(range).length) setCounterRange(c.id, range)
        if (enabled !== undefined) setCounterEnabled(c.id, enabled as boolean)
      }))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'carousel_create', title: 'Создать карусель',
    description: 'Собрать выбранные ids в папку-карусель, применить форму из catalog carousel_forms или готовый вид из carousel_presets. Числа car.* дальше меняются clip_set/clip_keys. Возвращает сводку новой папки. Один шаг отмены.',
    params: obj({ ids: { type: 'array', items: S.id, minItems: 2 }, form: { type: 'string', enum: Object.keys(FORM_SEAT) }, preset: { type: 'string', enum: CAROUSEL_PRESETS.map(p => p.id) } }, ['ids']), edits: true,
    run: ({ ids, form, preset }) => {
      const clips = (ids as string[]).map(id => editable(clipOr(id)))
      if (new Set(clips.map(c => c.id)).size < 2 || clips.some(c => !['video', 'image', 'model', 'text', 'shape', 'line', 'group'].includes(c.kind))) fail('Для карусели нужны хотя бы два разных визуальных слоя')
      let id: string | null = null
      batchHistory(() => only(clips.map(c => c.id), () => {
        id = carouselFromSelection((form as CarouselForm) ?? 'line')
        if (id && preset) applyCarouselPreset(id, preset as string)
      }))
      return summary(clipOr(id ?? fail('Эти слои не удалось собрать в карусель')))
    },
  },
  {
    name: 'carousel_set', title: 'Настроить карусель',
    description: 'Форма, готовый вид, показ и анимация карусели. enter и exit занимают края клипа, drive и steps идут между ними. fitSteps распределяет все карточки по времени показа (кроме сферы), swipe задаёт жест стопки. fit вписывает в кадр. Числа задаются через clip_set/clip_keys.',
    params: obj({
      id: S.id, form: { type: 'string', enum: Object.keys(FORM_SEAT) }, preset: { type: 'string', enum: CAROUSEL_PRESETS.map(p => p.id) },
      motion: { type: 'string', enum: ['still', 'drive', 'steps', 'keys'] }, seat: { type: 'string', enum: ['face', 'path', 'ribbon'] },
      loop: { type: 'boolean' }, close: { type: 'boolean' }, flex: { type: 'boolean' }, edges: { type: 'boolean' }, fit: { type: 'boolean' },
      enter: { type: 'string', enum: Object.keys(CAR_EDGES) }, exit: { type: 'string', enum: Object.keys(CAR_EDGES) },
      enterOrder: { type: 'string', enum: Object.keys(CAR_ORDERS) }, exitOrder: { type: 'string', enum: Object.keys(CAR_ORDERS) },
      enterStart: { type: 'string', enum: Object.keys(CAR_STARTS) }, exitStart: { type: 'string', enum: Object.keys(CAR_STARTS) },
      fitSteps: { type: 'boolean' }, swipe: { type: 'string', enum: Object.keys(CAR_SWIPES) }, stepEase: { type: 'string', enum: [...Object.keys(EASES), ...EASE_FNS] },
    }, ['id']), edits: true,
    run: ({ id, form, preset, motion, fit, stepEase, ...patch }) => {
      const g = kindOr(id, 'group')
      if (!g.carousel) fail('Это обычная папка: сначала carousel_create')
      if (stepEase) patch.stepEase = easeOf(stepEase as string)
      batchHistory(() => only([g.id], () => {
        if (preset) applyCarouselPreset(g.id, preset as string)
        if (form) setCarouselForm(g.id, form as CarouselForm)
        if (motion) setCarouselMotion(g.id, motion as Carousel['motion'])
        if (Object.keys(patch).length) patchCarousel(g.id, patch as Partial<Carousel>)
        if (fit) fitToFrame(g.id)
      }))
      return summary(clipOr(g.id))
    },
  },
  {
    name: 'model_set', title: 'Настроить 3D-модель',
    description: 'Подача модели из catalog model_shows, анимация файла (catalog model_assets), повтор, окружение, пол и вращение на месте. floorSpace: world (по умолчанию) — горизонтальный пол внизу кадра независимо от вращения модели и её родителей, подъём floorLift идёт вертикально; local — пол и подъём поворачиваются со слоем. Свои размеры, повороты, скорость анимации, свет и глубина (depth.*: затемнение, туман, яркость, размытие и фокус по поверхности объёма) — свойства через clip_set/clip_keys. Файл модели пользователь импортирует мышью.',
    params: obj({ id: S.id, show: { type: 'string', enum: MODEL_SHOWS.map(p => p.id) }, anim: { type: 'string', description: 'имя анимации файла; пустая строка — выключить' }, animLoop: { type: 'string', enum: MODEL_LOOPS.map(p => p.id) }, modelEnv: { type: 'string', enum: MODEL_ENVS.map(p => p.id) }, floor: { type: 'boolean' }, floorSpace: { type: 'string', enum: ['world', 'local'], description: 'world — внизу кадра, local — с объектом' }, spin: { type: 'boolean' } }, ['id']), edits: true,
    run: ({ id, show, spin, anim, ...fields }) => {
      const c = kindOr(id, 'model')
      if (anim && !modelAnimations(c.assetId).some(a => a.name === anim)) fail(`Нет анимации «${String(anim)}»: ${modelAnimations(c.assetId).map(a => a.name).join(', ') || 'в файле анимаций нет'}`)
      batchHistory(() => only([c.id], () => {
        if (show) applyModelShow(c.id, show as ModelShow, fps())
        st().updateClip(c.id, { ...fields, ...(anim !== undefined ? { anim: anim || null } : {}) } as Partial<ModelClip>)
        if (spin !== undefined && !!modelSpin(clipOr(c.id) as ModelClip) !== spin) toggleModelSpin(c.id)
      }))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'track_point', title: 'Точка слежения',
    description: 'Создать или поправить точку видео. x/y — доли кадра исходного файла (0–1), radius — полуразмер рамки в долях меньшей стороны, smooth — сглаживание 0–1. Поправка ставится на кадре под плейхедом. trackId не передан — новая точка; remove true удаляет существующую без скачка прикреплённых слоёв. Возвращает trackId и данные точки.',
    params: obj({ id: S.id, trackId: { type: 'string' }, x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, radius: { type: 'number', minimum: 0.012, maximum: 0.25 }, smooth: { type: 'number', minimum: 0, maximum: 1 }, remove: { type: 'boolean' } }, ['id']), edits: true,
    run: ({ id, trackId, x, y, radius, smooth, remove }) => {
      const v = videoOr(id)
      if (trackId !== undefined) trackOr(v, trackId)
      if ((x === undefined) !== (y === undefined)) fail('Передай x и y вместе')
      if (remove && !trackId) fail('Для удаления нужен trackId')
      if (useTracking.getState().run) fail('Уже идёт трекинг: дождись окончания или нажми «Стоп»')
      let target = trackId as string | undefined
      batchHistory(() => {
        if (remove) { removeTrack(v.id, target!); return }
        target ??= addTrack(v.id) ?? fail('Точка не создалась: исходник видео недоступен')
        if (x !== undefined) moveTrackBox(v.id, target, [x as number, y as number])
        if (radius !== undefined) resizeTrackBox(v.id, target, radius as number)
        if (smooth !== undefined) setTrackSmooth(v.id, target, smooth as number)
      })
      return { videoId: v.id, trackId: target ?? null, track: remove ? null : JSON.parse(JSON.stringify(trackOr(videoOr(v.id), target))) as Json }
    },
  },
  {
    name: 'track_run', title: 'Отследить точку',
    description: 'Настоящий анализ точки видео: all — весь слой от плейхеда, fwd — вперёд, back — назад. Дождётся конца (можно остановить кнопкой в редакторе). Возвращает число хороших/потерянных отсчётов. Точка создаётся track_point.',
    params: obj({ id: S.id, trackId: { type: 'string' }, direction: { type: 'string', enum: ['all', 'fwd', 'back'] } }, ['id', 'trackId']), edits: true,
    run: async ({ id, trackId, direction }) => {
      const v = videoOr(id)
      trackOr(v, trackId)
      if (!runTrack(v.id, trackId as string, (direction as 'all' | 'fwd' | 'back') ?? 'all')) fail('Трекинг не запустился: проверь исходник и не идёт ли другой анализ')
      await new Promise<void>(resolve => {
        const unsubscribe = useTracking.subscribe(s => { if (!s.run) { unsubscribe(); resolve() } })
        if (!useTracking.getState().run) { unsubscribe(); resolve() }
      })
      const t = trackOr(videoOr(v.id), trackId)
      return { videoId: v.id, trackId: t.id, good: t.samples.filter(s => s.q > 0).length, lost: t.samples.filter(s => s.q === 0).length }
    },
  },
  {
    name: 'track_follow', title: 'Следовать за точкой',
    description: 'Прикрепить ids к точке видео (videoId, trackId) без скачка на кадре под плейхедом. scale/rotate — повторять масштаб/поворот, scaleAmt/rotateAmt/distAmt — силы 0–1. Без videoId — отвязать без скачка. Положение следует всегда.',
    params: obj({ ids: { type: 'array', items: S.id, minItems: 1 }, videoId: { type: 'string' }, trackId: { type: 'string' }, scale: { type: 'boolean' }, rotate: { type: 'boolean' }, scaleAmt: { type: 'number', minimum: 0, maximum: 1 }, rotateAmt: { type: 'number', minimum: 0, maximum: 1 }, distAmt: { type: 'number', minimum: 0, maximum: 1 } }, ['ids']), edits: true,
    run: ({ ids, videoId, trackId, scale, rotate, ...amount }) => {
      const list = (ids as string[]).map(id => editable(clipOr(id)))
      if (videoId) {
        trackOr(videoOr(videoId), trackId)
        const candidates = followCandidates(st().clips, videoOr(videoId).id)
        if (list.some(c => !candidates.some(v => v.id === c.id))) fail('Эти слои не могут следовать за данным видео: проверь вид слоя и циклические привязки')
      }
      batchHistory(() => {
        setFollow(list.map(c => c.id), videoId ? { videoId: videoId as string, trackId: trackId as string } : null)
        if (scale !== undefined || rotate !== undefined) setFollowRepeat(list.map(c => c.id), { ...(scale !== undefined ? { scale: scale as boolean } : {}), ...(rotate !== undefined ? { rotate: rotate as boolean } : {}) })
        if (Object.keys(amount).length) setFollowAmount(list.map(c => c.id), amount as { scaleAmt?: number; rotateAmt?: number; distAmt?: number })
      })
      return list.map(c => summary(clipOr(c.id)))
    },
  },
  {
    name: 'video_reframe', title: 'Держать объект в кадре',
    description: 'Камера за точкой у самого видео. enabled false выключает; trackId — точка видео (пустая строка — центр), hold — [x,y] доли кадра проекта, smooth 0–1, zoom 1 = 100%, cover — без пустых краёв, horizontal — только по горизонтали. Разрез сохраняет контекст сглаживания.',
    params: obj({ id: S.id, enabled: { type: 'boolean' }, trackId: { type: 'string' }, hold: { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, minItems: 2, maxItems: 2 }, smooth: { type: 'number', minimum: 0, maximum: 1 }, zoom: { type: 'number', minimum: 0.1, maximum: 8 }, cover: { type: 'boolean' }, horizontal: { type: 'boolean' } }, ['id']), edits: true,
    run: ({ id, enabled, trackId, ...patch }) => {
      const v = videoOr(id)
      if (trackId) trackOr(v, trackId)
      batchHistory(() => setReframe(v.id, enabled === false ? null : { ...patch, ...(trackId !== undefined ? { trackId: (trackId as string) || null } : {}) }))
      return summary(clipOr(v.id))
    },
  },
  {
    name: 'proximity_set', title: 'Влияние на объекты папки',
    description: 'На папке id волна слева направо (wave), от точки (circle) или приближение слоя (layer, sourceId). Для волны start и duration в секундах, по умолчанию от курсора на 1,6 с, keep сохраняет результат после прохода. changes заменяет простые отклики, по умолчанию scale. Для одних эффектов передай changes=[] и добавляй их через effect_add с proximity=true. Настройки через clip_set и clip_keys по путям prox.<отклик>, prox.radius в px, prox.angle в градусах, prox.center в px кадра, prox.soft и prox.amount от 0 до 1. Масштаб и непрозрачность — множители, сдвиг и поворот — [x,y,z]. enabled отключает без потерь, remove удаляет настройки. Вернёт сводку папки.',
    params: obj({ id: S.id, mode: { type: 'string', enum: ['wave', 'circle', 'layer'] }, sourceId: S.id,
      changes: { type: 'array', items: { type: 'string', enum: Object.keys(reactions) } },
      keep: { type: 'boolean' }, enabled: { type: 'boolean' }, remove: { type: 'boolean' }, start: S.time, duration: { type: 'number', minimum: .001 } }, ['id']), edits: true,
    run: ({ id, sourceId, changes, remove, start, duration, ...options }) => {
      const g = kindOr(id, 'group')
      const patch = options as Partial<Proximity>
      if (changes) patch.changes = [...new Set(changes as Reaction[])]
      if (sourceId) {
        const c = clipOr(sourceId)
        if (!proximitySources(st().clips, g).some(x => x.track === c.track)) fail('Выбери другую дорожку с объектом или Null, пересекающуюся с папкой по времени')
        patch.track = c.track
        patch.mode ??= 'layer'
      }
      if (!remove && (patch.mode ?? g.proximity?.mode) === 'layer' && !(patch.track ?? g.proximity?.track)) fail('Для приближения передай sourceId')
      batchHistory(() => setProximity(g, remove ? null : patch, start as number | undefined, duration as number | undefined))
      return summary(clipOr(id))
    },
  },
  {
    name: 'morph_set', title: 'Превращение слоя',
    description: `Превратить фигуру, фото, видео или текст в другой слой той же папки. Продолжай цепочку от цели предыдущего перехода. Нужен нахлёст от двух кадров между соседними переходами, без циклов и второй связи в ту же цель. targetId пустой — снять. start и duration в секундах таймлайна, по умолчанию от курсора на 0.8 с. Время ограничено соседними переходами. Вернёт фактические morph.start, morph.end и morph.duration. Стили — ${Object.entries(styleHints).map(([id,hint]) => id + ' — ' + hint).join(', ')}. По умолчанию flow, завершение smooth.`,
    params: obj({ id: S.id, targetId: { type: 'string' }, style: { type: 'string', enum: Object.keys(styles) }, finish: { type: 'string', enum: Object.keys(finishes) }, start: { type: 'number', minimum: 0 }, duration: { type: 'number', minimum: 0.001 } }, ['id', 'targetId']), edits: true,
    run: ({ id, targetId, start, duration, ...options }) => {
      const c = editable(clipOr(id))
      const target = targetId ? clipOr(targetId) : null
      if (target && !morphTargets(st().clips, c, st().project.fps || 30).includes(target)) fail('Нужна свободная цель в той же папке без возврата по цепочке и минимум два общих кадра между переходами')
      batchHistory(() => setMorph(c, target, options as Partial<Morph>, start as number | undefined, duration as number | undefined))
      return summary(clipOr(id))
    },
  },
  {
    name: 'line_heads', title: 'Наконечники линии',
    description: 'Выбрать наконечники в начале и конце линии. Пропущенный конец сохраняется. reveal — ride вместе с линией, end в конце (рукописные рисуются штрихом). ' + LINE_HEADS.map(h => h.id + ' — ' + h.name).join(', '),
    params: obj({ id: S.id, start: { type: 'string', enum: LINE_HEADS.map(h => h.id) }, end: { type: 'string', enum: LINE_HEADS.map(h => h.id) }, reveal: { type: 'string', enum: ['ride', 'end'] } }, ['id']), edits: true,
    run: ({ id, start, end, reveal }) => {
      const c = editable(clipOr(id))
      if (c.kind !== 'line') return fail('Выбери линию')
      const heads = { ...c.heads }
      if (start !== undefined) heads.start = isLineHead(start) ? start : fail('Неизвестный наконечник в начале')
      if (end !== undefined) heads.end = isLineHead(end) ? end : fail('Неизвестный наконечник в конце')
      if (reveal !== undefined && reveal !== 'ride' && reveal !== 'end') return fail('Неизвестный режим появления')
      const headsReveal = reveal ?? c.headsReveal
      batchHistory(() => st().updateClip(c.id, { heads, headsReveal }))
      return { ...heads, reveal: reveal ?? c.headsReveal }
    },
  },
  {
    name: 'motion_line', title: 'Движение по линии',
    description: 'Привязать слой к линии: lineId — её id, пустая строка — снять привязку. Доля пути pathProgress — обычные ключи, создаются от начала до конца слоя. orient — поворачивать по касательной, end — за концом прорисовки.',
    params: obj({ id: S.id, lineId: { type: 'string' }, orient: { type: 'boolean' }, end: { type: 'boolean' } }, ['id', 'lineId']), edits: true,
    run: ({ id, lineId, ...patch }) => {
      const c = editable(clipOr(id))
      if (!c.props.position) fail('У этого слоя нет движения')
      if (lineId) {
        kindOr(lineId, 'line')
        if (!motionTargets(st().clips, [c.id]).some(line => line.id === lineId)) fail('Эта линия недоступна для привязки: проверь циклические привязки')
      }
      batchHistory(() => only([c.id], () => { bindMotionLine(c.id, lineId as string || null); if (Object.keys(patch).length) patchFollow(c.id, patch) }))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'text_line', title: 'Текст по линии и проезд',
    description: 'Пустить текст по существующей линии (lineId), запустить проезд за duration секунд (run true) или остановить (run false). Свой путь можно создать через line_add с path. Радиус, изгиб, скорость — свойства tp*.',
    params: obj({ id: S.id, lineId: { type: 'string' }, run: { type: 'boolean' }, duration: { type: 'number', minimum: 0.01 } }, ['id']), edits: true,
    run: ({ id, lineId, run, duration }) => {
      const c = kindOr(id, 'text')
      if (lineId) kindOr(lineId, 'line')
      batchHistory(() => only([c.id], () => {
        if (lineId !== undefined) bindTextLine(c.id, lineId as string || null)
        if (run === false) stopTextPath(c.id)
        else if (run === true) runTextPath(c.id, duration as number | undefined)
      }))
      return summary(clipOr(c.id))
    },
  },

  // ---------------- монтаж ----------------
  {
    name: 'clip_duplicate', title: 'Дублировать слой',
    description: 'Копия над исходным слоем, с ключами, вырезом и содержимым папки. Звук при наложении может выключиться. Вернёт сводку копии с новым id.',
    params: obj({ id: S.id }, ['id']), edits: true,
    run: ({ id }) => {
      const c = editable(clipOr(id))
      let copy: string | null = null
      batchHistory(() => { copy = duplicateClip(c.id, false) })
      return summary(clipOr(copy))
    },
  },
  {
    name: 'clip_freeze', title: 'Стоп-кадр',
    description: 'Стоп-кадр выделенного по id видео под плейхедом. copy — копия сверху, cut — в разрыв со сдвигом правой части дорожки. Вернёт сводку нового слоя PNG длительностью 3 с.',
    params: obj({ id: S.id, mode: { type: 'string', enum: ['copy', 'cut'] } }, ['id', 'mode']), edits: true,
    run: async ({ id, mode }) => {
      const c = videoOr(id)
      const copy = await freezeFrame(c.id, mode as 'copy' | 'cut')
      if (!copy) return fail('Стоп-кадр не вставлен. Проверь плейхед внутри видео, замки и свободное место внутри папки')
      return summary(clipOr(copy))
    },
  },
  {
    name: 'clip_group', title: 'Папки и составные клипы',
    description: 'group — собрать ids в папку. join — склеить части одной дорожки или собрать составной клип. ungroup — разобрать одну папку, её анимация не сохраняется. move — положить в папку folderId, out — вынуть на один уровень. Вернёт сводку результата или список слоёв.',
    params: obj({ ids: idsSchema, action: { type: 'string', enum: ['group', 'join', 'ungroup', 'move', 'out'] }, folderId: S.id }, ['ids', 'action']), edits: true,
    run: ({ ids, action, folderId }) => {
      const list = idsOf(ids)
      if (action !== 'move' && folderId !== undefined) fail('folderId нужен только для move')
      if (action === 'ungroup' && (list.length !== 1 || clipOr(list[0]).kind !== 'group')) fail('Для ungroup передай id одной папки')
      if (action === 'out' && list.some(id => !clipOr(id).parent)) fail('Выбери слои внутри папки')
      if (action === 'join' && (list.length < 2 || list.some(id => clipOr(id).kind === 'null'))) fail('Для join нужны части одной дорожки, кроме Null')
      const kids = st().clips.filter(c => c.parent === list[0]).map(c => c.id)
      let result: string | null = null
      batchHistory(() => only(list, () => {
        if (action === 'group') result = groupSelection() ?? fail('Не удалось собрать папку')
        if (action === 'join') result = combineClips(list) ?? fail('Выбери части одной дорожки в одной папке')
        if (action === 'move' && !moveIntoGroup(list, kindOr(folderId, 'group').id)) fail('Перенос невозможен. Проверь вложенность папок и замки')
        if (action === 'out') takeOutOfGroup(list)
        if (action === 'ungroup' && !ungroupSelection()) fail('Папка не разобрана')
      }))
      return result ? summary(clipOr(result)) : (action === 'ungroup' ? kids : list).map(id => summary(clipOr(id)))
    },
  },
  {
    name: 'clip_link', title: 'Привязать движение',
    description: 'Связать слои ids с targetId (например, Null), сохранив позу под плейхедом. Пустая строка снимает связь. Возвращает сводки слоёв.',
    params: obj({ ids: idsSchema, targetId: S.id }, ['ids', 'targetId']), edits: true,
    run: ({ ids, targetId }) => {
      const list = idsOf(ids), target = targetId ? clipOr(targetId) : null
      if (list.some(id => !canLink(st().clips, clipOr(id), target))) fail('Связь невозможна. Проверь типы слоёв и циклы')
      batchHistory(() => setLink(list, target?.id ?? null))
      return list.map(id => summary(clipOr(id)))
    },
  },
  {
    name: 'clip_stagger', title: 'Расставить лесенкой',
    description: 'Прибавить смещение времени к слоям в порядке ids. Первый остаётся на месте, второй сдвигается на step секунд, третий на два шага. body — весь слой, start или end — только указанный край.',
    params: obj({ ids: { ...idsSchema, minItems: 2 }, step: { type: 'number' }, edge: { type: 'string', enum: ['body', 'start', 'end'] } }, ['ids', 'step']), edits: true,
    run: ({ ids, step, edge = 'body' }) => {
      const list = idsOf(ids), { clips, assets } = st()
      if (list.length < 2 || list.some(id => clipOr(id).kind === 'focus' || ancestors(clips, clipOr(id)).some(p => list.includes(p.id)))) fail('Выбери разные слои без фокуса и без родительских папок в том же списке')
      const { index } = ladderSteps(list, list.at(-1)!)
      const { lo, hi } = ladderLimits(clips, index, edge as LadderEdge, assets, fps())
      const f = Math.round(Number(step) * fps())
      if (f < lo || f > hi || !f) fail('Шаг должен быть не меньше кадра и помещаться в границы исходников и папок')
      const next = applyLadder(clips, index, edge as LadderEdge, f, fps())
      batchHistory(() => useEditor.setState({ clips: settleLadder(next, index) }))
      return list.map(id => summary(clipOr(id)))
    },
  },
  {
    name: 'layout_size', title: 'Один размер',
    description: 'Привести видимые объекты к средней ширине, высоте или вписать в общую ячейку с сохранением пропорций. Вернёт сводки.',
    params: obj({ ids: { ...idsSchema, minItems: 2 }, mode: { type: 'string', enum: ['width', 'height', 'fit'] } }, ['ids', 'mode']), edits: true,
    run: async ({ ids, mode }) => {
      const list = idsOf(ids), { clips, selection, time, space } = st()
      if (space.mode !== 'frame' || list.length < 2 || alignCandidates(clips, list, time).length !== list.length || list.some(id => !stageBoxes().some(b => b.id === id))) fail('Нужны видимые слои в режиме «Камера»')
      st().setSelection(list)
      try { await sameSize(mode as SameSize) } finally {
        if (st().selection.length === list.length && list.every(id => st().selection.includes(id))) st().setSelection(selection)
      }
      return list.map(id => summary(clipOr(id)))
    },
  },
  {
    name: 'layout_align', title: 'Выровнять и распределить',
    description: 'Выровнять видимые слои на текущем кадре относительно кадра, выделения или папки. distributeX/Y — равные промежутки от трёх слоёв. Вернёт сводки слоёв.',
    params: obj({ ids: idsSchema, command: { type: 'string', enum: ['left', 'centerX', 'right', 'top', 'centerY', 'bottom', 'distributeX', 'distributeY'] }, reference: { type: 'string', enum: ['frame', 'selection', 'folder'] } }, ['ids', 'command']),
    edits: true,
    run: ({ ids, command, reference = 'frame' }) => {
      const list = idsOf(ids), { clips, time, space } = st()
      if (space.mode !== 'frame' || alignCandidates(clips, list, time).length !== list.length || list.some(id => !stageBoxes().some(b => b.id === id))) fail('Выбери видимые объекты в режиме «Камера» и поставь плейхед внутри них')
      if (String(command).startsWith('distribute') && list.length < 3) fail('Распределение требует от трёх слоёв')
      if (reference === 'selection' && list.length < 2) fail('Нужны два слоя или больше')
      if (reference === 'folder' && !alignFolder(clips, list)) fail('Нужна общая папка')
      batchHistory(() => only(list, () => alignSelected(command as AlignCommand, reference as AlignReference)))
      return list.map(id => summary(clipOr(id)))
    },
  },
  {
    name: 'audio_edit', title: 'Звук видео и голоса',
    description: `detach — отделить звук от видео. remove — убрать звук видео. restore — соединить с отделёнными звуковыми слоями этого файла или вернуть звук. voice — «Улучшить голос». level — «Выровнять» до ${TARGET_LUFS} LUFS с пиком до ${PEAK_CEILING} дБ, сохраняя форму ключей громкости. Вернёт сводку результата.`,
    params: obj({ id: S.id, action: { type: 'string', enum: ['detach', 'restore', 'remove', 'voice', 'level'] } }, ['id', 'action']), edits: true,
    run: async ({ id, action }) => {
      const c = editable(clipOr(id))
      if (c.kind !== 'video' && c.kind !== 'audio') return fail('Укажи видео или звуковой слой')
      if (action === 'level') {
        const { assets, project } = st(), asset = assets[c.assetId]
        if (!hasSound(c, assets) || (asset?.kind !== 'video' && asset?.kind !== 'audio')) return fail('Нужен слой с доступным звуком')
        const m = await measureClip(c, asset, fps())
        if (!m) return fail('В звуке тишина — выравнивать нечего')
        if (editable(clipOr(id)) !== c || st().project !== project) fail('Слой или проект изменился за время анализа. Проверь project_info')
        const gain = levelFor(m)
        batchHistory(() => useEditor.setState(s => ({ clips: s.clips.map(x => x === c ? withLevel(c, gain) : x) })))
        return { ...summary(clipOr(id)), measuredLUFS: r3(m.lufs), gain: r3(gain) }
      }
      const plan = action === 'restore' ? rejoinPlan(c.id) : null
      if (plan) [...plan.videos, ...plan.audios].forEach(editable)
      let result = c.id
      batchHistory(() => {
        if (action === 'restore') {
          if (!restoreAudio(c.id)) fail('Нет отделённого звука или видео без звука')
          result = plan?.videos[0].id ?? c.id
        } else {
          if (!hasSound(c, st().assets)) fail('У слоя нет звука')
          if (action === 'voice') addVoiceChain(c.id)
          else if (c.kind !== 'video') fail('Для отделения и удаления звука нужно видео')
          else if (action === 'detach') result = detachAudio(c.id) ?? fail('Не удалось отделить звук')
          else removeAudio(c.id)
        }
      })
      return summary(clipOr(result))
    },
  },
  {
    name: 'clip_split',
    title: 'Разрезать слой',
    description: 'Разрезать слой в момент time (с таймлайна, округляется до кадра). Вернёт { left, right } — id частей: левая сохраняет id.',
    params: obj({ id: S.id, time: S.time }, ['id', 'time']),
    edits: true,
    run: ({ id, time }) => {
      const c = editable(clipOr(id))
      const t = snap(time as number)
      if (t <= c.start || t >= clipEnd(c)) fail(`time ${time} с вне слоя ${r3(c.start)}–${r3(clipEnd(c))} с`)
      let right: string | null = null
      batchHistory(() => (right = splitClip(c.id, t)))
      return right ? { left: c.id, right } : fail('Разрезать не вышло: слишком близко к краю (меньше кадра) или это Null')
    },
  },
  {
    name: 'clip_delete',
    title: 'Удалить слои',
    description: 'Удалить слои. ripple: true — сомкнуть: всё правее на той же дорожке сдвигается влево на длину слоя. Вернёт новую длину ролика.',
    params: obj({ ids: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'id слоёв' }, ripple: { type: 'boolean', description: 'сомкнуть промежуток, по умолчанию false' } }, ['ids']),
    edits: true,
    run: ({ ids, ripple }) => {
      const list = (ids as string[]).map((x) => editable(clipOr(x)).id)
      batchHistory(() => deleteClips(list, !!ripple))
      return { deleted: list, duration: r3(projectDuration(st().clips)) }
    },
  },
  {
    name: 'clip_move',
    title: 'Сдвинуть слой',
    description: 'start — новое начало слоя, с таймлайна (до кадра); layer — номер дорожки среди соседей (0 — нижняя, больше — выше в стопке, рисуется поверх). Наехавший на соседа по строке уходит на новую дорожку над своей: внахлёст клипы не лежат. Вернёт сводку слоя.',
    params: obj({ id: S.id, start: S.time, layer: { type: 'integer', minimum: 0, description: 'место в стопке: 0 — самый нижний' } }, ['id']),
    edits: true,
    run: ({ id, start, layer }) => {
      const c = editable(clipOr(id))
      if (start === undefined && layer === undefined) fail('Нужен start или layer')
      if (c.kind === 'focus' && start !== undefined) {
        const a = snap(start as number), hit = st().clips.find((x) => x.kind === 'focus' && x.track === c.track && x.id !== c.id && x.start < a + c.duration - 1e-4 && clipEnd(x) > a + 1e-4)
        if (hit) fail(`Фокусы на одной дорожке не наезжают: ${r3(a)}–${r3(a + c.duration)} с занято фокусом ${hit.id} (${r3(hit.start)}–${r3(clipEnd(hit))} с). Сдвинь или укороти соседний (clip_trim)`)
      }
      batchHistory(() => {
        if (start !== undefined) moveClipTime(c.id, snap(start as number))
        if (layer !== undefined) st().moveClipTo(c.id, layer as number)
        // Клипы одной строки внахлёст не лежат: наехавший уходит на новую строку над своей, как в окне времени клипа
        settleClip(c.id)
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'clip_trim',
    title: 'Обрезать слой',
    description: 'Оставить от слоя только [from, to] (с таймлайна): лишнее по краям удаляется, место остаётся пустым (сомкнуть — cut_ranges). Можно один край. Вернёт сводку оставшегося слоя.',
    params: obj({ id: S.id, from: S.time, to: S.time }, ['id']),
    edits: true,
    run: ({ id, from, to }) => {
      let c = editable(clipOr(id))
      if (from === undefined && to === undefined) fail('Нужен from или to')
      const a = from === undefined ? c.start : snap(from as number)
      const b = to === undefined ? clipEnd(c) : snap(to as number)
      if (b - a < 1 / fps() - 1e-6 || a < c.start - 1e-6 || b > clipEnd(c) + 1e-6) fail(`[from, to] должен лежать внутри слоя ${r3(c.start)}–${r3(clipEnd(c))} с и быть не короче кадра`)
      let keep = c.id
      batchHistory(() => {
        if (b < clipEnd(c) - 1e-6) {
          const right = splitClip(c.id, b)
          if (right) deleteClips([right], false)
        }
        if (a > c.start + 1e-6) {
          const right = splitClip(c.id, a)
          if (right) {
            deleteClips([c.id], false)
            keep = right
          }
        }
      })
      c = clipOr(keep)
      return summary(c)
    },
  },
  {
    name: 'clip_speed',
    title: 'Скорость видео и звука',
    description: 'Замедлить или ускорить видео, звук или составной клип: играет тот же кусок файла, меняется длина. speed — 2 вдвое быстрее, 0.5 вдвое медленнее; или duration — сколько секунд занять, скорость посчитается. Клипы встык после него на той же дорожке едут за его концом, пустота сначала заполняется. Отделённый звук, ключи и субтитры следуют за видео. keepPitch: true (по умолчанию) — тон звука прежний, false — меняется вместе со скоростью. Вернёт сводку слоя.',
    params: obj({ id: S.id, speed: { type: 'number', minimum: SPEED_MIN, maximum: SPEED_MAX, description: '1 — обычная' }, duration: { type: 'number', minimum: 0.01, description: 'новая длина, с' }, keepPitch: { type: 'boolean' } }, ['id']),
    edits: true,
    run: ({ id, speed, duration, keepPitch }) => {
      const c = editable(clipOr(id))
      if (!hasSpeed(st().clips, c)) fail('Скорость есть у видео, звука и составного клипа')
      if (speed === undefined && duration === undefined && keepPitch === undefined) fail('Нужен speed, duration или keepPitch')
      if (speed !== undefined && duration !== undefined) fail('Или speed, или duration: длина следует из скорости')
      const v = duration === undefined ? speed as number | undefined : speedFor(st().clips, c, duration as number, fps())
      batchHistory(() => {
        if (v !== undefined) setSpeed([c.id], v)
        if (keepPitch !== undefined) setKeepPitch([c.id], keepPitch as boolean)
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'cut_ranges',
    title: 'Вырезать куски',
    description: 'Вырезать отрезки таймлайна и сомкнуть ролик, со сглаживанием звука на стыках 10 мс (как «Убрать паузы»). ranges — [[start, end], …] в секундах таймлайна, края округляются до кадра, пересечения сливаются. allTracks: true (по умолчанию) — резать все дорожки, чтобы музыка и титры не разъехались; false — только дорожку clipId. Вернёт сколько вырезано и новую длину.',
    params: obj({
      ranges: { type: 'array', minItems: 1, items: { type: 'array', items: { type: 'number', minimum: 0 }, minItems: 2, maxItems: 2 }, description: '[[start, end], …], секунды таймлайна' },
      allTracks: { type: 'boolean', description: 'все дорожки (по умолчанию true)' },
      clipId: { type: 'string', description: 'слой, чья дорожка режется при allTracks: false' },
    }, ['ranges']),
    edits: true,
    run: ({ ranges, allTracks, clipId }) => {
      const all = allTracks !== false
      if (!all && !clipId) fail('allTracks: false — нужен clipId: чья дорожка режется')
      const owner = clipId ? clipOr(clipId).id : st().clips[0]?.id ?? fail('В проекте нет слоёв')
      const dur = projectDuration(st().clips)
      const cuts: EditCut[] = (ranges as number[][]).map(([a, b], i) => {
        if (!(b > a)) fail(`ranges[${i}]: конец ${b} должен быть больше начала ${a}`)
        if (a > dur) fail(`ranges[${i}]: начало ${a} с за концом ролика ${r3(dur)} с`)
        return { a: snap(a), b: snap(Math.min(b, dur)), kind: 'manual' as const, on: true }
      }).filter((k) => k.b > k.a)
      if (!cuts.length) fail('Все отрезки короче кадра')
      const r = applyEditPlan({ clipId: owner, cuts }, { allTracks: all })
      return { cut: r.count, seconds: r3(r.seconds), duration: r3(projectDuration(st().clips)) }
    },
  },
  {
    name: 'roughcut_plan',
    title: 'План чернового монтажа',
    description: 'Найти, что вырезать в речи слоя: паузы (pauses: { min — паузы длиннее, с, 0.5; keep — сколько оставить от паузы, с, 0.15; pad — запас у речи, с, 0.05; mode — speech | loud } или false), звуки раздумья «э/эм/мм» (fillers, true), связки «ну/короче/типа/как бы» рядом с паузой (links, false), неудачные дубли фразы (retakes, true). Ничего не меняет. Вернёт { clipId, cuts: [{ start, end, kind, on, text }], seconds } — его можно поправить (on: false, сдвинуть края) и передать в roughcut_apply.',
    params: obj({
      clipId: S.id,
      pauses: { anyOf: [{ type: 'boolean' }, obj({ min: { type: 'number', minimum: 0.1, maximum: 5 }, keep: { type: 'number', minimum: 0, maximum: 1 }, pad: { type: 'number', minimum: 0, maximum: 0.5 }, mode: { type: 'string', enum: ['speech', 'loud'] } })], description: 'настройки пауз или false' },
      fillers: { type: 'boolean' }, links: { type: 'boolean' }, retakes: { type: 'boolean' },
      lang: { type: 'string', enum: ['auto', 'ru', 'en'] },
    }, ['clipId']),
    edits: false,
    run: async ({ clipId, pauses, fillers, links, retakes, lang }) => {
      const c = pauseSource(clipOr(clipId).id) ?? fail(`В слое ${String(clipId)} нет звука`)
      const p = pauses === false ? false : pauses === true || pauses === undefined ? {} : (pauses as { mode?: PauseMode })
      const plan = await planRoughCut(c.id, { pauses: p, fillers: fillers !== false, links: !!links, retakes: retakes !== false, lang: (lang as SpeechLang) ?? 'auto' })
      if (!plan) return fail('Анализ прерван. Повтори вызов.')
      return {
        clipId: c.id,
        cuts: plan.cuts.map((k) => ({ start: r3(k.a), end: r3(k.b), kind: k.kind, on: k.on, ...(k.text ? { text: k.text } : {}) })),
        seconds: r3(planTotal(plan.cuts).seconds),
        defaults: { min: PAUSE_DEFAULTS.min, keep: PAUSE_DEFAULTS.keep, pad: PAUSE_DEFAULTS.pad },
      }
    },
  },
  {
    name: 'roughcut_apply',
    title: 'Применить черновой монтаж',
    description: 'Вырезать включённые куски плана из roughcut_plan (можно отредактированного: on: false — оставить, края — свои), сомкнуть, сгладить стыки. allTracks как у cut_ranges. Один шаг отмены. Вернёт сколько вырезано и новую длину.',
    params: obj({ plan: obj({ clipId: S.id, cuts: { type: 'array', items: cutSchema }, seconds: { type: 'number' }, defaults: { type: 'object' } }, ['clipId', 'cuts']), allTracks: { type: 'boolean' } }, ['plan']),
    edits: true,
    run: ({ plan, allTracks }) => {
      const p = plan as { clipId: string; cuts: { start: number; end: number; kind?: CutKind; on?: boolean }[] }
      clipOr(p.clipId)
      const cuts: EditCut[] = p.cuts.map((k, i) => (k.end > k.start ? { a: snap(k.start), b: snap(k.end), kind: k.kind ?? 'manual', on: k.on !== false } : fail(`plan.cuts[${i}]: end должен быть больше start`)))
      const r = applyEditPlan({ clipId: p.clipId, cuts }, { allTracks: allTracks !== false })
      return { cut: r.count, seconds: r3(r.seconds), duration: r3(projectDuration(st().clips)) }
    },
  },

  // ---------------- оформление ----------------
  {
    name: 'colors_shuffle',
    title: 'Случайная палитра',
    description: 'Подобрать новую палитру в настройках эффекта на текущем кадре. Только для групп из нескольких цветов. Сохраняет прозрачность, возвращает пути и цвета HEX.',
    params: obj({ id: S.id, effectId: { type: 'string' } }, ['id', 'effectId']),
    edits: true,
    run: ({ id, effectId }): Json => {
      const c = editable(clipOr(id))
      const effect = c.effects.find(e => e.id === effectId) ?? fail('Нет такого эффекта на слое. Список — clip_get')
      const paths = effectColors(c, effect)
      if (!paths.length) fail('В текущем режиме эффекта нет изменяемой палитры')
      return { paths, colors: shuffleColors(c, paths) }
    },
  },
  {
    name: 'clip_crop',
    title: 'Кадрировать слой',
    description: 'Обрезать рамку фото или видео без сдвига и масштабирования. Укажи доли исходника, которые убрать с каждой стороны (0–1). Четыре нуля возвращают всю область. Для анимированных сторон правка ставит ключ под плейхедом. Вернёт id и отступы.',
    params: obj({ id: S.id, top: cropSide, right: cropSide, bottom: cropSide, left: cropSide }, ['id', 'top', 'right', 'bottom', 'left']),
    edits: true,
    run: (args) => {
      const { id, top, right, bottom, left } = args as { id: string; top: number; right: number; bottom: number; left: number }
      const c = editable(clipOr(id))
      if (!canCut(c)) return fail('Для кадрирования нужен слой фото или видео')
      if (left + right >= 1 || top + bottom >= 1) return fail('Сумма отступов по каждой оси должна быть меньше 1')
      writeCrop(c, [top, right, bottom, left])
      return { id: c.id, top, right, bottom, left }
    },
  },
  {
    name: 'clip_set',
    title: 'Задать свойство',
    description: 'Задать свойство или поле слоя. Свойство (из clip_props): без time — значение (если свойство анимировано, нужен time); с time — ключ анимации в этот момент (с таймлайна), анимация включается сама. Значения: число; позиция [x, y] или [x, y, z] в px кадра от левого верхнего угла (z — глубина, больше — дальше); масштаб [1, 1] = 100%; поворот [x, y, z] в градусах (z — в плоскости кадра); цвет «#rrggbb» или [r, g, b, a] с непрозрачностью; доли 0–1. Поле (text, fontFamily, fontWeight, uppercase, align, textPath, name, hidden, muted, locked, depthFocus: camera/own, iconWhenSelected у Null) — без time. Вернёт новое значение.',
    params: obj({ id: S.id, path: { type: 'string', description: 'путь свойства из clip_props или поле' }, value: S.value, time: S.time }, ['id', 'path', 'value']),
    edits: true,
    run: ({ id, path, value, time }): Json => {
      const p = path as string
      const layer = clipOr(id)
      const c = p === 'locked' && value === false && !ancestors(st().clips, layer).some(x => x.locked) ? layer : editable(layer)
      if (Object.hasOwn(FIELDS, p) && !Object.hasOwn(c.props, p)) {
        if (time !== undefined) fail(`«${p}» — поле, не анимируется: без time`)
        batchHistory(() => setField(c, p, value))
        return { id: c.id, path: p, value: (clipOr(c.id) as unknown as Record<string, Json>)[p] }
      }
      if (!Object.hasOwn(c.props, p)) fail(`У слоя «${c.name}» нет свойства «${p}». Свойства — clip_props, поля: ${Object.keys(FIELDS).join(', ')}`)
      if (c.props[p].split) fail(`«${p}» разделено по осям. Задавай ${axisPath(p, 0)}, ${axisPath(p, 1)} отдельно или объедини clip_axes`)
      const v = inValue(c, p, value)
      const prop = c.props[p]
      if (time === undefined && prop.keys.length) fail(`«${p}» анимировано (${prop.keys.length} ключ.): укажи time — ключ в этот момент, или замени ключи clip_keys`)
      batchHistory(() => useEditor.setState((s) => ({
        clips: s.clips.map((x) => {
          if (x.id !== c.id) return x
          if (time === undefined) return setPropValue(x, p, v, s.time, fps())
          const f = frameAt(x, time as number)
          const animated = x.props[p].keys.length ? x : withProp(x, p, { ...x.props[p], keys: [{ id: newKeyId(), f, v, ease: EASY_EASE }] })
          return setPropValue(animated, p, v, keyTime(x, f, fps()) + 0.25 / fps(), fps())
        }),
      })))
      const after = clipOr(c.id)
      return { id: c.id, path: p, value: outValue(p, time === undefined ? after.props[p].v : valueAt(after, p, (time as number) + 0.25 / fps(), fps())), keys: after.props[p].keys.length }
    },
  },
  {
    name: 'clip_keys',
    title: 'Анимация свойства',
    description: 'Заменить все ключи свойства: keys — [{ time (с таймлайна), value, ease? }]. ease — как значение идёт от этого ключа к следующему: linear, ease (мягко, по умолчанию), easeIn, easeOut, hold, outBack (с перелётом), outElastic, outBounce и др. (catalog eases). Пустой keys — снять анимацию, останется значение под плейхедом. Так делается моушн: появление, движение, пульс, смена цвета. Вернёт число ключей.',
    params: obj({ id: S.id, path: { type: 'string', description: 'путь свойства из clip_props' }, keys: { type: 'array', items: obj({ time: S.time, value: S.value, ease: { type: 'string', description: 'плавность к следующему ключу' }, bezier: bezierSchema, handles: obj({ in: pointSchema, out: pointSchema }) }, ['time', 'value']) } }, ['id', 'path', 'keys']),
    edits: true,
    run: ({ id, path, keys }) => {
      const p = path as string
      const c = editable(clipOr(id))
      if (!Object.hasOwn(c.props, p)) fail(`У слоя «${c.name}» нет свойства «${p}». Свойства — clip_props`)
      if (c.props[p].split) fail(`«${p}» разделено по осям: задавай «${axisPath(p, 0)}», «${axisPath(p, 1)}» отдельно или объедини clip_axes`)
      const list = keys as { time: number; value: unknown; ease?: string; bezier?: number[]; handles?: { in?: number[]; out?: number[] } }[]
      const made: Key[] = []
      for (const k of list) {
        const f = frameAt(c, k.time)
        const key: Key = { id: newKeyId(), f, v: inValue(c, p, k.value), ease: timingCurve(k) }
        if (k.handles) {
          if (!propDef(p, c.kind)?.spatial) fail('handles — только у пространственных свойств, например position')
          const vec = (v: number[] = []): Vec3 => [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]
          key.path = { in: vec(k.handles.in), out: vec(k.handles.out) }
        }
        const same = made.findIndex((x) => x.f === f)
        if (same >= 0) made[same] = key
        else made.push(key)
      }
      made.sort((a, b) => a.f - b.f)
      batchHistory(() => useEditor.setState((s) => ({
        clips: s.clips.map((x) => {
          if (x.id !== c.id) return x
          const v = made.length ? made[0].v : valueAt(x, p, list[0]?.time ?? s.time, fps())
          return withProp(x, p, { ...x.props[p], v, keys: made })
        }),
      })))
      return { id: c.id, path: p, keys: made.length, frames: clipFrames(c, fps()) }
    },
  },
  {
    name: 'clip_axes', title: 'Разделить или объединить оси',
    description: 'Разделить векторное свойство для независимых ключей по осям. Вернёт пути. Обратно объединяются только совместимые оси без потери поведений.',
    params: obj({ id: S.id, path: { type: 'string' }, split: { type: 'boolean' } }, ['id', 'path', 'split']), edits: true,
    run: ({ id, path, split }) => {
      const c = editable(clipOr(id)), p = String(path), d = propDef(p, c.kind)
      if (!c.props[p] || d?.type !== 'vec3') return fail('Нужно свойство vec3 из clip_props')
      if (split !== !!c.props[p].split) {
        if (!split && !canJoinAxes(c, p)) fail('При объединении изменятся ключи или поведения осей. Объединить с подтверждением можно скрепкой в панели слоя')
        batchHistory(() => only([c.id], () => toggleSelectedAxes(c.id, p)))
      }
      return { id: c.id, paths: split ? vecAxes(d).map(i => axisPath(p, i)) : [p] }
    },
  },
  {
    name: 'behavior_set', title: 'Поведение свойства',
    description: 'Добавить поведение type из catalog behaviors к числу или вектору path. Для изменения или удаления укажи behaviorId из clip_get. Параметры, например размах и период, доступны по возвращённым путям через clip_set/clip_keys.',
    params: obj({ id: S.id, path: { type: 'string' }, type: { type: 'string', enum: Object.keys(BEHAVIORS) }, behaviorId: { type: 'string' },
      enabled: { type: 'boolean' }, mode: { type: 'string' }, seed: { type: 'integer', minimum: 0 }, remove: { type: 'boolean' } }, ['id', 'path']),
    edits: true,
    run: ({ id, path, type, behaviorId, remove, ...patch }) => {
      const c = editable(clipOr(id)), p = String(path), prop = c.props[p], d = propDef(p, c.kind)
      if (!prop || prop.split || !d || p.startsWith('bh:') || ['select', 'toggle', 'path', 'color'].includes(d.type)) fail('Нужно числовое свойство или вектор без разделения осей')
      const b = prop.behaviors?.find(b => b.id === behaviorId)
      if (behaviorId !== undefined && !b) fail('Нет такого behaviorId у свойства, проверь clip_get')
      if (!b && (!type || remove)) fail('Для добавления нужен type, для удаления behaviorId')
      if (b && type && b.type !== type) fail('Для другого типа добавь новое поведение')
      const kind = b?.type ?? type as BehaviorType
      const def = BEHAVIORS[kind]
      if (patch.mode !== undefined && !def.modes?.some(([id]) => id === patch.mode)) fail('Посмотри modes этого типа в catalog behaviors')
      let bid = b?.id
      batchHistory(() => {
        bid ??= addBehavior(c.id, p, kind)
        if (remove) removeBehavior(c.id, p, bid)
        else if (Object.keys(patch).length) changeBehavior(c.id, p, bid, patch)
      })
      return { behaviorId: bid!, removed: !!remove, params: remove ? [] : def.params.map(x => bhPath({ type: kind, id: bid! }, x.key)) }
    },
  },
  {
    name: 'clip_animate',
    title: 'Появление и исчезновение',
    description: 'Готовая анимация появления (edge: enter) или исчезновения (exit) слоя: preset из catalog animations (fade, rise, slide, spring, blur, zoom-in…; text-* — по буквам и словам, только у текста, text-hand и соседние — письмо от руки; model-* — только у 3D-моделей, им подходят исключительно model-*), duration — секунды, без неё длительность пресета. preset: false — убрать. У текстовой анимации colors — свои цвета вместо цветов пресета (1–5 «#rrggbb»), colorMode — как их класть: solid — один цвет, units — по очереди у букв или слов, gradient — градиент через весь текст, flow — переливающийся градиент. Буквы проходят через эти цвета и заканчивают своим цветом. Вернёт сводку слоя.',
    params: obj({ id: S.id, edge: { type: 'string', enum: ['enter', 'exit'] }, preset: { anyOf: [{ type: 'string' }, { type: 'boolean' }], description: 'id из catalog animations или false — убрать' }, duration: { type: 'number', minimum: 0.04, maximum: 10, description: 'секунды, по умолчанию длительность пресета (обычно 0.4; model-* — 0.6–1.1)' },
      ease: { type: 'string', description: 'из catalog eases' }, bezier: bezierSchema, from: { ...animPose, description: 'крайняя поза, сдвиги и масштаб в долях, повороты в градусах' },
      origin: obj({ x: { type: 'number' }, y: { type: 'number' } }, ['x', 'y']), bend: range(-1, 1),
      finish: obj({ kind: { type: 'string', enum: Object.keys(FINISH_DEFAULTS) }, amount: range(0, 1), count: { type: 'integer', minimum: 1, maximum: 10 } }, ['kind']),
      text: obj({ unit: { type: 'string', enum: ['char', 'word', 'line'] }, order: { type: 'string', enum: ['start', 'end', 'center', 'edges', 'random'] },
        overlap: range(0, 1), clip: { type: 'boolean' }, pattern: { type: 'string', enum: ['alternate', 'fan', 'scatter'] }, timing: { type: 'string', enum: ['speech'] }, wordDuration: range(0.01, 1),
        write: { ...obj({ rhythm: range(0, 1), trail: range(0.1, 40), wipe: { type: 'boolean' } }), description: 'только пресеты «От руки»: rhythm — живость (0 — ровный ход, 1 — сильно тормозит на изгибах и отрывах), trail — длина следа свежих чернил в размерах шрифта (видна с цветом или свечением), wipe — у исчезновения стирать с начала, а не с конца' } }),
      colors: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5, description: 'только text-*: «#rrggbb»' }, colorMode: { type: 'string', enum: [...TEXT_COLOR_MODES], description: 'только text-*' } }, ['id', 'edge', 'preset']),
    edits: true,
    run: ({ id, edge, preset, duration, colors, colorMode, ...options }) => {
      const c = editable(clipOr(id))
      if (!canAnimate(c)) fail(`У слоя вида ${c.kind} появления нет: только видео, картинка, текст, фигура, линия, папка, 3D-модель`)
      const all = [...ANIM_PRESETS, ...TEXT_ANIM_PRESETS, ...LINE_ANIM_PRESETS, ...MODEL_ANIM_PRESETS]
      if (preset !== false && preset !== null) {
        const p = all.find((x) => x.id === preset) ?? fail(`Нет анимации «${String(preset)}». Есть: ${all.map((x) => x.id).join(', ')}`)
        if (p.text && c.kind !== 'text') fail(`«${p.id}» — только для текста`)
        if (LINE_ANIM_PRESETS.includes(p) && c.kind !== 'line') fail(`«${p.id}» — только для линии`)
      }
      const frames = typeof duration === 'number' ? Math.max(1, Math.round(duration * fps())) : typeof preset === 'string' ? presetFrames({ ...c, enter: null, exit: null }, edge as AnimEdge, preset, fps()) : 1
      const a = typeof preset === 'string' ? makeAnim(preset, frames) : null
      if (a) {
        if (options.ease || options.bezier) a.ease = timingCurve(options)
        if (options.origin) a.origin = options.origin as typeof a.origin
        if (typeof options.bend === 'number') {
          if (!a.origin) fail('Для изгиба задай origin в px кадра')
          a.bend = options.bend
        }
        if (options.from) Object.assign(a.from, options.from)
        if (options.finish) {
          const finish = options.finish as NonNullable<typeof a.finish>
          a.finish = { ...FINISH_DEFAULTS[finish.kind], ...finish }
        }
        if (options.text) {
          if (!a.text) return fail('text доступен у текстовых анимаций')
          const { write, ...rest } = options.text as Partial<TextAnim>
          if (write && !a.text.write) return fail('write — только у пресетов «От руки»: text-hand, text-signature, text-hand-lines, text-hand-letters, text-wet-ink, text-neon-pen')
          if (write?.wipe !== undefined && edge !== 'exit') fail('wipe — только у исчезновения')
          Object.assign(a.text, rest)
          if (write) a.text.write = { ...a.text.write!, ...write }
          if (a.text.timing && (edge !== 'enter' || a.text.unit !== 'word' || c.kind !== 'text' || !c.words?.length)) fail('По речи можно показать слова субтитров при появлении')
        }
      }
      if (a && !supportsAnimation(c, a)) fail(c.kind === 'model' ? 'Для 3D-модели выбери анимацию model-* из catalog animations (only: model)' : 'Анимации model-* — только для 3D-моделей')
      if ((colors !== undefined || colorMode !== undefined) && !a?.text) fail('colors и colorMode — только у текстовых анимаций text-*')
      if (a?.text && colors !== undefined) {
        const list = colors as string[]
        if (!list.every((v) => /^#[0-9a-f]{6}$/i.test(v))) fail('colors: «#rrggbb», 1–5 цветов')
        a.text.colors = list.slice(0, 5)
        // Пресет без своего цвета: буквы начинают целиком в цвете палитры.
        if (![a.from, ...(a.via ?? []).map((v) => v.pose)].some((p) => (p.tint ?? 0) > 0)) a.from.tint = 1
      }
      if (a?.text && colorMode !== undefined) a.text.colorMode = colorMode as TextColorMode
      if (a?.text?.colors && !a.text.colorMode) a.text.colorMode = 'solid'
      batchHistory(() => setAnimation(c.id, edge as 'enter' | 'exit', a))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'subtitle_create', title: 'Создать субтитры',
    description: 'Распознать речь и добавить папку субтитров с текстовыми слоями. Укажи clipId видео, звука или составного клипа либо ids нескольких отрезков. lang — язык. mode — фразы, по слову, накопление, подсветка или оба. layout — разбивка, placement — положение. Вернёт сводку папки, число слов и фраз.',
    params: obj({ clipId: S.id, ids: idsSchema, lang: { type: 'string', enum: ['auto', 'ru', 'en'] }, ...subOptions }),
    edits: true,
    run: async a => {
      if (useSubEditor.getState().open) fail('Сначала закрой окно «Субтитры»')
      if ((a.clipId === undefined) === (a.ids === undefined)) fail('Передай clipId одного слоя или ids нескольких')
      const ids = idsOf(a.ids ?? [a.clipId])
      if (ids.some(id => !speechSources([id]).length)) fail('Каждый выбранный слой должен содержать звук')
      const sources = speechSources(ids)
      const parts = subtitleParts(sources, sources[0].start)
      if (!parts.length) return fail('Нужен слой с доступным звуком')
      const { project, clips, session } = st()
      const r = await recognize(parts, (a.lang ?? 'auto') as SpeechLang, () => {})
      if (!r) return fail('Распознавание прервано')
      if (!r.words.length) fail('Речь не найдена. Проверь источник и язык')
      if (st().session !== session || st().clips !== clips || st().project !== project) fail('Монтаж изменился за время распознавания. Обнови project_info')
      const raw = recognizedDoc(sources, r)
      const doc = withDisplay(raw, subtitlePatch(raw, a))
      const out = addSubtitleFolder(clips, doc, sources, project)
      batchHistory(() => useEditor.setState({ clips: out.clips, selection: [out.id] }))
      return { ...summary(clipOr(out.id)), words: doc.words.length, phrases: out.clips.filter(x => x.parent === out.id).length }
    },
  },
  {
    name: 'subtitle_edit', title: 'Текст и границы фраз',
    description: 'По id папки читать фразы с началом и концом в секундах таймлайна (list) или править исходный текст. set — новый text для фразы index от 0, split — разделить после afterWords слов, merge — соединить с предыдущей, replace — заменить find на text во всех фразах. Ответ содержит до limit фраз с offset, по умолчанию первые 50.',
    params: obj({ id: S.id, action: { type: 'string', enum: ['list', 'set', 'split', 'merge', 'replace'] },
      index: { type: 'integer', minimum: 0 }, afterWords: { type: 'integer', minimum: 1 }, text: { type: 'string' }, find: { type: 'string' },
      offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 } }, ['id']),
    edits: true,
    run: ({ id, action = 'list', index, afterWords, text, find, offset = 0, limit = 50 }) => {
      const c = clipOr(id)
      if (c.kind !== 'group' || !c.subtitles) return fail('Укажи id папки субтитров')
      let doc = c.subtitles
      if (action !== 'list') {
        editable(c)
        if (useSubEditor.getState().open) fail('Сначала закрой окно «Субтитры»')
        if (action === 'replace') {
          if (!find || typeof text !== 'string') return fail('Укажи find и text для замены')
          doc = replaceAll(doc, String(find), text)
        } else {
          if (typeof index !== 'number' || index >= doc.breaks.length) return fail('Укажи index фразы из subtitle_edit с action=list')
          if (action === 'set') {
            if (typeof text !== 'string') return fail('Укажи новый text')
            doc = setPhraseText(doc, index, text)
          } else if (action === 'split') {
            if (typeof afterWords !== 'number') return fail('Укажи число слов до разделения afterWords')
            doc = splitPhrase(doc, index, afterWords)
            if (doc === c.subtitles) fail('Оставь хотя бы одно слово с каждой стороны')
          } else {
            if (!index) fail('Перед первой фразой нет предыдущей')
            doc = mergePhrase(doc, index)
          }
        }
        if (!doc.words.length) fail('Нельзя оставить папку без слов. Удалить папку целиком — clip_delete')
        if (doc !== c.subtitles) batchHistory(() => useEditor.setState(s => ({ clips: layoutFolder(s.clips, c.id, doc, s.project) })))
      }
      const from = Number(offset)
      const phrases = phraseRanges(doc).slice(from, from + Number(limit)).map(([a, b], i) => ({
        index: from + i, start: r3(c.start + doc.words[a].t0), end: r3(c.start + doc.words[b - 1].t1),
        words: b - a, text: doc.words.slice(a, b).map(w => w.text).join(' '),
      }))
      return { id: c.id, total: doc.breaks.length, phrases }
    },
  },
  {
    name: 'subtitle_style', title: 'Стиль и разбивка субтитров',
    description: 'Без аргументов перечислит встроенные и свои стили. По id папки применить style и/или изменить режим, число слов, разбивку и положение. Пропущенные параметры сохраняются, стиль задаёт свои настройки.',
    params: obj({ id: S.id, ...subOptions }), edits: true,
    run: async a => {
      if (!Object.keys(a).length) return [...subtitleStyles(st().project), ...st().subtitleStyles].map(({ id, name, group }) => ({ id, name, group }))
      if (useSubEditor.getState().open) fail('Сначала закрой окно «Субтитры»')
      const c = kindOr(a.id, 'group')
      if (!c.subtitles) return fail('Укажи папку субтитров')
      const patch = subtitlePatch(c.subtitles, a)
      if (patch.appearance) await ensureFonts([newTextClip(st().project, 0, { ...patch.appearance, text: c.subtitles.words.map(w => w.text).join(' ') })])
      if (clipOr(c.id) !== c) fail('Папка изменилась во время загрузки шрифта. Запроси project_info')
      changeSubtitleDisplay(c.id, patch)
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'outline_target',
    title: 'Выбрать слой для прозрачной обводки',
    description: 'На верхнем слое clipId нужен эффект knockout с указанным effectId. targetId — id нижнего слоя того же уровня, в котором вырезать контур. Без targetId вырезает во всех слоях ниже.',
    params: obj({ clipId: S.id, effectId: { type: 'string' }, targetId: S.id }, ['clipId', 'effectId']),
    edits: true,
    run: ({ clipId, effectId, targetId }) => {
      const c = editable(clipOr(clipId))
      const e = c.effects.find(e => e.id === effectId && e.type === 'knockout') ?? fail('Нужен effectId прозрачной обводки из effect_add')
      const target = targetId === undefined ? null : clipOr(targetId)
      if (target && !outlineTargets(st().clips, c).some(r => r.id === target.track)) fail('Выберите слой с изображением ниже источника на том же уровне')
      batchHistory(() => setEffectData(c.id, e.id, target?.track ?? ''))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'text_add',
    title: 'Добавить текст',
    description: 'Новый текстовый слой поверх остальных. text (\\n — строка), start и duration в секундах (по умолчанию от плейхеда, 3 с), position [x, y] px кадра (по умолчанию по центру по X, на 30% высоты), fontSize px, color «#rrggbb», fontFamily (catalog fonts или font_search), fontWeight (из weights шрифта), uppercase (по умолчанию false — сохраняет регистр ввода). Вернёт сводку слоя с id и box — рамкой текста: проверь, что ширина влезает в кадр и в подложку.',
    params: obj({
      text: { type: 'string', description: 'текст' },
      start: S.time, duration: { type: 'number', minimum: 0.04, description: 'секунды' },
      position: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3, description: '[x, y] px кадра' },
      fontSize: { type: 'number', minimum: 1, maximum: 4000 }, color: { type: 'string', description: '#rrggbb' },
      fontFamily: { type: 'string', description: 'имя из catalog fonts или font_search' }, fontWeight: { type: 'integer', minimum: 100, maximum: 900 },
      uppercase: { type: 'boolean' }, align: { type: 'string', enum: ['left', 'center', 'right'] },
    }, ['text']),
    edits: true,
    run: (a) => {
      if (a.fontFamily) checkFont(a.fontFamily as string)
      const { project, time } = st()
      const start = snap(a.start !== undefined ? (a.start as number) : time)
      const values: Record<string, Value> = {}
      if (a.position) values.position = [(a.position as number[])[0], (a.position as number[])[1], (a.position as number[])[2] ?? 0]
      if (a.fontSize !== undefined) values.fontSize = a.fontSize as number
      if (a.color !== undefined) values.textColor = /^#[0-9a-f]{6}$/i.test(a.color as string) ? hexToColor(a.color as string) : fail('color: «#rrggbb»')
      const c = newTextClip(project, start, {
        text: a.text as string,
        ...(a.duration !== undefined ? { duration: snap(a.duration as number) || 1 / fps() } : {}),
        ...(a.fontFamily ? { fontFamily: a.fontFamily as string } : {}),
        ...(a.fontWeight ? { fontWeight: a.fontWeight as number } : {}),
        ...(a.uppercase !== undefined ? { uppercase: a.uppercase as boolean } : {}),
        ...(a.align ? { align: a.align as 'left' } : {}),
      }, values)
      return insertLayer(c)
    },
  },
  {
    name: 'shape_add',
    title: 'Добавить фигуру',
    description: 'Новая фигура поверх остальных: shape rect (прямоугольник, radius — скругление px) или ellipse, star, любой id из catalog shapes. size [ширина, высота] px, position [x, y] — центр, px кадра, color «#rrggbb», start/duration — секунды. Подложки, плашки, рамки, круги. Вернёт сводку слоя.',
    params: obj({
      shape: { type: 'string', description: 'id из catalog shapes, например rect, ellipse, star' },
      start: S.time, duration: { type: 'number', minimum: 0.04 },
      size: { type: 'array', items: { type: 'number', minimum: 0 }, minItems: 2, maxItems: 2 },
      position: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3 },
      color: { type: 'string', description: '#rrggbb' }, radius: { type: 'number', minimum: 0 },
    }, ['shape']),
    edits: true,
    run: async a => {
      const { project, session } = st(), start = startOf(a)
      const { geom, size, name } = await libraryShape(String(a.shape), project).catch(() => fail('Не удалось загрузить фигуру. Проверь id в catalog shapes'))
      if (session !== st().session || project !== st().project) fail('Проект изменился во время загрузки фигуры. Запроси project_info')
      const values: Record<string, Value> = {}
      if (a.size) values.size = [(a.size as number[])[0], (a.size as number[])[1], 0]
      else if (geom.kind === 'path') values.size = size
      if (a.position) values.position = [(a.position as number[])[0], (a.position as number[])[1], (a.position as number[])[2] ?? 0]
      if (a.color !== undefined) values.fill = /^#[0-9a-f]{6}$/i.test(a.color as string) ? hexToColor(a.color as string) : fail('color — #rrggbb')
      if (a.radius !== undefined) values.radius = a.radius as number
      return insertLayer(newShapeClip(project, start, { geom, name, ...durationOf(a) }, values))
    },
  },
  {
    name: 'line_add', title: 'Добавить линию или свой контур',
    description: 'Линия для стрелок, движения или текста. form и style из catalog lines. Вместо form можно задать path, closed замкнёт контур с заливкой. depth — Z каждой точки в px. draw — прорисовка за секунду, по умолчанию у открытых линий.',
    params: obj({ ...timing, position: pointSchema, form: { type: 'string', enum: LINE_FORMS.map(f => f.id) }, style: { type: 'string', enum: LINE_STYLES.map(s => s.id) },
      path: pathSchema, closed: { type: 'boolean' }, depth: { type: 'array', items: { type: 'number' } }, draw: { type: 'boolean' },
      color: { type: 'string', description: 'цвет линии #rrggbb' }, width: { type: 'number', minimum: 0 } }),
    edits: true,
    run: a => {
      const { project } = st()
      if (a.path && (a.form || !isPathValue(a.path))) fail('Укажи либо form, либо path с шестью числами на точку')
      const path = a.path ? fromFlat(a.path as number[], !!a.closed) : lineForm((a.form ?? 's') as LineFormId, project.width, project.height)
      if (a.closed !== undefined) path.closed = !!a.closed
      if (path.closed && path.points.length < 3) fail('Для замкнутого контура нужны три точки или больше')
      const values: Record<string, Value> = {}
      if (a.depth) {
        if ((a.depth as number[]).length !== path.points.length) fail('depth — по одному числу на точку линии')
        values.lineDepth = a.depth as number[]
      }
      if (a.color !== undefined) values.stroke = /^#[0-9a-f]{6}$/i.test(String(a.color)) ? hexToColor(String(a.color)) : fail('color — #rrggbb')
      if (typeof a.width === 'number') values.strokeWidth = a.width
      if (Array.isArray(a.position)) values.position = [a.position[0], a.position[1], a.position[2] ?? 0]
      const draw = a.draw ?? !path.closed
      const c = newLineClip(project, startOf(a), { ...durationOf(a), path, fillOn: path.closed, ...(!draw ? { enter: null } : {}) }, values)
      batchHistory(() => {
        insertLayer(c)
        if (a.style) applyLineStyle(c.id, a.style as LineStyleId)
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'line_pin', title: 'Точки линии за трекером',
    description: 'Привязать номера точек линии (от 0) к трекеру видео videoId и trackId на текущем кадре. Без обоих id снять привязку. Вернёт список привязок.',
    params: obj({ id: S.id, points: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 0 } }, videoId: S.id, trackId: { type: 'string' } }, ['id', 'points']),
    edits: true,
    run: ({ id, points, videoId, trackId }) => {
      const c = kindOr(id, 'line'), indices = [...new Set(points as number[])]
      if (indices.some(i => i >= c.path.points.length)) fail(`Номера точек от 0 до ${c.path.points.length - 1}`)
      if ((videoId === undefined) !== (trackId === undefined)) fail('Передай вместе videoId и trackId')
      if (videoId !== undefined) trackOr(videoOr(videoId), trackId)
      setLinePin(c.id, indices, videoId === undefined ? null : { videoId: String(videoId), trackId: String(trackId) })
      return kindOr(id, 'line').pins.map(p => ({ ...p }))
    },
  },
  {
    name: 'paint_set', title: 'Заливка, обводка и градиент',
    description: 'Заливка или обводка текста, фигуры, линии. Включить, выбрать вид, добавить точку в позиции 0–1, убрать по id или развернуть градиент. Вернёт точки с путями цвета и позиции для clip_set/clip_keys.',
    params: obj({ id: S.id, side: { type: 'string', enum: ['fill', 'stroke'] }, enabled: { type: 'boolean' }, mode: { type: 'string', enum: paintModes({ kind: 'line' }, 'stroke') },
      addStop: { type: 'number', minimum: 0, maximum: 1 }, removeStop: { type: 'string' }, reverse: { type: 'boolean' } }, ['id', 'side']),
    edits: true,
    run: a => {
      const c = editable(clipOr(a.id)), side = a.side as PaintSide
      if (!isPainted(c)) return fail('Выбери текст, линию или фигуру')
      const paint = paintOf(c, side), mode = (a.mode ?? paint.mode) as PaintMode
      if (!paintModes(c, side).includes(mode)) fail('along доступен только для обводки линии')
      if (mode === 'solid' && (a.addStop !== undefined || a.removeStop !== undefined || a.reverse)) fail('Сначала выбери вид градиента')
      if (a.addStop !== undefined && paint.stops.length >= 8) fail('В градиенте до 8 точек')
      if (a.removeStop !== undefined && (paint.stops.length <= 2 || !paint.stops.some(s => s.id === a.removeStop))) fail('Укажи id точки из градиента с тремя и более точками')
      batchHistory(() => only([c.id], () => {
        if (a.mode) setPaintMode(c.id, side, mode)
        if (typeof a.enabled === 'boolean') setPaintOn(c.id, side, a.enabled)
        if (typeof a.addStop === 'number') addPaintStop(c.id, side, a.addStop)
        if (typeof a.removeStop === 'string') removePaintStop(c.id, side, a.removeStop)
        if (a.reverse) reversePaintStops(c.id, side)
      }))
      const after = paintOf(clipOr(c.id) as typeof c, side)
      return { mode: after.mode, enabled: after.on, stops: after.stops.map(({ id }) => ({ id, color: paintPath(side, 'color', id), pos: paintPath(side, 'pos', id) })) }
    },
  },
  {
    name: 'draw_path',
    title: 'Прорисовать слой по траектории',
    description: 'Добавить штрих появления. path — плоский массив по 6 чисел на точку Безье [x,y,входX,входY,выходX,выходY,…], от центра слоя, ручки относительно точки, 0 для прямой. width — толщина в пикселях слоя. Вернёт maskId и пути свойств для clip_keys.',
    params: obj({ clipId: S.id, path: { type: 'array', items: { type: 'number' } }, width: { type: 'number' },
      nib: { type: 'string', enum: Object.keys(NIBS) }, gesture: { type: 'string', enum: Object.keys(GESTURES) }, reverse: { type: 'boolean' } }, ['clipId', 'path', 'width']),
    edits: true,
    run: ({ clipId, path, width, nib = 'round', gesture = 'even', reverse }) => {
      const c = editable(clipOr(clipId))
      if (!hasImage(c)) return fail('Выберите слой с изображением')
      if (!isPathValue(path) || path.length < 12) return fail('path — минимум две точки по 6 чисел')
      if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return fail('width — положительная толщина штриха')
      let maskId = ''
      batchHistory(() => {
        maskId = addMask(c.id, 'draw', { w: width, h: width }, null, { path, width, pen: {
          nib: nib as keyof typeof NIBS, gesture: gesture as keyof typeof GESTURES, reverse: reverse === true,
        } })
      })
      return { maskId, params: Object.keys(clipOr(c.id).props).filter(p => p.startsWith(`mask:${maskId}.`)) }
    },
  },
  {
    name: 'effect_add',
    title: 'Добавить эффект',
    description: 'Эффект на слой: картинки (catalog effects: размытие, свечение, стекло, глитч, тень, цветокоррекция, thermal — Термокарта…) или звука — у видео и звука (catalog sound_effects: реверберация, эхо, эквалайзер, робот, телефон…; типы a-*). values — значения по ключам из catalog, числа или цвета (#rrggbb, [r,g,b,a] в долях). front — прикрепить к depthZone (постоянно) или depthPass (переход) этого слоя, как у effect_front. Эффект на весь кадр — на корректирующий слой. Вернёт { effectId, params: [path…] } — пути параметров для clip_set и clip_keys.',
    params: obj({ clipId: S.id, type: { type: 'string', description: 'тип эффекта из catalog effects или sound_effects' }, values: { type: 'object', additionalProperties: S.value, description: 'ключ параметра → число или цвет' }, front: FRONT_SCHEMA,
      proximity: { type: 'boolean', description: 'Добавить в «Влияние» папки после proximity_set. Доступны эффекты с proximity=true в catalog.' },
      strength: { type: 'number', minimum: 0, maximum: 1, description: 'Сила эффекта во «Влиянии», по умолчанию 1' } }, ['clipId', 'type']),
    edits: true,
    run: ({ clipId, type, values, front, proximity, strength }) => {
      const c = editable(clipOr(clipId))
      const d = fxInfo(type as string) ?? fail(`Нет эффекта «${String(type)}». Картинка: ${EFFECTS.filter((x) => x.category !== 'Фон').map((x) => x.type).join(', ')}. Звук: ${AUDIO_FX.map((x) => x.type).join(', ')}`)
      if (d.audio && c.kind !== 'video' && c.kind !== 'audio') fail(`«${d.name}» — звуковой эффект: только у видео и звука`)
      if (!d.audio && !hasImage(c)) fail(`«${d.name}» — эффект картинки, а у слоя ${c.kind} её нет. Звуковые эффекты — catalog sound_effects`)
      const vals = effectValues(c, type as string, values)
      if (effectDef(type as string)?.depthMap && c.kind !== 'video' && c.kind !== 'image') fail(`«${d.name}» работает по карте глубины — только у видео и фото`)
      if (proximity && (c.kind !== 'group' || !c.proximity)) fail('Сначала включи «Влияние» на папке через proximity_set')
      if (proximity && (!canInfluence(type as string) || front)) fail('Для «Влияния» выбери эффект с proximity=true без front')
      if (!proximity && strength !== undefined) fail('strength доступна при proximity=true')
      const mix = proximity ? Number(strength ?? 1) : undefined
      const zone = front === undefined ? null : frontOf(c, type as string, front)
      let fx: string | null = null
      batchHistory(() => (fx = zone ? addFrontEffect(c.id, zone.pass, type as string, zone, vals) : addEffect(c.id, type as string, vals, { proximityMix: mix })))
      if (!fx) return fail(`«${d.name}» нельзя на слой вида ${c.kind}`)
      return { clipId: c.id, effectId: fx, params: Object.keys(clipOr(c.id).props).filter((p) => p.includes(`:${fx}.`)) }
    },
  },
  {
    name: 'effect_set', title: 'Настроить эффект',
    description: 'Включить, сбросить или переставить эффект. index от 0 отдельно в стеках картинки, звука и влияния. preset — индекс готового вида, motion — название движения из catalog по type. Сброс и обычный пресет снимают ключи затронутых настроек. ASCII и движение сохраняют анимацию. Вернёт сводку слоя.',
    params: obj({ clipId: S.id, effectId: { type: 'string' }, enabled: { type: 'boolean' }, index: { type: 'integer', minimum: 0 },
      reset: { type: 'boolean' }, preset: { type: 'integer', minimum: 0 }, motion: { type: 'string' },
      vignetteFrom: { type: 'string', description: 'id эффекта-источника формы на том же слое, пустая строка снимает связь' },
      ramp: { type: 'string', description: 'ASCII, свои символы от редких к плотным, до 256' },
      curves: { ...obj(Object.fromEntries(CURVE_CHANNELS.map(channel => [channel, curvePoints]))), description: 'Кривые цвета, каналы rgb, r, g, b по точкам [вход, выход] в долях 0–1. Шаг по входу от 0.01' },
    }, ['clipId', 'effectId']),
    edits: true,
    run: ({ clipId, effectId, enabled, index, reset, preset, motion, curves, ramp, vignetteFrom }) => {
      const c = editable(clipOr(clipId))
      const e = c.effects.find(e => e.id === effectId) ?? fail('Нет такого effectId на слое, проверь clip_get')
      const d = fxInfo(e.type)
      const presets = e.type === 'ascii' ? ASCII_PRESETS : d?.presets
      if (typeof preset === 'number' && !presets?.[preset]) fail('Нет такого готового вида. Посмотри presets в catalog по type')
      const move = motion === undefined ? null : effectMotionPresets(e.type).presets.find(p => p.label === motion) ?? fail('Нет такого движения. Посмотри motion в catalog по type')
      if (curves) {
        if (e.type !== 'curves' || !Object.keys(curves).length) fail('Передай хотя бы один канал эффекта curves')
        for (const points of Object.values(curves as Partial<CurvesData>)) {
          if (points.some(([x], i) => i > 0 && x - points[i - 1][0] < MIN_GAP)) fail(`Входы кривой должны расти с шагом от ${MIN_GAP}`)
        }
      }
      if (typeof ramp === 'string' && (e.type !== 'ascii' || Array.from(ramp).length > 256)) fail('ramp — до 256 символов для эффекта ascii')
      if (vignetteFrom !== undefined) {
        const from = c.effects.find(x => x.id === vignetteFrom)
        if (!effectDef(e.type)?.canvas?.vignette || (vignetteFrom && (!from || from.proximity !== e.proximity || from === e || from.vignetteFrom || !effectDef(from.type)?.canvas?.vignette))) fail('Нужны два эффекта с vignette на одном слое. У источника должна быть собственная форма')
      }
      if (typeof index === 'number' && index >= c.effects.filter(x => x.proximity === e.proximity && fxInfo(x.type)?.audio === d?.audio).length) fail('index за пределами стека')
      batchHistory(() => {
        if (reset) resetEffect(c.id, e.id)
        if (typeof preset === 'number') {
          if (e.type === 'ascii') applyAsciiPreset(c.id, e.id, preset)
          else applyFxPreset(c.id, e.id, preset)
        }
        if (move) for (const [k, v] of Object.entries(move.values)) writeProp(c.id, fxPath(e.type, e.id, k), v)
        if (curves || typeof ramp === 'string') {
          const data = clipOr(c.id).effects.find(x => x.id === e.id)?.data
          if (curves) setEffectData(c.id, e.id, reviveCurves({ ...reviveCurves(data), ...curves }))
          if (typeof ramp === 'string') {
            setEffectData(c.id, e.id, reviveAscii({ ...reviveAscii(data), ramp }))
            writeProp(c.id, fxPath(e.type, e.id, 'style'), 4)
          }
        }
        if (typeof vignetteFrom === 'string') setVignetteLink(c.id, e.id, vignetteFrom || null)
        if (typeof index === 'number') moveEffect(c.id, e.id, index)
        if (typeof enabled === 'boolean') setEffectEnabled(c.id, e.id, enabled)
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'adjust_set', title: 'Область коррекции',
    description: 'Корректирующий слой действует на всё ниже (all), ближайший слой ниже (below) или строку targetId (track). area — ограничить прямоугольником, настройки в clip_props. Вернёт сводку.',
    params: obj({ id: S.id, scope: { type: 'string', enum: ['all', 'below', 'track'] }, targetId: S.id, area: { type: 'boolean' } }, ['id']),
    edits: true,
    run: ({ id, scope, targetId, area }) => {
      const c = kindOr(id, 'adjust')
      if (scope === 'track' && !targetId || targetId !== undefined && scope !== 'track') fail('Для scope=track укажи targetId')
      const track = targetId ? clipOr(targetId).track : null
      if (track && !adjustCandidates(st().clips, c).some(r => r.id === track)) fail('Выбери слой с изображением того же уровня')
      batchHistory(() => {
        if (scope) st().updateClip(c.id, { scope: scope as typeof c.scope, scopeTrack: track })
        if (typeof area === 'boolean') setAdjustArea(c.id, area)
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'mask_set', title: 'Маска слоя или эффекта',
    description: 'Без maskId создать маску kind для слоя или его эффекта effectId. С maskId изменить, переставить (index от 0) или удалить. Контур path задаётся при создании. Центр маски в px от центра слоя. Вернёт maskId и пути для clip_set/clip_keys.',
    params: obj({ clipId: S.id, effectId: { type: 'string' }, maskId: { type: 'string' }, kind: { type: 'string', enum: ['rect', 'ellipse', 'linear', 'path'] },
      path: pathSchema, mode: { type: 'string', enum: ['add', 'subtract', 'intersect'] }, invert: { type: 'boolean' }, enabled: { type: 'boolean' }, index: { type: 'integer', minimum: 0 }, remove: { type: 'boolean' } }, ['clipId']),
    edits: true,
    run: ({ clipId, effectId, maskId, kind, path, index, remove, ...patch }) => {
      const c = editable(clipOr(clipId))
      if (!hasImage(c)) fail('Маске нужен слой с изображением')
      if (maskId !== undefined) {
        const mask = allMasks(c).find(m => m.id === maskId) ?? fail('Нет маски с таким id. Проверь clip_get')
        if (mask.area) fail('Область корректирующего включается через adjust_set')
        if (kind || path || effectId !== undefined) fail('kind, path, effectId задаются при создании')
      } else {
        if (remove || !kind) fail('Для создания передай kind, для удаления maskId')
        if (effectId !== undefined && !c.effects.some(e => e.id === effectId && !e.proximity && !fxInfo(e.type)?.audio)) fail('Нужен effectId эффекта картинки этого слоя')
        if (kind === 'path' ? !isPathValue(path) : path !== undefined) fail('Для kind=path укажи контур по 6 чисел на точку')
      }
      const { project } = st()
      let id = String(maskId ?? '')
      batchHistory(() => {
        if (remove) return removeMask(c.id, id)
        if (!id) {
          id = addMask(c.id, kind as LayerMask['kind'], { w: project.width, h: project.height }, (effectId as string) ?? null)
          if (path) {
            writeProp(c.id, maskPath(id, 'path'), path as number[])
            patch.closed = true
          }
        }
        if (Object.keys(patch).length) updateMask(c.id, id, patch)
        if (typeof index === 'number') moveMask(c.id, id, index)
      })
      return { maskId: id, removed: !!remove, params: Object.keys(clipOr(c.id).props).filter(p => p.startsWith(`mask:${id}.`)) }
    },
  },
  {
    name: 'matte_set', title: 'Маска по другому слою',
    description: 'Видимость слоя id по альфе (alpha) или яркости (luma) строки sourceId, с инверсией по желанию. Пустая строка снимает маску. Вернёт сводку.',
    params: obj({ id: S.id, sourceId: S.id, mode: { type: 'string', enum: ['alpha', 'luma'] }, invert: { type: 'boolean' } }, ['id', 'sourceId']),
    edits: true,
    run: ({ id, sourceId, ...patch }) => {
      const c = editable(clipOr(id))
      const track = sourceId ? clipOr(sourceId).track : null
      batchHistory(() => {
        if (!setMatte([c.id], track, patch) && track) fail('Источник маски недоступен. Проверь циклы и цепочки масок')
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'effect_front',
    title: 'Эффект по глубине',
    description: 'Прикрепить эффект effectId к depthZone (постоянно в зоне, when всегда always) или depthPass (переход) этого слоя по id pass или открепить (unlink true). Из прикреплённых эффектов сделан вид перехода. when: edge — по краю перехода: у появления (dir 0) и исчезновения (dir 1) эффект сильнее всего, пока точка проступает или уходит, и сходит, когда она на месте (пиксельное появление: style 4 «Эффектами» + pixels edge); у «Проходит» (dir 2) — волной сквозь сцену; before — держится до волны, after — остаётся после неё (для «Проходит»); always — всегда. Зона глубины near…far (доли: 0 ближе всего, 1 дальше, небо; ближний план ≈ 0–0.3, средний 0.3–0.65, дальний 0.65–1), soft — мягкий спад за краями (0–0.5); у «Проходит» волна идёт по самой зоне за duration. Прикрепить можно только эффект вида картинки: не эффекты глубины, фоны, переходы, тени и обводки. Не указанное остаётся прежним. Вернёт front эффекта.',
    params: obj({ clipId: S.id, effectId: { type: 'string' }, pass: { type: 'string', description: 'id «Перехода по глубине» или «Эффектов по глубине» этого слоя; у прикреплённого можно не указывать' }, ...FRONT_FIELDS, unlink: { type: 'boolean', description: 'открепить: эффект снова на всю сцену' } }, ['clipId', 'effectId']),
    edits: true,
    run: ({ clipId, effectId, unlink, ...rest }) => {
      const c = editable(clipOr(clipId))
      const e = c.effects.find((x) => x.id === effectId) ?? fail(`У слоя нет эффекта «${String(effectId)}». Есть: ${c.effects.map((x) => `${x.id} (${x.type})`).join(', ') || 'нет'}`)
      if (e.proximity) fail('Эффект влияния нельзя прикрепить к переходу по глубине')
      if (unlink === true) {
        batchHistory(() => setEffectFront(c.id, e.id, null))
        return { effectId: e.id, front: null }
      }
      const given = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
      const zone = frontOf(c, e.type, { ...e.front, ...given })
      batchHistory(() => setEffectFront(c.id, e.id, zone))
      const front = clipOr(c.id).effects.find((x) => x.id === e.id)?.front
      return { effectId: e.id, front: front ? { ...front } : null }
    },
  },
  {
    name: 'color_auto',
    title: 'Автокоррекция цвета',
    description: 'По текущему кадру слоя с эффектом colorCorrect. whiteOnly — только баланс белого. Вернёт выставленные параметры. Для слоя без медиа анализируется композиция без этой коррекции.',
    params: obj({ clipId: S.id, effectId: { type: 'string' }, whiteOnly: { type: 'boolean' } }, ['clipId', 'effectId']),
    edits: true,
    run: ({ clipId, effectId, whiteOnly }) => {
      const c = editable(clipOr(clipId))
      const e = c.effects.find(e => e.id === effectId && e.type === 'colorCorrect') ?? fail('Нужен effectId цветокоррекции слоя из effect_add')
      return autoGrade(c, e.id, whiteOnly === true) ?? fail('Нет образца. Перейди на видимый кадр слоя со светлыми нейтральными участками')
    },
  },
  {
    name: 'effect_remove',
    title: 'Убрать эффект',
    description: 'Убрать эффект effectId со слоя (id — из effect_add или project_info).',
    params: obj({ clipId: S.id, effectId: { type: 'string' } }, ['clipId', 'effectId']),
    edits: true,
    run: ({ clipId, effectId }) => {
      const c = editable(clipOr(clipId))
      if (!c.effects.some((e) => e.id === effectId)) fail(`У слоя нет эффекта «${String(effectId)}». Есть: ${c.effects.map((e) => `${e.id} (${e.type})`).join(', ') || 'нет'}`)
      batchHistory(() => removeEffect(c.id, effectId as string))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'depth_info',
    title: 'Карта глубины слоя',
    description: 'Карта глубины видео или фото (считается сама нейросетью, когда на слое эффект из раздела «Карта глубины» или переход по глубине). Вернёт ход: model (ok — модель стоит, missing — пользователь ставит её кнопкой в карточке эффекта), done/total — готовые и нужные кадры, computing, stopped. x, y — доли кадра исходного файла (0–1, от левого верхнего угла): depth в этой точке, 0 — ближе всего, 1 — дальше (null — кадр ещё не посчитан). Этим числом ставь focus у depthDof, split у depthColor, pivot у depthParallax. wait=true — дождаться всех кадров.',
    params: obj({ clipId: S.id, x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, time: S.time, wait: { type: 'boolean' } }, ['clipId']),
    edits: false,
    run: async ({ clipId, x, y, time, wait }) => {
      const c = clipOr(clipId)
      if (c.kind !== 'video' && c.kind !== 'image') return fail('Карта глубины есть только у видео и фото')
      if ((x === undefined) !== (y === undefined)) fail('Передай x и y вместе')
      if (!useModelFiles.getState().depth) await refreshModels()
      if (wait === true) await waitDepth()
      const s = useDepth.getState(), { done, total } = depthProgress(c.assetId)
      const out: { [k: string]: Json } = { model: useModelFiles.getState().depth?.state ?? 'unknown', done, total, computing: s.run?.assetId === c.assetId, stopped: s.stopped.includes(c.assetId) }
      if (s.error) out.error = s.error
      if (x !== undefined) {
        const d = depthAt(clipOr(c.id), typeof time === 'number' ? time : useEditor.getState().time, x as number, y as number)
        out.depth = d === null ? null : Math.round(d * 1000) / 1000
      }
      return out
    },
  },
  {
    name: 'depth_mask',
    title: 'Маска по глубине',
    description: 'Маска «Глубина» у видео или фото: внутри всё, что ближе границы split (0 ближе всего, 1 дальше). С effectId — область эффекта («Где действует»): любой эффект только на предмет (side near) или только на фон (side far). Без effectId — маска самого слоя. x, y — точка предмета в долях кадра исходного файла: граница встанет сразу за ним (команда дождётся карты кадра). Без split и x/y — граница между предметом и фоном по текущему кадру. copyAbove=true — копия слоя поверх всех слоёв с маской ближнего плана: текст и графика между ними оказываются за предметом. Вернёт clipId, maskId и пути свойств для clip_set и clip_keys.',
    params: obj({
      clipId: S.id, effectId: { type: 'string' }, side: { type: 'string', enum: ['near', 'far'] },
      split: { type: 'number', minimum: 0, maximum: 1 }, x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 },
      soft: { type: 'number', minimum: 0, maximum: 1 }, feather: { type: 'number', minimum: 0, description: 'растушёвка края в пикселях слоя' },
      copyAbove: { type: 'boolean' },
    }, ['clipId']),
    edits: true,
    run: async ({ clipId, effectId, side, split, x, y, soft, feather, copyAbove }) => {
      const src = editable(clipOr(clipId))
      if (src.kind !== 'video' && src.kind !== 'image') return fail('Маска по глубине — только у видео и фото')
      if ((x === undefined) !== (y === undefined)) fail('Передай x и y вместе')
      if (effectId !== undefined && copyAbove === true) fail('copyAbove — для маски слоя, без effectId')
      if (effectId !== undefined && !src.effects.some((e) => e.id === effectId)) fail(`У слоя нет эффекта ${String(effectId)}. Есть: ${src.effects.map((e) => `${e.id} (${e.type})`).join(', ') || 'никаких'}`)
      let clip = src.id, maskId = ''
      batchHistory(() => {
        if (copyAbove === true) {
          clip = duplicateClip(src.id, false) ?? fail('Не получилось скопировать слой')
          st().moveClipTo(clip, Number.MAX_SAFE_INTEGER)
          settleClip(clip)
        }
        maskId = addMask(clip, 'depth', { w: 1, h: 1 }, (effectId as string | undefined) ?? null)
        if (side === 'far') updateMask(clip, maskId, { invert: true })
        if (soft !== undefined) writeProp(clip, maskPath(maskId, 'soft'), soft as number)
        if (feather !== undefined) writeProp(clip, maskPath(maskId, 'feather'), feather as number)
        if (split !== undefined) writeProp(clip, maskPath(maskId, 'split'), split as number)
      })
      useEditor.setState({ maskSel: null })
      const t = useEditor.getState().time
      const out: { [k: string]: Json } = { clipId: clip, maskId }
      if (split === undefined) {
        // Маска запустила расчёт: граница — по готовой карте кадра (сразу за точкой x, y или между предметом и фоном)
        const c = clipOr(clip)
        if (depthAt(c, t, 0.5, 0.5) === null) await waitDepth()
        const at = x === undefined ? depthSplitAt(c, t) : depthAt(c, t, x as number, y as number)
        if (at === null) out.note = 'Карта глубины не готова (см. depth_info): граница пока 0.4, поставь её clip_set, когда карта посчитается'
        else batchHistory(() => writeProp(clip, maskPath(maskId, 'split'), x === undefined ? at : Math.min(1, Math.round((at + DEPTH_MASK_MARGIN) * 500) / 500)))
      }
      out.split = valueAt<number>(clipOr(clip), maskPath(maskId, 'split'), t, fps())
      out.params = Object.keys(clipOr(clip).props).filter((p) => p.startsWith(`mask:${maskId}.`))
      return out
    },
  },
  {
    name: 'background_add',
    title: 'Добавить фон',
    description: 'Фон во весь кадр под всеми слоями на всю длину ролика. type и параметры values из catalog backgrounds. У bgSunburst (Radial Burst) back=0 оставит только лучи, spin задаёт скорость в градусах в секунду. Вернёт сводку слоя с id эффекта для effect_set и clip_props.',
    params: obj({ type: { type: 'string', description: 'тип из catalog backgrounds' }, values: { type: 'object', additionalProperties: S.value, description: 'Параметры фона по ключам из catalog, цвета #rrggbb или [r,g,b,a] в долях' } }, ['type']),
    edits: true,
    run: ({ type, values }) => {
      const def = backgroundTypes().find(d => d.type === type) ?? fail(`Нет фона «${String(type)}». Есть: ${backgroundTypes().map((d) => d.type).join(', ')}`)
      return summary(clipOr(addBackground(def.type, effectValues(null, def.type, values))))
    },
  },
  {
    name: 'layout_arrange',
    title: 'Разложить слои',
    description: 'Разложить слои по кадру: kind row (в ряд), column (в столбец), grid (сеткой, cols колонок), gap — промежуток px. Порядок — по текущему положению. Вернёт сводки слоёв.',
    params: obj({ ids: { type: 'array', items: { type: 'string' }, minItems: 2 }, kind: { type: 'string', enum: ['row', 'column', 'grid'] }, gap: { type: 'number', minimum: 0 }, cols: { type: 'integer', minimum: 1, maximum: 20 } }, ['ids', 'kind']),
    edits: true,
    run: ({ ids, kind, gap, cols }) => {
      const list = (ids as string[]).map((x) => editable(clipOr(x)).id)
      if (st().space.mode !== 'frame') fail('Раскладка работает в режиме «Камера» (кадр), а сейчас «Свободный»')
      const was = st().selection
      batchHistory(() => {
        st().setSelection(list)
        changeSelectionLayout({ kind: kind as 'row', ...(gap !== undefined ? { gap: gap as number, gapY: gap as number } : {}), ...(cols !== undefined ? { cols: cols as number } : {}) })
        st().setSelection(was.filter((x) => st().clips.some((c) => c.id === x)))
      })
      return list.map((x) => summary(clipOr(x)))
    },
  },
  // ---------------- звук ----------------
  {
    name: 'sound_list',
    title: 'Звуки библиотеки',
    description: 'Библиотека звуков редактора (whoosh — переходы, impact — удары, riser — нарастания, click, ui, notification, success, error, glitch, typing, intro, meme, game, scifi, fight, foley — предметы, drums; музыки и атмосферы в библиотеке нет). Без category и query — категории с числом звуков. С category и/или query — звуки: { id, name, duration (с), shape } — shape по волне: hit (резкий удар и спад — склейка, акцент), rise (нарастание к концу — перед переходом, раскрытием), swell (нарастает и спадает — пролёт, свист через склейку: середину ставь на склейку), steady (ровный — фон, музыка), pulses (несколько ударов), fade (затухает от начала). Название — имя исходного файла: часто говорящее (Shutter, Heartbeat, Cash Register, Rewind, Пиип), бывает служебным («Вжух 089») — тогда выбирай по категории, длине и shape. query — поиск по названию (часть слова, без регистра; английские и русские названия), с category или по всей библиотеке. Фильтры: shape, minDuration, maxDuration; limit (40), offset. Добавить — sound_add.',
    params: obj({
      category: { type: 'string', description: 'id категории из списка категорий' },
      query: { type: 'string', description: 'часть названия: shutter, heartbeat, rewind, cash, пиип…' },
      shape: { type: 'string', enum: ['hit', 'rise', 'swell', 'steady', 'pulses', 'fade'] },
      minDuration: { type: 'number', minimum: 0 }, maxDuration: { type: 'number', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 200 }, offset: { type: 'integer', minimum: 0 },
    }),
    edits: false,
    run: async ({ category, query, shape, minDuration, maxDuration, limit, offset }): Promise<Json> => {
      const all = await loadSfx().catch(() => fail('Библиотека звуков не загрузилась: её нет в этой копии редактора (public/library)'))
      const names = await loadSfxCategories()
      if (category === undefined && !query) {
        const count = new Map<string, number>()
        for (const e of all) count.set(e.cat, (count.get(e.cat) ?? 0) + 1)
        return { categories: [...count].map(([id, n]) => ({ id, name: names[id] ?? id, count: n })) }
      }
      if (category !== undefined && !all.some((e) => e.cat === category)) fail(`Нет категории «${String(category)}». Есть: ${[...new Set(all.map((e) => e.cat))].join(', ')}`)
      const q = typeof query === 'string' ? query.trim().toLowerCase() : ''
      const list = all.filter((e) => (category === undefined || e.cat === category) && (!q || e.name.toLowerCase().includes(q)) && (minDuration === undefined || e.dur >= (minDuration as number)) && (maxDuration === undefined || e.dur <= (maxDuration as number)))
        .map((e) => ({ id: e.id, name: e.name, ...(category === undefined ? { category: e.cat } : {}), duration: r3(e.dur), shape: soundShape(e) }))
        .filter((e) => !shape || e.shape === shape)
      const from = (offset as number) ?? 0
      return { ...(category !== undefined ? { category: category as string } : { query: q }), total: list.length, sounds: list.slice(from, from + ((limit as number) ?? 40)) }
    },
  },
  {
    name: 'sound_add',
    title: 'Добавить звук',
    description: 'Поставить звук из библиотеки (id из sound_list) на свободную звуковую дорожку с момента start (с таймлайна; удар лучше ставить чуть раньше склейки или появления, на 1–2 кадра). volume — громкость (1 = 100%), duration — обрезать до N с, fadeIn/fadeOut — плавное появление и затухание, с. Вернёт сводку слоя.',
    params: obj({
      id: { type: 'string', description: 'id звука из sound_list' }, start: S.time,
      volume: { type: 'number', minimum: 0, maximum: 2 }, duration: { type: 'number', minimum: 0.04 },
      fadeIn: { type: 'number', minimum: 0, maximum: 10 }, fadeOut: { type: 'number', minimum: 0, maximum: 10 },
    }, ['id', 'start']),
    edits: true,
    run: async ({ id, start, volume, duration, fadeIn, fadeOut }) => {
      const got = await loadLibraryAsset(id as string) ?? fail(`Нет звука «${String(id)}» в библиотеке: возьми id из sound_list`)
      let clip: string | null = null
      batchHistory(() => {
        clip = placeSound(got.asset, snap(start as number), undefined, got.entry.name)
        const patch: Record<string, number> = {}
        if (duration !== undefined) patch.duration = Math.max(1 / fps(), Math.min(got.asset.duration, snap(duration as number)))
        if (fadeIn !== undefined) patch.fadeIn = fadeIn as number
        if (fadeOut !== undefined) patch.fadeOut = fadeOut as number
        if (Object.keys(patch).length) st().updateClip(clip, patch as Partial<Clip>)
        if (volume !== undefined) useEditor.setState((s) => ({ clips: s.clips.map((x) => (x.id === clip ? setPropValue(x, 'volume', volume as number, s.time, fps()) : x)) }))
      })
      return summary(clipOr(clip))
    },
  },
  {
    name: 'sound_look',
    title: 'Готовый звук',
    description: 'Обработать звук видео или звукового слоя набором из «Готовых звуков» (catalog sound_looks): голос по телефону, в зале, робот, радио, плавное вступление и концовка музыки и т. п. В группе один выбор: новый набор заменяет прежний той же группы, повторный — снимает. Вернёт сводку слоя с эффектами.',
    params: obj({ clipId: S.id, look: { type: 'string', description: 'id из catalog sound_looks' } }, ['clipId', 'look']),
    edits: true,
    run: ({ clipId, look }) => {
      const c = editable(clipOr(clipId))
      if (c.kind !== 'video' && c.kind !== 'audio') fail('Готовые звуки — только у видео и звука')
      if (!LOOKS.some((l) => l.id === look)) fail(`Нет готового звука «${String(look)}». Есть: ${LOOKS.map((l) => l.id).join(', ')}`)
      batchHistory(() => applySoundLook(c.id, look as string))
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'master_volume',
    title: 'Общая громкость ролика',
    description: 'Общая громкость всего ролика поверх громкости слоёв, как регулятор у индикаторов уровня: db — децибелы от −60 до +6 (0 — как есть, −6 — вдвое тише, ниже −60 — тишина) или volume — множитель 0–2. Слышна в превью и попадает в экспорт. Для одного слоя — clip_set volume. Вернёт { db, volume }.',
    params: obj({ db: { type: 'number', maximum: 6.02, description: 'децибелы, 0 — без изменений' }, volume: { type: 'number', minimum: 0, maximum: VOLUME_MAX, description: 'множитель, 1 — без изменений' } }),
    edits: true,
    run: ({ db, volume }) => {
      if (db === undefined && volume === undefined) fail('Укажи db (−60…+6) или volume (0–2)')
      const v = volume !== undefined ? (volume as number) : (db as number) <= -60 ? 0 : 10 ** ((db as number) / 20)
      batchHistory(() => st().setProject({ masterVolume: Math.max(0, Math.min(VOLUME_MAX, v)) }))
      const m = st().project.masterVolume
      return { volume: r3(m), db: m > 0 ? Math.round(2000 * Math.log10(m)) / 100 : null }
    },
  },
  {
    name: 'history_undo',
    title: 'Отменить',
    description: 'Отменить последние steps правок (по умолчанию 1). Каждая команда-правка — один шаг. Вернёт длину ролика и число слоёв после отмены.',
    params: obj({ steps: { type: 'integer', minimum: 1, maximum: 200 } }),
    edits: false,
    run: ({ steps }) => {
      for (let i = 0; i < ((steps as number) ?? 1); i++) undo()
      return { duration: r3(projectDuration(st().clips)), layers: st().clips.length, canUndo: st().canUndo }
    },
  },
  {
    name: 'history_redo',
    title: 'Повторить',
    description: 'Повторить отменённые steps правок (по умолчанию 1).',
    params: obj({ steps: { type: 'integer', minimum: 1, maximum: 200 } }),
    edits: false,
    run: ({ steps }) => {
      for (let i = 0; i < ((steps as number) ?? 1); i++) redo()
      return { duration: r3(projectDuration(st().clips)), layers: st().clips.length, canRedo: st().canRedo }
    },
  },
]

// ---------------- описание для модели ----------------

/**
 * Инструкция серверу MCP и ответ editor_guide: что за редактор и как в нём работать. Пишется для модели.
 * Новая возможность редактора — строка здесь (что это и какой командой), иначе модель о ней не узнает.
 */
export const EDITOR_GUIDE = textCmd(`StudioX — браузерный монтажный редактор коротких роликов (рилсы, 9:16 и любые размеры) с моушн-графикой. Ты управляешь открытым проектом командами; пользователь видит всё сразу и может отменить (⌘Z).

ПРОЕКТ И ВРЕМЯ
- Всё время — секунды таймлайна от начала ролика; края округляются до кадра (fps из project_info).
- Слой (clip) — видео, звук, картинка, текст, фигура, линия, папка (group), корректирующий слой (adjust: эффекты на всё под ним), фон и др. У слоя start, duration, дорожка: layer 0 — нижняя, верхние рисуются поверх. Папка содержит слои (parent).
- Фокус камеры (kind focus) размывает всё 3D по глубине, где бы ни лежал. Его дорожка только для фокусов и всегда сверху своего уровня (в корне или в папке): clip_move не поставит слой выше неё. Несколько фокусов — друг за другом на одной дорожке, внахлёст не бывают: clip_move на занятое место откажет, перетаскивание упирается в соседа, вставка встаёт в первое свободное место. focus_set добавляет фокус или выбирает его под плейхедом. Задай объект targetId и duration для плавного перевода. Готовые виды в catalog focus_looks, размытие и зона в focus.*.
- Координаты — пиксели кадра от левого верхнего угла, Y вниз; position — центр слоя (точнее, его опорная точка), z — глубина (больше — дальше). Масштаб 1 = 100%. Поворот в градусах, z — в плоскости кадра. Доли (непрозрачность и т. п.) — 0…1. Цвет — «#rrggbb».

КАК РАБОТАТЬ
1. Сначала project_info. Учти selection, дорожки, границы слоёв и playhead. clip_get показывает значения и ключи, clip_props — доступные пути, типы, единицы и варианты. Не меняй заблокированные слои без просьбы.
2. Бери имена и id из catalog. Начни с brief=true у effects или animations. Уточни query по названию, у эффекта запроси type для параметров и пресетов. Большие списки листай через limit и offset. Звуки ищи через sound_list, шрифты через font_search.
3. Правь проект командами. history_undo отменяет, history_redo возвращает. При ошибке прочти подсказку и проверь состояние перед повтором.
4. После правок посмотри frame_png в начале, середине и конце движения, по обе стороны склеек. Кадр не двигает плейхед. Для работы в конкретном кадре перейди к нему через playhead_set.

СЦЕНА И МОНТАЖ
- clip_reveal по id выделяет слой, раскрывает все его родительские папки и плавно подводит таймлайн к клипу без смены времени и масштаба. На холсте это двойной клик по объекту.
- playback_set с playing=true запускает просмотр, с false ставит на паузу. loop включает или выключает повтор. У правого края дорожки плавно сдвигаются вперёд. Если в окне видна секунда или меньше, они движутся непрерывно под плейхедом. Текущее состояние — playing, loopPlayback и playhead в project_info.
- background_add с type=bgSunburst создаёт «Лучи» (Sunburst, Radial Burst). В values задай count, width (доля), rotation (°), spin (°/с, 0 останавливает, минус крутит против часовой), back (0 — только лучи, 1 — с подложкой), c1 и c2 для подложки, c3 и c4 для лучей. mode задаёт цвет лучей (0 один, 1 градиент, 2 чередование, 3 по кругу с движением cycle). pulse, wave и glow задают силу пульса, волны и перелива подложки, rate — их общую частоту. Все параметры и пресеты — catalog backgrounds с type=bgSunburst. Готовый вид — effect_set preset, ключи настроек — clip_keys по путям из clip_props.
- project_set меняет формат, качество, частоту, фон и общий смаз. Учитывай width и height для координат, output для разрешения рендера. Смаз конкретного слоя включи через clip_set motionBlur.
- catalog assets показывает доступные файлы проекта. media_add вставит новый слой из assetId (включая 3D), sourceIn отсчитывается от начала файла. fit=cover заполняет кадр, contain вписывает целиком. Для копии с оформлением используй clip_duplicate.
- clip_split, clip_trim, clip_delete (ripple сомкнёт), clip_move. clip_freeze делает стоп-кадр в разрыв или копией сверху. clip_stagger сдвигает слои лесенкой в порядке ids.
- clip_speed ускоряет и замедляет видео, звук и составной клип (0.1–10), сама двигает соседей встык, ключи, субтитры и отделённый звук. Подогнать под место — duration. Разная скорость внутри клипа — clip_split, затем clip_speed у частей. Замедление ровное, пока частота файла × speed не меньше частоты проекта: 60 к/с в ролике 30 к/с — до 0.5. Музыку и голос держи с keepPitch (он включён), эффект плёнки — keepPitch=false.
- technical_view с enabled=true показывает на холсте цветные прямоугольные рамки с квадратами на углах и светло-серые траектории видимых слоёв, с false скрывает их. Сплошной след показывает прошлое движение, пунктир с небольшой стрелкой — будущее. Над фотографиями нет плашки координат. Выделение слоя или папки приглушает остальную разметку. В тесном кадре деталей меньше. Без параметров команда вернёт состояние. В frame_png и экспорт разметка не попадает.
- clip_group собирает папку, переносит слои между папками, разбирает их и соединяет разрезы в составной клип (join). clip_link привязывает движение к родителю, в том числе к Null.
- layer_add создаёт Null, свет, слой-маску или корректирующий. Для единой коррекции нескольких дорожек положи adjust выше них, добавь effect_add. adjust_set ограничит действие одной строкой или областью кадра.
- layout_align выравнивает или распределяет видимые слои на текущем кадре, layout_size задаёт один размер, layout_arrange расставляет их в ряд, столбец или сетку.

ЧЕРНОВОЙ МОНТАЖ РЕЧИ
- transcript_get — слова со временем; «э/мм» — с sound: true. Вырезать по смыслу («убери вступление до слов „итак, начнём“») — cut_ranges с [[начало ролика, начало нужной фразы]].
- roughcut_plan — паузы, «э/эм/мм», дубли (фразу сказали дважды — первый раз вырезается), по желанию связки «ну/типа». Посмотри план, сними лишнее (on: false) и roughcut_apply.
- Края вырезов в roughcut_plan найдены по громкости и точнее времени слов из transcript_get: у распознавания конец слова, особенно в конце фразы, бывает позже настоящего на 0,1–0,4 с. Края плана не двигай «чтобы не задеть слово» — снимай только куски, которые не нужны по смыслу.
- cut_ranges и roughcut_apply по умолчанию режут все дорожки: музыка и титры остаются синхронны с речью. Стыки звука сглажены.
- Составной клип (части после «Убрать паузы», соединённые ⌘J; group с compound) — как одно видео: transcript_get, roughcut_plan и roughcut_apply берут звук его частей подряд, вырезы режут внутри, клип остаётся одним блоком. track_point/track_run/track_follow/video_reframe с id составного клипа работают с его видео под плейхедом: точки у частей одного файла общие, track_run считает весь клип, слой едет за точкой через все части.
- После склеек вызови subtitle_create с clipId видео, звука или составного клипа либо ids нескольких отрезков речи. Получишь папку субтитров с редактируемыми фразами. mode выбирает фразы (phrase), смену по слову (word), накопление (accumulate), подсветку (highlight) или оба (both). Через subtitle_style меняй стиль из catalog subtitle_styles, число слов maxWords, разбивку layout и положение placement.
- subtitle_edit по id папки показывает исходные фразы с временем и индексами, даже если на экране текст по слову. Исправляй ошибки распознавания через set или replace, дели и объединяй фразы через split и merge. После смены разбивки перечитай индексы.

МОУШН-ГРАФИКА
- shape_add понимает все id из catalog shapes. Для линии, стрелки или своей замкнутой фигуры используй line_add, формы и стили в catalog lines. Можно задать path точками Безье, depth для Z, draw=false для неподвижной линии. line_pin привязывает отдельные точки к трекеру.
- paint_set включает заливку или обводку, задаёт градиент. Полученные пути color и pos используй с clip_set и clip_keys. Для смешивания слоёв задай поле blend из catalog blends.
- clip_axes разделяет, например, position на position@x, position@y, position@z. В clip_keys задай свою плавность bezier или путь позиции handles с относительными векторами in и out. behavior_set добавляет повтор, пульс, хаос, вращение или мерцание из catalog behaviors. Ключи и поведения работают вместе.
- В clip_animate можно менять плавность ease или bezier, завершение finish, крайнюю позу from, точку origin в px и изгиб bend. Для текстового пресета text задаёт единицу unit, порядок order, нахлёст overlap и рисунок pattern. Чтобы убрать появление или уход, передай preset=false.
- effect_set включает, отключает, переставляет и сбрасывает эффект или применяет preset по индексу из catalog. effect_remove удаляет. clip_set fxOn управляет всем стеком, fxTarget=back обрабатывает фон под слоем. colors_shuffle подбирает палитру эффекта на текущем кадре. В «Термокарте» и Shockwave сначала выбери «Свои».
- Готовое движение рисунка задавай в effect_set через motion из catalog по type. Для эффектов с vignette можно связать форму через vignetteFrom (id другого эффекта того же слоя). Для ascii задай ramp — свои символы от редких к плотным. У curves меняй каналы через effect_set, например curves: {rgb:[[0,0],[0.25,0.2],[0.75,0.8],[1,1]]}. Силу анимируй свойством amount.
- mask_set создаёт маску слоя или отдельного эффекта (effectId), позволяет инвертировать, перемещать в списке, отключать и удалять. Центр в px от центра слоя. matte_set берёт альфу или яркость другой дорожки. Для мягкой границы анимируй feather.
- Для стабилизации видео добавь эффект stabilize. Анализ начнётся автоматически.
- text_add (сохраняет регистр, uppercase=true для прописных), shape_add (плашки, подложки, круги), background_add (фоны во весь кадр), effect_add (свечение, размытие, стекло, тень, глитч, цвет… список — catalog effects). Списки catalog и sound_list всегда полные и свежие — не угадывай имена, смотри их.
- «Плашка» (effect_add subtitlePlate) — фон под текстом. Через clip_set или clip_keys задай fx:subtitlePlate:<effectId>.color массивом [r, g, b, a] в долях 0–1. Непрозрачность фона по умолчанию 0.7, при a=1 фон сплошной.
- Тепловая волна (effect_add heatmap) нагревает фото и видео по яркости, текст и фигуры по краям. source=0 авто, 1 силуэт, 2 изображение. angle в градусах, 0 сверху вниз. innerGlow и outerGlow задают свечение, contour усиливает кромку. В палитре back и count цветов c1…c10.
- У heatmap smoothness (Плавность, 0…1) сглаживает переходы между оттенками, независимо от noise. По умолчанию 1, прежний вид при 0.
- Для анимированного фона используй background_add с type=bgNeuroNoise (Нейрошум, brightness и contrast, цвета c1…c3) или bgGrainGradient (Зернистый градиент, shape, softness, intensity, noise, back и count цветов c1…c7). У всех трёх эффектов speed=1 обычный ход, 0 стоп, минус реверс, scale=1 исходный масштаб. Пресеты выбирай через effect_set по индексу из catalog.
- В bgNeuroNoise и bgGrainGradient chaos (0…1) нарушает регулярность узора. Новый Нейрошум начинается с 0.6, старые проекты и Зернистый градиент с 0. При chaos > 0 eddySize задаёт размер вихрей (0.3…3), variant выбирает рисунок (целое 0…9999). Для плавной анимации меняй chaos, для другого рисунка меняй variant. У градиента зерно noise независимо.
- Фольга (effect_add foil) сохраняет альфу слоя. relief задаёт глубину тиснения по яркости, gloss силу блика, rainbow радужные переливы. c1…c3 задают тени, металл и блик. angle в градусах, speed=0 останавливает движение, speed<0 обращает его, scale=1 исходный масштаб.
- Термокарта (effect_add thermal) подстраивает цвет под яркость и контраст объекта. source=0 автоматически учитывает фактуру выреза, 1 берёт силуэт, 2 — изображение. variation и speed управляют нагревом, colorAmount и colorSpeed — независимым потоком цвета. Для неподвижного рисунка обе скорости 0.
- Дрожание от руки — effect_add lineBoil на линию со стрелкой, текст, фото или видео. Контур перерисовывается даже во время прорисовки линии. amount — сила в px, size — размер штриха, rate — смен в секунду (12 по умолчанию, 0 останавливает рисунок), seed — вариант.
- Цветокоррекция — effect_add colorCorrect, color_auto по текущему кадру (whiteOnly для баланса белого), затем clip_set или clip_keys. temperature и tint от −1 до 1, exposure в стопах, shadows/mids/highlights — яркость, colorShadows/Mids/Highs и tintShadows/Mids/Highs — цвет и сила колёс. LUT поверх правок: look=0 без LUT, с 1 — варианты catalog effects, lookAmount 0…1. У отдельного lut нумерация с 0 и сила amount. В карточке «Панель цвета» открывает колёса вместо таймлайна.
- «Генерация» (effect_add generation, «Стилизация») — RGB-поле точек в двух режимах. mode=0 (по умолчанию «Эффект») работает постоянно: p («Изображение») 0…1: 0 — поле, 1 — исходник; промежуточное значение открывает изображение из центра и само не меняется. black («Чёрный фон») 0…1: 0 — прозрачные тёмные области, видно нижние слои; 1 — чёрная подложка, RGB-точки сохраняются. amount — сила смешения с исходником, 0 нейтрален; speed — скорость колец, 0 останавливает. В режиме «Эффект» вид и движение задаются значениями и ключами. mode=1 («Переход»): dir=0 — появление у начала, dir=1 — исчезновение у конца; duration — секунды, по умолчанию 3. При этом уходит и чёрная подложка; p используется только в режиме «Эффект». Пути настроек — из effect_add, правка через clip_set / clip_keys.
- clip_animate — готовые появления и исчезновения (fade, rise, slide, spring, blur, zoom-in; у текста — по буквам и словам: text-type, text-rise…), длительность в секундах.
- У 3D-моделей своя библиотека model-* (catalog animations, only: model): model-rise, model-turn, model-pop, model-depth, model-orbit, model-tumble и другие. Они двигают настоящий объём со светом и глубиной; плоские и текстовые пресеты моделям не назначаются, model-* другим слоям тоже. Без duration берётся длительность пресета (0,6–1,1 с), её можно изменить. Появление и исчезновение используют один набор, выход проходит его в обратную сторону.
- Цветные и трендовые анимации текста: неон, радуга, градиент, перелив, золото (text-neon, text-rainbow, text-gradient, text-flow, text-gold…), расшифровка знаков и глитч с RGB-сдвигом (text-decode, text-glitch, text-rgb…), перевороты и наклон букв (text-flip, text-cards, text-slant…). Цвет — только на время анимации, в конце буквы своего цвета; свои цвета — colors и colorMode в clip_animate. Им нужно 0,6–1,2 с.
- Письмо от руки: перо выводит буквы по росчеркам — text-hand (от руки), text-signature (одним росчерком, как подпись), text-hand-lines (все строки разом), text-hand-letters (буквы вразнобой), text-wet-ink (свежие цветные чернила высыхают), text-neon-pen (светящийся кончик). Работает с любым шрифтом, лучше всего — с рукописным: Caveat, Marck Script, Bad Script (другие — font_search). duration не задавай: длительность сама считается по длине текста (около 0,11 с на букву), нужен клип длиннее. Настройки — text.write: rhythm 0–1 (живость), trail (след чернил), wipe (у исчезновения — стирать с начала). В исчезновении написанное уходит обратным ходом пера.
- Пластичные появления (jelly, drop, zero-g, blob, taffy, wobble…) и 3D (jelly-flip, soft-door, portal…) мнут саму форму, как желе или вода в невесомости; им нужно 0,6–1,2 с. То же вручную — эффект «Желе» (jelly): само тянется и колышется, когда слой движется по ключам (Инерция, Упругость, Вязкость, Опора), плюс Сжатие, Изгиб, Закрутка и Волны с ключами.
- «Блёстки» (glitter) — неподвижные мерцающие искры на поверхности слоя; лучи и ореол выходят за его край. «Только на светлом» выбирает светлые участки фото и видео, а однотонную фигуру или текст покрывает целиком. На почти белом искры серебрятся. Перелив (iris) — голографический цвет у каждой искры.
- draw_path открывает слой вдоль одного штриха за 0,8 с. Повторный вызов для другой части логотипа добавит следующий штрих. Область вне штрихов скрыта. Время и плавность меняй через clip_keys для mask:<maskId>.progress от 0 до 1. Вручную — Маски → Прорисовка, от руки или пером. Клавиши [ и ] меняют толщину активной прорисовки или размер кисти маски.
- clip_keys — своя анимация любого свойства по ключам: позиция, масштаб, поворот, непрозрачность, цвет, параметры эффектов (пути «fx:…» из effect_add). Плавности: ease, easeOut, outBack (с перелётом), outElastic, outBounce, linear, hold.
- Прозрачная обводка — effect_add type knockout на верхний слой, width в пикселях проекта и amount 0–1. По умолчанию вырезает контур во всех слоях ниже. outline_target с clipId, effectId и targetId ограничит вырез одной нижней строкой того же уровня. Без targetId снова действует на всё ниже.
- clip_crop меняет рамку фото или видео, в том числе после вырезания объекта. top, right, bottom, left — доли, срезаемые от краёв полного слоя. Положение и масштаб сохраняются. Для анимации используй clip_keys с cropTop, cropRight, cropBottom, cropLeft. Вручную — выделить один слой, нажать Enter или значок кадрирования после ножниц над таймлайном, обвести объект или потянуть края. Enter применяет, Esc отменяет. F2 переименовывает слой.
- clip_set — значение или один ключ; поля текста: text, fontFamily (catalog fonts или font_search), fontWeight (одна из weights шрифта), uppercase, align, textPath (arc — дуга, circle — по кругу, wave — волна, ring — кольцо в 3D; изгиб, радиус, вращение — свойства tp*).
- counter_set — включить счётчик у текста: from/to/duration, look из catalog counter_looks, текст и формат; обычные ключи count остаются доступны. Копия и разрез «Перебора» сохраняют рисунок цифр; смена качества не меняет растр при возврате.
- carousel_create — ids слоёв в папку-карусель; carousel_set — форма, готовый вид из catalog carousel_presets, движение, лента, края, вписать. В «Анимации» enter и exit — появление и уход, enterOrder/exitOrder main — от главной и к главной, forward/reverse — по строкам, start/end — с начала или конца пути, down/up — сверху вниз или снизу вверх. trace раскрывает карточки на месте вдоль пути, на spiral вдоль витков, на column вертикальным рядом. На кольце, круге и скрутке orbit раскрывает карточки по кругу, cw по часовой и ccw против часовой. Для cw/ccw enterStart и exitStart выбирают старт с первой (first), последней (last) или главной (main) карточки. Тот же порядок доступен другим эффектам, включая wave (волна) и shutter (жалюзи). Форма lens — выпуклая лента, изгиб задаёт car.radius, сужение ленты к краям car.taper от 0 до 0.9. Автопоказ идёт между ними и также учитывает clip_animate самой папки. Для steps есть stepEase, fitSteps (все за клип, кроме сферы), swipe (стопка). Через clip_set/clip_keys задай car.inDur, car.outDur, car.stand и car.travel в секундах, car.inAmount и car.outAmount 0–1.5 (размах), car.stagger и car.outStagger 0–0.95 (0 вместе), car.speed в карточках/с, car.pos от 0, car.visible (0 все), глубину depth.*. В «Глубине» depth.farColor (#rrggbb, по умолчанию чёрный) — цвет вдали, depth.dark (0–1) — сила плавного смешивания с ним без изменения непрозрачности. depth.colorEnd (0.01–1) — доля глубины, с которой цвет достигает заданной силы. Чтобы дальние 40% слились с однотонным фоном, задай его цвет, depth.colorEnd=0.6, depth.dark=1 и depth.fog=0. Ручные ключи позиции идут по времени слоя.
- model_set — «Витрина», «Герой», «Парит» (catalog model_shows), анимация файла, повтор, окружение, пол, вращение. floorSpace: world (по умолчанию) — пол внизу кадра без вращения модели/родителей, floorLift поднимает вертикально; local — пол и подъём с объектом. Импортированные модели и имена анимаций — catalog model_assets. Модель — настоящий объект сцены, свет и глубина общие. clip_set/clip_keys depth.* меняют её затемнение, туман, яркость вблизи и размытие по настоящей Z поверхности; общий «Фокус камеры» действует на модель и без tool3d. clip_set depthFocus: own — своё размытие, camera — общее. Размытие, как и обычные эффекты модели, обрабатывает её отдельно: пересечения с соседними 3D-объектами не сохраняются.
- track_point — создать/поправить точку видео в долях исходного кадра; track_run — посчитать её по всему слою. track_follow — прикрепить слой без скачка, отдельно повторять масштаб/поворот и задавать силы; без videoId — отвязать. project_info показывает id точек и ход результата.
- video_reframe — «Держать в кадре»: trackId, hold [x,y] в долях проекта, smooth 0–1, zoom, cover. Разрез сохраняет сглаживание камеры; трек и камера не видят эффект «Стабилизация».
- Для эффектов во «Влиянии» сначала вызови proximity_set на папке (changes=[] для одних эффектов), затем effect_add с clipId папки, proximity=true, type из catalog effects с proximity=true, strength от 0 до 1. Можно несколько. Ключи силы ставь по пути fx:<type>:<effectId>.proxMix. При удалении влияния они удаляются вместе с эффектами.
- proximity_set — «Анимации → Влияние». Собери объекты через clip_group action=group, передай id папки, mode=wave/circle или sourceId движущегося слоя, changes=[«scale»,«turn»,«tint»]. Слой-источник сам не реагирует. Доступны также shift, opacity, glow, blur, pixels. Значения и ключи у папки по путям prox.scale, prox.turn и т. д., ход волны — prox.progress 0–1.
- morph_set — превратить слой в другой на пересечении дорожек. Для A → B → C вызови morph_set(A,B), затем morph_set(B,C). Начало ограничено концом предыдущего перехода, конец — началом следующего. Проверяй фактические morph.start, morph.end и morph.duration. Для мягкой смены формы используй flow, для сияющего размытия magic, смаза по движению smear, цветных краёв prism. Завершение smooth без отскока. Конец задавай через duration = конец минус начало. В цепочке ключи morphProgress должны начинаться с 0 и заканчиваться 1, пересечение при clip_keys и clip_move запрещено. Параметры morphForce, morphStart, morphEnd, morphLight 0–1, morphArc от −1 до 1.
- line_heads — наконечники линии start и end, включая стрелки от руки (end="pen" — тонкий сгиб, "sweep" — широкий росчерк). reveal="end" прорисовывает рукописный наконечник после линии, "ride" ведёт его вместе с линией. Размеры headStartSize и headEndSize масштабируют наконечники, у пера исходный размер зависит также от длины линии.
- motion_line — движение слоя по видимой линии, pathProgress задаёт обычные ключи, orient поворачивает по ходу.
- text_line — текст по слою «Линия» и запуск/остановка проезда (run, duration). Папка сохраняет положение текста относительно внешней линии. Для своего контура создай line_add с path.
- Сводка слоя после правки содержит box (рамку на кадре под плейхедом) и outside: true, если слой вылез за кадр: уменьши fontSize или перенеси строку (\n).
- Шрифты: catalog fonts — встроенные (есть всегда); у пользователя в программе ещё сотни своих (font_search, source installed; избранное — favorites, недавние — recent). Каталог Google Fonts — font_search source google, затем font_install: семейство скачивается в программу и дальше работает без интернета. Системные шрифты Mac видны только после того, как пользователь откроет их в окне шрифтов (Система).
- Хороший вкус: сдержанно, 1–2 шрифта, крупный читаемый текст (на 1080×1920 — 80–160 px), отступ от краёв ≥ 6% кадра, появления 0,3–0,6 с, плавность easeOut/outBack. Текст не закрывает лицо — смотри кадр.

ЗВУК
- audio_edit отделяет или возвращает звук видео, убирает его, применяет «Улучшить голос» (voice) и выравнивает громкость по замеру (level). clip_set fadeIn и fadeOut задают нарастание и затухание уже добавленного звука в секундах. Музыку ищи среди catalog assets.
- sound_list — библиотека звуков по категориям (whoosh — вжухи на переходах, перемотка, растяжка; impact — удары, басы, взрывы; riser — нарастания; click — клики и pop; ui; notification; success; error; glitch — глитчи, ТВ, электричество; typing — клавиатура, печать текста, карандаш; intro; meme — мемы, мультяшное, крики, цензура-пиип; game; scifi — роботы; fight — бой и оружие; foley — предметы, бумага, деньги, вода, стекло, часы, камера, сердцебиение; drums), у каждого длина и shape (hit, rise, swell, steady, pulses, fade); query — поиск по названию («shutter», «heartbeat», «cash»). sound_add — поставить в момент, с громкостью, обрезкой и затуханием. Музыки и атмосферы в библиотеке нет: их пользователь добавляет своими файлами (Медиа), громкость музыки под речь — 0.15–0.3 через clip_set volume.
- Звук под монтаж: свист (swell — серединой на склейку, rise — концом на событие) — на склейку или появление текста, удар (hit) — на смену кадра или акцент, щелчок/pop — на появление плашки; ставь на 1–2 кадра раньше события. Музыка под речь — громкость 0.15–0.3, обрезать по длине ролика, fadeOut 1–2 с. Не перегружай: 1 звук на событие.
- sound_look — «Готовые звуки» (catalog sound_looks): голос по телефону, в зале, робот, вступление и концовка музыки. effect_add с типами a-* — отдельные звуковые эффекты. clip_set volume / clip_keys volume — громкость и её изменение во времени (приглушить музыку под фразой).
- master_volume — общая громкость всего ролика (дБ, слышна и в экспорте). Сведение громче 0 дБ хрипит в файле: если слоёв много и звук громкий, убавь общую громкость. Пользователь видит уровень на индикаторах у таймлайна (кнопка рядом с редактором кривых): два столбика от зелёного к красному, лампочка перегруза, регулятор общей громкости.

ЦВЕТ, ВЫРЕЗ И ГЛУБИНА
- «Цвет по диапазонам» (hsl) → пипетка справа от цветов → нажать на цвет слоя до коррекции, Esc отменяет выбор. Через clip_set доступны fx:hsl:<id эффекта>.sample (#rrggbb), width (допуск 1–180°, по умолчанию 20°), h8, s8, l8 (оттенок, насыщенность, яркость от −1 до 1).
- «Хромакей» (chromaKey, раздел «Видео») вырезает однотонный фон — зелёный, синий, любой цветной; встаёт первым в стеке слоя. Пользователь берёт цвет кнопкой «Выбрать фон пипеткой» в карточке и кликом по фону в кадре: ⇧ + клик — ещё оттенок фона (неровный свет), ⌥ + клик — этот цвет оставить объектом; «Маска» рядом показывает маску только для просмотра. Ты ставишь effect_add chromaKey и через clip_set: fx:chromaKey:<id>.key — цвет фона (#rrggbb, по умолчанию #00b140; смотри frame_png), key2…key4 — ещё оттенки (#000000 — пусто), clean — «Чистка фона» 0–1 (0.15; больше — уходят остатки фона и тени на нём), solid — «Плотность объекта» 0–1 (0.25; больше — меньше полупрозрачных дыр в объекте), spill — «Убрать отсвет» 0–1, warm — «С волос и кожи» 0–1 (1; сильнее снимает зелёный отсвет с тёплого, жёлтое при этом теплеет), shrink — «Сжать край» в px (минус — расширить), soften — «Растушёвка» в px. Стойки и свет по краям кадра убирают маской слоя.
- Null (кнопка «Null» в шапке) — общая ось движения, в кадре и экспорте не виден; на холсте у него значок-квадрат. Глаз в заголовке «Трансформа» правой панели у Null (или clip_set iconWhenSelected) прячет значок, пока Null не выделен.
- ГЛУБИНА. У видео и фото нейросеть сама считает карту глубины, когда на слое эффект из раздела «Карта глубины» (catalog effects, category «Карта глубины») или переход любого эффекта по глубине (rvPattern 5 — ближнее первым, 6 — дальнее первым). Ход и глубина в точке — depth_info; экспорт ждёт карту. Параметры глубины — доли: 0 ближе всего, 1 дальше. depthDof — размытие объектива: focus (бери из depth_info по точке предмета), amount px, zone — зона резкости, bokeh — блики. depthFog — туман: amount, color, start/end по глубине, ground — гуще у земли, clouds — клубы, wind — ветер. depthLight — точечный свет в сцене: x, y — доли слоя, zMode 0 — на глубине предмета под точкой (lift — насколько перед ним), 1 — своя z; radius, ambient — темнее вокруг, shadows. depthColor — тон ближнего и дальнего: near/far цвета, nearAmount/farAmount, split — граница, farBright/farSat — приглушить фон. depthScan — фронт сквозь сцену: progress 0–1 ключами или every — повтор в секундах; after 1 — слой появляется за фронтом, 2 — исчезает, 3 — цвет приходит, 4 — свет приходит (переходы); pattern — полоса, линии, сетка, точки. Без перехода — effect_add depthZone («Эффекты по глубине»), затем effect_add ascii с front {pass: id depthZone} или effect_front у существующего эффекта. У каждого своя зона near…far и soft. Сила внутри каждой зоны плавно меняется от nearGain до farGain (по умолчанию 0→1, для равномерной силы оба 1). depthPass — «Переход по глубине», главный способ красиво показать или убрать видео/фото сквозь сцену: dir 0 — появляется с начала клипа, 1 — исчезает к его концу, за duration секунд (auto 0 — вручную ключами p 0–1); dir 2 — «Проходит»: слой остаётся как есть, фронт идёт сквозь сцену с секунды start только для прикреплённых эффектов; from 0 — сзади вперёд (дальнее первым), 1 — спереди назад; spread — сколько глубины меняется одновременно; style 0 «Фокус» (план выходит из размытия со вспышкой, blur), 1 «Слои» (пластины по глубине прилетают от камеры с тенью: count, push, shadow), 2 «Точки» (облако точек с параллаксом смыкается в кадр: size, push), 3 «Скан» (сначала светящиеся линии глубины и точки, как 3D-сканер: lines), 4 «Эффектами» — своего вида нет, вид дают прикреплённые эффекты; color и glow — свет перехода. Эффекты перехода — любой эффект ВИДА картинки (pixels, pixelate, glitch, ascii, thermal, gaussBlur, deepGlow, desaturate…; не эффекты глубины, фоны, переходы, тени, обводки): effect_add с front { pass: id перехода, when, near, far, soft } или effect_front для уже стоящего. when edge — по краю перехода (у появления и исчезновения — пока точка проступает или уходит; у «Проходит» — волной), before/after — до волны и после неё (для «Проходит»), always — всегда; near…far — на какой глубине (ближний ≈ 0–0.3, средний 0.3–0.65, дальний 0.65–1), soft — мягкий край. Примеры: пиксельное появление — effect_add depthPass {style: 4}, затем pixels с front {pass, when: 'edge'}; глитч на краю «Фокуса» — glitch с front {pass}; волна термокарты сквозь сцену — depthPass {dir: 2} и thermal с front {pass, when: 'edge'}; Ч/Б только фон — depthZone {nearGain: 1} и desaturate с front {pass, near: 0.65, far: 1}. depthParallax — «Объём», 3D-фото: motion 1 круг, 2 маятник, 3 наезд, 4 вертиго (period с), 0 — вручную shiftX/shiftY/zoom ключами; pivot — глубина, что стоит на месте. depthView — сама карта (Ч/Б, тепловая, два цвета, изолинии). Простая граница ближнее/дальнее без перехода — ещё и маска «Глубина» (depth_mask, в интерфейсе Маски → «Глубина» у слоя и «Где действует» у эффекта): с effectId и side far эффект только на фоне (размытие, Ч/Б, свечение), near — только на предмете; без effectId — маска самого слоя. Текст или графика за человеком: положи их над видео и вызови depth_mask с copyAbove=true и x, y на человеке.

ГДЕ НАЙТИ В РЕДАКТОРЕ (когда пользователь спрашивает, как сделать самому)
- «Эффекты» → «Все эффекты» → нажми заголовок раздела, чтобы свернуть или раскрыть его. Кнопка справа от поиска переключает все разделы. Браузер запоминает выбор, поиск видит и свёрнутые разделы.
- Библиотека фигур открывается зажатием или правым кликом по «Фигуре» в шапке. В начале «Все» идут прямоугольник, круг и звезда. Поиск понимает «квадрат».
- Выбор шрифта на глаз: кнопка с именем шрифта в разделе «Текст» открывает окно; с включённым глазом («Примерка») шрифт под мышью и при ходе стрелками ↑↓ сразу виден на тексте, Enter или клик — применить, Esc — вернуть.
- Названия слоёв видны в левой колонке таймлайна и в подсказке при наведении на клип; внутри клипов названия не дублируются.
- Подсветка длительности кадра справа от плейхеда видна только при максимальном масштабе таймлайна: ползунок масштаба до упора вправо или клавиша =.
- Эффект руками: выделить слой и нажать ⌘E (Ctrl+E) — посреди экрана окно с тремя недавними эффектами и поиском (поиск там и во вкладке «Эффекты» понимает английские названия — blur, glow, shadow, — транслит и набранное не в той раскладке: «hfpvsnbt» найдёт «Размытие»), Enter применяет ко всем совместимым выделенным слоям без замка. У «Прорисовки» общий путь отсчитывается от центра каждого слоя. Команды effect_add и draw_path действуют только на указанный clipId. Тот же список во вкладке «Эффекты» левой панели, под применёнными. Настройки холста (формат, качество, кадры, фон, размытие в движении) — окно по кнопке с видеокамерой в шапке слева, перед «Камера / Свободный». Ты добавляешь эффекты командой effect_add.
- Правая панель (настройки выделенного слоя), сверху вниз: «Выравнивание» — края, центры и «Распределить», над кнопками строка «Относительно»: «Кадр · Выделение · Папка»; «Расстановка» при нескольких выделенных — «Расставить» в ряд, колонку или сеткой, отступы, «Один размер», «В папку», «Карусель»; разделы слоя; «Трансформ» — в заголовке «Вписать», «Заполнить» (видео и фото) и «3D», внизу свёрнутые «Движение по пути» (кнопки «Нарисовать» и «Пером», «По линии»), «Обрезка», «Изгиб»; «Маски».
- Появление и исчезновение руками — вкладка «Анимации» левой панели (между «Эффектами» и «Чатом»): разделы «Появление» и «Исчезновение», шесть быстрых миниатюр и «Все анимации» с библиотекой, «×» в заголовке убирает анимацию; ниже длительность, плавность, кривая, завершение и группы «Параметры», «Объём и форма», «Пластичность» / «Цвет и глитч». Ты назначаешь их командой clip_animate.
- Тема оформления — тёмная, светлая или как в системе: «Меню» в шапке → «Тема». Раскладка окна — «Меню» → «Раскладка»: «Обычная» или «Холст справа» (холст во всю высоту у правого края, панели и таймлайн слева, панели делят место поровну; удобно для рилсов), ширина холста тянется за его левый край; там же «Инструменты в шапке» или «Инструменты колонкой» — кнопки шапки столбцом справа от панели слоя. Это вид программы, на ролик не влияет; командой не меняется.
- Кнопки анализа в шапке справа, перед ножницами «Вырезать объект»: «Трекинг» (прицел) — новая точка у выделенного видео, раздел «Трекинг» с точками, «Весь слой», «Сгладить», «Привязать слой» и «Держать в кадре» появляется в правой панели только у видео с точками; «Речь» (плёнка) — меню «Субтитры», «Убрать паузы», «Монтаж по тексту» по звуку выделенного видео или звука. У составного клипа все три кнопки (и «Вырезать объект») работают с ним целиком. Ты делаешь то же командами track_point/track_run/track_follow, video_reframe, текст речи — transcript_get, вырезать отрезки — cut_ranges.

ТОЛЬКО В ИНТЕРФЕЙСЕ (скажи пользователю, где нажать)
- Новые файлы пользователь перетаскивает в редактор, выбирает через «Медиа» или вставляет ⌘V: картинку, скопированную в Photoshop, браузере или снимком экрана, и файлы, скопированные в Finder. Сохранение проекта и «Рендер…» находятся в «Меню». Импорт и выгрузка файлов субтитров — в окне «Субтитры».
- Выбор объекта на видео или фото и уточнение его края выполняются в окне «Вырезать объект». Кисть маски, рисование пером, пипетки, прицел фокуса и ручки на холсте требуют действий пользователя.`)

/** Список команд в формате инструментов MCP: имя, описание, схема входа */
export function describeCommands(): { name: string; title: string; description: string; inputSchema: Schema }[] {
  return COMMANDS.map((c) => ({ name: c.name, title: c.title, description: c.description, inputSchema: c.params }))
}

/**
 * Вызвать команду по имени с простыми данными. Неизвестное имя или плохие параметры — CommandError с подсказкой;
 * проект при этом не меняется. Результат — простые данные.
 */
export async function runCommand(name: string, args: Record<string, unknown> = {}): Promise<Json> {
  const c = COMMANDS.find((x) => x.name === name)
  if (!c) {
    const near = COMMANDS.filter((x) => x.name.split('_')[0] === name.split(/[_.]/)[0]).map((x) => x.name)
    fail(`Нет команды «${name}». ${near.length ? `Похожие: ${near.join(', ')}. ` : ''}Все: ${COMMANDS.map((x) => x.name).join(', ')}`)
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) fail('Параметры — объект { имя: значение }')
  const e = check(args, c!.params, 'args')
  if (e) fail(`${name}: ${e}`)
  // Имена шрифтов проверяются по библиотеке программы: она должна быть прочитана до правки
  if (c!.edits) await loadFontLibrary()
  const previousNotice = st().notice
  const result = c!.run(args)
  const notice = st().notice
  if (notice !== previousNotice && notice?.text === MORPH_CONFLICT) fail(MORPH_CONFLICT)
  let out = JSON.parse(JSON.stringify((await result) ?? null)) as Json
  if (c!.edits) out = await refreshSummaries(out)
  return out
}
