/// Готовые карусели используют обычные свойства раскладки и эффектов; применение — один шаг отмены.
import { useEditor } from '../store/editor'
import { effectDef } from '../render/effects'
import { clipFrames, lfAt, newKeyId, numAt, vecAt } from './anim'
import { addEffect, removeEffect } from './effects'
import { batchHistory } from './history'
import { writeProp } from './keys'
import { layoutRows, layoutValues } from './layout'
import { setLayout } from './layoutActions'
import { fxPath } from './props'
import { effectiveLocked } from './tree'
import { worldMat4 } from './transform'
import type { Clip, GroupClip, GroupLayout, LayoutKind, Value } from './types'

export interface LayoutPreset {
  id: string
  name: string
  icon: string
  kind: LayoutKind
  fields: Partial<GroupLayout>
  values: Record<string, Value>
  group?: Record<string, Value>
  dof?: Record<string, number>
  keys?: 'build' | 'lumen'
}

export const LAYOUT_PRESETS: LayoutPreset[] = [
  { id: 'reel', name: 'Лента', icon: 'reel', kind: 'row', fields: { loop: true, ribbon: true }, values: { gap: 0, wave: 180, waveLen: 2100, waveBySpeed: 1.5, speed: 0.4, edgeSmear: 260, edgeFringe: 0.5, edgeFlare: 0.4, edgeZone: 0.55 } },
  { id: 'spiral', name: 'Спираль', icon: 'spiral', kind: 'helix', fields: { orient: 'radial', ribbon: true }, values: { radius: 620, step: 36, pitch: 70, speed: 0.5, edgeFade: 0.7, edgeSmear: 200, edgeFringe: 0.6, edgeFlare: 0.6 } },
  { id: 'orbit', name: 'Орбита', icon: 'orbit', kind: 'circle', fields: { stepped: true }, values: { radius: 430, hold: 0.7, bounce: 0.35, speed: 0.8, focusScale: 1.25 } },
  { id: 'deck', name: 'Колода из трёх', icon: 'deck', kind: 'row', fields: { loop: true, stepped: true }, values: { visible: 3, tilt: 48, focusScale: 1.15, edgeScale: 0.2, hold: 0.65, speed: 0.6 } },
  { id: 'tunnel', name: 'Туннель', icon: 'tunnel', kind: 'tunnel', fields: { orient: 'radial' }, values: { radius: 520, perRing: 6, depthStep: 420, twist: 18, speed: 1.2, edgeFade: 0.5 } },
  { id: 'glassExit', name: 'Косой конвейер', icon: 'glassExit', kind: 'row', fields: { loop: true, stepped: true }, values: { hold: 0.55, bounce: 0.15, speed: 0.7, edgeSmear: 420, edgeFringe: 0.8, edgeFlare: 0.7, edgeAngle: 0, edgeZone: 0.35 }, group: { rotation: [0, 0, -18] } },
  { id: 'ring', name: 'Кольцо 3D', icon: 'ring', kind: 'ring', fields: { orient: 'radial' }, values: { radius: 700, speed: 0.35 }, dof: { amount: 14, dim: 0.3 } },
  { id: 'ringRibbon', name: 'Цилиндр', icon: 'ringRibbon', kind: 'ring', fields: { orient: 'radial', ribbon: true }, values: { gap: 0, speed: 0.25 } },
  { id: 'stack', name: 'Колода', icon: 'stack', kind: 'stack', fields: { stepped: true }, values: { offset: [10, -10, 0], chaos: 0.45, hold: 0.7, throw: 420, speed: 0.7 } },
  { id: 'stackFan', name: 'Веер', icon: 'stackFan', kind: 'stack', fields: { stepped: true }, values: { fan: 9, offset: [0, 0, 0], shrink: 0, speed: 0.7 } },
  { id: 'sphere', name: 'Сфера', icon: 'sphere', kind: 'sphere', fields: { orient: 'radial' }, values: { radius: 520, speed: 0.3 }, dof: { amount: 14, dim: 0.3 } },
  { id: 'screen', name: 'Изогнутый экран', icon: 'screen', kind: 'screen', fields: { orient: 'radial', ribbon: true }, values: { cols: 5, curve: -0.6, gap: 12, gapY: 12 } },
  { id: 'wall', name: 'Стена', icon: 'wall', kind: 'grid', fields: {}, values: { cols: 4, gap: 16, gapY: 16, stagger: 0.7 }, keys: 'build' },
  { id: 'vortex', name: 'Воронка', icon: 'vortex', kind: 'spiral', fields: {}, values: { turns: 2.5, inner: 0.05, shrink: 0.8, depthStep: 160, speed: 0.6 } },
  { id: 'column', name: 'Световые карточки', icon: 'column', kind: 'column', fields: { loop: true, stepped: true }, values: { visible: 2, hold: 0.7, bounce: 0.5, speed: 0.7 }, keys: 'lumen' },
]

