/// «Готовые карусели»: плитки с живыми превью. Наведение — примерка на холсте с карточками пользователя, клик — применить.
/// Одна WebGL-сцена рисует все превью по 8 кадров при открытии; дальше плитки только листают готовые кадры.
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

const FRAMES = 8, STEP = 0.3, TILE_W = 96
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
  const frames = useRef(new Map<string, ImageBitmap[]>())
  const [hover, setHover] = useState<string | null>(null)
  const [applied, setApplied] = useState<string | null>(null)
  const aspect = project.width / project.height
  const tileH = Math.round(Math.min(150, TILE_W / aspect))

  // Кадры превью: по виду за кадр анимации, чтобы панель не замирала
  useEffect(() => {
    let cancelled = false, raf = 0
    const scale = 2, H = tileH * scale, W = Math.round(Math.min(TILE_W * scale, H * aspect)), Hh = Math.round(W / aspect)
    const canvas = new OffscreenCanvas(2, 2), renderer = new FrameRenderer(canvas)
    const { P, clips, group } = sampleWorld(project), fps = P.fps || 30
    const queue = [...CAROUSEL_PRESETS]
    const next = async () => {
      const preset = queue.shift()
      if (!preset || cancelled) return
      const g = presetView({ clips, project: P, time: 0, fps }, group, preset), world = clips.map(c => c.id === g.id ? g : c)
      const out: ImageBitmap[] = []
      for (let i = 0; i < FRAMES; i++) {
        renderer.render({ project: P, clips: world, assets: {}, subjects: [], time: renderTime(i * STEP, fps), W, H: Hh, video: () => null })
        out.push(await createImageBitmap(canvas))
        if (cancelled) return
      }
      frames.current.set(preset.id, out)
      draw(preset.id, 0)
      raf = requestAnimationFrame(() => void next())
    }
    raf = requestAnimationFrame(() => void next())
    return () => { cancelled = true; cancelAnimationFrame(raf); renderer.dispose(); for (const f of frames.current.values()) f.forEach(b => b.close()); frames.current.clear() }
  }, [project.width, project.height, project.fps, aspect, tileH])

  const draw = (id: string, i: number) => {
    const c = refs.current.get(id), list = frames.current.get(id)
    if (!c || !list) return
    const ctx = c.getContext('2d')!, b = list[i % list.length]
    if (c.width !== b.width || c.height !== b.height) { c.width = b.width; c.height = b.height }
    ctx.fillStyle = '#0b0b0e'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(b, 0, 0)
  }

  // Живые плитки: все листают свои 8 кадров
  useEffect(() => {
    let i = 0
    const timer = setInterval(() => { i++; for (const p of CAROUSEL_PRESETS) draw(p.id, i) }, STEP * 1000)
    return () => clearInterval(timer)
  }, [])

  // Примерка: вид на холсте и его ход с плейхеда, до 3 секунд по кругу
  useEffect(() => {
    if (!hover) return
    previewCarouselPreset(clip.id, hover)
    const s = useEditor.getState(), from = s.time, end = clip.start + clip.duration - 1 / (s.project.fps || 30)
    const span = Math.min(3, end - from), started = performance.now()
    let raf = 0
    if (span > 0.5) {
      const tick = (now: number) => {
        const p = useEditor.getState().carouselPreview, time = from + ((now - started) / 1000) % span
        if (p) { playback.preview(time); useEditor.setState({ carouselPreview: { ...p, time } }) }
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }
    return () => { cancelAnimationFrame(raf); previewCarouselPreset(clip.id, null); playback.preview(useEditor.getState().time) }
  }, [hover, clip.id, clip.start, clip.duration])

  return <div data-carousel-library="" className="grid grid-cols-3 gap-1.5" onMouseLeave={() => setHover(null)}>
    {CAROUSEL_PRESETS.map(p => <button key={p.id} type="button" data-carousel-preset={p.id} aria-pressed={applied === p.id} disabled={locked}
      title={p.ref ? `${p.name} — как ${p.ref}` : p.name}
      onMouseDown={e => e.preventDefault()} onMouseEnter={() => setHover(p.id)} onFocus={() => setHover(p.id)} onBlur={() => setHover(null)}
      onClick={() => { setHover(null); previewCarouselPreset(clip.id, null); applyCarouselPreset(clip.id, p.id); setApplied(p.id) }}
      className={cx('flex min-w-0 flex-col overflow-hidden rounded-md bg-bg text-left ring-1 transition-colors disabled:opacity-40',
        applied === p.id ? 'text-accent ring-accent/70' : 'text-muted ring-line enabled:hover:text-fg enabled:hover:ring-line-strong')}>
      <span className="flex w-full justify-center bg-[#0b0b0e]" style={{ height: tileH }}>
        <canvas ref={el => { if (el) refs.current.set(p.id, el); else refs.current.delete(p.id) }} className="block h-full max-w-full" style={{ aspectRatio: `${project.width} / ${project.height}` }} />
      </span>
      <span className="truncate px-1.5 py-1 text-[10.5px] leading-tight">{p.name}</span>
    </button>)}
  </div>
}
