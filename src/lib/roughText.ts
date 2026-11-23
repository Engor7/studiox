/// Монтаж по тексту: слова речи слоя → звуки раздумья, связки, дубли и вырезы слов по тихим местам.
/// Без React и стора: этим пользуются окно «Черновой монтаж» и команды MCP. Время — секунды от начала слоя.
import { HESITATIONS, LINKS, plainWord } from './fillers'
import { LEVEL_STEP, VAD_STEP, type SoundLevels } from './speech'

export interface RoughWord {
  text: string
  t0: number
  t1: number
  /** Звук голоса без слова («э», «мм»): распознавание их не пишет, находит громкость */
  sound?: boolean
}

export type FillerKind = 'sound' | 'word' | 'link'
export interface FillerFind {
  /** Номера слов: связка «как бы» — два */
  w: number[]
  kind: FillerKind
}

/** Дубль: слова [w0, w1) — неудачный раз, с w1 фразу сказали заново */
export interface RetakeFind {
  w0: number
  w1: number
}

const DIGITAL = -90

function percentile(sorted: Float32Array, q: number) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] : DIGITAL
}

/** Фон записи и уровень речи, дБ: по ним порог тишины (как в autoEdit.quietRuns). */
export function loudness(e: Float32Array) {
  const loud = e.filter((v) => v > DIGITAL).sort()
  const floor = percentile(loud, 0.05)
  const level = percentile(loud, 0.9)
  return { floor, level, thr: Math.min(floor + Math.max(8, 0.25 * (level - floor)), level - 20) }
}

const meanProb = (p: Float32Array, a: number, b: number) => {
  let s = 0
  let n = 0
  for (let i = Math.floor(a / VAD_STEP); i < Math.min(p.length, Math.ceil(b / VAD_STEP)); i++, n++) s += p[i]
  return n ? s / n : 0
}

/** Тишина отделяет звук раздумья от слов, с: смычка согласного внутри слова короче */
const SEPARATE = 0.1

/**
 * Звуки голоса между словами, которым распознавание не дало слова: «э», «эм», «мм». Звук отделён тишиной не короче
 * SEPARATE от обоих соседей, длится 0,12–1,5 с, это голос (детектор речи), а не дыхание и шум, и громкий, как речь.
 */
export function soundIslands(words: RoughWord[], lv: SoundLevels, total: number): RoughWord[] {
  if (!lv.probs) return []
  const e = lv.energy
  const { level, thr } = loudness(e)
  const gap = Math.round(SEPARATE / LEVEL_STEP)
  const out: RoughWord[] = []
  const edges = [0, ...words.flatMap((w) => [w.t0, w.t1]), total]
  for (let g = 0; g + 1 < edges.length; g += 2) {
    const ka = Math.ceil(edges[g] / LEVEL_STEP)
    const kb = Math.min(e.length, Math.floor(edges[g + 1] / LEVEL_STEP))
    if ((kb - ka) * LEVEL_STEP < 0.12 + 2 * SEPARATE) continue
    // Звучащие куски окна; разрыв короче 60 мс — тот же звук («э-эм»)
    const runs: [number, number][] = []
    for (let k = ka; k < kb; k++) {
      if (e[k] < thr) continue
      const last = runs[runs.length - 1]
      if (last && k - last[1] <= 12) last[1] = k + 1
      else runs.push([k, k + 1])
    }
    for (const [s, f] of runs) {
      if (s - ka < gap || kb - f < gap) continue
      const t0 = s * LEVEL_STEP
      const t1 = f * LEVEL_STEP
      if (t1 - t0 < 0.12 || t1 - t0 > 1.5) continue
      let peak = DIGITAL
      for (let k = s; k < f; k++) peak = Math.max(peak, e[k])
      if (peak < level - 25 || meanProb(lv.probs, t0, t1) < 0.5) continue
      out.push({ text: 'э…', t0, t1, sound: true })
    }
  }
  return out
}

/** Слова речи и найденные звуки раздумья — одним списком по времени. */
export function withSounds(words: RoughWord[], lv: SoundLevels | null, total: number): RoughWord[] {
  const real = words.filter((w) => !w.sound)
  if (!lv) return real
  return [...real, ...soundIslands(real, lv, total)].sort((a, b) => a.t0 - b.t0)
}

