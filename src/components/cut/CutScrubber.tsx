import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { Pause, Play, StepBack, StepForward } from 'lucide-react'
import { IDLE_RUNTIME, useEditor } from '../../store/editor'
import { masks } from '../../lib/masks'
import { formatTime } from '../../lib/media'
import { frameAt } from '../../lib/frames'
import { cutFrameRange, cutGaps } from '../../lib/cutRange'
import { cutPlayer } from '../../lib/cutPlayer'
import type { VideoAsset, VideoClip } from '../../lib/types'
import { cx } from '../ui/controls'

const LABEL_W = 132
const ROW_H = 26

/** Таймлайн внутри окна выреза: только отрезок слоя, по строке на объект. */
export function CutScrubber({ clip, asset }: { clip: VideoClip; asset: VideoAsset }) {
  const srcTime = useEditor((s) => s.cut.srcTime)
  const selectedId = useEditor((s) => s.cut.subjectId)
  const allSubjects = useEditor((s) => s.subjects)
  const runtime = useEditor((s) => s.runtime)
  useEditor((s) => s.maskVersion)
  const areaRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(500)
  const [playing, setPlaying] = useState(false)
  const scrubbing = useRef(false)

  useEffect(() => {
    const el = areaRef.current!
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(100, e.contentRect.width)))
    ro.observe(el)
    const v = cutPlayer.el
    const on = () => setPlaying(!!cutPlayer.el && !cutPlayer.el.paused)
    v?.addEventListener('play', on)
    v?.addEventListener('pause', on)
    return () => {
      ro.disconnect()
      v?.removeEventListener('play', on)
      v?.removeEventListener('pause', on)
    }
  }, [])

  const [f0, f1] = cutFrameRange(clip, asset)
  // Составной клип: кадры вырезанных пауз в ролик не входят — на шкале притушены
  const gaps = cutGaps(clip, asset)
  const t0 = asset.frameTimes[f0] ?? clip.srcIn
  const span = (asset.frameTimes[f1 + 1] ?? asset.duration) - t0
  const n = f1 - f0 + 1
  const xOfFrame = (f: number) => ((f - f0) / n) * width
  const frame = Math.min(f1, Math.max(f0, frameAt(asset.frameTimes, srcTime)))
  const subjects = allSubjects.filter((s) => s.clipId === clip.id)

  const seekAt = (clientX: number) => {
    const r = areaRef.current!.getBoundingClientRect()
    const f = f0 + Math.floor(((clientX - r.left) / r.width) * n)
    cutPlayer.pause()
    cutPlayer.seekFrame(f)
  }
  const down = (e: RPointerEvent) => {
    scrubbing.current = true
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    seekAt(e.clientX)
  }

  return (
    <div className="mt-3 shrink-0 overflow-hidden rounded-xl bg-panel ring-1 ring-line">
      <div className="flex items-center gap-3 border-b border-line px-3 py-1.5">
        <button type="button" title="Кадр назад (←)" onClick={() => cutPlayer.step(-1)} className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-fg">
          <StepBack size={14} />
        </button>
        <button type="button" title="Воспроизвести / пауза" onClick={() => cutPlayer.toggle()} className="flex h-7 w-7 items-center justify-center rounded-full bg-fg text-bg">
          {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" className="ml-0.5" />}
        </button>
        <button type="button" title="Кадр вперёд (→)" onClick={() => cutPlayer.step(1)} className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-fg">
          <StepForward size={14} />
        </button>
        <span className="font-mono text-[11px] tabular-nums text-muted">
          <span className="text-fg">{formatTime(Math.max(0, srcTime - (gaps.length ? t0 : clip.srcIn)), asset.fps)}</span> / {formatTime(gaps.length ? span : clip.duration, asset.fps)}
          <span className="ml-2 text-dim">
            кадр {frame - f0 + 1}/{n}
          </span>
        </span>
      </div>
      <div className="flex">
        <div className="shrink-0 border-r border-line" style={{ width: LABEL_W }}>
          <div className="h-3 border-b border-line" />
          {subjects.map((s) => (
            <div
              key={s.id}
              onClick={() => useEditor.getState().setCut({ subjectId: s.id })}
              className={cx('flex cursor-pointer items-center gap-2 border-b border-line/60 px-2.5 text-[11px] hover:bg-raised', selectedId === s.id && 'bg-accent-soft')}
              style={{ height: ROW_H }}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
              <span className={cx('truncate', !s.enabled && 'text-dim line-through')}>{s.name}</span>
            </div>
          ))}
          {subjects.length === 0 && <div className="flex items-center px-2.5 text-[11px] text-dim" style={{ height: ROW_H }}>Объектов нет</div>}
        </div>
        <div
          ref={areaRef}
          className="relative min-w-0 flex-1 cursor-pointer touch-none select-none"
          onPointerDown={down}
          onPointerMove={(e) => scrubbing.current && seekAt(e.clientX)}
          onPointerUp={() => (scrubbing.current = false)}
          onPointerCancel={() => (scrubbing.current = false)}
        >
          <div className="h-3 border-b border-line" />
          {subjects.map((s) => {
            const rt = runtime[s.id] ?? IDLE_RUNTIME
            const busy = rt.phase === 'tracking' || rt.phase === 'refining' || rt.phase === 'queued'
            const runs: { a: number; b: number; fine: boolean }[] = []
            let cur: { a: number; b: number; fine: boolean } | null = null
            for (let f = s.start; f <= s.end; f++) {
              const coarse = s.kind === 'tracked' && masks.has(s.id, f, 'coarse')
              const fine = masks.has(s.id, f, 'fine') && (s.kind === 'auto' || s.detail)
              const state = fine ? 2 : coarse ? 1 : 0
              if (state && cur && cur.b === f - 1 && cur.fine === (state === 2)) cur.b = f
              else if (state) {
                cur = { a: f, b: f, fine: state === 2 }
                runs.push(cur)
              } else cur = null
            }
            return (
              <div key={s.id} className="relative border-b border-line/60" style={{ height: ROW_H, background: `${s.color}10` }}>
                {runs.map((r) => (
                  <div
                    key={r.a}
                    className="pointer-events-none absolute top-[6px] bottom-[6px]"
                    style={{ left: xOfFrame(r.a), width: Math.max(1, xOfFrame(r.b + 1) - xOfFrame(r.a)), background: s.color, opacity: r.fine ? 0.9 : 0.45 }}
                  />
                ))}
                {busy && <div className="shimmer pointer-events-none absolute inset-0" />}
                {s.keyframes.map((k) => (
                  <div
                    key={k.frame}
                    title={k.frame === s.anchor ? 'Опорный кадр' : 'Кадр с правкой'}
                    className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 ring-1 ring-black/60"
                    style={{ left: xOfFrame(k.frame) + 1, background: k.frame === s.anchor ? '#fff' : s.color }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      useEditor.getState().setCut({ subjectId: s.id })
                      cutPlayer.pause()
                      cutPlayer.seekFrame(k.frame)
                    }}
                  />
                ))}
              </div>
            )
          })}
          {subjects.length === 0 && <div style={{ height: ROW_H }} />}
          {gaps.map(([a, b]) => (
            <div key={a} data-cut-gap="" title="Вырезано из ролика" className="pointer-events-none absolute top-0 bottom-0 bg-bg/70" style={{ left: xOfFrame(a), width: Math.max(1, xOfFrame(b + 1) - xOfFrame(a)) }} />
          ))}
          <div className="pointer-events-none absolute top-0 bottom-0 -ml-px w-0.5 bg-fg" style={{ left: xOfFrame(frame) }} />
        </div>
      </div>
    </div>
  )
}
