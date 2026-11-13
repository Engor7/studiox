/// Свои процессоры AudioWorklet: компрессор, лимитер, остановка плёнки, лоу-фай, высота голоса. Один и тот же код
/// в превью и экспорте. Компрессор и лимитер свои, а не DynamicsCompressorNode: тот добавляет скрытую компенсацию
/// громкости и пропускает пики, а здесь числа идут по формуле и потолок лимитера не превышается ни на одном сэмпле.
/// Стерео связано: оба канала получают одно усиление, звук не уезжает в сторону.

import { LOOKAHEAD, PITCH_WINDOW, TAPE_MAX } from './types'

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

/** Кольцо отсчётов на канал: запись по номеру сэмпла, чтение с дробной позиции, линейно между соседями */
class Ring {
  readonly data: Float32Array
  constructor(readonly size: number) {
    this.data = new Float32Array(size)
  }
  put(n: number, x: number) {
    this.data[n % this.size] = x
  }
  /** pos не дальше последнего записанного: целая позиция отдаёт сам сэмпл без изменений */
  get(pos: number) {
    const i = Math.floor(pos), f = pos - i, a = this.data[i % this.size]
    return f === 0 ? a : a + (this.data[(i + 1) % this.size] - a) * f
  }
}

/**
 * Остановка плёнки: чтение отстаёт от записи и идёт со скоростью rate. При 1 читается только что записанный сэмпл —
 * звук ровно как был; к 0 плёнка тянется всё медленнее, и звук опускается до остановки. Отставание растёт до половины
 * длины остановки, поэтому кольцо — на TAPE_MAX секунд.
 */
class Tape extends Dynamics {
  static get parameterDescriptors() {
    return [{ name: 'rate', defaultValue: 1, minValue: 0, maxValue: 1 }]
  }
  private size = Math.ceil(TAPE_MAX * sampleRate) + 2
  private rings = [new Ring(this.size), new Ring(this.size)]
  private w = 0
  private r = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>) {
    const input = inputs[0], out = outputs[0]
    const [L, R] = this.rings
    for (let i = 0; i < out[0].length; i++) {
      const a = input[0] ? input[0][i] : 0
      L.put(this.w, a)
      R.put(this.w, input[1] ? input[1][i] : a)
      this.r = Math.max(this.r, this.w - (this.size - 2))
      out[0][i] = L.get(this.r)
      if (out[1]) out[1][i] = R.get(this.r)
      this.w++
      this.r += Math.min(1, Math.max(0, at(p.rate, i)))
    }
    return this.alive
  }
}

/** Лоу-фай: отсчёт держится до следующего такта частоты rate и округляется до bits бит, как у старых сэмплеров. */
class Crush extends Dynamics {
  static get parameterDescriptors() {
    return [
      { name: 'bits', defaultValue: 8, minValue: 1, maxValue: 24 },
      { name: 'rate', defaultValue: 11025, minValue: 100, maxValue: 192000 },
    ]
  }
  private phase = 1
  private hold = [0, 0]

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>) {
    const input = inputs[0], out = outputs[0]
    for (let i = 0; i < out[0].length; i++) {
      // Такт — до шага фазы: отсчёты на сэмплах 0, 1/шаг, 2/шаг… без укороченного первого
      if (this.phase >= 1) {
        this.phase -= Math.floor(this.phase)
        const q = Math.pow(2, at(p.bits, i) - 1)
        const a = input[0] ? input[0][i] : 0
        this.hold[0] = Math.round(a * q) / q
        this.hold[1] = Math.round((input[1] ? input[1][i] : a) * q) / q
      }
      this.phase += at(p.rate, i) / sampleRate
      out[0][i] = this.hold[0]
      if (out[1]) out[1][i] = this.hold[1]
    }
    return this.alive
  }
}

/**
 * Высота без смены темпа: две головки читают кольцо с задержкой, которая меняется на (1 − ratio) за сэмпл, — звук
 * идёт быстрее или медленнее, а значит выше или ниже. Задержка ходит по окну PITCH_WINDOW, вторая головка — со сдвигом
 * на пол-окна; громкость головки sin²(π·задержка/окно) — ноль в момент перескока, сумма двух всегда 1.
 */
class Pitch extends Dynamics {
  static get parameterDescriptors() {
    return [{ name: 'ratio', defaultValue: 1, minValue: 0.25, maxValue: 4 }]
  }
  private win = Math.round(PITCH_WINDOW * sampleRate)
  private rings = [new Ring(this.win + 4), new Ring(this.win + 4)]
  private w = 0
  private d = 0

  process(inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>) {
    const input = inputs[0], out = outputs[0], W = this.win
    const [L, R] = this.rings
    for (let i = 0; i < out[0].length; i++) {
      const a = input[0] ? input[0][i] : 0
      L.put(this.w, a)
      R.put(this.w, input[1] ? input[1][i] : a)
      const d2 = (this.d + W / 2) % W
      // Пока кольцо не заполнено, головка не читает раньше первого сэмпла
      const pa = Math.max(0, this.w - this.d), pb = Math.max(0, this.w - d2)
      const ga = Math.sin(Math.PI * this.d / W) ** 2, gb = 1 - ga
      out[0][i] = ga * L.get(pa) + gb * L.get(pb)
      if (out[1]) out[1][i] = ga * R.get(pa) + gb * R.get(pb)
      this.w++
      this.d = (((this.d + 1 - at(p.ratio, i)) % W) + W) % W
    }
    return this.alive
  }
}

registerProcessor('studiox-compressor', Compressor)
registerProcessor('studiox-limiter', Limiter)
registerProcessor('studiox-tape', Tape)
registerProcessor('studiox-crush', Crush)
registerProcessor('studiox-pitch', Pitch)
