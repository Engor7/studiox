/// Фильтр одной ручкой, как на диджейском пульте: влево — звук глохнет, будто за стеной, вправо — остаются одни
/// высокие, тонко, как из телефона. Посередине — без изменений до бита. С ключами получается проход фильтра.
import { CUT_Q } from './eq'
import type { AudioFxDef, AudioValues } from './types'

/** Срез при −100%: остаются одни низы */
export const FILTER_LOW = 120
/** Срез при +100%: остаются одни верха */
export const FILTER_HIGH = 6000
/** Добротность при резонансе 100%, дБ над Баттервортом */
const RESONANCE = 15

/** Частоты фильтра в ручке: в середине lowpass на Найквисте и highpass на 0 — ровно единичная передача */
export const lowpassHz = (x: number, rate: number) => (x >= 0 ? rate / 2 : 20000 * Math.pow(FILTER_LOW / 20000, -x))
export const highpassHz = (x: number) => (x <= 0 ? 0 : 20 * Math.pow(FILTER_HIGH / 20, x))
const q = (res: number) => CUT_Q + RESONANCE * res

/** Какие ступени нужны: в сторону ручки, обе — если ручка с ключами. Ручка посередине без ключей — ни одной. */
const stages = (v: AudioValues, live: Set<string>) => ({ low: live.has('cut') || v.cut < 0, high: live.has('cut') || v.cut > 0 })

export const filter: AudioFxDef = {
  type: 'a-filter',
  name: 'Фильтр',
  category: 'Тон',
  params: [
    { key: 'cut', label: 'Фильтр', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: -0.5 },
    { key: 'res', label: 'Резонанс', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.2 },
  ],
  presets: [
    { label: 'Глухо', values: { cut: -0.5, res: 0.2 } },
    { label: 'Совсем глухо', values: { cut: -0.85, res: 0.1 } },
    { label: 'Тонко', values: { cut: 0.55, res: 0.2 } },
    { label: 'Свист', values: { cut: -0.3, res: 0.9 } },
  ],
  shape: (v, live) => Object.values(stages(v, live)).map(Number).join(''),
  build(ctx, v, live) {
    const s = stages(v, live)
    const input = ctx.createGain()
    const nodes: AudioNode[] = [input]
    const bindings: { key: string; param: AudioParam; map?: (v: number) => number }[] = []
    let prev: AudioNode = input
    const stage = (type: BiquadFilterType) => {
      const f = ctx.createBiquadFilter()
      f.type = type
      prev.connect(f)
      prev = f
      nodes.push(f)
      bindings.push({ key: 'res', param: f.Q, map: q })
      return f
    }
    if (s.low) bindings.push({ key: 'cut', param: stage('lowpass').frequency, map: (x) => lowpassHz(x, ctx.sampleRate) })
    if (s.high) bindings.push({ key: 'cut', param: stage('highpass').frequency, map: highpassHz })
    return { input, output: prev, nodes, bindings }
  },
}
