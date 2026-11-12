/// Маленький график АЧХ эквалайзера: те же фильтры, что звучат, отклик — getFrequencyResponse браузера.
import { useMemo } from 'react'
import { eq } from '../../lib/audioFx/eq'
import { fxPath } from '../../lib/props'
import type { Clip, Effect } from '../../lib/types'
import { usePropValue } from './PropControls'

const W = 240
const H = 56
/** Шкала графика, дБ: столько же, сколько у полос */
const RANGE = 18
const F0 = 20
const F1 = 20000
const N = 160

const xOf = (f: number) => (Math.log(f / F0) / Math.log(F1 / F0)) * W
const yOf = (db: number) => H / 2 - (Math.max(-RANGE, Math.min(RANGE, db)) / RANGE) * (H / 2 - 3)

const FREQS = Float32Array.from({ length: N }, (_, i) => F0 * Math.pow(F1 / F0, i / (N - 1)))
let ctx: OfflineAudioContext | null = null

/** Отклик в дБ на частотах FREQS: все ступени, нейтральная даёт ровно 0 дБ. */
function response(values: Record<string, number>) {
  ctx ??= new OfflineAudioContext(1, 128, 48000)
  const nodes = eq.build(ctx, values, new Set(eq.params.map((p) => p.key)))
  for (const b of nodes.bindings) b.param.value = b.map ? b.map(values[b.key]) : values[b.key]
  const total = new Float32Array(N)
  const mag = new Float32Array(N), phase = new Float32Array(N)
  for (const n of nodes.nodes) {
    if (!(n instanceof BiquadFilterNode)) continue
    n.getFrequencyResponse(FREQS, mag, phase)
    for (let i = 0; i < N; i++) total[i] += 20 * Math.log10(Math.max(1e-6, mag[i]))
  }
  return total
}

export function EqGraph({ clip, effect }: { clip: Clip; effect: Effect }) {
  const path = (key: string) => fxPath(effect.type, effect.id, key)
  const lowCut = usePropValue(clip, path('lowCut')), low = usePropValue(clip, path('low')), midFreq = usePropValue(clip, path('midFreq'))
  const mid = usePropValue(clip, path('mid')), high = usePropValue(clip, path('high')), highCut = usePropValue(clip, path('highCut'))
  const sig = JSON.stringify({ lowCut, low, midFreq, mid, high, highCut })
  const d = useMemo(() => {
    const r = response(JSON.parse(sig))
    return `M${Array.from(r, (db, i) => `${xOf(FREQS[i]).toFixed(1)},${yOf(db).toFixed(1)}`).join('L')}`
  }, [sig])
  return (
    <div data-eq-graph="" className="mt-1 mb-1.5 overflow-hidden rounded-md bg-bg/50 ring-1 ring-line">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[56px] w-full">
        {[100, 1000, 10000].map((f) => <line key={f} x1={xOf(f)} x2={xOf(f)} y1={0} y2={H} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--color-line-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d={`${d}L${W},${H / 2}L0,${H / 2}Z`} fill="var(--color-accent)" fillOpacity={0.08} />
        <path d={d} fill="none" stroke="var(--color-accent)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
    </div>
  )
}
