/// Эффекты слоя в инспекторе: стек, порядок перетаскиванием, вкл/выкл, сброс, удаление, параметры с секундомерами. Всё строится из описания эффекта.
/// Звуковые эффекты — тот же стек и те же карточки в разделе «Звук», без масок и правки на холсте.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { TbArrowBackUp, TbChevronRight, TbEye, TbEyeOff, TbGripVertical, TbPlus, TbScan, TbTrash } from '../ui/icons'
import { AUDIO_FX, fxInfo, isAudioFx } from '../../lib/audioFx'
import { AUDIO_CATEGORIES } from '../../lib/audioFx/types'
import { SoundLooksButton } from './SoundLooks'
import { addSelectedEffect } from '../../lib/effectSelection'
import { EqGraph } from './EqGraph'
import { outlineTargets } from '../../lib/knockout'
import { setEffectData, canBackdrop, fxPresetIndex, presetValues, setFxEdit, setFxPreview } from '../../lib/effects'
import { applySelectedFxPreset, moveSelectedEffect, removeSelectedEffect, resetSelectedEffect, setSelectedEffectEnabled, setSelectedFxTarget } from '../../lib/effectSelection'
import { fxPath, proximityMixPath } from '../../lib/props'
import { useEditor } from '../../store/editor'
import { setFxCollapsed, useFxCollapsed } from '../../lib/fxCollapsed'
import { effectiveLocked } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import type { Clip, Effect } from '../../lib/types'
import { ContextMenu, type MenuItem } from '../timeline/menus'
import { FieldRow, Select, Disclosure, cx, SEG_SM, SEG_ON, SEG_OFF } from '../ui/controls'
import { FX_BODY } from './ColorCards'
import { MaskGlyph, MaskList, MaskTools } from './MasksPanel'
import { EffectParams, VignetteLink } from './EffectParams'
import { PropLine, usePropValue } from './PropControls'
import { CounterCard } from '../text/CounterFields'
import { DepthStatus } from './DepthStatus'
import { REVEAL_NEAR } from '../../render/effects/reveal'
import { canRide, FRONT_PASS, isFrontHost, frontPassOf, frontWhen, whenName } from '../../lib/depthFront'
import { DepthFrontList } from './DepthFrontFields'

function Tool({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-dim transition-colors hover:bg-hover hover:text-fg">
      {children}
    </button>
  )
}

