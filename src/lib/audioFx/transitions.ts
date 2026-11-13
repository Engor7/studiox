/// Концовка и вступление. Музыку обрывают на середине: отрезают кусок в конце и накидывают «Концовку» — звук тает
/// в реверб или эхо, улетает вдаль, останавливается как плёнка или глохнет. Эффект берёт последние «Длину» секунд
/// клипа (кусок короче — целиком), хвост звучит уже после конца клипа. «Вступление» — то же в первые секунды.
/// До начала концовки и после вступления с его хвостом звук ровно как был, до бита.
import { param, workletNode } from './dynamics'
import { CUT_Q } from './eq'
import { earlySpan, impulseBuffer, preDelay, SILENT } from './space'
import { envelope, fall, headZone, rise, tailZone } from './timing'
import type { AudioFxDef, AudioFxNodes, AudioTime } from './types'

export const OUTRO = { reverb: 0, echo: 1, far: 2, tape: 3, muffle: 4 } as const
export const INTRO = { wall: 0, far: 1, phone: 2 } as const

/** Размер зала реверба переходов: большой, длину задаёт «Хвост» */
const ROOM = 0.8
/** Реверб переходов не гудит: срез низких на его входе, Гц */
const REVERB_LOW = 120
/** «Вдаль» и «Издалека»: срез высоких на дальнем конце, Гц */
const FAR_HZ = 700
/** Доля реверба у «Вдаль»: звук не только тонет в отражениях, но и становится тише */
const FAR_WET = 0.8
/** «Издалека» начинается с этой громкости */
const FAR_START = 0.25
/** «Глохнет» и «Из-за стены»: срез на глухом конце, Гц */
const WALL_HZ = 160
/** «Из телефона»: полоса в начале */
const PHONE_LOW = 500, PHONE_HIGH = 3000
/** Плёнка затихает в последние 30% остановки: на скорости около нуля остаётся гул */
const TAPE_FADE = 0.7
/** Возврат реверба «Издалека» закрывается за это время после конца импульса, с */
const RETURN_CLOSE = 0.01
/** Повторы эха темнеют и худеют, как у ленточного */
const ECHO_LOW = 250, ECHO_HIGH = 4000

/** Срез lowpass от Найквиста (ровно без изменений) до hz, по октавам — как слышит ухо */
const closing = (nyq: number, hz: number) => (x: number) => (x <= 0 ? nyq : 20000 * Math.pow(hz / 20000, x))
const opening = (nyq: number, hz: number) => (x: number) => closing(nyq, hz)(1 - x)
/** Срез highpass от hz вниз до 20 Гц, в конце 0 — ровно без изменений */
const highOpening = (hz: number) => (x: number) => (x >= 1 ? 0 : hz * Math.pow(20 / hz, x))
/** Повторы эха затухают на 60 дБ за «Хвост» */
export const echoFeedback = (step: number, tail: number) => Math.min(0.9, Math.pow(SILENT, step / tail))
const reverbTail = (decay: number) => preDelay(ROOM) + earlySpan(ROOM) + decay

