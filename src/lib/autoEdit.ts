/// Черновой монтаж: паузы в звуке слоя → план вырезов → применение со сглаживанием стыков.
/// План и применение раздельно: план — простые данные (отрезки таймлайна), им же воспользуется MCP.
import { useEditor } from '../store/editor'
import { compoundParts, isCompound } from './compound'
import { cutSpan, finishCuts, joinPair } from './cuts'
import { batchHistory } from './history'
import { playback } from './playback'
import { clipEnd, hasSound, hasSource, srcEnd } from './project'
import { LEVEL_STEP, soundLevels, VAD_STEP, type SoundLevels, type SpeechProgress } from './speech'
import { afterCuts } from './skips'
import { EPS } from './tracks'
import type { Clip, SourceClip } from './types'
import type { SpeechPart } from '../workers/speech.worker'

export type PauseMode = 'speech' | 'loud'

export interface PauseOptions {
  /** Паузы длиннее, с */
  min: number
  /** Сколько оставить от паузы, с: она укорачивается до этого, а не вырезается в ноль */
  keep: number
  /** Ближе к речи не резать, с */
  pad: number
  /** Речь — детектор речи и громкость; громкость — без сети, для материала без голоса */
  mode: PauseMode
}

export const PAUSE_DEFAULTS: PauseOptions = { min: 0.5, keep: 0.15, pad: 0.05, mode: 'speech' }
/** Сглаживание звука на каждом стыке, с */
export const JOIN_FADE = 0.01

/** pause — пауза, filler — «э», «мм» и связки, retake — неудачный дубль, manual — вычеркнуто в тексте */
export type CutKind = 'pause' | 'filler' | 'retake' | 'manual'

export interface EditCut {
  /** Отрезок таймлайна [a, b), с, по границам кадров */
  a: number
  b: number
  kind: CutKind
  /** Снятая пауза остаётся в плане, но не вырезается */
  on: boolean
  /** Вырезаемые слова (кроме пауз) */
  text?: string
  /** Длина самой паузы, с (у пауз) */
  pause?: number
}

export interface EditPlan {
  clipId: string
  cuts: EditCut[]
}

export interface ApplyOptions {
  /** Резать на всех дорожках, чтобы музыка и титры не разъехались с речью; иначе — только дорожка слоя */
  allTracks: boolean
  /** Сглаживание стыка, с */
  join?: number
}

const st = () => useEditor.getState()

// ---------------- тишина ----------------

/** Ниже этого — цифровой ноль: в оценку фона не идёт, иначе тишина склейки выдаёт порог ниже шума комнаты. */
const DIGITAL = -90

function percentile(sorted: Float32Array, q: number) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] : DIGITAL
}

/**
 * Тихие места по громкости: [a, b) с от начала звука. Грубо — порог над фоном записи; край — по дну самой паузы
 * (+8 дБ, но не ниже чем на 50 дБ под речью): тихий хвост слова громче дна паузы, и порог по всему файлу его бы съел.
 */
function quietRuns(e: Float32Array, step: number): [number, number][] {
  const loud = e.filter((v) => v > DIGITAL).sort()
  const floor = percentile(loud, 0.05)
  const level = percentile(loud, 0.9)
  // Без шума (тон и цифровая тишина) фон — сам звук: порог всё равно ниже звука на 20 дБ
  const thr = Math.min(floor + Math.max(8, 0.25 * (level - floor)), level - 20)
  const out: [number, number][] = []
  const minRun = Math.round(0.08 / step)
  let s = -1
  for (let k = 0; k <= e.length; k++) {
    if (k < e.length && e[k] < thr) {
      if (s < 0) s = k
      continue
    }
    if (s >= 0 && k - s >= minRun) {
      let m = Infinity
      for (let i = s; i < k; i++) m = Math.min(m, e[i])
      // На 50 дБ ниже речи — уже тишина, даже если дно паузы — цифровой ноль
      const edge = Math.max(m + 8, level - 50)
      let i = s
      while (i < k && e[i] >= edge) i++
      let j = k
      while (j > i && e[j - 1] >= edge) j--
      if (j > i) out.push([i * step, j * step])
    }
    s = -1
  }
  return out
}

