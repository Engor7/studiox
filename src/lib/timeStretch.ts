/// Звук на другой скорости. «Сохранять тон» — WSOLA, тот же способ, которым Chrome ускоряет видео: звук собирается из кусков
/// исходника с перекрытием, и каждый новый кусок берётся там, где волна продолжает прошлый. Без него — пересчёт частоты,
/// как у плёнки: быстрее — выше. Считается одинаково при воспроизведении и в экспорте. Скорость 1 сюда не попадает.
import { AudioBufferSink, type InputAudioTrack } from 'mediabunny'
import { clipTime, srcTime } from './project'
import type { SourceClip } from './types'

/** Шаг сборки, с: кусок вдвое длиннее, соседние перекрываются наполовину */
const HOP = 0.015
/** Насколько кусок может отойти от своего места ради совпадения волны, с: больше периода самого низкого голоса */
const SEEK = 0.015
/** Полуширина фильтра пересчёта частоты, периодов */
const LOBES = 16
const FINE = 512

/** Окно sinc с затуханием Блэкмана от 0 до LOBES: одна таблица на все скорости */
const kernel = (() => {
  const t = new Float32Array(LOBES * FINE + 2)
  for (let i = 0; i <= LOBES * FINE; i++) {
    const u = i / FINE, a = Math.PI * u, w = a / LOBES
    t[i] = (u ? Math.sin(a) / a : 1) * (0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w))
  }
  return t
})()

/** Поток сэмплов на другой скорости: push — вход подряд, pull — сколько уже можно отдать. Сэмпл 0 входа — сэмпл 0 выхода. */
export class Stretcher {
  private data: Float32Array[]
  /** Сумма каналов: место куска выбирается общим для всех, иначе стерео расползётся */
  private mono = new Float32Array(1 << 15)
  /** Номер во входе у первого хранимого сэмпла, сколько сэмплов принято */
  private base = 0
  private got = 0
  private ended = false
  private made = 0
  private hop: number
  private seek: number
  private fade: Float32Array
  private tail: Float32Array[]
  private block = 0
  private last = 0

