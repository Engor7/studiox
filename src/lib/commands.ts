/// Команды редактора для нейросетей (MCP): имя, описание для модели, схема параметров (JSON Schema) и действие.
/// Каждая команда — вызов существующей функции из lib/, на входе и выходе простые данные (проходят JSON.stringify),
/// правка — ровно один шаг отмены. Сервер MCP — тонкая обёртка: describeCommands() → инструменты, runCommand() → вызов.
///
/// ПРАВИЛО: добавил или изменил возможность редактора — допиши или поправь команду здесь и строку в EDITOR_GUIDE
/// (docs/GUIDE.md, раздел «Команды для нейросетей»). Проверка — e2e/v3-m3.mjs.
import { useEditor } from '../store/editor'
import { outlineTargets } from './knockout'
import { subtitleStyles } from './subtitleStyles'
import { changeSubtitleDisplay } from './subtitleEditor'
import { addMask, updateMask } from './maskEdit'
import { DEPTH_MASK_MARGIN } from './layerMasks'
import { effectColors, shuffleColors } from './randomColors'
import { writeProp } from './keys'
import { duplicateClip } from './edit'
import { NIBS, GESTURES } from './writeOn'
import { isPathValue } from './bezier'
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
import { EASY_EASE, HOLD, LINEAR } from './ease'
import { addEffect, addFrontEffect, applySoundLook, removeEffect, setEffectData, setEffectFront } from './effects'
import { canRide, isFrontHost, FRONT_WHEN, NEW_FRONT } from './depthFront'
import { AUDIO_FX, fxInfo } from './audioFx'
import { LOOKS } from './audioFx/looks'
import { decodePeaks, loadSfx, loadSfxCategories, type SfxEntry } from './library'
import { loadLibraryAsset, placeSound } from './soundLibrary'
import { TEXT_COLOR_MODES, canAnimate, defaultAnimFrames, makeAnim, supportsAnimation, type TextColorMode } from './enterExit'
import { batchHistory, redo, undo } from './history'
import { changeSelectionLayout } from './layoutActions'
import { playback } from './playback'
import { clipEnd, hasSound, newShapeClip, newTextClip, projectDuration, VOLUME_MAX } from './project'
import { hasImage, clipDefs, colorToHex, hexToColor, maskPath, propDef } from './props'
import { clipWords, planRoughCut } from './roughCut'
import { withSounds } from './roughText'
import { analyzeClip } from './autoEdit'
import { ensureFonts } from './text'
import { FONTS, fontDef, installGoogleFont, isInstalled, loadFontLibrary, loadGoogleCatalog, useFonts } from './fonts'
import { trackIndexOf } from './tracks'
import { stageBoxes } from './layerOverlay'
import { boxBounds } from './align'
import { effectiveLocked } from './tree'
import type { SpeechLang } from './speech'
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
  if (t === 'object' && s.properties) {
    const o = v as Record<string, unknown>
    // Сначала то, что передано неверно, потом то, чего не хватает: так модель исправит всё за один круг
    for (const [k, x] of Object.entries(o)) {
      const ps = s.properties[k]
      if (!ps) {
        if (s.additionalProperties === false) return `${at === 'args' ? '' : `${at}: `}неизвестный параметр «${k}». Есть: ${Object.keys(s.properties).join(', ')}`
        continue
      }
      if (x === undefined) continue
      const e = check(x, ps, at === 'args' ? k : `${at}.${k}`)
      if (e) return e
    }
    for (const k of s.required ?? []) if (o[k] === undefined) return `${at === 'args' ? '' : `${at}: `}нет обязательного параметра «${k}» — ${s.properties[k]?.description ?? ''}`.trim()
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
  return effectiveLocked(st().clips, c) ? fail(`Слой «${c.name}» (${c.id}) заблокирован замком: сначала clip_set {path: "locked", value: false}.`) : c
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
  if (c.morph) {
    const keys = c.props.morphProgress.keys
    const timing: Record<string, number> = keys.length < 2 ? {} : {
      start: r3((morphOffset(c, fps()) + keys[0].f) / fps()),
      end: r3((morphOffset(c, fps()) + keys.at(-1)!.f) / fps()),
      duration: r3((keys.at(-1)!.f - keys[0].f) / fps()),
    }
    out.morph = { ...timing, style: c.morph.style, finish: c.morph.finish, targetId: clips.find(x => x.track === c.morph?.track && x.parent === c.parent && x.start < clipEnd(c) && clipEnd(x) > c.start)?.id ?? null }
  }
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
    if (c.muted) out.muted = true
  }
  if (c.effects?.length) out.effects = c.effects.map((e) => ({ id: e.id, type: e.type, name: EFFECTS.find((d) => d.type === e.type)?.name ?? e.type, ...(e.front ? { front: { ...e.front } } : {}) }))
  if (c.enter) out.enter = c.enter.preset ?? true
  if (c.exit) out.exit = c.exit.preset ?? true
  // Рамка на кадре под плейхедом: модель видит, влез ли текст и не вышел ли слой за кадр
  const b = st().space.mode === 'frame' ? stageBoxes().find((x) => x.id === c.id) : null
  if (b) {
    const { x0, y0, x1, y1 } = boxBounds(b)
    const { width: W, height: H } = st().project
    out.box = { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) }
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
      return c ? { ...x, ...summary(c) } : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]))
    }
    return x
  }
  return walk(v)
}

/** Значение для модели: цвет — #rrggbb и прозрачность, контур — число точек */
function outValue(path: string, v: Value): Json {
  const d = propDef(path)
  if (d?.type === 'path') return { points: Array.isArray(v) ? v.length : 0 }
  if (d?.type === 'color' && Array.isArray(v)) return { hex: colorToHex(v as Color), alpha: r3((v as number[])[3] ?? 1) }
  return Array.isArray(v) ? (v as number[]).map(r3) : r3(v as number)
}

/** Значение от модели: «#ff4d6d», [r,g,b(,a)] 0–1, число или [x, y(, z)] */
function inValue(c: Clip, path: string, v: unknown): Value {
  const d = propDef(path, c.kind)
  if (!d) return fail(`У слоя нет свойства «${path}». Свойства — clip_props.`)
  if (d.type === 'path') return fail(`«${path}» — контур: правится в интерфейсе`)
  if (d.type === 'color') {
    if (typeof v === 'string') return /^#[0-9a-f]{6}$/i.test(v) ? hexToColor(v) : fail(`«${path}»: цвет строкой #rrggbb, а не «${v}»`)
    if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => typeof x === 'number' && x >= 0 && x <= 1)) return [v[0], v[1], v[2], v[3] ?? 1] as Color
    return fail(`«${path}»: цвет — «#rrggbb» или [r, g, b, a] от 0 до 1`)
  }
  if (d.type === 'vec3') {
    if (!Array.isArray(v) || v.length < 2 || v.length > 3 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return fail(`«${path}»: [x, y] или [x, y, z] числами`)
    const cur = valueAt<Vec3>(c, path, st().time, fps(), [0, 0, 0])
    return [v[0], v[1], v[2] ?? cur[2]] as Vec3
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`«${path}»: нужно число${d.type === 'percent' ? ' (доля: 1 = 100%)' : ''}`)
  if (d.min !== undefined && v < d.min) fail(`«${path}»: не меньше ${d.min}`)
  if (d.max !== undefined && v > d.max) fail(`«${path}»: не больше ${d.max}`)
  return v
}

