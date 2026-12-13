/// Одна WebGL-сцена обслуживает все миниатюры: библиотека не расходует контекст на каждую карточку.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { useSubEditor } from '../../lib/subtitleEditor'
import { displayOf, layoutFolder, slots } from '../../lib/subtitles'
import { styledDoc, subtitleStyles, SUB_STYLE_GROUPS } from '../../lib/subtitleStyles'
import { applyMat4, worldMat4 } from '../../lib/transform'
import { measureText, textParams } from '../../render/text'
import { ensureFonts } from '../../lib/text'
import { newGroupClip, newId } from '../../lib/project'
import { FrameRenderer } from '../../render/FrameRenderer'
import { playback } from '../../lib/playback'
import { renderTime } from '../../lib/timecode'
import type { SubtitleDisplay, SubtitleDoc, SubtitleStyle } from '../../lib/types'
import { Button, cx } from '../ui/controls'

export function SubtitleLibrary({ doc, folderId, onChange, onClose }: { doc: SubtitleDoc; folderId?: string; onChange: (patch: Partial<SubtitleDisplay>) => void; onClose: () => void }) {
  const project = useEditor(s => s.project), clips = useEditor(s => s.clips), assets = useEditor(s => s.assets), own = useEditor(s => s.subtitleStyles)
  const [group, setGroup] = useState('Все'), [name, setName] = useState(''), [hover, setHover] = useState<SubtitleStyle | null>(null)
  const drawCard = useRef<((style: SubtitleStyle, time: number) => Promise<void>) | null>(null)
  const panel = useRef<HTMLDivElement>(null), refs = useRef(new Map<string, HTMLCanvasElement>())
  const engine = useRef<{ canvas: OffscreenCanvas; renderer: FrameRenderer } | null>(null)
  useEffect(() => { const canvas = new OffscreenCanvas(2, 2), renderer = new FrameRenderer(canvas); engine.current = { canvas, renderer }; return () => { engine.current = null; renderer.dispose() } }, [])
  const close = useRef(onClose); close.current = onClose
  const all = useMemo(() => [...subtitleStyles(project), ...own], [project, own])
  const styles = useMemo(() => all.filter(s => group === 'Все' || s.group === group), [all, group])
  const folder = clips.find(c => c.id === folderId), editor = useSubEditor.getState()
  const origin = folder?.start ?? editor.origin
  const sample = useRef(editor.open ? editor.time : useEditor.getState().time - origin).current
  const slot = slots(doc, origin, project.fps).find(s => origin + sample >= s.start && origin + sample < s.end) ?? slots(doc, origin, project.fps)[0]
  const from = slot?.start ?? origin, duration = Math.max(0.2, (slot?.end ?? from + 2) - from)
  const frameTime = Math.min(from + duration - 1 / project.fps, from + duration * 0.55)

  useEffect(() => {
    const down = (e: PointerEvent) => { if (e.target instanceof Node && !panel.current?.contains(e.target) && !document.querySelector('[data-color-popover]')?.contains(e.target)) close.current() }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape' && !document.querySelector('[data-color-popover]')) { e.preventDefault(); e.stopImmediatePropagation(); close.current() } }
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); useEditor.setState({ subtitlePreview: null }); useSubEditor.setState({ preview: null }); if (folderId) playback.preview(useEditor.getState().time) }
  }, [])

  useEffect(() => {
    if (!hover) { useEditor.setState({ subtitlePreview: null }); useSubEditor.setState({ preview: null }); if (folderId) playback.preview(useEditor.getState().time); return }
    const previewDoc = styledDoc(doc, hover), start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const time = from + ((now - start) / 1000) % duration
      void drawCard.current?.(hover, time)
      if (folderId) { playback.preview(time); useEditor.setState({ subtitlePreview: { folderId, doc: previewDoc, time } }) }
      else useSubEditor.setState({ preview: { doc: previewDoc, time: time - origin } })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); void drawCard.current?.(hover, frameTime); useEditor.setState({ subtitlePreview: null }); useSubEditor.setState({ preview: null }); if (folderId) playback.preview(useEditor.getState().time) }
  }, [hover, doc, folderId, from, duration, origin, frameTime])

  useEffect(() => {
    let cancelled = false
    const { canvas, renderer } = engine.current!, media = document.createElement('video')
    const run = async () => {
      const source = clips.find(c => doc.source.clipIds.includes(c.id) && c.kind === 'video' && frameTime >= c.start && frameTime < c.start + c.duration) ?? clips.find(c => doc.source.clipIds.includes(c.id) && c.kind === 'video')
      const asset = source?.kind === 'video' ? assets[source.assetId] : null
      if (source?.kind === 'video' && asset?.kind === 'video') {
        media.muted = true; media.preload = 'auto'; media.src = asset.url
        await new Promise<void>(resolve => { media.onloadeddata = () => resolve(); media.onerror = () => resolve() })
        if (cancelled) return
        const t = Math.max(0, Math.min(asset.duration - 0.001, source.srcIn + frameTime - source.start))
        if (Math.abs(media.currentTime - t) > 0.001) await new Promise<void>(resolve => { media.onseeked = () => resolve(); media.currentTime = t })
      }
      // Мышь меняет только одну карточку. Остальные продолжают загружаться.
      let last: { style: SubtitleStyle; preview: ReturnType<typeof layoutFolder> } | undefined
      const draw = async (style: SubtitleStyle, time: number) => {
        if (cancelled) return
        const target = refs.current.get(style.id)
        if (!target) return
        let preview = last?.style === style ? last.preview : null
        if (!preview) {
          const g = newGroupClip(project, origin, { id: 'style-preview', track: 'style-preview', duration: Math.max(1, doc.words.at(-1)?.t1 ?? 1) })
          const styled = styledDoc(doc, style)
          const first = layoutFolder([g], g.id, styled, project)
          const loaded = await ensureFonts(first)
          if (cancelled) return
          preview = loaded ? layoutFolder([g], g.id, styled, project) : first
          last = { style, preview }
        }
        // На карточке — крупный план фразы, положение в полном кадре видно при наведении.
        const active = preview.find(c => c.kind === 'text' && c.start <= time && time < c.start + c.duration)
        const clip = active ?? preview.find(c => c.kind === 'text')
        if (clip?.kind !== 'text') return
        const t = active ? time : clip.start + clip.duration / 2
        const box = measureText(clip, textParams(clip, t, project.fps))
        const [cx, cy] = applyMat4(worldMat4(preview, clip, t, project.fps, project), 0, 0, 0)
        const scale = Math.min(290 / box.w, 132 / box.h, 920 / Math.max(project.width, project.height))
        const w = Math.round(project.width * scale), h = Math.round(project.height * scale)
        renderer.render({ project: { ...project, background: 'transparent' }, clips: preview, assets: {}, subjects: [], time: renderTime(t, project.fps), W: w, H: h, video: () => null })
        target.width = 360; target.height = 240
        const ctx = target.getContext('2d')!
        ctx.fillStyle = '#181922'; ctx.fillRect(0, 0, 360, 240)
        if (media.readyState >= 2 && media.videoWidth) {
          const k = Math.max(360 / media.videoWidth, 240 / media.videoHeight)
          const mw = media.videoWidth * k, mh = media.videoHeight * k
          ctx.drawImage(media, (360 - mw) / 2, (240 - mh) / 2, mw, mh)
          ctx.fillStyle = '#090b1990'; ctx.fillRect(0, 0, 360, 240)
        }
        ctx.drawImage(canvas, Math.round(180 - cx * scale), Math.round(120 - cy * scale))
      }
      for (const style of styles) {
        if (cancelled) return
        await draw(style, frameTime)
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      }
      if (!cancelled) drawCard.current = draw
    }
    void run()
    return () => { cancelled = true; drawCard.current = null; media.removeAttribute('src'); media.load() }
  }, [styles, project, clips, assets, doc, frameTime, origin])

  return createPortal(<div ref={panel} data-sub-style-library role="dialog" aria-label="Стили субтитров" className="pop fixed top-4 right-4 bottom-4 z-[80] flex w-[590px] max-w-[calc(100vw-32px)] flex-col overflow-hidden" onPointerDown={e => e.stopPropagation()}>
    <div className="shrink-0 space-y-3 border-b border-line p-4">
      <div className="flex items-center"><span className="text-[14px] font-semibold">Стили субтитров</span><span className="ml-2 text-[11px] text-dim">{all.length}</span><button type="button" aria-label="Закрыть стили" className="ml-auto text-muted hover:text-fg" onClick={onClose}><X size={17} /></button></div>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Группы стилей">{['Все', ...SUB_STYLE_GROUPS, ...(own.length ? ['Свои'] : [])].map(g => <button type="button" key={g} data-sub-style-group={g} role="tab" aria-selected={group === g} className={cx('px-2 py-1.5 text-[11px]', group === g ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover')} onClick={() => { setHover(null); setGroup(g) }}>{g}</button>)}</div>
    </div>
    <div data-sub-style-scroll className="min-h-0 flex-1 overflow-y-auto p-3">
      <div className="grid grid-cols-3 gap-2">{styles.map(style => <button type="button" key={style.id} data-sub-style={style.id} title={style.name} className="overflow-hidden bg-field text-left ring-1 ring-line hover:ring-accent/70" onMouseEnter={() => setHover(style)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(style)} onBlur={() => setHover(null)} onClick={() => { setHover(null); onChange(structuredClone(style.display)); onClose() }}>
        <canvas ref={el => { if (el) refs.current.set(style.id, el); else refs.current.delete(style.id) }} className="aspect-[3/2] w-full bg-stage" />
        <div className="px-2.5 py-2"><div className="truncate text-[12px] font-medium">{style.name}</div><div className="mt-0.5 text-[10px] text-dim">{style.group}</div></div>
      </button>)}</div>
    </div>
    <div className="shrink-0 space-y-2 border-t border-line p-3">
      <div className="flex gap-2"><input data-sub-style-name aria-label="Имя своего стиля" placeholder="Название своего стиля" value={name} onChange={e => setName(e.target.value)} className="min-w-0 flex-1 bg-field px-2 text-[12px] outline-none ring-1 ring-line focus:ring-accent/60" /><Button disabled={!name.trim()} onClick={() => { useEditor.setState(s => ({ subtitleStyles: [...s.subtitleStyles, { id: newId('substyle'), name: name.trim(), group: 'Свои', display: structuredClone(displayOf(doc)) }] })); setName(''); setHover(null); setGroup('Свои') }}><span data-sub-style-save>Сохранить как стиль</span></Button></div>
      <p className="text-[10.5px] text-dim">Наведи — посмотреть на своём кадре · нажми — применить</p>
    </div>
  </div>, document.body)
}
