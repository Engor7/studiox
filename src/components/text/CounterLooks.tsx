/// Живые миниатюры используют тот же растр, что холст; наведение меняет только копию для примерки.
import { useEffect, useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { COUNTER_LOOKS, counterDemo, type CounterLookId } from '../../lib/counterLooks'
import { applyCounterLook } from '../../lib/counterActions'
import { rasterText, textParams } from '../../render/text'
import type { TextClip } from '../../lib/types'

function LookTile({ clip, look, name, onClick }: { clip: TextClip; look: CounterLookId; name: string; onClick: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), hovered = useRef(false)
  useEffect(() => {
    let raf = 0
    const start = performance.now()
    let last = -Infinity
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - last < 45) return
      last = now
      const progress = Math.min(1, ((now - start) % 3500) / 2700)
      if (hovered.current) useEditor.setState({ counterPreview: { clipId: clip.id, look, progress } })
      const node = canvas.current
      if (node) {
        const example = { ...clip, uppercase: false, align: 'center' as const, enter: null, exit: null, textPath: 'none' as const, props: { ...clip.props, fontSize: { v: 32, keys: [] }, strokeWidth: { v: 0, keys: [] }, letterSpacing: { v: 0, keys: [] }, count: { v: 0, keys: [{ id: 'a', f: 0, v: look === 'cash' ? 49.99 : look === 'cubes' ? 365 : look === 'flow' ? 980 : 0, ease: { kind: 'linear' as const } }, { id: 'z', f: 60, v: look === 'cash' ? 29.99 : look === 'cubes' ? 366 : look === 'flow' ? 12500 : 2024, ease: { kind: 'linear' as const } }] } } }
        const c = counterDemo(example, look, progress), p = textParams(c, 0, 30), r = rasterText(c, p, 2)
        const ctx = node.getContext('2d')!
        ctx.clearRect(0, 0, node.width, node.height)
        if (r) {
          const k = Math.min(1, 128 / (r.halfW * 2), 88 / (r.halfH * 2))
          ctx.drawImage(r.canvas, node.width / 2 - r.halfW * k, node.height / 2 - r.halfH * k, r.halfW * 2 * k, r.halfH * 2 * k)
        }
      }
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); if (useEditor.getState().counterPreview?.look === look) useEditor.setState({ counterPreview: null }) }
  }, [clip, look])
  const clear = () => { hovered.current = false; useEditor.setState({ counterPreview: null }) }
  return <button type="button" data-counter-look={look} onMouseMove={() => { hovered.current = true }} onMouseLeave={clear} onFocus={() => { hovered.current = true }} onBlur={clear} onClick={() => { clear(); onClick() }}
    className="overflow-hidden rounded-lg bg-bg p-2 text-muted ring-1 ring-line transition-colors hover:text-fg hover:ring-accent/60 focus-visible:outline-accent">
    <canvas ref={canvas} width={144} height={96} className="h-24 w-full" aria-hidden />
    <span className="block pb-1 text-[11.5px]">{name}</span>
  </button>
}

export function CounterLooks({ clip, anchor, onClose }: { clip: TextClip; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: PointerEvent) => { if (e.target instanceof Node && !panel.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); anchor.current?.focus() } }
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); useEditor.setState({ counterPreview: null }) }
  }, [anchor, onClose])
  return createPortal(<div ref={panel} data-counter-looks role="dialog" aria-label="Виды счётчика" onPointerDown={e => e.stopPropagation()}
    className="fixed right-4 z-[60] w-[460px] max-w-[calc(100vw-32px)] overflow-hidden rounded-xl bg-panel shadow-[0_18px_60px_-12px_#000c] ring-1 ring-line-strong" style={{ top: Math.max(16, Math.min((anchor.current?.getBoundingClientRect().bottom ?? 100) + 6, innerHeight - 370)) }}>
    <div className="flex items-center border-b border-line px-4 py-3"><span className="flex-1 text-[13px] font-semibold">Виды счётчика</span><button type="button" aria-label="Закрыть виды счётчика" onClick={onClose} className="rounded p-1 text-muted hover:bg-hover"><X size={16} /></button></div>
    <div className="grid grid-cols-3 gap-2 p-3">{COUNTER_LOOKS.map(p => <LookTile key={p.id} clip={clip} look={p.id} name={p.name} onClick={() => { applyCounterLook(clip.id, p.id); onClose() }} />)}</div>
    <div className="border-t border-line px-4 py-2 text-[10.5px] text-dim">Наведи — посмотреть на холсте · клик — применить</div>
  </div>, document.body)
}