/** Поля слоя, которые не свойства (не анимируются): текст, шрифт, имя, видимость */
const FIELDS: Record<string, { kinds?: Clip['kind'][]; type: 'string' | 'number' | 'boolean'; values?: Json[]; about: string }> = {
  name: { type: 'string', about: 'имя слоя' },
  hidden: { type: 'boolean', about: 'скрыт' },
  iconWhenSelected: { kinds: ['null'], type: 'boolean', about: 'значок Null на холсте только у выделенного (true) или всегда (false); на кадр и экспорт не влияет' },
  locked: { type: 'boolean', about: 'заблокирован' },
  muted: { kinds: ['video', 'audio'], type: 'boolean', about: 'без звука' },
  depthFocus: { kinds: ['video', 'image', 'text', 'shape', 'line', 'group', 'model'], type: 'string', values: ['camera', 'own'], about: 'размытие глубины: camera — общий фокус камеры, own — свой фокус depth.* (ноль размытия оставляет слой резким)' },
  text: { kinds: ['text'], type: 'string', about: 'текст; \\n — новая строка' },
  fontFamily: { kinds: ['text'], type: 'string', about: 'шрифт: имя из catalog fonts или font_search (шрифт Google — сначала font_install)' },
  fontWeight: { kinds: ['text'], type: 'number', about: 'насыщенность: одна из weights шрифта (font_search, catalog fonts)' },
  italic: { kinds: ['text'], type: 'boolean', about: 'курсив' },
  uppercase: { kinds: ['text'], type: 'boolean', about: 'прописными' },
  align: { kinds: ['text'], type: 'string', values: ['left', 'center', 'right'], about: 'выравнивание' },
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
  if (path === 'fontFamily') checkFont(v as string)
  if (path === 'fontWeight' && c.kind === 'text' && !fontDef(c.fontFamily).weights.includes(v as number)) fail(`«fontWeight» у «${c.fontFamily}»: одна из ${fontDef(c.fontFamily).weights.join(', ')}`)
  const patch: Record<string, unknown> = { [path]: v }
  if (path === 'text' && c.kind === 'text' && c.name === c.text.slice(0, 40)) patch.name = String(v).slice(0, 40)
  st().updateClip(c.id, patch as Partial<Clip>)
}

const EASES: Record<string, Ease> = { linear: LINEAR, hold: HOLD, ease: EASY_EASE, easeIn: { kind: 'bezier', x1: 0.42, y1: 0, x2: 1, y2: 1 }, easeOut: { kind: 'bezier', x1: 0, y1: 0, x2: 0.58, y2: 1 } }
const EASE_FNS: EaseFn[] = ['inSine', 'outSine', 'inOutSine', 'inQuad', 'outQuad', 'inOutQuad', 'inCubic', 'outCubic', 'inOutCubic', 'inQuart', 'outQuart', 'inOutQuart', 'inExpo', 'outExpo', 'inOutExpo', 'inCirc', 'outCirc', 'inOutCirc', 'inBack', 'outBack', 'inOutBack', 'inElastic', 'outElastic', 'inOutElastic', 'inBounce', 'outBounce', 'inOutBounce']
const easeOf = (name: string): Ease => EASES[name] ?? (EASE_FNS.includes(name as EaseFn) ? { kind: 'fn', fn: name as EaseFn } : fail(`плавность «${name}» не знаю. Есть: ${[...Object.keys(EASES), ...EASE_FNS].join(', ')}`))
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

