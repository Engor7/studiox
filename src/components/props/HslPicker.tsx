/// Снимок входа эффекта. При движении мыши читаем только маленький участок уже готового кадра.
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { formatColor } from '../../lib/color'
import { ancestors, descendants } from '../../lib/tree'
import type { Color } from '../../lib/types'
import type { Scene } from '../../render/types'
import { cx } from '../ui/controls'

export type SampleRequest = { id: string; effect: string; canvas: HTMLCanvasElement }

export function sampleScene(scene: Scene, { id, effect }: SampleRequest): Scene {
  const index = scene.clips.findIndex(c => c.id === id)
  const layer = scene.clips[index]
  if (!layer) return { ...scene, clips: [], cachePreview: false }
  const backdrop = layer.kind === 'adjust' || layer.fxTarget === 'back'
  const parents = ancestors(scene.clips, layer)
  const keep = new Set([...descendants(scene.clips, id), ...parents])
  const clips = scene.clips.map((c, i) => {
    if (c === layer) return { ...c, effects: c.effects.slice(0, c.effects.findIndex(e => e.id === effect)) }
    if (parents.includes(c)) return { ...c, effects: [] }
    if (keep.has(c) || c.kind === 'light' || c.kind === 'focus' || (backdrop && i < index)) return c
    return { ...c, hidden: true }
  })
  const project = backdrop ? scene.project : { ...scene.project, background: 'transparent' }
  return { ...scene, clips, project, cachePreview: false, grid: false, peaking: false }
}

/** ⇧ и ⌥ при выборе: свой смысл у каждой карточки (у хромакея — ещё оттенок фона и «это объект») */
export type PickMods = { shift: boolean; alt: boolean }
const modsOf = (e: { shiftKey: boolean; altKey: boolean }): PickMods => ({ shift: e.shiftKey, alt: e.altKey })

/** Подпись под лупой по умолчанию: оттенок есть или нет */
const hueTip = (c: Color) => {
  const valid = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) > 0.02
  return { ok: valid, text: valid ? formatColor(c) : 'Нет оттенка' }
}

type Props = {
  id: string
  effect: string
  close: (color?: Color) => void
  /** Холст остаётся виден как есть, со всеми эффектами; снимок входа эффекта только читается */
  live?: boolean
  /** Среднее по квадрату (2·area+1)² пикселей: шум видео не сбивает цвет */
  area?: number
  /** Подпись и годится ли цвет при этих клавишах */
  tip?: (color: Color, mods: PickMods) => { ok: boolean; text: string }
  /** Свой выбор вместо закрытия: true — пипетка остаётся (клик с ⇧ или ⌥) */
  pick?: (color: Color, mods: PickMods) => boolean
}

export function HslPicker({ id, effect, close, live, area = 0, tip: describe = hueTip, pick }: Props) {
  const stage = document.querySelector<HTMLElement>('[data-stage-input]')?.parentElement
  const ref = useRef<HTMLCanvasElement>(null)
  const lens = useRef<HTMLCanvasElement>(null)
  const last = useRef<{ x: number; y: number; color: Color }>(undefined)
  const [tip, setTip] = useState<{ x: number; y: number; hex: string; text: string; valid: boolean }>()
  const show = (color: Color, mods: PickMods) => {
    const at = last.current
    if (!at) return
    const t = describe(color, mods)
    setTip({ x: at.x > innerWidth - 130 ? at.x - 120 : at.x + 16, y: at.y < 145 ? at.y + 16 : at.y - 135, hex: formatColor(color), text: t.text, valid: t.ok })
    return t.ok
  }
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas || !stage) return
    stage.querySelector('canvas')?.dispatchEvent(new CustomEvent<SampleRequest>('studiox:sample', { detail: { id, effect, canvas } }))
  }, [stage, id, effect])
  useLayoutEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      // ⇧ и ⌥ меняют подпись под лупой сразу, без движения мыши
      if (last.current && (e.key === 'Shift' || e.key === 'Alt')) show(last.current.color, modsOf(e))
      if (e.code !== 'Escape') return
      e.stopImmediatePropagation()
      e.preventDefault()
      close()
    }
    // Кнопки самой карточки (пипетка, просмотр маски) выбор не прерывают: у них свой обработчик
    const outside = (e: globalThis.PointerEvent) => {
      if (e.target !== ref.current && !(e.target as Element).closest('[data-pick-toggle]')) close()
    }
    window.addEventListener('keydown', cancel, true)
    window.addEventListener('keyup', cancel, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', cancel, true)
      window.removeEventListener('keyup', cancel, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  })

  function sample(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget, box = c.getBoundingClientRect()
    const x = Math.floor((e.clientX - box.left) * c.width / box.width)
    const y = Math.floor((e.clientY - box.top) * c.height / box.height)
    const pixels = c.getContext('2d')!.getImageData(x - 5, y - 5, 11, 11)
    lens.current!.getContext('2d')!.putImageData(pixels, 0, 0)
    // Среднее только по пикселям слоя: прозрачное вокруг не темнит цвет у края
    const sum = [0, 0, 0]
    let n = 0
    for (let dy = -area; dy <= area; dy++) for (let dx = -area; dx <= area; dx++) {
      const i = ((5 + dy) * 11 + 5 + dx) * 4
      if (!pixels.data[i + 3]) continue
      for (let k = 0; k < 3; k++) sum[k] += pixels.data[i + k]
      n++
    }
    const center = (5 * 11 + 5) * 4
    // Под курсором пусто — подпись как у цвета без оттенка, выбрать нечего
    const solid = pixels.data[center + 3] > 0 && n > 0
    const color: Color = !solid ? [0, 0, 0, 1] : area ? [sum[0] / n / 255, sum[1] / n / 255, sum[2] / n / 255, 1] : [pixels.data[center] / 255, pixels.data[center + 1] / 255, pixels.data[center + 2] / 255, 1]
    last.current = { x: e.clientX, y: e.clientY, color }
    return show(color, modsOf(e)) && solid ? color : undefined
  }

  return stage && createPortal(<>
    <canvas ref={ref} data-hsl-picker="" className={cx('absolute inset-0 z-30 h-full w-full cursor-crosshair', live ? 'opacity-0' : 'bg-[#232323]')}
      onPointerMove={sample} onPointerLeave={() => setTip(undefined)}
      onPointerDown={e => {
        e.preventDefault()
        e.stopPropagation()
        const color = sample(e)
        if (e.button !== 0) close()
        else if (color && !pick?.(color, modsOf(e))) close(color)
      }} onContextMenu={e => e.preventDefault()} />
    <div hidden={!tip} className="pointer-events-none fixed z-40 rounded bg-raised p-1 text-[11px] text-fg shadow-lg" style={{ left: tip?.x, top: tip?.y }}>
      <div className="relative grid place-items-center">
        <canvas ref={lens} width={11} height={11} className="size-[88px]" style={{ imageRendering: 'pixelated' }} />
        <span className="absolute size-2 ring-1 ring-white ring-offset-1 ring-offset-black" />
      </div>
      <div className="flex items-center justify-center gap-1 pt-1">
        <span className="size-3 rounded-sm" style={{ background: tip?.hex }} />
        {tip?.text}
      </div>
    </div>
  </>, stage)
}
