/// ASCII: готовые виды с просмотром на холсте, сетка стилей и редкие настройки по месту.
import { isDynamic } from '../../lib/behaviors'
import { useEffect, type ReactNode } from 'react'
import { asciiPresetIndex, asciiPreview } from '../../lib/asciiPresets'
import { setFxPreview } from '../../lib/effects'
import { applySelectedAsciiPreset, patchSelectedEffectData } from '../../lib/effectSelection'
import { writeSelectedProp } from '../../lib/selectionActions'
import { fxPath, shownFxDefs, type PropDef } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Effect } from '../../lib/types'
import { ASCII_PRESETS } from '../../render/effects/ascii/presets'
import { PALETTES } from '../../render/effects/ascii/palettes'
import { reviveAscii, STYLES } from '../../render/effects/ascii/styles'
import { useEditor } from '../../store/editor'
import { Disclosure, cx } from '../ui/controls'
import { ParamRows, RevealSweep, VignetteLink } from './EffectParams'
import { hasMotionPresets, MotionPresets } from './MotionPresets'
import { usePropValue } from './PropControls'

const STYLE_ORDER = [0, 1, 5, 10, 2, 3, 6, 7, 8, 9, 11, 4]
const SAMPLES = ['@%#*', '$8&o', '#+:.', '1 0 1', 'Aa+.', '█▓▒░', '⣿⠿⠇⠃', '●•∙·', '▚▞▚▞', '▣▣▣', '8%t:', '∙·:∙']
const DESCRIPTIONS = [
  'Яркость картинки складывается из символов.', 'Больше символов для мелких деталей.',
  'Редкие знаки оставляют больше воздуха.', 'Картинка из нулей и единиц.',
  'Ваш набор символов: от редких к плотным.', 'Пять плотностей из квадратных блоков.',
  'Мелкие детали из восьми точек в ячейке.', 'Круглые точки меняют размер по яркости.',
  'Яркость передаётся плотностью узора.', 'Цветные кирпичики с объёмными выступами.',
  'Буквы на отдельных цветных плитках.', 'Неподвижный рой с вылетающими частицами.',
]
const GROUPS = ['Сетка', 'Символы', 'Плитки', 'Частицы', 'Движение частиц', 'Поверх картинки', 'Тон', 'Цвет', 'Контуры', 'Форма виньетки', 'Движение', 'Переход']
const CUSTOM = new Set(['style', 'colorMode', 'palette', 'bgMode'])

function Segments({ clip, effect, param, labels }: { clip: Clip; effect: Effect; param: string; labels: string[] }) {
  const path = fxPath('ascii', effect.id, param)
  const value = Math.round(usePropValue(clip, path) as number)
  const locked = useEditor(s => effectiveLocked(s.clips, clip))
  return <div data-ascii-segments={param} className="my-1 flex min-w-0 gap-0.5 rounded-md bg-bg p-0.5 ring-1 ring-line" role="group" aria-label={param === 'colorMode' ? 'Окраска' : 'Фон'}>
    {labels.map((label, i) => <button type="button" key={label} data-ascii-option={i} aria-pressed={value === i} disabled={locked} title={label} style={{ flexGrow: label.length }}
      onMouseDown={e => e.preventDefault()} onClick={() => writeSelectedProp(clip.id, path, i)}
      className={cx('h-[25px] min-w-0 basis-auto truncate rounded px-0.5 text-[10px] transition-colors disabled:opacity-40', value === i ? 'bg-hover text-fg' : 'text-muted hover:text-fg')}>{label}</button>)}
  </div>
}

function AsciiGroup({ clip, title, defs, children }: { clip: Clip; title: string; defs: PropDef[]; children: ReactNode }) {
  const changed = defs.some(d => {
    const p = clip.props[d.path]
    return p && (isDynamic(p) || JSON.stringify(p.v) !== JSON.stringify(d.def))
  })
  return <div data-ascii-group={title}>
    <Disclosure title={title} defaultOpen={!defs[0]?.closed || changed}>{children}</Disclosure>
  </div>
}

