/// Двойной клик по ключу: ввод точного значения. Значок сводки показывает все ключи этого кадра.
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { useEditor } from '../../store/editor'
import { findKeys, setKeyValue } from '../../lib/keys'
import { propDef, propTitle } from '../../lib/props'
import { ValueFields, useDismiss } from '../props/PropControls'

export function KeyPopover({ ids, x, y, onClose }: { ids: string[]; x: number; y: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const clips = useEditor((s) => s.clips)
  useDismiss(ref, onClose)
  // Контур точным значением не вводится: точки правятся на холсте
  const items = findKeys(new Set(ids), clips).filter(({ clip, path }) => propDef(path, clip.kind)?.type !== 'path')
  if (!items.length) return null
  const left = Math.max(8, Math.min(x - 120, innerWidth - 268))
  const top = Math.max(8, Math.min(y - 12 - 30 * items.length - 28, innerHeight - 40 - 30 * items.length))
  return createPortal(
    <div
      ref={ref}
      className="fixed z-[60] w-[260px] rounded-lg bg-raised p-2 text-[11.5px] shadow-[0_16px_40px_-8px_var(--color-shade)] ring-1 ring-line-strong"
      style={{ left, top }}
      // Поле ввода не пропускает клавиши наверх, поэтому Enter ловим на пути вниз
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter') setTimeout(onClose)
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="mb-1 flex items-center gap-1.5 truncate text-[10.5px] text-muted">
        <span className="h-[8px] w-[8px] shrink-0 rounded-[2px]" style={{ background: items[0].clip.color }} />
        <span className="truncate">{items[0].clip.name}</span>
      </div>
      {items.map(({ clip, path, key }, i) => {
        const d = propDef(path, clip.kind)
        if (!d) return null
        return (
          <div key={key.id} className="flex h-[26px] items-center justify-between gap-2">
            <span className="truncate text-fg/85">{propTitle(d)}</span>
            <ValueFields d={d} clip={clip} value={key.v} showHex autoEdit={i === 0} onChange={(v) => setKeyValue(clip.id, path, key.id, v)} />
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
