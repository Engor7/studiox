/// Эквалайзер: срез низких → низкие → средние → высокие → срез высоких. Нейтральная неанимированная ступень не строится:
/// эквалайзер по умолчанию не меняет звук до бита, а у фильтра с нулевым усилением остаётся ошибка округления.
import type { AudioFxDef, AudioValues } from './types'

/** Срез низких на этой частоте и ниже выключен */
export const LOW_CUT_OFF = 20
/** Срез высоких на этой частоте и выше выключен */
export const HIGH_CUT_OFF = 20000
/** Полки низких и высоких: как у простого трёхполосного эквалайзера */
export const LOW_SHELF = 150
export const HIGH_SHELF = 3500
/** Добротность средних: около полутора октав */
export const MID_Q = 1
/** Срезы — Баттерворт 12 дБ/окт. У lowpass и highpass Web Audio добротность в дБ: 20·lg(1/√2) */
export const CUT_Q = -3.0103

const gain = (key: string, label: string) => ({ key, label, type: 'number' as const, min: -18, max: 18, step: 0.1, digits: 1, unit: ' дБ', def: 0 })

/** Какие ступени нужны: ненейтральные или анимированные. */
export function eqStages(v: AudioValues, live: Set<string>) {
  return {
    lowCut: live.has('lowCut') || v.lowCut > LOW_CUT_OFF,
    low: live.has('low') || v.low !== 0,
    mid: live.has('mid') || live.has('midFreq') || v.mid !== 0,
    high: live.has('high') || v.high !== 0,
    highCut: live.has('highCut') || v.highCut < HIGH_CUT_OFF,
  }
}

/** Частота среза для узла: выключенный срез — ровно единичная передача (0 Гц у highpass, Найквист у lowpass). */
export const lowCutHz = (v: number) => (v <= LOW_CUT_OFF ? 0 : v)
export const highCutHz = (v: number, rate: number) => (v >= HIGH_CUT_OFF ? rate / 2 : v)

export const eq: AudioFxDef = {
  type: 'a-eq',
  name: 'Эквалайзер',
  category: 'Тон',
  params: [
    { key: 'lowCut', label: 'Срез низких', type: 'number', min: LOW_CUT_OFF, max: 1000, step: 1, digits: 0, unit: ' Гц', def: LOW_CUT_OFF, log: true },
    gain('low', 'Низкие'),
    { key: 'midFreq', label: 'Частота средних', type: 'number', min: 100, max: 10000, step: 1, digits: 0, unit: ' Гц', def: 1000, log: true },
    gain('mid', 'Средние'),
    gain('high', 'Высокие'),
    { key: 'highCut', label: 'Срез высоких', type: 'number', min: 1000, max: HIGH_CUT_OFF, step: 10, digits: 0, unit: ' Гц', def: HIGH_CUT_OFF, log: true },
  ],
  presets: [
    { label: 'Ровно', values: { lowCut: LOW_CUT_OFF, low: 0, midFreq: 1000, mid: 0, high: 0, highCut: HIGH_CUT_OFF } },
    { label: 'Больше баса', values: { lowCut: 30, low: 6, midFreq: 400, mid: -1.5, high: 0, highCut: HIGH_CUT_OFF } },
    { label: 'Ярче', values: { lowCut: 40, low: 0, midFreq: 300, mid: -2, high: 5, highCut: HIGH_CUT_OFF } },
    { label: 'Голос чище', values: { lowCut: 90, low: 0, midFreq: 300, mid: -3, high: 3, highCut: HIGH_CUT_OFF } },
    { label: 'Как за стеной', values: { lowCut: LOW_CUT_OFF, low: 4, midFreq: 1000, mid: -3, high: -12, highCut: 600 } },
    { label: 'Телефон', values: { lowCut: 400, low: 0, midFreq: 1500, mid: 5, high: 0, highCut: 3400 } },
    { label: 'Тонко', values: { lowCut: 350, low: -6, midFreq: 3000, mid: 2, high: 2, highCut: HIGH_CUT_OFF } },
  ],
  shape: (v, live) => Object.values(eqStages(v, live)).map(Number).join(''),
  build(ctx, v, live) {
    const s = eqStages(v, live)
    const input = ctx.createGain()
    const nodes: AudioNode[] = [input]
    const bindings: { key: string; param: AudioParam; map?: (v: number) => number }[] = []
    let prev: AudioNode = input
    const stage = (type: BiquadFilterType, q?: number) => {
      const f = ctx.createBiquadFilter()
      f.type = type
      if (q !== undefined) f.Q.value = q
      prev.connect(f)
      prev = f
      nodes.push(f)
      return f
    }
    if (s.lowCut) bindings.push({ key: 'lowCut', param: stage('highpass', CUT_Q).frequency, map: lowCutHz })
    if (s.low) {
      const f = stage('lowshelf')
      f.frequency.value = LOW_SHELF
      bindings.push({ key: 'low', param: f.gain })
    }
    if (s.mid) {
      const f = stage('peaking', MID_Q)
      bindings.push({ key: 'midFreq', param: f.frequency }, { key: 'mid', param: f.gain })
    }
    if (s.high) {
      const f = stage('highshelf')
      f.frequency.value = HIGH_SHELF
      bindings.push({ key: 'high', param: f.gain })
    }
    if (s.highCut) bindings.push({ key: 'highCut', param: stage('lowpass', CUT_Q).frequency, map: (x) => highCutHz(x, ctx.sampleRate) })
    return { input, output: prev, nodes, bindings }
  },
}
