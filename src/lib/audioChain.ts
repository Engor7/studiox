/// Звуковая цепочка слоя — одна на воспроизведение (AudioStream) и экспорт (mixAudio): в файле то же, что в наушниках.
/// Источник → край (антищелчок, появление, затухание) → звуковые эффекты по стеку → панорама → громкость → выход.
/// Эффекты стоят после края: реверб и эхо звучат и после конца клипа, как в монтажках.
import { isDynamic } from './behaviors'
import { numAt } from './anim'
import { audioEffects, audioFxDef, workletReady } from './audioFx'
import type { AudioFxDef, AudioFxNodes, AudioValues } from './audioFx/types'
import { fxPath } from './props'
import { propPoints, scheduleParam, type PointsOptions, type VolumePoint } from './volume'
import type { Clip, Effect, SourceClip } from './types'

/** Нарастание / затухание на краях звучащего окна, с: без щелчков на склейках */
export const EDGE = 0.004
/** Смена устройства эффектов во время воспроизведения — перекрёстно за это время, с */
const SWAP = 0.03
/** Шаг выборки кривой появления и затухания, с */
const FADE_STEP = 1 / 240
/** Сглаживание живой правки числа, с: движение ползунка не щёлкает */
const SMOOTH = 0.01

type At = (T: number) => number

/** Появление и затухание клипа, с: вместе не длиннее клипа, при обрезке сжимаются пропорционально. */
export function fadeLengths(c: SourceClip): [number, number] {
  const a = Math.max(0, c.fadeIn || 0), b = Math.max(0, c.fadeOut || 0)
  const k = a + b > c.duration ? c.duration / (a + b) : 1
  return [a * k, b * k]
}

const quarterSine = (x: number) => Math.sin(Math.min(1, Math.max(0, x)) * Math.PI / 2)

/** Появление и затухание в момент T: кривая равной мощности, как «+3 дБ» в монтажках — без провала в начале. */
export function fadeGain(c: SourceClip, T: number) {
  const [a, b] = fadeLengths(c)
  return (a > 0 ? quarterSine((T - c.start) / a) : 1) * (b > 0 ? quarterSine((c.start + c.duration - T) / b) : 1)
}

/** Край в момент T: антищелчок на краях окна [s, e], которое звучит, умноженный на появление и затухание. */
export function edgeAt(c: SourceClip, s: number, e: number, T: number) {
  const f = Math.min(EDGE, (e - s) / 4)
  if (f <= 0 || T <= s || T >= e) return 0
  return Math.min(1, (T - s) / f, (e - T) / f) * fadeGain(c, T)
}

/** Расписание края. Без появления и затухания — те же четыре точки, что и до этапа 13. */
export function edgePoints(c: SourceClip, s: number, e: number): VolumePoint[] {
  const f = Math.min(EDGE, (e - s) / 4)
  const [a, b] = fadeLengths(c)
  if (!a && !b) return [{ t: s, v: 0, jump: true }, { t: s + f, v: 1 }, { t: e - f, v: 1, jump: true }, { t: e, v: 0 }]
  const times = [s, s + f, e - f, e]
  const sample = (from: number, len: number) => {
    const n = Math.max(8, Math.ceil(len / FADE_STEP))
    for (let i = 0; i <= n; i++) times.push(from + len * i / n)
  }
  if (a > 0) sample(c.start, a)
  if (b > 0) sample(c.start + c.duration - b, b)
  const sorted = [...new Set(times.filter((t) => t >= s && t <= e))].sort((x, y) => x - y)
  return sorted.map((t, i) => ({ t, v: i === 0 ? 0 : edgeAt(c, s, e, t), jump: i === 0 || undefined }))
}

/** Значения параметра эффекта: в пределах параметра, кривая с заходом за край не выводит наружу. */
const clampTo = (p: { min?: number; max?: number }, v: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v))

/** Значения эффекта при постройке узлов и анимированные параметры. Неанимируемые берут своё значение без ключей. */
function valuesOf(c: Clip, e: Effect, def: AudioFxDef, fps: number): { v: AudioValues; live: Set<string> } {
  const v: AudioValues = {}
  const live = new Set<string>()
  for (const p of def.params) {
    const path = fxPath(e.type, e.id, p.key)
    const prop = c.props[path]
    const dynamic = !p.fixed && isDynamic(prop)
    if (dynamic) live.add(p.key)
    v[p.key] = clampTo(p, !prop ? (p.def as number) : dynamic ? numAt(c, path, c.start, fps, p.def as number) : (prop.v as number))
  }
  return { v, live }
}

