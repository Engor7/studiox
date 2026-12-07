/// Миниатюра и холст вычисляют одну и ту же анимацию, включая глубину и завершение.
import { useEffect, useRef, useState } from 'react'
import { useEditor } from '../../store/editor'
import { animAt, makeAnim, type AnimEdge, type AnimPreset } from '../../lib/enterExit'
import { SPLIT_COLORS, jitterAt, scrambleText, textPaletteAt, textRanks, textUnitPose, textUnitProgress } from '../../lib/textAnimation'
import { TEXT_UNITS } from '../../lib/textAnimationPresets'
import type { Clip } from '../../lib/types'
import { cx } from '../ui/controls'

const LINE_THUMB = 'M3 15 C 9 1, 17 2, 19 10 S 26 19, 29 5'
const rad = (deg: number) => deg * Math.PI / 180
const rgb = (c: number[]) => `rgb(${c.map(Math.round).join(',')})`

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
        const tx = a.text, em = parseFloat(ref.current.style.fontSize) || 12, step = Math.floor(p * a.frames / 2 + 1e-6)
        Array.from(ref.current.children).forEach((child, i) => {
          const el = child as HTMLElement, v = textUnitPose(a, textUnitProgress(p, ranks[i], count, tx.overlap), i, count, clip.id)
          // Те же каналы, что у холста: переворот — проекция и затенение, а не перспектива CSS.
          const jitter = v.jitter ? v.jitter * em * jitterAt(`${clip.id}:${i}`, step) : 0
          el.style.transform = `translate(${v.x * 100 + jitter}px, ${v.y * 100}px) rotate(${v.rotate}deg) skewX(${-v.skew}deg) scale(${v.scale * v.scaleX * Math.cos(rad(v.rotateY))}, ${v.scale * v.scaleY * Math.cos(rad(v.rotateX))})`
          el.style.opacity = String(v.opacity)
          const shade = 1 - 0.45 * Math.max(Math.abs(Math.sin(rad(v.rotateX))), Math.abs(Math.sin(rad(v.rotateY))))
          el.style.filter = `blur(${v.blur / 8}px)${shade < 0.9995 ? ` brightness(${shade})` : ''}`
          const at = tx.colors?.length ? rgb(textPaletteAt(tx, i, count > 1 ? i / (count - 1) : 0.5, p)) : ''
          el.style.color = at && v.tint > 0 ? `color-mix(in srgb, ${at} ${v.tint * 100}%, currentColor)` : ''
          const split = (tx.colors && tx.colors.length >= 2 ? tx.colors : SPLIT_COLORS)
          el.style.textShadow = [v.glow > 0 ? `0 0 ${v.glow * em}px ${at || 'currentColor'}` : '', v.split > 0 ? `${-v.split * em}px 0 ${split[0]}, ${v.split * em}px 0 ${split[1]}` : ''].filter(Boolean).join(', ')
          const text = el.dataset.text ?? el.textContent ?? ''
          el.dataset.text = text
          el.textContent = scrambleText(text, v.scramble, `${clip.id}:${i}`, step)
        })
        return
      }
      if (clip.kind === 'model') {
        // Как modelMatrix: глубина меняется вместе с масштабом X/Y, объём не превращается в плоскую карточку.
        const z = v.scale * Math.sqrt(v.scaleX * v.scaleY)
        ref.current.style.transform = `translate3d(${v.x * 110}px, ${v.y * 100}px, ${v.z * -70}px) rotateZ(${v.rotate}deg) rotateY(${v.rotateY}deg) rotateX(${v.rotateX}deg) scale3d(${v.scale * v.scaleX}, ${v.scale * v.scaleY}, ${z})`
        // opacity у контейнера сплющивает CSS-объём перед поворотом; прозрачность только у самих граней.
        ref.current.querySelectorAll<HTMLElement>('[data-anim-model-face]').forEach(face => { face.style.opacity = String(v.opacity) })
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
      const duration = clip.kind === 'model' ? (preset.duration ?? 0.8) * 1000 : 1350
      const tick = (now: number) => { place(Math.min(1, ((now - started) % (duration + 550)) / duration)); raf = requestAnimationFrame(tick) }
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
    {large && (clip.kind === 'model' || preset.group === '3d') && <span className="absolute top-1 right-1.5 text-[8px] font-semibold tracking-wide text-muted">3D</span>}
    {large && preset.text && <span className="absolute top-1.5 right-2 text-[8px] text-dim">{TEXT_UNITS[preset.text.unit]}</span>}
    <div className={cx('flex items-center justify-center overflow-hidden', large ? 'h-[62px]' : 'h-10')} style={{ perspective: 140 }}>
      {clip.kind === 'model' ? <div ref={ref} data-anim-model-thumb style={{ transformStyle: 'preserve-3d' }}><ModelCube size={large ? 25 : 19} /></div>
      : preset.group === 'line' ? <div ref={ref}><svg viewBox="0 0 32 20" className={large ? 'h-[36px] w-[58px]' : 'h-[24px] w-[40px]'} fill="none" stroke="currentColor" strokeLinecap="round">
        <path d={LINE_THUMB} strokeWidth={1.4} opacity={0.22} /><path ref={stroke} d={LINE_THUMB} pathLength={1} strokeWidth={2.4} />
      </svg></div>
      : preset.text ? <div ref={ref} className={cx('flex items-center font-bold', preset.text.unit === 'line' ? 'flex-col' : preset.text.unit === 'word' && 'gap-1')} style={{ fontSize: `${large ? preset.text.unit === 'char' ? 18 : 13 : preset.text.unit === 'char' ? 12 : 9}px`, overflow: preset.text.clip ? 'hidden' : undefined }}>{(preset.text.unit === 'char' ? Array.from('ТЕКСТ') : ['РАЗ', 'ДВА']).map((v,i)=><span key={i} className="inline-block">{v}</span>)}</div> : <div ref={ref} className={cx('relative overflow-hidden rounded-[4px] bg-current shadow-[0_4px_12px_-4px_currentColor]', large ? 'h-[26px] w-[34px]' : 'h-[18px] w-[24px]')}>
        <div className="absolute inset-x-1 top-1 h-[3px] rounded bg-black/20" /><div className="absolute top-2.5 bottom-1 left-1 w-1.5 rounded-sm bg-black/15" />
      </div>}
    </div>
    <span className={cx('block leading-tight', large ? 'min-h-[27px] text-[11px]' : 'truncate text-[10.5px]')}>{preset.name}</span>
  </button>
}

/** Шесть настоящих граней: читается и обратная сторона во время кувырка, включая светлую тему. */
function ModelCube({ size }: { size: number }) {
  return <div style={{ width: size, height: size, transformStyle: 'preserve-3d', transform: 'rotateX(-22deg) rotateY(-32deg)' }}>
    {['', 'rotateY(180deg)', 'rotateY(90deg)', 'rotateY(-90deg)', 'rotateX(90deg)', 'rotateX(-90deg)'].map((turn, i) => <div key={i} data-anim-model-face style={{
      position: 'absolute', inset: 0, border: '0.5px solid color-mix(in srgb, currentColor 65%, transparent)', borderRadius: 2,
      background: `color-mix(in srgb, currentColor ${[85, 55, 62, 70, 100, 45][i]}%, var(--color-panel))`,
      backfaceVisibility: 'hidden', transform: `${turn} translateZ(${size / 2}px)`,
    }} />)}
  </div>
}
