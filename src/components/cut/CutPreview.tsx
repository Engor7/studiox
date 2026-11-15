import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { paintCutBrush } from '../../lib/cutBrush'
import { smoothStroke } from '../../lib/lineShapes'
import type { CutPoint } from '../../lib/cutRegion'
import { Renderer } from '../../gl/Renderer'
import { useEditor } from '../../store/editor'
import { masks } from '../../lib/masks'
import { frameAt } from '../../lib/frames'
import { cutContext, cutPlayer } from '../../lib/cutPlayer'
import { thumbs } from '../../lib/thumbs'
import { brushCut, regionCut, clearCutHover, clickCut, cycleCutVariant, hoverCut, useCutSelect, removeCutEdit, showCutMarks, warmCutFrame } from '../../lib/cutSelect'
import { DEFAULT_MATTE, type Subject, type VideoAsset, type ImageAsset, type CutClip } from '../../lib/types'

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Рисует маску объекта цветом: заливка (в режиме выделения) и контур. */
function paintMask(mask: Uint8Array, w: number, h: number, color: string, fill: boolean, out: ImageData) {
  const [r, g, b] = hexToRgb(color)
  const d = new Uint32Array(out.data.buffer)
  const palette = Uint32Array.from({ length: 256 }, (_, a) => r | g << 8 | b << 16 | (fill ? Math.round(a * .45) : 0) << 24)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      const i = row + x
      const a = mask[i]
      const inside = a >= 128
      const left = x ? mask[i - 1] >= 128 : false
      const up = y ? mask[i - w] >= 128 : false
      const right = x + 1 < w ? mask[i + 1] >= 128 : inside
      const down = y + 1 < h ? mask[i + w] >= 128 : inside
      const edge = inside !== right || inside !== down || inside !== left || inside !== up
      d[i] = edge ? inside ? 0xffffffff : 0xff141414 : palette[a]
    }
  }
}

