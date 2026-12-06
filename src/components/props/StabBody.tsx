/// Карточка эффекта «Стабилизация»: пока идёт анализ движения — ход и «Стоп»; потом — параметры эффекта и тихая
/// строка увеличения. Предупреждение — только когда увеличение большое.
import type { ReactNode } from 'react'
import { TbPlayerStop } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { analyse, analysed, stabInfo, stabSettings, stopStab, useStab } from '../../lib/stabilize'
import { STRONG_ZOOM } from '../../lib/stabPath'
import type { Clip, Effect } from '../../lib/types'
import { ProgressBar } from '../ui/controls'

export function StabBody({ clip, children }: { clip: Clip; effect: Effect; children?: ReactNode }) {
  const run = useStab((s) => s.run)
  const fps = useEditor((s) => s.project.fps || 30)
  if (clip.kind !== 'video') return null
  if (run?.videoId === clip.id) return <div className="space-y-1.5 py-0.5" data-stab-progress="">
    <div className="flex items-center gap-2 text-[11.5px]">
      <span className="tabular-nums text-muted" data-stab-frame="">Анализ движения · {run.frame} из {run.total}</span>
      <button type="button" data-stab-stop="" onClick={stopStab} className="ml-auto flex h-[22px] items-center gap-1 rounded-md px-2 text-[11px] text-muted ring-1 ring-line hover:text-fg"><TbPlayerStop size={9} fill="currentColor" /> Стоп</button>
    </div>
    <ProgressBar value={run.frame / Math.max(1, run.total)} />
  </div>
  if (!analysed(clip)) return <div className="flex items-center gap-2 py-0.5 text-[11.5px] text-dim">
    <span>Нужен анализ движения</span>
    <button type="button" data-stab-analyse="" disabled={!!run} onClick={() => analyse(clip.id)} className="ml-auto h-[22px] rounded-md px-2 text-[11px] text-muted ring-1 ring-line hover:text-fg disabled:opacity-40">Анализировать</button>
  </div>
  const info = stabInfo(clip, fps)
  const tripod = stabSettings(clip, fps)?.mode === 'tripod'
  const strong = !!info && info.need > STRONG_ZOOM
  const pct = (v: number) => `${Math.round(v * 100)}%`
  return <>
    {children}
    {info && <p data-stab-status="" className="flex items-baseline gap-1.5 text-[11px] text-dim">
      Увеличение <span data-stab-zoom="" className="tabular-nums text-muted">{pct(info.zoom)}</span>
    </p>}
    {strong && <p data-stab-strong="" className="rounded-md bg-amber-400/[0.06] px-2.5 py-1.5 text-[11px] leading-snug text-amber-300/90 ring-1 ring-amber-400/20">
      {tripod ? 'Камера движется — «Штатив» сильно увеличивает кадр. Здесь лучше «Плавно».' : 'Сильная тряска. Меньше увеличения — в «Подробно».'}
    </p>}
  </>
}
