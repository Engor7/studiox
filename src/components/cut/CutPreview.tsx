import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { Renderer } from '../../gl/Renderer'
import { useEditor } from '../../store/editor'
import { masks } from '../../lib/masks'
import { frameAt } from '../../lib/frames'
import { cutContext, cutPlayer } from '../../lib/cutPlayer'
import { thumbs } from '../../lib/thumbs'
import { addPoint, addPoints, removePoint, setBox } from '../../lib/engine'
import { DEFAULT_MATTE, type PromptBox, type PromptPoint, type Subject, type VideoAsset, type ImageAsset, type CutClip } from '../../lib/types'

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Рисует маску объекта цветом: заливка (в режиме выделения) и контур. */
function paintMask(mask: Uint8Array, w: number, h: number, color: string, fill: boolean, out: ImageData) {
  const [r, g, b] = hexToRgb(color)
  const d = out.data
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      const i = row + x
      const a = mask[i]
      const inside = a >= 128
      const right = x + 1 < w ? mask[i + 1] >= 128 : inside
      const down = y + 1 < h ? mask[i + w] >= 128 : inside
      const edge = inside !== right || inside !== down
      const j = i * 4
      d[j] = r
      d[j + 1] = g
      d[j + 2] = b
      d[j + 3] = edge ? 255 : fill ? Math.round(a * 0.45) : 0
    }
  }
}

