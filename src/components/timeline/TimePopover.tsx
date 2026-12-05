/// Окно «Время» у слоя (просьба 2026-12-05): открывается пунктом «Время…» меню клипа рядом с местом вызова, а не
/// посреди экрана. Начало, конец, длина и, у видео и звука, «Из исходника с». Разрез, обрезка, стоп-кадр — в самом меню.
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { useEditor } from '../../store/editor'
import { clipEnd, hasSource } from '../../lib/project'
import { neighbors } from '../../lib/tracks'
import { toFrames } from '../../lib/timecode'
import { moveClipTime, settleClip } from '../../lib/cuts'
import { commitClip, syncClipSubjects } from '../../lib/engine'
import { childLimits, growParents } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { TimecodeInput } from '../ui/TimecodeInput'
import { FieldRow } from '../ui/controls'
import { useDismiss } from '../props/PropControls'

export const useTimePopover = create<{ at: { id: string; x: number; y: number } | null }>(() => ({ at: null }))
export const openTimePopover = (id: string, x: number, y: number) => useTimePopover.setState({ at: { id, x, y } })
const close = () => {
  // Поле времени применяет значение при уходе фокуса: снимаем его до закрытия, иначе введённое пропадёт
  const active = document.activeElement
  if (active instanceof HTMLElement && active.closest('[data-time-popover]')) active.blur()
  useTimePopover.setState({ at: null })
}

const W = 300

export function TimePopover() {
  const at = useTimePopover((s) => s.at)
  const clip = useEditor((s) => (at ? s.clips.find((c) => c.id === at.id) : undefined))
  if (!at || !clip) return null
  return <Body clip={clip} x={at.x} y={at.y} />
}

function Body({ clip: l, x, y }: { clip: Clip; x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(ref, close)
  const update = useEditor((s) => s.updateClip)
  const fps = useEditor((s) => s.project.fps) || 30
  const asset = useEditor((s) => (hasSource(l) ? s.assets[l.assetId] : undefined))
  // Соседи по дорожке ограничивают растягивание (числа, а не объекты — без лишних перерисовок)
  const nextStart = useEditor((s) => neighbors(s.clips, l).next?.start ?? Infinity)
  const limits = useEditor((s) => {
    const lim = childLimits(s.clips, l)
    return `${lim.min}|${lim.max}`
  })
  const limMax = Number(limits.split('|')[1])
  const fr = 1 / fps
  const end = clipEnd(l)
  const media = hasSource(l) && (asset?.kind === 'video' || asset?.kind === 'audio') ? asset : null
  // Конец не дальше соседа и не дальше конца исходника
  const maxEnd = Math.min(nextStart, media && hasSource(l) ? l.start + (media.duration - l.srcIn) : Infinity)

  const move = (start: number) => {
    moveClipTime(l.id, Math.max(0, start))
    settleClip(l.id)
    if (l.kind === 'video') commitClip(l.id)
  }
  // Ребёнок вышел за край группы — группа растёт, если её строка позволяет
  const setEnd = (e: number) => {
    update(l.id, { duration: Math.max(fr, Math.min(maxEnd, limMax, e) - l.start) })
    if (l.parent) useEditor.setState((x) => ({ clips: growParents(x.clips, l.id, fps) }))
    if (l.kind === 'video') {
      syncClipSubjects(l.id)
      commitClip(l.id)
    }
  }

  // У места вызова, целиком в окне: правее и ниже точки, у нижнего края — над ней
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0
    setPos({ left: Math.max(8, Math.min(x, innerWidth - W - 8)), top: y + h + 8 > innerHeight ? Math.max(8, y - h) : y })
  }, [x, y])

  return createPortal(
    <div
      ref={ref}
      data-time-popover={l.id}
      role="dialog"
      aria-label="Время слоя"
      className="fixed z-[60] space-y-1.5 rounded-lg bg-raised p-3 text-[12px] shadow-[0_16px_40px_-8px_#000] ring-1 ring-line-strong"
      style={{ ...pos, width: W }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="mb-2 flex items-center gap-1.5 truncate text-[11px] text-muted">
        <span className="h-[8px] w-[8px] shrink-0 rounded-[2px]" style={{ background: l.color }} />
        <span className="truncate">{l.name}</span>
        <span className="ml-auto shrink-0 text-dim">Время</span>
      </div>
      <FieldRow label="Начало" title="Где клип начинается на таймлайне. Меняется — клип сдвигается целиком">
        <TimecodeInput className="justify-self-end" value={l.start} fps={fps} onChange={move} title="Начало клипа на таймлайне (сдвигает клип)" />
      </FieldRow>
      <FieldRow label="Конец">
        <TimecodeInput className="justify-self-end" value={end - fr} fps={fps} min={l.start} max={maxEnd - fr} onChange={(v) => setEnd(v + fr)} title="Последний кадр клипа (обрезает или удлиняет конец)" />
      </FieldRow>
      <FieldRow label="Длина">
        <div className="flex items-center justify-end gap-2">
          <span className="font-mono text-[10.5px] text-dim">{toFrames(l.duration, fps)} к</span>
          <TimecodeInput value={l.duration} fps={fps} min={fr} max={maxEnd - l.start} onChange={(v) => setEnd(l.start + v)} title="Длительность клипа" />
        </div>
      </FieldRow>
      {hasSource(l) && (
        <FieldRow label="Из исходника с" title="С какого момента исходного видео начинается клип">
          <TimecodeInput
            className="justify-self-end"
            value={l.srcIn}
            fps={fps}
            min={0}
            max={Math.max(0, (media?.duration ?? l.srcIn + l.duration) - l.duration)}
            onChange={(v) => {
              update(l.id, { srcIn: v })
              syncClipSubjects(l.id)
              commitClip(l.id)
            }}
            title="Сдвиг внутри исходника: клип стоит на месте, а показывает другой кусок видео"
          />
        </FieldRow>
      )}
      <p className="pt-1 text-[10.5px] leading-snug text-dim">м:сс:кк (кк — кадр). Можно 3.5 (секунды), 12к (кадры), +5к (сдвиг), ↑/↓ — по кадру.</p>
    </div>,
    document.body,
  )
}
