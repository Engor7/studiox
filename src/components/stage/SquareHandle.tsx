/// Рамка выделения и ручки слоёв, групп и каруселей используют акцент текущей темы.
/// Квадрат — размер, круг — число формы (радиус, наклон, высота витка), ромб — зазор и волна. Зона захвата шире видимого.
import type { ReactNode, SVGProps } from 'react'

export const FRAME_COLOR = 'var(--color-accent)'
export const FRAME_STYLE = { stroke: FRAME_COLOR, strokeWidth: 1 } as const
const HANDLE_STYLE = {
  fill: 'white', stroke: FRAME_COLOR, strokeWidth: 1,
  className: 'group-hover/handle:fill-accent group-hover/handle:stroke-white',
} as const

export function HandleMark({ shape = 'square', size = 8 }: { shape?: 'square' | 'circle' | 'diamond'; size?: number }) {
  const r = size / 2
  if (shape === 'circle') return <circle r={r} {...HANDLE_STYLE} />
  if (shape === 'diamond') return <path d={`M0 ${-r - 1}L${r + 1} 0L0 ${r + 1}L${-r - 1} 0Z`} {...HANDLE_STYLE} strokeLinejoin="miter" />
  return <rect x={-r} y={-r} width={size} height={size} {...HANDLE_STYLE} shapeRendering="crispEdges" />
}

export function SquareHandle({ x, y, size = 8, children, ...rest }: { x: number; y: number; size?: number; children?: ReactNode } & SVGProps<SVGGElement>) {
  return <g className="group/handle" pointerEvents="all" {...rest}>
    <rect x={x - 7} y={y - 7} width={14} height={14} fill="transparent" />
    <g transform={`translate(${x} ${y})`}><HandleMark size={size} /></g>
    {children}
  </g>
}

/** Подпись у ручки во время наведения и тяги — одна на все рамки */
export function HandleLabel({ text }: { text: string }) {
  return <g pointerEvents="none" transform="translate(12 -28)">
    <rect width={text.length * 6.3 + 16} height={22} fill="#14161e" fillOpacity={0.95} stroke="white" strokeOpacity={0.08} />
    <text x={8} y={15} fill="white" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</text>
  </g>
}

/** Курсор уголка: по его направлению от центра рамки. */
export function cornerCursor(cx: number, cy: number, x: number, y: number) {
  const a = ((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 360) % 180
  if (a < 22.5 || a >= 157.5) return 'ew-resize'
  if (a < 67.5) return 'nwse-resize'
  if (a < 112.5) return 'ns-resize'
  return 'nesw-resize'
}