/** Готовые виды эффекта: строка сверху карточки. Своих данных нет — выбранный вид узнаётся по значениям. */
function FxPresets({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const presets = fxInfo(effect.type)?.presets
  // «Проходит» своего вида не имеет: готовые виды перехода ему ни к чему
  const passOnly = Math.round((usePropValue(clip, fxPath(effect.type, effect.id, 'dir')) as number | undefined) ?? 0) === 2 && effect.type === FRONT_PASS
  if (!presets || passOnly) return null
  const current = fxPresetIndex(clip, effect)
  if (presets.every((p) => p.id)) return <FxPresetGallery clip={clip} effect={effect} current={current} locked={locked} />
  return (
    <FieldRow label="Пресет">
        <Select data-fx-preset={effect.id} aria-label="Пресет" title="Готовый вид: ставит параметры разом, дальше их можно менять" value={current} disabled={locked} onChange={(e) => applySelectedFxPreset(clip.id, effect.id, Number(e.target.value))} className="w-[140px]">
          {current < 0 && <option value={-1} disabled>Свой</option>}
          {presets.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </Select>
    </FieldRow>
  )
}

/** Пресеты плитками с миниатюрой: наведение показывает вид на холсте, клик ставит его одним шагом */
function FxPresetGallery({ clip, effect, current, locked }: { clip: Clip; effect: Effect; current: number; locked: boolean }) {
  const presets = fxInfo(effect.type)!.presets!
  useEffect(() => () => setFxPreview(null), [clip.id, effect.id])
  const preview = (i: number) => {
    if (locked) return
    const values = presetValues(clip, effect, i)
    if (values) setFxPreview({ clipId: clip.id, values: Object.fromEntries(Object.entries(values).map(([path, p]) => [path, p.v])) })
  }
  return (
    <div data-fx-presets={effect.id} aria-label="Пресеты" className="ascii-presets mb-2 flex gap-1 overflow-x-auto pt-1 pb-1" onMouseLeave={() => setFxPreview(null)}>
      {presets.map((p, i) => <button type="button" key={p.id} data-fx-preset-tile={p.id} aria-label={`Пресет: ${p.label}`} aria-pressed={current === i} disabled={locked}
        title={`${p.label} · наведи для просмотра, нажми для применения`} onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => preview(i)} onMouseLeave={() => setFxPreview(null)} onFocus={() => preview(i)} onBlur={() => setFxPreview(null)}
        onClick={() => { setFxPreview(null); applySelectedFxPreset(clip.id, effect.id, i) }}
        className={cx('flex w-[76px] shrink-0 flex-col items-center gap-1 p-1 transition-colors disabled:opacity-40', current === i ? 'bg-accent/15 text-fg ring-1 ring-accent/60 ring-inset' : 'text-muted hover:bg-hover hover:text-fg')}>
        <img src={`/fx-presets/${effect.type}/${p.id}.webp`} width={56} height={56} alt="" draggable={false} className="h-14 w-14 rounded-[2px] bg-field object-cover" />
        <span className="w-full truncate text-center text-[10px] leading-4">{p.label}</span>
      </button>)}
    </div>
  )
}

function EffectCard({ clip, effect, onGrip, dragging }: { clip: Clip; effect: Effect; onGrip: (e: RPointerEvent<HTMLElement>) => void; dragging: boolean }) {
  // Свёрнутость запоминается по id эффекта: только вид панели, не правка проекта
  const open = !useFxCollapsed((s) => !!s.ids[effect.id])
  const setOpen = (v: boolean) => setFxCollapsed([effect.id], !v)
  const cardRef = useRef<HTMLDivElement>(null)
  const [highlighted, setHighlighted] = useState(false)
  const reveal = useEditor((state) => state.inspectorEffect?.clipId === clip.id && state.inspectorEffect.effectId === effect.id ? state.inspectorEffect : null)
  useEffect(() => {
    if (!reveal) {
      setHighlighted(false)
      return
    }
    setOpen(true)
    let animation: Animation | undefined
    const frame = requestAnimationFrame(() => {
      const card = cardRef.current
      const panel = card?.closest('[data-effects-scroll], [data-inspector-scroll], [data-anim-scroll]')
      if (!card || !(panel instanceof HTMLElement)) return
      panel.scrollTo({ top: panel.scrollTop + card.getBoundingClientRect().top - panel.getBoundingClientRect().top - Math.min(120, panel.clientHeight * 0.2), behavior: 'smooth' })
      animation = card.animate([{ boxShadow: '0 0 0 1px color-mix(in srgb, var(--color-accent) 70%, transparent)' }, { boxShadow: '0 0 0 1px var(--color-line)' }], { duration: 1100, easing: 'ease-out' })
      setHighlighted(true)
      animation.onfinish = () => setHighlighted(false)
    })
    return () => {
      cancelAnimationFrame(frame)
      animation?.cancel()
    }
  }, [reveal])
  const masked = !!effect.masks?.length
  const maskActive = clip.fxOn && effect.enabled && !!effect.masks?.some(m => m.enabled)
  const [masksOpen, setMasksOpen] = useState(masked)
  const def = effectDef(effect.type)
  const audio = isAudioFx(effect.type)
  const onCanvas = useEditor((s) => s.fxEdit?.clipId === clip.id && s.fxEdit.effectId === effect.id && s.selection[s.selection.length - 1] === clip.id)
  const vignette = usePropValue(clip, fxPath(effect.type, effect.id, 'vignette')) as number
  const canvas = (def?.canvas?.vignette && vignette >= 0.5) || !!def?.canvas?.center || !!def?.canvas?.dial || !!def?.canvas?.zones || !!def?.canvas?.pick
  const pattern = usePropValue(clip, fxPath(effect.type, effect.id, 'rvPattern')) as number | undefined
  const depthReveal = (clip.kind === 'video' || clip.kind === 'image') && Math.round(pattern ?? 0) >= REVEAL_NEAR
  const Body = FX_BODY[effect.type]
  const pass = canRide(effect.type) ? frontPassOf(clip, effect) : undefined
  const passDir = Math.round((usePropValue(clip, fxPath(FRONT_PASS, pass?.id ?? '', 'dir')) as number | undefined) ?? 0)
  return (
    <div ref={cardRef} data-effect={effect.id} data-effect-focused={highlighted ? '' : undefined} className={cx('rounded-[4px] bg-raised/60 ring-1 ring-line', dragging && 'ring-accent/70', !effect.enabled && 'opacity-60')}>
      <div className="flex h-[30px] items-center gap-0.5 pr-1 pl-0.5">
        <span data-effect-grip="" title="Тяни — порядок в стеке" className="flex h-full w-[18px] shrink-0 cursor-grab touch-none items-center justify-center text-dim hover:text-fg active:cursor-grabbing" onPointerDown={onGrip}>
          <TbGripVertical size={13} />
        </span>
        <button type="button" title={open ? 'Свернуть параметры' : 'Показать параметры'} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1 text-left text-[12px] font-medium select-none">
          <TbChevronRight size={12} className={cx('shrink-0 text-dim transition-transform duration-100', open && 'rotate-90')} />
          <span className="truncate">{fxInfo(effect.type)?.name ?? effect.type}</span>
        </button>
        {pass && <button type="button" data-effect-front={effect.id} onMouseDown={(e) => e.preventDefault()} onClick={() => useEditor.setState({ inspectorEffect: { clipId: clip.id, effectId: pass.id } })}
          title={pass.type === 'depthZone' ? 'Настроить зону и силу в «Эффектах по глубине»' : `Эффект «Перехода по глубине»: ${whenName(passDir, frontWhen(effect.front!)).toLowerCase()}, ${Math.round(effect.front!.near * 100)}–${Math.round(effect.front!.far * 100)}% глубины. Настройка — в карточке перехода`}
          className="shrink-0 px-1 text-[10.5px] text-dim transition-colors hover:text-fg">{pass.type === 'depthZone' ? 'по глубине' : 'в переходе'}</button>}
        {!audio && !effect.proximity && effect.type !== 'depthZone' && effect.type !== 'knockout' && effect.type !== 'stabilize' && <span className="relative" data-effect-masks="">
          <button type="button" data-effect-mask-button="" data-tone="cyan" data-active={maskActive} aria-expanded={masksOpen}
            title={masked ? 'Маски эффекта: действует только внутри' : 'Маска эффекта: действовать только в части слоя'} onMouseDown={e => e.preventDefault()} onClick={() => setMasksOpen(!masksOpen)}
            className="state-icon relative flex h-[22px] w-[22px] shrink-0 items-center justify-center text-dim transition-colors">
            <MaskGlyph size={13} />
            {masked && <span data-effect-mask-dot="" className="pointer-events-none absolute top-[3px] right-[3px] h-[5px] w-[5px] rounded-full bg-current" />}
          </button>
        </span>}
        {canvas && !effect.proximity && <button type="button" data-fx-canvas={effect.id} data-tone="orange" aria-pressed={onCanvas} title={onCanvas ? 'Скрыть форму на холсте (Esc)' : 'Править форму на холсте'} onMouseDown={(e) => e.preventDefault()} onClick={() => setFxEdit(clip.id, onCanvas ? null : effect.id)} className="state-icon flex h-[22px] w-[22px] shrink-0 items-center justify-center text-dim transition-colors"><TbScan size={13} /></button>}
        <Tool title={effect.enabled ? 'Выключить эффект' : 'Включить эффект'} onClick={() => setSelectedEffectEnabled(clip.id, effect.id, !effect.enabled)}>
          {effect.enabled ? <TbEye size={13} /> : <TbEyeOff size={13} />}
        </Tool>
        <Tool title="Сбросить параметры" onClick={() => resetSelectedEffect(clip.id, effect.id)}>
          <TbArrowBackUp size={12} />
        </Tool>
        <Tool title="Удалить эффект" onClick={() => removeSelectedEffect(clip.id, effect.id)}>
          <TbTrash size={13} />
        </Tool>
      </div>
      {masksOpen && !audio && (
        <div className="mx-2 mb-1.5 space-y-1 rounded-[3px] bg-field/40 p-1.5 ring-1 ring-line" data-effect-mask-panel="">
          <div className="flex h-[22px] items-center gap-1 pl-1 text-[11px] text-muted select-none">
            <span className="flex-1">Где действует</span>
            <MaskTools clip={clip} effectId={effect.id} />
          </div>
          <MaskList clip={clip} effectId={effect.id} />
        </div>
      )}
      {open && (
        <div className="pr-2 pb-1.5 pl-4">
          {effect.type === 'colorCorrect' && (
            <button data-grade-open="" className="my-1 flex h-7 w-full items-center justify-center gap-2 bg-accent-soft text-xs text-num hover:bg-accent/25"
              onClick={() => useEditor.setState(s => ({ gradeEdit: s.gradeEdit === effect.id ? null : effect.id }))}>
              <span className="grade-spectrum size-4 rounded-full" /> Панель цвета
            </button>
          )}
          {(def?.depthMap || depthReveal) && <DepthStatus clip={clip} />}
          {effect.proximity && <PropLine clipId={clip.id} variant="inspector" path={proximityMixPath(effect)} />}
          <FxPresets clip={clip} effect={effect} />
          {effect.type === 'a-eq' && <EqGraph clip={clip} effect={effect} />}
          {effect.type === 'knockout' && <OutlineTarget clip={clip} effect={effect} />}
          {Body ? <Body clip={clip} effect={effect}><EffectParams clip={clip} effect={effect} /></Body> : <EffectParams clip={clip} effect={effect} extra={isFrontHost(effect.type) ? <DepthFrontList clip={clip} effect={effect} /> : undefined} />}
          {effect.type in FX_BODY && effect.type !== 'ascii' && <EffectParams clip={clip} effect={effect} only="Переход" />}
          {effect.vignetteFrom && effect.type !== 'ascii' && <Disclosure title="Форма виньетки"><VignetteLink clip={clip} effect={effect} /></Disclosure>}
        </div>
      )}
    </div>
  )
}

/** Карточки эффектов одного рода: порядок перетаскиванием за ручку, индекс — среди эффектов этого рода. */
export function EffectStack({ clip, list }: { clip: Clip; list: Effect[] }) {
  const [held, setHeld] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const grip = (e: RPointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setHeld(id)
    const move = (ev: PointerEvent) => {
      const el = listRef.current
      if (!el) return
      const cards = [...el.querySelectorAll<HTMLElement>(':scope > [data-effect]')]
      // Индекс снизу вверх совпадает с порядком сверху вниз в панели: первый обрабатывается первым
      let index = cards.length - 1
      for (let i = 0; i < cards.length; i++) {
        const r = cards[i].getBoundingClientRect()
        if (ev.clientY < r.top + r.height / 2) {
          index = i
          break
        }
      }
      moveSelectedEffect(clip.id, id, index)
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

  if (!list.length) return null
  return (
    <div ref={listRef} className="space-y-1.5">
      {list.map((e) => (
        <EffectCard key={e.id} clip={clip} effect={e} dragging={held === e.id} onGrip={(ev) => grip(ev, e.id)} />
      ))}
    </div>
  )
}

function AddButton({ label, title, items, data }: { label: string; title: string; items: () => MenuItem[]; data: Record<string, string> }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  return (
    <>
      <button
        type="button"
        {...data}
        title={title}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left, y: r.bottom + 4, items: items() })
        }}
        className="flex h-[30px] w-full items-center justify-center gap-1.5 text-[12px] font-medium text-muted ring-1 ring-line transition-colors hover:bg-hover hover:text-fg"
      >
        <TbPlus size={13} /> {label}
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  )
}