export function AsciiCard({ clip, effect }: { clip: Clip; effect: Effect; children?: ReactNode }) {
  const locked = useEditor(s => effectiveLocked(s.clips, clip))
  const animated = Object.entries(clip.props).some(([p, v]) => p.startsWith(`fx:ascii:${effect.id}.`) && isDynamic(v))
  const time = useEditor(s => animated ? s.time : 0)
  const fps = useEditor(s => s.project.fps)
  const path = (key: string) => fxPath('ascii', effect.id, key)
  const style = Math.round(usePropValue(clip, path('style')) as number)
  const colorMode = Math.round(usePropValue(clip, path('colorMode')) as number)
  const palette = Math.round(usePropValue(clip, path('palette')) as number)
  const current = asciiPresetIndex(clip, effect, time, fps)
  const defs = shownFxDefs(clip, effect).filter(d => !CUSTOM.has(d.path.split('.').pop()!)).map(d => {
    const key = d.path.split('.').pop()
    return key === 'spacing' || key === 'dither' ? { ...d, group: 'Сетка', closed: true }
      : key === 'vignette' ? { ...d, group: 'Форма виньетки', closed: true } : d
  })
  const allDefs = shownFxDefs(clip, effect)
  useEffect(() => () => setFxPreview(null), [clip.id, effect.id])
  const preview = (i: number) => { if (!locked) setFxPreview(asciiPreview(clip, effect, ASCII_PRESETS[i])) }
  return <div data-ascii-card="">
    <div data-ascii-presets="" aria-label="Пресеты ASCII" className="ascii-presets mb-2 flex gap-1 overflow-x-auto pt-1 pb-1" onMouseLeave={() => setFxPreview(null)}>
      {ASCII_PRESETS.map((p, i) => <button type="button" key={p.id} data-ascii-preset={p.id} aria-label={`Пресет: ${p.label}`} aria-pressed={current === i} disabled={locked}
        title={`${p.label} · наведи для просмотра, нажми для применения`} onMouseDown={e => e.preventDefault()}
        onMouseEnter={() => preview(i)} onMouseLeave={() => setFxPreview(null)} onFocus={() => preview(i)} onBlur={() => setFxPreview(null)}
        onKeyDown={e => { if (e.code === 'Escape') setFxPreview(null) }} onClick={() => applySelectedAsciiPreset(clip.id, effect.id, i)}
        className={cx('flex w-[76px] shrink-0 flex-col items-center gap-1 rounded-md p-1 transition-colors disabled:opacity-40', current === i ? 'bg-accent/15 text-fg ring-1 ring-accent/60 ring-inset' : 'text-muted hover:bg-hover hover:text-fg')}>
        <img src={`/ascii-presets/${p.id}.webp`} width={56} height={56} alt="" draggable={false} className="h-14 w-14 rounded bg-bg" />
        <span className="w-full truncate text-center text-[10px] leading-4">{p.label}</span>
      </button>)}
    </div>
    <div data-ascii-styles="" aria-label="Стиль ASCII" className="grid grid-cols-3 gap-1">
      {STYLE_ORDER.map(i => <button type="button" key={i} data-ascii-style={i} aria-pressed={style === i} disabled={locked} title={STYLES[i].label}
        onMouseDown={e => e.preventDefault()} onClick={() => writeSelectedProp(clip.id, path('style'), i)}
        className={cx('flex h-[47px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-md ring-1 ring-inset transition-colors disabled:opacity-40', style === i ? 'bg-fg text-bg ring-fg' : 'bg-bg/50 text-muted ring-line hover:bg-hover hover:text-fg')}>
        <span className="block h-[19px] max-w-full truncate font-mono text-[13px] leading-[19px] tracking-[1px]">{SAMPLES[i]}</span>
        <span className="max-w-full truncate px-1 text-[10px] leading-[14px]">{i === 4 ? 'Свои' : STYLES[i].label}</span>
      </button>)}
    </div>
    <p className="mt-2 mb-1 truncate text-[10px] leading-4 text-dim" title={DESCRIPTIONS[style]}>{DESCRIPTIONS[style]}</p>
    {style === 4 && <label className="my-1 flex flex-col gap-1 text-[11px] text-muted">Свои символы · от редких к плотным
      <input data-ascii-ramp="" aria-label="Свои символы" value={reviveAscii(effect.data).ramp} disabled={locked}
        onChange={e => patchSelectedEffectData(clip.id, effect.id, { ramp: reviveAscii({ ramp: e.target.value }).ramp })}
        className="h-[26px] w-full rounded-md bg-bg px-2 font-mono text-[12px] text-fg ring-1 ring-line outline-none focus:ring-accent/60 disabled:opacity-40" />
    </label>}
    <ParamRows clip={clip} defs={defs.filter(d => !d.group)} />
    {GROUPS.map(title => {
      const group = defs.filter(d => d.group === title)
      if (!group.length && title !== 'Цвет') return null
      const groupDefs = title === 'Цвет' ? allDefs.filter(d => d.group === title) : group
      return <AsciiGroup key={title} clip={clip} title={title} defs={groupDefs}>
        {title === 'Цвет' ? <>
          <Segments clip={clip} effect={effect} param="colorMode" labels={['Один цвет', 'Как на картинке', 'Палитра']} />
          {colorMode === 2 && <div className="my-2 flex flex-wrap gap-1.5" role="group" aria-label="Палитры">
            {PALETTES.map((p, i) => <button key={p.label} type="button" data-ascii-palette={i} aria-label={p.label} title={p.label} aria-pressed={palette === i} disabled={locked}
              onMouseDown={e => e.preventDefault()} onClick={() => writeSelectedProp(clip.id, path('palette'), i)}
              className={cx('flex h-6 w-12 overflow-hidden rounded ring-1 ring-offset-1 ring-offset-raised disabled:opacity-40', palette === i ? 'ring-fg' : 'ring-line hover:ring-muted')}>
              {p.colors.map(c => <span key={c} className="h-full flex-1" style={{ background: `#${c}` }} />)}
            </button>)}
          </div>}
          <ParamRows clip={clip} defs={group.filter(d => !d.path.endsWith('.bgColor'))} />
          <span className="mt-2 block text-[10px] text-dim">Фон</span>
          <Segments clip={clip} effect={effect} param="bgMode" labels={['Тёмный', 'Чёрный', 'Бумага', 'Свой', 'Прозрачный']} />
          <ParamRows clip={clip} defs={group.filter(d => d.path.endsWith('.bgColor'))} />
        </> : <>
          {title === 'Форма виньетки' && <VignetteLink clip={clip} effect={effect} />}
          {title === 'Движение' && hasMotionPresets(effect.type) && <MotionPresets clip={clip} effect={effect} />}
          {title === 'Переход' && <RevealSweep clip={clip} effect={effect} />}
          <ParamRows clip={clip} defs={group} />
        </>}
      </AsciiGroup>
    })}
  </div>
}
