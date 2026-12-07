/// Одно окно кадрирования: привычные миниатюры, редкие настройки рядом с выбранным видом.
/// Кнопка — в шапке среди инструментов (2026-12-05): нажатие показывает и прячет наложения, зажатие (правый клик, ↓) — окно.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { FlipHorizontal2, RotateCw, Trash2 } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { batchHistory } from '../../lib/history'
import { setOverlay, toggleOverlays } from '../../lib/overlayActions'
import { effectiveZone, gridGeometry, GRID_KINDS, hasOverlay, isVertical, type GridKind, type SafeZone } from '../../lib/overlays'
import { NumberField } from '../ui/NumberField'
import { ColorValue } from '../ui/ColorPopover'
import { cx, FieldRow, Toggle, SEG, SEG_ON } from '../ui/controls'
import { FramingIcon } from '../ui/ToolIcons'
import { underButton, useHoldPress } from '../ui/holdPress'

const NAMES: Record<GridKind, string> = { thirds: 'Трети', grid: 'Сетка', golden: 'Золотое сечение', spiral: 'Спираль', diagonals: 'Диагонали', triangles: 'Треугольники', center: 'Центр' }
const ZONES: { value: SafeZone; label: string }[] = [{ value: 'all', label: 'Все соцсети' }, { value: 'reels', label: 'Reels' }, { value: 'tiktok', label: 'TikTok' }, { value: 'shorts', label: 'Shorts' }, { value: 'titles', label: 'Титры' }]

export function OverlayTool() {
  const o = useEditor(s => s.overlay)
  // Сетки и зоны рисуются только поверх кадра камеры: в свободном виде кнопка неактивна, а не пропадает
  const free = useEditor(s => s.space.mode === 'free')
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const on = o.enabled && hasOverlay(o)
  const press = useHoldPress(() => { setOpen(false); toggleOverlays() }, () => setOpen(true))
  return <>
    <button ref={anchor} type="button" data-overlay-button="" data-overlay-toggle="" aria-label="Кадрирование" aria-pressed={on} aria-haspopup="dialog" aria-expanded={open} disabled={free}
      title={free ? 'Кадрирование — только в виде «Камера»' : "Кадрирование — нажми: показать / скрыть; зажми: сетка, направляющие и безопасные зоны · Сетка ⌘' · Направляющие ⌘; · Безопасные зоны '"}
      {...press} onMouseDown={e => e.preventDefault()}
      onKeyDown={e => {
        if (e.code === 'Enter' || e.code === 'Space') e.stopPropagation()
        if (e.code === 'ArrowDown') { e.preventDefault(); setOpen(true) }
      }}
      className={cx('flex h-8 w-8 items-center justify-center rounded-md transition-colors disabled:opacity-40', open ? 'bg-raised text-fg' : on ? 'bg-hover text-fg' : 'text-muted enabled:hover:bg-raised enabled:hover:text-fg')}>
      <FramingIcon />
    </button>
    {open && !free && <OverlayPanel anchor={anchor} onClose={() => setOpen(false)} />}
  </>
}

