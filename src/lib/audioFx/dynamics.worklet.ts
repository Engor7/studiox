/// Компрессор и лимитер в AudioWorklet. Свои, а не DynamicsCompressorNode: тот добавляет скрытую компенсацию громкости
/// и пропускает пики, а здесь числа идут по формуле и потолок лимитера не превышается ни на одном сэмпле.
/// Один и тот же код в превью и экспорте. Стерео связано: оба канала получают одно усиление, звук не уезжает в сторону.

import { LOOKAHEAD } from './types'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: unknown): void

/** Мягкое колено компрессора, дБ */
const KNEE = 6
/** Тишина в дБ: логарифм нуля не нужен */
const FLOOR = -200
/** Восстановление лимитера после пика, с */
const LIMIT_RELEASE = 0.08

const toDb = (x: number) => (x > 1e-10 ? 20 * Math.log10(x) : FLOOR)
const fromDb = (db: number) => Math.pow(10, db / 20)
/** Значение параметра в сэмпле i: у неанимированного массив из одного числа */
const at = (p: Float32Array, i: number) => (p.length > 1 ? p[i] : p[0])

abstract class Dynamics extends AudioWorkletProcessor {
  protected alive = true
  constructor() {
    super()
    // Цепочка выключает узел сообщением: иначе процессор жил бы вечно
    this.port.onmessage = () => (this.alive = false)
  }
  /** Коэффициент одного полюса для времени t, с, кэш по последнему значению: exp на каждый сэмпл дорог */
  private coefs = new Map<string, [number, number]>()
  protected coef(name: string, t: number) {
    const c = this.coefs.get(name)
    if (c && c[0] === t) return c[1]
    const v = Math.exp(-1 / (Math.max(1e-5, t) * sampleRate))
    this.coefs.set(name, [t, v])
    return v
  }
}

/**
 * Компрессор с прямой связью в децибелах: усиление по статической кривой с мягким коленом, сглаживание —
 * пиковый детектор с отпусканием, затем атака (D. Giannoulis, M. Massberg, J. Reiss, 2012).
 */
class Compressor extends Dynamics {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -20, minValue: -100, maxValue: 0 },
      { name: 'ratio', defaultValue: 4, minValue: 1, maxValue: 100 },
      { name: 'attack', defaultValue: 0.01, minValue: 0, maxValue: 2 },
      { name: 'release', defaultValue: 0.15, minValue: 0, maxValue: 5 },
      { name: 'makeup', defaultValue: 0, minValue: -48, maxValue: 48 },
    ]
  }
  private peak = 0
  private level = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>) {
    const input = inputs[0], out = outputs[0]
    const n = out[0].length
    const l = input[0], r = input[1] ?? input[0]
    for (let i = 0; i < n; i++) {
      const a = l ? l[i] : 0, b = r ? r[i] : 0
      const x = toDb(Math.max(Math.abs(a), Math.abs(b)))
      const T = at(p.threshold, i), R = Math.max(1, at(p.ratio, i))
      const over = x - T
      const y = 2 * over < -KNEE ? x : 2 * Math.abs(over) <= KNEE ? x + (1 / R - 1) * (over + KNEE / 2) ** 2 / (2 * KNEE) : T + over / R
      const cut = x - y
      const ar = this.coef('r', at(p.release, i)), aa = this.coef('a', at(p.attack, i))
      this.peak = Math.max(cut, ar * this.peak + (1 - ar) * cut)
      this.level = aa * this.level + (1 - aa) * this.peak
      const g = fromDb(at(p.makeup, i) - this.level)
      out[0][i] = a * g
      if (out[1]) out[1][i] = b * g
    }
    return this.alive
  }
}

/**
 * Лимитер с заглядыванием вперёд. Нужное усиление сэмпла — потолок / пик; скользящий минимум за окно заглядывания,
 * быстрый спуск и плавное восстановление, затем среднее за то же окно. Каждое значение в среднем не больше нужного
 * для задержанного сэмпла, поэтому выход не выше потолка — без перегруза, без щелчков на атаке.
 */
class Limiter extends Dynamics {
  static get parameterDescriptors() {
    return [
      { name: 'gain', defaultValue: 0, minValue: -24, maxValue: 48 },
      { name: 'ceiling', defaultValue: -1, minValue: -60, maxValue: 0 },
    ]
  }
  private size = Math.max(1, Math.round(LOOKAHEAD * sampleRate)) + 1
  private dl = new Float64Array(this.size)
  private dr = new Float64Array(this.size)
  private need = new Float64Array(this.size)
  private box = new Float64Array(this.size).fill(1)
  private sum = this.size
  /** Окно минимума на сэмпл длиннее задержки: каждое значение в среднем видит и задержанный сэмпл. Номера по возрастанию, усиления по неубыванию */
  private qi = new Float64Array(this.size + 1)
  private qv = new Float64Array(this.size + 1)
  private qh = 0
  private qn = 0
  private env = 1
  private n = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>) {
    const input = inputs[0], out = outputs[0]
    const len = out[0].length, size = this.size, qs = size + 1
    const l = input[0], r = input[1] ?? input[0]
    const ar = this.coef('r', LIMIT_RELEASE)
    for (let i = 0; i < len; i++) {
      const g = fromDb(at(p.gain, i)), c = fromDb(at(p.ceiling, i))
      const a = (l ? l[i] : 0) * g, b = (r ? r[i] : 0) * g
      const peak = Math.max(Math.abs(a), Math.abs(b))
      const need = peak > c ? c / peak : 1
      const k = this.n % size
      // Задержанный сэмпл — тот, что был size − 1 сэмплов назад: на его месте в кольце
      const da = this.dl[k], db = this.dr[k], dn = this.need[k]
      this.dl[k] = a
      this.dr[k] = b
      this.need[k] = need
      // Скользящий минимум: хвост очереди больше нового — он уже никогда не будет минимумом
      if (this.qn > 0 && this.qi[this.qh] <= this.n - qs) {
        this.qh = (this.qh + 1) % qs
        this.qn--
      }
      while (this.qn > 0 && this.qv[(this.qh + this.qn - 1) % qs] >= need) this.qn--
      const tail = (this.qh + this.qn) % qs
      this.qi[tail] = this.n
      this.qv[tail] = need
      this.qn++
      const min = this.qv[this.qh]
      this.env = Math.min(min, ar * this.env + (1 - ar) * min)
      this.sum += this.env - this.box[k]
      this.box[k] = this.env
      // Среднее уже не больше нужного; min — страховка от накопленной ошибки суммы
      const G = Math.min(dn, this.sum / size)
      out[0][i] = da * G
      if (out[1]) out[1][i] = db * G
      this.n++
    }
    return this.alive
  }
}

registerProcessor('studiox-compressor', Compressor)
registerProcessor('studiox-limiter', Limiter)
