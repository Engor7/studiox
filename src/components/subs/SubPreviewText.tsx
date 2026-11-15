/// Черновик поверх настоящей сцены тем же рендером, что экспорт: с трансформами и эффектами исходного видео.
import { useEffect, useMemo, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { addSubtitleFolder, layoutFolder } from '../../lib/subtitles'
import { useSubEditor } from '../../lib/subtitleEditor'
import { ensureFonts } from '../../lib/text'
import { renderTime } from '../../lib/timecode'
import { SubtitleFrames } from '../../lib/subtitlePreview'
import { isVisibleAt } from '../../lib/tree'
import { srcTime, outputSize } from '../../lib/project'
import { FrameRenderer } from '../../render/FrameRenderer'

export function SubPreviewText() {
  const canvas = useRef<HTMLCanvasElement>(null), renderer = useRef<FrameRenderer | null>(null)
  const frames = useRef<SubtitleFrames | null>(null)
  const doc = useSubEditor(s => s.preview?.doc ?? s.doc), time = useSubEditor(s => s.preview?.time ?? s.time)
  const folderId = useSubEditor(s => s.folderId), origin = useSubEditor(s => s.origin), sources = useSubEditor(s => s.sources)
  const project = useEditor(s => s.project), clips = useEditor(s => s.clips), assets = useEditor(s => s.assets), subjects = useEditor(s => s.subjects), quality = useEditor(s => s.previewQuality)
  const preview = useMemo(() => {
    if (!doc) return clips
    const g = clips.find(c => c.id === folderId)
    if (g?.kind === 'group') return layoutFolder(clips, g.id, doc, project)
    const src = clips.filter(c => sources.includes(c.id))
    return src.length ? addSubtitleFolder(clips, doc, src, project).clips : clips
  }, [doc, clips, folderId, sources, project])

  useEffect(() => {
    const r = new FrameRenderer(canvas.current!)
    renderer.current = r
    frames.current = new SubtitleFrames()
    return () => { renderer.current = null; frames.current?.dispose(); frames.current = null; r.dispose() }
  }, [])

  useEffect(() => {
    let cancelled = false
    const t = renderTime(origin + time, project.fps)
    const videos = new Map<string, Awaited<ReturnType<SubtitleFrames['get']>>>()
    const draw = () => {
      if (cancelled || !renderer.current || !canvas.current) return
      const rect = canvas.current.getBoundingClientRect(), output = outputSize(project)
      const W = Math.max(2, Math.round(Math.min(output.width, rect.width * window.devicePixelRatio) * quality)), H = Math.max(2, Math.round(W * project.height / project.width))
      renderer.current.render({ project, clips: preview, assets, subjects, time: t, W, H, video: c => videos.get(c.id) ?? null })
    }
    void Promise.all([ensureFonts(preview).then(loaded => { if (loaded) renderer.current?.invalidate() }), ...preview.filter(c => c.kind === 'video' && isVisibleAt(preview, c, t)).map(async c => {
      if (c.kind !== 'video') return
      const a = assets[c.assetId]
      if (a?.kind === 'video') videos.set(c.id, await frames.current?.get(a, srcTime(c, t)) ?? null)
    })]).then(draw).catch(e => { if (!cancelled) useSubEditor.setState({ error: e instanceof Error ? e.message : String(e) }) })
    const observer = new ResizeObserver(draw)
    observer.observe(canvas.current!)
    return () => { cancelled = true; observer.disconnect() }
  }, [preview, time, project, origin, assets, subjects, quality])
  return <canvas ref={canvas} data-sub-overlay className="pointer-events-none absolute inset-0 h-full w-full" />
}
