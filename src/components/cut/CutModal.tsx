import { useEffect } from 'react'
import { Layers, Scissors, X } from 'lucide-react'
import { IDLE_RUNTIME, useEditor } from '../../store/editor'
import { masks } from '../../lib/masks'
import { applyCutout, closeCutout } from '../../lib/edit'
import { cutPlayer } from '../../lib/cutPlayer'
import { trackSubject, undoPrompt } from '../../lib/engine'
import { canCut } from '../../lib/project'
import { refreshModels } from '../../lib/modelStore'
import type { CutClip, ViewMode } from '../../lib/types'
import { Button, Segmented } from '../ui/controls'
import { CutPreview } from './CutPreview'
import { CutScrubber } from './CutScrubber'
import { CutPanel } from './CutPanel'

const VIEWS: { value: ViewMode; label: string; title: string }[] = [
  { value: 'overlay', label: 'Подсветка', title: 'Фон подсвечен — видно, что вырезано (1)' },
  { value: 'cutout', label: 'Вырез', title: 'Только объекты, фон прозрачный (2)' },
  { value: 'matte', label: 'Маска', title: 'Ч/б маска (3)' },
  { value: 'original', label: 'Оригинал', title: 'Исходник (4)' },
]

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

/** Окно «Вырезать объект»: выделить объекты в видео или фото, проверить и применить. */
export function CutModal() {
  const clipId = useEditor((s) => s.cut.clipId)
  const clip = useEditor((s) => s.clips.find((c): c is CutClip => c.id === clipId && canCut(c)))
  const asset = useEditor((s) => (clip ? s.assets[clip.assetId] : undefined))
  const view = useEditor((s) => s.cut.view)
  const allSubjects = useEditor((s) => s.subjects)
  const runtime = useEditor((s) => s.runtime)
  useEditor((s) => s.maskVersion)

  // Установлены ли нужные нейросети — видно сразу при открытии, а не после первого клика
  useEffect(() => {
    if (clipId) void refreshModels()
  }, [clipId])

  useEffect(() => {
    if (!clipId) return
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      const s = useEditor.getState()
      const sid = s.cut.subjectId
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
        if (sid) {
          e.preventDefault()
          undoPrompt(sid, cutPlayer.frame())
        }
        return
      }
      if (e.metaKey || e.ctrlKey) return
      e.stopPropagation()
      if (e.code === 'Space') {
        e.preventDefault()
        cutPlayer.toggle()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        cutPlayer.step(e.shiftKey ? -10 : -1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        cutPlayer.step(e.shiftKey ? 10 : 1)
      } else if (e.key === 'Enter' && sid) {
        e.preventDefault()
        trackSubject(sid)
      } else if (s.cut.editing && (e.code === 'KeyQ' || e.code === 'KeyW' || e.code === 'KeyE')) {
        s.setCut({ tool: e.code === 'KeyQ' ? 'add' : e.code === 'KeyW' ? 'remove' : 'box' })
      } else if (e.key >= '1' && e.key <= '4') {
        s.setCut({ view: VIEWS[Number(e.key) - 1].value })
      } else if (e.key === 'Escape') {
        if (s.cut.editing) s.setCut({ editing: false })
        else closeCutout()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [clipId])

  if (!clip || !asset || (asset.kind === 'missing' || asset.kind === 'audio')) return null
  const subjects = allSubjects.filter((s) => s.clipId === clip.id)
  const enabled = subjects.filter((s) => s.enabled)
  const busy = subjects.some((s) => ['tracking', 'refining', 'queued'].includes((runtime[s.id] ?? IDLE_RUNTIME).phase))
  const incomplete = enabled.some((s) => {
    const layer = s.kind === 'auto' || s.detail ? 'fine' : 'coarse'
    return masks.count(s.id, s.kind === 'tracked' ? 'coarse' : layer) < s.end - s.start + 1
  })
  const pointed = enabled.some((s) => s.kind === 'auto' || s.anchor >= 0)
  const canApply = pointed

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex h-full max-h-[980px] w-full max-w-[1680px] flex-col overflow-hidden rounded-2xl bg-bg shadow-2xl ring-1 ring-line">
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
          <Scissors size={15} className="text-accent" />
          <span className="text-[14px] font-semibold">Вырезать объект</span>
          <span className="truncate text-[12px] text-muted">
            {clip.name} · {asset.width}×{asset.height}{clip.kind === 'video' && ` · ${clip.duration.toFixed(1)} с`}
          </span>
          <div className="mx-auto w-[400px]">
            <Segmented size="sm" value={view} onChange={(v) => useEditor.getState().setCut({ view: v })} options={VIEWS} />
          </div>
          <button type="button" onClick={closeCutout} className="text-muted hover:text-fg" title="Закрыть (Esc)">
            <X size={18} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <main className="flex min-w-0 flex-1 flex-col p-4">
            <CutPreview clip={clip} asset={asset} />
            {clip.kind === 'video' && asset.kind === 'video' && <CutScrubber clip={clip} asset={asset} />}
          </main>
          <aside className="scroll-thin w-[340px] shrink-0 overflow-y-auto border-l border-line bg-panel">
            <CutPanel clip={clip} />
          </aside>
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-panel px-4 py-3">
          <p className="mr-auto text-[11.5px] text-dim">
            {!pointed
              ? 'Кликни по человеку, предмету или животному на кадре — он подсветится.'
              : busy
                ? 'Идёт расчёт — можно применять: вырез досчитается в фоне.'
                : incomplete && clip.kind === 'video'
                  ? 'Проверь выделение и нажми «Прогнать по всему слою» — или сразу «Применить»: досчитается в фоне.'
                  : 'Проверь результат в режимах «Вырез» и «Маска», затем примени.'}
          </p>
          <Button variant="ghost" onClick={closeCutout}>
            Отмена
          </Button>
          <Button disabled={!canApply} onClick={() => applyCutout('layer')} title="Оригинал остаётся снизу, вырез — новым слоем сверху. Удобно ставить текст между ними.">
            <Layers size={14} /> Вырезать на новый слой
          </Button>
          <Button variant="primary" disabled={!canApply} onClick={() => applyCutout('apply')} title="У этого слоя останутся только выбранные объекты">
            <Scissors size={14} /> Применить — убрать фон
          </Button>
        </div>
      </div>
    </div>
  )
}
