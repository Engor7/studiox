/// Контекстные меню таймлайна: само меню и пункты для клипа, дорожки, линейки и ключей.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Brackets, Check, ChevronRight, Clock, Copy, Crosshair, RotateCcw, FolderMinus, FolderOpen, FolderPlus, FoldHorizontal, GalleryHorizontalEnd, Link2, Scissors, SquareSplitHorizontal, Trash2, Unlink, Sparkles } from 'lucide-react'
import { VolumeIcon } from '../ui/LayerIcons'
import { SubtitlesIcon } from '../ui/ToolIcons'
import { openTimePopover } from './TimePopover'
import { notify, rememberEffect, useEditor } from '../../store/editor'
import { canOutline } from '../../lib/knockout'
import { detachAudio, joinAudio, rejoinPlan, removeAudio, restoreAudio } from '../../lib/audio'
import { enableCounter } from '../../lib/counterActions'
import * as cuts from '../../lib/cuts'
import { canFreezeFrame, cutPartOf, deleteCutout, duplicateClips, freezeFrame, openCutout, pasteFromMenu, restoreBackground, toggleTool3d } from '../../lib/edit'
import { cutCoverage } from '../../lib/cutStatus'
import { addSelectedEffect } from '../../lib/effectSelection'
import { hasImage, isObject } from '../../lib/props'
import { EFFECTS } from '../../render/effects'
import { EFFECT_CATEGORIES } from '../../render/effects/types'
import { carouselFromSelection, carouselToFolder, makeCarousel } from '../../lib/carousel/actions'
import { combineClips, compoundParts, isCompound } from '../../lib/compound'
import { attachToNewNull, groupSelection, linkTargets, setLink, takeOutOfGroup, ungroupSelection } from '../../lib/groups'
import { canTransform } from '../../lib/transform'
import { copySelectedKeys, deleteSelectedKeys, findKeys, selectedShape, setKeyType, straightenPaths } from '../../lib/keys'
import { canCut, clipEnd, hasSound } from '../../lib/project'
import { hasSpeed, setSpeed, speedLabel, speedPart, SPEEDS } from '../../lib/speed'
import { downloadSubtitles } from '../../lib/subtitleFiles'
import { openFolder, openSubtitles } from '../../lib/subtitleEditor'
import { formatSpan, formatTC } from '../../lib/timecode'
import { EPS, trackIndex, type TrackRow } from '../../lib/tracks'
import { canMatte } from '../../lib/matte'
import { setMatte } from '../../lib/maskEdit'
import { MaskGlyph } from '../props/MasksPanel'
import { effectiveLocked } from '../../lib/tree'
import type { Asset, Clip } from '../../lib/types'
import { cx } from '../ui/controls'

export interface MenuItem {
  effectType?: string
  label?: string
  hint?: string
  icon?: ReactNode
  onClick?: () => void
  disabled?: boolean
  danger?: boolean
  sep?: boolean
  /** Подпись раздела: не нажимается */
  title?: string
  /** Вложенное меню: раскрывается при наведении */
  items?: MenuItem[]
  /** Указатель вошёл на пункт или ушёл с него */
  onHover?: (on: boolean) => void
  /** Метка пункта для проверок: data-<имя> */
  data?: string
}

/** «Добавить эффект»: по разделам. */
export const effectMenu = (clipId: string): MenuItem[] => {
  const clip = useEditor.getState().clips.find(c => c.id === clipId)
  // Счётчик меняет сами цифры текста, но добавляется и живёт как эффект: одна карточка на слой.
  const text: MenuItem[] = clip?.kind === 'text' && !clip.counter ? [{ title: 'Текст' }, { label: 'Счётчик', effectType: 'text:counter', onClick: () => { enableCounter(clipId, true); rememberEffect('text:counter') } }] : []
  return [...text, ...EFFECT_CATEGORIES.flatMap((title) => {
    const list = EFFECTS.filter((d) => d.category === title && !(d.type === 'knockout' && (!clip || !canOutline(clip))) && !(d.type === 'outline' && (clip?.kind === 'shape' || clip?.kind === 'text' || clip?.kind === 'line')) && !(d.type === 'stabilize' && (clip?.kind !== 'video' || clip.effects.some((e) => e.type === 'stabilize'))) && !(d.depthMap && clip?.kind !== 'video' && clip?.kind !== 'image'))
    return list.length ? [{ title }, ...list.map((d): MenuItem => ({ label: d.name, effectType: d.type, onClick: () => addSelectedEffect(clipId, d.type) }))] : []
  })]
}

