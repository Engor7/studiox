/// Общие строки параметров и связь форм виньеток для стандартных и собственных карточек.
import { Fragment, type ReactNode } from 'react'
import { TbCurrentLocation, TbPlayerPlay } from '../ui/icons'
import { ColorDice } from './ColorDice'
import { effectColors } from '../../lib/randomColors'
import { isDynamic } from '../../lib/behaviors'
import { setFxEdit, setVignetteLink } from '../../lib/effects'
import { fxPath, shownFxDefs, type PropDef } from '../../lib/props'
import { lfAt, newKeyId } from '../../lib/anim'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import type { Clip, Effect } from '../../lib/types'
import { FieldRow, Select, Disclosure, cx } from '../ui/controls'
import { hasMotionPresets, MotionPresets } from './MotionPresets'
import { PropLine, usePropValue } from './PropControls'

export function ParamRows({ clip, defs, palette }: { clip: Clip; defs: PropDef[]; palette?: string[] }) {
  return defs.map((d) => (
    <Fragment key={d.path}>
      <div className="min-h-[28px]"><PropLine clipId={clip.id} path={d.path} variant="inspector" /></div>
      {palette && d.path === palette.at(-1) && <ColorDice clip={clip} paths={palette} />}
    </Fragment>
  ))
}

/** Значение отличается от начального или анимировано: такую группу не сворачивать. */
function isChanged(clip: Clip, d: PropDef) {
  const p = clip.props[d.path]
  return !!p && (isDynamic(p) || JSON.stringify(p.v) !== JSON.stringify(d.def))
}

/** Параметры подряд с одной группой — под одним подзаголовком. */
function groupParams(defs: PropDef[]) {
  const parts: { group?: string; defs: PropDef[] }[] = []
  for (const d of defs) {
    const last = parts[parts.length - 1]
    if (last && last.group === d.group) last.defs.push(d)
    else parts.push({ group: d.group, defs: [d] })
  }
  return parts
}

/**
 * only — одна группа: у собственных карточек остальные параметры свои, а общий «Переход» нет. skip — ключи, которые карточка показывает сама.
 * extra — своё содержимое карточки после основных строк, перед свёрнутыми группами
 */
export function EffectParams({ clip, effect, only, skip, extra }: { clip: Clip; effect: Effect; only?: string; skip?: string[]; extra?: ReactNode }) {
  const own = (d: PropDef) => !!skip?.includes(d.path.slice(d.path.lastIndexOf('.') + 1))
  const palette = effectColors(clip, effect)
  const parts = groupParams(shownFxDefs(clip, effect).filter((d) => (!only || d.group === only) && !own(d)))
  const firstGroup = parts.findIndex((p) => p.group)
  const at = !extra ? -1 : firstGroup < 0 ? parts.length : firstGroup
  const rows = parts.map((part) =>
    part.group ? (
      <Disclosure key={part.group} title={part.group} defaultOpen={!part.defs[0].closed || part.defs.some((d) => isChanged(clip, d))}>
        {part.group === 'Форма виньетки' && <VignetteLink clip={clip} effect={effect} />}
        {part.group === 'Движение' && hasMotionPresets(effect.type) && <MotionPresets clip={clip} effect={effect} />}
        {part.group === 'Переход' && <RevealSweep clip={clip} effect={effect} />}
        <ParamRows clip={clip} defs={part.defs} palette={palette} />
      </Disclosure>
    ) : <Fragment key={part.defs[0].path}>
      <ParamRows clip={clip} defs={part.defs} palette={palette} />
      {!effect.proximity && placeAfter(effect, part.defs) && <PlacePoint clip={clip} effect={effect} />}
      {effect.type === 'depthPass' && part.defs.some((d) => d.path.endsWith('.start')) && <PassStartHere clip={clip} effect={effect} />}
    </Fragment>,
  )
  if (at >= 0) rows.splice(at, 0, <Fragment key="extra">{extra}</Fragment>)
  return rows
}

