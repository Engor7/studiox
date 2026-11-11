/// Две карточки краёв: пресет одним кликом, точная длина и редкие параметры на месте.
import { useEffect, useRef, useState } from 'react'
import { useEditor } from '../../store/editor'
import { ANIM_PRESETS, animAt, animFrames, makeAnim, type AnimEdge, type ClipAnim } from '../../lib/enterExit'
import { applyAnimation, setAnimation } from '../../lib/animationActions'
import { EASE_FAMILIES, EASE_SIDES, easeName, easePath, familyEase, LINEAR, sameEase } from '../../lib/ease'
import type { Clip, Ease } from '../../lib/types'
import { NumberField } from './PropControls'
import { cx, Segmented, SubGroup } from '../ui/controls'

const CURVES: Ease[] = [LINEAR, ...EASE_FAMILIES.flatMap(f => EASE_SIDES.map(s => familyEase(f, s.side)))]

function AnimThumb({ clip, edge, preset, active, onClick }: { clip: Clip; edge: AnimEdge; preset: string; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState(false)
  useEffect(() => {
    let raf = 0
    const started = performance.now()
    const place = (phase: number) => {
      const a = makeAnim(preset, 30)
      const c = { ...clip, start: 0, duration: 3, enter: null, exit: null, [edge]: a }
      const t = edge === 'enter' ? phase : (89 - 30 + phase * 30) / 30
      const v = animAt(c, t, 30)
      if (hover) useEditor.setState({ animPreview: { clipId: clip.id, edge, animation: makeAnim(preset), progress: phase } })
      if (ref.current) {
        ref.current.style.transform = `translate(${v.x * 100}px, ${v.y * 120}px) rotate(${v.rotate}deg) scale(${v.scale})`
        ref.current.style.opacity = String(v.opacity)
        ref.current.style.filter = `blur(${v.blur / 10}px)`
      }
    }
    place(edge === 'enter' ? 0.6 : 0.4)
    if (hover) {
      const tick = (now: number) => { place(Math.min(1, ((now - started) % 1700) / 1100)); raf = requestAnimationFrame(tick) }
      raf = requestAnimationFrame(tick)
    }
    return () => {
      cancelAnimationFrame(raf)
      const p = useEditor.getState().animPreview
      if (p?.clipId === clip.id && p.edge === edge && p.animation.preset === preset) useEditor.setState({ animPreview: null })
    }
  }, [clip, edge, preset, hover])
  return <button type="button" data-anim-preset={preset} aria-pressed={active} onMouseDown={e => e.preventDefault()} onMouseMove={() => { if (!hover) setHover(true) }} onMouseLeave={() => setHover(false)} onClick={() => { setHover(false); useEditor.setState({ animPreview: null }); onClick() }}
    className={cx('min-w-0 overflow-hidden rounded-md bg-bg px-1 pb-1.5 ring-1 transition-colors', active ? 'text-accent ring-accent/70' : 'text-muted ring-line hover:text-fg hover:ring-line-strong')}>
    <div className="flex h-10 items-center justify-center overflow-hidden"><div ref={ref} className="h-4 w-5 rounded-[3px] bg-current" /></div>
    <span className="block truncate text-[10.5px]">{ANIM_PRESETS.find(p => p.id === preset)?.name}</span>
  </button>
}

function AnimationCard({ clip, edge }: { clip: Clip; edge: AnimEdge }) {
  const fps = useEditor(s => s.project.fps) || 30
  const saved = useEditor(s => s.easePresets)
  const a = clip[edge]
  const lengths = animFrames(clip, fps)
  const frames = lengths[edge === 'enter' ? 0 : 1]
  const max = Math.max(0, Math.round(clip.duration * fps) - 1 - lengths[edge === 'enter' ? 1 : 0])
  const change = (patch: Partial<ClipAnim>) => a && setAnimation(clip.id, edge, { ...a, ...patch })
  const from = (key: keyof ClipAnim['from'], value: number) => a && change({ from: { ...a.from, [key]: value } })
  const curves = [...CURVES, ...saved.map(p => p.ease)]
  const curve = a ? curves.findIndex(e => sameEase(e, a.ease)) : -1
  return <div data-animation={edge} className="rounded-lg bg-raised p-2.5 ring-1 ring-line">
    <div className="mb-2.5 flex items-center justify-between">
      <span className="text-[12px] font-medium text-fg">{edge === 'enter' ? 'Появление' : 'Исчезновение'}</span>
      <button type="button" data-anim-none aria-pressed={!a} onClick={() => applyAnimation(clip.id, edge, null)} className={cx('rounded px-2 py-0.5 text-[11px]', a ? 'text-muted hover:bg-hover hover:text-fg' : 'bg-accent/15 text-accent')}>Нет</button>
    </div>
    <div className="grid grid-cols-3 gap-1.5">{ANIM_PRESETS.map(p => <AnimThumb key={p.id} clip={clip} edge={edge} preset={p.id} active={a?.preset === p.id} onClick={() => applyAnimation(clip.id, edge, p.id)} />)}</div>
    {a && <div className="mt-3 space-y-1">
      <div data-anim-duration className="flex items-center justify-between gap-2 text-[11.5px]"><span>Длительность</span><NumberField value={frames / fps} step={1 / fps} min={max > 0 ? 1 / fps : 0} max={max / fps} digits={2} unit=" с" title={`${frames} кадр. · потяни указатель на клипе`} onChange={v => change({ frames: Math.round(v * fps) })} /></div>
      <SubGroup title="Параметры" defaultOpen={false}>
        {a.preset === 'slide' && <div className="my-1"><Segmented value={Math.abs(a.from.x) >= Math.abs(a.from.y) ? (a.from.x < 0 ? 'left' : 'right') : (a.from.y < 0 ? 'up' : 'down')} options={[{ value: 'left', label: '←' }, { value: 'right', label: '→' }, { value: 'up', label: '↑' }, { value: 'down', label: '↓' }]} onChange={v => { const d = Math.max(0.01, Math.abs(a.from.x), Math.abs(a.from.y)); change({ from: { ...a.from, x: v === 'left' ? -d : v === 'right' ? d : 0, y: v === 'up' ? -d : v === 'down' ? d : 0 } }) }} /></div>}
        {([
          ['opacity', 'Непрозрачность', 100, '%', 0, 1, 0.01],
          ['x', 'Сдвиг X', 100, '%', -4, 4, 0.01], ['y', 'Сдвиг Y', 100, '%', -4, 4, 0.01],
          ['scale', 'Масштаб', 100, '%', 0.001, 10, 0.01], ['rotate', 'Поворот', 1, '°', -3600, 3600, 1], ['blur', 'Размытие', 1, '', 0, 500, 0.5],
        ] as const).map(([key, label, mul, unit, min, max, step]) => <div key={key} data-anim-param={key} className="flex h-7 items-center justify-between gap-1 text-[11px] text-muted"><span>{label}</span><NumberField value={a.from[key]} mul={mul} unit={unit} digits={key === 'blur' ? 1 : 0} min={min} max={max} step={step} onChange={v => from(key, v)} /></div>)}
        <div className="mt-1 flex items-center gap-2">
          <svg width="42" height="28" viewBox="0 0 42 28" className="shrink-0 text-accent"><path d={easePath(a.ease, 42, 28)} fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
          <select data-anim-ease aria-label="Кривая анимации" value={curve} onChange={e => change({ ease: curves[Number(e.target.value)] })} className="h-7 min-w-0 flex-1 rounded bg-bg px-1 text-[10.5px] text-fg ring-1 ring-line outline-none">
            {curve < 0 && <option value={-1}>{easeName(a.ease)}</option>}{curves.map((e, i) => <option key={i} value={i}>{i >= CURVES.length ? saved[i - CURVES.length].name : easeName(e)}</option>)}
          </select>
        </div>
      </SubGroup>
    </div>}
  </div>
}

export function AnimationFields({ clip }: { clip: Clip }) {
  return <div className="space-y-3"><AnimationCard clip={clip} edge="enter" /><AnimationCard clip={clip} edge="exit" /></div>
}
