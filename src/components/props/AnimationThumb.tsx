/// Миниатюра и холст вычисляют одну и ту же анимацию, включая глубину и завершение.
import { useEffect, useRef, useState } from 'react'
import { useEditor } from '../../store/editor'
import { animAt, makeAnim, type AnimEdge, type AnimPreset } from '../../lib/enterExit'
import { textRanks, textUnitPose, textUnitProgress } from '../../lib/textAnimation'
import { TEXT_UNITS } from '../../lib/textAnimationPresets'
import type { Clip } from '../../lib/types'
import { cx } from '../ui/controls'

const LINE_THUMB = 'M3 15 C 9 1, 17 2, 19 10 S 26 19, 29 5'

export function AnimationThumb({ clip, edge, preset, active, large, onClick }: { clip: Clip; edge: AnimEdge; preset: AnimPreset; active: boolean; large?: boolean; onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null), stroke = useRef<SVGPathElement>(null)
  const [hover, setHover] = useState(false)
  useEffect(() => {
    let raf = 0
    const started = performance.now(), a = makeAnim(preset.id, 30)
    const c = { ...clip, start: 0, duration: 3, enter: null, exit: null, [edge]: a }
    const place = (phase: number) => {
      const t = edge === 'enter' ? phase : (59 + phase * 30) / 30
      const v = animAt(c, t, 30)
      if (hover) useEditor.setState({ animPreview: { clipId: clip.id, edge, animation: a, progress: phase } })
      if (!ref.current) return
      // Прорисовка линии: видимая часть штриха, длина пути — единица
      if (stroke.current) {
        stroke.current.style.strokeDasharray = `${Math.max(0, v.drawEnd - v.drawStart)} 2`
        stroke.current.style.strokeDashoffset = String(-v.drawStart)
      }
      if (a.text) {
        const count = ref.current.children.length, ranks = textRanks(count, a.text.order, clip.id), p = edge === 'enter' ? phase : 1 - phase
        Array.from(ref.current.children).forEach((child, i) => {
          const el = child as HTMLElement, v = textUnitPose(a, textUnitProgress(p, ranks[i], count, a.text!.overlap), i, count, clip.id)
          el.style.transform = `translate(${v.x * 100}px, ${v.y * 100}px) rotate(${v.rotate}deg) scale(${v.scale * v.scaleX}, ${v.scale * v.scaleY})`
          el.style.opacity = String(v.opacity)
          el.style.filter = `blur(${v.blur / 8}px)`
        })
        return
      }
      // Пластичность на миниатюре — приближение CSS: сжатие с сохранением площади, изгиб скосом, волны скруглением
      const k = Math.max(0.3, 1 + 0.6 * v.squash), wave = (i: number) => 4 + 46 * Math.min(1, v.liquid) * (0.5 + 0.5 * Math.sin(phase * 9 + i * 1.9))
      ref.current.style.transform = `translate3d(${v.x * 110}px, ${v.y * 100}px, ${v.z * -70}px) rotateZ(${v.rotate + v.twist * 0.3}deg) rotateY(${v.rotateY}deg) rotateX(${v.rotateX}deg) skewX(${-v.sway * 22}deg) scale(${v.scale * v.scaleX / k}, ${v.scale * v.scaleY * k})`
      ref.current.style.borderRadius = v.liquid > 0 ? `${wave(0)}% ${wave(1)}% ${wave(2)}% ${wave(3)}% / ${wave(4)}% ${wave(5)}% ${wave(6)}% ${wave(7)}%` : ''
      ref.current.style.opacity = String(v.opacity)
      ref.current.style.filter = `blur(${v.blur / 8}px)`
    }
    // У прорисовки в покое видна большая часть штриха, иначе миниатюра читается как чёрточка
    const still = preset.text && preset.ease?.kind === 'hold' ? 0.65 : preset.group === 'line' ? 0.6 : large && preset.group === '3d' ? 0.18 : 0.35
    place(edge === 'enter' ? still : 1 - still)
    if (hover) {
      const tick = (now: number) => { place(Math.min(1, ((now - started) % 1900) / 1350)); raf = requestAnimationFrame(tick) }
      raf = requestAnimationFrame(tick)
    }
    return () => {
      cancelAnimationFrame(raf)
      const p = useEditor.getState().animPreview
      if (p?.clipId === clip.id && p.edge === edge && p.animation.preset === preset.id) useEditor.setState({ animPreview: null })
    }
  }, [clip, edge, preset, hover, large])
  return <button type="button" data-anim-preset={preset.id} aria-pressed={active} title={preset.desc} onMouseDown={e => e.preventDefault()}
    onMouseMove={() => { if (!hover) setHover(true) }} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}
    onClick={() => { setHover(false); useEditor.setState({ animPreview: null }); onClick() }}
    className={cx('relative min-w-0 overflow-hidden rounded-md bg-bg px-1.5 pb-1.5 text-center ring-1 transition-colors', active ? 'text-accent ring-accent/75' : 'text-muted ring-line hover:text-fg hover:ring-line-strong')}>
    {large && preset.group === '3d' && <span className="absolute top-1 right-1.5 text-[8px] font-semibold tracking-wide text-violet-300/65">3D</span>}
    {large && preset.text && <span className="absolute top-1.5 right-2 text-[8px] text-dim">{TEXT_UNITS[preset.text.unit]}</span>}
    <div className={cx('flex items-center justify-center overflow-hidden', large ? 'h-[62px]' : 'h-10')} style={{ perspective: 140 }}>
      {preset.group === 'line' ? <div ref={ref}><svg viewBox="0 0 32 20" className={large ? 'h-[36px] w-[58px]' : 'h-[24px] w-[40px]'} fill="none" stroke="currentColor" strokeLinecap="round">
        <path d={LINE_THUMB} strokeWidth={1.4} opacity={0.22} /><path ref={stroke} d={LINE_THUMB} pathLength={1} strokeWidth={2.4} />
      </svg></div>
      : preset.text ? <div ref={ref} className={cx('flex items-center font-bold', preset.text.unit === 'line' ? 'flex-col' : preset.text.unit === 'word' && 'gap-1')} style={{ fontSize: large ? preset.text.unit === 'char' ? 18 : 13 : preset.text.unit === 'char' ? 12 : 9, overflow: preset.text.clip ? 'hidden' : undefined }}>{(preset.text.unit === 'char' ? Array.from('ТЕКСТ') : ['РАЗ', 'ДВА']).map((v,i)=><span key={i} className="inline-block">{v}</span>)}</div> : <div ref={ref} className={cx('relative overflow-hidden rounded-[4px] bg-current shadow-[0_4px_12px_-4px_currentColor]', large ? 'h-[26px] w-[34px]' : 'h-[18px] w-[24px]')}>
        <div className="absolute inset-x-1 top-1 h-[3px] rounded bg-black/20" /><div className="absolute top-2.5 bottom-1 left-1 w-1.5 rounded-sm bg-black/15" />
      </div>}
    </div>
    <span className={cx('block leading-tight', large ? 'min-h-[27px] text-[11px]' : 'truncate text-[10.5px]')}>{preset.name}</span>
  </button>
}
