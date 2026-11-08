/// Контекстные меню таймлайна: само меню и пункты для клипа, дорожки, линейки и ключей.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Brackets, Check, Copy, FolderMinus, FolderPlus, FoldHorizontal, Link2, Scissors, SquareSplitHorizontal, Trash2, Unlink, Volume2, VolumeX, Sparkles } from 'lucide-react'
import { notify, useEditor } from '../../store/editor'
import { detachAudio, joinAudio, rejoinPlan, removeAudio, restoreAudio } from '../../lib/audio'
import * as cuts from '../../lib/cuts'
import { duplicateClip } from '../../lib/edit'
import { addEffect } from '../../lib/effects'
import { isObject } from '../../lib/props'
import { EFFECTS } from '../../render/effects'
import { groupSelection, takeOutOfGroup, ungroupSelection } from '../../lib/groups'
import { copySelectedKeys, deleteSelectedKeys, findKeys, selectedShape, setKeyType, straightenPaths } from '../../lib/keys'
import { clipEnd, hasSound } from '../../lib/project'
import { formatSpan, formatTC } from '../../lib/timecode'
import { EPS } from '../../lib/tracks'
import type { Asset, Clip } from '../../lib/types'
import { cx } from '../ui/controls'

export interface MenuItem {
  label?: string
  hint?: string
  icon?: ReactNode
  onClick?: () => void
  disabled?: boolean
  danger?: boolean
  sep?: boolean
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
      { label: 'Удалить звук', icon: <VolumeX size={13} />, onClick: () => removeAudio(c.id) },
    ]
  }
  const a = assets[c.assetId]
  if (!c.noAudio || a?.kind !== 'video' || !a.hasAudio) return []
  const plan = rejoinPlan(c.id)
  return [
    { sep: true },
    plan
      ? { label: 'Соединить со звуком', icon: <Link2 size={13} />, onClick: () => joinAudio(c.id) }
      : { label: 'Вернуть звук', icon: <Volume2 size={13} />, onClick: () => restoreAudio(c.id) },
  ]
}

export function clipMenu(c: Clip, t: number, ph: number, fps: number, assets: Record<string, Asset>, clips: Clip[], selection: string[]): MenuItem[] {
  // Камера одна и идёт через весь ролик: резать и копировать нечего
  if (c.kind === 'camera') return [{ label: 'Сбросить камеру', hint: 'Del', icon: <Trash2 size={13} />, danger: true, onClick: () => cuts.deleteClips([c.id], false) }]
  const end = clipEnd(c)
  // Действия над всем выделенным, если клик по одному из выделенных
  const many = selection.includes(c.id) && selection.length > 1 ? selection : [c.id]
  const partner = cuts.joinPartner(c.id)
  const shared = clips.some((x) => x.track === c.track && x.id !== c.id)
  return [
    { label: 'Разрезать по плейхеду', hint: '⌘B', icon: <SquareSplitHorizontal size={13} />, disabled: !(ph > c.start + EPS && ph < end - EPS), onClick: () => cuts.splitAt(ph, c.id) },
    { label: 'Разрезать здесь', hint: formatTC(t, fps), icon: <Scissors size={13} />, disabled: !(t > c.start + EPS && t < end - EPS), onClick: () => cuts.splitAt(t, c.id) },
    { label: 'Склеить с соседним', hint: '⌘J', icon: <Link2 size={13} />, disabled: !partner, onClick: () => partner && cuts.joinPair(partner[0].id, partner[1].id) },
    ...soundMenu(c, assets),
    { sep: true },
    { label: 'Копировать', hint: '⌘C', icon: <Copy size={13} />, onClick: () => cuts.copyClips(many) && notify(many.length > 1 ? 'Клипы скопированы — ⌘V вставит их с плейхеда' : 'Клип скопирован — ⌘V вставит его с плейхеда') },
    { label: 'Вырезать', hint: '⌘X', onClick: () => cuts.copyClips(many) && cuts.deleteClips(many, false) },
    { label: 'Вставить с плейхеда', hint: '⌘V', disabled: !cuts.hasClipboard(), onClick: () => cuts.paste() },
    { label: 'Дублировать', hint: '⌘D', onClick: () => duplicateClip(c.id) },
    ...(isObject(c) ? [{ sep: true } as MenuItem, ...EFFECTS.map((d): MenuItem => ({ label: `Добавить эффект: ${d.name}`, icon: <Sparkles size={13} />, onClick: () => addEffect(c.id, d.type) }))] : []),
    { sep: true },
    { label: 'Отметить отрезок по клипу', hint: 'X', icon: <Brackets size={13} />, onClick: () => cuts.markClip(c.id) },
    { label: 'Обрезать начало до плейхеда', hint: 'Q', disabled: !(ph > c.start + EPS && ph < end - EPS), onClick: () => cuts.trimToPlayhead('start') },
    { label: 'Обрезать конец до плейхеда', hint: 'W', disabled: !(ph > c.start + EPS && ph < end - EPS), onClick: () => cuts.trimToPlayhead('end') },
    { label: 'На отдельную дорожку', disabled: !shared, onClick: () => cuts.detachClip(c.id) },
    { sep: true },
    { label: 'Сгруппировать', hint: '⌘G', icon: <FolderPlus size={13} />, onClick: () => {
      useEditor.getState().setSelection(many)
      groupSelection()
    } },
    { label: 'Разгруппировать', hint: '⇧⌘G', icon: <FolderMinus size={13} />, disabled: c.kind !== 'group', onClick: () => {
      useEditor.getState().setSelection(many)
      ungroupSelection()
    } },
    ...(c.parent ? [{ label: 'Вынуть из группы', icon: <FolderMinus size={13} />, onClick: () => takeOutOfGroup(many) }] : []),
    { sep: true },
    { label: 'Удалить', hint: 'Del', icon: <Trash2 size={13} />, danger: true, onClick: () => cuts.deleteClips(many, false) },
    { label: 'Удалить и сомкнуть', hint: '⇧Del', icon: <FoldHorizontal size={13} />, danger: true, onClick: () => cuts.deleteClips(many, true) },
  ]
}

export function trackMenu(track: string, t: number, fps: number): MenuItem[] {
  const gap = cuts.gapAt(track, t)
  return [
    { label: 'Вставить сюда', hint: formatTC(t, fps), disabled: !cuts.hasClipboard(), onClick: () => cuts.paste(false, { t, track }) },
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
  const mark = (on: boolean) => (on ? <Check size={13} /> : undefined)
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

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setPos({ x: Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)), y: Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) })
  }, [x, y])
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
  return createPortal(
    <div
      ref={ref}
      className="fixed z-[60] min-w-[236px] rounded-lg bg-raised p-1 shadow-[0_16px_40px_-8px_#000] ring-1 ring-line-strong"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="my-1 h-px bg-line" />
        ) : (
          <button
            key={i}
            type="button"
            disabled={it.disabled}
            onClick={() => {
              onClose()
              it.onClick?.()
            }}
            className={cx(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-hover disabled:opacity-35 disabled:hover:bg-transparent',
              it.danger ? 'text-fg hover:text-accent' : 'text-fg',
            )}
          >
            <span className="flex w-4 justify-center text-muted">{it.icon}</span>
            <span className="flex-1">{it.label}</span>
            {it.hint && <span className="font-mono text-[10.5px] text-dim">{it.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  )
}
