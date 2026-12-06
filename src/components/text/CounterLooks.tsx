/// Плитки анимаций счётчика рисуют тот же растр, что холст, одним общим циклом и только пока окно открыто; наведение меняет только копию для примерки.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { TbX } from '../ui/icons'
import { Segmented } from '../ui/controls'
import { useEditor } from '../../store/editor'
import { COUNTER_LOOK_GROUPS, COUNTER_LOOKS, currentLook, lookGroup, TILE_LOOP, tileClip, tileProgress, type CounterLookId } from '../../lib/counterLooks'
import { applyCounterLook } from '../../lib/counterActions'
import { rasterText, textParams } from '../../render/text'
import type { TextClip } from '../../lib/types'

const TILE_H = 64

function LookTile({ look, name, active, canvas, hover, onClick }: { look: CounterLookId; name: string; active: boolean; canvas: (node: HTMLCanvasElement | null) => void; hover: (on: boolean) => void; onClick: () => void }) {
  return <button type="button" data-counter-look={look} aria-pressed={active} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} onFocus={() => hover(true)} onBlur={() => hover(false)} onClick={onClick}
    className={`overflow-hidden rounded-lg bg-bg p-1.5 text-muted ring-1 transition-colors hover:text-fg focus-visible:outline-accent ${active ? 'text-fg ring-accent' : 'ring-line hover:ring-accent/60'}`}>
    <canvas ref={canvas} className="block w-full" style={{ height: TILE_H }} aria-hidden />
    <span className="block pb-0.5 pt-1 text-[11.5px]">{name}</span>
  </button>
}

export function CounterLooks({ clip, anchor, onClose }: { clip: TextClip; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null), canvases = useRef(new Map<CounterLookId, HTMLCanvasElement>()), hovered = useRef<CounterLookId | null>(null)
  // Демо собираются один раз на открытие и смену оформления слоя, а не каждый кадр.
  const demos = useMemo(() => new Map(COUNTER_LOOKS.map(l => [l.id, tileClip(clip, l.id)])), [clip.fontFamily, clip.fontWeight, clip.italic, clip.props.fill, clip.props.stroke, clip.fillPaint, clip.props.countFaceColor]) // eslint-disable-line react-hooks/exhaustive-deps
  const active = currentLook(clip).id, [group, setGroup] = useState(() => lookGroup(clip)), info = COUNTER_LOOK_GROUPS.find(g => g.id === group)!

  useEffect(() => {
    const down = (e: PointerEvent) => { if (e.target instanceof Node && !panel.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); anchor.current?.focus() } }
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); useEditor.setState({ counterPreview: null }) }
  }, [anchor, onClose])

  useEffect(() => {
    let raf = 0
    const start = performance.now(), dpr = Math.min(2, devicePixelRatio || 1)
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const phase = ((now - start) / 1000) % TILE_LOOP
      for (const [look, node] of canvases.current) {
        const w = Math.round(node.clientWidth * dpr), h = Math.round(TILE_H * dpr)
        if (node.width !== w || node.height !== h) { node.width = w; node.height = h }
        const c = demos.get(look)!, r = rasterText(c, textParams(c, phase, 30), 2), ctx = node.getContext('2d')!
        ctx.clearRect(0, 0, w, h)
        if (!r) continue
        // Один размер цифр во всех плитках: соседи колеса и запас под размытие уходят за край, а не уменьшают число.
        const k = Math.min(w * 0.88 / (r.halfW * 2), h * 0.5 / 40)
        ctx.drawImage(r.canvas, w / 2 - r.halfW * k, h / 2 - r.halfH * k, r.halfW * 2 * k, r.halfH * 2 * k)
      }
      if (hovered.current) useEditor.setState({ counterPreview: { clipId: clip.id, look: hovered.current, progress: tileProgress(phase) } })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [demos, clip.id])

  const hover = (look: CounterLookId) => (on: boolean) => {
    if (on) hovered.current = look
    else if (hovered.current === look) { hovered.current = null; useEditor.setState({ counterPreview: null }) }
  }
  const bind = (look: CounterLookId) => (node: HTMLCanvasElement | null) => { if (node) canvases.current.set(look, node); else canvases.current.delete(look) }
  const pick = (look: CounterLookId) => { hovered.current = null; useEditor.setState({ counterPreview: null }); applyCounterLook(clip.id, look); onClose() }

  return createPortal(<div ref={panel} data-counter-looks role="dialog" aria-label="Анимация счётчика" onPointerDown={e => e.stopPropagation()}
    className="fixed right-4 z-[60] flex max-h-[calc(100vh-32px)] w-[540px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl bg-panel shadow-[0_18px_60px_-12px_#000c] ring-1 ring-line-strong" style={{ top: Math.max(16, Math.min((anchor.current?.getBoundingClientRect().top ?? 100) - 120, innerHeight - 520)) }}>
    <div className="flex items-center border-b border-line px-4 py-3"><span className="flex-1 text-[13px] font-semibold">Анимация счётчика</span><button type="button" aria-label="Закрыть" onClick={onClose} className="rounded p-1 text-muted hover:bg-hover"><TbX size={16} /></button></div>
    <div className="overflow-y-auto p-3">
      <div data-counter-looks-group className="mb-2"><Segmented size="sm" value={group} onChange={setGroup} options={COUNTER_LOOK_GROUPS.map(g => ({ value: g.id, label: g.name }))} /></div>
      <div className="mb-2 px-0.5 text-[11px] text-dim">{info.hint}</div>
      <div className="grid grid-cols-4 gap-1.5">
        {COUNTER_LOOKS.filter(l => l.group === group).map(l => <LookTile key={l.id} look={l.id} name={l.name} active={l.id === active} canvas={bind(l.id)} hover={hover(l.id)} onClick={() => pick(l.id)} />)}
      </div>
    </div>
    <div className="border-t border-line px-4 py-2 text-[10.5px] text-dim">Наведи — посмотреть на холсте · клик — выбрать</div>
  </div>, document.body)
}
