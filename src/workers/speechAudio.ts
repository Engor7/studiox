/// Звук для распознавания: кусок файла с учётом обрезки, моно, 16 кГц; признаки GigaAM; начала слов по громкости.
/// Громкость и эффекты слоя не применяются: модель слушает исходник.
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny'

export const SR = 16000

/** Окно Ханна или фильтры мел, округлённые до bfloat16: так их считает GigaAM v3, признаки совпадают до бита. */
const bf16 = (x: number) => {
  const f = new Float32Array([x])
  const u = new Uint32Array(f.buffer)
  u[0] = (u[0] + 0x7fff + ((u[0] >>> 16) & 1)) & 0xffff0000
  return f[0]
}

/**
 * Передискретизация окном Кайзера: полоса до 0,475 новой частоты, ±16 нулей sinc на выходной частоте.
 * Простая линейная интерполяция заворачивает верх спектра в речь и портит распознавание шипящих.
 */
export function resample(x: Float32Array, from: number, to = SR): Float32Array {
  if (from === to) return x
  const ratio = from / to
  const cutoff = 0.475 * Math.min(1, to / from)
  const half = Math.ceil(16 / (2 * cutoff))
  const beta = 8.6
  const i0 = (v: number) => {
    let s = 1
    let t = 1
    for (let k = 1; k < 30; k++) {
      t *= (v / (2 * k)) ** 2
      s += t
    }
    return s
  }
  const norm = i0(beta)
  // Ядро таблицей с шагом 1/512 отсчёта: у 44,1 кГц сдвиг фазы у каждого выходного отсчёта свой
  const DIV = 512
  const table = new Float32Array(half * DIV + 2)
  for (let i = 0; i < table.length; i++) {
    const d = i / DIV
    const r = Math.min(1, d / half)
    const arg = 2 * cutoff * d
    table[i] = (i0(beta * Math.sqrt(1 - r * r)) / norm) * (arg === 0 ? 1 : Math.sin(Math.PI * arg) / (Math.PI * arg))
  }
  const kernel = (d: number) => {
    const p = Math.abs(d) * DIV
    const i = Math.floor(p)
    return i + 1 < table.length ? table[i] + (table[i + 1] - table[i]) * (p - i) : 0
  }
  const n = Math.floor(x.length / ratio)
  const out = new Float32Array(n)
  for (let j = 0; j < n; j++) {
    const c = j * ratio
    const a = Math.max(0, Math.ceil(c - half))
    const b = Math.min(x.length - 1, Math.floor(c + half))
    let acc = 0
    let wsum = 0
    for (let i = a; i <= b; i++) {
      const w = kernel(i - c)
      acc += x[i] * w
      wsum += w
    }
    out[j] = wsum ? acc / wsum : 0
  }
  return out
}

/** Кусок файла [from, to) с, моно 16 кГц. Длинный звук идёт окнами по 30 с, чтобы не держать его целиком на 48 кГц. */
export async function decodeSpeech(file: File, from: number, to: number, cancelled: () => boolean): Promise<Float32Array> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) return new Float32Array(Math.max(0, Math.round((to - from) * SR)))
    const out = new Float32Array(Math.max(0, Math.round((to - from) * SR)))
    const sink = new AudioSampleSink(track)
    const step = 30
    const margin = 0.05
    for (let a = from; a < to - 1e-6; a += step) {
      if (cancelled()) break
      const b = Math.min(to, a + step)
      const a0 = Math.max(0, a - margin)
      let rate = 0
      let buf = new Float32Array(0)
      let tmp = new Float32Array(0)
      for await (const s of sink.samples(a0, b + margin)) {
        rate ||= s.sampleRate
        if (!buf.length) buf = new Float32Array(Math.ceil((b + margin - a0) * rate) + 1)
        const n = s.numberOfFrames
        if (tmp.length < n) tmp = new Float32Array(n)
        const at = Math.round((s.timestamp - a0) * rate)
        for (let ch = 0; ch < s.numberOfChannels; ch++) {
          s.copyTo(tmp, { planeIndex: ch, format: 'f32-planar' })
          for (let i = 0; i < n; i++) {
            const k = at + i
            if (k >= 0 && k < buf.length) buf[k] += tmp[i] / s.numberOfChannels
          }
        }
        s.close()
      }
      if (!rate) continue
      const r = resample(buf, rate)
      const skip = Math.round((a - a0) * SR)
      const len = Math.round((b - a) * SR)
      out.set(r.subarray(skip, skip + Math.min(len, out.length - Math.round((a - from) * SR))), Math.round((a - from) * SR))
    }
    return out
  } finally {
    input.dispose()
  }
}

