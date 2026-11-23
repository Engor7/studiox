/// Нейросети субтитров: детектор речи Silero, GigaAM v3 (русский), Parakeet TDT v3 (английский) и выравниватель wav2vec2.
/// Большие кодировщики — на WebGPU; маленькие шаги поиска (предсказатель и объединитель трансдьюсера) — на CPU:
/// их зовут тысячи раз на минуту речи, а каждый вызов на GPU стоит дороже самого счёта.
import * as ort from 'onnxruntime-web/webgpu'
import { loadModelFile, hasWebGPU } from './fetchModel'
import { modelFile, type ModelPack } from '../lib/modelFiles'
import { gigaamFeatures, nemoFeatures, SR } from './speechAudio'

export type Progress = (loaded: number, total: number) => void

/** Слово из модели: время от начала куска, с. conf — средняя вероятность его частей. */
export interface RawWord {
  text: string
  t0: number
  t1: number
  conf: number
}

const text = async (pack: ModelPack, name: string, p: Progress) => new TextDecoder().decode(await loadModelFile(modelFile(pack, name), p))

async function session(pack: ModelPack, name: string, p: Progress, gpu: boolean) {
  const bytes = await loadModelFile(modelFile(pack, name), p)
  const useGpu = gpu && (await hasWebGPU())
  return ort.InferenceSession.create(bytes, { executionProviders: useGpu ? ['webgpu'] : ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 })
}

const f32 = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims)
const i64 = (v: number[]) => new ort.Tensor('int64', BigInt64Array.from(v.map(BigInt)), [v.length])

function softmaxAt(logits: Float32Array, from: number, len: number, k: number) {
  let max = -Infinity
  for (let i = 0; i < len; i++) max = Math.max(max, logits[from + i])
  let sum = 0
  for (let i = 0; i < len; i++) sum += Math.exp(logits[from + i] - max)
  return Math.exp(logits[from + k] - max) / sum
}

function argmax(a: Float32Array, from: number, len: number) {
  let best = 0
  for (let i = 1; i < len; i++) if (a[from + i] > a[from + best]) best = i
  return best
}

/** Части слов в слова: часть с ▁ начинает новое слово. Конец слова — начало следующей части или кадр после последней. */
function toWords(tokens: { s: string; t: number; p: number }[], frame: number, end: number): RawWord[] {
  type Acc = RawWord & { n: number; last: number; at: number[] }
  const out: Acc[] = []
  for (const tk of tokens) {
    const starts = tk.s.startsWith('▁')
    const s = tk.s.replace(/▁/g, '')
    if (starts || !out.length) {
      // Отдельный пробел: следующая часть начинает слово
      out.push({ text: s, t0: tk.t, t1: tk.t + frame, conf: s ? tk.p : 0, n: s ? 1 : 0, last: tk.t, at: [...s].map(() => tk.t) })
      continue
    }
    const w = out[out.length - 1]
    if (!w.text) w.t0 = tk.t
    w.text += s
    w.conf += tk.p
    w.n++
    w.last = tk.t
    w.at.push(...[...s].map(() => tk.t))
  }
  const words = out.filter((w) => w.text).flatMap(splitChain)
  return words.map((w, i) => ({ text: w.text, t0: w.t0, t1: Math.min(i + 1 < words.length ? words[i + 1].t0 : end, w.last + frame), conf: w.conf / Math.max(1, w.n) }))
}

/**
 * Пение «на-на-на…» модель пишет одним словом через дефис на десятки частей — фраза становится простынёй.
 * Цепочку длиннее трёх частей делим на слова по три, у каждого — время его первой буквы.
 */
function splitChain<W extends RawWord & { n: number; last: number; at: number[] }>(w: W): W[] {
  const parts = w.text.split('-')
  if (parts.length <= 3) return [w]
  const out: W[] = []
  let pos = 0
  for (let k = 0; k < parts.length; k += 3) {
    const text = parts.slice(k, k + 3).join('-') + (k + 3 < parts.length ? '-' : '')
    const len = parts.slice(k, k + 3).join('-').length + (k + 3 < parts.length ? 1 : 0)
    const at = w.at.slice(pos, pos + len)
    // Конец — по последней букве: дефис модель часто отдаёт уже следующему пропеву, и пауза между ними пропадала бы
    const core = at.slice(0, parts.slice(k, k + 3).join('-').length)
    out.push({ ...w, text, t0: at[0] ?? w.t0, last: core[core.length - 1] ?? w.last, at })
    pos += len
  }
  return out
}

// ---------------- детектор речи ----------------

