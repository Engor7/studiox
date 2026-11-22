/// Поля счётчика редактируют обычные ключи числа; вся правка — один шаг отмены.
import { useEditor } from '../store/editor'
import { newKeyId } from './anim'
import { COUNTER_DEFAULTS, COUNTER_EASE, counterRange, formatCounter, isTransitionCounter, parseCounterText } from './counter'
import { batchHistory } from './history'
import { writeProp, writePropAtFrame } from './keys'
import { defsOfKind, defValue } from './props'
import { selectedClips } from './selection'
import { effectiveLocked, growParents } from './tree'
import type { CounterSettings, Ease, TextClip } from './types'
import { counterLook, type CounterLookId } from './counterLooks'

export function enableCounter(id: string, on: boolean) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || effectiveLocked(s.clips, c)) continue
      if (!on) { syncCounterText(c.id); s.updateClip(c.id, { counter: null }); continue }
      const keys = c.props.count.keys.length ? c.props.count.keys : [
        { id: newKeyId(), f: c.animIn, v: 0, ease: COUNTER_EASE },
        { id: newKeyId(), f: c.animIn + Math.max(1, Math.min(Math.round(2 * fps), Math.round(c.duration * fps) - 1)), v: 1000, ease: COUNTER_EASE },
      ]
      useEditor.setState(x => ({ rowView: { ...x.rowView, [c.track]: { mode: 'list', paths: ['count'] } } }))
      // Новый счётчик сразу красивый: бежит по всем числам, каждая смена цифры перетекает потоком.
      const { settings, values } = counterLook('tick'), props: TextClip['props'] = { ...c.props, count: { ...c.props.count, keys } }
      for (const [path, v] of Object.entries(values)) props[path] = { ...(props[path] ?? { keys: [] }), v }
      s.updateClip(c.id, { duration: Math.max(c.duration, 2 / fps), counter: { ...COUNTER_DEFAULTS, ...settings }, name: 'Счётчик', uppercase: false, props })
    }
  })
}

/** Строка слоя — конечное число счётчика: выключенный глазом или удалённый счётчик оставляет «1 000 подписчиков», а не прежний текст. */
function syncCounterText(id: string) {
  const s = useEditor.getState(), c = s.clips.find(x => x.id === id)
  if (c?.kind !== 'text' || !c.counter) return
  const text = formatCounter(counterRange(c, s.project.fps || 30).to, c.counter)
  if (text !== c.text) s.updateClip(c.id, { text })
}

/** Глаз карточки: выключенный счётчик — обычный текст той же строки; настройки и ключи остаются. */
export function setCounterEnabled(id: string, enabled: boolean) {
  batchHistory(() => {
    setCounterSettings(id, { enabled })
    for (const c of selectedClips(id)) syncCounterText(c.id)
  })
}

/** «Сбросить параметры»: анимация по умолчанию и её настройки; текст, формат и ключи «Числа» не трогаются. */
export function resetCounterLook(id: string) {
  batchHistory(() => {
    const s = useEditor.getState()
    setCounterSettings(id, { mode: 'flow', counting: true, direction: 'auto', wheelAll: false, wheelStagger: true, cubeFace: true, enabled: true })
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || !c.counter || effectiveLocked(s.clips, c)) continue
      for (const d of defsOfKind('text')) if (d.path.startsWith('count') && d.path !== 'count') writeProp(c.id, d.path, defValue(d, s.project))
    }
    applyCounterLook(id, 'tick')
  })
}

export function setCounterSettings(id: string, patch: Partial<CounterSettings>) {
  batchHistory(() => {
    for (const c of selectedClips(id)) if (c.kind === 'text' && c.counter && !effectiveLocked(useEditor.getState().clips, c)) {
      const counter = { ...c.counter, ...patch }
      useEditor.getState().updateClip(c.id, { counter })
      syncCounterText(c.id)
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
      // Переход провёл бы 0:00 в 0:10 одним движением: таймеру нужен отсчёт по секундам.
      s.updateClip(c.id, { counter: { ...c.counter, mode: isTransitionCounter(c.counter) ? 'plain' : c.counter.mode, format: 'time', tenths: false }, duration: Math.max(c.duration, seconds + 0.5), props: { ...c.props, count: { v: 0, keys } } })
      writePropAtFrame(c.id, 'count', c.animIn, from)
      writePropAtFrame(c.id, 'count', c.animIn + Math.round(seconds * fps), to)
      useEditor.setState(x => ({ clips: growParents(x.clips, c.id, fps) }))
      syncCounterText(c.id)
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
  })
}

/** Текст пишется целиком: «1 000 подписчиков» — «До» 1000 и « подписчиков» после числа. */
export function setCounterText(id: string, text: string) {
  batchHistory(() => {
    const fps = useEditor.getState().project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || !c.counter || effectiveLocked(useEditor.getState().clips, c)) continue
      const { value, ...patch } = parseCounterText(text, c.counter)
      setCounterSettings(c.id, patch)
      if (value !== undefined && value !== counterRange(c, fps).to) setCounterRange(c.id, { to: value })
      syncCounterText(c.id)
    }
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
      s.updateClip(c.id, { duration, props: { ...c.props, count: { ...c.props.count, keys } } } as Partial<TextClip>)
      if (patch.from !== undefined || old.length < 2) writePropAtFrame(c.id, 'count', keys[0].f, r.from)
      if (patch.to !== undefined || old.length < 2) writePropAtFrame(c.id, 'count', keys.at(-1)!.f, r.to)
      useEditor.setState(x => ({ clips: growParents(x.clips, c.id, fps) }))
      syncCounterText(c.id)
    }
  })
}