let gigaamTables: { win: Float32Array; fb: Float32Array; cos: Float32Array; sin: Float32Array } | null = null

/** Признаки GigaAM v3: |rfft(320)|², 64 мел HTK, логарифм; без центрирования, шаг 10 мс. Форма [64, T]. */
export function gigaamFeatures(x: Float32Array): { data: Float32Array; frames: number } {
  const N = 320
  const hop = 160
  const bins = N / 2 + 1
  const mels = 64
  if (!gigaamTables) {
    const win = new Float32Array(N)
    for (let i = 0; i < N; i++) win[i] = bf16(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
    const mel = (f: number) => 2595 * Math.log10(1 + f / 700)
    const imel = (m: number) => 700 * (10 ** (m / 2595) - 1)
    const pts = Array.from({ length: mels + 2 }, (_, i) => imel((mel(8000) * i) / (mels + 1)))
    const fb = new Float32Array(bins * mels)
    for (let k = 0; k < bins; k++) {
      const f = (8000 * k) / (bins - 1)
      for (let m = 0; m < mels; m++) {
        const down = (f - pts[m]) / (pts[m + 1] - pts[m])
        const up = (pts[m + 2] - f) / (pts[m + 2] - pts[m + 1])
        fb[k * mels + m] = bf16(Math.max(0, Math.min(down, up)))
      }
    }
    const cos = new Float32Array(bins * N)
    const sin = new Float32Array(bins * N)
    for (let k = 0; k < bins; k++) for (let i = 0; i < N; i++) {
      cos[k * N + i] = Math.cos((2 * Math.PI * k * i) / N)
      sin[k * N + i] = Math.sin((2 * Math.PI * k * i) / N)
    }
    gigaamTables = { win, fb, cos, sin }
  }
  const { win, fb, cos, sin } = gigaamTables
  const frames = Math.max(0, Math.floor((x.length - N) / hop) + 1)
  const data = new Float32Array(mels * frames)
  const frame = new Float32Array(N)
  const power = new Float64Array(bins)
  for (let t = 0; t < frames; t++) {
    for (let i = 0; i < N; i++) frame[i] = x[t * hop + i] * win[i]
    for (let k = 0; k < bins; k++) {
      let re = 0
      let im = 0
      const o = k * N
      for (let i = 0; i < N; i++) {
        re += frame[i] * cos[o + i]
        im -= frame[i] * sin[o + i]
      }
      power[k] = re * re + im * im
    }
    for (let m = 0; m < mels; m++) {
      let e = 0
      for (let k = 0; k < bins; k++) e += power[k] * fb[k * mels + m]
      data[m * frames + t] = Math.log(Math.min(1e9, Math.max(1e-9, e)))
    }
  }
  return { data, frames }
}

/** Громкость по 10 мс (или по ms), дБ. */
export function energyDb(x: Float32Array, ms = 10): Float32Array {
  const hop = Math.round((SR * ms) / 1000)
  const n = Math.floor(x.length / hop)
  const e = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    let s = 0
    for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i]
    e[f] = 10 * Math.log10(s / hop + 1e-10)
  }
  return e
}

/**
 * Модель ставит слово туда, где уверена в нём, — чуть позже начала звука. Если перед словом тихо (на 20 дБ тише,
 * чем само слово), начало — там, где громкость поднялась над тишиной на 6 дБ, не дальше 150 мс назад.
 * В слитной речи тишины перед словом нет, и время модели остаётся.
 */
export function onsetOf(e: Float32Array, t0: number): number {
  const f = Math.round(t0 * 100)
  const lo = Math.max(0, f - 15)
  if (f - lo < 3 || f >= e.length) return t0
  let floor = Infinity
  for (let i = lo; i < f; i++) floor = Math.min(floor, e[i])
  let peak = -Infinity
  for (let i = f; i < Math.min(e.length, f + 20); i++) peak = Math.max(peak, e[i])
  if (peak - floor < 20) return t0
  let k = f
  while (k > lo && e[k - 1] > floor + 6) k--
  return k / 100
}

let nemoTables: { win: Float32Array; fb: Float32Array } | null = null

