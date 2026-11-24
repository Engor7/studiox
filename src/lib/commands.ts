/// Команды редактора для нейросетей (MCP): имя, описание для модели, схема параметров (JSON Schema) и действие.
/// Каждая команда — вызов существующей функции из lib/, на входе и выходе простые данные (проходят JSON.stringify),
/// правка — ровно один шаг отмены. Сервер MCP — тонкая обёртка: describeCommands() → инструменты, runCommand() → вызов.
///
/// ПРАВИЛО: добавил или изменил возможность редактора — допиши или поправь команду здесь и строку в EDITOR_GUIDE
/// (docs/GUIDE.md, раздел «Команды для нейросетей»). Проверка — e2e/v3-m3.mjs.
import { useEditor } from '../store/editor'
import { EFFECTS } from '../render/effects'
import { applyEditPlan, PAUSE_DEFAULTS, pauseSource, planTotal, type CutKind, type EditCut, type PauseMode } from './autoEdit'
import { ANIM_PRESETS, LINE_ANIM_PRESETS, TEXT_ANIM_PRESETS } from './animationPresets'
import { setAnimation } from './animationActions'
import { clipFrames, keyTime, newKeyId, setPropValue, valueAt, withProp } from './anim'
import { addBackground, backgroundTypes } from './background'
import { deleteClips, moveClipTime, splitClip } from './cuts'
import { framePixels } from './debugFrame'
import { EASY_EASE, HOLD, LINEAR } from './ease'
import { addEffect, applySoundLook, removeEffect } from './effects'
import { AUDIO_FX, fxInfo } from './audioFx'
import { LOOKS } from './audioFx/looks'
import { decodePeaks, loadSfx, loadSfxCategories, type SfxEntry } from './library'
import { loadLibraryAsset, placeSound } from './soundLibrary'
import { TEXT_COLOR_MODES, canAnimate, makeAnim, type TextColorMode } from './enterExit'
import { batchHistory, redo, undo } from './history'
import { changeSelectionLayout } from './layoutActions'
import { playback } from './playback'
import { clipEnd, hasSound, newShapeClip, newTextClip, projectDuration } from './project'
import { clipDefs, colorToHex, hexToColor, propDef } from './props'
import { clipWords, planRoughCut } from './roughCut'
import { withSounds } from './roughText'
import { analyzeClip } from './autoEdit'
import { ensureFonts, FONTS } from './text'
import { trackIndexOf } from './tracks'
import { stageBoxes } from './layerOverlay'
import { boxBounds } from './align'
import { effectiveLocked } from './tree'
import type { SpeechLang } from './speech'
import type { Clip, Color, Ease, EaseFn, Key, Value, Vec3 } from './types'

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
  if (c.hidden) out.hidden = true
  if (c.locked) out.locked = true
  if (c.kind === 'text') out.text = c.text
  if (c.kind === 'group' && c.subtitles) out.subtitles = true
  if (c.kind === 'video' || c.kind === 'audio') {
    out.sound = hasSound(c, assets)
    out.sourceIn = r3(c.srcIn)
    if (c.muted) out.muted = true
  }
  if (c.effects?.length) out.effects = c.effects.map((e) => ({ id: e.id, type: e.type, name: EFFECTS.find((d) => d.type === e.type)?.name ?? e.type }))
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
  locked: { type: 'boolean', about: 'заблокирован' },
  muted: { kinds: ['video', 'audio'], type: 'boolean', about: 'без звука' },
  text: { kinds: ['text'], type: 'string', about: 'текст; \\n — новая строка' },
  fontFamily: { kinds: ['text'], type: 'string', values: FONTS.map((f) => f.family), about: 'шрифт' },
  fontWeight: { kinds: ['text'], type: 'number', values: [400, 500, 600, 700, 800, 900], about: 'насыщенность' },
  italic: { kinds: ['text'], type: 'boolean', about: 'курсив' },
  uppercase: { kinds: ['text'], type: 'boolean', about: 'прописными' },
  align: { kinds: ['text'], type: 'string', values: ['left', 'center', 'right'], about: 'выравнивание' },
  textPath: { kinds: ['text'], type: 'string', values: ['none', 'arc', 'circle', 'wave', 'ring'], about: 'линия текста: дуга, круг, волна, кольцо в 3D; её числа — свойства tp* (tpBend, tpRadius, tpSpin…)' },
}