/** Превью исходника в окне выреза: режимы маски + подсказки нейросети кликами. */
export function CutPreview({ clip, asset }: { clip: CutClip; asset: VideoAsset | ImageAsset }) {
  const cut = useEditor((s) => s.cut)
  const allSubjects = useEditor((s) => s.subjects)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [altDown, setAltDown] = useState(false)
  const gestureRef = useRef<Gesture | null>(null)
  const requestRef = useRef<() => void>(() => {})
  const sizeRef = useRef({ W: 1, H: 1 })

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
    let srcKey = 0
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
      const getMask = (i: number) => masks.union(subjects, i)
      const { W, H } = sizeRef.current
      renderer.render({
        source: src,
        sourceKey: srcKey,
        sourceWidth: c.asset.width,
        sourceHeight: c.asset.height,
        maskIndex: getMask(frame) ? frame : -1,
        maskGeneration: masks.generation,
        getMask,
        matte: c.clip.cutout?.matte ?? DEFAULT_MATTE,
        view: s.cut.view,
        checker: true,
        width: W,
        height: H,
      })
      // Подсветка выбранного объекта
      const subject = subjects.find((x) => x.id === s.cut.subjectId) ?? null
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const ow = Math.round(overlay.clientWidth * dpr)
      const oh = Math.round(overlay.clientHeight * dpr)
      if (overlay.width !== ow || overlay.height !== oh) {
        overlay.width = ow
        overlay.height = oh
        ovKey = ''
      }
      const mask = subject ? masks.subjectMask(subject, frame) : null
      const dims = subject ? masks.dims(subject.id) : null
      const key = subject && mask && dims ? `${subject.id}|${frame}|${masks.generation}|${subject.color}|${s.cut.editing}|${ow}` : 'none'
      if (key === ovKey) return
      ovKey = key
      ovCtx.clearRect(0, 0, ow, oh)
      if (!subject || !mask || !dims) return
      if (ovMask.width !== dims.w || ovMask.height !== dims.h) {
        ovMask.width = dims.w
        ovMask.height = dims.h
        ovImage = null
      }
      ovImage ??= new ImageData(dims.w, dims.h)
      paintMask(mask, dims.w, dims.h, subject.color, s.cut.editing, ovImage)
      ovMaskCtx.putImageData(ovImage, 0, 0)
      ovCtx.imageSmoothingEnabled = true
      ovCtx.drawImage(ovMask, 0, 0, ow, oh)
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
    const k = Math.min(1, (stage.w * dpr) / asset.width)
    sizeRef.current = { W: Math.round(asset.width * k), H: Math.round(asset.height * k) }
    requestRef.current()
  }, [stage.w, stage.h, asset.width, asset.height])

  useEffect(() => {
    const on = (e: KeyboardEvent) => setAltDown(e.altKey)
    const off = () => setAltDown(false)
    window.addEventListener('keydown', on)
    window.addEventListener('keyup', on)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('keydown', on)
      window.removeEventListener('keyup', on)
      window.removeEventListener('blur', off)
    }
  }, [])

  const subjects = allSubjects.filter((x) => x.clipId === clip.id)
  const subject: Subject | null = subjects.find((x) => x.id === cut.subjectId) ?? null
  const frame = cutPlayer.frame()
  const promptMode = cut.editing && subject?.kind === 'tracked'
  const keyframe = promptMode ? subject!.keyframes.find((k) => k.frame === frame) : undefined
  const tool = cut.tool

  const norm = (e: RPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return {
      nx: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      ny: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    }
  }
  const begin = (g: Gesture | null) => {
    gestureRef.current = g
    setGesture(g)
  }

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !promptMode) return
    const { nx, ny } = norm(e)
    cutPlayer.pause()
    const effective = e.altKey ? (tool === 'remove' ? 'add' : tool === 'add' ? 'remove' : tool) : tool
    begin({ sx: nx, sy: ny, label: effective === 'remove' ? 0 : 1, box: effective === 'box', path: [{ x: nx, y: ny }], moved: false })
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g) return
    const { nx, ny } = norm(e)
    const dist = Math.hypot((nx - g.sx) * stage.w, (ny - g.sy) * stage.h)
    const last = g.path[g.path.length - 1]
    const step = Math.hypot((nx - last.x) * stage.w, (ny - last.y) * stage.h)
    const next: Gesture = { ...g, moved: g.moved || dist > 6 }
    if (!g.box && step > Math.max(14, Math.min(stage.w, stage.h) * 0.04)) next.path = [...g.path, { x: nx, y: ny }]
    if (g.box) next.path = [g.path[0], { x: nx, y: ny }]
    begin(next)
  }

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    begin(null)
    if (!g || !subject) return
    const { nx, ny } = norm(e)
    if (g.box) {
      if (!g.moved) return
      const box: PromptBox = { x0: Math.min(g.sx, nx), y0: Math.min(g.sy, ny), x1: Math.max(g.sx, nx), y1: Math.max(g.sy, ny) }
      if ((box.x1 - box.x0) * stage.w < 8 || (box.y1 - box.y0) * stage.h < 8) return
      setBox(subject.id, frame, box)
      return
    }
    if (!g.moved) {
      const pts = keyframe?.points ?? []
      const hit = pts.findIndex((p) => Math.hypot((p.x - nx) * stage.w, (p.y - ny) * stage.h) < 10)
      if (hit >= 0) removePoint(subject.id, frame, hit)
      else addPoint(subject.id, frame, { x: nx, y: ny, label: g.label })
      return
    }
    const path = [...g.path]
    const lastP = path[path.length - 1]
    if (Math.hypot((nx - lastP.x) * stage.w, (ny - lastP.y) * stage.h) > 6) path.push({ x: nx, y: ny })
    const pts: PromptPoint[] = path.slice(0, 24).map((p) => ({ x: p.x, y: p.y, label: g.label }))
    addPoints(subject.id, frame, pts)
  }

  const effectiveTool = altDown && tool !== 'box' ? (tool === 'add' ? 'remove' : 'add') : tool
  const cursor = promptMode
    ? effectiveTool === 'box'
      ? 'crosshair'
      : effectiveTool === 'remove'
        ? 'url("data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2224%22><circle cx=%2212%22 cy=%2212%22 r=%229%22 fill=%22%23ff4d6d%22 stroke=%22white%22 stroke-width=%222%22/><rect x=%227%22 y=%2211%22 width=%2210%22 height=%222%22 fill=%22white%22/></svg>") 12 12, crosshair'
        : 'url("data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2224%22><circle cx=%2212%22 cy=%2212%22 r=%229%22 fill=%22%233ddc97%22 stroke=%22white%22 stroke-width=%222%22/><rect x=%227%22 y=%2211%22 width=%2210%22 height=%222%22 fill=%22white%22/><rect x=%2211%22 y=%227%22 width=%222%22 height=%2210%22 fill=%22white%22/></svg>") 12 12, crosshair'
    : 'default'

  const drawBox = (b: PromptBox, dashed: boolean, color: string) => (
    <rect
      x={Math.min(b.x0, b.x1) * stage.w}
      y={Math.min(b.y0, b.y1) * stage.h}
      width={Math.abs(b.x1 - b.x0) * stage.w}
      height={Math.abs(b.y1 - b.y0) * stage.h}
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeDasharray={dashed ? '6 4' : undefined}
      rx={3}
    />
  )

  return (
    <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center">
      <div className="relative overflow-hidden rounded-lg bg-black ring-1 ring-line" style={{ width: stage.w, height: stage.h }}>
        {asset.kind === 'video' && <video ref={videoRef} src={asset.url} className="absolute inset-0 h-full w-full opacity-0" playsInline muted preload="auto" />}
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        <div
          className="absolute inset-0 touch-none select-none"
          data-cut-preview
          style={{ cursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => begin(null)}
        >
          {promptMode && (
            <svg className="pointer-events-none absolute inset-0" width={stage.w} height={stage.h}>
              {keyframe?.box && drawBox(keyframe.box, false, subject!.color)}
              {gesture?.box && gesture.moved &&
                drawBox({ x0: gesture.sx, y0: gesture.sy, x1: gesture.path[1]?.x ?? gesture.sx, y1: gesture.path[1]?.y ?? gesture.sy }, true, '#fff')}
              {gesture && !gesture.box && gesture.moved && (
                <polyline
                  points={gesture.path.map((p) => `${p.x * stage.w},${p.y * stage.h}`).join(' ')}
                  fill="none"
                  stroke={gesture.label ? '#3ddc97' : '#ff4d6d'}
                  strokeWidth={10}
                  strokeOpacity={0.55}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {keyframe?.points.map((p, i) => (
                <g key={i} transform={`translate(${p.x * stage.w} ${p.y * stage.h})`}>
                  <circle r={7.5} fill={p.label ? '#3ddc97' : '#ff4d6d'} stroke="#fff" strokeWidth={2} />
                  <rect x={-3.5} y={-1} width={7} height={2} fill="#fff" />
                  {p.label === 1 && <rect x={-1} y={-3.5} width={2} height={7} fill="#fff" />}
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}

interface Gesture {
  sx: number
  sy: number
  label: 0 | 1
  box: boolean
  path: { x: number; y: number }[]
  moved: boolean
}