/** Эффекты, которые строятся в этом контексте: модуль AudioWorklet мог не загрузиться. */
const usable = (ctx: BaseAudioContext, c: Clip) => audioEffects(c).flatMap((e) => {
  const def = audioFxDef(e.type)
  return def && (!def.worklet || workletReady(ctx)) ? [{ e, def }] : []
})

/** Устройство узлов цепочки: какие эффекты, в каком порядке, какие у них ступени. Сменилось — узлы меняются. */
const sectionKey = (ctx: BaseAudioContext, c: Clip, fps: number) =>
  usable(ctx, c).map(({ e, def }) => {
    const { v, live } = valuesOf(c, e, def, fps)
    return `${e.id}:${e.type}:${def.shape?.(v, live) ?? ''}`
  }).join('|')

/**
 * Сколько цепочка звучит после конца звука, с: хвосты реверба и эха. Берутся наибольшие значения с учётом ключей,
 * чтобы воспроизведение не обрезало хвост раньше экспорта.
 */
export function chainTail(c: Clip) {
  let tail = 0
  for (const e of audioEffects(c)) {
    const def = audioFxDef(e.type)
    if (!def?.tail) continue
    const v: AudioValues = {}
    for (const p of def.params) {
      const prop = c.props[fxPath(e.type, e.id, p.key)]
      v[p.key] = clampTo(p, !prop ? (p.def as number) : prop.keys.length ? Math.max(...prop.keys.map((k) => k.v as number)) : (prop.v as number))
    }
    tail += def.tail(v)
  }
  return tail
}

interface Section {
  key: string
  input: GainNode
  output: GainNode
  parts: { e: Effect; def: AudioFxDef; nodes: AudioFxNodes }[]
}

const stopNode = (n: AudioNode) => {
  n.disconnect()
  if (n instanceof AudioWorkletNode) n.port.postMessage(0)
  // Генератор колебаний иначе работал бы до закрытия контекста; ещё не запущенный stop не принимает
  if (n instanceof OscillatorNode) try {
    n.stop()
  } catch {
    // не запускался
  }
}

/** Панорама как баланс: ближний канал остаётся как был, дальний затихает. 0 — оба ровно 1, звук не меняется до бита. */
const panLeft = (p: number) => Math.cos(Math.max(0, p) * Math.PI / 2)
const panRight = (p: number) => Math.cos(Math.max(0, -p) * Math.PI / 2)

export class AudioChain {
  /** Сюда подключаются куски звука */
  readonly input: GainNode
  /** Отсюда — в мастер или в выход экспорта */
  readonly output: GainNode
  private section: Section
  private panIn: GainNode
  private left: GainNode
  private right: GainNode
  private fixed: AudioNode[]
  private at: At = (T) => T
  private win: [number, number] = [0, 0]
  private started = false

  /** withVolume: false — громкость слоя не применяется (замер для «Выровнять») */
  constructor(private ctx: BaseAudioContext, private clip: SourceClip, private fps: number, private withVolume = true) {
    // Дальше всегда стерео: моно раскладывается в оба канала так же, как это сделал бы выход, поэтому без эффектов звук тот же
    const stereo = { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' } as const
    this.input = new GainNode(ctx, stereo)
    this.panIn = new GainNode(ctx, stereo)
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2)
    this.left = ctx.createGain()
    this.right = ctx.createGain()
    this.output = ctx.createGain()
    this.panIn.connect(split)
    split.connect(this.left, 0).connect(merge, 0, 0)
    split.connect(this.right, 1).connect(merge, 0, 1)
    merge.connect(this.output)
    this.fixed = [this.input, this.panIn, split, this.left, this.right, merge, this.output]
    this.section = this.build(clip)
    this.input.connect(this.section.input)
    this.section.output.connect(this.panIn)
  }

  private build(c: SourceClip): Section {
    const input = this.ctx.createGain(), output = this.ctx.createGain()
    let prev: AudioNode = input
    const parts = usable(this.ctx, c).map(({ e, def }) => {
      const { v, live } = valuesOf(c, e, def, this.fps)
      const nodes = def.build(this.ctx, v, live)
      prev.connect(nodes.input)
      prev = nodes.output
      return { e, def, nodes }
    })
    prev.connect(output)
    return { key: sectionKey(this.ctx, c, this.fps), input, output, parts }
  }

