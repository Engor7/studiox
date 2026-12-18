/// Левая колонка таймлайна: строка объекта, раздел свойств, строка свойства.
import { useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { Box, ChevronRight, Scissors, Sparkles } from 'lucide-react'
import { canTransform } from '../../lib/transform'
import { useEditor } from '../../store/editor'
import { graphData, graphPropColor } from '../../lib/graph'
import { toggleTool3d } from '../../lib/edit'
import { setSelectedFxOn, setSelectedMotionBlur } from '../../lib/effectSelection'
import { revealEffect } from '../../lib/effects'
import { fxInfo } from '../../lib/audioFx'
import { batchHistory } from '../../lib/history'
import { toggleExpanded, toggleSection } from '../../lib/keys'
import { selectedClips } from '../../lib/selection'
import { isObject } from '../../lib/props'
import { canCut, clipLabel, hasSound, hasSource } from '../../lib/project'
import { isPathShape } from '../../lib/vectorShape'
import type { TrackRow } from '../../lib/tracks'
import { descendants, effectiveHidden, effectiveLocked, effectiveMuted, withDescendants } from '../../lib/tree'
import type { Clip, GroupClip, SourceClip } from '../../lib/types'
import { PropLine } from '../props/PropControls'
import { cx } from '../ui/controls'
import { KIND_COLOR } from './kindColors'
import { DEPTH_STEP, activeClip } from './layout'
import { MaskGlyph } from '../props/MasksPanel'
import { EyeIcon, FxIcon, LayerIcon, LinkIcon, LockIcon, VolumeIcon } from '../ui/LayerIcons'

/** Значок размытия в движении: круг с дугами следа (andrsrxn/icons, выбрал пользователь 2026-12-06). */
export function MotionBlurIcon({ size = 14, strokeWidth = 1.5 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="15.99" cy="12" r="6.4" fill="currentColor" fillOpacity={0.2} />
      <path d="M7.55 6.63s-1.82 1.6-1.82 5.47c0 3.75 1.82 5.27 1.82 5.27M2.79 7.62s-1.1 1.3-1.1 4.4c0 3.03 1.1 4.25 1.1 4.25" />
    </svg>
  )
}

/** Кнопка-переключатель строки: фиксированное место, чтобы столбцы совпадали у всех строк. */
/** Выключатели строки на глаз одного размера (2026-12-08): рисунки разной формы, поэтому размер у каждого свой — так, чтобы
 *  среднее геометрическое ширины и высоты рисунка было около 9,2 px; у замка меньше: сплошной прямоугольник тела выглядит
 *  крупнее контура той же площади. Обводка у всех одна, 1,1 px на экране, сетка рисунка — 24 или 32. */
const ROW_ICON = { link: 13.8, fx: 12.4, tool3d: 11.6, motionBlur: 13.6, mute: 13, eye: 15, lock: 12.6 }
const rowIcon = (k: keyof typeof ROW_ICON, grid = 24) => ({ size: ROW_ICON[k], strokeWidth: (1.1 * grid) / ROW_ICON[k] })

function RowSwitch({ title, on, children, onClick, testId }: { title: string; on?: boolean; children: React.ReactNode; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      title={title}
      data-row-switch={testId}
      aria-pressed={on}
      className={cx('flex h-[18px] w-[18px] shrink-0 items-center justify-center transition-colors', on ? 'text-accent hover:text-fg' : 'text-dim hover:text-fg')}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      // Кнопка не берёт фокус: Пробел дальше — воспроизведение, а не повторное нажатие
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </button>
  )
}

/** Строка объекта: название и переключатели активного клипа. */
export function TrackLabel({
  row,
  lifted,
  depth,
  into,
  linkColor,
  onDown,
  onMove,
  onUp,
  onMenu,
  onLinkDown,
  onLinkMove,
  onLinkUp,
}: {
  row: TrackRow
  lifted: boolean
  /** Уровень вложенности в группы */
  depth: number
  /** Сюда положат перетаскиваемое: строка подсвечена */
  into: boolean
  /** Цвет доступного родителя движения */
  linkColor?: string
  onDown: (e: RPointerEvent<HTMLDivElement>, show: Clip) => void
  onMove: (e: RPointerEvent<HTMLDivElement>) => void
  onUp: () => void
  onMenu: (e: RMouseEvent, show: Clip) => void
  onLinkDown: (e: RPointerEvent<HTMLButtonElement>, show: Clip) => void
  onLinkMove: (e: RPointerEvent<HTMLButtonElement>) => void
  onLinkUp: () => void
}) {
  const assets = useEditor((s) => s.assets)
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const open = useEditor((s) => !!s.rowView[row.id])
  // Активный объект зависит от плейхеда: подписка на его id, а не на время
  const activeId = useEditor((s) => activeClip(row.clips, s.selection, s.time)?.id)
  const renamingId = useEditor((s) => s.renamingId)
  const show = row.clips.find((c) => c.id === renamingId) ?? row.clips.find((c) => c.id === activeId) ?? row.clips[0]
  const renaming = show.id === renamingId
  const setRenaming = (on: boolean) => useEditor.setState({ renamingId: on ? show.id : null })
  const selected = row.clips.some((c) => selection.includes(c.id))
  // Глаз, динамик и замок группы действуют на всё содержимое: дети показывают, что их скрыла группа
  const visibilityClips = selected && selection.length > 1 ? row.clips.filter((c) => selection.includes(c.id)) : row.clips
  const allHidden = visibilityClips.every((c) => effectiveHidden(clips, c))
  const ownHidden = visibilityClips.every((c) => c.hidden)
  const allLocked = row.clips.every((c) => effectiveLocked(clips, c))
  const ownLocked = row.clips.every((c) => c.locked)
  const cutApplied = row.clips.some((c) => canCut(c) && c.cutout?.applied)
  // Звук есть у самой строки или внутри группы
  const groups = row.clips.filter((c) => c.kind === 'group')
  const inner = groups.flatMap((g) => descendants(clips, g.id))
  const sounding = row.clips.filter((c): c is SourceClip => hasSource(c) && hasSound(c, assets))
  const hasAudio = sounding.length > 0 || inner.some((c) => hasSource(c) && hasSound(c, assets))
  const switching = [...sounding, ...groups] as (SourceClip | GroupClip)[]
  const allMuted = hasAudio && switching.every((c) => effectiveMuted(clips, c))
  // Источник маски по слою и слой «Маска» в кадре не видны: имя приглушено, в подсказке — кого они ограничивают
  const matteUsers = clips.filter((c) => c.matteFrom?.track === row.id)
  const matteSource = show.matteFrom ? clips.find((c) => c.track === show.matteFrom!.track) : undefined
  const patchRow = (fn: (c: Clip) => Clip) => {
    const ids = new Set(row.clips.map((c) => c.id))
    useEditor.setState((s) => ({ clips: s.clips.map((c) => (ids.has(c.id) ? fn(c) : c)) }))
  }
  const toggleHidden = () => {
    const s = useEditor.getState()
    const source = row.clips.find((c) => s.selection.includes(c.id))
    // Общая правка касается выбранных клипов; одиночный глаз по-прежнему управляет строкой.
    const targets = source && s.selection.length > 1 ? selectedClips(source.id) : row.clips
    const ids = new Set(targets.map((c) => c.id))
    batchHistory(() => useEditor.setState((s) => ({ clips: s.clips.map((c) => ids.has(c.id) ? { ...c, hidden: !ownHidden } : c) })))
  }
  const toggleLock = () => {
    const locked = !ownLocked
    patchRow((c) => ({ ...c, locked }))
    // Заблокированное нельзя выделить: и сам объект, и то, что внутри группы
    if (locked) {
      const s = useEditor.getState()
      const blocked = new Set(row.clips.flatMap((c) => withDescendants(s.clips, c)).map((c) => c.id))
      useEditor.setState({ selection: s.selection.filter((id) => !blocked.has(id)), keySelection: new Set() })
    }
  }
  return (
    <div
      data-link-highlight={linkColor ? '' : undefined}
      onPointerDown={(e) => onDown(e, show)}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => onMenu(e, show)}
      onDoubleClick={() => {
        if (groups.length) toggleExpanded(row.id)
      }}
      title="Перетащи вверх или вниз — поменять порядок слоёв · ⌘/Ctrl + потянуть — привязать к родителю"
      className={cx(
        'group flex h-full cursor-grab touch-none items-center gap-0.5 pr-1.5 pl-1 text-[11.5px] select-none active:cursor-grabbing',
        // Выделенная строка — светлее панели и белое имя, без цветной заливки
        lifted ? 'bg-raised shadow-[0_10px_30px_-6px_var(--color-shade)]' : into ? 'bg-accent/15 ring-1 ring-accent/60 ring-inset' : selected ? 'bg-[color-mix(in_srgb,var(--color-fg)_7%,var(--color-panel))] text-fg' : 'bg-panel',
      )}
      style={{ paddingLeft: 4 + depth * DEPTH_STEP, background: linkColor ? `${linkColor}26` : undefined, boxShadow: linkColor ? `inset 0 0 0 1px ${linkColor}` : undefined }}
    >
      <button
        type="button"
        title={open ? 'Свернуть свойства' : 'Показать свойства'}
        className="flex h-[18px] w-[16px] shrink-0 items-center justify-center text-dim transition-colors hover:text-fg"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation()
          toggleExpanded(row.id)
        }}
      >
        <ChevronRight size={13} className={cx('transition-transform duration-100', open && 'rotate-90')} />
      </button>
      <span data-track-kind={isPathShape(show) ? 'shape' : show.kind} className="mr-1.5 ml-0.5 flex shrink-0" style={{ color: KIND_COLOR[show.kind] }}>
        <LayerIcon clip={show} asset={'assetId' in show ? assets[show.assetId] : undefined} size={13} />
      </span>
      {renaming ? (
        <RenameInput clip={show} onDone={() => setRenaming(false)} />
      ) : (
        <span
          className={cx('min-w-0 flex-1 truncate', allHidden && 'text-dim line-through', !allHidden && (matteUsers.length > 0 || show.kind === 'mask') && 'text-muted')}
          data-layer-name={show.id}
          title={matteUsers.length ? `Маска для: ${matteUsers.map((c) => c.name).join(', ')}. В кадре не видна` : show.kind === 'mask' ? 'Слой «Маска»: привяжи к нему слои значком привязки. В кадре не виден' : groups.length ? 'Двойной клик — открыть или закрыть папку. Enter — переименовать' : 'Двойной клик — переименовать'}
          onDoubleClick={(e) => {
            if (groups.length) return
            e.stopPropagation()
            if (!allLocked) setRenaming(true)
          }}
        >
          {clipLabel(show)}
        </span>
      )}
      {row.clips.length > 1 && (
        <span className="bg-raised px-1 font-mono text-[9.5px] text-muted" title={`${row.clips.length} клипа на дорожке`}>
          {row.clips.length}
        </span>
      )}
      {cutApplied && <Scissors size={11} className="shrink-0 text-accent" />}
      {show.matteFrom && (
        <span data-matte-badge={show.id} className="shrink-0 text-muted" title={matteSource ? `Виден только внутри: ${matteSource.name}` : 'Маска по слою: слой удалён'}>
          <MaskGlyph size={11} />
        </span>
      )}
      {canTransform(show) ? <button type="button" data-link={show.id} title={show.link ? `Следует за: ${clips.find((c) => c.id === show.link)?.name ?? 'Нет'}` : 'Привязка: потяни на родителя или нажми для выбора'}
        className={cx('ml-1 flex h-[18px] w-[18px] shrink-0 touch-none items-center justify-center transition-colors hover:bg-hover hover:text-fg', show.link ? 'text-accent' : 'text-dim')}
        onPointerDown={(e) => { e.stopPropagation(); onLinkDown(e, show) }} onPointerMove={onLinkMove} onPointerUp={(e) => { e.stopPropagation(); onLinkUp() }} onPointerCancel={onLinkUp}
        onDoubleClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.stopPropagation()}><LinkIcon {...rowIcon('link')} /></button> : <span className="ml-1 w-[18px] shrink-0" />}
      {/* Флажки показывают состояние активного объекта строки */}
      {show.effects.length > 0 ? (
        <RowSwitch testId="effects" title={show.fxOn ? 'Эффекты включены: выключить все' : 'Эффекты выключены: включить'} on={show.fxOn} onClick={() => setSelectedFxOn(show.id, !show.fxOn)}>
          <FxIcon {...rowIcon('fx')} />
        </RowSwitch>
      ) : (
        <span className="w-[18px] shrink-0" />
      )}
      {isObject(show) ? (
        <RowSwitch testId="tool3d" title={show.tool3d ? 'Инструмент 3D: выключить стрелки и кольца (3)' : 'Инструмент 3D: включить стрелки и кольца (3)'} on={show.tool3d} onClick={() => toggleTool3d([show.id])}>
          <Box {...rowIcon('tool3d')} />
        </RowSwitch>
      ) : (
        <span className="w-[18px] shrink-0" />
      )}
      {isObject(show) && show.kind !== 'null' ? (
        <RowSwitch testId="motionBlur" title={`Размытие в движении — имитирует выдержку затвора: ${show.motionBlur ? 'включено' : 'выключено'}`} on={show.motionBlur} onClick={() => setSelectedMotionBlur(show.id, !show.motionBlur)}>
          <MotionBlurIcon {...rowIcon('motionBlur')} />
        </RowSwitch>
      ) : (
        <span className="w-[18px] shrink-0" />
      )}
      {hasAudio ? (
        <RowSwitch testId="mute" title={allMuted ? 'Включить звук дорожки' : 'Выключить звук дорожки'} on={allMuted} onClick={() => patchRow((c) => (c.kind === 'group' || (hasSource(c) && hasSound(c, assets)) ? ({ ...c, muted: !allMuted } as Clip) : c))}>
          <VolumeIcon muted={allMuted} {...rowIcon('mute')} />
        </RowSwitch>
      ) : (
        <span className="w-[18px] shrink-0" />
      )}
      <RowSwitch testId="visibility" title={ownHidden ? 'Показать на холсте и в экспорте' : allHidden ? 'Скрыто папкой' : 'Скрыть на холсте и в экспорте'} onClick={toggleHidden}>
        <EyeIcon closed={allHidden} {...rowIcon('eye')} />
      </RowSwitch>
      <RowSwitch testId="lock" title={ownLocked ? 'Снять замок' : allLocked ? 'Заблокировано папкой' : 'Замок: нельзя выделить, сдвинуть или изменить'} on={allLocked} onClick={toggleLock}>
        <LockIcon open={!allLocked} {...rowIcon('lock', 32)} />
      </RowSwitch>
    </div>
  )
}