function OverlayPanel({ anchor, onClose }: { anchor: RefObject<HTMLElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: 0, top: 0 })
  const o = useEditor(s => s.overlay), p = useEditor(s => s.project)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (r && panel.current) setAt({ left: underButton(r, panel.current.offsetWidth), top: r.bottom + 6 })
    }
    place(); window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if ((e.target as Element).closest('[data-color-popover]')) return
      if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.closest('[data-color-popover]')) active.blur()
        onClose()
      }
    }
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.target instanceof HTMLInputElement || document.querySelector('[data-color-popover]')) return
      e.stopImmediatePropagation(); onClose()
    }
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [anchor, onClose])
  const visible = (key: 'gridOn' | 'guidesOn' | 'safeOn', value: boolean) => setOverlay({ [key]: value, ...(value ? { enabled: true } : {}) })
  const count = p.guides.x.length + p.guides.y.length
  return createPortal(<div ref={panel} data-overlay-menu="" role="dialog" aria-label="Кадрирование" className="scroll-thin fixed z-[60] w-[min(440px,calc(100vw-16px))] overflow-y-auto rounded-lg bg-panel p-4 shadow-[0_16px_40px_-8px_var(--color-shade)] ring-1 ring-line-strong" style={{ ...at, maxHeight: `calc(100vh - ${at.top + 8}px)` }}>
    <section data-overlay-section="grid" className="space-y-3">
      <div title="Сетка · ⌘'"><Toggle label="Сетка" checked={o.gridOn} onChange={v => visible('gridOn', v)} /></div>
      <div className="grid grid-cols-4 gap-1.5">
        {GRID_KINDS.map(kind => <GridTile key={kind} kind={kind} />)}
      </div>
      {o.kind === 'grid' && <div className="grid grid-cols-2 gap-5">
        <FieldRow label="Колонки"><span data-overlay-columns=""><NumberField value={o.columns} min={2} max={24} step={1} digits={0} onChange={v => setOverlay({ columns: Math.round(v) })} /></span></FieldRow>
        <FieldRow label="Строки"><span data-overlay-rows=""><NumberField value={o.rows} min={2} max={24} step={1} digits={0} onChange={v => setOverlay({ rows: Math.round(v) })} /></span></FieldRow>
      </div>}
      {(o.kind === 'spiral' || o.kind === 'triangles') && <div className="flex gap-1">
        <button type="button" data-overlay-rotate="" title="Повернуть на 90°" aria-label="Повернуть на 90°" onClick={() => setOverlay({ rotation: (o.rotation + 1) % 4 })} className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg"><RotateCw size={15} /></button>
        <button type="button" data-overlay-reflect="" title="Отразить" aria-label="Отразить" aria-pressed={o.reflected} onClick={() => setOverlay({ reflected: !o.reflected })} className={cx('rounded p-1.5 hover:bg-hover hover:text-fg', o.reflected ? 'bg-hover text-fg' : 'text-muted')}><FlipHorizontal2 size={15} /></button>
      </div>}
      <div className="space-y-1">
        <FieldRow label="Цвет"><span data-overlay-color="grid"><ColorValue alpha value={o.gridColor} onChange={v => setOverlay({ gridColor: v })} /></span></FieldRow>
        <FieldRow label="Толщина"><span data-overlay-width="grid"><NumberField value={o.gridWidth} min={0.5} max={4} step={0.1} digits={1} unit=" px" onChange={v => setOverlay({ gridWidth: v })} /></span></FieldRow>
      </div>
    </section>
    <section data-overlay-section="guides" className="mt-4 space-y-2 border-t border-line pt-3">
      <div title="Направляющие · ⌘;"><Toggle label="Направляющие" checked={o.guidesOn} onChange={v => visible('guidesOn', v)} /></div>
      <FieldRow label="Цвет"><span data-overlay-color="guides"><ColorValue alpha value={o.guideColor} onChange={v => setOverlay({ guideColor: v })} /></span></FieldRow>
      <FieldRow label="Толщина"><span data-overlay-width="guides"><NumberField value={o.guideWidth} min={0.5} max={4} step={0.1} digits={1} unit=" px" onChange={v => setOverlay({ guideWidth: v })} /></span></FieldRow>
      <div className="flex items-center justify-between gap-2 text-[11px] text-dim"><span>Тяни с линейки у края холста</span><button type="button" data-guides-clear="" disabled={!count} onClick={() => batchHistory(() => useEditor.getState().setProject({ guides: { x: [], y: [] } }))} className="flex items-center gap-1 rounded px-1 py-1 text-muted enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-35"><Trash2 size={12} />Убрать все{count ? ` · ${count}` : ''}</button></div>
    </section>
    <section data-overlay-section="safe" className="mt-3 space-y-3 border-t border-line pt-3">
      <div title="Безопасные зоны · '"><Toggle label="Безопасные зоны" checked={o.safeOn} onChange={v => visible('safeOn', v)} /></div>
      <div data-safe-options="" className={cx('flex gap-0.5', SEG)}>
        {ZONES.map(z => <button type="button" key={z.value} data-safe-option={z.value} disabled={z.value !== 'titles' && !isVertical(p)} title={z.value !== 'titles' && !isVertical(p) ? 'Для кадра 9:16' : z.label} aria-pressed={effectiveZone(p, o.zone) === z.value} onClick={() => setOverlay({ zone: z.value, safeOn: true, enabled: true })} className={cx('flex flex-1 items-center justify-center rounded-md px-1 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-30', effectiveZone(p, o.zone) === z.value ? SEG_ON : 'text-muted enabled:hover:text-fg')}>{z.label}</button>)}
      </div>
    </section>
  </div>, document.body)
}

function GridTile({ kind }: { kind: GridKind }) {
  const o = useEditor(s => s.overlay), ratio = useEditor(s => s.project.width / s.project.height)
  const h = 64, w = h * ratio, geo = gridGeometry(w, h, { ...o, kind })
  const on = o.kind === kind
  return <button type="button" data-grid-kind={kind} aria-pressed={on} title={NAMES[kind]} onClick={() => setOverlay({ kind, gridOn: true, enabled: true })} className={cx('flex min-w-0 flex-col items-center gap-1.5 rounded-md px-1 py-2 transition-colors', on ? 'bg-hover ring-1 ring-line-strong' : 'hover:bg-raised')}>
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="max-w-full rounded-[2px] bg-black/25 light:bg-black/[0.05]" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      <rect x=".5" y=".5" width={w - 1} height={h - 1} fill="none" className="stroke-white/[0.12] light:stroke-black/[0.12]" />
      <g fill="none" className={on ? 'stroke-[#e6e6eb] light:stroke-fg' : 'stroke-[#91919e] light:stroke-[#9a9aa7]'} strokeWidth=".7">{geo.lines.map((l, i) => <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} />)}<g opacity=".25">{geo.squares.map((l, i) => <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} />)}</g>{geo.spiral && <path d={geo.spiral} />}{kind === 'center' && <circle cx={w / 2} cy={h / 2} r="2" />}</g>
    </svg>
    <span className={cx('w-full truncate text-center text-[10px]', on ? 'text-fg' : 'text-muted')}>{NAMES[kind]}</span>
  </button>
}
