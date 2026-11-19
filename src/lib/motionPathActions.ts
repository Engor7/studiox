/// Движение слоя: привязка к линии и перевод нарисованного контура в обычные ключи позиции.
import { notify, useEditor } from '../store/editor'
import { newKeyId, segmentLength } from './anim'
import { fromFlat, toFlat } from './bezier'
import { batchHistory } from './history'
import { setLink } from './groups'
import { endLineTool } from './lineDraw'
import { playback } from './playback'
import { selectedClips } from './selection'
import { patchSelectedClips } from './selectionActions'
import { applyDir, applyMat4, canLink, canTransform, invMat4, parentMat4 } from './transform'
import { effectiveLocked } from './tree'
import type { Clip, Key, Vec3 } from './types'

export const followDefaults = { onLine: false, orient: false, end: false, spacing: 'path' as const, order: 0 }

export function patchFollow(id: string, patch: Partial<NonNullable<Clip['followPath']>>) {
  batchHistory(() => patchSelectedClips(id, c => canTransform(c) ? { followPath: { ...followDefaults, ...c.followPath, ...patch } } : null))
}

export function motionTargets(clips: Clip[], ids: string[]) {
  const picked = clips.filter(c => ids.includes(c.id) && canTransform(c) && !effectiveLocked(clips, c))
  return picked.length ? clips.filter(c => c.kind === 'line' && picked.every(p => canLink(clips, p, c))) : []
}

export function bindMotionLine(id: string, target: string | null) {
  const s = useEditor.getState(), picked = selectedClips(id).filter(canTransform), ids = picked.map(c => c.id), fps = s.project.fps || 30
  if (target && !motionTargets(s.clips, ids).some(c => c.id === target)) return
  batchHistory(() => {
    if (!target) { setLink(ids, null); return }
    for (let order = 0; order < picked.length; order++) {
      const c = picked[order]
      const keys = [0, 1].map((v, i) => ({ id: newKeyId(), f: c.animIn + (i ? Math.max(1, Math.round(c.duration * fps) - 1) : 0), v, ease: { kind: 'linear' as const } }))
      s.updateClip(c.id, { link: target, followPath: { ...followDefaults, ...c.followPath, onLine: true, end: false, order },
        props: { ...c.props, position: { v: [0, 0, 0], keys: [] }, pathProgress: { v: 0, keys } } })
    }
  })
  useEditor.setState({ motionPathTool: null })
}

export function startMotionPath(id: string, mode: 'pen' | 'free' | 'pick') {
  const s = useEditor.getState(), c = s.clips.find(c => c.id === id)
  if (!c || !canTransform(c) || effectiveLocked(s.clips, c)) return
  endLineTool()
  if (s.playing) playback.pause()
  useEditor.setState({ motionPathTool: { clipId: id, mode, path: { points: [], closed: false } }, lineEdit: null, textCurveTool: null, fxEdit: null, maskSel: null, paintEdit: null })
}

export function setMotionDraft(flat: number[], closed = false) {
  const tool = useEditor.getState().motionPathTool
  if (tool) useEditor.setState({ motionPathTool: { ...tool, path: fromFlat(flat, closed) } })
}

export function appendMotionPoint(x: number, y: number) {
  const tool = useEditor.getState().motionPathTool
  if (tool) setMotionDraft([...toFlat(tool.path), x, y, 0, 0, 0, 0])
}

export function finishMotionPath(path = useEditor.getState().motionPathTool?.path) {
  const s = useEditor.getState(), tool = s.motionPathTool, c = s.clips.find(c => c.id === tool?.clipId)
  if (!tool || !c || !path || path.points.length < 2) { useEditor.setState({ motionPathTool: null }); return }
  const fps = s.project.fps || 30, frames = Math.max(1, Math.round(c.duration * fps) - 1)
  const points = path.closed ? [...path.points, path.points[0]] : path.points
  const keys: Key<Vec3>[] = points.map(p => ({ id: newKeyId(), f: 0, v: [p.p[0] + s.project.width / 2, p.p[1] + s.project.height / 2, 0], ease: { kind: 'linear' }, path: { in: [...p.i, 0], out: [...p.o, 0] } }))
  const lengths = keys.slice(1).map((k, i) => segmentLength(keys[i], k, 3)), total = lengths.reduce((a, b) => a + b, 0)
  if (total < 1e-6 || keys.length > frames + 1) {
    useEditor.setState({ motionPathTool: null })
    if (keys.length > frames + 1) notify('Слой слишком короткий для этого пути — увеличь длительность')
    return
  }
  let distance = 0
  const parentClip = { ...c, followPath: c.followPath ? { ...c.followPath, onLine: false } : null }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (i) distance += lengths[i - 1]
    key.f = c.animIn + Math.max(i, Math.min(frames - (keys.length - 1 - i), Math.round(distance / total * frames)))
    const time = c.start + (key.f - c.animIn) / fps
    const inv = invMat4(parentMat4(s.clips, parentClip, time, fps, s.project))
    if (inv) {
      key.v = applyMat4(inv, ...key.v)
      key.path = { in: applyDir(inv, ...key.path!.in), out: applyDir(inv, ...key.path!.out) }
    }
    if (i === 0 || i === keys.length - 2) key.ease = { kind: 'bezier', x1: 1 / 3, y1: i === 0 ? 0 : 1 / 3, x2: 2 / 3, y2: i === keys.length - 2 ? 1 : 2 / 3, smooth: true }
  }
  batchHistory(() => s.updateClip(c.id, { followPath: parentClip.followPath, props: { ...c.props, position: { v: keys[0].v, keys } } }))
  useEditor.setState({ motionPathTool: null, rowView: { ...s.rowView, [c.track]: { mode: 'list', paths: ['position'] } } })
  playback.seek(c.start)
}

useEditor.subscribe((s, prev) => {
  const t = s.motionPathTool
  if (t && (s.playing || !s.selection.includes(t.clipId) || !s.clips.some(c => c.id === t.clipId) || s.lineTool && s.lineTool !== prev.lineTool || s.textCurveTool && s.textCurveTool !== prev.textCurveTool)) useEditor.setState({ motionPathTool: null })
})
