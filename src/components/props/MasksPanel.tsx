/// Маски в инспекторе: у слоя — свой раздел, у эффекта — в его карточке. Кнопки видов, строка маски (глаз, режим, инверсия, удалить),
/// числа свёрнуты, порядок перетаскиванием: от него зависит вычитание и пересечение. Клик по имени — править маску на холсте.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type CSSProperties, type ReactNode } from 'react'
import { TbBrush, TbChevronRight, TbEye, TbEyeOff, TbGripVertical, TbScanEye, TbTrash } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { DrawFields } from './DrawFields'
import { setSectionOpen } from '../../lib/sectionsOpen'
import { MODE_NAMES, maskName } from '../../lib/layerMasks'
import { layerSize } from '../../lib/layerOverlay'
import { addMask, moveMask, patchMatte, removeMask, selectMask, setMatte, updateMask } from '../../lib/maskEdit'
import { matteCandidates } from '../../lib/matte'
import { maskDefs, maskPath } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, LayerMask, MaskKind, MaskMode } from '../../lib/types'
import { Disclosure, FieldRow, Select, cx } from '../ui/controls'
import { valueAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { checkpoint } from '../../lib/history'
import { NumberField } from '../ui/NumberField'
import { KeyNav, PropLine, Stopwatch } from './PropControls'
import { DepthStatus } from './DepthStatus'

const EMPTY: LayerMask[] = []

/** Значки видов — один набор (2026-12-06): поле 24, линия 1,75, фигуры в квадрате 4…20. Квадрат и круг ровные,
 *  перо — Boxicons (выбрал пользователь), линейная — рамка, залитая переходом от пустоты к сплошной книзу. */
export function MaskIcon({ kind, size = 15 }: { kind: MaskKind; size?: number }) {
  const svg = (children: ReactNode) => <svg data-mask-icon={kind} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  if (kind === 'draw') return svg(<><path d="M3 17C7 3 15 24 20 7M15 9l5-3 1 6" /><circle cx="4" cy="17" r="2" fill="currentColor" /></>)
  if (kind === 'brush') return <TbBrush size={size} strokeWidth={1.75} />
  // Перо Boxicons — залитый рисунок, линии в нём той же толщины, что у остальных
  if (kind === 'path') return svg(<path stroke="none" fill="currentColor" d="M17 17.76v-5.35l2.91-2.91L21 8.41c.38-.38.58-.88.58-1.42s-.21-1.04-.59-1.41L18.4 3c-.38-.38-.88-.58-1.41-.58s-1.04.21-1.41.59L13.8 4.8l-2.21 2.21H6.24l-3.35 12.3l1.82 1.82l12.3-3.35Zm0-13.35l2.59 2.58l-1.09 1.09l-2.59-2.59l1.08-1.08ZM7.77 9h4.65l2.09-2.09L17.1 9.5l-2.09 2.09v4.65L7 18.42l3.43-3.43h.08c.83 0 1.5-.67 1.5-1.5s-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.08L5.58 17l2.18-8.01Z" />)
  if (kind === 'rect') return svg(<rect x={4} y={4} width={16} height={16} rx={2} />)
  if (kind === 'ellipse') return svg(<circle cx={12} cy={12} r={8} />)
  // Глубина: дальний план — рамка, ближний — залитый силуэт перед ней
  if (kind === 'depth') return svg(<>
    <rect x={4} y={4} width={16} height={16} rx={2} />
    <path stroke="none" fill="currentColor" d="M12 7.6a2.6 2.6 0 1 1 0 5.2a2.6 2.6 0 1 1 0-5.2ZM6.6 20c0-3.2 2.4-5.6 5.4-5.6s5.4 2.4 5.4 5.6Z" />
  </>)
  // Линейная: та же рамка, внутри на всю её площадь переход от пустоты вверху к сплошной заливке внизу —
  // крупный перепад читается как градиент и на 15 px (2026-12-06: прежний мелкий квадрат внутри не читался)
  return svg(<>
    <defs>
      <linearGradient id="mask-linear-icon" x1="0" y1="4" x2="0" y2="20" gradientUnits="userSpaceOnUse">
        <stop offset="0.15" stopColor="currentColor" stopOpacity={0} />
        <stop offset="1" stopColor="currentColor" stopOpacity={1} />
      </linearGradient>
    </defs>
    <rect x={4} y={4} width={16} height={16} rx={2} fill="url(#mask-linear-icon)" />
  </>)
}

/** Маска, как её рисуют монтажки: кадр с окном. invert — наоборот, видно снаружи. */
export function MaskGlyph({ size = 14, invert = false }: { size?: number; invert?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.4}>
      {invert ? (
        <>
          <path d="M3 1.7h8A1.3 1.3 0 0 1 12.3 3v8A1.3 1.3 0 0 1 11 12.3H3A1.3 1.3 0 0 1 1.7 11V3A1.3 1.3 0 0 1 3 1.7ZM7 4.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 1 0 0-5.6Z" fill="currentColor" fillRule="evenodd" stroke="none" />
        </>
      ) : (
        <>
          <rect x={1.7} y={1.7} width={10.6} height={10.6} rx={1.5} />
          <circle cx={7} cy={7} r={2.8} fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  )
}

const KINDS: { kind: MaskKind; title: string }[] = [
  { kind: 'draw', title: 'Прорисовка по траектории · от руки или пером' },
  { kind: 'brush', title: 'Кисть: тяни — рисовать · ⌥ — стирать · [ ] — размер' },
  { kind: 'rect', title: 'Прямоугольная маска' },
  { kind: 'ellipse', title: 'Эллиптическая маска' },
  { kind: 'linear', title: 'Линейная маска: плавный переход, шторка' },
  { kind: 'path', title: 'Контур пером: клик — точка, тяни — ручки, клик по первой точке замыкает' },
  { kind: 'depth', title: 'По глубине: ближнее отдельно от дальнего, граница — клик по предмету на холсте' },
]

function Tool({ title, onClick, children, active, disabled, data }: { title: string; onClick: () => void; children: ReactNode; active?: boolean; disabled?: boolean; data?: Record<string, string> }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      {...data}
      className={cx('flex h-[22px] w-[22px] shrink-0 items-center justify-center transition-colors disabled:opacity-30', active ? 'text-accent' : 'text-dim enabled:hover:bg-hover enabled:hover:text-fg')}
    >
      {children}
    </button>
  )
}

/** Кнопки видов: маска появляется по центру слоя и сразу выбрана. */
export function MaskTools({ clip, effectId = null }: { clip: Clip; effectId?: string | null }) {
  const project = useEditor((s) => s.project)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  return (
    <div className="flex items-center gap-0.5" data-mask-tools={effectId ?? 'layer'}>
      {KINDS.filter(({ kind }) => kind !== 'depth' || clip.kind === 'video' || clip.kind === 'image').map(({ kind, title }) => (
        <Tool key={kind} title={title} disabled={locked} data={{ 'data-mask-add': kind }} onClick={() => {
          if (kind === 'draw' && !effectId) setSectionOpen('Маски', true)
          addMask(clip.id, kind, layerSize(clip, project, !!effectId), effectId)
        }}>
          <MaskIcon kind={kind} />
        </Tool>
      ))}
    </div>
  )
}

function MaskRow({ clip, mask, onGrip, dragging }: { clip: Clip; mask: LayerMask; onGrip: (e: RPointerEvent<HTMLElement>) => void; dragging: boolean }) {
  const coverage = useEditor(s => s.showMaskCoverage)
  const selected = useEditor((s) => s.maskSel?.maskId === mask.id && s.maskSel.clipId === clip.id)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const [open, setOpen] = useState(selected)
  const activeDraw = useEditor(s => mask.kind === 'draw' && s.maskSel?.tool ? s.maskSel.maskId : null)
  useEffect(() => { if (activeDraw) setOpen(activeDraw === mask.id) }, [activeDraw, mask.id])
  const path = maskPath(mask.id, 'path')
  const drawing = mask.kind === 'path' && !mask.closed
  return (
    <div data-mask={mask.id} className={cx('ring-1 transition-colors', selected ? 'bg-accent/[0.07] ring-accent/50' : 'ring-line', dragging && 'ring-accent/70', !mask.enabled && 'opacity-60')}>
      <Disclosure title={maskName(clip, mask)} open={open} onOpenChange={setOpen} header={() => <div className="flex h-[28px] items-center gap-0.5 pr-0.5">
        {/* Выбор на холсте и числа — одним кликом: правишь маску — видишь её числа */}
        <button
          type="button"
          data-mask-name=""
          aria-expanded={open}
          title={selected ? 'Снять выбор и свернуть' : 'Править маску на холсте, показать числа'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (mask.kind === 'draw' && open) {
              if (selected) selectMask(clip.id, null)
              setOpen(false)
              return
            }
            selectMask(clip.id, selected ? null : mask.id)
            setOpen(!selected)
          }}
          className={cx('flex min-w-0 flex-1 items-center gap-1 text-left text-[11.5px] select-none', selected ? 'text-fg' : 'text-fg/85 hover:text-fg')}
        >
          <TbChevronRight data-disclosure-arrow="" size={12} className={cx('mx-[1.5px] shrink-0 text-dim transition-transform duration-100', open && 'rotate-90')} />
          <span className={cx('shrink-0', selected ? 'text-accent' : 'text-dim')}>
            <MaskIcon kind={mask.kind} size={13} />
          </span>
          <span className="truncate">{maskName(clip, mask)}</span>
          {drawing && <span className="shrink-0 text-[10px] text-accent">рисуется</span>}
        </button>
        {mask.kind === 'path' && <Stopwatch clip={clip} path={path} disabled={locked} />}
        {mask.kind === 'path' && <KeyNav clip={clip} path={path} disabled={locked} compact />}
        <span data-mask-grip="" title="Тяни — порядок масок" className="flex h-full w-[18px] shrink-0 cursor-grab touch-none items-center justify-center text-dim hover:text-fg active:cursor-grabbing" onPointerDown={onGrip}>
          <TbGripVertical size={12} />
        </span>
        <div className="relative shrink-0">
          <Select
            value={mask.mode}
            disabled={locked}
            aria-label="Как маска складывается с остальными"
            title="Как маска складывается с теми, что выше"
            data-mask-mode=""
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => updateMask(clip.id, mask.id, { mode: e.target.value as MaskMode })}
            className={mask.kind === 'draw' ? 'w-[102px]' : 'w-[76px]'}
          >
            {(Object.keys(MODE_NAMES) as MaskMode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_NAMES[m]}
              </option>
            ))}
          </Select>
        </div>
        <Tool title={mask.invert ? 'Инверсия включена: видно снаружи' : 'Инверсия: видно снаружи маски'} active={mask.invert} disabled={locked} data={{ 'data-mask-invert': '' }} onClick={() => updateMask(clip.id, mask.id, { invert: !mask.invert })}>
          <MaskGlyph size={13} invert />
        </Tool>
        <Tool title={mask.enabled ? 'Выключить маску' : 'Включить маску'} disabled={locked} data={{ 'data-mask-eye': '' }} onClick={() => updateMask(clip.id, mask.id, { enabled: !mask.enabled })}>
          {mask.enabled ? <TbEye size={13} /> : <TbEyeOff size={13} />}
        </Tool>
        <Tool title="Удалить маску" disabled={locked} data={{ 'data-mask-delete': '' }} onClick={() => removeMask(clip.id, mask.id)}>
          <TbTrash size={13} />
        </Tool>
      </div>}>
        <div className={cx('pb-1', mask.kind === 'brush' && 'px-1.5')}>
          {mask.kind === 'draw' ? <DrawFields clip={clip} mask={mask} locked={locked} /> :
          <button type="button" data-mask-coverage-toggle="" aria-pressed={selected && coverage} title="Подсветить область выбранной маски на холсте" className={cx('flex h-7 items-center gap-1.5 text-[10.5px] transition-colors hover:text-fg', selected && coverage ? 'text-accent' : 'text-dim')} onClick={() => {
            const showMaskCoverage = !selected || !coverage
            useEditor.setState({ showMaskCoverage })
            if (showMaskCoverage) selectMask(clip.id, mask.id)
          }}><TbScanEye size={13} /><span>Показать маску</span></button>}
          {mask.kind === 'brush' && <BrushFields clip={clip} mask={mask} locked={locked} />}
          {mask.kind === 'depth' && <DepthStatus clip={clip} />}
          {maskDefs(mask)
            .filter((d) => d.type !== 'path' && (d.path !== maskPath(mask.id, 'amount') || mask.pen?.gesture !== 'even') && (d.path !== maskPath(mask.id, 'fusion') || valueAt<number>(clip, d.path, useEditor.getState().time, useEditor.getState().project.fps) > 0 || !!clip.props[d.path]?.keys.length))
            .map((d) => (
              <div key={d.path} className="min-h-[28px]">
                <PropLine clipId={clip.id} path={d.path} variant="inspector" />
              </div>
            ))}
          {mask.kind === 'depth' && <p className="py-1 text-[10.5px] leading-snug text-dim">Внутри всё, что ближе границы, мягкость — переход за ней. Клик по предмету на холсте — граница сразу за ним. Инверсия — дальний план.</p>}
          {mask.kind === 'path' && <p className="py-1 text-[10.5px] leading-snug text-dim">{drawing ? 'Клик — точка, тяни — ручки, клик по первой точке замыкает. Enter или Esc — закончить.' : 'На холсте: тяни точки и ручки, ⇧ — несколько точек, клик по линии — новая точка, Delete — убрать, ⌥ — ручки отдельно.'}</p>}
        </div>
      </Disclosure>
    </div>
  )
}

