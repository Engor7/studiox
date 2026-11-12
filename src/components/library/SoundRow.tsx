/// Карточка звука: клик переключает прослушивание, волна задаёт его начало.
import { memo, useId, useMemo, type MouseEvent } from 'react'
import { Check, Plus, Square, Star } from 'lucide-react'
import { decodePeaks, type SfxEntry } from '../../lib/library'
import { SOUND_DRAG, soundDrag } from '../../lib/soundLibrary'
import { cx } from '../ui/controls'

export const SOUND_ROW_H = 80
export const SOUND_ROW_GAP = 8
export const soundDuration = (seconds: number) => seconds < 60 ? `${seconds.toFixed(seconds < 1 ? 2 : 1).replace('.', ',')} с` : `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`
export const soundSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} КБ` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`

export const SoundRow = memo(function SoundRow({ entry, active, playing, progress = 0, favorite, onPreview, onAdd, onFavorite, onEnter, onLeave, selecting = false, selected = false, deleted = false, detail, onSelect }: {
  entry: SfxEntry; active: boolean; playing: boolean; progress?: number; favorite: boolean
  onPreview: (entry: SfxEntry, fraction?: number) => void; onAdd: (id: string) => void; onFavorite: (id: string) => void
  onEnter: (entry: SfxEntry) => void; onLeave: (id: string) => void
  selecting?: boolean; selected?: boolean; deleted?: boolean; detail?: string
  onSelect?: (id: string, event: MouseEvent) => void
}) {
  const clip = useId()
  const wave = useMemo(() => {
    const peaks = decodePeaks(entry.peaks)
    return Array.from(peaks, (v, i) => {
      const x = (i + 0.5) * 128 / peaks.length, h = Math.max(0.5, v * 12)
      return `M${x} ${14 - h}V${14 + h}`
    }).join(' ')
  }, [entry.peaks])
  return <div data-sound-row={entry.id} data-sound-playing={playing ? '' : undefined} role="option" aria-selected={selecting ? selected : active} draggable={!selecting && !deleted}
    onDragStart={(e) => { soundDrag.entry = entry; e.dataTransfer.setData(SOUND_DRAG, entry.id); e.dataTransfer.effectAllowed = 'copy' }} onDragEnd={() => { soundDrag.entry = null }}
    onPointerEnter={(e) => { if (e.pointerType === 'mouse' && !selecting) onEnter(entry) }} onPointerLeave={() => onLeave(entry.id)}
    onClick={(e) => { if (selecting || e.shiftKey || e.metaKey || e.ctrlKey) onSelect?.(entry.id, e); else onPreview(entry) }}
    className={cx('group flex min-w-0 cursor-pointer flex-col select-none justify-between rounded-md border px-2.5 py-2 text-[11px] transition-colors', selecting && selected ? 'border-accent/60 bg-accent-soft' : active ? 'border-line-strong bg-raised' : 'border-line/70 bg-bg/50 hover:border-line-strong hover:bg-raised/50')} style={{ height: SOUND_ROW_H }}>
    <div className="flex min-w-0 items-center gap-1.5">
      {selecting && <span data-sound-selected={selected ? 'true' : 'false'} className={selected ? 'text-accent' : 'text-dim'}>{selected ? <Check size={12} /> : <Square size={12} />}</span>}
      <span data-sound-name="" title={entry.name} className={cx('min-w-0 flex-1 truncate font-medium', playing ? 'text-fg' : 'text-muted group-hover:text-fg')}>{entry.name}</span>
      <span data-sound-duration="" className="shrink-0 font-mono text-[10px] text-dim tabular-nums">{soundDuration(entry.dur)}</span>
      <button type="button" data-sound-favorite={entry.id} aria-label={`${favorite ? 'Убрать из' : 'Добавить в'} избранное: ${entry.name}`} aria-pressed={favorite}
        onClick={(e) => { e.stopPropagation(); onFavorite(entry.id) }} onDoubleClick={(e) => e.stopPropagation()}
        className={cx('shrink-0 rounded p-1 hover:bg-panel', favorite ? 'text-accent' : 'text-dim hover:text-fg')}><Star size={12} fill={favorite ? 'currentColor' : 'none'} /></button>
      {!deleted && <button type="button" data-sound-add={entry.id} aria-label={`Добавить звук: ${entry.name}`} title="Добавить на таймлайн"
        onClick={(e) => { e.stopPropagation(); onAdd(entry.id) }} onDoubleClick={(e) => e.stopPropagation()}
        className="-mr-1 shrink-0 rounded p-1 text-muted hover:bg-panel hover:text-fg"><Plus size={12} /></button>}
    </div>
    <svg data-sound-wave="" viewBox="0 0 128 28" preserveAspectRatio="none" aria-label="Слушать с этого места" role="button"
      onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onPreview(entry, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))) }}
      className={cx('w-full shrink-0 text-muted', detail ? 'h-5' : 'h-7')}>
      <path d={wave} fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.5" />
      {active && <>
        <defs><clipPath id={clip}><rect width={progress * 128} height="28" /></clipPath></defs>
        <path d={wave} fill="none" stroke="var(--color-accent)" strokeWidth="1.2" clipPath={`url(#${clip})`} />
        <path d={`M${progress * 128} 0V28`} stroke="var(--color-fg)" strokeWidth="0.6" opacity="0.7" />
      </>}
    </svg>
    {detail && <div data-sound-detail="" title={detail} className="truncate text-[9px] text-dim">{detail}</div>}
  </div>
})