function RenameInput({ clip, onDone }: { clip: Clip; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(clip.name)
  const commit = () => {
    const name = value.trim()
    if (name && name !== clip.name) useEditor.getState().updateClip(clip.id, { name })
    onDone()
  }
  return (
    <input
      ref={ref}
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.code === 'Enter') ref.current?.blur()
        if (e.code === 'Escape') onDone()
      }}
      className="min-w-0 flex-1 bg-field px-1 text-[11.5px] text-fg ring-1 ring-accent/60 outline-none"
    />
  )
}

/** Раздел свойств: стрелка и название. */
export function SectionLabel({ track, section, label, open, depth, sub, inactive }: { track: string; section: string; label?: string; open: boolean; depth: number; sub?: boolean; inactive?: boolean }) {
  return (
    <button
      type="button"
      className={cx('flex h-full w-full items-center gap-1 bg-panel pr-2 text-left text-[11px] font-medium hover:text-fg', inactive ? 'text-dim' : 'text-muted')}
      style={{ paddingLeft: (sub ? 34 : 22) + depth * DEPTH_STEP }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => toggleSection(track, section, open)}
    >
      <ChevronRight size={11} className={cx('shrink-0 transition-transform duration-100', open && 'rotate-90')} />
      <span className="min-w-0 truncate" title={label ?? section}>{label ?? section}</span>
    </button>
  )
}