/**
 * Где детектор не слышит речи (вероятность < 0,35 после подъёма ≥ 0,5): дыхание, шум, музыка без голоса.
 * Начало сдвинуто на 30 мс позже, конец на 100 мс раньше: детектор узнаёт начало слова на окно-два позже звука.
 */
function vadGaps(p: Float32Array, total: number): [number, number][] {
  const out: [number, number][] = []
  let speech = false
  let s = 0
  for (let i = 0; i <= p.length; i++) {
    const v = i < p.length ? p[i] : 1
    if (speech && v < 0.35) {
      speech = false
      s = i * VAD_STEP
    } else if (!speech && v >= 0.5) {
      speech = true
      const a = s ? s + 0.03 : 0
      const b = i < p.length ? i * VAD_STEP - 0.1 : total
      if (b - a >= 0.1) out.push([a, b])
    }
  }
  return out
}

function merge(list: [number, number][]) {
  const out: [number, number][] = []
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** Паузы звука: [a, b) с от начала куска. В режиме «Речь» — ещё и где голоса нет, хоть звук и есть. */
export function findSilences(lv: SoundLevels, mode: PauseMode): [number, number][] {
  const total = lv.energy.length * LEVEL_STEP
  const runs = quietRuns(lv.energy, LEVEL_STEP)
  if (mode === 'loud' || !lv.probs) return runs
  return merge([...runs, ...vadGaps(lv.probs, total)]).map(([a, b]) => [Math.max(0, a), Math.min(total, b)])
}

// ---------------- план ----------------

/** Средняя громкость около момента t (±10 мс): по ней выбирается тихое место стыка. */
function levelAt(e: Float32Array, t: number) {
  const k = Math.round(t / LEVEL_STEP)
  let s = 0
  let n = 0
  for (let i = Math.max(0, k - 2); i <= Math.min(e.length - 1, k + 2); i++, n++) s += e[i]
  return n ? s / n : DIGITAL
}

/**
 * Вырезы по паузам слоя. Пауза длиннее min укорачивается до keep (не ближе pad к речи с каждой стороны);
 * пауза в начале и в конце слоя — от края слоя, у речи половина. Края — по кадрам таймлайна; окно выреза сдвигается к самому
 * тихому месту, пока края не подходят к речи ближе pad.
 */
export function pauseCuts(c: Pick<SourceClip, 'start' | 'duration'>, lv: SoundLevels, opts: PauseOptions, fps: number): EditCut[] {
  const total = Math.min(c.duration, lv.energy.length * LEVEL_STEP)
  const frame = 1 / fps
  const side = Math.max(opts.pad, opts.keep / 2)
  const out: EditCut[] = []
  for (const [s, e] of findSilences(lv, opts.mode)) {
    // Край тишины найден с точностью до шага громкости: настоящая пауза в среднем на шаг длиннее найденной
    if (e - s + LEVEL_STEP <= opts.min) continue
    const lead = s <= LEVEL_STEP
    const tail = e >= total - LEVEL_STEP
    if (lead && tail) continue
    const T = (t: number) => c.start + t
    // Пауза в начале или в конце слоя: вырез от края слоя до речи, у речи остаётся половина «оставлять»
    if (lead || tail) {
      const A = lead ? c.start : Math.ceil(T(s + side) * fps - 1e-6) / fps
      const B = tail ? c.start + c.duration : Math.floor(T(e - side) * fps + 1e-6) / fps
      if (B - A > frame - 1e-6) out.push({ a: A, b: B, kind: 'pause', on: true, pause: e - s })
      continue
    }
    // Сколько вырезать и где может стоять вырез, с от начала слоя
    const lo = s + opts.pad
    const hi = e - opts.pad
    const len = e - s - 2 * side
    const frames = Math.round(len * fps)
    if (frames < 1) continue
    const L = frames * frame
    // Начало выреза — на кадр таймлайна; по умолчанию поровну с двух сторон
    const snap = (t: number) => Math.round(T(t) * fps) / fps - c.start
    let a = snap(s + side + (len - L) / 2)
    if (a < lo - 1e-6) a += frame
    if (a + L > hi + 1e-6) a -= frame
    if (a < lo - 1e-6 || a + L > hi + 1e-6) continue
    // Тихое место: если громче чем на 1 дБ лучше — сдвинуть окно на целые кадры, не подходя к речи ближе pad
    const at = a
    const cost = (x: number) => levelAt(lv.energy, x) + levelAt(lv.energy, x + L)
    let best = at
    for (let x = Math.ceil((lo - at) / frame - 1e-6) * frame + at; x + L <= hi + 1e-6; x += frame) {
      if (cost(x) < cost(best) - 1 || (Math.abs(cost(x) - cost(best)) <= 1 && Math.abs(x - at) < Math.abs(best - at))) best = x
    }
    const A = Math.round(T(best) * fps) / fps
    out.push({ a: A, b: A + L, kind: 'pause', on: true, pause: e - s })
  }
  return out
}

/** Сколько вырежет план, с, и сколько кусков. Пересёкшиеся куски (пауза рядом с вычеркнутым словом) — без двойного счёта. */
export function planTotal(cuts: EditCut[]) {
  const on = cuts.filter((k) => k.on)
  return { count: on.length, seconds: mergeCuts(on, st().project.fps || 30).reduce((s, k) => s + k.b - k.a, 0) }
}

/** Куски без наложений: пересёкшиеся и сомкнутые — одним, по возрастанию. Зазор в кадр (fps) тоже смыкается: обрывок звука в кадр — не речь. */
export function mergeCuts(cuts: { a: number; b: number }[], fps = Infinity): { a: number; b: number }[] {
  const out: { a: number; b: number }[] = []
  for (const k of [...cuts].sort((x, y) => x.a - y.a)) {
    const last = out[out.length - 1]
    if (last && k.a <= last.b + 1 / fps + 1e-6) last.b = Math.max(last.b, k.b)
    else out.push({ a: k.a, b: k.b })
  }
  return out
}

// ---------------- анализ ----------------

const cache = new Map<string, SoundLevels>()
/** Другой проект — другой звук под теми же id */
export const clearLevelCache = () => cache.clear()

/**
 * Звук, в котором ищут паузы и слова: видео или звук со звуком, либо составной клип — звук его частей подряд.
 * start, duration — место на таймлайне; pieces — слои со звуком внутри (у обычного слоя — он сам).
 */
export interface SoundSpan {
  id: string
  start: number
  duration: number
  track: string
  pieces: SourceClip[]
}

/** Где искать паузы и речь: видео или звук со звуком, составной клип — если в нём есть звук. */
export function pauseSource(id: string): SoundSpan | null {
  const { clips, assets } = st()
  const c = clips.find((x) => x.id === id)
  if (!c) return null
  if (isCompound(c)) {
    const pieces = compoundParts(clips, c).filter((p) => (p.kind === 'video' || p.kind === 'audio') && hasSound(p, assets))
    return pieces.length ? { id: c.id, start: c.start, duration: c.duration, track: c.track, pieces } : null
  }
  return (c.kind === 'video' || c.kind === 'audio') && hasSound(c, assets) ? { id: c.id, start: c.start, duration: c.duration, track: c.track, pieces: [c] } : null
}

/** Куски файлов звука со сдвигом от начала: что слушают громкость и распознавание. */
export function spanParts(c: SoundSpan): SpeechPart[] {
  return c.pieces.map((p) => {
    const a = st().assets[p.assetId]
    if (!a || (a.kind !== 'video' && a.kind !== 'audio')) throw new Error('Файл звука не найден')
    return { file: a.file, from: p.srcIn, to: srcEnd(p), offset: p.start - c.start, speed: p.speed }
  })
}

/** Ключ звука: те же куски тех же файлов на тех же местах — тот же анализ. */
export const spanKey = (c: SoundSpan) => c.pieces.map((p) => `${p.assetId}|${p.srcIn}|${p.duration}|${p.speed}|${(p.start - c.start).toFixed(4)}`).join(';')

/** Громкость и речь звука (на обрезке слоя или по частям составного клипа). С сетью — годится и для «По громкости». null — отменено. */
export async function analyzeClip(c: SoundSpan, vad: boolean, progress: (p: SpeechProgress) => void = () => {}): Promise<SoundLevels | null> {
  const parts = spanParts(c)
  const key = (v: boolean) => `${spanKey(c)}|${v}`
  const hit = cache.get(key(true)) ?? (vad ? undefined : cache.get(key(false)))
  if (hit) return hit
  const lv = await soundLevels(parts, vad, progress)
  if (lv) cache.set(key(vad), lv)
  return lv
}

/** План пауз слоя: анализ (из кэша, если уже был) и вырезы. Для команд и MCP. */
export async function planPauses(clipId: string, options: Partial<PauseOptions> = {}): Promise<EditPlan | null> {
  const c = pauseSource(clipId)
  if (!c) return null
  const opts = { ...PAUSE_DEFAULTS, ...options }
  const lv = await analyzeClip(c, opts.mode === 'speech')
  return lv && { clipId, cuts: pauseCuts(c, lv, opts, st().project.fps || 30) }
}

// ---------------- применение ----------------

/** На каких дорожках режет план: все (null) или только строка слоя. */
export const planTracks = (plan: EditPlan, allTracks: boolean): Set<string> | null => {
  const c = st().clips.find((x) => x.id === plan.clipId)
  return allTracks || !c ? null : new Set([c.track])
}

/**
 * Вырезать включённые куски плана со сдвигом. Справа налево: левые куски от этого не сдвигаются.
 * На каждом стыке звука — затухание и появление по join: щелчков нет. Один шаг отмены.
 */
export function applyEditPlan(plan: EditPlan, options: ApplyOptions): { count: number; seconds: number } {
  const on = plan.cuts.filter((k) => k.on && k.b - k.a > EPS)
  if (!on.length) return { count: 0, seconds: 0 }
  const total = planTotal(on)
  const cuts = mergeCuts(on, st().project.fps || 30).reverse()
  const tracks = planTracks(plan, options.allTracks)
  const join = options.join ?? JOIN_FADE
  const time = st().time
  const touched = new Set<string>()
  // Составной клип остаётся одним блоком: вырез режет его на части, их потом соединяем обратно
  const compounds = new Set(st().clips.filter(isCompound).map((c) => c.id))
  batchHistory(() => {
    for (const k of cuts) {
      const before = new Map(st().clips.filter(hasSource).map((c) => [c.id, [c.start, clipEnd(c)]] as const))
      const r = cutSpan(k.a, k.b, tracks, true)
      for (const id of r.touched) touched.add(id)
      // Новые края звука у стыка: левая часть кончается на a, правая (сдвинутая) начинается на a
      useEditor.setState((s) => ({
        clips: s.clips.map((c): Clip => {
          if (!hasSource(c)) return c
          const was = before.get(c.id)
          const left = Math.abs(clipEnd(c) - k.a) < EPS && (!was || was[1] > k.a + EPS)
          const right = Math.abs(c.start - k.a) < EPS && (!was || was[0] < k.b - EPS)
          return left || right ? { ...c, ...(left ? { fadeOut: join } : {}), ...(right ? { fadeIn: join } : {}) } : c
        }),
      }))
    }
    rejoinCompounds(compounds)
    finishCuts(touched)
  })
  playback.seek(afterCuts([...cuts].reverse(), time) + 1e-4)
  return total
}

/** Составные клипы, разрезанные планом, — снова одним блоком: правая часть (новый id) прирастает к левой. */
function rejoinCompounds(before: Set<string>) {
  for (;;) {
    const clips = st().clips
    const right = clips.find((c) => isCompound(c) && !before.has(c.id) && clips.some((l) => isCompound(l) && l.track === c.track && l.parent === c.parent && Math.abs(clipEnd(l) - c.start) < EPS))
    const left = right && clips.find((l) => isCompound(l) && l.track === right.track && l.parent === right.parent && Math.abs(clipEnd(l) - right.start) < EPS)
    if (!right || !left || !joinPair(left.id, right.id)) return
  }
}