  constructor(private channels: number, rate: number, private speed: number, private keepPitch: boolean) {
    this.hop = Math.round(HOP * rate)
    this.seek = Math.round(SEEK * rate)
    this.fade = Float32Array.from({ length: this.hop }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / (2 * this.hop)) ** 2)
    this.data = Array.from({ length: channels }, () => new Float32Array(1 << 15))
    this.tail = Array.from({ length: channels }, () => new Float32Array(this.hop))
  }

  /** Вход с сэмпла at (пропуск перед ним — тишина, повтор отбрасывается). */
  push(at: number, chunk: Float32Array[]) {
    const n = chunk[0].length
    const skip = Math.max(0, this.got - at)
    if (skip >= n) return
    const end = at + n
    this.reserve(end)
    for (let c = 0; c < this.channels; c++) {
      const src = chunk[Math.min(c, chunk.length - 1)], to = at + skip - this.base
      this.data[c].set(src.subarray(skip), to)
      for (let i = skip; i < n; i++) this.mono[to + i - skip] += src[i]
    }
    this.got = end
  }

  end() {
    this.ended = true
  }

  /** Сколько сэмплов выхода даёт весь вход. */
  private get total() {
    return Math.round(this.got / this.speed)
  }

  /** Готовый звук не длиннее max сэмплов; null — нужен ещё вход, а после end — всё отдано. */
  pull(max: number): Float32Array[] | null {
    const out = this.keepPitch ? this.overlap(max) : this.resample(max)
    if (!out) return null
    // Хвост из тишины за концом входа не отдаём
    const n = this.ended ? Math.min(out[0].length, this.total - this.made) : out[0].length
    if (n <= 0) return null
    this.made += n
    return out.map((x) => (n < x.length ? x.subarray(0, n) : x))
  }

  /** Откуда взять кусок n: его середина звучит ровно тогда, когда показан её кадр */
  private place(n: number) {
    return Math.round((n + 1) * this.hop * this.speed) - this.hop
  }

  private overlap(max: number) {
    const H = this.hop, N = 2 * H, count = Math.max(1, Math.floor(max / H))
    const out = this.data.map(() => new Float32Array(count * H))
    let n = 0
    for (; n < count; n++) {
      if (this.ended && this.block * H >= this.total) break
      const ideal = this.place(this.block), next = this.last + H
      // Пока прямое продолжение недалеко от своего места, звук идёт как в файле, без стыка
      const straight = this.block === 0 || Math.abs(next - ideal) <= this.seek
      const reach = Math.max(straight ? 0 : ideal + this.seek, this.block ? next : 0) + N
      if (!this.ended && reach > this.got) break
      this.reserve(reach)
      const from = this.block === 0 ? 0 : straight ? next : this.match(ideal, next)
      for (let c = 0; c < this.channels; c++) {
        const x = this.data[c], o = from - this.base, tail = this.tail[c], to = out[c].subarray(n * H, (n + 1) * H)
        for (let i = 0; i < H; i++) {
          to[i] = this.block ? tail[i] + x[o + i] * this.fade[i] : x[o + i]
          tail[i] = x[o + H + i] * (1 - this.fade[i])
        }
      }
      this.last = from
      this.block++
      // Дальше понадобятся только сэмплы от продолжения и от ближайшего места поиска
      this.forget(Math.min(this.last + H, this.place(this.block) - this.seek))
    }
    return n ? out.map((x) => x.subarray(0, n * H)) : null
  }

  /** Где у ideal ± seek волна больше всего похожа на продолжение next: сначала грубо, потом до сэмпла. */
  private match(ideal: number, next: number) {
    const N = 2 * this.hop, x = this.mono, t = next - this.base
    const score = (q: number, step: number) => {
      const o = q - this.base
      let dot = 0, e = 1e-9
      for (let i = 0; i < N; i += step) {
        dot += x[o + i] * x[t + i]
        e += x[o + i] * x[o + i]
      }
      return dot / Math.sqrt(e)
    }
    const lo = Math.max(this.base, ideal - this.seek), hi = Math.max(lo, ideal + this.seek)
    const best = (a: number, b: number, stride: number, step: number, start: number) => {
      let at = start, top = -Infinity
      for (let q = a; q <= b; q += stride) {
        const s = score(q, step)
        if (s > top) {
          top = s
          at = q
        }
      }
      return at
    }
    const near = best(lo, hi, 8, 4, Math.min(hi, Math.max(lo, ideal)))
    return best(Math.max(lo, near - 7), Math.min(hi, near + 7), 1, 1, near)
  }

  private resample(max: number) {
    // Быстрее единицы верх спектра не помещается в новую частоту: фильтр сужается, иначе он свистит отражениями
    const cut = Math.min(1, 1 / this.speed), half = LOBES / cut
    const room = this.ended ? this.total - this.made : Math.floor((this.got - half - 1) / this.speed) - this.made
    const n = Math.min(max, room)
    if (n <= 0) return null
    this.reserve(Math.ceil((this.made + n) * this.speed + half) + 1)
    const out = this.data.map(() => new Float32Array(n))
    for (let k = 0; k < n; k++) {
      const pos = (this.made + k) * this.speed
      const a = Math.max(this.base, Math.ceil(pos - half)), b = Math.floor(pos + half)
      for (let i = a; i <= b; i++) {
        const u = Math.abs(pos - i) * cut * FINE, j = u | 0
        const w = cut * (kernel[j] + (u - j) * (kernel[j + 1] - kernel[j]))
        for (let c = 0; c < this.channels; c++) out[c][k] += w * this.data[c][i - this.base]
      }
    }
    this.forget(Math.floor((this.made + n) * this.speed - half) - 1)
    return out
  }

  /** Место под сэмплы до end (номер во входе). За концом принятого — нули. */
  private reserve(end: number) {
    const need = end - this.base
    if (need <= this.mono.length) return
    const grow = (x: Float32Array) => {
      const y = new Float32Array(Math.max(need, x.length * 2))
      y.set(x)
      return y
    }
    this.data = this.data.map(grow)
    this.mono = grow(this.mono)
  }

  /** Сэмплы до номера upTo больше не нужны. Сдвиг — изредка, большими кусками. */
  private forget(upTo: number) {
    const drop = Math.min(upTo, this.got) - this.base
    if (drop < this.mono.length / 2) return
    for (const x of [...this.data, this.mono]) {
      x.copyWithin(0, drop)
      x.fill(0, Math.max(0, this.got - this.base - drop))
    }
    this.base += drop
  }
}

/** Кусок звука слоя: с какого момента таймлайна звучит. */
export interface ClipSound {
  at: number
  buffer: AudioBuffer
}

/** Длина куска на выходе, с */
const CHUNK = 0.25

/** Звук слоя на отрезке таймлайна [start, end) по порядку, уже на скорости слоя. */
export async function* clipSound(track: InputAudioTrack, c: SourceClip, start: number, end: number): AsyncGenerator<ClipSound, void, unknown> {
  const from = srcTime(c, start)
  const source = new AudioBufferSink(track).buffers(from, srcTime(c, end))
  if (c.speed === 1) {
    for await (const wb of source) yield { at: clipTime(c, wb.timestamp), buffer: wb.buffer }
    return
  }
  let s: Stretcher | null = null
  let rate = 0, made = 0
  const ready = function* (st: Stretcher) {
    for (let x = st.pull(Math.round(CHUNK * rate)); x; x = st.pull(Math.round(CHUNK * rate))) {
      const buffer = new AudioBuffer({ length: x[0].length, numberOfChannels: x.length, sampleRate: rate })
      x.forEach((ch, i) => buffer.copyToChannel(ch as Float32Array<ArrayBuffer>, i))
      yield { at: start + made / rate, buffer }
      made += x[0].length
    }
  }
  for await (const { buffer, timestamp } of source) {
    if (!s) {
      rate = buffer.sampleRate
      s = new Stretcher(buffer.numberOfChannels, rate, c.speed, c.keepPitch)
    }
    const at = Math.round((timestamp - from) * rate), cut = Math.max(0, -at)
    if (cut >= buffer.length) continue
    s.push(at + cut, Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).subarray(cut)))
    yield* ready(s)
  }
  if (!s) return
  s.end()
  yield* ready(s)
}
