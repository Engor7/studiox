/// Текст на линии в пространстве: растр — ровная строка, каждая буква — своя клетка растра, поставленная на кривую целиком.
/// Буква не растягивается и не гнётся, как у плоского текста по линии; расстояния, концы и проезд — из той же раскладки.
import { curvePoint } from '../lib/line3d'
import type { DeepCurve } from '../lib/textCurve'
import type { Clip, TextClip, Vec3 } from '../lib/types'
import type { SpaceItem } from './Space'
import { textPathGeometry } from './text'

type Rect = { x0: number; y0: number; x1: number; y1: number }

/**
 * Сетка букв в долях квада растра (quad) и точки чернил букв в координатах слоя — по ним рамка выделения.
 * Клетки делят строку по краям ширины букв, строки — посередине между строками: каждый пиксель растра в одной клетке.
 */
export function deepTextMesh(c: TextClip, t: number, fps: number, clips: Clip[], size: { width: number; height: number }, deep: DeepCurve, quad: Rect, ink: Rect) {
  const g = textPathGeometry({ ...c, pathReverse: false }, t, fps, clips, size)
  const sx = quad.x1 - quad.x0, sy = quad.y1 - quad.y0
  const flip = c.pathReverse ? -1 : 1
  const rows = [...new Set(g.points.map(q => q.lineIndex))].sort((a, b) => a - b)
  const rowY = new Map(rows.map(i => [i, g.points.find(q => q.lineIndex === i)!.y]))
  const band = (i: number): [number, number] => {
    const k = rows.indexOf(i), y = rowY.get(i)!
    return [k > 0 ? (rowY.get(rows[k - 1])! + y) / 2 : quad.y0, k < rows.length - 1 ? (rowY.get(rows[k + 1])! + y) / 2 : quad.y1]
  }
  const uv: number[] = [], place: number[] = [], normal: number[] = [], alpha: number[] = [], index: number[] = [], inkPts: Vec3[] = []
  for (const row of rows) {
    const line = g.points.filter(q => q.lineIndex === row).sort((a, b) => a.x - b.x)
    const [ya, yb] = band(row)
    line.forEach((q, k) => {
      if (q.opacity <= 0) return
      // Граница — между краями ширины соседних букв, а не посередине между центрами: широкая буква рядом с узкой целиком в своей клетке
      const edge = (a: typeof q, b: typeof q) => (a.x + a.advance / 2 + b.x - b.advance / 2) / 2
      const xa = k ? edge(line[k - 1], q) : quad.x0, xb = k < line.length - 1 ? edge(q, line[k + 1]) : quad.x1
      const f = curvePoint(deep.curve, deep.frames, q.distance)
      const T = f.t.map(v => v * flip) as Vec3, D = f.down.map(v => v * flip) as Vec3
      // Как у плоского текста «Наоборот»: отступ от линии на своей стороне, буква повёрнута на 180° вокруг своей точки
      const at = (X: number, Y: number): Vec3 => [0, 1, 2].map(i => f.p[i] + f.down[i] * q.n + T[i] * (X - q.x) + D[i] * (Y - q.n)) as Vec3
      // Лицо буквы смотрит туда же, куда плоская буква: против X × Y растра
      const n: Vec3 = [-(T[1] * D[2] - T[2] * D[1]), -(T[2] * D[0] - T[0] * D[2]), -(T[0] * D[1] - T[1] * D[0])]
      const base = alpha.length
      for (const [X, Y] of [[xa, ya], [xb, ya], [xa, yb], [xb, yb]]) {
        const P = at(X, Y)
        uv.push((X - quad.x0) / sx, (Y - quad.y0) / sy)
        place.push((P[0] - quad.x0) / sx, (P[1] - quad.y0) / sy, P[2])
        normal.push(...n)
        alpha.push(q.opacity)
      }
      index.push(base, base + 2, base + 1, base + 2, base + 3, base + 1)
      const half = Math.max(q.margin, q.advance / 2)
      for (const X of [q.x - half, q.x + half]) for (const Y of [ink.y0, ink.y1]) inkPts.push(at(X, Y))
    })
  }
  const curve: NonNullable<SpaceItem['curve']> = { key: `${deep.key}|${g.points.map(q => `${q.distance}:${q.opacity}`).join(',')}|${sx}|${sy}|${quad.x0}|${quad.y0}`,
    uv: Float32Array.from(uv), place: Float32Array.from(place), normal: Float32Array.from(normal), alpha: Float32Array.from(alpha), index: Uint32Array.from(index) }
  return { curve, ink: inkPts }
}
