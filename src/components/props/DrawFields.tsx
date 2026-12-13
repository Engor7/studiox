/// Один штрих — одна маска. Начало и длительность двигают те же два ключа, что видны на таймлайне.
import { useEffect, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { playback } from '../../lib/playback'
import { layerSize } from '../../lib/layerOverlay'
import { maskOwner } from '../../lib/layerMasks'
import { keyTime, keyWindow } from '../../lib/anim'
import { GESTURES, NIBS } from '../../lib/writeOn'
import { maskPath } from '../../lib/props'
import { addMask, addSelectedStroke, editStroke, selectMask, timeStroke, updateMask } from '../../lib/maskEdit'
import type { Clip, LayerMask } from '../../lib/types'
import { NumberField } from '../ui/NumberField'
import { FieldRow, Select, cx } from '../ui/controls'

export function DrawFields({ clip, mask, locked }: { clip: Clip; mask: LayerMask; locked: boolean }) {
  const fps = useEditor(s => s.project.fps || 30)
  const tool = useEditor(s => s.maskSel?.maskId === mask.id ? s.maskSel.tool : undefined)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { if (tool) root.current?.scrollIntoView({ block: 'nearest' }) }, [tool])
  const pen = mask.pen ?? { nib: 'round', gesture: 'even', reverse: false }
  const setPen = (change: Partial<typeof pen>) => editStroke(clip.id, mask.id, (c, m) =>
    updateMask(c.id, m.id, { pen: { ...(m.pen ?? pen), ...change } }))
  const keys = clip.props[maskPath(mask.id, 'progress')].keys
  const path = clip.props[maskPath(mask.id, 'path')]
  const ready = Array.isArray(path.v) && path.v.length >= 12
  const [first, last] = keyWindow(clip, fps)
  const a = keys[0]?.f, b = keys[1]?.f
  const choose = (next: typeof tool) => {
    if (!next || next === tool) return selectMask(clip.id, null)
    useEditor.setState({ maskSel: { clipId: clip.id, maskId: mask.id, tool: next }, fxEdit: null })
  }
  return <div ref={root} data-draw-fields="" className="space-y-1 px-1.5 py-1">
    <div className="flex items-center gap-1">
      {(['hand', 'pen', 'edit'] as const).map(t => <button key={t} data-draw-tool={t} aria-pressed={tool === t}
        className={cx('h-6 flex-1 text-[11px] disabled:opacity-30', tool === t ? 'bg-accent/20 text-accent' : 'bg-hover text-muted hover:text-fg')}
        disabled={locked || (t === 'edit' && !ready) || (t === 'hand' && !!path.keys.length)}
        onClick={() => choose(t)}>{t === 'hand' ? ready ? 'Заново' : 'От руки' : t === 'pen' ? 'Перо' : 'Точки'}</button>)}
      {tool && <button data-draw-done="" className="px-1 text-[11px] text-accent" onClick={() => choose(undefined)}>Готово</button>}
    </div>
    {ready && !tool ? <div className="flex items-center justify-between py-1 text-[11px] text-accent">
      <button data-draw-play="" className="hover:text-fg" onClick={() => {
        selectMask(clip.id, null)
        playback.seek(keyTime(clip, Math.max(first, a ?? first), fps))
        playback.play()
      }}>▶ С начала штриха</button>
      <button data-draw-next="" className="hover:text-fg disabled:opacity-30" disabled={locked} onClick={() => {
        const owner = maskOwner(clip, mask.id)?.effectId
        const size = layerSize(clip, useEditor.getState().project, !!owner)
        if (mask.drawGroup) addSelectedStroke(clip.id, size)
        else addMask(clip.id, 'draw', size, owner)
      }}>+ Ещё штрих</button>
    </div> : <p className="py-1 text-[10.5px] leading-snug text-dim">{tool === 'hand' ? 'Проведи по слою. Отпусти, чтобы увидеть результат.' : tool === 'pen' ? 'Клик — точка, тяни для изгиба. Enter — закончить.' : tool === 'edit' ? 'Тяни точки и ручки. Клик по линии добавит точку.' : 'Выбери инструмент и проведи по слою.'}</p>}
    <FieldRow property label="Инструмент"><Select data-draw-nib="" value={pen.nib} disabled={locked} onChange={e => setPen({ nib: e.target.value as keyof typeof NIBS })}>
      {Object.entries(NIBS).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
    </Select></FieldRow>
    <FieldRow property label="Движение"><Select data-draw-gesture="" value={pen.gesture} disabled={locked} onChange={e => setPen({ gesture: e.target.value as keyof typeof GESTURES })}>
      {Object.entries(GESTURES).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
    </Select></FieldRow>
    <FieldRow property label="Направление"><Select data-draw-direction="" value={pen.reverse ? 'back' : 'forward'} disabled={locked} onChange={e => setPen({ reverse: e.target.value === 'back' })}>
      <option value="forward">По пути</option><option value="back">Обратно</option>
    </Select></FieldRow>
    {keys.length === 2 && a >= first && b <= last && <>
      <FieldRow property label="От начала слоя"><NumberField value={(a - first) / fps} min={0} max={(last - b + a - first) / fps} unit=" с" step={1 / fps} digits={2} disabled={locked}
        onChange={v => { const f = first + Math.round(v * fps); timeStroke(clip.id, mask.id, f, f + b - a) }} /></FieldRow>
      <FieldRow property label="Длительность"><NumberField value={(b - a) / fps} min={1 / fps} max={(last - a) / fps} unit=" с" step={1 / fps} digits={2} disabled={locked}
        onChange={v => timeStroke(clip.id, mask.id, a, a + Math.round(v * fps))} /></FieldRow>
    </>}
  </div>
}