function EffectShortcuts({ clipId, depth }: { clipId: string; depth: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const clip = useEditor((state) => state.clips.find((clip) => clip.id === clipId))
  const locked = useEditor((state) => !clip || effectiveLocked(state.clips, clip))
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => {
      const height = Math.ceil(element.getBoundingClientRect().height)
      useEditor.setState((state) => state.effectRowHeights[clipId] === height ? state : { effectRowHeights: { ...state.effectRowHeights, [clipId]: height } })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [clipId])
  if (!clip) return null
  return (
    <div ref={ref} data-effect-shortcuts={clipId} className="flex flex-wrap items-start gap-1 bg-panel py-[3px] pr-2" style={{ paddingLeft: 22 + depth * DEPTH_STEP }}>
      {clip.effects.map((effect) => {
        const label = (effect.proximity ? 'Влияние · ' : '') + (fxInfo(effect.type)?.name ?? effect.type)
        const inactive = !effect.enabled || !clip.fxOn || (effect.proximity && clip.kind === 'group' && !clip.proximity?.enabled)
        return (
          <button
            key={effect.id}
            type="button"
            data-effect-shortcut={effect.id}
            data-effect-clip={clipId}
            disabled={locked}
            title={`${label}${inactive ? ' · выключен' : ''} — открыть настройки${locked ? ' · слой заблокирован' : ''}`}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.preventDefault()}
            onKeyDown={(event) => { if (event.code === 'Enter') event.stopPropagation() }}
            onClick={() => revealEffect(clipId, effect.id)}
            className={cx('group flex h-[22px] max-w-full min-w-0 items-center gap-1 bg-raised px-1.5 text-left text-[11px] transition-colors hover:bg-hover hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-strong disabled:cursor-not-allowed disabled:opacity-40', inactive ? 'text-dim' : 'text-muted')}
          >
            <span className="shrink-0 font-mono text-[9px] font-semibold text-dim group-hover:text-muted">fx</span>
            <span className="min-w-0 truncate">{label}{inactive && ' · выкл.'}</span>
          </button>
        )
      })}
    </div>
  )
}

