/// Пространство: реверб и эхо (смесь исходного звука и отражений, после конца звука они ещё звучат), ширина стерео
/// и 8D — звук ходит по кругу вокруг головы.
import { lfo } from './timing'
import { dryOf, wetOf, type AudioFxDef } from './types'

/** Уровень, до которого затухает хвост: −60 дБ */
export const SILENT = 0.001

/** Целое → [0, 1). Хэш, а не Math.random: импульс одинаковый в превью и в экспорте, при каждой перезагрузке. */
function hash(n: number) {
  let x = n | 0
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** Задержка до первых отражений и их ширина, с: у большого зала отражения дальше и реже. */
export const preDelay = (size: number) => 0.004 + 0.04 * size
export const earlySpan = (size: number) => 0.01 + 0.07 * size

/**
 * Импульс зала: ранние отражения и плотный хвост из шума по хэшу, который затухает на 60 дБ за время «Затухания».
 * Высокие гаснут быстрее низких, как в настоящей комнате. Каналы — разный шум: ширина стерео.
 * Энергия каждого канала нормирована к 1: громкость отражений не зависит от длины.
 */
export function reverbImpulse(rate: number, size: number, decay: number): Float32Array[] {
  const pre = preDelay(size), span = earlySpan(size)
  const length = Math.max(1, Math.ceil((pre + span + decay) * rate))
  const k = Math.pow(SILENT, 1 / (decay * rate))
  const out = [0, 1].map((ch) => {
    const h = new Float32Array(length)
    const seed = ch * 7919 + 1
    // Ранние отражения: несколько отдельных ударов, слабее к концу окна
    const count = 6 + Math.round(10 * size)
    for (let j = 0; j < count; j++) {
      const t = pre + span * hash(seed * 131 + j)
      const i = Math.min(length - 1, Math.round(t * rate))
      h[i] += (hash(seed * 977 + j) < 0.5 ? -1 : 1) * (1 - 0.6 * j / count) * 0.5
    }
    // Хвост: нарастает за 10 мс после первых отражений, дальше затухает; фильтр темнеет со временем
    const start = Math.round((pre + span * 0.3) * rate), ramp = Math.round(0.01 * rate)
    let env = 1, lp = 0
    for (let i = start; i < length; i++) {
      const t = (i - start) / rate
      const a = 0.1 + 0.75 * Math.min(1, t / decay)
      lp = (1 - a) * (hash(seed * 104729 + i) * 2 - 1) + a * lp
      h[i] += lp * env * Math.min(1, (i - start) / ramp)
      env *= k
    }
    return h
  })
  let energy = 0
  for (const h of out) for (let i = 0; i < h.length; i++) energy += h[i] * h[i]
  const scale = 1 / Math.sqrt(energy / out.length || 1)
  for (const h of out) for (let i = 0; i < h.length; i++) h[i] *= scale
  return out
}

/** Готовые импульсы: AudioBuffer не привязан к контексту, годится и превью, и экспорту с той же частотой. */
const impulses = new Map<string, AudioBuffer>()

export function impulseBuffer(rate: number, size: number, decay: number) {
  const key = `${rate}|${size}|${decay}`
  let b = impulses.get(key)
  if (!b) {
    const data = reverbImpulse(rate, size, decay)
    b = new AudioBuffer({ length: data[0].length, numberOfChannels: 2, sampleRate: rate })
    data.forEach((d, ch) => b!.copyToChannel(d as Float32Array<ArrayBuffer>, ch))
    impulses.set(key, b)
    // Несколько последних: при перетаскивании размера не копим память
    if (impulses.size > 6) impulses.delete(impulses.keys().next().value!)
  } else {
    impulses.delete(key)
    impulses.set(key, b)
  }
  return b
}

/** Вход делится на исходный звук и эффект, смесь — равной мощности. */
export function mixer(ctx: BaseAudioContext) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain()
  input.connect(dry).connect(output)
  wet.connect(output)
  return { input, output, dry, wet, nodes: [input, output, dry, wet], bindings: [{ key: 'mix', param: dry.gain, map: dryOf }, { key: 'mix', param: wet.gain, map: wetOf }] }
}