export class Vad {
  private constructor(private s: ort.InferenceSession) {}
  static async load(p: Progress) {
    return new Vad(await session('speech-vad', 'model.onnx', p, false))
  }

  /** Вероятность речи на каждые 32 мс (512 отсчётов). Silero v5 смотрит ещё 64 отсчёта прошлого окна. */
  async probs(x: Float32Array, step?: (done: number, total: number) => boolean | void): Promise<Float32Array> {
    const n = Math.floor(x.length / 512)
    const out = new Float32Array(n)
    let state: ort.Tensor = f32(new Float32Array(2 * 128), [2, 1, 128])
    const sr = new ort.Tensor('int64', BigInt64Array.from([BigInt(SR)]), [])
    const buf = new Float32Array(576)
    for (let i = 0; i < n; i++) {
      buf.set(i ? x.subarray(i * 512 - 64, i * 512) : new Float32Array(64), 0)
      buf.set(x.subarray(i * 512, i * 512 + 512), 64)
      const r = await this.s.run({ input: f32(buf.slice(), [1, 576]), state, sr })
      out[i] = (r.output.data as Float32Array)[0]
      state = r.stateN as ort.Tensor
      // Длинная запись — ход и отмена каждые ~16 с звука
      if (step && i % 500 === 499 && step(i + 1, n) === false) break
    }
    return out
  }
}

/** Кусок речи [a, b) с; слова берутся только с началом в [lo, hi): после повтора с более ранним началом слово не задвоится. */
export interface Chunk {
  a: number
  b: number
  lo: number
  hi: number
}

/**
 * Куски речи для распознавания. Речь — от 0,5 вверх с удержанием до 0,35, паузы короче 0,3 с не рвут её;
 * края с запасом 0,5 с: под музыкой детектор слышит начало слова позже, чем оно звучит. Подряд идущая речь
 * собирается в куски до max секунд и рвётся в тишине: на кусках длиннее 20 с GigaAM начинает терять слова в середине.
 * Сплошная речь длиннее рвётся в самом тихом по громкости месте последних 8 с (energy — дБ на 10 мс): там пауза
 * между словами, и оба куска начинаются и кончаются не посреди слова.
 */
export function speechChunks(probs: Float32Array, energy: Float32Array, total: number, max = 20): Chunk[] {
  const step = 512 / SR
  const pad = 0.5
  const segs: [number, number][] = []
  let on = -1
  let off = -1
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i]
    if (on < 0) {
      if (p >= 0.5) on = i
      continue
    }
    if (p < 0.35) {
      if (off < 0) off = i
      if ((i - off) * step >= 0.3) {
        segs.push([on * step, off * step])
        on = -1
        off = -1
      }
    } else off = -1
  }
  if (on >= 0) segs.push([on * step, (off >= 0 ? off : probs.length) * step])
  const merged: [number, number][] = []
  for (const [a0, b0] of segs.filter(([a, b]) => b - a >= 0.25)) {
    const a = Math.max(0, a0 - pad)
    const b = Math.min(total, b0 + pad)
    const last = merged[merged.length - 1]
    if (last && (a <= last[1] || (b - last[0] <= max && a - last[1] < 1))) last[1] = Math.max(last[1], b)
    else merged.push([a, b])
  }
  const quietest = (from: number, to: number) => {
    let best = to
    let low = Infinity
    for (let f = Math.round(from * 100); f + 20 <= Math.round(to * 100) && f + 20 <= energy.length; f++) {
      let e = 0
      for (let k = f; k < f + 20; k++) e += energy[k]
      if (e < low) [low, best] = [e, (f + 10) / 100]
    }
    return best
  }
  return merged.flatMap(([a, b]) => {
    const out: Chunk[] = []
    let s = a
    while (b - s > max) {
      const cut = quietest(s + max - 8, s + max)
      out.push({ a: s, b: cut, lo: s, hi: cut })
      s = cut
    }
    out.push({ a: s, b, lo: s, hi: Infinity })
    return out
  })
}

// ---------------- GigaAM v3 ----------------

export class Gigaam {
  readonly id = 'gigaam-v3-e2e-rnnt'
  private constructor(private enc: ort.InferenceSession, private dec: ort.InferenceSession, private joint: ort.InferenceSession, private vocab: string[]) {}

  static async load(p: (name: string) => Progress) {
    const vocab = (await text('speech-ru', 'vocab.txt', p('vocab'))).split('\n').filter(Boolean).map((l) => l.slice(0, l.lastIndexOf(' ')))
    const enc = await session('speech-ru', 'encoder.onnx', p('encoder'), true)
    const dec = await session('speech-ru', 'decoder.onnx', p('decoder'), false)
    const joint = await session('speech-ru', 'joint.onnx', p('joint'), false)
    return new Gigaam(enc, dec, joint, vocab)
  }

