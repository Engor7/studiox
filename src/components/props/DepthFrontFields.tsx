/// «Эффекты перехода» в карточке «Перехода по глубине»: эффекты слоя, из которых сделан вид перехода (пиксели вместо «Фокуса»,
/// глитч на краю появления, волна термокарты у «Проходит»). У каждого «Как» по тому, что делает переход, и своя зона глубины
/// «от — до» с мягким краем: план кадра, полоса с гистограммой кадра, числа или пипетка по предмету.
import { useRef, type PointerEvent as RPointerEvent } from 'react'
import { TbColorPicker, TbPlus, TbUnlink } from '../ui/icons'
import { FieldRow, Select, Segmented, cx } from '../ui/controls'
import { NumberField } from '../ui/NumberField'
import { openEffectPicker } from '../EffectPicker'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { depthHistogram, useDepth } from '../../lib/depthMap'
import { FRONT_ZONES, frontRiders, frontWhen, whenName, whenOptions } from '../../lib/depthFront'
import { fxPath } from '../../lib/props'
import { usePropValue } from './PropControls'
import { patchSelectedFront } from '../../lib/effectSelection'
import { renderTime } from '../../lib/timecode'
import { holdHistory } from '../../lib/history'
import { effectDef } from '../../render/effects'
import type { Clip, DepthFront, Effect, FrontWhen } from '../../lib/types'

const BINS = 48
const SNAP = 0.005

const HINT = [
  'Свой вид появления из любого эффекта: пиксели, глитч, ASCII, размытие, свет… Только из них, без «Фокуса», — «Вид» → «Эффектами».',
  'Свой вид исчезновения из любого эффекта: пиксели, глитч, ASCII, размытие, свет… Только из них, без «Фокуса», — «Вид» → «Эффектами».',
  'Эффекты, которые пройдут сквозь сцену: волной, до волны или после неё — каждый на своей глубине.',
]