function BrushFields({ clip, mask, locked }: { clip: Clip; mask: LayerMask; locked: boolean }) {
  const size = useEditor(s => s.brushSize)
  const smooth = useEditor(s => s.brushSmooth)
  const time = useEditor(s => s.time)
  const fps = useEditor(s => s.project.fps) || 30
  const path = maskPath(mask.id, 'fusion')
  const fusion = valueAt<number>(clip, path, time, fps)
  return <div data-brush-fields="">
    <FieldRow property label="Размер кисти"><NumberField value={size} min={1} max={2000} step={1} digits={0} disabled={locked} onChange={brushSize => useEditor.setState({ brushSize })} /></FieldRow>
    <FieldRow property label="Плавность"><span className="w-[80px] shrink-0"><input data-brush-smooth="" aria-label="Плавность кисти" type="range" min={0} max={1} step={0.01} value={smooth} disabled={locked} className="range min-w-0 focus:outline-none" style={{ '--p': `${smooth * 100}%` } as CSSProperties} onChange={e => useEditor.setState({ brushSmooth: Number(e.target.value) })} /></span><span className="w-8 text-right text-[10px] text-dim">{Math.round(smooth * 100)}%</span></FieldRow>
    <FieldRow property label="Пересечения"><Select data-brush-intersections="" aria-label="Пересечения мазков" disabled={locked} value={fusion > 0 ? 'water' : 'exact'} onChange={e => writeProp(clip.id, path, e.target.value === 'water' ? 24 : 0)}><option value="exact">Ровно</option><option value="water">Как вода</option></Select></FieldRow>
    <div className="flex items-center gap-2 py-1 text-[10.5px]">
      <button data-brush-draw="" disabled={locked} title="Тяни — рисовать · ⌥ — стирать · [ ] — размер" className="text-accent hover:text-fg disabled:opacity-30" onClick={() => selectMask(clip.id, mask.id)}>Рисовать</button>
      <button data-brush-clear="" disabled={locked || !mask.strokes?.length} className="text-dim hover:text-fg disabled:opacity-30" onClick={() => { checkpoint(); updateMask(clip.id, mask.id, { strokes: [] }); checkpoint() }}>Очистить</button>
    </div>
  </div>
}