export const freezeMenu = (clipId: string): MenuItem[] => [
  { label: 'Вырезать из видео', onClick: () => void freezeFrame(clipId, 'cut') },
  { label: 'Копией сверху', onClick: () => void freezeFrame(clipId, 'copy') },
]

/** Готовые скорости: галочка у той, что сейчас. Любая другая — в панели справа или ⌥ + край клипа. */
function speedMenu(clips: Clip[], c: Clip, ids: string[]): MenuItem[] {
  if (!hasSpeed(clips, c)) return []
  const now = speedPart(clips, c)!.speed
  return [{ label: 'Скорость', hint: speedLabel(now), disabled: effectiveLocked(clips, c), items: SPEEDS.map((v) => ({ label: v === 1 ? '1× — обычная' : speedLabel(v), data: `speed-${v}`, icon: Math.abs(now - v) < 0.004 ? <Check size={14} className="text-accent" /> : undefined, onClick: () => setSpeed(ids, v) })) }]
}

export function parentMenu(ids: string[]): MenuItem[] {
  const s = useEditor.getState()
  return [
    { label: 'Нет', onClick: () => setLink(ids, null) },
    ...linkTargets(s.clips, ids).map((p) => ({ label: p.name, icon: <span className="h-2 w-2" style={{ background: p.color }} />, onClick: () => setLink(ids, p.id) })),
  ]
}

/** Пункты меню про звук клипа: отделить / удалить / соединить. */
function soundMenu(c: Clip, assets: Record<string, Asset>): MenuItem[] {
  if (c.kind === 'audio') {
    return [
      { sep: true },
      { label: 'Соединить с видео', icon: <Link2 size={13} />, disabled: !rejoinPlan(c.id), onClick: () => joinAudio(c.id) },
    ]
  }
  if (c.kind !== 'video') return []
  if (hasSound(c, assets)) {
    return [
      { sep: true },
      { label: 'Отделить звук', icon: <Unlink size={13} />, onClick: () => detachAudio(c.id) },
      { label: 'Удалить звук', icon: <VolumeIcon muted size={13} />, onClick: () => removeAudio(c.id) },
    ]
  }
  const a = assets[c.assetId]
  if (!c.noAudio || a?.kind !== 'video' || !a.hasAudio) return []
  const plan = rejoinPlan(c.id)
  return [
    { sep: true },
    plan
      ? { label: 'Соединить со звуком', icon: <Link2 size={13} />, onClick: () => joinAudio(c.id) }
      : { label: 'Вернуть звук', icon: <VolumeIcon size={13} />, onClick: () => restoreAudio(c.id) },
  ]
}

/** Два выделенных слоя: верхний — маской для нижнего. Главный случай одним действием: текст над видео. */
function matteMenu(clips: Clip[], ids: string[]): MenuItem[] {
  if (ids.length !== 2) return []
  const order: string[] = []
  const walk = (rows: TrackRow[]) => {
    for (const r of rows) {
      order.push(r.id)
      walk(r.children)
    }
  }
  walk(trackIndex(clips).roots)
  const [a, b] = ids.map((id) => clips.find((c) => c.id === id)!)
  const [lower, upper] = order.indexOf(a.track) < order.indexOf(b.track) ? [a, b] : [b, a]
  if (!canMatte(clips, lower, upper.track)) return []
  return [{ label: 'Верхний как маску для нижнего', icon: <MaskGlyph size={13} />, onClick: () => setMatte([lower.id], upper.track) }]
}

/** Вырез объекта из видео или фото (2026-12-05: раздела в правой панели нет — пункты здесь, а в шапке кнопка «Вырезать»). */
function cutMenu(c: Clip, assets: Record<string, Asset>): MenuItem[] {
  // Составной клип — вырез по его видео: пункты как у части под плейхедом, действуют на все части
  if (isCompound(c)) c = cutPartOf(c.id) ?? c
  if (!canCut(c) || assets[c.assetId]?.kind !== c.kind) return []
  const subjects = useEditor.getState().subjects.filter((x) => x.clipId === c.id)
  if (c.cutout?.applied) {
    const cov = cutCoverage(subjects)
    // Неполный вырез видео: сколько кадров посчитано — прямо в пункте, окно его досчитает
    const partial = c.kind === 'video' && cov.done < cov.total
    return [
      { label: 'Изменить вырез…', hint: partial ? `${cov.done} из ${cov.total} к` : undefined, icon: <Crosshair size={13} />, onClick: () => openCutout(c.id) },
      { label: 'Вернуть фон', icon: <RotateCcw size={13} />, onClick: () => restoreBackground(c.id) },
    ]
  }
  return [
    { label: subjects.length ? 'Продолжить вырезание…' : 'Вырезать объект…', icon: <Scissors size={13} />, onClick: () => openCutout(c.id) },
    ...(subjects.length ? [{ label: 'Удалить начатый вырез', onClick: () => deleteCutout(c.id) }] : []),
  ]
}