export function DepthFrontList({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const riders = frontRiders(clip, effect.id)
  const dir = Math.round((usePropValue(clip, fxPath(effect.type, effect.id, 'dir')) as number) ?? 0)
  const style = Math.round((usePropValue(clip, fxPath(effect.type, effect.id, 'style')) as number) ?? 0)
  const fixed = effect.type === 'depthZone'
  const pick = () => openEffectPicker({ clipId: clip.id, passId: effect.id, fixed })
  // «Вид» → «Эффектами», а эффектов ещё нет: переход пока просто проступает — главное действие здесь одно, выбрать эффект
  const empty = (fixed || (style === 4 && dir !== 2)) && !riders.length
  return (
    <div data-front-list={effect.id} className="mt-1 border-t border-line pt-1 pb-1">
      <div className="flex h-[28px] items-center gap-1 pl-[39px]">
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-muted">{fixed ? 'Эффекты и планы' : 'Эффекты перехода'}</span>
        {!empty && <button type="button" data-front-add={effect.id} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={pick}
          title="Добавить эффект или выбрать уже стоящий на слое"
          className="flex h-[22px] items-center gap-1 px-1.5 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40">
          <TbPlus size={12} />Эффект
        </button>}
      </div>
      {empty ? <div className="pb-1 pl-[39px]">
        <p data-front-hint="" className="pb-1.5 text-[10.5px] leading-snug text-dim">{fixed ? 'Выберите эффект, например ASCII, и укажите план. Сила меняется между краями каждого плана.' : 'Вид перехода — из эффекта: пиксели, глитч, ASCII, размытие, свет… Пока его нет, слой просто проступает.'}</p>
        <button type="button" data-front-choose={effect.id} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={pick}
          className="flex h-7 w-full items-center justify-center gap-1.5 bg-accent-soft text-[12px] text-fg transition-colors hover:bg-accent/25 disabled:opacity-40">
          <TbPlus size={13} />Выбрать эффект
        </button>
      </div> : !riders.length && <p data-front-hint="" className="pb-1 pl-[39px] text-[10.5px] leading-snug text-dim">{HINT[dir] ?? HINT[0]}</p>}
      {riders.map((r) => <Rider key={r.id} clip={clip} effect={r} riders={riders} locked={locked} dir={fixed ? null : dir} />)}
    </div>
  )
}

function Rider({ clip, effect, riders, locked, dir }: { clip: Clip; effect: Effect; riders: Effect[]; locked: boolean; dir: number | null }) {
  const f = effect.front!
  const name = effectDef(effect.type)?.name ?? effect.type
  const same = riders.filter((x) => x.type === effect.type)
  const set = (patch: Partial<DepthFront> | null) => patchSelectedFront(clip.id, effect.id, patch)
  const zone = FRONT_ZONES.find((z) => Math.abs(z.near - f.near) < 1e-6 && Math.abs(z.far - f.far) < 1e-6)?.id ?? ''
  const when = frontWhen(f)
  // Ход, поставленный у «Проходит» (до волны, после, всегда), виден и после смены на появление — чтобы вернуть его на край
  const options = dir === null ? [] : whenOptions(dir).some((o) => o.value === when) ? whenOptions(dir) : [...whenOptions(dir), { value: when, label: whenName(2, when) }]
  return (
    <div data-front-rider={effect.id} className={cx('pt-1 pb-2', !effect.enabled && 'opacity-60')}>
      <div className="flex h-[24px] items-center gap-1 pl-[39px]">
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => useEditor.setState({ inspectorEffect: { clipId: clip.id, effectId: effect.id } })}
          title="Показать его карточку: параметры самого эффекта" className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-fg/90 hover:text-fg">
          {same.length > 1 ? `${name} ${same.indexOf(effect) + 1}` : name}
        </button>
        <button type="button" data-front-unlink={effect.id} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={() => set(null)}
          title="Открепить: эффект снова действует на всю сцену" className="flex h-[22px] w-[22px] items-center justify-center text-dim transition-colors hover:bg-hover hover:text-fg disabled:opacity-40">
          <TbUnlink size={13} />
        </button>
      </div>
      {options.length > 1 && <FieldRow property label="Как" title={dir === 2 ? 'Волной — полосой сквозь сцену; до волны — держится, пока она не дошла; после — остаётся за ней; всегда — просто стоит на своей глубине' : 'При появлении (исчезновении) — по краю перехода: сильнее всего, пока точка только проступает, и сходит, когда она на месте'}>
        <Select data-front-when={effect.id} aria-label="Как" value={when} disabled={locked} onChange={(e) => set({ when: e.target.value as FrontWhen })} className="w-[150px]">
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </FieldRow>}
      {/* Где: планы кадра одним нажатием, точнее — полосой и числами ниже */}
      <div data-front-zones={effect.id} className={cx('pt-1 pb-1 pl-[39px]', locked && 'pointer-events-none opacity-40')}>
        <Segmented size="xs" value={zone} onChange={(id) => { const z = FRONT_ZONES.find((x) => x.id === id)!; set({ near: z.near, far: z.far }) }}
          options={FRONT_ZONES.map((z) => ({ value: z.id, label: z.label, title: z.id === 'all' ? 'Вся сцена' : `${z.label} план: ${Math.round(z.near * 100)}–${Math.round(z.far * 100)}% глубины` }))} />
      </div>
      <ZoneBar clip={clip} effect={effect} front={f} set={set} locked={locked} />
    </div>
  )
}

/**
 * Полоса глубины: слева ближнее, справа даль. Под ней — сколько кадра на какой глубине (горы гистограммы — планы сцены).
 * Тянуть край — граница, середину — вся зона, клик мимо — ближайший край сюда; двойной клик — вся сцена
 */
