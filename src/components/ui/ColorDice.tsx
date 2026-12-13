/// Jam Icons, Michael Amprimo — https://github.com/cyberalien/jam-backup/blob/main/LICENSE
import { shuffleColors } from '../../lib/randomColors'
import type { Clip } from '../../lib/types'

export function ColorDice({ clip, paths, disabled }: { clip: Clip; paths: string[]; disabled: boolean }) {
  const label = 'Подобрать новую палитру'
  return <button type="button" data-color-dice="palette" title={label} aria-label={label} disabled={disabled}
    onPointerDown={e => e.stopPropagation()} onClick={() => shuffleColors(clip, paths, true)}
    className="flex size-[22px] shrink-0 items-center justify-center text-muted hover:bg-hover hover:text-fg disabled:opacity-40">
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 20 20" className="size-[15px]" aria-hidden="true">
      <path fill="currentColor" d="M16 0a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4zm0 2H4a2 2 0 0 0-1.995 1.85L2 4v12a2 2 0 0 0 1.85 1.995L4 18h12a2 2 0 0 0 1.995-1.85L18 16V4a2 2 0 0 0-1.85-1.995zm-1 11a2 2 0 1 1 0 4a2 2 0 0 1 0-4m-5-5a2 2 0 1 1 0 4a2 2 0 0 1 0-4M5 3a2 2 0 1 1 0 4a2 2 0 0 1 0-4"/>
    </svg>
  </button>
}
