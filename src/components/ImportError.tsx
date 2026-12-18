import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useEditor } from '../store/editor'

const close = () => useEditor.setState({ importError: null })

/** Что не открылось при импорте: крестик убирает сразу, само гаснет через 10 с. Под мышью ждёт — длинное успевают дочитать. */
export function ImportError() {
  const error = useEditor((s) => s.importError)
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!error || held) return
    const id = setTimeout(close, 10_000)
    return () => clearTimeout(id)
  }, [error, held])
  if (!error) return null
  return (
    <div data-import-error="" role="alert" title={error} className="flex min-w-0 items-center gap-1 text-[12px] text-accent" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <span className="truncate">{error}</span>
      <button type="button" aria-label="Убрать сообщение" title="Убрать сообщение" onClick={() => { setHeld(false); close() }} className="flex h-6 w-6 shrink-0 items-center justify-center text-icon hover:bg-hover hover:text-fg">
        <X size={14} />
      </button>
    </div>
  )
}