export function clipMenu(c: Clip, t: number, ph: number, fps: number, assets: Record<string, Asset>, clips: Clip[], selection: string[], at: { x: number; y: number }): MenuItem[] {
  const end = clipEnd(c)
  // Действия над всем выделенным, если клик по одному из выделенных
  const many = selection.includes(c.id) && selection.length > 1 ? selection : [c.id]
  const partner = cuts.joinPartner(c.id)
  const shared = clips.some((x) => x.track === c.track && x.id !== c.id)
  return [
    { label: 'Разрезать по плейхеду', hint: '⌘B', icon: <SquareSplitHorizontal size={13} />, disabled: c.kind === 'null' || !(ph > c.start + EPS && ph < end - EPS), onClick: () => cuts.splitAt(ph, c.id) },
    { label: 'Разрезать здесь', hint: formatTC(t, fps), icon: <Scissors size={13} />, disabled: c.kind === 'null' || !(t > c.start + EPS && t < end - EPS), onClick: () => cuts.splitAt(t, c.id) },
    ...(c.kind === 'video' ? [{ label: 'Стоп-кадр', disabled: !canFreezeFrame(c, ph, clips, assets), items: freezeMenu(c.id) }] : []),
    ...(many.length > 1
      ? [{ label: 'Соединить в один клип', hint: '⌘J', icon: <Link2 size={13} />, onClick: () => combineClips(many) }]
      : [{ label: 'Склеить с соседним', hint: '⌘J', icon: <Link2 size={13} />, disabled: !partner, onClick: () => partner && cuts.joinPair(partner[0].id, partner[1].id) }]),
    ...speedMenu(clips, c, many),
    ...soundMenu(c, assets),
    ...(hasSound(c, assets) || (isCompound(c) && compoundParts(clips, c).some((x) => hasSound(x, assets))) ? [{ label: 'Создать субтитры', icon: <SubtitlesIcon size={13} />, onClick: () => openSubtitles(many) }] : []),
    ...(c.kind === 'group' && c.subtitles ? [{ sep: true } as MenuItem, { label: 'Изменить текст субтитров', icon: <SubtitlesIcon size={13} />, onClick: () => openFolder(c.id) }, { label: 'Скачать субтитры', items: [{ label: 'SRT', onClick: () => downloadSubtitles(c.subtitles!, c.start, fps) }, { label: 'VTT', onClick: () => downloadSubtitles(c.subtitles!, c.start, fps, true) }] }] : []),
    { sep: true },
    { label: 'Копировать', hint: '⌘C', icon: <Copy size={13} />, onClick: () => cuts.copyClips(many) && notify(many.length > 1 ? 'Клипы скопированы — ⌘V вставит их с плейхеда' : 'Клип скопирован — ⌘V вставит его с плейхеда') },
    { label: 'Вырезать', hint: '⌘X', onClick: () => cuts.copyClips(many) && cuts.deleteClips(many, false) },
    { label: 'Вставить с плейхеда', hint: '⌘V', onClick: () => void pasteFromMenu() },
    { label: 'Дублировать', hint: '⌘D', onClick: () => duplicateClips(many) },
    { label: 'Переименовать', hint: canCut(c) || c.kind === 'line' ? 'F2' : 'Enter', disabled: effectiveLocked(clips, c), onClick: () => useEditor.setState({ renamingId: c.id }) },
    ...(hasImage(c) || canCut(c) || cutPartOf(c.id) ? [{ sep: true } as MenuItem] : []),
    ...cutMenu(c, assets),
    ...(hasImage(c) ? [{ label: 'Добавить эффект', icon: <Sparkles size={13} />, items: effectMenu(c.id) }] : []),
    ...(isObject(c) ? [{ label: 'Инструмент 3D', hint: '3', icon: clips.filter((x) => many.includes(x.id) && isObject(x)).every((x) => x.tool3d) ? <Check size={14} className="text-accent" /> : undefined, onClick: () => toggleTool3d(many) }] : []),
    ...(canTransform(c) ? [{ label: 'Прикрепить к новому Null', icon: <Link2 size={13} />, onClick: () => attachToNewNull(many) }] : []),
    ...matteMenu(clips, many),
    { sep: true },
    { label: 'Отметить отрезок по клипу', hint: 'X', icon: <Brackets size={13} />, onClick: () => cuts.markClip(c.id) },
    { label: 'Время…', icon: <Clock size={13} />, onClick: () => openTimePopover(c.id, at.x, at.y) },
    { label: 'Начало на плейхед', hint: '[', disabled: effectiveLocked(clips, c), onClick: () => cuts.alignToPlayhead(many, 'start') },
    { label: 'Обрезать начало до плейхеда', hint: 'Q', disabled: !(ph > c.start + EPS && ph < end - EPS), onClick: () => cuts.trimToPlayhead('start') },
    { label: 'Обрезать конец до плейхеда', hint: 'W', disabled: !(ph > c.start + EPS && ph < end - EPS), onClick: () => cuts.trimToPlayhead('end') },
    { label: 'На отдельную дорожку', disabled: !shared, onClick: () => cuts.detachClip(c.id) },
    { sep: true },
    { label: 'Сгруппировать', hint: '⌘G', icon: <FolderPlus size={13} />, onClick: () => {
      useEditor.getState().setSelection(many)
      groupSelection()
    } },
    ...(c.kind === 'group' && c.carousel ? [{ label: 'Сделать папкой', icon: <FolderOpen size={13} />, disabled: effectiveLocked(clips, c), onClick: () => carouselToFolder(c.id) }]
      : c.kind === 'group' && !c.subtitles && !c.compound && many.length === 1 ? [{ label: 'Сделать каруселью', icon: <GalleryHorizontalEnd size={13} />, disabled: effectiveLocked(clips, c), onClick: () => makeCarousel(c.id) }]
        : [{ label: 'В карусель', icon: <GalleryHorizontalEnd size={13} />, onClick: () => {
          useEditor.getState().setSelection(many)
          carouselFromSelection()
        } }]),
    { label: isCompound(c) ? 'Разъединить' : 'Разгруппировать', hint: '⇧⌘G', icon: <FolderMinus size={13} />, disabled: c.kind !== 'group', onClick: () => {
      useEditor.getState().setSelection(many)
      ungroupSelection()
    } },
    ...(c.parent ? [{ label: 'Вынуть из папки', icon: <FolderMinus size={13} />, onClick: () => takeOutOfGroup(many) }] : []),
    { sep: true },
    { label: 'Удалить', hint: 'Del', icon: <Trash2 size={13} />, danger: true, onClick: () => cuts.deleteClips(many, false) },
    { label: 'Удалить и сомкнуть', hint: '⇧Del', icon: <FoldHorizontal size={13} />, danger: true, onClick: () => cuts.deleteClips(many, true) },
  ]
}