  async recognize(x: Float32Array, cancelled: () => boolean): Promise<RawWord[]> {
    const { data, frames } = gigaamFeatures(x)
    if (frames < 4) return []
    const r = await this.enc.run({ audio_signal: f32(data, [1, 64, frames]), length: i64([frames]) })
    const enc = r.encoded as ort.Tensor
    const D = enc.dims[1]
    const T = Math.min(enc.dims[2], Number((r.encoded_len.data as Int32Array)[0]))
    const E = (await enc.getData()) as Float32Array
    enc.dispose()
    const blank = this.vocab.length - 1
    let h: ort.Tensor = f32(new Float32Array(320), [1, 1, 320])
    let c: ort.Tensor = f32(new Float32Array(320), [1, 1, 320])
    let decOut: ort.Tensor | null = null
    let last = blank
    const tokens: { s: string; t: number; p: number }[] = []
    const col = new Float32Array(D)
    const frame = 0.04
    for (let t = 0; t < T; t++) {
      if (cancelled()) return []
      for (let d = 0; d < D; d++) col[d] = E[d * enc.dims[2] + t]
      const encT = f32(col.slice(), [1, D, 1])
      for (let emitted = 0; emitted < 3; emitted++) {
        // Предсказатель — только после выданной части слова; пустой шаг оставляет его выход прежним
        if (!decOut) {
          const o = await this.dec.run({ x: new ort.Tensor('int64', BigInt64Array.from([BigInt(last)]), [1, 1]), 'h.1': h, 'c.1': c })
          decOut = o.dec as ort.Tensor
          h = o.h as ort.Tensor
          c = o.c as ort.Tensor
        }
        const dec = f32(decOut.data as Float32Array, [1, 320, 1])
        const j = (await this.joint.run({ enc: encT, dec })).joint.data as Float32Array
        const k = argmax(j, 0, j.length)
        if (k === blank) break
        tokens.push({ s: this.vocab[k], t: t * frame, p: softmaxAt(j, 0, j.length, k) })
        last = k
        decOut = null
      }
    }
    return toWords(tokens, frame, x.length / SR)
  }
}

// ---------------- Parakeet TDT v3 ----------------

export class Parakeet {
  readonly id = 'parakeet-tdt-0.6b-v3'
  private constructor(private enc: ort.InferenceSession, private dj: ort.InferenceSession, private vocab: string[]) {}

  static async load(p: (name: string) => Progress) {
    const lines = (await text('speech-en', 'vocab.txt', p('vocab'))).split('\n').filter(Boolean)
    const vocab: string[] = []
    for (const l of lines) vocab[Number(l.slice(l.lastIndexOf(' ') + 1))] = l.slice(0, l.lastIndexOf(' '))
    const enc = await session('speech-en', 'encoder.onnx', p('encoder'), true)
    const dj = await session('speech-en', 'decoder_joint.onnx', p('decoder_joint'), false)
    return new Parakeet(enc, dj, vocab)
  }

  /** TDT: объединитель сразу говорит, на сколько кадров (0–4) шагнуть, поэтому пустых шагов почти нет. */
  async recognize(x: Float32Array, cancelled: () => boolean): Promise<RawWord[]> {
    const f = nemoFeatures(x)
    if (f.frames < 4) return []
    const r = await this.enc.run({ audio_signal: f32(f.data, [1, 128, f.total]), length: i64([f.frames]) })
    const enc = r.outputs as ort.Tensor
    const D = enc.dims[1]
    const TT = enc.dims[2]
    const T = Math.min(TT, Number((r.encoded_lengths.data as BigInt64Array)[0]))
    const E = (await enc.getData()) as Float32Array
    enc.dispose()
    const V = this.vocab.length
    const blank = V - 1
    let s1: ort.Tensor = f32(new Float32Array(2 * 640), [2, 1, 640])
    let s2: ort.Tensor = f32(new Float32Array(2 * 640), [2, 1, 640])
    let last = blank
    const tokens: { s: string; t: number; p: number }[] = []
    const col = new Float32Array(D)
    const frame = 0.08
    let t = 0
    let emitted = 0
    let lastT = -1
    let encT: ort.Tensor | null = null
    while (t < T) {
      if (cancelled()) return []
      if (t !== lastT) {
        for (let d = 0; d < D; d++) col[d] = E[d * TT + t]
        encT = f32(col.slice(), [1, D, 1])
        lastT = t
      }
      const o = await this.dj.run({ encoder_outputs: encT!, targets: new ort.Tensor('int32', Int32Array.from([last]), [1, 1]), target_length: new ort.Tensor('int32', Int32Array.from([1]), [1]), input_states_1: s1, input_states_2: s2 })
      const out = o.outputs.data as Float32Array
      const k = argmax(out, 0, V)
      const step = argmax(out, V, out.length - V)
      if (k !== blank) {
        s1 = o.output_states_1 as ort.Tensor
        s2 = o.output_states_2 as ort.Tensor
        tokens.push({ s: this.vocab[k], t: t * frame, p: softmaxAt(out, 0, V, k) })
        last = k
        emitted++
      }
      if (step > 0) {
        t += step
        emitted = 0
      } else if (k === blank || emitted === 10) {
        t++
        emitted = 0
      }
    }
    return toWords(tokens, frame, x.length / SR)
  }
}

