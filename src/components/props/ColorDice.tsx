/// Jam Icons, Michael Amprimo — https://github.com/cyberalien/jam-backup/blob/main/LICENSE
import { shuffleColors } from '../../lib/randomColors'
import { colorToCss } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Color } from '../../lib/types'
import { useEditor } from '../../store/editor'
import { usePropValue } from './PropControls'

function PaletteColor({ clip, path }: { clip: Clip; path: string }) {
  const value = usePropValue(clip, path) as Color
  return <span className="flex-1" style={{ backgroundColor: colorToCss(value) }} />
}

export function ColorDice({ clip, paths }: { clip: Clip; paths: string[] }) {
  const disabled = useEditor(s => effectiveLocked(s.clips, clip))
  return <div className="py-1 pl-[39px]">
    <button type="button" data-color-dice="palette" title="Случайно подобрать сочетание цветов" disabled={disabled}
      onPointerDown={e => e.stopPropagation()} onClick={() => shuffleColors(clip, paths, true)}
      className="flex h-7 w-full items-center gap-2 rounded-[4px] border border-line bg-hover/50 px-2 text-[11.5px] text-fg/90 transition-colors enabled:hover:border-line-strong enabled:hover:bg-hover enabled:active:bg-accent/15 disabled:opacity-40">
      <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 20 20" className="size-[14px] shrink-0" aria-hidden="true">
        <path fill="currentColor" d="M16 0a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4zm0 2H4a2 2 0 0 0-1.995 1.85L2 4v12a2 2 0 0 0 1.85 1.995L4 18h12a2 2 0 0 0 1.995-1.85L18 16V4a2 2 0 0 0-1.85-1.995zm-1 11a2 2 0 1 1 0 4a2 2 0 0 1 0-4m-5-5a2 2 0 1 1 0 4a2 2 0 0 1 0-4M5 3a2 2 0 1 1 0 4a2 2 0 0 1 0-4"/>
      </svg>
      <span className="shrink-0">Подобрать палитру</span>
      <span aria-hidden="true" className="ml-auto flex h-3 w-[62px] min-w-0 overflow-hidden rounded-[2px] ring-1 ring-line-strong">
        {paths.map(path => <PaletteColor key={path} clip={clip} path={path} />)}
      </span>
    </button>
  </div>
}
