/// Реверб и эхо: смесь исходного звука и отражений, после конца звука они ещё звучат.
import { dryOf, wetOf, type AudioFxDef } from './types'

/** Уровень, до которого затухает хвост: −60 дБ */
const SILENT = 0.001

/** Целое → [0, 1). Хэш, а не Math.random: импульс одинаковый в превью и в экспорте, при каждой перезагрузке. */
function hash(n: number) {
  let x = n | 0
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** Задержка до первых отражений и их ширина, с: у большого зала отражения дальше и реже. */
const preDelay = (size: number) => 0.004 + 0.04 * size
const earlySpan = (size: number) => 0.01 + 0.07 * size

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

function impulseBuffer(rate: number, size: number, decay: number) {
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
function mixer(ctx: BaseAudioContext) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain()
  input.connect(dry).connect(output)
  wet.connect(output)
  return { input, output, wet, nodes: [input, output, dry, wet], bindings: [{ key: 'mix', param: dry.gain, map: dryOf }, { key: 'mix', param: wet.gain, map: wetOf }] }
}

export const reverb: AudioFxDef = {
  type: 'a-reverb',
  name: 'Реверб',
  params: [
    { key: 'size', label: 'Размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, fixed: true },
    { key: 'decay', label: 'Затухание', type: 'number', min: 0.2, max: 10, step: 0.01, digits: 2, unit: ' с', def: 2, fixed: true },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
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
  params: [
    { key: 'time', label: 'Задержка', type: 'number', min: 10, max: 2000, step: 1, digits: 0, unit: ' мс', def: 300 },
    { key: 'feedback', label: 'Повторы', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 0, def: 0.4 },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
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