export const reverb: AudioFxDef = {
  type: 'a-reverb',
  name: 'Реверб',
  category: 'Пространство',
  params: [
    { key: 'size', label: 'Размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, fixed: true },
    { key: 'decay', label: 'Затухание', type: 'number', min: 0.2, max: 10, step: 0.01, digits: 2, unit: ' с', def: 2, fixed: true },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
  ],
  presets: [
    { label: 'Обычный', values: { size: 0.5, decay: 2, mix: 0.25 } },
    { label: 'Комната', values: { size: 0.2, decay: 0.6, mix: 0.2 } },
    { label: 'Зал', values: { size: 0.65, decay: 2.4, mix: 0.3 } },
    { label: 'Собор', values: { size: 0.95, decay: 6, mix: 0.4 } },
    { label: 'Пещера', values: { size: 0.8, decay: 4, mix: 0.45 } },
    { label: 'Космос', values: { size: 1, decay: 9, mix: 0.5 } },
  ],
  shape: (v) => `${v.size}|${v.decay}`,
  tail: (v) => preDelay(v.size) + earlySpan(v.size) + v.decay,
  build(ctx, v) {
    const m = mixer(ctx)
    const conv = ctx.createConvolver()
    conv.normalize = false
    conv.buffer = impulseBuffer(ctx.sampleRate, v.size, v.decay)
    m.input.connect(conv).connect(m.wet)
    return { input: m.input, output: m.output, nodes: [...m.nodes, conv], bindings: m.bindings }
  },
}

/** Повторы эха темнеют: фильтр в петле, как у ленточного эха */
const ECHO_DAMP = 5000

export const echo: AudioFxDef = {
  type: 'a-echo',
  name: 'Эхо',
  category: 'Пространство',
  params: [
    { key: 'time', label: 'Задержка', type: 'number', min: 10, max: 2000, step: 1, digits: 0, unit: ' мс', def: 300 },
    { key: 'feedback', label: 'Повторы', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 0, def: 0.4 },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
  ],
  presets: [
    { label: 'Обычное', values: { time: 300, feedback: 0.4, mix: 0.3 } },
    { label: 'Короткое', values: { time: 110, feedback: 0.2, mix: 0.25 } },
    { label: 'Горы', values: { time: 650, feedback: 0.45, mix: 0.35 } },
    { label: 'Стадион', values: { time: 420, feedback: 0.3, mix: 0.3 } },
    { label: 'Бесконечное', values: { time: 400, feedback: 0.85, mix: 0.4 } },
  ],
  tail: (v) => {
    const t = v.time / 1000
    return v.feedback <= SILENT ? t : Math.min(30, t * (1 + Math.log(SILENT) / Math.log(v.feedback)))
  },
  build(ctx) {
    const m = mixer(ctx)
    const delay = ctx.createDelay(2.05), damp = ctx.createBiquadFilter(), fb = ctx.createGain()
    damp.type = 'lowpass'
    damp.frequency.value = ECHO_DAMP
    m.input.connect(delay).connect(damp)
    damp.connect(m.wet)
    damp.connect(fb).connect(delay)
    return {
      input: m.input,
      output: m.output,
      nodes: [...m.nodes, delay, damp, fb],
      bindings: [...m.bindings, { key: 'time', param: delay.delayTime, map: (ms) => ms / 1000 }, { key: 'feedback', param: fb.gain }],
    }
  },
}

/**
 * Ширина стерео через середину и стороны: L' = L·(1+w)/2 + R·(1−w)/2. 100% — ровно как было (усиления 1 и 0),
 * 0% — моно, больше 100% — стороны громче середины: звук раздвигается за колонки.
 */
export const width: AudioFxDef = {
  type: 'a-width',
  name: 'Ширина',
  category: 'Пространство',
  params: [{ key: 'width', label: 'Ширина', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1.5 }],
  presets: [
    { label: 'Шире', values: { width: 1.5 } },
    { label: 'Очень широко', values: { width: 2 } },
    { label: 'Уже', values: { width: 0.5 } },
    { label: 'Моно', values: { width: 0 } },
  ],
  build(ctx) {
    const input = ctx.createGain(), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2)
    const ll = ctx.createGain(), rr = ctx.createGain(), rl = ctx.createGain(), lr = ctx.createGain()
    input.connect(split)
    split.connect(ll, 0).connect(merge, 0, 0)
    split.connect(rl, 1).connect(merge, 0, 0)
    split.connect(rr, 1).connect(merge, 0, 1)
    split.connect(lr, 0).connect(merge, 0, 1)
    const same = (w: number) => (1 + w) / 2, other = (w: number) => (1 - w) / 2
    return {
      input,
      output: merge,
      nodes: [input, split, merge, ll, rr, rl, lr],
      bindings: [{ key: 'width', param: ll.gain, map: same }, { key: 'width', param: rr.gain, map: same }, { key: 'width', param: rl.gain, map: other }, { key: 'width', param: lr.gain, map: other }],
    }
  },
}

/**
 * 8D: звук ходит по кругу вокруг головы — HRTF-панорама, источник на окружности радиуса 1, начало спереди, по часовой
 * стрелке. Угол — от начала клипа (генераторы с фазой), поэтому с середины звучит так же, как в экспорте.
 * Смеси нет: у HRTF своя задержка около 6 мс, с исходным звуком она дала бы гребёнку.
 */
/** Задержка HRTF-панорамы Chrome с запасом, с: замер ~280 сэмплов */
const HRTF_LATENCY = 0.01

export const surround: AudioFxDef = {
  type: 'a-8d',
  name: '8D вокруг головы',
  category: 'Пространство',
  params: [{ key: 'period', label: 'Один круг', type: 'number', min: 1, max: 30, step: 0.1, digits: 1, unit: ' с', def: 8, fixed: true }],
  presets: [
    { label: 'Обычно', values: { period: 8 } },
    { label: 'Медленно', values: { period: 16 } },
    { label: 'Быстро', values: { period: 3 } },
  ],
  tail: () => HRTF_LATENCY,
  shape: (v) => String(v.period),
  build(ctx, v) {
    // Источник в круге — моно: середина обоих каналов
    const input = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    const pan = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0, positionX: 0, positionY: 0, positionZ: 0 })
    const x = lfo(ctx, 1 / v.period), z = lfo(ctx, 1 / v.period, -Math.PI / 2)
    x.node.connect(pan.positionX)
    z.node.connect(pan.positionZ)
    input.connect(pan)
    return { input, output: pan, nodes: [input, pan, x.node, z.node], bindings: [], timed: (t) => (x.start(t), z.start(t)) }
  },
}