/** «Проходит»: начало хода — кадр под плейхедом в шкале слоя (её разрез не сдвигает) */
function PassStartHere({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const here = () => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    const path = fxPath(effect.type, effect.id, 'start')
    s.updateClip(clip.id, { props: { ...clip.props, [path]: { v: Math.max(0, Math.round(lfAt(clip, s.time, fps)) / fps), keys: [] } } })
  }
  return (
    <div className="flex justify-end pb-1">
      <button type="button" data-pass-start-here={effect.id} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={here}
        title="Фронт тронется с кадра под плейхедом" className="flex h-[20px] items-center gap-1 px-1.5 text-[11px] text-dim transition-colors hover:bg-hover hover:text-fg disabled:opacity-40">
        <TbPlayerPlay size={11} />С плейхеда
      </button>
    </div>
  )
}

/** Точку эффекта ставят на холсте (волна): маленькая кнопка сразу под её полями */
const placeAfter = (effect: Effect, defs: { path: string }[]) => {
  const center = effectDef(effect.type)?.canvas?.center
  return !!center?.place && defs.some((d) => d.path.endsWith(`.${center.y}`))
}

/** Ход всплеска ключами от плейхеда: 0% → 100% за LAUNCH секунд с плавным замедлением, одним шагом отмены */
const LAUNCH = 3
function launch(clip: Clip, effect: Effect) {
  const s = useEditor.getState(), fps = s.project.fps || 30
  const f = Math.round(lfAt(clip, s.time, fps)), path = fxPath(effect.type, effect.id, 'progress')
  const ease = { kind: 'bezier' as const, x1: 0.2, y1: 0.45, x2: 0.35, y2: 1 }
  const keys = [{ id: newKeyId(), f, v: 0, ease }, { id: newKeyId(), f: f + Math.round(LAUNCH * fps), v: 1, ease: { kind: 'linear' as const } }]
  s.updateClip(clip.id, { props: { ...clip.props, [path]: { v: 0, keys } } })
}

/**
 * Появление и исчезновение через эффект: «Появление» доходит до 100% быстрее, «Снятие» идёт следом и дольше —
 * эффект прокатывается волной и открывает слой. Исчезновение — то же назад во времени. Секунды; хвост клипа короче — ход сжимается
 */
const SWEEP = { in: [0, 0.8], out: [0.35, 1.5] } as const
const SWEEP_EASE = { kind: 'bezier' as const, x1: 0.4, y1: 0, x2: 0.2, y2: 1 }

/** Ключи «Появления» и «Снятия» с плейхеда одним шагом отмены. Прежние ключи этих двух параметров внутри хода заменяются */
export function sweepReveal(clip: Clip, effect: Effect, vanish: boolean) {
  const s = useEditor.getState(), fps = s.project.fps || 30
  const f0 = Math.round(lfAt(clip, s.time, fps)), end = Math.round(lfAt(clip, clip.start + clip.duration, fps))
  const k = Math.min(1, Math.max(0.1, (end - f0) / fps / SWEEP.out[1]))
  const at = (t: number) => f0 + Math.round(t * k * fps)
  const T = SWEEP.out[1]
  // Исчезновение — зеркало появления во времени: сначала эффект возвращается на слой, потом сходит сам
  const ramp = ([a, b]: readonly [number, number]) => (vanish ? [{ f: at(T - b), v: 1 }, { f: at(T - a), v: 0 }] : [{ f: at(a), v: 0 }, { f: at(b), v: 1 }])
  const props = { ...clip.props }
  for (const [key, span] of [['rvIn', SWEEP.in], ['rvOut', SWEEP.out]] as const) {
    const path = fxPath(effect.type, effect.id, key)
    const added = ramp(span)
    const keys = (props[path]?.keys ?? []).filter((x) => x.f < at(0) || x.f > at(T))
    keys.push(...added.map((x) => ({ id: newKeyId(), f: x.f, v: x.v, ease: SWEEP_EASE })))
    keys.sort((a, b) => a.f - b.f)
    props[path] = { ...props[path], v: keys[0].v, keys }
  }
  s.updateClip(clip.id, { props })
}

