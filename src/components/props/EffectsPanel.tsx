/// Эффекты слоя в инспекторе: стек, порядок перетаскиванием, вкл/выкл, сброс, удаление, параметры с секундомерами. Всё строится из описания эффекта.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { ChevronDown, ChevronRight, Eye, EyeOff, GripVertical, Plus, RotateCcw, Scan, Trash2 } from 'lucide-react'
import { applyFxPreset, canBackdrop, fxPresetIndex, moveEffect, removeEffect, resetEffect, setEffectEnabled, setFxEdit, setFxTarget, setVignetteLink } from '../../lib/effects'
import { fxPath, shownFxDefs, type PropDef } from '../../lib/props'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import type { Clip, Effect } from '../../lib/types'
import { ContextMenu, effectMenu, type MenuItem } from '../timeline/menus'
import { SubGroup, cx } from '../ui/controls'
import { FX_BODY } from './ColorCards'
import { MaskGlyph, MaskList, MaskTools } from './MasksPanel'
import { MotionPresets } from './MotionPresets'
import { PropLine, usePropValue } from './PropControls'

function Tool({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[4px] text-dim transition-colors hover:bg-hover hover:text-fg">
      {children}
    </button>
  )
}

function ParamRows({ clip, defs }: { clip: Clip; defs: PropDef[] }) {
  return defs.map((d) => (
    <div key={d.path} className="h-[28px]">
      <PropLine clipId={clip.id} path={d.path} variant="inspector" />
    </div>
  ))
}

