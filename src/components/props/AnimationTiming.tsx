/// Подход к цели и характер завершения — две независимые настройки, итог виден на графике.
import { useEditor } from '../../store/editor'
import { animProgress, approachEase, finishOf, FINISH_DEFAULTS, type AnimFinish, type ClipAnim } from '../../lib/enterExit'
import { EASE_FAMILIES, EASE_SIDES, easeName, evalEase, familyEase, LINEAR, sameEase } from '../../lib/ease'
import type { Ease } from '../../lib/types'
import { NumberField } from './PropControls'
import { FieldRow, Select, Segmented } from '../ui/controls'

const CURVES: Ease[] = [LINEAR, ...EASE_FAMILIES.filter(f => !['Back', 'Elastic', 'Bounce'].includes(f)).flatMap(f => EASE_SIDES.map(s => familyEase(f, s.side)))]
const BASIC: { name: string; ease: Ease }[] = [{ name: 'Ровно', ease: LINEAR }, { name: 'Мягко', ease: { kind: 'fn', fn: 'outCubic' } }, { name: 'Резко', ease: { kind: 'fn', fn: 'outExpo' } }]
const EXPLAIN = { none: '', overshoot: 'Проходит дальше цели и один раз возвращается.', spring: 'Колеблется вокруг цели, постепенно успокаиваясь.', bounce: 'Касается цели и отскакивает назад, не переходя за неё.' }

function ProgressGraph({ a }: { a: ClipAnim }) {
  const values = Array.from({ length: 121 }, (_, i) => animProgress(a, i / 120)), base = Array.from({ length: 121 }, (_, i) => evalEase(approachEase(a), i / 120))
  const lo = Math.min(-0.05, ...values), hi = Math.max(1.1, ...values) + 0.05
  const y = (v: number) => 43 - (v - lo) / (hi - lo) * 39
  const path = (v: number[]) => v.map((v, i) => `${i ? 'L' : 'M'}${34 + i / 120 * 220},${y(v)}`).join('')
  return <svg data-anim-progress viewBox="0 0 260 46" className="block w-full rounded-lg bg-bg px-1 py-1.5 ring-1 ring-line" aria-label="График движения: линия цели показывает перелёт и отскоки">
    <path d={`M34 ${y(1)}H256`} stroke="currentColor" strokeWidth="0.7" className="text-muted/25" /><text x="0" y={y(1)+3} fontSize="8" className="fill-muted">Цель</text>
    <path d={path(base)} stroke="currentColor" strokeWidth="1" fill="none" className="text-muted/30" strokeDasharray="2 2" />
    <path d={path(values)} stroke="currentColor" strokeWidth="1.5" fill="none" className="text-accent" strokeLinejoin="round" />
  </svg>
}

export function AnimationTiming({ a, onChange }: { a: ClipAnim; onChange: (patch: Partial<ClipAnim>) => void }) {
  const saved = useEditor(s => s.easePresets), approach = approachEase(a), finish = finishOf(a)
  const curves = [...CURVES, ...saved.map(p => p.ease)], curve = curves.findIndex(e => sameEase(e, approach))
  const basic = BASIC.findIndex(b => sameEase(b.ease, approach))
  const setEase = (ease: Ease) => {
    const legacy = ease.kind === 'fn' && /Back|Elastic|Bounce/.test(ease.fn)
    onChange({ ease, finish: legacy || finish.kind === 'none' ? undefined : { ...finish } })
  }
  const setFinish = (f: AnimFinish) => onChange({ ease: approach, finish: f })
  const spatial = ['x', 'y', 'z', 'rotate', 'rotateX', 'rotateY'].some(k => !!a.from[k as keyof typeof a.from]) || ['scale', 'scaleX', 'scaleY'].some(k => (a.from[k as keyof typeof a.from] ?? 1) !== 1) || a.via?.some(v => Object.keys(v.pose).some(k => !['opacity','blur'].includes(k)))
  // Строки идут прямо в разделе, без своих рамок: плавность, кривая, завершение, график
  return <>
    <div data-anim-timing><FieldRow label="Плавность"><div className="w-[170px]"><Segmented size="xs" value={String(basic)} options={BASIC.map((b, i) => ({ value: String(i), label: b.name }))} onChange={v => setEase(BASIC[Number(v)].ease)} /></div></FieldRow></div>
    <FieldRow label="Кривая"><Select data-anim-ease aria-label="Кривая плавности" value={curve} onChange={e => setEase(curves[Number(e.target.value)])} className="w-[150px]">
      {curve < 0 && <option value={-1}>{easeName(approach)}</option>}{curves.map((e, i) => <option key={i} value={i}>{i >= CURVES.length ? saved[i - CURVES.length].name : easeName(e)}</option>)}
    </Select></FieldRow>
    {spatial && <div data-anim-finish className="space-y-2">
      <div className="flex h-[28px] items-center text-[12px] text-fg/90">Завершение</div>
      <Segmented size="sm" value={finish.kind} options={[{ value: 'none', label: 'Без' }, { value: 'overshoot', label: 'Перелёт' }, { value: 'spring', label: 'Пружина' }, { value: 'bounce', label: 'Отскок' }]} onChange={v => setFinish({ ...FINISH_DEFAULTS[v as AnimFinish['kind']] })} />
      {finish.kind !== 'none' && <>
        <p data-field-hint="" className="text-[11px] leading-snug text-dim">{EXPLAIN[finish.kind]}</p>
        <div data-anim-finish-amount><FieldRow label={finish.kind === 'overshoot' ? 'Перелёт' : finish.kind === 'bounce' ? 'Высота' : 'Размах'}><NumberField value={finish.amount} min={0} max={1} step={0.01} mul={100} digits={0} unit="%" onChange={amount => setFinish({ ...finish, amount })} /></FieldRow></div>
        {finish.kind !== 'overshoot' && <div data-anim-finish-count><FieldRow label={finish.kind === 'bounce' ? 'Отскоки' : 'Колебания'}><NumberField value={finish.count} min={1} max={5} step={1} digits={0} onChange={count => setFinish({ ...finish, count: Math.round(count) })} /></FieldRow></div>}
      </>}
    </div>}
    <ProgressGraph a={a} />
  </>
}