function ZoneBar({ clip, effect, front, set, locked }: { clip: Clip; effect: Effect; front: DepthFront; set: (p: Partial<DepthFront>) => void; locked: boolean }) {
  const bar = useRef<HTMLDivElement>(null)
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps || 30)
  useDepth((s) => s.version)
  const picking = useEditor((s) => !!s.fxEdit?.zone && s.fxEdit.clipId === clip.id && s.fxEdit.effectId === effect.id)
  const hist = depthHistogram(clip, renderTime(time, fps), BINS)
  // Небо — вся даль ровно 1: его столбец во много раз выше остальных и сплющил бы их. Мерка — второй по высоте
  const top = hist ? Math.max(1, [...hist].sort((a, b) => b - a)[1] ?? 1) : 1
  const { near, far, soft } = front
  const at = (e: { clientX: number }) => {
    const r = bar.current!.getBoundingClientRect()
    return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) / SNAP) * SNAP
  }
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || locked) return
    e.preventDefault()
    const w = bar.current!.getBoundingClientRect().width, d = at(e), edge = 6 / w
    const mode = Math.abs(d - near) <= edge && Math.abs(d - near) <= Math.abs(d - far) ? 'near'
      : Math.abs(d - far) <= edge ? 'far'
      : d > near && d < far ? 'move'
      : Math.abs(d - near) < Math.abs(d - far) ? 'near' : 'far'
    const grab = { d, near, far }
    const move = (x: { clientX: number }) => {
      const v = at(x)
      if (mode === 'near') set({ near: Math.min(v, grab.far), far: grab.far })
      else if (mode === 'far') set({ near: grab.near, far: Math.max(v, grab.near) })
      else {
        const width = grab.far - grab.near, n = Math.min(1 - width, Math.max(0, grab.near + v - grab.d))
        set({ near: Math.round(n / SNAP) * SNAP, far: Math.round((n + width) / SNAP) * SNAP })
      }
    }
    // Каждая протяжка — один шаг отмены, даже если следующая начата сразу
    const release = holdHistory()
    if (mode !== 'move') move(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    const target = e.currentTarget
    const up = () => {
      release()
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }
  const pct = (v: number) => `${v * 100}%`
  // Мягкий край идёт наружу от границы; у края карты (0 и 1) его нет
  const fadeL = near > 0 ? Math.min(near, soft) : 0, fadeR = far < 1 ? Math.min(1 - far, soft) : 0
  return (
    <div className="pt-0.5 pl-[39px]">
      <div ref={bar} data-front-zone={effect.id} onPointerDown={down} onDoubleClick={() => !locked && set({ near: 0, far: 1 })}
        title="Глубина кадра: слева ближнее, справа даль. Тяни край или зону, двойной клик — вся сцена"
        className={cx('relative h-[30px] touch-none overflow-hidden rounded-[3px] bg-field ring-1 ring-line select-none', locked ? 'opacity-40' : 'cursor-ew-resize')}>
        <div className="pointer-events-none absolute inset-y-0" style={{
          left: pct(near - fadeL), width: pct(far - near + fadeL + fadeR),
          background: `linear-gradient(90deg, transparent, var(--color-accent) ${fadeL / Math.max(1e-6, far - near + fadeL + fadeR) * 100}%, var(--color-accent) ${(1 - fadeR / Math.max(1e-6, far - near + fadeL + fadeR)) * 100}%, transparent)`,
          opacity: 0.16,
        }} />
        {hist && <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${BINS} 1`} preserveAspectRatio="none">
          {[...hist].map((n, i) => {
            const h = Math.min(1, Math.sqrt(n / top)) * 0.86, mid = (i + 0.5) / BINS
            return <rect key={i} x={i + 0.1} y={1 - h} width={0.8} height={h} className={cx('fill-current', mid >= near && mid <= far ? 'text-accent/80' : 'text-dim/50')} />
          })}
        </svg>}
        {[near, far].map((v, i) => <div key={i} data-front-handle={i ? 'far' : 'near'} className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-accent" style={{ left: pct(Math.min(Math.max(v, 0.002), 0.998)) }} />)}
        {!hist && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10.5px] text-dim">Глубина кадра считается</span>}
      </div>
      <div className="flex justify-between pt-0.5 text-[10px] text-dim select-none"><span>ближе</span><span>дальше</span></div>
      <div className="flex items-center gap-1.5 pt-1 text-[11px] text-muted">
        <span>от</span>
        <NumberField value={near} step={0.005} mul={100} unit="%" digits={0} min={0} max={1} disabled={locked} title="Ближний край зоны" className="w-[46px]" onChange={(v) => set({ near: Math.min(v, far), far })} />
        <span>до</span>
        <NumberField value={far} step={0.005} mul={100} unit="%" digits={0} min={0} max={1} disabled={locked} title="Дальний край зоны" className="w-[46px]" onChange={(v) => set({ near, far: Math.max(v, near) })} />
        <span className="ml-auto" title="Насколько плавно эффект сходит за краями зоны">мягко</span>
        <NumberField value={soft} step={0.005} mul={100} unit="%" digits={0} min={0} max={0.5} disabled={locked} title="Плавный спад за краями зоны" className="w-[42px]" onChange={(v) => set({ soft: v })} />
        <button type="button" data-front-pick={effect.id} aria-pressed={picking} disabled={locked} onMouseDown={(e) => e.preventDefault()}
          onClick={() => useEditor.setState({ fxEdit: picking ? null : { clipId: clip.id, effectId: effect.id, zone: true }, maskSel: null })}
          title={picking ? 'Готово (Esc)' : 'Взять с холста: клик по предмету — зона на его глубине'}
          className={cx('flex h-[22px] w-[22px] shrink-0 items-center justify-center transition-colors disabled:opacity-40', picking ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-hover hover:text-fg')}>
          <TbColorPicker size={13} />
        </button>
      </div>
    </div>
  )
}