const gapBefore = (words: RoughWord[], i: number) => (i > 0 ? words[i].t0 - words[i - 1].t1 : Infinity)
const gapAfter = (words: RoughWord[], i: number) => (i + 1 < words.length ? words[i + 1].t0 - words[i].t1 : Infinity)

/**
 * Паразиты: звуки без слов, записанные словами «э», «мм» и (если links) связки. Связка — только с паузой рядом
 * (≥ 0,15 с хотя бы с одной стороны): «это ну очень» внутри фразы не трогается. Записанный «э» — с паузой ≥ 0,08 с.
 */
export function findFillers(words: RoughWord[], links: boolean): FillerFind[] {
  const out: FillerFind[] = []
  const plain = words.map((w) => (w.sound ? '' : plainWord(w.text)))
  const linkWords = LINKS.map((l) => l.split(' '))
  for (let i = 0; i < words.length; i++) {
    if (words[i].sound) {
      out.push({ w: [i], kind: 'sound' })
      continue
    }
    if (HESITATIONS.has(plain[i]) && (gapBefore(words, i) >= 0.08 || gapAfter(words, i) >= 0.08)) {
      out.push({ w: [i], kind: 'word' })
      continue
    }
    if (!links) continue
    const m = linkWords.find((l) => l.every((x, k) => plain[i + k] === x))
    if (!m) continue
    const j = i + m.length - 1
    // Внутри связки из двух слов — без паузы: «как [пауза] бы» — уже не связка
    if (j > i && words[j].t0 - words[i].t1 > 0.15) continue
    if (gapBefore(words, i) >= 0.15 || gapAfter(words, j) >= 0.15) out.push({ w: m.map((_, k) => i + k), kind: 'link' })
    i = j
  }
  return out
}

/**
 * Дубли: одну фразу сказали два раза подряд. Совпадение не короче 4 слов, замен — не больше одной на 5, второй раз
 * начинается не дальше 3 слов после конца первого и в пределах 20 с. Звуки раздумья при сравнении пропускаются.
 * Осторожно: лучше не найти, чем вырезать нужное.
 */
export function findRetakes(words: RoughWord[]): RetakeFind[] {
  const idx = words.flatMap((w, i) => (w.sound || HESITATIONS.has(plainWord(w.text)) ? [] : [i]))
  const p = idx.map((i) => plainWord(words[i].text))
  const out: RetakeFind[] = []
  let i = 0
  while (i < idx.length) {
    let found = -1
    for (let j = i + 4; j < idx.length && words[idx[j]].t0 - words[idx[i]].t0 <= 20; j++) {
      // Сколько слов совпало с i и с j; первый раз кончается до начала второго
      let len = 0
      let subs = 0
      let exact = 0
      for (let k = 0; i + k < j && j + k < idx.length; k++) {
        if (p[i + k] === p[j + k]) {
          exact++
          len = k + 1
          continue
        }
        if (subs + 1 > Math.floor((k + 1) / 5)) break
        subs++
      }
      if (exact < 4 || len < 4 || p[i] !== p[j] || j - (i + len) > 3) continue
      // Замен на совпавшей длине не больше одной на 5
      let s = 0
      for (let k = 0; k < len; k++) if (p[i + k] !== p[j + k]) s++
      if (s > Math.floor(len / 5)) continue
      found = j
      break
    }
    if (found < 0) {
      i++
      continue
    }
    out.push({ w0: idx[i], w1: idx[found] })
    i = found
  }
  return out
}

/** Средний уровень около t (±10 мс) */
function levelAt(e: Float32Array, t: number) {
  const k = Math.round(t / LEVEL_STEP)
  let s = 0
  let n = 0
  for (let i = Math.max(0, k - 2); i <= Math.min(e.length - 1, k + 2); i++, n++) s += e[i]
  return n ? s / n : DIGITAL
}

/**
 * Тишина между словами L и R (от начала слоя, с). Порог — от фона записи: смычка согласного внутри слова бывает тише
 * фона и не должна сойти за паузу. Берётся самый длинный тихий кусок между границами распознавания и продолжается
 * за них, пока тихо: конец фразы распознавание тянет в паузу, а тихий хвост — уже пауза. Дальше середины соседних слов
 * не уходит.
 */