/** Превью исходника в окне выреза: режимы маски + подсказки нейросети кликами. */
export function CutPreview({ clip, asset }: { clip: CutClip; asset: VideoAsset | ImageAsset }) {
  const cut = useEditor((s) => s.cut)
  const frame = cutPlayer.frame()
  const selection = useCutSelect()
  const allSubjects = useEditor((s) => s.subjects)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const viewport = useRef({ zoom: 1, x: 0, y: 0 })
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const stageRef = useRef(stage)
  stageRef.current = stage
  const [spaceDown, setSpaceDown] = useState(false)
  const spaceRef = useRef(false)
  const panGesture = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const pointerClient = useRef<{ x: number; y: number } | null>(null)
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [altDown, setAltDown] = useState(false)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const [pen, setPen] = useState<CutPoint[]>([])
  const penRef = useRef<CutPoint[]>([])
  const [hints, setHints] = useState(0)
  const liveRef = useRef<{ id: string; frame: number; pixels: Uint8Array; width: number; height: number } | null>(null)
  const liveVersion = useRef(0)
  const gestureRef = useRef<Gesture | null>(null)
  const requestRef = useRef<() => void>(() => {})
  const sizeRef = useRef({ W: 1, H: 1 })

  useEffect(() => { clearCutHover(); liveRef.current = null; gestureRef.current = null; setGesture(null); penRef.current = []; setPen([]); requestRef.current() }, [cut.tool, cut.subjectId, frame, selection.brushMode])

  useEffect(() => {
    const canvas = canvasRef.current!
    const v = videoRef.current
    const overlay = overlayRef.current!
    const renderer = new Renderer(canvas)
    const ovCtx = overlay.getContext('2d')!
    const ovMask = new OffscreenCanvas(1, 1)
    const ovMaskCtx = ovMask.getContext('2d')!
    let ovImage: ImageData | null = null
    let ovKey = ''
    let sourceViewKey = ''
    let srcKey = 0
    let viewGeneration = 0
    let hasFrame = asset.kind === 'image'
    let mediaTime = 0
    let raf = 0
    cutPlayer.attach(v)

    /** src — новый кадр для загрузки (видео или кадр из кэша перемотки); null — тот же, что был. */
    const render = (src: TexImageSource | null) => {
      raf = 0
      const c = cutContext()
      if (!c || !hasFrame) return
      if (v && src === v && v.readyState < 2) return
      const s = useEditor.getState()
      const subjects = s.subjects.filter((x) => x.clipId === c.clip.id)
      const frame = c.asset.kind === 'video' ? Math.min(c.f1, Math.max(c.f0, frameAt(c.asset.frameTimes, mediaTime))) : 0
      const hover = useCutSelect.getState().preview
      const active = hover?.id === s.cut.subjectId && hover?.frame === frame ? hover : null
      const live = liveRef.current?.id === s.cut.subjectId && liveRef.current.frame === frame ? liveRef.current : null
      const replacement = live ?? (active ? { pixels: active.variants[active.index].pixels, width: active.width, height: active.height } : null)
      const getMask = (i: number) => {
        if (!replacement) return masks.union(subjects, i)
        const data = replacement.pixels.slice()
        for (const sub of subjects) {
          if (!sub.enabled || sub.id === s.cut.subjectId) continue
          const other = masks.subjectMask(sub, i)
          if (other) for (let j = 0; j < data.length; j++) data[j] = Math.max(data[j], other[j])
        }
        return { data, width: replacement.width, height: replacement.height }
      }
      const { W, H } = sizeRef.current
      const original = s.cut.view === 'overlay' || s.cut.view === 'original'
      const sourceView = `${srcKey}|${W}|${H}`
      // Наведение меняет только отдельную подсветку; исходник уже нарисован.
      if (!original || sourceViewKey !== sourceView) renderer.render({
        source: src,
        sourceKey: srcKey,
        sourceWidth: c.asset.width,
        sourceHeight: c.asset.height,
        maskIndex: s.cut.view === 'overlay' || s.cut.view === 'original' ? -1 : getMask(frame) ? frame : -1,
        maskGeneration: ++viewGeneration,
        getMask,
        matte: c.clip.cutout?.matte ?? DEFAULT_MATTE,
        view: s.cut.view === 'overlay' ? 'original' : s.cut.view,
        checker: true,
        width: W,
        height: H,
      })
      sourceViewKey = original ? sourceView : ''
      // Цвет — только у объектов и только в «Подсветке»; диагностические виды ничем не закрыты.
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const ow = Math.max(1, Math.min(c.asset.width, Math.round(overlay.clientWidth * viewport.current.zoom * dpr)))
      const oh = Math.max(1, Math.round(ow * c.asset.height / c.asset.width))
      if (overlay.width !== ow || overlay.height !== oh) { overlay.width = ow; overlay.height = oh; ovKey = '' }
      const key = `${frame}|${masks.generation}|${s.cut.view}|${s.cut.subjectId}|${ow}|${oh}|${useCutSelect.getState().painted}|${active?.index}|${liveVersion.current}|${subjects.map(x => `${x.id}:${x.enabled}:${x.color}`).join()}`
      if (key === ovKey) return
      ovKey = key
      ovCtx.clearRect(0, 0, ow, oh)
      if (s.cut.view === 'matte' && viewport.current.zoom >= 4) {
        const mask = getMask(frame)
        ovCtx.fillStyle = 'black'; ovCtx.fillRect(0, 0, ow, oh)
        if (mask) {
          ovMask.width = mask.width; ovMask.height = mask.height; ovImage = null
          const raw = new ImageData(mask.width, mask.height)
          for (let i = 0; i < mask.data.length; i++) raw.data.set([mask.data[i], mask.data[i], mask.data[i], 255], i * 4)
          ovMaskCtx.putImageData(raw, 0, 0)
          ovCtx.imageSmoothingEnabled = false
          ovCtx.drawImage(ovMask, 0, 0, ow, oh)
        }
      }
      if (s.cut.view === 'overlay') for (const sub of subjects) {
        if (!sub.enabled) continue
        const mask = sub.id === s.cut.subjectId && replacement ? replacement.pixels : masks.subjectMask(sub, frame)
        const dims = sub.id === s.cut.subjectId && replacement ? { w: replacement.width, h: replacement.height } : masks.dims(sub.id)
        if (!mask || !dims) continue
        if (ovMask.width !== dims.w || ovMask.height !== dims.h) { ovMask.width = dims.w; ovMask.height = dims.h; ovImage = null }
        ovImage ??= new ImageData(dims.w, dims.h)
        paintMask(mask, dims.w, dims.h, sub.color, true, ovImage)
        ovMaskCtx.putImageData(ovImage, 0, 0)
        ovCtx.imageSmoothingEnabled = viewport.current.zoom < 4
        ovCtx.drawImage(ovMask, 0, 0, ow, oh)
      }
      overlay.dataset.painted = String(performance.now())
    }
    const request = () => {
      if (!raf) raf = requestAnimationFrame(() => render(null))
    }
    requestRef.current = request
    const newFrame = (t: number) => {
      mediaTime = t
      srcKey++
      hasFrame = true
      thumbFrame = null
      cancelAnimationFrame(raf)
      raf = 0
      render(v)
    }
    // Перемотка: пока оригинал ищет кадр, показываем кадр из кэша перемотки
    let thumbFrame: number | null = null
    const showThumb = () => {
      const c = cutContext()
      if (thumbFrame === null || !c || c.asset.kind !== 'video' || !v?.seeking) return
      thumbs.focus(c.asset.id, thumbFrame)
      const exact = thumbs.get(c.asset.id, thumbFrame)
      const near = exact ? { frame: thumbFrame, bmp: exact } : thumbs.nearest(c.asset.id, thumbFrame, 12)
      if (!near) return
      const bmp = near.bmp
      mediaTime = c.asset.frameTimes[near.frame]
      srcKey++
      hasFrame = true
      render(bmp)
    }
    cutPlayer.onSeek = (frame) => {
      thumbFrame = frame
      // Поиск кадра начнётся сразу после этого вызова — проверяем на следующем кадре анимации
      requestAnimationFrame(showThumb)
    }
    const offThumbs = thumbs.onDecoded(showThumb)

    let handle = 0
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      newFrame(meta.mediaTime)
      useEditor.getState().setCut({ srcTime: meta.mediaTime })
      // Воспроизведение — по кругу в пределах слоя
      const c = cutContext()
      if (c?.asset.kind === 'video' && v && !v.paused && frameAt(c.asset.frameTimes, meta.mediaTime) >= c.f1) cutPlayer.seekFrame(c.f0)
      handle = v?.requestVideoFrameCallback(onFrame) ?? 0
    }
    handle = v?.requestVideoFrameCallback(onFrame) ?? 0
    const onLoaded = () => {
      cutPlayer.seek(useEditor.getState().cut.srcTime)
      if (v) newFrame(v.currentTime)
    }
    const onSeeked = () => {
      if (!v) return
      // Пока искали кадр, плейхед утащили дальше — сразу ищем следующий
      if (cutPlayer.pending !== null) {
        const next = cutPlayer.pending
        cutPlayer.pending = null
        if (Math.abs(next - v.currentTime) > 1e-3) {
          v.currentTime = next
          return
        }
      }
      if (v.paused) newFrame(v.currentTime)
      useEditor.getState().setCut({ srcTime: v.currentTime })
    }
    v?.addEventListener('loadeddata', onLoaded)
    v?.addEventListener('seeked', onSeeked)
    const offSelection = useCutSelect.subscribe((next, previous) => {
      if (next.preview !== previous.preview) {
        cancelAnimationFrame(raf)
        render(null)
      }
    })
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.maskVersion !== prev.maskVersion || s.subjects !== prev.subjects || s.clips !== prev.clips || s.cut.view !== prev.cut.view || s.cut.subjectId !== prev.cut.subjectId || s.cut.editing !== prev.cut.editing) request()
    })
    if (asset.kind === 'image') {
      srcKey++
      render(asset.bitmap)
    }
    return () => {
      cancelAnimationFrame(raf)
      v?.cancelVideoFrameCallback(handle)
      v?.removeEventListener('loadeddata', onLoaded)
      v?.removeEventListener('seeked', onSeeked)
      unsub()
      offSelection()
      offThumbs()
      cutPlayer.onSeek = null
      cutPlayer.attach(null)
      renderer.dispose()
    }
  }, [asset])

  useEffect(() => {
    const el = wrapRef.current!
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const ar = asset.width / asset.height
      let w = width
      let h = w / ar
      if (h > height) {
        h = height
        w = h * ar
      }
      setStage({ w: Math.floor(w), h: Math.floor(h) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [asset.width, asset.height])

  useEffect(() => {
    if (!stage.w) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const k = Math.min(1, (stage.w * zoom * dpr) / asset.width)
    sizeRef.current = { W: Math.round(asset.width * k), H: Math.round(asset.height * k) }
    requestRef.current()
  }, [stage.w, stage.h, asset.width, asset.height, zoom])

  const moveView = (z: number, x: number, y: number) => {
    const r = wrapRef.current!.getBoundingClientRect(), st = stageRef.current
    const limitX = (r.width + st.w * z) / 2 - Math.min(r.width, st.w * z) / 4
    const limitY = (r.height + st.h * z) / 2 - Math.min(r.height, st.h * z) / 4
    const next = { zoom: z, x: z === 1 ? 0 : Math.min(limitX, Math.max(-limitX, x)), y: z === 1 ? 0 : Math.min(limitY, Math.max(-limitY, y)) }
    viewport.current = next
    setZoom(next.zoom); setPan({ x: next.x, y: next.y })
    clearCutHover()
  }
  const zoomAt = (z: number, clientX?: number, clientY?: number) => {
    const r = wrapRef.current!.getBoundingClientRect(), v = viewport.current
    const x = (clientX ?? r.left + r.width / 2) - r.left - r.width / 2
    const y = (clientY ?? r.top + r.height / 2) - r.top - r.height / 2
    z = Math.min(16, Math.max(1, z))
    moveView(z, x - (x - v.x) * z / v.zoom, y - (y - v.y) * z / v.zoom)
  }

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      setAltDown(e.altKey)
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName))) return
      if (e.code === 'Space') { spaceRef.current = e.type === 'keydown'; setSpaceDown(spaceRef.current); clearCutHover(); e.preventDefault() }
      if (e.type === 'keydown' && (e.metaKey || e.ctrlKey) && ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract'].includes(e.code)) {
        e.preventDefault()
        zoomAt(e.code === 'Digit0' ? 1 : viewport.current.zoom * (e.code === 'Minus' || e.code === 'NumpadSubtract' ? .8 : 1.25))
      }
      if (e.type === 'keyup' && /^(Alt|Shift)(Left|Right)$/.test(e.code) && !e.altKey && !e.shiftKey && useCutSelect.getState().preview?.mode !== 'replace') clearCutHover()
    }
    const off = () => { setAltDown(false); spaceRef.current = false; setSpaceDown(false); panGesture.current = null; gestureRef.current = null; liveRef.current = null; setGesture(null); requestRef.current() }
    const brush = () => {
      const s = useEditor.getState(), sub = s.subjects.find(x => x.id === s.cut.subjectId)
      useCutSelect.setState({ brushMode: sub && masks.has(sub.id, cutPlayer.frame(), 'coarse') ? 'exact' : 'object' })
    }
    window.addEventListener('cut-brush-open', brush)
    window.addEventListener('keydown', on, true)
    window.addEventListener('keyup', on, true)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('cut-brush-open', brush)
      window.removeEventListener('keydown', on, true)
      window.removeEventListener('keyup', on, true)
      window.removeEventListener('blur', off)
    }
  }, [])

  useEffect(() => {
    const el = wrapRef.current!
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        // WheelEvent округляет clientX/Y, PointerEvent сохраняет субпиксельную позицию.
        const p = pointerClient.current
        const precise = p && Math.abs(p.x - e.clientX) < 1 && Math.abs(p.y - e.clientY) < 1 ? p : { x: e.clientX, y: e.clientY }
        zoomAt(viewport.current.zoom * Math.exp(-e.deltaY * .002), precise.x, precise.y)
      } else if (e.shiftKey || viewport.current.zoom === 1) {
        if (!useEditor.getState().cut.editing) return
        e.preventDefault()
        cycleCutVariant(e.deltaY > 0 ? 1 : -1)
      } else {
        e.preventDefault()
        const v = viewport.current
        moveView(v.zoom, v.x - e.deltaX, v.y - e.deltaY)
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const subjects = allSubjects.filter((x) => x.clipId === clip.id)
  const subject: Subject | null = subjects.find((x) => x.id === cut.subjectId) ?? null
  const promptMode = cut.editing && subject?.kind === 'tracked'
  useEffect(() => { if (promptMode) warmCutFrame(asset.id, frame) }, [asset.id, frame, promptMode])
  const keyframe = subject?.keyframes.find(k => k.frame === frame)
  const closePen = (alt: boolean, shift: boolean) => {
    const points = penRef.current
    if (points.length < 3 || !subject) return
    penRef.current = []; setPen([]); setHints(n => n + 1)
    void regionCut(subject.id, frame, points, 'pen', mode(alt, shift))
  }
  useEffect(() => {
    const key = (event: Event) => {
      const e = (event as CustomEvent<KeyboardEvent>).detail
      if (!promptMode || cut.tool !== 'pen' || !penRef.current.length) return
      if (e.code === 'Escape') { penRef.current = []; setPen([]) }
      else if (e.code === 'Enter' || e.code === 'NumpadEnter') closePen(e.altKey, e.shiftKey)
      else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') { penRef.current = penRef.current.slice(0, -1); setPen(penRef.current) }
      else return
      event.preventDefault()
    }
    window.addEventListener('cut-pen-key', key)
    return () => window.removeEventListener('cut-pen-key', key)
  })
  const norm = (e: RPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const begin = (g: Gesture | null) => {
    gestureRef.current = g
    setGesture(g)
    const dims = subject && masks.dims(subject.id)
    liveRef.current = g?.brush && selection.brushMode === 'exact' && g.base && dims && subject ? { id: subject.id, frame, width: dims.w, height: dims.h, pixels: paintCutBrush(g.base, dims.w, dims.h, asset.width, asset.height, g.path, selection.brushSize, selection.softness, g.erase) } : null
    liveVersion.current++
    requestRef.current()
  }
  const mode = (alt: boolean, shift: boolean) => alt ? 'remove' as const : shift ? 'add' as const : 'replace' as const
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (spaceRef.current || e.button !== 0 || !promptMode || selection.pendingRegion) return
    cutPlayer.pause()
    const p = norm(e)
    if (cut.tool === 'pen') {
      clearCutHover()
      const first = penRef.current[0], last = penRef.current.at(-1)
      if (first && penRef.current.length >= 3 && Math.hypot((p.x - first.x) * stage.w * zoom, (p.y - first.y) * stage.h * zoom) < 9) closePen(e.altKey, e.shiftKey)
      else if (!last || Math.hypot((p.x - last.x) * stage.w, (p.y - last.y) * stage.h) > 2) { penRef.current = [...penRef.current, p]; setPen(penRef.current) }
      return
    }
    if (cut.tool === 'brush') clearCutHover()
    const dims = subject && masks.dims(subject.id)
    begin({ base: subject && dims ? masks.subjectMask(subject, frame)?.slice() ?? new Uint8Array(dims.w * dims.h) : undefined, path: [p], moved: false, erase: e.altKey, brush: cut.tool === 'brush', mode: mode(e.altKey, e.shiftKey) })
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (spaceRef.current || e.metaKey || e.ctrlKey) return
    const p = norm(e), g = gestureRef.current
    setPointer(p)
    if (!g) {
      if (promptMode && subject && cut.tool === 'add') hoverCut(subject.id, frame, p.x, p.y, mode(e.altKey, e.shiftKey))
      return
    }
    const first = g.path[0], last = g.path[g.path.length - 1]
    const moved = g.moved || Math.hypot((p.x - first.x) * stage.w, (p.y - first.y) * stage.h) > 4
    if (moved && !g.brush) clearCutHover()
    if (g.brush || Math.hypot((p.x - last.x) * stage.w, (p.y - last.y) * stage.h) * zoom >= 1) {
      const r = e.currentTarget.getBoundingClientRect()
      const points = (e.nativeEvent.getCoalescedEvents?.() ?? []).map(q => ({ x: (q.clientX - r.left) / r.width, y: (q.clientY - r.top) / r.height }))
      begin({ ...g, moved, path: [...g.path, ...points, p] })
    }
  }
  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current, p = norm(e)
    begin(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!g || !subject) return
    if (g.brush && selection.brushMode === 'exact') brushCut(subject.id, frame, [...g.path, p], selection.brushSize, selection.softness, g.erase)
    else if (g.brush) { setHints(n => n + 1); void regionCut(subject.id, frame, [...g.path, p], 'objectBrush', g.mode, selection.brushSize) }
    else if (g.moved) {
      const raw = [...g.path, p, g.path[0]].map(q => [q.x * stage.w, q.y * stage.h] as [number, number])
      const points = smoothStroke(raw, 12 / zoom, 2 / zoom).map(([x, y]) => ({ x: x / stage.w, y: y / stage.h }))
      setHints(n => n + 1)
      void regionCut(subject.id, frame, points, 'lasso', g.mode)
    }
    else if (!g.moved) void clickCut(subject.id, frame, p.x, p.y, g.mode)
  }
  const cursor = spaceDown ? 'grab' : promptMode ? cut.tool === 'brush' ? 'none' : altDown ? 'cell' : 'crosshair' : 'default'
  const regionPath = selection.pendingRegion?.points ?? (cut.tool === 'pen' ? [...pen, ...(pointer && pen.length ? [pointer] : [])] : gesture?.path ?? [])
  const displayPath = gesture?.moved && !gesture.brush && !selection.pendingRegion ? smoothStroke(regionPath.map(p => [p.x * stage.w, p.y * stage.h]), 12 / zoom, 2 / zoom).map(([x, y]) => ({ x: x / stage.w, y: y / stage.h })) : regionPath
  const objectStroke = selection.pendingRegion?.kind === 'stroke' || gesture?.brush && selection.brushMode === 'object'
  const showRegion = !!selection.pendingRegion || cut.tool === 'pen' && pen.length > 0 || gesture && (gesture.moved && !gesture.brush || objectStroke)
  const pathData = displayPath.map((p, i) => `${i ? 'L' : 'M'}${p.x * stage.w},${p.y * stage.h}`).join(' ') + (selection.pendingRegion?.kind === 'loop' ? ' Z' : '')

  return (
    <div ref={wrapRef} data-cut-viewport data-zoom={zoom} data-pan-x={pan.x} data-pan-y={pan.y} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
      onPointerDownCapture={e => {
        if (e.button !== 1 && !(e.button === 0 && spaceRef.current)) return
        e.preventDefault(); e.stopPropagation(); clearCutHover()
        panGesture.current = { x: e.clientX, y: e.clientY, px: viewport.current.x, py: viewport.current.y }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMoveCapture={e => {
        pointerClient.current = { x: e.clientX, y: e.clientY }
        const g = panGesture.current
        if (!g) return
        e.preventDefault(); e.stopPropagation()
        moveView(viewport.current.zoom, g.px + e.clientX - g.x, g.py + e.clientY - g.y)
      }}
      onPointerUpCapture={e => { if (panGesture.current) { e.stopPropagation(); panGesture.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId) } }}
      onPointerCancel={() => { panGesture.current = null }}>
      <div className="relative shrink-0 overflow-hidden bg-black" style={{ width: stage.w, height: stage.h, transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}>
        {asset.kind === 'video' && <video ref={videoRef} src={asset.url} className="absolute inset-0 h-full w-full opacity-0" playsInline muted preload="auto" />}
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
        <canvas data-cut-overlay ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" style={{ imageRendering: zoom >= 4 ? 'pixelated' : 'auto' }} />
        <div
          className="absolute inset-0 touch-none select-none"
          data-cut-preview
          style={{ cursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={e => { if (cut.tool === 'pen') closePen(e.altKey, e.shiftKey) }}
          onPointerCancel={() => begin(null)}
          onLostPointerCapture={() => { if (gestureRef.current) begin(null) }}
          onPointerLeave={() => { setPointer(null); showCutMarks(null); if (!gestureRef.current) clearCutHover() }}
        >
          {showRegion && <svg data-cut-region data-pending={!!selection.pendingRegion} data-cut-pen={cut.tool === 'pen' || undefined} className={`pointer-events-none absolute inset-0 ${selection.pendingRegion ? 'animate-pulse' : ''}`} width={stage.w} height={stage.h}>
            {objectStroke && <path d={pathData} fill="none" stroke={subject?.color ?? 'white'} strokeOpacity=".4" strokeWidth={selection.brushSize / asset.width * stage.w} strokeLinecap="round" strokeLinejoin="round" />}
            <path d={pathData} fill="none" stroke="#111" strokeWidth={3 / zoom} strokeLinejoin="round" />
            <path d={pathData} fill="none" stroke="white" strokeWidth={1 / zoom} strokeDasharray={objectStroke ? undefined : `${5 / zoom} ${4 / zoom}`} strokeLinejoin="round" />
            {cut.tool === 'pen' && pen.map((p, i) => <circle key={i} cx={p.x * stage.w} cy={p.y * stage.h} r={(i ? 3 : 5) / zoom} fill={i ? '#111' : subject?.color ?? 'white'} stroke="white" strokeWidth={1 / zoom} />)}
          </svg>}
          {promptMode && !spaceDown && cut.tool === 'brush' && pointer && (
            <svg data-cut-brush data-erase={gesture?.erase ?? altDown} className="pointer-events-none absolute inset-0" width={stage.w} height={stage.h} style={{ overflow: 'visible' }}>
              <g transform={`translate(${pointer.x * stage.w},${pointer.y * stage.h})`} fill="none" strokeWidth={1 / zoom}>
                <circle data-cut-brush-outer r={selection.brushSize / asset.width * stage.w / 2} stroke="#111" strokeWidth={3 / zoom} />
                <circle r={selection.brushSize / asset.width * stage.w / 2} stroke="white" />
                {selection.brushMode === 'exact' && selection.softness > 0 && <circle data-cut-brush-inner r={selection.brushSize / asset.width * stage.w / 2 * (1 - selection.softness)} stroke="white" strokeDasharray={`${2 / zoom} ${2 / zoom}`} />}
                <path d={`M ${-3 / zoom} 0 H ${3 / zoom}${(gesture?.erase ?? altDown) ? '' : ` M 0 ${-3 / zoom} V ${3 / zoom}`}`} stroke="black" strokeWidth={3 / zoom} />
                <path d={`M ${-3 / zoom} 0 H ${3 / zoom}${(gesture?.erase ?? altDown) ? '' : ` M 0 ${-3 / zoom} V ${3 / zoom}`}`} stroke="white" />
              </g>
            </svg>
          )}
          {selection.marks === subject?.id && keyframe?.edits?.map((edit, i) => {
            const point = edit.kind === 'click' ? edit.point : edit.kind === 'brush' || edit.kind === 'region' ? edit.points[0] : edit.kind === 'box' ? { x: (edit.box.x0 + edit.box.x1) / 2, y: (edit.box.y0 + edit.box.y1) / 2 } : null
            return point && <button type="button" title={edit.kind === 'brush' ? 'Удалить мазок' : 'Удалить эту правку'} data-cut-edit={i} data-cut-edit-kind={edit.kind} key={i} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); void removeCutEdit(subject!.id, frame, i) }} onPointerEnter={() => showCutMarks(subject!.id)} onPointerLeave={() => showCutMarks(null)} className="absolute h-2.5 w-2.5 rounded-full border border-white bg-black/50 hover:bg-accent" style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%`, transform: `translate(-50%,-50%) scale(${1 / zoom})` }} />
          })}
          {(selection.busy || selection.pendingRegion) && <span data-cut-busy className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-black/70 px-2 py-1 text-[11px] text-white">{selection.pendingRegion ? 'Выделение объектов…' : 'Подготовка выделения…'}</span>}
          {zoom === 1 && promptMode && pointer && hints < 3 && !showRegion && !selection.pendingRegion && !selection.busy && <span data-cut-region-hint className="pointer-events-none absolute rounded-md bg-black/75 px-2 py-1 text-[11px] text-white" style={{ left: Math.min(stage.w - 235, pointer.x * stage.w + 16), top: Math.max(4, Math.min(stage.h - 30, pointer.y * stage.h + 18)) }}>Обведи или проведи по объекту</span>}
          {zoom === 1 && selection.preview && selection.preview.variants.length > 1 && <span data-cut-variant className="pointer-events-none absolute bottom-3 right-3 rounded-md bg-black/70 px-2 py-1 text-[11px] text-white">{selection.preview.index + 1} / {selection.preview.variants.length} · Колёсико — крупнее или мельче</span>}

        </div>
      </div>
      <div data-cut-zoom className="absolute bottom-3 right-3 flex items-center overflow-hidden rounded-lg bg-panel/95 text-[11px] shadow ring-1 ring-line">
        <button title="Уменьшить (⌘−)" className="px-3 py-2 hover:bg-raised" onClick={() => zoomAt(viewport.current.zoom / 1.25)}>−</button>
        <button title="По размеру (⌘0)" className="min-w-14 px-2 py-2 tabular-nums hover:bg-raised" onClick={() => zoomAt(1)}>{zoom === 1 ? 'По размеру' : `${Math.round(zoom * 100)}%`}</button>
        <button title="Увеличить (⌘+)" className="px-3 py-2 hover:bg-raised" onClick={() => zoomAt(viewport.current.zoom * 1.25)}>+</button>
      </div>
    </div>
  )
}

interface Gesture {
  base?: Uint8Array
  path: { x: number; y: number }[]
  moved: boolean
  erase: boolean
  brush: boolean
  mode: 'replace' | 'add' | 'remove'
}
