/// Характер звука: перегруз, хорус и флэнжер, робот, лоу-фай, высота голоса.
import { workletNode, param } from './dynamics'
import { CUT_Q } from './eq'
import { mixer, SILENT } from './space'
import { lfo } from './timing'
import { PITCH_WINDOW, type AudioBinding, type AudioFxDef } from './types'

/** Перегруз: tanh(k·x) кривой WaveShaper, кривая покрывает вход до ±DRIVE_RANGE */
const DRIVE_RANGE = 32
/** Задержка WaveShaper с передискретизацией 4x в Chrome, сэмплов: измерена, одинакова при 44,1 и 48 кГц */
export const SHAPER_LATENCY = 192
const DRIVE_CURVE = (() => {
  const n = 8193, c = new Float32Array(n)
  for (let i = 0; i < n; i++) c[i] = Math.tanh(DRIVE_RANGE * (i / (n - 1) * 2 - 1))
  return c
})()
/** Сила 0…1 → наклон кривой 1…30 */
export const driveK = (d: number) => 1 + 29 * d
/** Громкость после перегруза почти не растёт: чем сильнее насыщение, тем тише выход */
export const driveOut = (d: number) => 1 / Math.sqrt(driveK(d))
/** Тон: срез высоких после перегруза, 100% — Найквист, без изменений */
export const toneHz = (x: number, rate: number) => (x >= 1 ? rate / 2 : 1500 * Math.pow(20000 / 1500, x))

export const drive: AudioFxDef = {
  type: 'a-drive',
  name: 'Перегруз',
  category: 'Характер',
  params: [
    { key: 'drive', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'tone', label: 'Тон', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7 },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  ],
  presets: [
    { label: 'Обычный', values: { drive: 0.35, tone: 0.7, mix: 1 } },
    { label: 'Тёплый', values: { drive: 0.15, tone: 0.8, mix: 0.6 } },
    { label: 'Рок', values: { drive: 0.7, tone: 0.6, mix: 1 } },
    { label: 'Мегафон', values: { drive: 0.8, tone: 0.45, mix: 1 } },
  ],
  // Смесь 0 без ключей — ничего не строится: путь без эффекта задержан бы на SHAPER_LATENCY
  tail: () => 2 * SHAPER_LATENCY / 44100,
  shape: (v, live) => (live.has('mix') || v.mix > 0 ? '1' : '0'),
  build(ctx, v, live) {
    if (!live.has('mix') && v.mix <= 0) {
      const pass = ctx.createGain()
      return { input: pass, output: pass, nodes: [pass], bindings: [] }
    }
    const m = mixer(ctx)
    // Исходный звук ждёт, пока перегруз выйдет из передискретизации: без этого смесь дала бы гребёнку
    m.input.disconnect(m.dry)
    const wait = ctx.createDelay(0.05)
    wait.delayTime.value = SHAPER_LATENCY / ctx.sampleRate
    m.input.connect(wait).connect(m.dry)
    const pre = ctx.createGain(), shaper = ctx.createWaveShaper(), post = ctx.createGain(), tone = ctx.createBiquadFilter()
    shaper.curve = DRIVE_CURVE
    shaper.oversample = '4x'
    tone.type = 'lowpass'
    tone.Q.value = CUT_Q
    m.input.connect(pre).connect(shaper).connect(post).connect(tone).connect(m.wet)
    return {
      input: m.input,
      output: m.output,
      nodes: [...m.nodes, wait, pre, shaper, post, tone],
      bindings: [
        ...m.bindings,
        { key: 'drive', param: pre.gain, map: (d) => driveK(d) / DRIVE_RANGE },
        { key: 'drive', param: post.gain, map: driveOut },
        { key: 'tone', param: tone.frequency, map: (x) => toneHz(x, ctx.sampleRate) },
      ],
    }
  },
}

/**
 * Хорус и флэнжер: в каждом канале задержка, которая колеблется вокруг «Задержки» на «Глубину» (до 90% от неё),
 * у левого и правого фаза сдвинута на четверть — звук шире. «Отклик» возвращает выход в задержку: металлический
 * флэнжер. В петле Chrome держит задержку не короче 128 сэмплов.
 */
