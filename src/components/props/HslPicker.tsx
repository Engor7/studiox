/// Снимок входа эффекта. При движении мыши читаем только маленький участок уже готового кадра.
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { formatColor } from '../../lib/color'
import { ancestors, descendants } from '../../lib/tree'
import type { Color } from '../../lib/types'
import type { Scene } from '../../render/types'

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

type Props = { id: string; effect: string; close: (color?: Color) => void }

export function HslPicker({ id, effect, close }: Props) {
  const stage = document.querySelector<HTMLElement>('[data-stage-input]')?.parentElement
  const ref = useRef<HTMLCanvasElement>(null)
  const lens = useRef<HTMLCanvasElement>(null)
  const [tip, setTip] = useState<{ x: number; y: number; hex: string; valid: boolean }>()
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas || !stage) return
    stage.querySelector('canvas')?.dispatchEvent(new CustomEvent<SampleRequest>('studiox:sample', { detail: { id, effect, canvas } }))
  }, [stage, id, effect])
  useLayoutEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return
      e.stopImmediatePropagation()
      e.preventDefault()
      close()
    }
    const outside = (e: globalThis.PointerEvent) => {
      if (e.target !== ref.current && !(e.target as Element).closest('[data-hsl-pick][aria-pressed="true"]')) close()
    }
    window.addEventListener('keydown', cancel, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', cancel, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [close])

  function sample(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget, box = c.getBoundingClientRect()
    const x = Math.floor((e.clientX - box.left) * c.width / box.width)
    const y = Math.floor((e.clientY - box.top) * c.height / box.height)
    const pixels = c.getContext('2d')!.getImageData(x - 5, y - 5, 11, 11)
    lens.current!.getContext('2d')!.putImageData(pixels, 0, 0)
    const center = (5 * 11 + 5) * 4
    const [r, g, b, a] = pixels.data.subarray(center, center + 4)
    const color: Color = [r / 255, g / 255, b / 255, 1]
    const valid = a > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 0.02 * 255
    setTip({ x: e.clientX > innerWidth - 130 ? e.clientX - 120 : e.clientX + 16, y: e.clientY < 145 ? e.clientY + 16 : e.clientY - 135, hex: formatColor(color), valid })
    return valid ? color : undefined
  }

  return stage && createPortal(<>
    <canvas ref={ref} data-hsl-picker="" className="absolute inset-0 z-30 h-full w-full cursor-crosshair bg-[#232323]"
      onPointerMove={sample} onPointerLeave={() => setTip(undefined)}
      onPointerDown={e => {
        e.preventDefault()
        e.stopPropagation()
        const color = sample(e)
        if (e.button !== 0) close()
        else if (color) close(color)
      }} onContextMenu={e => e.preventDefault()} />
    <div hidden={!tip} className="pointer-events-none fixed z-40 rounded bg-raised p-1 text-[11px] text-fg shadow-lg" style={{ left: tip?.x, top: tip?.y }}>
      <div className="relative grid place-items-center">
        <canvas ref={lens} width={11} height={11} className="size-[88px]" style={{ imageRendering: 'pixelated' }} />
        <span className="absolute size-2 ring-1 ring-white ring-offset-1 ring-offset-black" />
      </div>
      <div className="flex items-center justify-center gap-1 pt-1">
        <span className="size-3 rounded-sm" style={{ background: tip?.hex }} />
        {tip?.valid ? tip.hex : 'Нет оттенка'}
      </div>
    </div>
  </>, stage)
}