export function trackMenu(track: string, t: number, fps: number): MenuItem[] {
  const gap = cuts.gapAt(track, t)
  return [
    { label: 'Вставить сюда', hint: formatTC(t, fps), onClick: () => void pasteFromMenu({ t, track }) },
    { label: 'Убрать пустоту', hint: gap ? formatSpan(gap.b - gap.a, fps) : undefined, icon: <FoldHorizontal size={13} />, disabled: !gap, onClick: () => cuts.closeGap(track, t) },
    { sep: true },
    { label: 'Разрезать все слои здесь', icon: <Scissors size={13} />, onClick: () => cuts.splitAt(t, null, true) },
  ]
}

export function rulerMenu(t: number, hasRange: boolean): MenuItem[] {
  return [
    { label: 'Начало отрезка здесь', hint: 'I', onClick: () => cuts.markIn(t) },
    { label: 'Конец отрезка здесь', hint: 'O', onClick: () => cuts.markOut(t) },
    { label: 'Убрать отрезок', hint: 'Esc', disabled: !hasRange, onClick: cuts.clearRange },
  ]
}

/** Меню выделенных ключей. */
export function keyMenu(): MenuItem[] {
  const s = useEditor.getState()
  const shape = selectedShape(s.clips, s.keySelection)
  const mark = (on: boolean) => (on ? <Check size={14} className="text-accent" /> : undefined)
  return [
    { label: 'Линейная', hint: 'ромб', icon: mark(shape === 'diamond'), onClick: () => setKeyType('linear') },
    { label: 'Плавная', hint: 'часы', icon: mark(shape === 'hourglass'), onClick: () => setKeyType('smooth') },
    { label: 'Удержание', hint: 'квадрат', icon: mark(shape === 'square'), onClick: () => setKeyType('hold') },
    { sep: true },
    { label: 'Easy Ease', hint: 'F9', onClick: () => setKeyType('easy') },
    { label: 'Easy Ease — вход', hint: '⇧F9', onClick: () => setKeyType('easyIn') },
    { label: 'Easy Ease — выход', hint: '⌘⇧F9', onClick: () => setKeyType('easyOut') },
    ...(findKeys(s.keySelection).some((x) => x.key.path) ? [{ label: 'Прямая траектория', onClick: () => straightenPaths() }] : []),
    { sep: true },
    { label: 'Копировать ключи', hint: '⌘C', icon: <Copy size={13} />, onClick: () => copySelectedKeys() && notify('Ключи скопированы — ⌘V вставит их с плейхеда') },
    { label: 'Удалить ключи', hint: 'Del', icon: <Trash2 size={13} />, danger: true, onClick: () => deleteSelectedKeys() },
  ]
}

