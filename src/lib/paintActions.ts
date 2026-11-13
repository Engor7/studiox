/// Структурные изменения окраски — одна отмена; числа и цвета пишутся прежними ключами.
import { useEditor } from '../store/editor'
import { checkpoint } from './history'
import { newId } from './project'
import { isPainted, paintAt, paintColor, paintKey, paintModes, paintOf, paintPath, type PaintClip, type PaintSide } from './paint'
import { patchSelectedClips } from './selectionActions'
import { pruneBehaviorParams } from './behaviorDefs'
import type { PaintMode, Prop } from './types'
import { hslToRgb, rgbToHsl } from './color'

/** Заливки у линии нет: её правка линию пропускает. */
function change(id: string, side: PaintSide, fn: (c: PaintClip) => Partial<PaintClip>) {
  checkpoint()
  patchSelectedClips(id, c => isPainted(c) && (side === 'stroke' || c.kind !== 'line') ? fn(c) : null)
  checkpoint()
}

export function setPaintMode(id: string, side: PaintSide, mode: PaintMode) {
  const s = useEditor.getState()
  change(id, side, c => {
    const p = paintOf(c, side), props = { ...c.props }
    // «Вдоль линии» у фигуры и текста не бывает: при общем выделении они получают линейный
    if (!paintModes(c).includes(mode)) mode = 'linear'
    let stops = p.stops
    if (mode !== 'solid' && stops.length < 2) {
      const color = paintAt(c, side, s.time, s.project.fps).color
      stops = [0, 1].map(pos => {
        const id = newId('p')
        const [h, s, l] = rgbToHsl(color)
        const neighbor = hslToRgb([h + (s < 0.08 ? 0 : 40), s, Math.min(1, Math.max(0, l + (l < 0.5 ? 1 : -1) * (s < 0.08 ? 0.4 : 0.2)))], color[3])
        props[paintPath(side, 'color', id)] = { v: pos ? neighbor : [...color], keys: [] }
        props[paintPath(side, 'pos', id)] = { v: pos, keys: [] }
        return { id }
      })
      for (const [key, v] of Object.entries({ angle: 0, center: [0.5, 0.5, 0], scale: 1 })) props[paintPath(side, key)] = { v, keys: [] } as Prop
    }
    return { [paintKey(side)]: { ...p, mode, stops }, props }
  })
}

export function reversePaintStops(id: string, side: PaintSide) {
  change(id, side, c => {
    const p = paintOf(c, side), props = { ...c.props }
    for (const stop of p.stops) {
      const path = paintPath(side, 'pos', stop.id), prop = props[path]
      props[path] = { ...prop, v: 1 - (prop.v as number), keys: prop.keys.map(k => ({ ...k, v: 1 - (k.v as number) })) }
    }
    return { props }
  })
}

export function setPaintOn(id: string, side: PaintSide, on: boolean) {
  change(id, side, c => ({ [paintKey(side)]: { ...paintOf(c, side), on },
    ...(side === 'stroke' && on && c.props.strokeWidth.v === 0 && !c.props.strokeWidth.keys.length && !c.props.strokeWidth.behaviors?.length ? { props: { ...c.props, strokeWidth: { v: 2, keys: [] } } } : {}) }))
}

export function addPaintStop(id: string, side: PaintSide, pos: number): string | undefined {
  const s = useEditor.getState()
  let added: string | undefined
  change(id, side, c => {
    const p = paintOf(c, side)
    if (p.mode === 'solid' || p.stops.length < 2 || p.stops.length >= 8) return {}
    const stop = { id: newId('p') }, at = paintAt(c, side, s.time, s.project.fps)
    if (c.id === id) added = stop.id
    return { [paintKey(side)]: { ...p, stops: [...p.stops, stop] }, props: { ...c.props,
      [paintPath(side, 'color', stop.id)]: { v: paintColor(at.stops, pos), keys: [] }, [paintPath(side, 'pos', stop.id)]: { v: pos, keys: [] },
    } }
  })
  return added
}

export function removePaintStop(id: string, side: PaintSide, stopId: string) {
  const source = useEditor.getState().clips.find(c => c.id === id)
  if (!source || !isPainted(source)) return
  const index = paintOf(source, side).stops.findIndex(s => s.id === stopId)
  change(id, side, c => {
    const p = paintOf(c, side), stop = p.stops[index]
    if (!stop || p.stops.length <= 2) return {}
    const prefix = `paint:${side}:${stop.id}.`
    const props = pruneBehaviorParams(Object.fromEntries(Object.entries(c.props).filter(([key]) => !key.startsWith(prefix))))
    return { [paintKey(side)]: { ...p, stops: p.stops.filter(s => s !== stop) }, props }
  })
  const s = useEditor.getState()
  if (s.keySelection.size) {
    const alive = new Set(s.clips.flatMap(c => Object.values(c.props).flatMap(p => p.keys.map(k => k.id))))
    useEditor.setState({ keySelection: new Set([...s.keySelection].filter(id => alive.has(id))) })
  }
}
