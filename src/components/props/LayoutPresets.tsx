/// Библиотека готовых каруселей: статичные значки формы, один клик применяет и закрывает окно.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { applyLayoutPreset, LAYOUT_PRESETS } from '../../lib/layoutPresets'

function PresetIcon({ kind }: { kind: string }) {
  const paths = Array.from({ length: 7 }, (_, i) => {
    const t = i - 3, a = i / 7 * Math.PI * 2
    let x = 48 + t * 11, y = 28, w = 8, h = 20, turn = 0
    if (kind === 'reel' || kind === 'glassExit') { y += Math.sin(t * 0.9) * 5; turn = kind === 'glassExit' ? -18 : t * 5 }
    else if (kind === 'spiral') { x = 48 + Math.sin(i * 0.7) * 24; y = 12 + i * 5; w = 7 + Math.abs(Math.cos(i * 0.7)) * 4; h = 14 }
    else if (kind === 'orbit' || kind === 'vortex') { const r = kind === 'vortex' ? 27 - i * 3 : 25; x = 48 + Math.cos(a) * r; y = 28 + Math.sin(a) * r * 0.62; w = 7; h = 10 }
    else if (['ring', 'ringRibbon', 'sphere'].includes(kind)) { x = 48 + Math.sin(a) * 28; y = 28 + Math.cos(a) * (kind === 'sphere' ? 15 : 5); w = kind === 'ringRibbon' ? 17 : 5 + Math.abs(Math.cos(a)) * 7; h = 18 }
    else if (kind === 'deck') { x = 48 + t * 13; w = i === 3 ? 17 : 8; h = i === 3 ? 25 : 19 }
    else if (kind === 'stack' || kind === 'stackFan') { x = 44 + i * 1.4; y = 32 - i * 1.3; w = 22; h = 28; turn = kind === 'stackFan' ? t * 9 : t * 2 }
    else if (kind === 'tunnel') { x = 48 + Math.cos(a) * 27; y = 28 + Math.sin(a) * 18; w = 10; h = 15; turn = i * 360 / 7 }
    else if (kind === 'screen' || kind === 'wall') { x = 25 + i % 4 * 15; y = 19 + Math.floor(i / 4) * 20 + (kind === 'screen' ? (i % 4 - 1.5) ** 2 * 2 : 0); w = 12; h = 15 }
    else if (kind === 'column') { x = 48; y = 4 + i * 8; w = 22; h = 6 }
    return <path key={i} d={`M${x - w / 2} ${y - h / 2}h${w}v${h}h${-w}Z`} transform={`rotate(${turn} ${x} ${y})`} opacity={0.35 + (1 - Math.abs(t) / 4) * 0.65} />
  })
  return <svg viewBox="0 0 96 56" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round" aria-hidden="true" className="h-14 w-24">{paths}</svg>
}

export function LayoutPresets({ groupId, anchor, onClose }: { groupId: string; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 16, width: 460, maxHeight: 620 })
  useLayoutEffect(() => {
    const place = () => {
      const width = Math.min(460, innerWidth - 32), maxHeight = Math.min(620, innerHeight - 32), box = anchor.current?.getBoundingClientRect()
      setPos({ left: innerWidth - width - 16, top: Math.max(16, Math.min((box?.bottom ?? 60) + 6, innerHeight - maxHeight - 16)), width, maxHeight })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
    const down = (e: PointerEvent) => { if (e.target instanceof Node && !panel.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose() }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); anchor.current?.focus({ preventScroll: true }) }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [anchor, onClose])
  return createPortal(<div ref={panel} data-layout-presets-window role="dialog" aria-modal="false" aria-label="Готовые карусели" tabIndex={-1}
    onPointerDown={e => e.stopPropagation()} className="fixed z-[60] flex flex-col overflow-hidden rounded-xl bg-panel shadow-[0_18px_60px_-12px_#000c] ring-1 ring-line-strong outline-none" style={pos}>
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
      <span className="flex-1 text-[13px] font-semibold">Готовые карусели</span>
      <button type="button" aria-label="Закрыть готовые карусели" onClick={onClose} className="rounded p-1 text-muted hover:bg-hover hover:text-fg"><X size={16} /></button>
    </div>
    <div className="grid min-h-0 grid-cols-3 gap-2 overflow-y-auto p-3">
      {LAYOUT_PRESETS.map(p => <button type="button" key={p.id} data-layout-preset={p.id} onClick={() => { applyLayoutPreset(groupId, p.id); onClose(); anchor.current?.focus({ preventScroll: true }) }}
        className="flex min-w-0 flex-col items-center gap-1 rounded-lg bg-bg px-1 py-2 text-muted ring-1 ring-line transition-colors hover:bg-hover hover:text-accent hover:ring-line-strong focus-visible:text-accent focus-visible:ring-accent focus-visible:outline-none">
        <PresetIcon kind={p.icon} /><span className="text-center text-[11px] leading-4 text-fg">{p.name}</span>
      </button>)}
    </div>
  </div>, document.body)
}
