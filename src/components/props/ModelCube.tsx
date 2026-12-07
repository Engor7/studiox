/// Цельная векторная проекция куба: один силуэт закрывает стыки, прозрачность относится ко всему объёму.
import { useId, useLayoutEffect, useRef } from 'react'
import { ANIM_NEUTRAL, type AnimFrom } from '../../lib/enterExit'
import { rotation3 } from '../../lib/transform'

type Pose = Pick<Required<AnimFrom>, 'x' | 'y' | 'z' | 'rotate' | 'rotateX' | 'rotateY' | 'scale' | 'scaleX' | 'scaleY' | 'opacity'>
type Point = { x: number; y: number; z: number }
const FACES = [[4, 5, 7, 6], [1, 0, 2, 3], [5, 1, 3, 7], [0, 4, 6, 2], [0, 1, 5, 4], [6, 7, 3, 2]]
const SHADE = [85, 55, 62, 70, 100, 45]
const fill = (shade: number) => `color-mix(in srgb, currentColor ${shade}%, var(--color-panel))`
const turn = (p: Point, m: number[]): Point => ({ x: m[0] * p.x + m[3] * p.y + m[6] * p.z, y: m[1] * p.x + m[4] * p.y + m[7] * p.z, z: m[2] * p.x + m[5] * p.y + m[8] * p.z })

export function drawModelCube(svg: SVGSVGElement, v: Pose) {
  const { width, height } = svg.viewBox.baseVal, size = Number(svg.dataset.modelSize), camera = 140
  const base = rotation3(-22, -32, 0), rotation = rotation3(v.rotateX, v.rotateY, v.rotate), vertices: Point[] = []
  const depth = v.scale * Math.sqrt(v.scaleX * v.scaleY)
  for (const z of [-1, 1]) for (const y of [-1, 1]) for (const x of [-1, 1]) {
    const b = turn({ x: x * size / 2, y: y * size / 2, z: z * size / 2 }, base)
    const p = turn({ x: b.x * v.scale * v.scaleX, y: b.y * v.scale * v.scaleY, z: b.z * depth }, rotation)
    vertices.push({ x: p.x + v.x * 110, y: p.y + v.y * 100, z: p.z - v.z * 70 })
  }
  const points = vertices.map(p => { const k = camera / Math.max(1, camera - p.z); return { x: width / 2 + p.x * k, y: height / 2 + p.y * k } })
  const cross = (o: typeof points[number], a: typeof o, b: typeof o) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y), lo: typeof points = [], hi: typeof points = []
  for (const p of sorted) { while (lo.length > 1 && cross(lo.at(-2)!, lo.at(-1)!, p) <= 0) lo.pop(); lo.push(p) }
  for (const p of [...sorted].reverse()) { while (hi.length > 1 && cross(hi.at(-2)!, hi.at(-1)!, p) <= 0) hi.pop(); hi.push(p) }
  const coords = (list: typeof points) => list.map(p => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ')
  const outline = coords([...lo.slice(0, -1), ...hi.slice(0, -1)])
  svg.querySelectorAll('[data-model-outline]').forEach(p => p.setAttribute('points', outline))
  svg.querySelector('[data-model-solid]')!.setAttribute('opacity', String(v.opacity))
  const faces = svg.querySelectorAll<SVGPolygonElement>('[data-anim-model-face]')
  for (const [i, indices] of FACES.entries()) {
    const face = faces[i], polygon = indices.map(j => points[j])
    // У выпуклого объёма видны только грани, обращённые к зрителю; глубина и все повороты уже в проекции.
    face.style.display = cross(polygon[0], polygon[1], polygon[2]) > 0 ? '' : 'none'
    face.setAttribute('points', coords(polygon))
  }
}

export function ModelCube({ large }: { large?: boolean }) {
  const ref = useRef<SVGSVGElement>(null), id = useId()
  useLayoutEffect(() => { if (ref.current) drawModelCube(ref.current, ANIM_NEUTRAL) }, [])
  return <svg ref={ref} data-model-size={large ? 25 : 19} width={large ? 104 : 72} height={large ? 62 : 40} viewBox={large ? '0 0 104 62' : '0 0 72 40'} aria-hidden="true">
    <defs><clipPath id={id}><polygon data-model-outline /></clipPath></defs>
    <g data-model-solid>
      <polygon data-model-outline data-model-silhouette strokeWidth={0.75} strokeLinejoin="round" style={{ fill: fill(45), stroke: fill(45) }} />
      {/* Общая подложка и перекрывающиеся штрихи того же цвета закрывают сглаживание внутренних рёбер. */}
      <g clipPath={`url(#${id})`} strokeWidth={0.75} strokeLinejoin="round">
        {SHADE.map((shade, i) => <polygon key={i} data-anim-model-face style={{ fill: fill(shade), stroke: fill(shade) }} />)}
      </g>
    </g>
  </svg>
}
