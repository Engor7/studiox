/// Одна строка звука для библиотеки и страницы управления.
import { Play, Square, Star } from 'lucide-react'
import { decodePeaks, type SfxEntry } from '../../lib/library'
import { SOUND_DRAG, soundDrag } from '../../lib/soundLibrary'
import { cx } from '../ui/controls'

export const SOUND_ROW_H = 42
export const soundDuration = (seconds: number) => seconds < 60 ? `${seconds.toFixed(seconds < 1 ? 2 : 1).replace('.', ',')} с` : `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

export function SoundRow({ entry, active, playing, progress = 0, favorite, onPreview, onAdd, onFavorite }: {
  entry: SfxEntry; active: boolean; playing: boolean; progress?: number; favorite: boolean
  onPreview: (fraction: number) => void; onAdd: () => void; onFavorite: () => void
}) {
  const peaks = decodePeaks(entry.peaks)
  return <div data-sound-row={entry.id} role="option" aria-selected={active} draggable
    onDragStart={(e) => { soundDrag.entry = entry; e.dataTransfer.setData(SOUND_DRAG, entry.id); e.dataTransfer.effectAllowed = 'copy' }} onDragEnd={() => { soundDrag.entry = null }}
    onClick={(e) => { if (e.detail < 2) onPreview(0) }} onDoubleClick={onAdd}
    className={cx('group flex cursor-pointer items-center gap-2 border-b border-line/60 px-3 text-[11px]', active ? 'bg-raised' : 'hover:bg-raised/50')} style={{ height: SOUND_ROW_H }}>
    <span className={cx('shrink-0', playing ? 'text-accent' : 'text-dim group-hover:text-fg')}>{playing ? <Square size={11} fill="currentColor" /> : <Play size={12} />}</span>
    <span data-sound-name="" title={entry.name} className="min-w-0 flex-1 truncate">{entry.name}</span>
    <svg data-sound-wave="" viewBox="0 0 128 28" preserveAspectRatio="none" aria-label="Слушать с этого места" role="button"
      onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onPreview(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))) }}
      onDoubleClick={(e) => { e.stopPropagation(); onAdd() }} className="h-7 w-28 shrink-0 text-muted">
      {Array.from(peaks, (v, i) => <rect key={i} x={i * 128 / peaks.length} y={14 - Math.max(1, v * 12)} width={Math.max(1, 128 / peaks.length - 0.6)} height={Math.max(2, v * 24)} fill={active && i / peaks.length <= progress ? 'var(--color-accent)' : 'currentColor'} opacity={active ? 0.9 : 0.5} />)}
    </svg>
    <span data-sound-duration="" className="w-12 shrink-0 text-right font-mono text-[10px] text-dim tabular-nums">{soundDuration(entry.dur)}</span>
    <button type="button" data-sound-favorite={entry.id} aria-label={`${favorite ? 'Убрать из' : 'Добавить в'} избранное: ${entry.name}`} aria-pressed={favorite}
      onClick={(e) => { e.stopPropagation(); onFavorite() }} onDoubleClick={(e) => e.stopPropagation()}
      className={cx('shrink-0 rounded p-1 hover:bg-panel', favorite ? 'text-accent' : 'text-dim hover:text-fg')}><Star size={12} fill={favorite ? 'currentColor' : 'none'} /></button>
  </div>
}