  /**
   * Запуск: at переводит время таймлайна во время контекста (наклон 1), [s, e] — окно, которое звучит.
   * Всё ставится в расписание от now.
   */
  start(at: At, s: number, e: number, now: number) {
    this.at = at
    this.win = [s, e]
    this.started = true
    this.apply(this.section, now, false)
    this.applyBase(now, false)
  }

  /** Слой поменялся во время воспроизведения: числа — плавно, новое устройство эффектов — перекрёстно, поток тот же. */
  update(c: SourceClip, now: number) {
    this.clip = c
    const changed = sectionKey(this.ctx, c, this.fps) !== this.section.key
    // До запуска звука нет: узлы меняются сразу, расписание поставит start
    if (!this.started) {
      if (changed) {
        const old = this.section
        this.section = this.build(c)
        this.input.connect(this.section.input)
        this.section.output.connect(this.panIn)
        this.drop(old)
      }
      return
    }
    if (changed) this.swap(now)
    else this.apply(this.section, now, true)
    this.applyBase(now, true)
  }

  private swap(now: number) {
    const old = this.section
    const next = this.build(this.clip)
    this.apply(next, now, false)
    next.output.gain.setValueAtTime(0, now)
    next.output.gain.linearRampToValueAtTime(1, now + SWAP)
    this.input.connect(next.input)
    next.output.connect(this.panIn)
    old.output.gain.cancelScheduledValues(now)
    old.output.gain.setValueAtTime(old.output.gain.value, now)
    old.output.gain.linearRampToValueAtTime(0, now + SWAP)
    this.section = next
    setTimeout(() => this.drop(old), (SWAP + 0.1) * 1000)
  }

  private drop(s: Section) {
    try {
      this.input.disconnect(s.input)
    } catch {
      // уже отключён вместе со всей цепочкой
    }
    for (const n of [s.input, s.output, ...s.parts.flatMap((p) => p.nodes.nodes)]) stopNode(n)
  }

  /** Число свойства в расписание параметра: анимированное — точками, обычное — сразу или плавно при живой правке. */
  private bind(param: AudioParam, path: string, o: PointsOptions & { map?: (v: number) => number }, now: number, live: boolean) {
    const c = this.clip
    const prop = c.props[path]
    const map = o.map ?? ((v: number) => v)
    const clamp = (v: number) => clampTo(o, v)
    if (isDynamic(prop)) {
      const points = propPoints(c, path, this.fps, { ...o, sample: !!o.map }).map((p) => ({ ...p, v: map(p.v) }))
      scheduleParam(param, points, this.at, now, map(clamp(numAt(c, path, now - this.at(0), this.fps, o.def))))
      return
    }
    const v = map(clamp(prop ? (prop.v as number) : o.def ?? 0))
    param.cancelScheduledValues(now)
    if (live) param.setTargetAtTime(v, now, SMOOTH)
    else param.setValueAtTime(v, now)
  }

  private apply(s: Section, now: number, live: boolean) {
    const time = { at: this.at, now, start: this.clip.start, end: this.clip.start + this.clip.duration }
    for (const { e, def, nodes } of s.parts) {
      for (const b of nodes.bindings) {
        const p = def.params.find((x) => x.key === b.key)!
        this.bind(b.param, fxPath(e.type, e.id, b.key), { min: p.min, max: p.max, def: p.def as number, map: b.map }, now, live)
      }
      nodes.timed?.(time)
    }
  }

  /** Край, панорама, громкость. */
  private applyBase(now: number, live: boolean) {
    const c = this.clip
    const [s, e] = this.win
    scheduleParam(this.input.gain, edgePoints(c, s, e), this.at, now, edgeAt(c, s, e, now - this.at(0)))
    this.bind(this.left.gain, 'pan', { min: -1, max: 1, def: 0, map: panLeft }, now, live)
    this.bind(this.right.gain, 'pan', { min: -1, max: 1, def: 0, map: panRight }, now, live)
    if (this.withVolume) this.bind(this.output.gain, 'volume', { min: 0, def: 1 }, now, live)
  }

  /** Мягко погасить за fade секунд и отключить всё. */
  close(fade = 0.012) {
    const now = this.ctx.currentTime
    const g = this.output.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(0, now + fade)
    setTimeout(() => this.dispose(), (fade + 0.028) * 1000)
  }

  dispose() {
    for (const n of [...this.fixed, this.section.input, this.section.output, ...this.section.parts.flatMap((p) => p.nodes.nodes)]) stopNode(n)
  }
}