/** Комплексное БПФ по месту, длина — степень двойки. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k)
      const wi = Math.sin(ang * k)
      const a = i + k
      const b = a + len / 2
      const xr = re[b] * wr - im[b] * wi
      const xi = re[b] * wi + im[b] * wr
      re[b] = re[a] - xr
      im[b] = im[a] - xi
      re[a] += xr
      im[a] += xi
    }
  }
}

/**
 * Признаки NeMo (Parakeet): предыскажение 0,97, окно Ханна 400 в БПФ 512 с центрированием нулями, шаг 10 мс,
 * 128 мел Slaney, log(x + 2⁻²⁴), нормировка каждой полосы по времени. Форма [128, T]; frames — значимых кадров.
 */
export function nemoFeatures(x: Float32Array): { data: Float32Array; total: number; frames: number } {
  const N = 512
  const W = 400
  const hop = 160
  const bins = N / 2 + 1
  const mels = 128
  if (!nemoTables) {
    const win = new Float32Array(N)
    for (let i = 0; i < W; i++) win[(N - W) / 2 + i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1))
    const toMel = (f: number) => (f >= 1000 ? 15 + Math.log(f / 1000) / (Math.log(6.4) / 27) : f / (200 / 3))
    const toHz = (m: number) => (m >= 15 ? 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)) : m * (200 / 3))
    const pts = Array.from({ length: mels + 2 }, (_, i) => toHz((toMel(8000) * i) / (mels + 1)))
    const fb = new Float32Array(bins * mels)
    for (let m = 0; m < mels; m++) {
      const enorm = 2 / (pts[m + 2] - pts[m])
      for (let k = 0; k < bins; k++) {
        const f = (8000 * k) / (bins - 1)
        const lo = (f - pts[m]) / (pts[m + 1] - pts[m])
        const up = (pts[m + 2] - f) / (pts[m + 2] - pts[m + 1])
        fb[k * mels + m] = Math.max(0, Math.min(lo, up)) * enorm
      }
    }
    nemoTables = { win, fb }
  }
  const { win, fb } = nemoTables
  const y = new Float32Array(x.length + N)
  for (let i = 0; i < x.length; i++) y[N / 2 + i] = x[i] - 0.97 * (i ? x[i - 1] : 0)
  const total = Math.floor(x.length / hop) + 1
  const frames = Math.floor(x.length / hop)
  const data = new Float32Array(mels * total)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let t = 0; t < total; t++) {
    for (let i = 0; i < N; i++) {
      re[i] = y[t * hop + i] * win[i]
      im[i] = 0
    }
    fft(re, im)
    for (let m = 0; m < mels; m++) {
      let e = 0
      for (let k = 0; k < bins; k++) e += (re[k] * re[k] + im[k] * im[k]) * fb[k * mels + m]
      data[m * total + t] = Math.log(e + 2 ** -24)
    }
  }
  for (let m = 0; m < mels; m++) {
    const row = data.subarray(m * total, m * total + total)
    let mean = 0
    for (let t = 0; t < frames; t++) mean += row[t]
    mean /= Math.max(1, frames)
    let v = 0
    for (let t = 0; t < frames; t++) v += (row[t] - mean) ** 2
    const sd = Math.sqrt(v / Math.max(1, frames - 1)) + 1e-5
    for (let t = 0; t < total; t++) row[t] = t < frames ? (row[t] - mean) / sd : 0
  }
  return { data, total, frames }
}

/**
 * Конец слова: модель ставит его через кадр после последней части, у коротких слов это раньше, чем звук затих.
 * Если после слова становится тихо, конец — там, где громкость упала до тишины (+6 дБ), не дальше limit и 0,6 с.
 */
export function offsetOf(e: Float32Array, t0: number, t1: number, limit: number): number {
  const f = Math.round(t1 * 100)
  const hi = Math.min(e.length, Math.round(Math.min(limit, t1 + 0.6) * 100))
  if (hi - f < 3 || f <= 0) return t1
  let floor = Infinity
  for (let i = f; i < hi; i++) floor = Math.min(floor, e[i])
  // Громкость самого слова — от его начала до 100 мс после конца по модели: у коротких слов звук идёт и после
  let peak = -Infinity
  let at = f
  for (let i = Math.max(0, Math.round(t0 * 100)); i < Math.min(hi, f + 10); i++) if (e[i] > peak) [peak, at] = [e[i], i]
  if (peak - floor < 20) return t1
  // Модель может поставить конец раньше самого звука слова: идём от его самого громкого места
  let k = Math.max(f, at)
  while (k < hi && e[k] > floor + 6) k++
  return k / 100
}