function setField(c: Clip, path: string, v: unknown) {
  const f = FIELDS[path]
  if (f.kinds && !f.kinds.includes(c.kind)) fail(`«${path}» есть только у: ${f.kinds.join(', ')}`)
  if (typeof v !== f.type) fail(`«${path}»: нужно ${f.type}`)
  if (f.values && !f.values.includes(v as Json)) fail(`«${path}»: одно из ${f.values.join(', ')}`)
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
    description: 'Размер кадра (px), частота (кадров/с), длина ролика (с), плейхед и все слои: id, kind (video, audio, image, text, shape, line, group, adjust…), name, start/end/duration (с таймлайна), layer (номер дорожки среди соседей, 0 — нижняя, рисуется под остальными), parent (id папки или null), text у текста, sound у видео и звука, effects, enter/exit (анимации появления), box — рамка на кадре под плейхедом { x, y, width, height } px и outside: true, если слой вылез за кадр. С этого начинается любая работа.',
    params: obj({}),
    edits: false,
    run: () => {
      const { project, clips, time, selection } = st()
      return { width: project.width, height: project.height, fps: fps(), duration: r3(projectDuration(clips)), playhead: r3(time), selection: [...selection], layers: clips.map(summary) }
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
    description: 'Списки для других команд — всегда те же, что в интерфейсе. what: effects — эффекты картинки для effect_add (type, name, category, params: key, label, type, min, max, def); sound_effects — звуковые эффекты для effect_add; sound_looks — «Готовые звуки» для sound_look (обработка голоса и музыки одним набором); backgrounds — фоны для background_add; animations — появления и исчезновения для clip_animate (id, name, desc; text — только у текста, line — только у линии); fonts — шрифты с кириллицей; eases — плавности ключей. Звуки из библиотеки — sound_list.',
    params: obj({ what: { type: 'string', enum: ['effects', 'sound_effects', 'sound_looks', 'backgrounds', 'animations', 'fonts', 'eases'], description: 'какой список' } }, ['what']),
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
      if (what === 'fonts') return FONTS.map((f) => ({ family: f.family, weights: f.weights, style: f.style }))
      if (what === 'eases') return [...Object.keys(EASES), ...EASE_FNS]
      const pick = (list: readonly { id: string; name: string; desc: string }[], only?: string) => list.map((p) => ({ id: p.id, name: p.name, desc: p.desc, ...(only ? { only } : {}) }))
      return [...pick(ANIM_PRESETS), ...pick(TEXT_ANIM_PRESETS, 'text'), ...pick(LINE_ANIM_PRESETS, 'line')]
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
    description: 'start — новое начало слоя, с таймлайна (до кадра); layer — номер дорожки среди соседей (0 — нижняя, больше — выше в стопке, рисуется поверх). Вернёт сводку слоя.',
    params: obj({ id: S.id, start: S.time, layer: { type: 'integer', minimum: 0, description: 'место в стопке: 0 — самый нижний' } }, ['id']),
    edits: true,
    run: ({ id, start, layer }) => {
      const c = editable(clipOr(id))
      if (start === undefined && layer === undefined) fail('Нужен start или layer')
      batchHistory(() => {
        if (start !== undefined) moveClipTime(c.id, snap(start as number))
        if (layer !== undefined) st().moveClipTo(c.id, layer as number)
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
    name: 'clip_set',
    title: 'Задать свойство',
    description: 'Задать свойство или поле слоя. Свойство (из clip_props): без time — значение (если свойство анимировано, нужен time); с time — ключ анимации в этот момент (с таймлайна), анимация включается сама. Значения: число; позиция [x, y] или [x, y, z] в px кадра от левого верхнего угла (z — глубина, больше — дальше); масштаб [1, 1] = 100%; поворот [x, y, z] в градусах (z — в плоскости кадра); цвет «#rrggbb»; доли 0–1. Поле (text, fontFamily, fontWeight, uppercase, align, textPath, name, hidden, muted, locked) — без time. Вернёт новое значение.',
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
    description: 'Готовая анимация появления (edge: enter) или исчезновения (exit) слоя: preset из catalog animations (fade, rise, slide, spring, blur, zoom-in…; text-* — по буквам и словам, только у текста), duration — секунды. preset: null — убрать. У текстовой анимации colors — свои цвета вместо цветов пресета (1–5 «#rrggbb»), colorMode — как их класть: solid — один цвет, units — по очереди у букв или слов, gradient — градиент через весь текст, flow — переливающийся градиент. Буквы проходят через эти цвета и заканчивают своим цветом. Вернёт сводку слоя.',
    params: obj({ id: S.id, edge: { type: 'string', enum: ['enter', 'exit'] }, preset: { anyOf: [{ type: 'string' }, { type: 'boolean' }], description: 'id из catalog animations или false — убрать' }, duration: { type: 'number', minimum: 0.04, maximum: 10, description: 'секунды, по умолчанию 0.4' },
      colors: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5, description: 'только text-*: «#rrggbb»' }, colorMode: { type: 'string', enum: [...TEXT_COLOR_MODES], description: 'только text-*' } }, ['id', 'edge', 'preset']),
    edits: true,
    run: ({ id, edge, preset, duration, colors, colorMode }) => {
      const c = editable(clipOr(id))
      if (!canAnimate(c)) fail(`У слоя вида ${c.kind} появления нет: только видео, картинка, текст, фигура, линия, папка`)
      const all = [...ANIM_PRESETS, ...TEXT_ANIM_PRESETS, ...LINE_ANIM_PRESETS]
      if (preset !== false && preset !== null) {
        const p = all.find((x) => x.id === preset) ?? fail(`Нет анимации «${String(preset)}». Есть: ${all.map((x) => x.id).join(', ')}`)
        if (p.text && c.kind !== 'text') fail(`«${p.id}» — только для текста`)
        if (LINE_ANIM_PRESETS.includes(p) && c.kind !== 'line') fail(`«${p.id}» — только для линии`)
      }
      const frames = Math.max(1, Math.round(((duration as number) ?? 0.4) * fps()))
      const a = typeof preset === 'string' ? makeAnim(preset, frames) : null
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
    name: 'text_add',
    title: 'Добавить текст',
    description: 'Новый текстовый слой поверх остальных. text (\\n — строка), start и duration в секундах (по умолчанию от плейхеда, 3 с), position [x, y] px кадра (по умолчанию по центру по X, на 30% высоты), fontSize px, color «#rrggbb», fontFamily (catalog fonts), fontWeight, uppercase (по умолчанию true — прописными, как в редакторе). Вернёт сводку слоя с id и box — рамкой текста: проверь, что ширина влезает в кадр и в подложку.',
    params: obj({
      text: { type: 'string', description: 'текст' },
      start: S.time, duration: { type: 'number', minimum: 0.04, description: 'секунды' },
      position: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3, description: '[x, y] px кадра' },
      fontSize: { type: 'number', minimum: 1, maximum: 4000 }, color: { type: 'string', description: '#rrggbb' },
      fontFamily: { type: 'string', enum: FONTS.map((f) => f.family) }, fontWeight: { type: 'integer', minimum: 100, maximum: 900 },
      uppercase: { type: 'boolean' }, align: { type: 'string', enum: ['left', 'center', 'right'] },
    }, ['text']),
    edits: true,
    run: (a) => {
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
    name: 'effect_add',
    title: 'Добавить эффект',
    description: 'Эффект на слой: картинки (catalog effects: размытие, свечение, стекло, глитч, тень, цветокоррекция…) или звука — у видео и звука (catalog sound_effects: реверберация, эхо, эквалайзер, робот, телефон…; типы a-*). values — свои значения параметров { key: число }. Эффект на весь кадр — на корректирующий слой. Вернёт { effectId, params: [path…] } — пути параметров для clip_set и clip_keys.',
    params: obj({ clipId: S.id, type: { type: 'string', description: 'тип эффекта из catalog effects или sound_effects' }, values: { type: 'object', additionalProperties: { type: 'number' }, description: '{ ключ параметра: число }' } }, ['clipId', 'type']),
    edits: true,
    run: ({ clipId, type, values }) => {
      const c = editable(clipOr(clipId))
      const d = fxInfo(type as string) ?? fail(`Нет эффекта «${String(type)}». Картинка: ${EFFECTS.filter((x) => x.category !== 'Фон').map((x) => x.type).join(', ')}. Звук: ${AUDIO_FX.map((x) => x.type).join(', ')}`)
      if (d.audio && c.kind !== 'video' && c.kind !== 'audio') fail(`«${d.name}» — звуковой эффект: только у видео и звука`)
      if (!d.audio && c.kind === 'audio') fail(`«${d.name}» — эффект картинки, а у звука её нет. Звуковые эффекты — catalog sound_effects`)
      const vals = (values ?? {}) as Record<string, number>
      for (const k of Object.keys(vals)) if (!d.params.some((p) => p.key === k)) fail(`У «${d.name}» нет параметра «${k}». Есть: ${d.params.map((p) => p.key).join(', ')}`)
      let fx: string | null = null
      batchHistory(() => (fx = addEffect(c.id, type as string, vals)))
      if (!fx) return fail(`«${d.name}» нельзя на слой вида ${c.kind}`)
      return { clipId: c.id, effectId: fx, params: Object.keys(clipOr(c.id).props).filter((p) => p.includes(`:${fx}.`)) }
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
    description: 'Библиотека звуков редактора (свисты-переходы, удары, клики, уведомления, интро, музыка, атмосфера, мемы…). Без category — категории с числом звуков. С category — звуки: { id, name, duration (с), shape } — shape по волне: hit (резкий удар и спад — склейка, акцент), rise (нарастание к концу — перед переходом, раскрытием), swell (нарастает и спадает — пролёт, свист через склейку: середину ставь на склейку), steady (ровный — фон, музыка), pulses (несколько ударов), fade (затухает от начала). Названия служебные («Удар 12»): выбирай по категории, длине и shape. Фильтры: shape, minDuration, maxDuration; limit (40), offset. Добавить — sound_add.',
    params: obj({
      category: { type: 'string', description: 'id категории из списка категорий' },
      shape: { type: 'string', enum: ['hit', 'rise', 'swell', 'steady', 'pulses', 'fade'] },
      minDuration: { type: 'number', minimum: 0 }, maxDuration: { type: 'number', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 200 }, offset: { type: 'integer', minimum: 0 },
    }),
    edits: false,
    run: async ({ category, shape, minDuration, maxDuration, limit, offset }): Promise<Json> => {
      const all = await loadSfx().catch(() => fail('Библиотека звуков не загрузилась: её нет в этой копии редактора (public/library)'))
      const names = await loadSfxCategories()
      if (category === undefined) {
        const count = new Map<string, number>()
        for (const e of all) count.set(e.cat, (count.get(e.cat) ?? 0) + 1)
        return { categories: [...count].map(([id, n]) => ({ id, name: names[id] ?? id, count: n })) }
      }
      if (!all.some((e) => e.cat === category)) fail(`Нет категории «${String(category)}». Есть: ${[...new Set(all.map((e) => e.cat))].join(', ')}`)
      const list = all.filter((e) => e.cat === category && (minDuration === undefined || e.dur >= (minDuration as number)) && (maxDuration === undefined || e.dur <= (maxDuration as number)))
        .map((e) => ({ id: e.id, name: e.name, duration: r3(e.dur), shape: soundShape(e) }))
        .filter((e) => !shape || e.shape === shape)
      const from = (offset as number) ?? 0
      return { category: category as string, total: list.length, sounds: list.slice(from, from + ((limit as number) ?? 40)) }
    },
  },
  {
    name: 'sound_add',
    title: 'Добавить звук',
    description: 'Поставить звук из библиотеки (id из sound_list) на свободную звуковую дорожку с момента start (с таймлайна; удар лучше ставить чуть раньше склейки или появления, на 1–2 кадра). volume — громкость (1 = 100%, музыке под речь — 0.15–0.3), duration — обрезать до N с (музыка на длину ролика), fadeIn/fadeOut — плавное появление и затухание, с. Вернёт сводку слоя.',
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
- Координаты — пиксели кадра от левого верхнего угла, Y вниз; position — центр слоя (точнее, его опорная точка), z — глубина (больше — дальше). Масштаб 1 = 100%. Поворот в градусах, z — в плоскости кадра. Доли (непрозрачность и т. п.) — 0…1. Цвет — «#rrggbb».

КАК РАБОТАТЬ
1. project_info — что есть. clip_get / clip_props — свойства слоя и что можно менять.
2. Правь командами; каждая правка — один шаг отмены (history_undo).
3. После заметной правки смотри результат: frame_png в нужный момент.
4. Ошибка команды объясняет, как исправить вызов, — исправь и повтори.

ЧЕРНОВОЙ МОНТАЖ РЕЧИ
- transcript_get — слова со временем; «э/мм» — с sound: true. Вырезать по смыслу («убери вступление до слов „итак, начнём“») — cut_ranges с [[начало ролика, начало нужной фразы]].
- roughcut_plan — паузы, «э/эм/мм», дубли (фразу сказали дважды — первый раз вырезается), по желанию связки «ну/типа». Посмотри план, сними лишнее (on: false) и roughcut_apply.
- Края вырезов в roughcut_plan найдены по громкости и точнее времени слов из transcript_get: у распознавания конец слова, особенно в конце фразы, бывает позже настоящего на 0,1–0,4 с. Края плана не двигай «чтобы не задеть слово» — снимай только куски, которые не нужны по смыслу.
- cut_ranges и roughcut_apply по умолчанию режут все дорожки: музыка и титры остаются синхронны с речью. Стыки звука сглажены.
- clip_split, clip_trim, clip_delete (ripple — сомкнуть), clip_move — обычный монтаж.

МОУШН-ГРАФИКА
- text_add, shape_add (плашки, подложки, круги), background_add (фоны во весь кадр), effect_add (свечение, размытие, стекло, тень, глитч, цвет… список — catalog effects). Списки catalog и sound_list всегда полные и свежие — не угадывай имена, смотри их.
- clip_animate — готовые появления и исчезновения (fade, rise, slide, spring, blur, zoom-in; у текста — по буквам и словам: text-type, text-rise…), длительность в секундах.
- Цветные и трендовые анимации текста: неон, радуга, градиент, перелив, золото (text-neon, text-rainbow, text-gradient, text-flow, text-gold…), расшифровка знаков и глитч с RGB-сдвигом (text-decode, text-glitch, text-rgb…), перевороты и наклон букв (text-flip, text-cards, text-slant…). Цвет — только на время анимации, в конце буквы своего цвета; свои цвета — colors и colorMode в clip_animate. Им нужно 0,6–1,2 с.
- Пластичные появления (jelly, drop, zero-g, blob, taffy, wobble…) и 3D (jelly-flip, soft-door, portal…) мнут саму форму, как желе или вода в невесомости; им нужно 0,6–1,2 с. То же вручную — эффект «Желе» (jelly): само тянется и колышется, когда слой движется по ключам (Инерция, Упругость, Вязкость, Опора), плюс Сжатие, Изгиб, Закрутка и Волны с ключами.
- Эффект «Аура» (aura, раздел «Частицы»): от слоя идёт облако (дым, туман, энергия) и чёткие частицы. Источник — сдвинувшиеся пиксели: буквы в анимации текста, предметы в видео, полёт слоя ("От движения"), слабее — весь силуэт ("В покое"). mode 0 «Излучает», 1 «Уносит слой»: излучает так же, а слой уходит рваным горящим фронтом, исчезающее вспыхивает облаком (when: 0 распад в конце, 1 собирается в начале, 2 весь клип; order — откуда начинается; count — сколько кусков летит частицами, 60000 — все). Цвет: как у объекта, свой, градиент, два вперемешку, от объекта к цвету. Готовые виды: Аура, Дым, Энергия, Пыль, Пламя, Призрак, Искры, Распад в пыль, Собирается, Пепел. Эффект помнит прошлые кадры: после прыжка по таймлайну превью дорисовывает облако за секунду.
- clip_keys — своя анимация любого свойства по ключам: позиция, масштаб, поворот, непрозрачность, цвет, параметры эффектов (пути «fx:…» из effect_add). Плавности: ease, easeOut, outBack (с перелётом), outElastic, outBounce, linear, hold.
- clip_set — значение или один ключ; поля текста: text, fontFamily (catalog fonts), fontWeight, uppercase, align, textPath (arc — дуга, circle — по кругу, wave — волна, ring — кольцо в 3D; изгиб, радиус, вращение — свойства tp*).
- layout_arrange — разложить несколько слоёв рядом, столбцом или сеткой.
- Сводка слоя после правки содержит box (рамку на кадре под плейхедом) и outside: true, если слой вылез за кадр: уменьши fontSize или перенеси строку (\n).
- Хороший вкус: сдержанно, 1–2 шрифта, крупный читаемый текст (на 1080×1920 — 80–160 px), отступ от краёв ≥ 6% кадра, появления 0,3–0,6 с, плавность easeOut/outBack. Текст не закрывает лицо — смотри кадр.

ЗВУК
- sound_list — библиотека звуков по категориям (whooshes — свисты на переходах, impacts — удары, pops, clicks, notifications, success, intros, music, ambience, memes…), у каждого длина и shape (hit, rise, swell, steady, pulses, fade). sound_add — поставить в момент, с громкостью, обрезкой и затуханием.
- Звук под монтаж: свист (swell — серединой на склейку, rise — концом на событие) — на склейку или появление текста, удар (hit) — на смену кадра или акцент, щелчок/pop — на появление плашки; ставь на 1–2 кадра раньше события. Музыка под речь — громкость 0.15–0.3, обрезать по длине ролика, fadeOut 1–2 с. Не перегружай: 1 звук на событие.
- sound_look — «Готовые звуки» (catalog sound_looks): голос по телефону, в зале, робот, вступление и концовка музыки. effect_add с типами a-* — отдельные звуковые эффекты. clip_set volume / clip_keys volume — громкость и её изменение во времени (приглушить музыку под фразой).

ТОЛЬКО В ИНТЕРФЕЙСЕ (скажи пользователю, где нажать)
- Импорт своих файлов (пользователь перетаскивает видео и музыку; звуки библиотеки — sound_add), экспорт ролика.
- Вырезание объекта из видео, трекинг точки и «Следовать за», стабилизация (эффект stabilize можно добавить, анализ идёт сам), субтитры со стилями (окно «Субтитры»), карусели, счётчик, 3D-модели, кривые пером, маски, текст по своей линии.`)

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
  let out = JSON.parse(JSON.stringify((await c!.run(args)) ?? null)) as Json
  if (c!.edits) out = await refreshSummaries(out)
  return out
}