const st = () => useEditor.getState()
const ownEffect = (data: unknown, groupId: string) => !!data && typeof data === 'object' && 'layoutPreset' in data && data.layoutPreset === groupId

function presetValues(p: LayoutPreset, group: GroupClip) {
  const s = st(), [w, h] = vecAt(group, 'lay.cell', s.time, s.project.fps), unit = w / 300
  const frameW = s.project.width * 0.9, frameH = s.project.height * 0.9
  const radius = Math.max(1, Math.min((frameW - w * 1.3) / 2, (frameH - h * 1.3) / 2))
  const values = { ...p.values }
  for (const key of ['radius', 'pitch', 'wave', 'waveLen', 'edgeSmear', 'throw', 'depthStep', 'gap', 'gapY']) {
    if (typeof values[key] === 'number') values[key] *= unit
  }
  if (p.kind === 'row') values.visible ??= Math.max(1, Math.min(7, frameW / Math.max(1, w)))
  if (['circle', 'helix', 'sphere', 'tunnel', 'spiral'].includes(p.kind)) values.radius = Math.min((values.radius as number | undefined) ?? 430 * unit, radius)
  if (p.kind === 'ring') values.radius = p.fields.ribbon ? w * Math.max(1, layoutRows(s.clips, group).length) / (2 * Math.PI) : Math.min(700 * unit, frameW * 0.4, frameH * 0.4)
  if (p.kind === 'grid' || p.kind === 'screen') {
    const gap = values.gap as number
    values.cols = Math.max(1, Math.min(values.cols as number, Math.floor((frameW + gap) / (w + gap))))
    if (p.kind === 'screen') values.radius = Math.max(frameW, w * (values.cols as number))
  }
  if (p.kind === 'stack') {
    values.offset = (values.offset as number[]).map(v => v * unit)
    values.throw = Math.min((values.throw as number | undefined) ?? 360 * unit, Math.max(0, (frameW - w) / 2))
  }
  return values
}

function replaceKeys(id: string, path: string, list: [number, Value][]) {
  const c = st().clips.find(c => c.id === id)!
  const keys = [...new Map(list.map(([f, v]) => [Math.round(f), v])).entries()].sort((a, b) => a[0] - b[0])
    .map(([f, v]) => ({ id: newKeyId(), f, v, ease: { kind: 'linear' as const } }))
  st().updateClip(id, { props: { ...c.props, [path]: { v: list[0][1], keys } } })
}

function presetEffect(c: Clip, type: string, values: Record<string, number>, groupId: string) {
  const old = c.effects.find(e => e.type === type), id = old?.id ?? addEffect(c.id, type)
  if (!id) return null
  const current = st().clips.find(q => q.id === c.id)!, props = { ...current.props }
  for (const param of effectDef(type)?.params ?? []) props[fxPath(type, id, param.key)] = { v: param.def, keys: [] }
  st().updateClip(c.id, { fxOn: true, props, effects: current.effects.map(e => e.id === id ? { ...e, enabled: true, ...(!old ? { data: { layoutPreset: groupId } } : {}) } : e) })
  for (const [key, value] of Object.entries(values)) writeProp(c.id, fxPath(type, id, key), value)
  return id
}