const S = {
  id: { type: 'string', description: 'id слоя из project_info' } as Schema,
  time: { type: 'number', minimum: 0, description: 'секунды таймлайна от начала ролика' } as Schema,
  value: { anyOf: [{ type: 'number' }, { type: 'string' }, { type: 'boolean' }, { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 4 }], description: 'число; [x, y] или [x, y, z]; цвет «#rrggbb» или [r, g, b, a] 0–1; для полей — строка или true/false' } as Schema,
}
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, required, additionalProperties: false })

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
    description: 'Размер кадра (px), частота (кадров/с), masterVolume (общая громкость, множитель, 1 — как есть), длина ролика (с), плейхед и все слои: id, kind (video, audio, image, text, shape, line, group, adjust…), name, start/end/duration (с таймлайна), layer (номер дорожки среди соседей, 0 — нижняя, рисуется под остальными), parent (id папки или null), text у текста, sound у видео и звука, effects, enter/exit (анимации появления), box — рамка на кадре под плейхедом { x, y, width, height } px и outside: true, если слой вылез за кадр. С этого начинается любая работа.',
    params: obj({}),
    edits: false,
    run: () => {
      const { project, clips, time, selection } = st()
      return { width: project.width, height: project.height, fps: fps(), masterVolume: project.masterVolume, duration: r3(projectDuration(clips)), playhead: r3(time), selection: [...selection], layers: clips.map(summary) }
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
        if (p.keys.length) item.keys = p.keys.map((k: Key) => ({ time: r3(keyTime(c, k.f, fps())), value: outValue(path, k.v), ease: easeName(k.ease) }))
        props[path] = item
      }
      const fields: { [k: string]: Json } = {}
      for (const [k, f] of Object.entries(FIELDS)) if (!f.kinds || f.kinds.includes(c.kind)) fields[k] = ((c as unknown as Record<string, Json>)[k] ?? null)
      return { ...summary(c), fields, props }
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
    description: 'Списки для других команд — всегда те же, что в интерфейсе. what: effects — эффекты картинки для effect_add (type, name, category, params: key, label, type, min, max, def); sound_effects — звуковые эффекты для effect_add; sound_looks — «Готовые звуки» для sound_look (обработка голоса и музыки одним набором); backgrounds — фоны для background_add; animations — появления и исчезновения для clip_animate (id, name, desc; only: text — только у текста, line — только у линии, model — только у 3D-модели; duration — рекомендуемая длительность в секундах); fonts — встроенные шрифты с кириллицей (есть всегда; шрифты пользователя и Google — font_search); eases — плавности ключей. Звуки из библиотеки — sound_list.',
    params: obj({ what: { type: 'string', enum: ['effects', 'sound_effects', 'sound_looks', 'backgrounds', 'animations', 'fonts', 'eases', 'counter_looks', 'carousel_presets', 'carousel_forms', 'model_shows', 'model_assets'], description: 'какой список; counter_looks, carousel_presets/forms, model_shows/assets — инструменты плана v3' } }, ['what']),
    edits: false,
    run: ({ what }) => {
      const fx = (d: (typeof EFFECTS)[number]): Json => ({
        type: d.type, name: d.name, category: d.category,
        params: d.params.filter((p) => p.type !== 'path').map((p) => ({ key: p.key, label: p.label, type: p.type, ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}), ...(typeof p.def === 'number' ? { def: p.def } : {}), ...(p.options ? { options: p.options.map((o) => `${o.value} — ${o.label}`) } : {}) })),
      })
      if (what === 'effects') return EFFECTS.filter((d) => d.category !== 'Фон').map(fx)
      if (what === 'backgrounds') return backgroundTypes().map(fx)
      if (what === 'sound_effects') return AUDIO_FX.map((d) => ({ type: d.type, name: d.name, category: d.category, params: d.params.map((p) => ({ key: p.key, label: p.label, type: p.type, ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}), ...(typeof p.def === 'number' ? { def: p.def } : {}) })) }))
      if (what === 'sound_looks') return LOOKS.map((l) => ({ id: l.id, name: l.name, group: l.group, hint: l.hint }))
      if (what === 'counter_looks') return COUNTER_LOOKS.map(l => ({ id: l.id, name: l.name, group: l.group }))
      if (what === 'carousel_presets') return CAROUSEL_PRESETS.map(p => ({ id: p.id, name: p.name, form: p.form, motion: p.motion }))
      if (what === 'carousel_forms') return Object.entries(FORM_SEAT).map(([id, seat]) => ({ id, seat }))
      if (what === 'model_shows') return MODEL_SHOWS.map(p => ({ ...p }))
      if (what === 'model_assets') return Object.values(st().assets).filter(a => a.kind === 'model').map(a => ({ id: a.id, name: a.name, animations: modelAnimations(a.id) }))
      if (what === 'fonts') return FONTS.map((f) => ({ family: f.family, weights: f.weights, style: f.style }))
      if (what === 'eases') return [...Object.keys(EASES), ...EASE_FNS]
      const pick = (list: readonly { id: string; name: string; desc: string; duration?: number }[], only?: string) => list.map((p) => ({ id: p.id, name: p.name, desc: p.desc, ...(p.duration ? { duration: p.duration } : {}), ...(only ? { only } : {}) }))
      return [...pick(ANIM_PRESETS), ...pick(TEXT_ANIM_PRESETS, 'text'), ...pick(LINE_ANIM_PRESETS, 'line'), ...pick(MODEL_ANIM_PRESETS, 'model')]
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
      st().updateClip(c.id, { heads, headsReveal: reveal ?? c.headsReveal })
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
    description: 'Пустить текст по существующей линии (lineId), запустить проезд за duration секунд (run true) или остановить (run false). Свой путь рисуется вручную; созданный путь и его проезд доступны этой команде. Радиус, изгиб, скорость — свойства tp*.',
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
    name: 'clip_set',
    title: 'Задать свойство',
    description: 'Задать свойство или поле слоя. Свойство (из clip_props): без time — значение (если свойство анимировано, нужен time); с time — ключ анимации в этот момент (с таймлайна), анимация включается сама. Значения: число; позиция [x, y] или [x, y, z] в px кадра от левого верхнего угла (z — глубина, больше — дальше); масштаб [1, 1] = 100%; поворот [x, y, z] в градусах (z — в плоскости кадра); цвет «#rrggbb» или [r, g, b, a] с непрозрачностью; доли 0–1. Поле (text, fontFamily, fontWeight, uppercase, align, textPath, name, hidden, muted, locked, depthFocus: camera/own, iconWhenSelected у Null) — без time. Вернёт новое значение.',
    params: obj({ id: S.id, path: { type: 'string', description: 'путь свойства из clip_props или поле' }, value: S.value, time: S.time }, ['id', 'path', 'value']),
    edits: true,
    run: ({ id, path, value, time }): Json => {
      const p = path as string
      const c = editable(clipOr(id))
      if (FIELDS[p] && !c.props[p]) {
        if (time !== undefined) fail(`«${p}» — поле, не анимируется: без time`)
        batchHistory(() => setField(c, p, value))
        return { id: c.id, path: p, value: (clipOr(c.id) as unknown as Record<string, Json>)[p] }
      }
      if (!c.props[p]) fail(`У слоя «${c.name}» нет свойства «${p}». Свойства — clip_props, поля: ${Object.keys(FIELDS).join(', ')}`)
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
    description: 'Заменить все ключи свойства: keys — [{ time (с таймлайна), value, ease? }]. ease — как значение идёт от этого ключа к следующему: linear, ease (мягко, по умолчанию), easeIn, easeOut, hold, outBack (с перелётом), outElastic, outBounce и др. (catalog eases). Пустой keys — снять анимацию, останется значение в момент первого ключа. Так делается моушн: появление, движение, пульс, смена цвета. Вернёт число ключей.',
    params: obj({ id: S.id, path: { type: 'string', description: 'путь свойства из clip_props' }, keys: { type: 'array', items: obj({ time: S.time, value: S.value, ease: { type: 'string', description: 'плавность к следующему ключу' } }, ['time', 'value']) } }, ['id', 'path', 'keys']),
    edits: true,
    run: ({ id, path, keys }) => {
      const p = path as string
      const c = editable(clipOr(id))
      if (!c.props[p]) fail(`У слоя «${c.name}» нет свойства «${p}». Свойства — clip_props`)
      if (c.props[p].split) fail(`«${p}» разделено по осям: задавай «${p}.0», «${p}.1» по отдельности или объедини в интерфейсе`)
      const list = keys as { time: number; value: unknown; ease?: string }[]
      const made: Key[] = []
      for (const k of list) {
        const f = frameAt(c, k.time)
        const key: Key = { id: newKeyId(), f, v: inValue(c, p, k.value), ease: k.ease ? easeOf(k.ease) : EASY_EASE }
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
    name: 'clip_animate',
    title: 'Появление и исчезновение',
    description: 'Готовая анимация появления (edge: enter) или исчезновения (exit) слоя: preset из catalog animations (fade, rise, slide, spring, blur, zoom-in…; text-* — по буквам и словам, только у текста; model-* — только у 3D-моделей, им подходят исключительно model-*), duration — секунды, без неё длительность пресета. preset: null — убрать. У текстовой анимации colors — свои цвета вместо цветов пресета (1–5 «#rrggbb»), colorMode — как их класть: solid — один цвет, units — по очереди у букв или слов, gradient — градиент через весь текст, flow — переливающийся градиент. Буквы проходят через эти цвета и заканчивают своим цветом. Вернёт сводку слоя.',
    params: obj({ id: S.id, edge: { type: 'string', enum: ['enter', 'exit'] }, preset: { anyOf: [{ type: 'string' }, { type: 'boolean' }], description: 'id из catalog animations или false — убрать' }, duration: { type: 'number', minimum: 0.04, maximum: 10, description: 'секунды, по умолчанию длительность пресета (обычно 0.4; model-* — 0.6–1.1)' },
      colors: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5, description: 'только text-*: «#rrggbb»' }, colorMode: { type: 'string', enum: [...TEXT_COLOR_MODES], description: 'только text-*' } }, ['id', 'edge', 'preset']),
    edits: true,
    run: ({ id, edge, preset, duration, colors, colorMode }) => {
      const c = editable(clipOr(id))
      if (!canAnimate(c)) fail(`У слоя вида ${c.kind} появления нет: только видео, картинка, текст, фигура, линия, папка, 3D-модель`)
      const all = [...ANIM_PRESETS, ...TEXT_ANIM_PRESETS, ...LINE_ANIM_PRESETS, ...MODEL_ANIM_PRESETS]
      if (preset !== false && preset !== null) {
        const p = all.find((x) => x.id === preset) ?? fail(`Нет анимации «${String(preset)}». Есть: ${all.map((x) => x.id).join(', ')}`)
        if (p.text && c.kind !== 'text') fail(`«${p.id}» — только для текста`)
        if (LINE_ANIM_PRESETS.includes(p) && c.kind !== 'line') fail(`«${p.id}» — только для линии`)
      }
      const frames = typeof duration === 'number' ? Math.max(1, Math.round(duration * fps())) : defaultAnimFrames(String(preset), fps())
      const a = typeof preset === 'string' ? makeAnim(preset, frames) : null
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
    name: 'subtitle_style',
    title: 'Стиль субтитров',
    description: 'Применить встроенный стиль ко всей папке субтитров. Без style вернёт список встроенных и своих стилей с id.',
    params: obj({ id: S.id, style: { type: 'string' } }),
    edits: true,
    run: async a => {
      const styles = [...subtitleStyles(st().project), ...st().subtitleStyles]
      if (!a.style) return styles.map(({ id, name, group }) => ({ id, name, group }))
      const c = kindOr(a.id, 'group')
      if (!c.subtitles) return fail('Укажите папку субтитров')
      const style = styles.find(s => s.id === a.style) ?? fail('Нет стиля, запросите subtitle_style без параметров')
      const appearance = style.display.appearance
      if (appearance) await ensureFonts([newTextClip(st().project, 0, { ...appearance, text: c.subtitles.words.map(w => w.text).join(' ') })])
      changeSubtitleDisplay(c.id, structuredClone(style.display))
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
      batchHistory(() => {
        st().addClip(c)
        st().moveClipTo(c.id, Infinity)
      })
      return summary(clipOr(c.id))
    },
  },
  {
    name: 'shape_add',
    title: 'Добавить фигуру',
    description: 'Новая фигура поверх остальных: shape rect (прямоугольник, radius — скругление px) или ellipse. size [ширина, высота] px, position [x, y] — центр, px кадра, color «#rrggbb», start/duration — секунды. Подложки, плашки, рамки, круги. Вернёт сводку слоя.',
    params: obj({
      shape: { type: 'string', enum: ['rect', 'ellipse'] },
      start: S.time, duration: { type: 'number', minimum: 0.04 },
      size: { type: 'array', items: { type: 'number', minimum: 0 }, minItems: 2, maxItems: 2 },
      position: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3 },
      color: { type: 'string', description: '#rrggbb' }, radius: { type: 'number', minimum: 0 },
    }, ['shape']),
    edits: true,
    run: (a) => {
      const { project, time } = st()
      const values: Record<string, Value> = {}
      if (a.size) values.size = [(a.size as number[])[0], (a.size as number[])[1], 0]
      if (a.position) values.position = [(a.position as number[])[0], (a.position as number[])[1], (a.position as number[])[2] ?? 0]
      if (a.color) values.fill = /^#[0-9a-f]{6}$/i.test(a.color as string) ? hexToColor(a.color as string) : fail('color: «#rrggbb»')
      if (a.radius !== undefined) values.radius = a.radius as number
      const c = newShapeClip(project, snap(a.start !== undefined ? (a.start as number) : time), {
        geom: { kind: a.shape === 'ellipse' ? 'ellipse' : 'rect' }, name: a.shape === 'ellipse' ? 'Круг' : 'Прямоугольник',
        ...(a.duration !== undefined ? { duration: snap(a.duration as number) || 1 / fps() } : {}),
      }, values)
      batchHistory(() => {
        st().addClip(c)
        st().moveClipTo(c.id, Infinity)
      })
      return summary(clipOr(c.id))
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
    description: 'Эффект на слой: картинки (catalog effects: размытие, свечение, стекло, глитч, тень, цветокоррекция, thermal — Термокарта…) или звука — у видео и звука (catalog sound_effects: реверберация, эхо, эквалайзер, робот, телефон…; типы a-*). values — свои значения параметров { key: число }. front — прикрепить к depthZone (постоянно) или depthPass (переход) этого слоя, как у effect_front. Эффект на весь кадр — на корректирующий слой. Вернёт { effectId, params: [path…] } — пути параметров для clip_set и clip_keys.',
    params: obj({ clipId: S.id, type: { type: 'string', description: 'тип эффекта из catalog effects или sound_effects' }, values: { type: 'object', additionalProperties: { type: 'number' }, description: '{ ключ параметра: число }' }, front: FRONT_SCHEMA }, ['clipId', 'type']),
    edits: true,
    run: ({ clipId, type, values, front }) => {
      const c = editable(clipOr(clipId))
      const d = fxInfo(type as string) ?? fail(`Нет эффекта «${String(type)}». Картинка: ${EFFECTS.filter((x) => x.category !== 'Фон').map((x) => x.type).join(', ')}. Звук: ${AUDIO_FX.map((x) => x.type).join(', ')}`)
      if (d.audio && c.kind !== 'video' && c.kind !== 'audio') fail(`«${d.name}» — звуковой эффект: только у видео и звука`)
      if (!d.audio && c.kind === 'audio') fail(`«${d.name}» — эффект картинки, а у звука её нет. Звуковые эффекты — catalog sound_effects`)
      const vals = (values ?? {}) as Record<string, number>
      for (const k of Object.keys(vals)) if (!d.params.some((p) => p.key === k)) fail(`У «${d.name}» нет параметра «${k}». Есть: ${d.params.map((p) => p.key).join(', ')}`)
      if (effectDef(type as string)?.depthMap && c.kind !== 'video' && c.kind !== 'image') fail(`«${d.name}» работает по карте глубины — только у видео и фото`)
      const zone = front === undefined ? null : frontOf(c, type as string, front)
      let fx: string | null = null
      batchHistory(() => (fx = zone ? addFrontEffect(c.id, zone.pass, type as string, zone, vals) : addEffect(c.id, type as string, vals)))
      if (!fx) return fail(`«${d.name}» нельзя на слой вида ${c.kind}`)
      return { clipId: c.id, effectId: fx, params: Object.keys(clipOr(c.id).props).filter((p) => p.includes(`:${fx}.`)) }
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
    description: 'Фон во весь кадр под всеми слоями на всю длину ролика: type из catalog backgrounds (сетка, точки, топография, сетка-градиент…). Вернёт сводку слоя; параметры — clip_props.',
    params: obj({ type: { type: 'string', description: 'тип из catalog backgrounds' } }, ['type']),
    edits: true,
    run: ({ type }) => {
      if (!backgroundTypes().some((d) => d.type === type)) fail(`Нет фона «${String(type)}». Есть: ${backgroundTypes().map((d) => d.type).join(', ')}`)
      let id: string | null = null
      batchHistory(() => (id = addBackground(type as string)))
      return summary(clipOr(id))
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
- Фокус камеры (kind focus) размывает всё 3D по глубине, где бы ни лежал. Его дорожка только для фокусов и всегда сверху своего уровня (в корне или в папке): clip_move не поставит слой выше неё. Несколько фокусов — друг за другом на одной дорожке, внахлёст не бывают: clip_move на занятое место откажет, перетаскивание упирается в соседа, вставка встаёт в первое свободное место. Добавляет фокус пользователь кнопкой «Фокус камеры» в шапке; размытие, зону и расстояние меняют clip_set/clip_keys (focus.*).
- Координаты — пиксели кадра от левого верхнего угла, Y вниз; position — центр слоя (точнее, его опорная точка), z — глубина (больше — дальше). Масштаб 1 = 100%. Поворот в градусах, z — в плоскости кадра. Доли (непрозрачность и т. п.) — 0…1. Цвет — «#rrggbb».

КАК РАБОТАТЬ
colors_shuffle {id, effectId} подбирает цвета открытой палитры эффекта на текущем кадре. В «Термокарте» и Shockwave сначала выбери «Свои».
1. project_info — что есть. clip_get / clip_props — свойства слоя и что можно менять.
2. Правь командами; каждая правка — один шаг отмены (history_undo).
3. После заметной правки смотри результат: frame_png в нужный момент.
4. Ошибка команды объясняет, как исправить вызов, — исправь и повтори.

ЧЕРНОВОЙ МОНТАЖ РЕЧИ
- transcript_get — слова со временем; «э/мм» — с sound: true. Вырезать по смыслу («убери вступление до слов „итак, начнём“») — cut_ranges с [[начало ролика, начало нужной фразы]].
- roughcut_plan — паузы, «э/эм/мм», дубли (фразу сказали дважды — первый раз вырезается), по желанию связки «ну/типа». Посмотри план, сними лишнее (on: false) и roughcut_apply.
- Края вырезов в roughcut_plan найдены по громкости и точнее времени слов из transcript_get: у распознавания конец слова, особенно в конце фразы, бывает позже настоящего на 0,1–0,4 с. Края плана не двигай «чтобы не задеть слово» — снимай только куски, которые не нужны по смыслу.
- cut_ranges и roughcut_apply по умолчанию режут все дорожки: музыка и титры остаются синхронны с речью. Стыки звука сглажены.
- Составной клип (части после «Убрать паузы», соединённые ⌘J; group с compound) — как одно видео: transcript_get, roughcut_plan и roughcut_apply берут звук его частей подряд, вырезы режут внутри, клип остаётся одним блоком. track_point/track_run/track_follow/video_reframe с id составного клипа работают с его видео под плейхедом: точки у частей одного файла общие, track_run считает весь клип, слой едет за точкой через все части.
- clip_split, clip_trim, clip_delete (ripple — сомкнуть), clip_move — обычный монтаж.

МОУШН-ГРАФИКА
- text_add (сохраняет регистр, uppercase=true для прописных), shape_add (плашки, подложки, круги), background_add (фоны во весь кадр), effect_add (свечение, размытие, стекло, тень, глитч, цвет… список — catalog effects). Списки catalog и sound_list всегда полные и свежие — не угадывай имена, смотри их.
- «Плашка» (effect_add subtitlePlate) — фон под текстом. Через clip_set или clip_keys задай fx:subtitlePlate:<effectId>.color массивом [r, g, b, a] в долях 0–1. Непрозрачность фона по умолчанию 0.7, при a=1 фон сплошной.
- Термокарта (effect_add thermal) подстраивает цвет под яркость и контраст объекта. source=0 автоматически учитывает фактуру выреза, 1 берёт силуэт, 2 — изображение. variation и speed управляют нагревом, colorAmount и colorSpeed — независимым потоком цвета. Для неподвижного рисунка обе скорости 0.
- Дрожание от руки — effect_add lineBoil на линию со стрелкой, текст, фото или видео. Контур перерисовывается даже во время прорисовки линии. amount — сила в px, size — размер штриха, rate — смен в секунду (12 по умолчанию, 0 останавливает рисунок), seed — вариант.
- Цветокоррекция — effect_add colorCorrect, color_auto по текущему кадру (whiteOnly для баланса белого), затем clip_set или clip_keys. temperature и tint от −1 до 1, exposure в стопах, shadows/mids/highlights — яркость, colorShadows/Mids/Highs и tintShadows/Mids/Highs — цвет и сила колёс. LUT поверх правок: look=0 без LUT, с 1 — варианты catalog effects, lookAmount 0…1. У отдельного lut нумерация с 0 и сила amount. В карточке «Панель цвета» открывает колёса вместо таймлайна.
- «Генерация» (effect_add generation, «Стилизация») — RGB-поле точек в двух режимах. mode=0 (по умолчанию «Эффект») работает постоянно: p («Изображение») 0…1: 0 — поле, 1 — исходник; промежуточное значение открывает изображение из центра и само не меняется. black («Чёрный фон») 0…1: 0 — прозрачные тёмные области, видно нижние слои; 1 — чёрная подложка, RGB-точки сохраняются. amount — сила смешения с исходником, 0 нейтрален; speed — скорость колец, 0 останавливает. В режиме «Эффект» вид и движение задаются значениями и ключами. mode=1 («Переход»): dir=0 — появление у начала, dir=1 — исчезновение у конца; duration — секунды, по умолчанию 3. При этом уходит и чёрная подложка; p используется только в режиме «Эффект». Пути настроек — из effect_add, правка через clip_set / clip_keys.
- clip_animate — готовые появления и исчезновения (fade, rise, slide, spring, blur, zoom-in; у текста — по буквам и словам: text-type, text-rise…), длительность в секундах.
- У 3D-моделей своя библиотека model-* (catalog animations, only: model): model-rise, model-turn, model-pop, model-depth, model-orbit, model-tumble и другие. Они двигают настоящий объём со светом и глубиной; плоские и текстовые пресеты моделям не назначаются, model-* другим слоям тоже. Без duration берётся длительность пресета (0,6–1,1 с), её можно изменить. Появление и исчезновение используют один набор, выход проходит его в обратную сторону.
- Цветные и трендовые анимации текста: неон, радуга, градиент, перелив, золото (text-neon, text-rainbow, text-gradient, text-flow, text-gold…), расшифровка знаков и глитч с RGB-сдвигом (text-decode, text-glitch, text-rgb…), перевороты и наклон букв (text-flip, text-cards, text-slant…). Цвет — только на время анимации, в конце буквы своего цвета; свои цвета — colors и colorMode в clip_animate. Им нужно 0,6–1,2 с.
- Пластичные появления (jelly, drop, zero-g, blob, taffy, wobble…) и 3D (jelly-flip, soft-door, portal…) мнут саму форму, как желе или вода в невесомости; им нужно 0,6–1,2 с. То же вручную — эффект «Желе» (jelly): само тянется и колышется, когда слой движется по ключам (Инерция, Упругость, Вязкость, Опора), плюс Сжатие, Изгиб, Закрутка и Волны с ключами.
- «Блёстки» (glitter) — неподвижные мерцающие искры на поверхности слоя; лучи и ореол выходят за его край. «Только на светлом» выбирает светлые участки фото и видео, а однотонную фигуру или текст покрывает целиком. На почти белом искры серебрятся. Перелив (iris) — голографический цвет у каждой искры.
- draw_path открывает слой вдоль одного штриха за 0,8 с. Повторный вызов для другой части логотипа добавит следующий штрих. Область вне штрихов скрыта. Время и плавность меняй через clip_keys для mask:<maskId>.progress от 0 до 1. Вручную — Маски → Прорисовка, от руки или пером. Клавиши [ и ] меняют толщину активной прорисовки или размер кисти маски.
- clip_keys — своя анимация любого свойства по ключам: позиция, масштаб, поворот, непрозрачность, цвет, параметры эффектов (пути «fx:…» из effect_add). Плавности: ease, easeOut, outBack (с перелётом), outElastic, outBounce, linear, hold.
- Прозрачная обводка — effect_add type knockout на верхний слой, width в пикселях проекта и amount 0–1. По умолчанию вырезает контур во всех слоях ниже. outline_target с clipId, effectId и targetId ограничит вырез одной нижней строкой того же уровня. Без targetId снова действует на всё ниже.
- subtitle_style без аргументов перечислит стили, с id папки и style применит выбранный.
- clip_set — значение или один ключ; поля текста: text, fontFamily (catalog fonts или font_search), fontWeight (одна из weights шрифта), uppercase, align, textPath (arc — дуга, circle — по кругу, wave — волна, ring — кольцо в 3D; изгиб, радиус, вращение — свойства tp*).
- layout_arrange — разложить несколько слоёв рядом, столбцом или сеткой.
- counter_set — включить счётчик у текста: from/to/duration, look из catalog counter_looks, текст и формат; обычные ключи count остаются доступны. Копия и разрез «Перебора» сохраняют рисунок цифр; смена качества не меняет растр при возврате.
- carousel_create — ids слоёв в папку-карусель; carousel_set — форма, готовый вид из catalog carousel_presets, движение, лента, края, вписать. В «Анимации» enter и exit — появление и уход, enterOrder/exitOrder main — от главной и к главной, forward/reverse — по строкам, start/end — с начала или конца пути, down/up — сверху вниз или снизу вверх. trace раскрывает карточки на месте вдоль пути, на spiral вдоль витков, на column вертикальным рядом. На кольце, круге и скрутке orbit раскрывает карточки по кругу, cw по часовой и ccw против часовой. Для cw/ccw enterStart и exitStart выбирают старт с первой (first), последней (last) или главной (main) карточки. Тот же порядок доступен другим эффектам, включая wave (волна) и shutter (жалюзи). Форма lens — выпуклая лента, изгиб задаёт car.radius, сужение ленты к краям car.taper от 0 до 0.9. Автопоказ идёт между ними и также учитывает clip_animate самой папки. Для steps есть stepEase, fitSteps (все за клип, кроме сферы), swipe (стопка). Через clip_set/clip_keys задай car.inDur, car.outDur, car.stand и car.travel в секундах, car.inAmount и car.outAmount 0–1.5 (размах), car.stagger и car.outStagger 0–0.95 (0 вместе), car.speed в карточках/с, car.pos от 0, car.visible (0 все), глубину depth.*. В «Глубине» depth.farColor (#rrggbb, по умолчанию чёрный) — цвет вдали, depth.dark (0–1) — сила плавного смешивания с ним без изменения непрозрачности. depth.colorEnd (0.01–1) — доля глубины, с которой цвет достигает заданной силы. Чтобы дальние 40% слились с однотонным фоном, задай его цвет, depth.colorEnd=0.6, depth.dark=1 и depth.fog=0. Ручные ключи позиции идут по времени слоя.
- model_set — «Витрина», «Герой», «Парит» (catalog model_shows), анимация файла, повтор, окружение, пол, вращение. floorSpace: world (по умолчанию) — пол внизу кадра без вращения модели/родителей, floorLift поднимает вертикально; local — пол и подъём с объектом. Импортированные модели и имена анимаций — catalog model_assets. Модель — настоящий объект сцены, свет и глубина общие. clip_set/clip_keys depth.* меняют её затемнение, туман, яркость вблизи и размытие по настоящей Z поверхности; общий «Фокус камеры» действует на модель и без tool3d. clip_set depthFocus: own — своё размытие, camera — общее. Размытие, как и обычные эффекты модели, обрабатывает её отдельно: пересечения с соседними 3D-объектами не сохраняются.
- track_point — создать/поправить точку видео в долях исходного кадра; track_run — посчитать её по всему слою. track_follow — прикрепить слой без скачка, отдельно повторять масштаб/поворот и задавать силы; без videoId — отвязать. project_info показывает id точек и ход результата.
- video_reframe — «Держать в кадре»: trackId, hold [x,y] в долях проекта, smooth 0–1, zoom, cover. Разрез сохраняет сглаживание камеры; трек и камера не видят эффект «Стабилизация».
- morph_set — превратить слой в другой на пересечении дорожек. Для A → B → C вызови morph_set(A,B), затем morph_set(B,C). Начало ограничено концом предыдущего перехода, конец — началом следующего. Проверяй фактические morph.start, morph.end и morph.duration. Для мягкой смены формы используй flow, для сияющего размытия magic, смаза по движению smear, цветных краёв prism. Завершение smooth без отскока. Конец задавай через duration = конец минус начало. В цепочке ключи morphProgress должны начинаться с 0 и заканчиваться 1, пересечение при clip_keys и clip_move запрещено. Параметры morphForce, morphStart, morphEnd, morphLight 0–1, morphArc от −1 до 1.
- line_heads — наконечники линии start и end, включая стрелки от руки (end="pen" — тонкий сгиб, "sweep" — широкий росчерк). reveal="end" прорисовывает рукописный наконечник после линии, "ride" ведёт его вместе с линией. Размеры headStartSize и headEndSize масштабируют наконечники, у пера исходный размер зависит также от длины линии.
- motion_line — движение слоя по видимой линии, pathProgress задаёт обычные ключи, orient поворачивает по ходу.
- text_line — текст по слою «Линия» и запуск/остановка проезда (run, duration). Папка сохраняет положение текста относительно внешней линии. Рисование своего контура — мышью.
- Сводка слоя после правки содержит box (рамку на кадре под плейхедом) и outside: true, если слой вылез за кадр: уменьши fontSize или перенеси строку (\n).
- Шрифты: catalog fonts — встроенные (есть всегда); у пользователя в программе ещё сотни своих (font_search, source installed; избранное — favorites, недавние — recent). Каталог Google Fonts — font_search source google, затем font_install: семейство скачивается в программу и дальше работает без интернета. Системные шрифты Mac видны только после того, как пользователь откроет их в окне шрифтов (Система).
- Хороший вкус: сдержанно, 1–2 шрифта, крупный читаемый текст (на 1080×1920 — 80–160 px), отступ от краёв ≥ 6% кадра, появления 0,3–0,6 с, плавность easeOut/outBack. Текст не закрывает лицо — смотри кадр.

ЗВУК
- sound_list — библиотека звуков по категориям (whoosh — вжухи на переходах, перемотка, растяжка; impact — удары, басы, взрывы; riser — нарастания; click — клики и pop; ui; notification; success; error; glitch — глитчи, ТВ, электричество; typing — клавиатура, печать текста, карандаш; intro; meme — мемы, мультяшное, крики, цензура-пиип; game; scifi — роботы; fight — бой и оружие; foley — предметы, бумага, деньги, вода, стекло, часы, камера, сердцебиение; drums), у каждого длина и shape (hit, rise, swell, steady, pulses, fade); query — поиск по названию («shutter», «heartbeat», «cash»). sound_add — поставить в момент, с громкостью, обрезкой и затуханием. Музыки и атмосферы в библиотеке нет: их пользователь добавляет своими файлами (Медиа), громкость музыки под речь — 0.15–0.3 через clip_set volume.
- Звук под монтаж: свист (swell — серединой на склейку, rise — концом на событие) — на склейку или появление текста, удар (hit) — на смену кадра или акцент, щелчок/pop — на появление плашки; ставь на 1–2 кадра раньше события. Музыка под речь — громкость 0.15–0.3, обрезать по длине ролика, fadeOut 1–2 с. Не перегружай: 1 звук на событие.
- sound_look — «Готовые звуки» (catalog sound_looks): голос по телефону, в зале, робот, вступление и концовка музыки. effect_add с типами a-* — отдельные звуковые эффекты. clip_set volume / clip_keys volume — громкость и её изменение во времени (приглушить музыку под фразой).
- master_volume — общая громкость всего ролика (дБ, слышна и в экспорте). Сведение громче 0 дБ хрипит в файле: если слоёв много и звук громкий, убавь общую громкость. Пользователь видит уровень на индикаторах у таймлайна (кнопка рядом с редактором кривых): два столбика от зелёного к красному, лампочка перегруза, регулятор общей громкости.

ТОЛЬКО В ИНТЕРФЕЙСЕ (скажи пользователю, где нажать)
- «Эффекты» → «Все эффекты» → нажми заголовок раздела, чтобы свернуть или раскрыть его. Кнопка справа от поиска переключает все разделы. Браузер запоминает выбор, поиск видит и свёрнутые разделы.
- «Цвет по диапазонам» (hsl) → пипетка справа от цветов → нажать на цвет слоя до коррекции, Esc отменяет выбор. Через clip_set доступны fx:hsl:<id эффекта>.sample (#rrggbb), width (допуск 1–180°, по умолчанию 20°), h8, s8, l8 (оттенок, насыщенность, яркость от −1 до 1).
- «Хромакей» (chromaKey, раздел «Видео») вырезает однотонный фон — зелёный, синий, любой цветной; встаёт первым в стеке слоя. Пользователь берёт цвет кнопкой «Выбрать фон пипеткой» в карточке и кликом по фону в кадре: ⇧ + клик — ещё оттенок фона (неровный свет), ⌥ + клик — этот цвет оставить объектом; «Маска» рядом показывает маску только для просмотра. Ты ставишь effect_add chromaKey и через clip_set: fx:chromaKey:<id>.key — цвет фона (#rrggbb, по умолчанию #00b140; смотри frame_png), key2…key4 — ещё оттенки (#000000 — пусто), clean — «Чистка фона» 0–1 (0.15; больше — уходят остатки фона и тени на нём), solid — «Плотность объекта» 0–1 (0.25; больше — меньше полупрозрачных дыр в объекте), spill — «Убрать отсвет» 0–1, warm — «С волос и кожи» 0–1 (1; сильнее снимает зелёный отсвет с тёплого, жёлтое при этом теплеет), shrink — «Сжать край» в px (минус — расширить), soften — «Растушёвка» в px. Стойки и свет по краям кадра убирают маской слоя.
- Библиотека фигур открывается зажатием или правым кликом по «Фигуре» в шапке. В начале «Все» идут прямоугольник, круг и звезда. Поиск понимает «квадрат».
- Выбор шрифта на глаз: кнопка с именем шрифта в разделе «Текст» открывает окно; с включённым глазом («Примерка») шрифт под мышью и при ходе стрелками ↑↓ сразу виден на тексте, Enter или клик — применить, Esc — вернуть.
- Названия слоёв видны в левой колонке таймлайна и в подсказке при наведении на клип; внутри клипов названия не дублируются.
- Подсветка длительности кадра справа от плейхеда видна только при максимальном масштабе таймлайна: ползунок масштаба до упора вправо или клавиша =.
- Эффект руками: выделить слой и нажать ⌘E (Ctrl+E) — посреди экрана окно с тремя недавними эффектами и поиском (поиск там и во вкладке «Эффекты» понимает английские названия — blur, glow, shadow, — транслит и набранное не в той раскладке: «hfpvsnbt» найдёт «Размытие»), Enter применяет ко всем совместимым выделенным слоям без замка. У «Прорисовки» общий путь отсчитывается от центра каждого слоя. Команды effect_add и draw_path действуют только на указанный clipId. Тот же список во вкладке «Эффекты» левой панели, под применёнными. Настройки холста (формат, качество, кадры, фон, размытие в движении) — окно по кнопке с видеокамерой в шапке слева, перед «Камера / Свободный». Ты добавляешь эффекты командой effect_add.
- Правая панель (настройки выделенного слоя), сверху вниз: «Выравнивание» — края, центры и «Распределить», над кнопками строка «Относительно»: «Кадр · Выделение · Папка»; «Расстановка» при нескольких выделенных — «Расставить» в ряд, колонку или сеткой, отступы, «Один размер», «В папку», «Карусель»; разделы слоя; «Трансформ» — в заголовке «Вписать», «Заполнить» (видео и фото) и «3D», внизу свёрнутые «Движение по пути» (кнопки «Нарисовать» и «Пером», «По линии»), «Обрезка», «Изгиб»; «Маски».
- Появление и исчезновение руками — вкладка «Анимации» левой панели (между «Эффектами» и «Чатом»): разделы «Появление» и «Исчезновение», шесть быстрых миниатюр и «Все анимации» с библиотекой, «×» в заголовке убирает анимацию; ниже длительность, плавность, кривая, завершение и группы «Параметры», «Объём и форма», «Пластичность» / «Цвет и глитч». Ты назначаешь их командой clip_animate.
- Импорт своих файлов (пользователь перетаскивает видео и музыку; звуки библиотеки — sound_add), рендер ролика в файл: «Меню» в шапке → «Рендер…».
- Тема оформления — тёмная, светлая или как в системе: «Меню» в шапке → «Тема». Раскладка окна — «Меню» → «Раскладка»: «Обычная» или «Холст справа» (холст во всю высоту у правого края, панели и таймлайн слева, панели делят место поровну; удобно для рилсов), ширина холста тянется за его левый край; там же «Инструменты в шапке» или «Инструменты колонкой» — кнопки шапки столбцом справа от панели слоя. Это вид программы, на ролик не влияет; командой не меняется.
- Кнопки анализа в шапке справа, перед ножницами «Вырезать объект»: «Трекинг» (прицел) — новая точка у выделенного видео, раздел «Трекинг» с точками, «Весь слой», «Сгладить», «Привязать слой» и «Держать в кадре» появляется в правой панели только у видео с точками; «Речь» (плёнка) — меню «Субтитры», «Убрать паузы», «Монтаж по тексту» по звуку выделенного видео или звука. У составного клипа все три кнопки (и «Вырезать объект») работают с ним целиком. Ты делаешь то же командами track_point/track_run/track_follow, video_reframe, текст речи — transcript_get, вырезать отрезки — cut_ranges.
- Null (кнопка «Null» в шапке) — общая ось движения, в кадре и экспорте не виден; на холсте у него значок-квадрат. Глаз в заголовке «Трансформа» правой панели у Null (или clip_set iconWhenSelected) прячет значок, пока Null не выделен.
- ГЛУБИНА. У видео и фото нейросеть сама считает карту глубины, когда на слое эффект из раздела «Карта глубины» (catalog effects, category «Карта глубины») или переход любого эффекта по глубине (rvPattern 5 — ближнее первым, 6 — дальнее первым). Ход и глубина в точке — depth_info; экспорт ждёт карту. Параметры глубины — доли: 0 ближе всего, 1 дальше. depthDof — размытие объектива: focus (бери из depth_info по точке предмета), amount px, zone — зона резкости, bokeh — блики. depthFog — туман: amount, color, start/end по глубине, ground — гуще у земли, clouds — клубы, wind — ветер. depthLight — точечный свет в сцене: x, y — доли слоя, zMode 0 — на глубине предмета под точкой (lift — насколько перед ним), 1 — своя z; radius, ambient — темнее вокруг, shadows. depthColor — тон ближнего и дальнего: near/far цвета, nearAmount/farAmount, split — граница, farBright/farSat — приглушить фон. depthScan — фронт сквозь сцену: progress 0–1 ключами или every — повтор в секундах; after 1 — слой появляется за фронтом, 2 — исчезает, 3 — цвет приходит, 4 — свет приходит (переходы); pattern — полоса, линии, сетка, точки. Без перехода — effect_add depthZone («Эффекты по глубине»), затем effect_add ascii с front {pass: id depthZone} или effect_front у существующего эффекта. У каждого своя зона near…far и soft. Сила внутри каждой зоны плавно меняется от nearGain до farGain (по умолчанию 0→1, для равномерной силы оба 1). depthPass — «Переход по глубине», главный способ красиво показать или убрать видео/фото сквозь сцену: dir 0 — появляется с начала клипа, 1 — исчезает к его концу, за duration секунд (auto 0 — вручную ключами p 0–1); dir 2 — «Проходит»: слой остаётся как есть, фронт идёт сквозь сцену с секунды start только для прикреплённых эффектов; from 0 — сзади вперёд (дальнее первым), 1 — спереди назад; spread — сколько глубины меняется одновременно; style 0 «Фокус» (план выходит из размытия со вспышкой, blur), 1 «Слои» (пластины по глубине прилетают от камеры с тенью: count, push, shadow), 2 «Точки» (облако точек с параллаксом смыкается в кадр: size, push), 3 «Скан» (сначала светящиеся линии глубины и точки, как 3D-сканер: lines), 4 «Эффектами» — своего вида нет, вид дают прикреплённые эффекты; color и glow — свет перехода. Эффекты перехода — любой эффект ВИДА картинки (pixels, pixelate, glitch, ascii, thermal, gaussBlur, deepGlow, desaturate…; не эффекты глубины, фоны, переходы, тени, обводки): effect_add с front { pass: id перехода, when, near, far, soft } или effect_front для уже стоящего. when edge — по краю перехода (у появления и исчезновения — пока точка проступает или уходит; у «Проходит» — волной), before/after — до волны и после неё (для «Проходит»), always — всегда; near…far — на какой глубине (ближний ≈ 0–0.3, средний 0.3–0.65, дальний 0.65–1), soft — мягкий край. Примеры: пиксельное появление — effect_add depthPass {style: 4}, затем pixels с front {pass, when: 'edge'}; глитч на краю «Фокуса» — glitch с front {pass}; волна термокарты сквозь сцену — depthPass {dir: 2} и thermal с front {pass, when: 'edge'}; Ч/Б только фон — depthZone {nearGain: 1} и desaturate с front {pass, near: 0.65, far: 1}. depthParallax — «Объём», 3D-фото: motion 1 круг, 2 маятник, 3 наезд, 4 вертиго (period с), 0 — вручную shiftX/shiftY/zoom ключами; pivot — глубина, что стоит на месте. depthView — сама карта (Ч/Б, тепловая, два цвета, изолинии). Простая граница ближнее/дальнее без перехода — ещё и маска «Глубина» (depth_mask, в интерфейсе Маски → «Глубина» у слоя и «Где действует» у эффекта): с effectId и side far эффект только на фоне (размытие, Ч/Б, свечение), near — только на предмете; без effectId — маска самого слоя. Текст или графика за человеком: положи их над видео и вызови depth_mask с copyAbove=true и x, y на человеке.
- Вырезание объекта из видео, распознавание речи (окно «Субтитры»), ручные кривые пером и кисть масок, прицел фокуса камеры. Файлы 3D-моделей импортирует пользователь; настройки доступны model_set. Стабилизация — effect_add с типом stabilize, анализ идёт сам; настройки — параметры эффекта.`)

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