/** Панель меню. Вложенная лежит внутри родительской в DOM: щелчок по ней не считается щелчком снаружи. */
function MenuPanel({ x, y, right, items, onClose, rootRef }: { x: number; y: number; right?: number; items: MenuItem[]; onClose: () => void; rootRef?: { current: HTMLDivElement | null } }) {
  const own = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState({ x, y })
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const el = own.current
    if (!el) return
    // Меню под кнопкой у правого края окна — по правому краю кнопки, а не прижатым к краю экрана
    const left = right !== undefined && x + el.offsetWidth > innerWidth - 8 ? right - el.offsetWidth : x
    setPos({ x: Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8)), y: Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) })
  }, [x, y, right])
  const open = sub && items[sub.index]?.items
  return (
    <div
      ref={(el) => {
        own.current = el
        if (rootRef) rootRef.current = el
      }}
      className="pop fixed z-[60] max-h-[calc(100vh-16px)] min-w-[220px] overflow-y-auto p-1"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="mx-2 my-1 h-px bg-pop-line" />
        ) : it.title ? (
          <div key={i} className="px-2 pt-2 pb-1 text-[11px] font-medium text-dim select-none first:pt-1">
            {it.title}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            {...(it.data && { [`data-${it.data}`]: '' })}
            disabled={it.disabled}
            onMouseLeave={() => it.onHover?.(false)}
            onMouseEnter={(e) => {
              it.onHover?.(true)
              if (!it.items) return setSub(null)
              const r = e.currentTarget.getBoundingClientRect()
              setSub({ index: i, x: r.right + 2, y: r.top - 5 })
            }}
            onClick={(e) => {
              if (it.items) {
                const r = e.currentTarget.getBoundingClientRect()
                setSub({ index: i, x: r.right + 2, y: r.top - 5 })
                return
              }
              onClose()
              it.onClick?.()
            }}
            className={cx(
              // Пункт с открытым подменю подсвечен как под мышью: путь к подменю виден, пока указатель внутри него
              'group/item flex h-7 w-full items-center gap-2.5 px-2 text-left text-[12.5px] text-soft transition-colors duration-75 disabled:opacity-35 disabled:hover:bg-transparent',
              it.danger ? 'hover:bg-danger/12 hover:text-danger' : sub?.index === i ? 'bg-pop-hover text-fg' : 'hover:bg-pop-hover hover:text-fg',
            )}
          >
            <span className={cx('flex w-4 shrink-0 justify-center text-muted', it.danger ? 'group-hover/item:text-danger' : 'group-hover/item:text-soft', sub?.index === i && 'text-soft')}>{it.icon}</span>
            <span className="flex-1 truncate">{it.label}</span>
            {/* Подсказка клавиш — обычным шрифтом с тем же кеглем знаков (в моноширинном ⇧ мельче, а O похожа на 0) */}
            {it.hint && <span className="pl-4 text-[11.5px] tracking-[0.04em] whitespace-nowrap text-muted tabular-nums group-hover/item:text-soft">{it.hint}</span>}
            {it.items && <ChevronRight size={13} className={cx('-mr-0.5 shrink-0', sub?.index === i ? 'text-soft' : 'text-dim')} />}
          </button>
        ),
      )}
      {open && sub && <MenuPanel key={sub.index} x={sub.x} y={sub.y} items={open} onClose={onClose} />}
    </div>
  )
}

export function ContextMenu({ x, y, right, items, onClose }: { x: number; y: number; right?: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])
  return createPortal(<MenuPanel x={x} y={y} right={right} items={items} onClose={onClose} rootRef={ref} />, document.body)
}