function lightKeys(group: GroupClip, speed: number, hold: number) {
  const s = st(), rows = layoutRows(s.clips, group), fps = s.project.fps
  for (const [index, row] of rows.entries()) for (const child of row.clips) {
    if (child.parent !== group.id || child.link || effectiveLocked(s.clips, child)) continue
    const id = presetEffect(child, 'lumen', {}, group.id)
    if (!id) continue
    const list: [number, Value][] = []
    const firstStep = Math.floor((child.start - group.start) * speed) - 1
    const lastStep = Math.ceil((child.start + child.duration - group.start) * speed)
    for (let step = firstStep; step <= lastStep; step++) {
      if (((step % rows.length) + rows.length) % rows.length !== index) continue
      for (const [phase, value] of [[hold, 0], [(hold + 1) / 2, 0.9], [1, 0]]) {
        list.push([lfAt(child, group.start + (step + phase) / speed, fps), value])
      }
    }
    replaceKeys(child.id, fxPath('lumen', id, 'amount'), list.length ? list : [[child.animIn, 0]])
  }
}

export function applyLayoutPreset(groupId: string, id: string) {
  const s = st(), original = s.clips.find(c => c.id === groupId), p = LAYOUT_PRESETS.find(p => p.id === id)
  if (!p || original?.kind !== 'group' || original.subtitles || effectiveLocked(s.clips, original)) return false
  batchHistory(() => {
    // Удаляются только эффекты, добавленные этой библиотекой: пользовательский стек сохраняется.
    for (const c of s.clips) if (c.id === groupId || c.parent === groupId) {
      if (effectiveLocked(s.clips, c)) continue
      for (const e of c.effects) if (ownEffect(e.data, groupId)) removeEffect(c.id, e.id)
    }
    const oldRadius = original.layout && ['ring', 'helix'].includes(original.layout.kind) ? numAt(original, 'lay.radius', s.time, s.project.fps) : 0
    setLayout(groupId, p.kind)
    let group = st().clips.find(c => c.id === groupId) as GroupClip
    const cell = Object.fromEntries(Object.entries(group.props).filter(([path]) => path === 'lay.cell' || path.startsWith('lay.cell@')))
    const props = Object.fromEntries(Object.entries(group.props).filter(([path]) => !path.startsWith('lay.')))
    st().updateClip(groupId, { layout: { kind: p.kind, orient: 'none', loop: false, stepped: false, ribbon: false, fitCell: group.layout?.fitCell ?? null, ...p.fields }, props: { ...props, ...layoutValues(p.kind, s.project), ...cell } })
    group = st().clips.find(c => c.id === groupId) as GroupClip
    const values = presetValues(p, group)
    if (values.speed) values.shift = ((values.shift as number | undefined) ?? 0) - (values.speed as number) * group.start
    // Часть значений скрыта у конкретной формы, но всё равно участвует в общем расчёте места.
    const currentProps = { ...group.props }
    for (const [key, v] of Object.entries(values)) currentProps[`lay.${key}`] ??= { v, keys: [] }
    st().updateClip(groupId, { props: currentProps })
    for (const [key, v] of Object.entries(values)) writeProp(groupId, `lay.${key}`, v)
    const position = vecAt(original, 'position', s.time, s.project.fps)
    const radius = ['ring', 'helix'].includes(p.kind) ? values.radius as number : 0
    writeProp(groupId, 'position', [position[0], position[1], position[2] - oldRadius + radius])
    const rotation = vecAt(original, 'rotation', s.time, s.project.fps)
    writeProp(groupId, 'rotation', [rotation[0], rotation[1], 0])
    for (const [path, value] of Object.entries(p.group ?? {})) writeProp(groupId, path, value)
    group = st().clips.find(c => c.id === groupId) as GroupClip
    if (p.dof) {
      const matrix = worldMat4(st().clips, group, s.time, s.project.fps, s.project)
      presetEffect(group, 'dof', { ...p.dof, focus: matrix[14] - matrix[10] * (values.radius as number), range: 100 * (vecAt(group, 'lay.cell', s.time, s.project.fps)[0] / 300) }, groupId)
    }
    if (p.keys === 'build') replaceKeys(groupId, 'lay.build', [[group.animIn, 0], [group.animIn + Math.min(s.project.fps, clipFrames(group, s.project.fps) - 1), 1]])
    if (p.keys === 'lumen') lightKeys(group, values.speed as number, values.hold as number)
  })
  return true
}