// ---------------- выравниватель wav2vec2 ----------------

export class Aligner {
  private constructor(private s: ort.InferenceSession, private vocab: Record<string, number>) {}
  static async load(p: (name: string) => Progress) {
    const vocab = JSON.parse(await text('speech-align', 'vocab.json', p('vocab'))) as Record<string, number>
    return new Aligner(await session('speech-align', 'model_fp16.onnx', p('model'), true), vocab)
  }

  /**
   * Текст уже известен: ищем самый вероятный путь его букв по кадрам 20 мс (CTC, Витерби). Начало слова — кадр его первой буквы.
   * Слова без букв алфавита модели (числа) сохраняют время распознавателя.
   */
  async refine(x: Float32Array, words: RawWord[]): Promise<RawWord[]> {
    if (!words.length) return words
    let mean = 0
    for (const v of x) mean += v
    mean /= x.length
    let varSum = 0
    for (const v of x) varSum += (v - mean) ** 2
    const sd = Math.sqrt(varSum / x.length + 1e-7)
    const norm = new Float32Array(x.length)
    for (let i = 0; i < x.length; i++) norm[i] = (x[i] - mean) / sd
    const out = await this.s.run({ input_values: f32(norm, [1, x.length]) })
    const logits = out.logits as ort.Tensor
    const T = logits.dims[1]
    const C = logits.dims[2]
    const L = (await logits.getData()) as Float32Array
    logits.dispose()
    // Логарифм вероятностей по кадрам
    const lp = new Float32Array(T * C)
    for (let t = 0; t < T; t++) {
      let max = -Infinity
      for (let c = 0; c < C; c++) max = Math.max(max, L[t * C + c])
      let sum = 0
      for (let c = 0; c < C; c++) sum += Math.exp(L[t * C + c] - max)
      const lse = max + Math.log(sum)
      for (let c = 0; c < C; c++) lp[t * C + c] = L[t * C + c] - lse
    }
    const chars: number[] = []
    const owner: number[] = []
    words.forEach((w, i) => {
      const letters = [...w.text.toUpperCase()].filter((ch) => ch in this.vocab && ch !== '|')
      if (!letters.length) return
      if (chars.length) {
        chars.push(this.vocab['|'])
        owner.push(-1)
      }
      for (const ch of letters) {
        chars.push(this.vocab[ch])
        owner.push(i)
      }
    })
    const N = chars.length
    if (!N || N > T) return words
    const blank = this.vocab['<pad>']
    // Сетка (T+1)×(N+1): остаться на букве — пусто, перейти — следующая буква
    const W = N + 1
    const tr = new Float32Array((T + 1) * W).fill(-Infinity)
    tr[0] = 0
    for (let t = 0; t < T; t++) {
      const b = lp[t * C + blank]
      tr[(t + 1) * W] = tr[t * W] + b
      for (let j = 1; j <= N; j++) tr[(t + 1) * W + j] = Math.max(tr[t * W + j] + b, tr[t * W + j - 1] + lp[t * C + chars[j - 1]])
    }
    const starts = new Map<number, number>()
    let j = N
    for (let t = T; t > 0 && j > 0; t--) {
      const stay = tr[(t - 1) * W + j] + lp[(t - 1) * C + blank]
      const change = tr[(t - 1) * W + j - 1] + lp[(t - 1) * C + chars[j - 1]]
      if (change > stay) {
        if (owner[j - 1] >= 0) starts.set(owner[j - 1], t - 1)
        j--
      }
    }
    const step = x.length / SR / T
    return words.map((w, i) => (starts.has(i) ? { ...w, t0: Math.min(starts.get(i)! * step, w.t1 - 0.02) } : w))
  }
}