/** Узлы перехода и их огибающие на зоне перехода. */
function kit(ctx: BaseAudioContext, zone: (t: AudioTime) => [number, number]) {
  const nodes: AudioNode[] = []
  const envs: ((t: AudioTime) => void)[] = []
  const add = <T extends AudioNode>(n: T) => (nodes.push(n), n)
  const gain = (g: number) => add(new GainNode(ctx, { gain: g }))
  const filter = (type: BiquadFilterType, hz: number) => add(new BiquadFilterNode(ctx, { type, frequency: hz, Q: CUT_Q }))
  return {
    add,
    gain,
    filter,
    env: (p: AudioParam, f: (x: number) => number, at = zone) => envs.push((t) => envelope(p, t, at(t), f)),
    /**
     * Вход → срез низких → посыл → отражения большого зала. Посыл после фильтра: при нуле в свёртку идут ровно нули,
     * а не затухающий остаток фильтра, — после вступления с его хвостом звук совпадает с исходным до бита.
     */
    reverb(decay: number, send: GainNode): [AudioNode, AudioNode] {
      const low = filter('highpass', REVERB_LOW), conv = add(new ConvolverNode(ctx, { disableNormalization: true }))
      conv.buffer = impulseBuffer(ctx.sampleRate, ROOM, decay)
      low.connect(send).connect(conv)
      return [low, conv]
    },
    /** Вход → эхо по очереди слева и справа: первый повтор слева, второй справа и так далее */
    echo(step: number, fb: number): [AudioNode, AudioNode] {
      const mono = add(new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' }))
      const merge = add(ctx.createChannelMerger(2))
      const side = (ch: number) => {
        const d = add(new DelayNode(ctx, { maxDelayTime: 1.1, delayTime: step }))
        const lp = filter('lowpass', ECHO_HIGH), g = gain(fb)
        d.connect(filter('highpass', ECHO_LOW)).connect(lp).connect(g)
        lp.connect(merge, 0, ch)
        return { d, g }
      }
      const l = side(0), r = side(1)
      mono.connect(l.d)
      l.g.connect(r.d)
      r.g.connect(l.d)
      return [mono, merge]
    },
    done(input: AudioNode, output: AudioNode): AudioFxNodes {
      return { input, output, nodes, bindings: [], timed: (t) => envs.forEach((e) => e(t)) }
    },
  }
}

const shape = (v: Record<string, number>) => `${v.style}|${v.length}|${v.tail}|${v.step}`
const length = { key: 'length', label: 'Длина', type: 'number', min: 0.1, max: 10, step: 0.01, digits: 2, unit: ' с', def: 2, fixed: true } as const

export const outro: AudioFxDef = {
  type: 'a-outro',
  name: 'Концовка',
  category: 'Переходы',
  worklet: true,
  params: [
    { key: 'style', label: 'Вид', type: 'select', def: OUTRO.reverb, options: [
      { value: OUTRO.reverb, label: 'Тает в реверб' }, { value: OUTRO.echo, label: 'Уходит в эхо' }, { value: OUTRO.far, label: 'Улетает вдаль' },
      { value: OUTRO.tape, label: 'Остановка плёнки' }, { value: OUTRO.muffle, label: 'Глохнет' },
    ] },
    length,
    { key: 'tail', label: 'Хвост', type: 'number', min: 0.3, max: 10, step: 0.01, digits: 2, unit: ' с', def: 3, fixed: true, when: (v) => v.style === OUTRO.reverb || v.style === OUTRO.echo || v.style === OUTRO.far },
    { key: 'step', label: 'Шаг эха', type: 'number', min: 60, max: 1000, step: 1, digits: 0, unit: ' мс', def: 375, fixed: true, when: (v) => v.style === OUTRO.echo },
  ],
  shape,
  tail: (v) => (v.style === OUTRO.echo ? v.step / 1000 + v.tail : v.style === OUTRO.reverb || v.style === OUTRO.far ? reverbTail(v.tail) : 0),
  build(ctx, v) {
    const k = kit(ctx, (t) => tailZone(t, v.length))
    const input = k.gain(1), output = k.gain(1)
    const nyq = ctx.sampleRate / 2
    if (v.style === OUTRO.tape) {
      const tape = k.add(workletNode(ctx, 'studiox-tape')), g = k.gain(1)
      k.env(param(tape, 'rate'), (x) => 1 - x)
      k.env(g.gain, (x) => fall((x - TAPE_FADE) / (1 - TAPE_FADE)))
      input.connect(tape).connect(g).connect(output)
    } else if (v.style === OUTRO.muffle) {
      const lp = k.filter('lowpass', nyq), g = k.gain(1)
      k.env(lp.frequency, closing(nyq, WALL_HZ))
      k.env(g.gain, (x) => fall((x - 0.5) / 0.5))
      input.connect(lp).connect(g).connect(output)
    } else {
      // «Вдаль»: глохнет всё вместе — и сам звук, и отражения, хвост после клипа тоже далёкий
      const far = v.style === OUTRO.far
      const bus = far ? k.filter('lowpass', nyq) : output
      if (far) {
        k.env((bus as BiquadFilterNode).frequency, closing(nyq, FAR_HZ))
        bus.connect(output)
      }
      const dry = k.gain(1), send = k.gain(0)
      k.env(dry.gain, fall)
      k.env(send.gain, far ? (x) => FAR_WET * rise(x) : rise)
      input.connect(dry).connect(bus)
      if (v.style === OUTRO.echo) {
        const [a, b] = k.echo(v.step / 1000, echoFeedback(v.step / 1000, v.tail))
        input.connect(send).connect(a)
        b.connect(bus)
      } else {
        const [a, b] = k.reverb(v.tail, send)
        input.connect(a)
        b.connect(bus)
      }
    }
    return k.done(input, output)
  },
}

export const intro: AudioFxDef = {
  type: 'a-intro',
  name: 'Вступление',
  category: 'Переходы',
  params: [
    { key: 'style', label: 'Вид', type: 'select', def: INTRO.wall, options: [
      { value: INTRO.wall, label: 'Из-за стены' }, { value: INTRO.far, label: 'Издалека' }, { value: INTRO.phone, label: 'Из телефона' },
    ] },
    length,
    { key: 'tail', label: 'Хвост', type: 'number', min: 0.3, max: 10, step: 0.01, digits: 2, unit: ' с', def: 2.5, fixed: true, when: (v) => v.style === INTRO.far },
  ],
  shape,
  tail: (v) => (v.style === INTRO.far ? reverbTail(v.tail) : 0),
  build(ctx, v) {
    const k = kit(ctx, (t) => headZone(t, v.length))
    const input = k.gain(1), output = k.gain(1)
    const nyq = ctx.sampleRate / 2
    if (v.style === INTRO.phone) {
      const hp = k.filter('highpass', 0), lp = k.filter('lowpass', nyq)
      k.env(hp.frequency, highOpening(PHONE_LOW))
      k.env(lp.frequency, opening(nyq, PHONE_HIGH))
      input.connect(hp).connect(lp).connect(output)
    } else {
      const lp = k.filter('lowpass', nyq)
      const far = v.style === INTRO.far
      k.env(lp.frequency, opening(nyq, far ? FAR_HZ : WALL_HZ))
      input.connect(lp)
      if (!far) lp.connect(output)
      else {
        const dry = k.gain(1), send = k.gain(0)
        k.env(dry.gain, (x) => FAR_START + (1 - FAR_START) * rise(x))
        k.env(send.gain, (x) => FAR_WET * fall(x))
        const [a, b] = k.reverb(v.tail, send)
        // Хвост кончился — возврат закрыт: свёртка Chrome ещё оставляет шум округления БПФ (~1e−9) до конца своего блока
        const ret = k.gain(1), after = (t: AudioTime) => headZone(t, v.length)[1] + reverbTail(v.tail)
        k.env(ret.gain, fall, (t) => [after(t), after(t) + RETURN_CLOSE])
        lp.connect(dry).connect(output)
        lp.connect(a)
        b.connect(ret).connect(output)
      }
    }
    return k.done(input, output)
  },
}
