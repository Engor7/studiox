/// Превью черновика тем же рендером, что холст и экспорт; видео и звук остаются в плеере окна.
import { useEffect, useMemo, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { layoutFolder } from '../../lib/subtitles'
import { newGroupClip } from '../../lib/project'
import { useSubEditor } from '../../lib/subtitleEditor'
import { ensureFonts } from '../../lib/text'
import { renderTime } from '../../lib/timecode'
import { ancestors } from '../../lib/tree'
import { FrameRenderer } from '../../render/FrameRenderer'

export function SubPreviewText() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<FrameRenderer | null>(null)
  const doc = useSubEditor(s => s.doc)
  const time = useSubEditor(s => s.time)
  const folderId = useSubEditor(s => s.folderId)
  const origin = useSubEditor(s => s.origin)
  const span = useSubEditor(s => s.span)
  const project = useEditor(s => s.project)
  const clips = useEditor(s => s.clips)
  const preview = useMemo(() => {
    if (!doc) return []
    const g = clips.find(c => c.id === folderId)
    if (g?.kind === 'group') {
      const ids = new Set([g.id, ...ancestors(clips, g).map(c => c.id)])
      return layoutFolder(clips, g.id, doc, project).filter(c => ids.has(c.id) || c.parent === g.id)
    }
    const fresh = newGroupClip(project, origin, { duration: span, track: 'sub-preview' })
    return layoutFolder([fresh], fresh.id, doc, project)
  }, [doc, clips, folderId, origin, span, project])

  useEffect(() => {
    const r = new FrameRenderer(canvas.current!)
    renderer.current = r
    return () => { renderer.current = null; r.dispose() }
  }, [])

  useEffect(() => {
    let cancelled = false
    const draw = () => {
      if (cancelled || !renderer.current || !canvas.current) return
      const rect = canvas.current.getBoundingClientRect(), scale = window.devicePixelRatio
      const W = Math.max(2, Math.round(rect.width * scale)), H = Math.max(2, Math.round(rect.height * scale))
      renderer.current.render({ project: { ...project, background: 'transparent' }, clips: preview, assets: {}, subjects: [], time: renderTime(origin + time, project.fps), W, H, video: () => null })
    }
    draw()
    void ensureFonts(preview).then(loaded => { if (loaded && !cancelled) { renderer.current?.invalidate(); draw() } })
    const observer = new ResizeObserver(draw)
    observer.observe(canvas.current!)
    return () => { cancelled = true; observer.disconnect() }
  }, [preview, time, project, origin])
  return <canvas ref={canvas} data-sub-overlay className="pointer-events-none absolute inset-0 h-full w-full" />
}
