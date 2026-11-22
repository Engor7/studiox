/// «Готовые карусели»: плитки с живыми превью. Наведение — примерка на холсте с карточками пользователя, клик — применить.
/// Одна WebGL-сцена: при открытии — стоп-кадр каждого вида, при наведении плитка рисуется каждый кадр, плавно.
import { useEffect, useRef, useState } from 'react'
import { allCarDefs } from '../../lib/carousel/defs'
import { applyCarouselPreset, CAROUSEL_PRESETS, presetView, previewCarouselPreset } from '../../lib/carousel/presets'
import { FORM_SEAT } from '../../lib/carousel/actions'
import { newGroupClip, newShapeClip } from '../../lib/project'
import { playback } from '../../lib/playback'
import { renderTime } from '../../lib/timecode'
import type { Clip, GroupClip, Project, Prop } from '../../lib/types'
import { FrameRenderer } from '../../render/FrameRenderer'
import { useEditor } from '../../store/editor'
import { cx } from '../ui/controls'

/** Плитка: ширина колонки из четырёх и потолок высоты; стоп-кадр — через полсекунды хода, цикл наведения — 4 с */
const TILE_W = 70, TILE_H = 76, STILL = 0.5, LOOP = 4
/** Серые карточки превью: соседние заметно разные, чтобы читался порядок и изгиб */
const GRAYS = [0.66, 0.4, 0.78, 0.5, 0.7, 0.36, 0.84, 0.46]

/** Карусель на 8 серых карточках в кадре проекта: та же геометрия и тот же рендер, что на холсте. */
function sampleWorld(project: Project) {
  const P = { ...project, background: 'transparent' } as Project, m = Math.min(P.width, P.height)
  const h = Math.round(m * 0.3), w = Math.round(h * 0.75)
  const cards: Clip[] = GRAYS.map((g, i) => newShapeClip(P, 0, { id: `kthumb-card${i}`, track: `kthumb-row${i}`, parent: 'kthumb', duration: 10 },
    { size: [w, h, 0], radius: Math.round(w * 0.06), fill: [g, g, g * 1.02, 1] }))
  const props: Record<string, Prop> = {}
  for (const d of allCarDefs()) props[d.path] = { v: Array.isArray(d.def) ? [...d.def] : d.def as number, keys: [] }
  props['car.cell'] = { v: [w, h, 0], keys: [] }
  const base = newGroupClip(P, 0, { id: 'kthumb', track: 'kthumb', duration: 10, name: 'Карусель' })
  const group: GroupClip = { ...base, props: { ...base.props, ...props },
    carousel: { form: 'line', seat: FORM_SEAT.line, fit: 'contain', loop: false, close: false, motion: 'still', motionVersion: 1, fitScale: null } }
  return { P, clips: [...cards, group], group }
}

export function CarouselLibrary({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const project = useEditor(s => s.project)
  const refs = useRef(new Map<string, HTMLCanvasElement>())
  const engine = useRef<{ draw: (id: string, time: number) => void } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [applied, setApplied] = useState<string | null>(null)
  const aspect = project.width / project.height
  const tileH = Math.round(Math.min(TILE_H, TILE_W / aspect))

  // Одна сцена на все плитки: стоп-кадр каждого вида при открытии, по виду за кадр анимации
  useEffect(() => {
    let cancelled = false, raf = 0
    const H = tileH * 2, W = Math.round(H * aspect)
    const canvas = new OffscreenCanvas(2, 2), renderer = new FrameRenderer(canvas)
    const { P, clips, group } = sampleWorld(project), fps = P.fps || 30
    const worlds = new Map(CAROUSEL_PRESETS.map(p => [p.id, null as Clip[] | null]))
    const worldOf = (id: string) => {
      let w = worlds.get(id)
      if (!w) {
        const g = presetView({ clips, project: P, time: 0, fps }, group, CAROUSEL_PRESETS.find(p => p.id === id)!)
        worlds.set(id, w = clips.map(c => c.id === g.id ? g : c))
      }
      return w
    }
    const draw = (id: string, time: number) => {
      const target = refs.current.get(id)
      if (!target || cancelled) return
      renderer.render({ project: P, clips: worldOf(id), assets: {}, subjects: [], time: renderTime(time, fps), W, H, video: () => null })
      if (target.width !== W || target.height !== H) { target.width = W; target.height = H }
      const ctx = target.getContext('2d')!
      ctx.fillStyle = '#0b0b0e'
      ctx.fillRect(0, 0, W, H)
      ctx.drawImage(canvas, 0, 0)
      target.dataset.ready = ''
    }
    engine.current = { draw }
    const queue = CAROUSEL_PRESETS.map(p => p.id)
    const next = () => { const id = queue.shift(); if (!id || cancelled) return; draw(id, STILL); raf = requestAnimationFrame(next) }
    raf = requestAnimationFrame(next)
    return () => { cancelled = true; engine.current = null; cancelAnimationFrame(raf); renderer.dispose() }
  }, [project.width, project.height, project.fps, aspect, tileH])

  // Наведение: плитка играет вид плавно, холст примеряет его на карточках пользователя с плейхеда, до 3 секунд по кругу
  useEffect(() => {
    if (!hover) return
    previewCarouselPreset(clip.id, hover)
    const s = useEditor.getState(), from = s.time, end = clip.start + clip.duration - 1 / (s.project.fps || 30)
    const span = Math.min(3, end - from), started = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const sec = (now - started) / 1000
      engine.current?.draw(hover, STILL + sec % LOOP)
      const p = useEditor.getState().carouselPreview
      if (p && span > 0.5) { const time = from + sec % span; playback.preview(time); useEditor.setState({ carouselPreview: { ...p, time } }) }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); engine.current?.draw(hover, STILL); previewCarouselPreset(clip.id, null); playback.preview(useEditor.getState().time) }
  }, [hover, clip.id, clip.start, clip.duration])

  return <div data-carousel-library="" className="grid grid-cols-4 gap-1" onMouseLeave={() => setHover(null)}>
    {CAROUSEL_PRESETS.map(p => <button key={p.id} type="button" data-carousel-preset={p.id} aria-pressed={applied === p.id} disabled={locked}
      title={p.name} aria-label={p.name}
      onMouseDown={e => e.preventDefault()} onMouseEnter={e => { if (!e.buttons) setHover(p.id) }} onMouseMove={e => { if (!e.buttons && hover !== p.id) setHover(p.id) }} onFocus={() => setHover(p.id)} onBlur={() => setHover(null)}
      onClick={() => { setHover(null); previewCarouselPreset(clip.id, null); applyCarouselPreset(clip.id, p.id); setApplied(p.id) }}
      className={cx('flex min-w-0 flex-col overflow-hidden rounded-md bg-bg text-left ring-1 transition-colors disabled:opacity-40',
        applied === p.id ? 'text-accent ring-accent/70' : 'text-muted ring-line enabled:hover:text-fg enabled:hover:ring-line-strong')}>
      <span className="flex w-full justify-center bg-[#0b0b0e]" style={{ height: tileH }}>
        <canvas ref={el => { if (el) refs.current.set(p.id, el); else refs.current.delete(p.id) }} className="block h-full max-w-full" style={{ aspectRatio: `${project.width} / ${project.height}` }} />
      </span>
    </button>)}
  </div>
}