/** Список масок слоя или эффекта. Порядок сверху вниз — порядок сложения. */
export function MaskList({ clip, effectId = null }: { clip: Clip; effectId?: string | null }) {
  const list = ((effectId ? clip.effects.find((e) => e.id === effectId)?.masks : clip.masks) ?? EMPTY).filter((m) => !m.area)
  const [held, setHeld] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  const grip = (e: RPointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setHeld(id)
    const move = (ev: PointerEvent) => {
      const rows = [...(ref.current?.querySelectorAll<HTMLElement>(':scope > [data-mask]') ?? [])]
      let index = rows.length - 1
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i].getBoundingClientRect()
        if (ev.clientY < r.top + r.height / 2) {
          index = i
          break
        }
      }
      moveMask(clip.id, id, index)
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
    <div ref={ref} className="space-y-1" data-mask-list={effectId ?? 'layer'}>
      {list.map((m) => (
        <MaskRow key={m.id} clip={clip} mask={m} dragging={held === m.id} onGrip={(e) => grip(e, m.id)} />
      ))}
    </div>
  )
}

/** Маска по другому слою: источник, альфа или яркость, инверсия. Слои «Маска» в списке первыми. */
export function MatteRow({ clip }: { clip: Clip }) {
  const outline = useEditor(s => s.showMatteOutline)
  const clips = useEditor((s) => s.clips)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const m = clip.matteFrom
  const src = m ? clips.find((c) => c.track === m.track) : undefined
  const list = matteCandidates(clips, clip)
  return (
    <div data-matte-row=""><FieldRow label="По слою" title="Слой виден только там, где есть выбранный. Сам выбранный в кадре не виден">
      <div className="relative min-w-0 shrink">
        <Select value={m?.track ?? ''} disabled={locked} aria-label="Маска по слою" data-matte-source="" onChange={(e) => setMatte([clip.id], e.target.value || null)} className="w-[118px]">
          <option value="">Нет</option>
          {m && !src && <option value={m.track}>Слой удалён</option>}
          {list.map((c) => (
            <option key={c.track} value={c.track}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>
      {m && (
        <>
          <div className="relative shrink-0">
            <Select value={m.mode} disabled={locked} aria-label="Что берётся у источника" data-matte-mode="" onChange={(e) => patchMatte(clip.id, { mode: e.target.value as 'alpha' | 'luma' })} className="w-[80px]">
              <option value="alpha">Альфа</option>
              <option value="luma">Яркость</option>
            </Select>
          </div>
          <Tool title={m.invert ? 'Инверсия включена: видно снаружи' : 'Инверсия: видно снаружи источника'} active={m.invert} disabled={locked} data={{ 'data-matte-invert': '' }} onClick={() => patchMatte(clip.id, { invert: !m.invert })}>
            <MaskGlyph size={13} invert />
          </Tool>
        </>
      )}
    </FieldRow>
      {m && <button type="button" data-matte-outline-toggle="" aria-pressed={outline} title="Пунктир маски из По слою на холсте" className={cx('flex h-7 items-center gap-1.5 text-[10.5px] transition-colors hover:text-fg', outline ? 'text-accent' : 'text-dim')} onClick={() => useEditor.setState({ showMatteOutline: !outline })}>
        <TbScanEye size={13} /><span>Показать контур маски</span>
      </button>}
    </div>
  )
}