export const chorus: AudioFxDef = {
  type: 'a-chorus',
  name: 'Хорус',
  category: 'Характер',
  params: [
    { key: 'rate', label: 'Скорость', type: 'number', min: 0.05, max: 10, step: 0.01, digits: 2, unit: ' Гц', def: 0.8, fixed: true, log: true },
    { key: 'time', label: 'Задержка', type: 'number', min: 1, max: 40, step: 0.1, digits: 1, unit: ' мс', def: 15 },
    { key: 'depth', label: 'Глубина', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4 },
    { key: 'feedback', label: 'Отклик', type: 'percent', min: 0, max: 0.9, step: 0.005, digits: 0, def: 0 },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 },
  ],
  presets: [
    { label: 'Хорус', values: { rate: 0.8, time: 15, depth: 0.4, feedback: 0, mix: 0.5 } },
    { label: 'Двойной голос', values: { rate: 1.5, time: 25, depth: 0.15, feedback: 0, mix: 0.5 } },
    { label: 'Флэнжер', values: { rate: 0.25, time: 3, depth: 0.9, feedback: 0.7, mix: 0.5 } },
    { label: 'Вибрато', values: { rate: 5, time: 4, depth: 0.5, feedback: 0, mix: 1 } },
    { label: 'Под водой', values: { rate: 0.6, time: 10, depth: 0.8, feedback: 0.3, mix: 0.7 } },
  ],
  // Наибольшая задержка, а с откликом — пока его повторы не затихнут на 60 дБ
  tail: (v) => (v.time * (1 + 0.9 * v.depth) / 1000) * (v.feedback > SILENT ? 1 + Math.log(SILENT) / Math.log(v.feedback) : 1),
  shape: (v) => String(v.rate),
  build(ctx, v) {
    const m = mixer(ctx)
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2)
    m.input.connect(split)
    merge.connect(m.wet)
    const nodes: AudioNode[] = [...m.nodes, split, merge]
    const bindings: AudioBinding[] = [...m.bindings]
    const lfos = [0, 1].map((ch) => {
      const delay = ctx.createDelay(0.1), amount = ctx.createGain(), scale = ctx.createGain(), fb = ctx.createGain()
      const osc = lfo(ctx, v.rate, ch ? Math.PI / 2 : 0)
      osc.node.connect(amount).connect(scale).connect(delay.delayTime)
      split.connect(delay, ch).connect(merge, 0, ch)
      delay.connect(fb).connect(delay)
      nodes.push(delay, amount, scale, fb, osc.node)
      const ms = (x: number) => x / 1000
      bindings.push({ key: 'time', param: delay.delayTime, map: ms }, { key: 'time', param: scale.gain, map: ms }, { key: 'depth', param: amount.gain, map: (d) => 0.9 * d }, { key: 'feedback', param: fb.gain })
      return osc
    })
    return { input: m.input, output: m.output, nodes, bindings, timed: (t) => lfos.forEach((o) => o.start(t)) }
  },
}

/** Робот: звук умножается на синус «Тона» (кольцевая модуляция). ×√2 — мощность после умножения та же. */
export const robot: AudioFxDef = {
  type: 'a-robot',
  name: 'Робот',
  category: 'Характер',
  params: [
    { key: 'freq', label: 'Тон', type: 'number', min: 20, max: 1000, step: 1, digits: 0, unit: ' Гц', def: 60, fixed: true, log: true },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  ],
  presets: [
    { label: 'Робот', values: { freq: 60, mix: 1 } },
    { label: 'Металл', values: { freq: 300, mix: 0.7 } },
    { label: 'Пришелец', values: { freq: 800, mix: 0.5 } },
  ],
  shape: (v) => String(v.freq),
  build(ctx, v) {
    const m = mixer(ctx)
    const ring = new GainNode(ctx, { gain: 0 }), amp = new GainNode(ctx, { gain: Math.SQRT2 })
    const osc = lfo(ctx, v.freq)
    osc.node.connect(ring.gain)
    m.input.connect(ring).connect(amp).connect(m.wet)
    return { input: m.input, output: m.output, nodes: [...m.nodes, ring, amp, osc.node], bindings: m.bindings, timed: (t) => osc.start(t) }
  },
}

export const lofi: AudioFxDef = {
  type: 'a-lofi',
  name: 'Лоу-фай',
  category: 'Характер',
  worklet: true,
  params: [
    { key: 'bits', label: 'Биты', type: 'number', min: 2, max: 16, step: 0.1, digits: 1, def: 8 },
    { key: 'rate', label: 'Частота', type: 'number', min: 1000, max: 48000, step: 10, digits: 0, unit: ' Гц', def: 11025, log: true },
    { key: 'mix', label: 'Смесь', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  ],
  presets: [
    { label: 'Обычный', values: { bits: 8, rate: 11025, mix: 1 } },
    { label: 'Лёгкий', values: { bits: 11, rate: 22050, mix: 0.6 } },
    { label: '8 бит', values: { bits: 5, rate: 8000, mix: 1 } },
    { label: 'Сломанный', values: { bits: 3, rate: 4000, mix: 1 } },
  ],
  build(ctx) {
    const m = mixer(ctx)
    const node = workletNode(ctx, 'studiox-crush')
    m.input.connect(node).connect(m.wet)
    return { input: m.input, output: m.output, nodes: [...m.nodes, node], bindings: [...m.bindings, { key: 'bits', param: param(node, 'bits') }, { key: 'rate', param: param(node, 'rate') }] }
  },
}

/** Высота голоса в полутонах, темп тот же. 0 без ключей — ничего не строится, звук до бита как был. */
export const pitch: AudioFxDef = {
  type: 'a-pitch',
  name: 'Высота голоса',
  category: 'Характер',
  worklet: true,
  params: [{ key: 'semi', label: 'Полутоны', type: 'number', min: -12, max: 12, step: 0.1, digits: 1, def: 5 }],
  presets: [
    { label: 'Выше', values: { semi: 5 } },
    { label: 'Бурундук', values: { semi: 9 } },
    { label: 'Ниже', values: { semi: -4 } },
    { label: 'Великан', values: { semi: -9 } },
  ],
  tail: () => PITCH_WINDOW,
  shape: (v, live) => (live.has('semi') || v.semi !== 0 ? '1' : '0'),
  build(ctx, v, live) {
    if (!live.has('semi') && v.semi === 0) {
      const pass = ctx.createGain()
      return { input: pass, output: pass, nodes: [pass], bindings: [] }
    }
    const node = workletNode(ctx, 'studiox-pitch')
    return { input: node, output: node, nodes: [node], bindings: [{ key: 'semi', param: param(node, 'ratio'), map: (s) => Math.pow(2, s / 12) }] }
  },
}
