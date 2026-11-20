/// Поля счётчика редактируют обычные ключи числа; вся правка — один шаг отмены.
import { useEditor } from '../store/editor'
import { newKeyId } from './anim'
import { COUNTER_DEFAULTS, COUNTER_EASE, counterRange } from './counter'
import { batchHistory } from './history'
import { writeProp, writePropAtFrame } from './keys'
import { selectedClips } from './selection'
import { effectiveLocked, growParents } from './tree'
import type { CounterSettings, Ease, TextClip } from './types'
import { counterLook, type CounterLookId } from './counterLooks'

export function enableCounter(id: string, on: boolean) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || effectiveLocked(s.clips, c)) continue
      if (!on) { s.updateClip(c.id, { counter: null }); continue }
      const keys = c.props.count.keys.length ? c.props.count.keys : [
        { id: newKeyId(), f: c.animIn, v: 0, ease: COUNTER_EASE },
        { id: newKeyId(), f: c.animIn + Math.max(1, Math.min(Math.round(2 * fps), Math.round(c.duration * fps) - 1)), v: 1000, ease: COUNTER_EASE },
      ]
      useEditor.setState(x => ({ rowView: { ...x.rowView, [c.track]: { mode: 'list', paths: ['count'] } } }))
      s.updateClip(c.id, { duration: Math.max(c.duration, 2 / fps), counter: { ...COUNTER_DEFAULTS }, name: 'Счётчик', uppercase: false, props: { ...c.props, count: { ...c.props.count, keys } } })
    }
  })
}

export function setCounterSettings(id: string, patch: Partial<CounterSettings>) {
  batchHistory(() => {
    for (const c of selectedClips(id)) if (c.kind === 'text' && c.counter && !effectiveLocked(useEditor.getState().clips, c)) {
      const counter = { ...c.counter, ...patch }
      // У одометра все разряды существуют с самого начала: число ячеек видно и в поле формата.
      if (patch.mode === 'drum') counter.minDigits = Math.max(counter.minDigits, ...[c.props.count.v, ...c.props.count.keys.map(k => k.v)].map(v => Math.abs(v as number).toFixed(counter.decimals).split('.')[0].length))
      useEditor.getState().updateClip(c.id, { counter })
    }
  })
}

/** Секунды — обычные линейные ключи. Длина клипа растёт вместе с таймером. */
export function setCounterTimer(id: string, backwards: boolean) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || !c.counter || effectiveLocked(s.clips, c)) continue
      const r = counterRange(c, fps), seconds = Math.max(1, Math.round((backwards ? Math.abs(r.from) || Math.abs(r.to) || 10 : Math.max(10, r.duration)) * fps)) / fps
      const from = backwards ? seconds : 0, to = backwards ? 0 : seconds
      const keys = [c.animIn, c.animIn + Math.round(seconds * fps)].map(f => ({ id: newKeyId(), f, v: 0, ease: { kind: 'linear' as const } }))
      s.updateClip(c.id, { counter: { ...c.counter, mode: 'plain', format: 'time', tenths: false }, duration: Math.max(c.duration, seconds + 0.5), props: { ...c.props, count: { v: 0, keys } } })
      writePropAtFrame(c.id, 'count', c.animIn, from)
      writePropAtFrame(c.id, 'count', c.animIn + Math.round(seconds * fps), to)
      useEditor.setState(x => ({ clips: growParents(x.clips, c.id, fps) }))
    }
  })
}

export function applyCounterLook(id: string, look: CounterLookId) {
  batchHistory(() => {
    const s = useEditor.getState(), { settings, values } = counterLook(look)
    setCounterSettings(id, settings)
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || !c.counter || effectiveLocked(s.clips, c)) continue
      for (const [path, v] of Object.entries(values)) writeProp(c.id, path, v)
    }
    if (look === 'timer') setCounterTimer(id, false)
  })
}

export function setCounterRange(id: string, patch: Partial<{ from: number; to: number; duration: number; ease: Ease }>) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || !c.counter || effectiveLocked(s.clips, c)) continue
      const r = { ...counterRange(c, fps), ...patch }, old = c.props.count.keys
      const first = old[0]?.f ?? c.animIn, length = Math.max(1, old.length - 1, Math.round(r.duration * fps)), last = first + length
      const scale = old.length > 1 ? length / Math.max(1, old.at(-1)!.f - first) : 1
      let previous = first - 1
      const keys = old.length > 1 ? old.map((k, i) => {
        // После сжатия у соседних событий остаётся по целому кадру; порядок и значения сохраняются.
        const f = patch.duration === undefined ? k.f : Math.min(last - (old.length - 1 - i), Math.max(previous + 1, first + Math.round((k.f - first) * scale)))
        previous = f
        return { ...k, f, ease: patch.ease ?? k.ease }
      })
        : [{ id: newKeyId(), f: first, v: r.from, ease: r.ease }, { id: newKeyId(), f: last, v: r.to, ease: r.ease }]
      const duration = Math.max(c.duration, (keys.at(-1)!.f - c.animIn + fps / 2) / fps)
      let counter = c.counter
      if (counter.mode === 'drum') counter = { ...counter, minDigits: Math.max(counter.minDigits, Math.abs(r.from).toFixed(counter.decimals).split('.')[0].length, Math.abs(r.to).toFixed(counter.decimals).split('.')[0].length) }
      s.updateClip(c.id, { duration, counter, props: { ...c.props, count: { ...c.props.count, keys } } } as Partial<TextClip>)
      if (patch.from !== undefined || old.length < 2) writePropAtFrame(c.id, 'count', keys[0].f, r.from)
      if (patch.to !== undefined || old.length < 2) writePropAtFrame(c.id, 'count', keys.at(-1)!.f, r.to)
      useEditor.setState(x => ({ clips: growParents(x.clips, c.id, fps) }))
    }
  })
}