export function RevealSweep({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const button = 'flex h-[20px] items-center gap-1 px-1.5 text-[11px] text-dim transition-colors hover:bg-hover hover:text-fg disabled:opacity-40'
  return (
    <div className="flex justify-end gap-1 pb-1">
      <button type="button" data-fx-sweep-in={effect.id} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={() => sweepReveal(clip, effect, false)}
        title="Ключи с плейхеда: слой собирается из эффекта, эффект сходит волной следом" className={button}>
        <TbPlayerPlay size={11} />Появление
      </button>
      <button type="button" data-fx-sweep-out={effect.id} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={() => sweepReveal(clip, effect, true)}
        title="Ключи с плейхеда: эффект накрывает слой волной и уходит вместе с ним" className={button}>
        <TbPlayerPlay size={11} />Исчезновение
      </button>
    </div>
  )
}

/** Цветная волна с плейхеда: «Начало» — кадр под плейхедом в шкале слоя, длина хода прежняя. Одним шагом отмены */
function startHere(clip: Clip, effect: Effect, start: number, end: number) {
  const s = useEditor.getState(), fps = s.project.fps || 30
  const at = Math.round(lfAt(clip, s.time, fps)) / fps, len = end > start ? end - start : 3
  const path = (k: string) => fxPath(effect.type, effect.id, k)
  s.updateClip(clip.id, { props: { ...clip.props, [path('start')]: { v: at, keys: [] }, [path('end')]: { v: at + len, keys: [] } } })
}

function PlacePoint({ clip, effect }: { clip: Clip; effect: Effect }) {
  const onCanvas = useEditor((s) => s.fxEdit?.clipId === clip.id && s.fxEdit.effectId === effect.id && s.selection[s.selection.length - 1] === clip.id)
  const form = usePropValue(clip, fxPath(effect.type, effect.id, 'form')) as number
  const splash = effect.type === 'ripple' && Math.round(form) === 2
  const wave = effect.type === 'colorWave'
  const shape = !!effectDef(effect.type)?.canvas?.lens
  const start = usePropValue(clip, fxPath(effect.type, effect.id, 'start')) as number
  const end = usePropValue(clip, fxPath(effect.type, effect.id, 'end')) as number
  return (
    <div className="flex justify-end gap-1 pb-1">
      {wave && <button type="button" data-fx-start-here={effect.id} onMouseDown={(e) => e.preventDefault()} onClick={() => startHere(clip, effect, start, end)}
        title="Начало волны — на плейхеде, длина прежняя"
        className="flex h-[20px] items-center gap-1 px-1.5 text-[11px] text-dim transition-colors hover:bg-hover hover:text-fg">
        <TbPlayerPlay size={11} />С плейхеда
      </button>}
      {splash && <button type="button" data-fx-launch={effect.id} onMouseDown={(e) => e.preventDefault()} onClick={() => launch(clip, effect)}
        title={`Ключи «Хода» от плейхеда: волна расходится за ${LAUNCH} с, плавно замедляясь`}
        className="flex h-[20px] items-center gap-1 px-1.5 text-[11px] text-dim transition-colors hover:bg-hover hover:text-fg">
        <TbPlayerPlay size={11} />Пустить
      </button>}
      <button type="button" data-fx-place-button={effect.id} aria-pressed={onCanvas} onMouseDown={(e) => e.preventDefault()} onClick={() => setFxEdit(clip.id, onCanvas ? null : effect.id)}
        title={onCanvas ? 'Готово (Esc)' : shape ? 'Линза на холсте: двигать, размер, стороны и поворот' : 'Точка на холсте: тяни маркер или кликни, куда поставить'}
        className={cx('flex h-[20px] items-center gap-1 px-1.5 text-[11px] transition-colors', onCanvas ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-hover hover:text-fg')}>
        <TbCurrentLocation size={12} />{shape ? 'На холсте' : 'Точка'}
      </button>
    </div>
  )
}

export function VignetteLink({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const candidates = clip.effects.filter((e) => e.proximity === effect.proximity && effectDef(e.type)?.canvas?.vignette)
  if (candidates.length < 2) return null
  return (
    <FieldRow property label="Форма">
        <Select data-vignette-link={effect.id} aria-label="Форма виньетки" value={effect.vignetteFrom ?? ''} disabled={locked} onChange={(e) => setVignetteLink(clip.id, effect.id, e.target.value || null)} className="w-[140px]">
          <option value="">Своя</option>
          {candidates.filter((e) => e.id !== effect.id && !e.vignetteFrom).map((e) => <option key={e.id} value={e.id}>Как у «{effectDef(e.type)?.name}»</option>)}
        </Select>
    </FieldRow>
  )
}