export function AppliedLabel({ clipId, entry, label, detail, depth }: { clipId: string; entry: 'enter' | 'exit' | 'motionBlur' | 'effects'; label: string; detail?: string; depth: number }) {
  if (entry === 'effects') return <EffectShortcuts clipId={clipId} depth={depth} />
  return <div data-applied={entry} data-applied-clip={clipId} className="flex h-full min-w-0 items-center gap-1.5 bg-panel pr-3 text-[11px] text-muted" style={{ paddingLeft: 36 + depth * DEPTH_STEP }} title={label}>
    <span className={cx('shrink-0', entry === 'enter' ? 'text-green-400' : entry === 'exit' ? 'text-red-400' : 'text-accent')}>{entry === 'motionBlur' ? <MotionBlurIcon size={13} /> : <Sparkles size={11} />}</span>
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {detail && <span className="shrink-0 font-mono text-[10px] text-dim">{detail}</span>}
  </div>
}

/** Строка свойства в колонке таймлайна. */
export function PropLabel({ clipId, path, flat, sub, depth }: { clipId: string; path: string; flat: boolean; sub?: boolean; depth: number }) {
  // В редакторе кривых — цвет её графика: видно, какая строка какой линией нарисована
  const graphColor = useEditor((s) => (s.graphOpen ? graphPropColor(graphData(s), clipId, path) : null))
  return (
    // Без своего фона: под строкой видна подсветка строки под мышью (::before строки, index.css), колонка и так цвета панели
    <div className="relative h-full" onContextMenu={(e) => e.preventDefault()}>
      {/* В редакторе кривых — точка цвета её линии перед подписью (боковых полос нет, просьба 2026-12-08) */}
      {graphColor && <span className="absolute top-1/2 h-[6px] w-[6px] -translate-y-1/2 rounded-full" style={{ left: (flat ? 22 : sub ? 46 : 34) + depth * DEPTH_STEP - 10, background: graphColor }} />}
      <PropLine clipId={clipId} path={path} variant="timeline" indent={(flat ? 22 : sub ? 46 : 34) + depth * DEPTH_STEP} titled={flat} />
    </div>
  )
}
