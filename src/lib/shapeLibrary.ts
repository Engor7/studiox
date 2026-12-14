/// Добавление из библиотеки: документ получает сам контур, локальные списки — только его id.
import { notify, useEditor } from '../store/editor'
import { checkpoint } from './history'
import { loadShapes, shapeSvgUrl, SHAPE_CATEGORIES, type ShapeEntry } from './library'
import { newShapeClip } from './project'
import { frameStart } from './timecode'
import type { ShapeGeom, Vec3 } from './types'

export const SHAPE_DRAG = 'application/x-studiox-shape'
export const QUICK_SHAPES = ['rect', 'ellipse', 'star'] as const
export type QuickShape = typeof QUICK_SHAPES[number]
export const QUICK_NAMES: Record<QuickShape, string> = { rect: 'Прямоугольник', ellipse: 'Круг', star: 'Звезда' }

export const STAR_GEOM: Extract<ShapeGeom, { kind: 'path' }> = { kind: 'path', id: 'star', vb: [-100, -100, 200, 200], d: Array.from({ length: 10 }, (_, i) => {
  const a = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? 42 : 100
  return `${i ? 'L' : 'M'}${Math.cos(a) * r} ${Math.sin(a) * r}`
}).join(' ') + ' Z' }

export const SHAPE_COLORS = ['#ff648b', '#ffad54', '#efd35a', '#68d49a', '#52cbd0', '#729dff', '#ae8cff', '#df86ce']

export function shapeColor(id: string) {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return SHAPE_COLORS[hash % SHAPE_COLORS.length]
}

export function shapeNames(entries: ShapeEntry[]) {
  const count: Record<string, number> = {}
  return new Map(entries.map((e) => {
    count[e.cat] = (count[e.cat] ?? 0) + 1
    return [e.id, `${SHAPE_CATEGORIES[e.cat]} ${count[e.cat]}`]
  }))
}

export async function loadShapeGeom(entry: ShapeEntry): Promise<Extract<ShapeGeom, { kind: 'path' }>> {
  const res = await fetch(shapeSvgUrl(entry))
  if (!res.ok || !res.headers.get('content-type')?.includes('svg')) throw new Error('Не удалось загрузить фигуру')
  const svg = new DOMParser().parseFromString(await res.text(), 'image/svg+xml')
  const d = svg.querySelector('path')?.getAttribute('d')
  const vb = svg.documentElement.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (!d || !vb || vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0) throw new Error('Неверный контур фигуры')
  return { kind: 'path', id: entry.id, d, vb: vb as [number, number, number, number] }
}

/** Общий для панели и MCP контур с исходными пропорциями. */
export async function libraryShape(id: string, project: { width: number; height: number }) {
  const quick = QUICK_SHAPES.includes(id as QuickShape)
  const entries = quick ? [] : await loadShapes()
  const entry = entries.find((e) => e.id === id)
  if (!quick && !entry) throw new Error('Фигура не найдена')
  const geom: ShapeGeom = id === 'rect' ? { kind: 'rect' } : id === 'ellipse' ? { kind: 'ellipse' } : id === 'star' ? STAR_GEOM : await loadShapeGeom(entry!)
  const m = Math.min(project.width, project.height) * 0.5
  const ratio = geom.kind === 'path' ? geom.vb[2] / geom.vb[3] : 1
  const size: Vec3 = [m * Math.min(1, ratio), m * Math.min(1, 1 / ratio), 0]
  const name = quick ? QUICK_NAMES[id as QuickShape] : shapeNames(entries).get(id)!
  return { geom, size, name }
}

export async function addLibraryShape(id: string, position?: Vec3) {
  // Момент и проект фиксируются до запроса: медленная загрузка не сдвигает вставку вслед за плейхедом.
  const s = useEditor.getState(), project = s.project, session = s.session
  const time = frameStart(s.time, project.fps || 30)
  try {
    const { geom, size, name } = await libraryShape(id, project)
    if (useEditor.getState().session !== session) return
    const current = useEditor.getState()
    const color = SHAPE_COLORS[current.clips.filter((c) => c.kind === 'shape').length % SHAPE_COLORS.length]
    const fill = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    const c = newShapeClip(project, time, { geom, name }, { ...(id === 'rect' ? {} : { size }), ...(position ? { position } : {}), ...(s.shapeInsertColors ? { fill: [...fill, 1] as [number, number, number, number] } : {}) })
    checkpoint()
    useEditor.getState().addClip(c)
    checkpoint()
    useEditor.setState((s) => ({ shapeRecent: [id, ...s.shapeRecent.filter((v) => v !== id)].slice(0, 30) }))
  } catch (err) { notify(err instanceof Error ? err.message : 'Не удалось добавить фигуру') }
}
