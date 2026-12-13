/// Строка карты глубины в карточке эффекта по глубине и в строке маски «Глубина». Модели нет — установка; идёт расчёт — ход и «Стоп»;
/// остановлено или сбой — «Досчитать». Всё готово — строки нет: эффект просто работает.
import { useEffect } from 'react'
import { TbPlayerStop } from '../ui/icons'
import { depthProgress, resumeDepth, stopDepth, useDepth } from '../../lib/depthMap'
import { refreshModels, useModelFiles } from '../../lib/modelStore'
import { useEditor } from '../../store/editor'
import type { Clip } from '../../lib/types'
import { ProgressBar } from '../ui/controls'
import { ModelInstall } from '../ui/ModelInstall'

const button = 'ml-auto flex h-[22px] shrink-0 items-center gap-1 px-2 text-[11px] text-muted ring-1 ring-line hover:text-fg'

export function DepthStatus({ clip }: { clip: Clip }) {
  const assetId = clip.kind === 'video' || clip.kind === 'image' ? clip.assetId : null
  const run = useDepth((s) => (s.run?.assetId === assetId ? s.run : null))
  const busy = useDepth((s) => !!s.run && s.run.assetId !== assetId)
  const stopped = useDepth((s) => !!assetId && s.stopped.includes(assetId))
  const error = useDepth((s) => s.error)
  // Счёт — селекторами, а не вызовом в рендере: React Compiler запомнил бы depthProgress(assetId) по аргументу и держал первое число.
  // Готовые кадры меняют стор глубины, нужные — слои
  const done = useDepth((s) => (s.version >= 0 && assetId ? depthProgress(assetId).done : 0))
  const total = useEditor(() => (assetId ? depthProgress(assetId).total : 0))
  const model = useModelFiles((s) => s.depth?.state)
  // Стоит ли нейросеть — спросить сразу: без неё карточка предложит установку, а не будет ждать сбоя расчёта
  useEffect(() => { void refreshModels() }, [])
  if (!assetId) return <p className="py-0.5 text-[11px] text-dim">Карта глубины есть только у видео и фото</p>
  if (model && model !== 'ok') return <div className="py-1"><ModelInstall packs={['depth']} /></div>
  if (run) {
    const loading = run.model !== null
    return <div className="space-y-1.5 py-1" data-depth-progress="">
      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="tabular-nums text-pending" data-depth-frame="">{loading ? 'Загрузка нейросети глубины' : `Глубина · ${run.done} из ${run.total}`}</span>
        <button type="button" data-depth-stop="" onClick={stopDepth} className={button}><TbPlayerStop size={9} fill="currentColor" /> Стоп</button>
      </div>
      <ProgressBar value={loading ? run.model ?? 0 : run.done / Math.max(1, run.total)} />
    </div>
  }
  if (stopped && done < total) return <div className="flex items-center gap-2 py-1 text-[11.5px] text-dim" data-depth-stopped="">
    <span className="min-w-0 truncate" title={error ?? undefined}>{error ? 'Глубина не посчиталась' : 'Глубина'} · {done} из {total}</span>
    <button type="button" data-depth-resume="" onClick={() => resumeDepth(assetId)} className={button}>Досчитать</button>
  </div>
  if (busy && done < total) return <p className="py-1 text-[11.5px] text-dim" data-depth-queued="">Глубина · в очереди</p>
  return null
}
