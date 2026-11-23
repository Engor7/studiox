/// Составной клип — как «Создать составной клип» в CapCut и «Вложить» в Premiere: выделенные части одной дорожки
/// становятся одним блоком. Внутри — та же папка: части с вырезами между ними сохраняются, «Разъединить» — обратно.
import { notify, useEditor } from '../store/editor'
import { canJoin, joinPair } from './cuts'
import { groupSelection } from './groups'
import { batchHistory } from './history'
import { hasSource } from './project'
import { effectiveLocked } from './tree'
import type { Clip, GroupClip, SourceClip } from './types'

const st = () => useEditor.getState()

export const isCompound = (c: Clip | undefined | null): c is GroupClip => c?.kind === 'group' && !!c.compound

/** Части составного клипа по времени (только звук и видео — их кадры и волна рисуются на блоке). */
export function compoundParts(clips: Clip[], g: GroupClip): SourceClip[] {
  return clips.filter((c): c is SourceClip => c.parent === g.id && hasSource(c)).sort((a, b) => a.start - b.start)
}

/**
 * ⌘J по нескольким выделенным: соседние части, у которых исходник идёт без разрыва, склеиваются обратно;
 * если остались части с вырезами между ними — они становятся составным клипом. Один шаг отмены.
 * Возвращает id итогового клипа или null с объяснением во всплывашке.
 */
export function combineClips(ids: string[]): string | null {
  const clips = st().clips
  const list = clips.filter((c) => ids.includes(c.id) && c.kind !== 'null' && !effectiveLocked(clips, c)).sort((a, b) => a.start - b.start)
  if (list.length < 2) return null
  if (new Set(list.map((c) => c.track)).size > 1 || new Set(list.map((c) => c.parent)).size > 1) {
    notify('Соединить можно части одной дорожки')
    return null
  }
  let out: string | null = null
  batchHistory(() => {
    // Сначала — обратно в целое то, что просто разрезали
    const left: Clip[] = []
    for (const c of list) {
      const prev = left[left.length - 1]
      const cur = st().clips.find((x) => x.id === c.id)
      const p = prev && st().clips.find((x) => x.id === prev.id)
      if (p && cur && canJoin(p, cur) && joinPair(p.id, cur.id)) left[left.length - 1] = st().clips.find((x) => x.id === p.id)!
      else if (cur) left.push(cur)
    }
    if (left.length === 1) {
      out = left[0].id
      st().setSelection([out])
      return
    }
    st().setSelection(left.map((c) => c.id))
    const id = groupSelection()
    if (!id) return
    const first = left[0]
    const kind = left.every((c) => c.kind === 'audio') ? 'audio' : left.some((c) => c.kind === 'video') ? 'video' : null
    useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === id && c.kind === 'group' ? { ...c, name: first.name, color: first.color, compound: kind } : c)) }))
    out = id
  })
  return out
}