export function EffectsPanel({ clip }: { clip: Clip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const visual = clip.effects.filter((e) => !e.proximity && !isAudioFx(e.type))
  return (
    <div className="space-y-2">
      {visual.some(e => e.type !== 'knockout') && canBackdrop(clip) && (
        <FieldRow label="Применять к">
          <div className={cx('flex gap-0.5', SEG_SM)}>
            {(['self', 'back'] as const).map((target) => <button key={target} type="button" data-fx-target={target} aria-pressed={clip.fxTarget === target} disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={() => setSelectedFxTarget(clip.id, target)} className={cx('h-[22px] px-3 text-[11.5px] transition-colors disabled:opacity-40', clip.fxTarget === target ? SEG_ON : SEG_OFF)}>{target === 'self' ? 'Слою' : 'Фону'}</button>)}
          </div>
        </FieldRow>
      )}
      {clip.kind === 'text' && clip.counter && <CounterCard clip={clip} />}
      <EffectStack clip={clip} list={visual} />
    </div>
  )
}

/** Меню звуковых эффектов по разделам */
export const audioMenu = (clipId: string): MenuItem[] =>
  AUDIO_CATEGORIES.flatMap((title) => [{ title }, ...AUDIO_FX.filter((d) => d.category === title).map((d): MenuItem => ({ label: d.name, effectType: d.type, onClick: () => addSelectedEffect(clipId, d.type) }))])

/** Звуковые эффекты слоя: та же карточка, свой список и своё меню; рядом — готовые звуки. */
export function AudioEffectsPanel({ clip }: { clip: Clip }) {
  const list = clip.effects.filter((e) => isAudioFx(e.type))
  return (
    <div className="space-y-2">
      <EffectStack clip={clip} list={list} />
      <div className="grid grid-cols-2 gap-1.5">
        <AddButton label="Звуковой эффект" title="Добавить звуковой эффект: обрабатывает звук слоя по порядку сверху вниз" items={() => audioMenu(clip.id)} data={{ 'data-add-audio-effect': '' }} />
        <SoundLooksButton clip={clip} />
      </div>
    </div>
  )
}

function OutlineTarget({ clip, effect }: { clip: Clip; effect: Effect }) {
  const clips = useEditor(s => s.clips)
  const rows = outlineTargets(clips, clip)
  const track = String(effect.data ?? '')
  return <FieldRow label="Вырезать из" title="Вырез вокруг этого слоя открывает фон под выбранным слоем">
    <Select data-outline-target="" aria-label="Вырезать из" className="w-[165px]" value={track}
      disabled={effectiveLocked(clips, clip)} onChange={e => setEffectData(clip.id, effect.id, e.target.value)}>
      <option value="">Всех слоёв ниже</option>
      {track && !rows.some(r => r.id === track) && <option value={track}>Слой недоступен</option>}
      {rows.map((r, i) => <option key={r.id} value={r.id}>{i + 1}. {r.clips.find(c => c.start < clip.start + clip.duration && c.start + c.duration > clip.start)?.name ?? r.clips[0].name}</option>)}
    </Select>
  </FieldRow>
}
