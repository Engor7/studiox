/// «Готовые звуки»: окно с наборами по разделам. Клик ставит набор обычных звуковых эффектов, при воспроизведении
/// слышно сразу; в разделе один выбор, повторный клик снимает.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TbSparkles, TbX } from '../ui/icons'
import { LOOK_GROUPS, LOOKS } from '../../lib/audioFx/looks'
import { applySelectedSoundLook } from '../../lib/effectSelection'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { useEditor } from '../../store/editor'
import { cx } from '../ui/controls'

const WIDTH = 344

export function SoundLooksButton({ clip }: { clip: Clip }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  // Строка, а не массив: селектор не должен возвращать новый массив
  const active = useEditor((s) => s.clips.find((c) => c.id === clip.id)?.effects.map((e) => e.look ?? '').join('|') ?? '')
  const on = new Set(active.split('|').filter(Boolean))
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); setOpen(false) } }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [open])
  const box = button.current?.getBoundingClientRect()
  const left = Math.min(window.innerWidth - WIDTH - 8, Math.max(8, (box?.right ?? WIDTH) - WIDTH))
  const height = Math.min(640, window.innerHeight - 16)
  // Снизу, если там хватает места, иначе над кнопкой; всегда в пределах окна
  const top = box && box.bottom + 6 + height <= window.innerHeight - 8 ? box.bottom + 6 : Math.max(8, Math.min((box?.top ?? 0) - height - 6, window.innerHeight - height - 8))
  return <>
    <button ref={button} type="button" data-sound-looks="" aria-expanded={open} disabled={locked} title="Готовые звуки: концовки, пространство, голоса и другое одним кликом"
      onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}
      className={cx('flex h-[30px] w-full items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium ring-1 transition-colors disabled:opacity-40', open || on.size ? 'text-fg ring-accent/50 hover:bg-hover' : 'text-muted ring-line hover:bg-hover hover:text-fg')}>
      <TbSparkles size={13} className={on.size ? 'text-accent' : undefined} /> Готовые звуки
    </button>
    {open && createPortal(<div ref={panel} data-sound-looks-panel="" role="dialog" aria-label="Готовые звуки" onPointerDown={(e) => e.stopPropagation()}
      className="fixed z-[95] flex flex-col rounded-xl border border-line-strong bg-panel shadow-2xl" style={{ top, left, width: WIDTH, maxHeight: height }}>
      <div className="flex h-[40px] shrink-0 items-center justify-between border-b border-line px-3 text-[12px] font-medium">
        <span>Готовые звуки</span>
        <button type="button" aria-label="Закрыть готовые звуки" onClick={() => setOpen(false)} className="text-dim hover:text-fg"><TbX size={14} /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {LOOK_GROUPS.map((group) => <div key={group} data-sound-look-group={group}>
          <div className="mb-1.5 text-[11px] text-dim select-none">{group}</div>
          <div className="grid grid-cols-3 gap-1.5">
            {LOOKS.filter((l) => l.group === group).map((l) => <button key={l.id} type="button" data-sound-look={l.id} aria-pressed={on.has(l.id)} disabled={locked} title={l.hint}
              onMouseDown={(e) => e.preventDefault()} onClick={() => applySelectedSoundLook(clip.id, l.id)}
              className={cx('flex min-h-[32px] items-center rounded-md px-2 py-1 text-left text-[11.5px] leading-tight ring-1 transition-colors', on.has(l.id) ? 'bg-accent/15 text-fg ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg hover:ring-accent/40')}>
              {l.name}
            </button>)}
          </div>
        </div>)}
      </div>
      <div className="shrink-0 border-t border-line px-3 py-2 text-[11px] leading-snug text-dim">В разделе один выбор: новый заменяет прежний, повторный клик снимает. Всё ставится обычными эффектами — их можно подкрутить.</div>
    </div>, document.body)}
  </>
}