export function quietBetween(e: Float32Array, L: RoughWord | null, R: RoughWord | null, l: number, r: number): [number, number] {
  let lo = l
  let hi = r
  if (hi - lo < 0.02) {
    const m = (lo + hi) / 2
    lo = m - 0.03
    hi = m + 0.03
  }
  const ka = Math.max(0, Math.floor(lo / LEVEL_STEP))
  const kb = Math.min(e.length - 1, Math.ceil(hi / LEVEL_STEP))
  if (kb <= ka) return [lo, hi]
  let min = Infinity
  for (let k = ka; k <= kb; k++) min = Math.min(min, e[k])
  const { floor, level } = loudness(e)
  const thr = Math.max(min + 8, floor + 6, level - 50)
  let best: [number, number] | null = null
  for (let k = ka; k <= kb; k++) {
    if (e[k] > thr) continue
    let f = k
    while (f < kb && e[f + 1] <= thr) f++
    if (!best || f - k > best[1] - best[0]) best = [k, f]
    k = f
  }
  if (!best) return [lo, hi]
  const left = L ? Math.ceil((L.t0 + L.t1) / 2 / LEVEL_STEP) : 0
  const right = R ? Math.floor((R.t0 + R.t1) / 2 / LEVEL_STEP) : e.length - 1
  let [s, f] = best
  if (s === ka) while (s > left && e[s - 1] <= thr) s--
  if (f === kb) while (f < right && e[f + 1] <= thr) f++
  return [s * LEVEL_STEP, (f + 1) * LEVEL_STEP]
}

/**
 * Вырез слов i..j включительно: от тихого места перед i до тихого места после j, хвосты соседей не задеты.
 * На стыке остаётся одна пауза — бо́льшая из двух: оба края у начала следующего звука («поздние») или оба у конца
 * предыдущего («ранние»). Для дубля это ровно «от начала первого раза до начала второго». Края — на кадры таймлайна:
 * start — начало слоя на таймлайне. Вернёт отрезок от начала слоя, с.
 */
export function wordCut(words: RoughWord[], i: number, j: number, lv: SoundLevels, total: number, start: number, fps: number): { a: number; b: number } {
  const e = lv.energy
  const L = words[i - 1]
  const R = words[j + 1]
  const g1 = L ? quietBetween(e, L, words[i], L.t1, words[i].t0) : null
  const g2 = R ? quietBetween(e, words[j], R, words[j].t1, R.t0) : null
  const late = !g2 || (!!g1 && g1[1] - g1[0] >= g2[1] - g2[0])
  const frame = 1 / fps
  const snap = (t: number, dir: 'down' | 'up', q: [number, number]) => {
    const f = (start + t) * fps
    const v = (dir === 'down' ? Math.floor(f + 1e-6) : Math.ceil(f - 1e-6)) / fps - start
    if (v >= q[0] - 1e-6 && v <= q[1] + 1e-6) return v
    // Тихое место уже кадра: ближайшая к самому тихому граница кадра
    const c = (q[0] + q[1]) / 2
    const lo = Math.floor((start + c) * fps) / fps - start
    const hi = lo + frame
    return levelAt(e, lo) <= levelAt(e, hi) ? lo : hi
  }
  const margin = (q: [number, number]) => Math.min(0.04, (q[1] - q[0]) / 3)
  // Поздний край — перед началом следующего звука, ранний — после конца предыдущего
  const edgeOf = (q: [number, number], isLate: boolean) => (isLate ? snap(q[1] - margin(q), 'down', q) : snap(q[0] + margin(q), 'up', q))
  const a = g1 ? edgeOf(g1, late) : Math.max(0, Math.ceil(start * fps - 1e-6) / fps - start)
  const b = g2 ? edgeOf(g2, late) : Math.floor((start + total) * fps + 1e-6) / fps - start
  return { a, b: Math.max(b, a + frame) }
}

/** Конец предложения */
export const sentenceEnd = (w: string) => /[.!?…]["»”')\]]*$/.test(w)

/** Абзацы для чтения: новый — после паузы ≥ 1,2 с или после точки с паузой ≥ 0,25 с (конец фразы распознавание тянет в паузу). Номера первых слов. */
export function paragraphStarts(words: RoughWord[]): number[] {
  const out = words.length ? [0] : []
  for (let i = 1; i < words.length; i++) {
    const g = words[i].t0 - words[i - 1].t1
    if (g >= 1.2 || (!words[i - 1].sound && sentenceEnd(words[i - 1].text) && g >= 0.25)) out.push(i)
  }
  return out
}