/** Значение отличается от начального или анимировано: такую группу не сворачивать. */
function isChanged(clip: Clip, d: PropDef) {
  const p = clip.props[d.path]
  return !!p && (p.keys.length > 0 || JSON.stringify(p.v) !== JSON.stringify(d.def))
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

function EffectParams({ clip, effect }: { clip: Clip; effect: Effect }) {
  return groupParams(shownFxDefs(clip, effect)).map((part) =>
    part.group ? (
      <SubGroup key={part.group} title={part.group} defaultOpen={!part.defs[0].closed || part.defs.some((d) => isChanged(clip, d))}>
        {part.group === 'Форма виньетки' && <VignetteLink clip={clip} effect={effect} />}
        {part.group === 'Движение' && <MotionPresets clip={clip} effect={effect} />}
        <ParamRows clip={clip} defs={part.defs} />
      </SubGroup>
    ) : <ParamRows key={part.defs[0].path} clip={clip} defs={part.defs} />,
  )
}

function VignetteLink({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const candidates = clip.effects.filter((e) => effectDef(e.type)?.canvas?.vignette)
  if (candidates.length < 2) return null
  return (
    <div className="flex h-[28px] items-center gap-2 pl-[19px] text-[12px]">
      <span className="shrink-0 text-fg/90">Форма</span>
      <div className="relative min-w-0 flex-1">
        <select data-vignette-link={effect.id} aria-label="Форма виньетки" value={effect.vignetteFrom ?? ''} disabled={locked} onChange={(e) => setVignetteLink(clip.id, effect.id, e.target.value || null)} className="h-[22px] w-full appearance-none truncate rounded-md bg-bg pr-5 pl-1.5 text-[11.5px] ring-1 ring-line outline-none focus:ring-accent/60 disabled:opacity-40">
          <option value="">Своя</option>
          {candidates.filter((e) => e.id !== effect.id && !e.vignetteFrom).map((e) => <option key={e.id} value={e.id}>Как у «{effectDef(e.type)?.name}»</option>)}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 text-dim" />
      </div>
    </div>
  )
}

/** Готовые виды эффекта: строка сверху карточки. Своих данных нет — выбранный вид узнаётся по значениям. */
function FxPresets({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const presets = effectDef(effect.type)?.presets
  if (!presets) return null
  const current = fxPresetIndex(clip, effect)
  return (
    <div className="flex h-[28px] min-w-0 items-center gap-1 text-[12px]">
      <span className="w-[15px] shrink-0" />
      <span className="min-w-0 flex-1 truncate text-fg/90 select-none">Пресет</span>
      <div className="relative mr-0.5 w-[140px] shrink-0">
        <select data-fx-preset={effect.id} aria-label="Пресет" title="Готовый вид: ставит параметры разом, дальше их можно менять" value={current} disabled={locked} onChange={(e) => applyFxPreset(clip.id, effect.id, Number(e.target.value))} className="h-[22px] w-full appearance-none truncate rounded-md bg-bg pr-5 pl-1.5 text-[11.5px] ring-1 ring-line outline-none hover:ring-line-strong focus:ring-accent/60 disabled:opacity-40">
          {current < 0 && <option value={-1} disabled>Свой</option>}
          {presets.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 text-dim" />
      </div>
      <span className="w-[45px] shrink-0" />
    </div>
  )
}

function EffectCard({ clip, effect, onGrip, dragging }: { clip: Clip; effect: Effect; onGrip: (e: RPointerEvent<HTMLElement>) => void; dragging: boolean }) {
  const [open, setOpen] = useState(true)
  const masked = !!effect.masks?.length
  const [masksOpen, setMasksOpen] = useState(masked)
  const def = effectDef(effect.type)
  const onCanvas = useEditor((s) => s.fxEdit?.clipId === clip.id && s.fxEdit.effectId === effect.id && s.selection[s.selection.length - 1] === clip.id)
  const vignette = usePropValue(clip, fxPath(effect.type, effect.id, 'vignette')) as number
  const canvas = (def?.canvas?.vignette && vignette >= 0.5) || !!def?.canvas?.center
  const Body = FX_BODY[effect.type]
  return (
    <div data-effect={effect.id} className={cx('rounded-lg bg-raised/60 ring-1 ring-line', dragging && 'ring-accent/70', !effect.enabled && 'opacity-60')}>
      <div className="flex h-[30px] items-center gap-0.5 pr-1 pl-0.5">
        <span data-effect-grip="" title="Тяни — порядок в стеке" className="flex h-full w-[18px] shrink-0 cursor-grab touch-none items-center justify-center text-dim hover:text-fg active:cursor-grabbing" onPointerDown={onGrip}>
          <GripVertical size={13} />
        </span>
        <button type="button" title={open ? 'Свернуть параметры' : 'Показать параметры'} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1 text-left text-[12px] font-medium select-none">
          <ChevronRight size={12} className={cx('shrink-0 text-dim transition-transform duration-100', open && 'rotate-90')} />
          <span className="truncate">{def?.name ?? effect.type}</span>
        </button>
        <span className="relative" data-effect-masks="">
          <Tool title={masked ? 'Маски эффекта: действует только внутри' : 'Маска эффекта: действовать только в части слоя'} onClick={() => setMasksOpen(!masksOpen)}>
            <MaskGlyph size={13} />
          </Tool>
          {masked && <span data-effect-mask-dot="" className="pointer-events-none absolute top-[3px] right-[3px] h-[5px] w-[5px] rounded-full bg-accent" />}
        </span>
        {canvas && <button type="button" data-fx-canvas={effect.id} aria-pressed={onCanvas} title={onCanvas ? 'Скрыть форму на холсте (Esc)' : 'Править форму на холсте'} onMouseDown={(e) => e.preventDefault()} onClick={() => setFxEdit(clip.id, onCanvas ? null : effect.id)} className={cx('flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[4px] transition-colors hover:bg-hover', onCanvas ? 'bg-accent/15 text-accent' : 'text-dim hover:text-fg')}><Scan size={13} /></button>}
        <Tool title={effect.enabled ? 'Выключить эффект' : 'Включить эффект'} onClick={() => setEffectEnabled(clip.id, effect.id, !effect.enabled)}>
          {effect.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
        </Tool>
        <Tool title="Сбросить параметры" onClick={() => resetEffect(clip.id, effect.id)}>
          <RotateCcw size={12} />
        </Tool>
        <Tool title="Удалить эффект" onClick={() => removeEffect(clip.id, effect.id)}>
          <Trash2 size={13} />
        </Tool>
      </div>
      {masksOpen && (
        <div className="mx-2 mb-1.5 space-y-1 rounded-md bg-bg/40 p-1.5 ring-1 ring-line" data-effect-mask-panel="">
          <div className="flex h-[22px] items-center gap-1 pl-1 text-[11px] text-muted select-none">
            <span className="flex-1">Где действует</span>
            <MaskTools clip={clip} effectId={effect.id} />
          </div>
          <MaskList clip={clip} effectId={effect.id} />
        </div>
      )}
      {open && (
        <div className="px-2 pb-1.5">
          <FxPresets clip={clip} effect={effect} />
          {Body ? <Body clip={clip} effect={effect}><EffectParams clip={clip} effect={effect} /></Body> : <EffectParams clip={clip} effect={effect} />}
          {effect.vignetteFrom && <SubGroup title="Форма виньетки"><VignetteLink clip={clip} effect={effect} /></SubGroup>}
        </div>
      )}
    </div>
  )
}

export function EffectsPanel({ clip }: { clip: Clip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [held, setHeld] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const grip = (e: RPointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setHeld(id)
    const move = (ev: PointerEvent) => {
      const list = listRef.current
      if (!list) return
      const cards = [...list.querySelectorAll<HTMLElement>('[data-effect]')]
      // Индекс снизу вверх совпадает с порядком сверху вниз в панели: первый обрабатывается первым
      let index = cards.length - 1
      for (let i = 0; i < cards.length; i++) {
        const r = cards[i].getBoundingClientRect()
        if (ev.clientY < r.top + r.height / 2) {
          index = i
          break
        }
      }
      moveEffect(clip.id, id, index)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setHeld(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return (
    <div className="space-y-2">
      {clip.effects.length > 0 && canBackdrop(clip) && (
        <div className="flex h-[28px] items-center justify-between gap-2 text-[12px]">
          <span className="text-muted">Применять к</span>
          <div className="flex rounded-md bg-bg p-0.5 ring-1 ring-line">
            {(['self', 'back'] as const).map((target) => <button key={target} type="button" data-fx-target={target} aria-pressed={clip.fxTarget === target} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={() => setFxTarget(clip.id, target)} className={cx('h-[22px] rounded px-3 text-[11.5px] transition-colors disabled:opacity-40', clip.fxTarget === target ? 'bg-hover text-fg' : 'text-dim hover:text-fg')}>{target === 'self' ? 'Слою' : 'Фону'}</button>)}
          </div>
        </div>
      )}
      {clip.effects.length > 0 && (
        <div ref={listRef} className="space-y-1.5">
          {clip.effects.map((e) => (
            <EffectCard key={e.id} clip={clip} effect={e} dragging={held === e.id} onGrip={(ev) => grip(ev, e.id)} />
          ))}
        </div>
      )}
      <button
        type="button"
        data-add-effect=""
        title="Добавить эффект на этот слой"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left, y: r.bottom + 4, items: effectMenu(clip.id) })
        }}
        className="flex h-[30px] w-full items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium text-muted ring-1 ring-line transition-colors hover:bg-hover hover:text-fg"
      >
        <Plus size={13} /> Добавить эффект
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
