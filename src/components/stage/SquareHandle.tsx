/// Ручки рамки выделения — один вид у слоёв, групп и каруселей: светло-серые (#DBDBDB), едва заметная обводка и мягкая тень, без скругления.
/// Линия рамки серее ручек (#B4B4B4) с мягкой тёмной тенью: видна и на светлой картинке, и на тёмной.
/// Квадрат — размер, круг — число формы (радиус, наклон, высота витка), ромб — зазор и волна. Зона захвата шире видимого.
import type { ReactNode, SVGProps } from 'react'

const HALO = { filter: 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.55))' }
/** Цвет линии рамки: серый, темнее ручек, чтобы ручки читались поверх неё */
export const FRAME_COLOR = '#b4b4b4'
/** Цвет ручек: чуть темнее белого, светлее линии */
const HANDLE_COLOR = '#dbdbdb'
/** У ручек обводка и тень мягче, чем у линии: без чёткого тёмного контура */
const HANDLE_HALO = { filter: 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.3))' }
export const HANDLE_STYLE = { fill: HANDLE_COLOR, stroke: 'rgba(24, 26, 34, 0.22)', strokeWidth: 1, style: HANDLE_HALO } as const
/** Рамка выделения и контур карусели */
export const FRAME_STYLE = { stroke: FRAME_COLOR, strokeWidth: 1, style: HALO } as const

export function HandleMark({ shape = 'square', size = 8 }: { shape?: 'square' | 'circle' | 'diamond'; size?: number }) {
  const r = size / 2
  if (shape === 'circle') return <circle r={r} {...HANDLE_STYLE} />
  if (shape === 'diamond') return <path d={`M0 ${-r - 1}L${r + 1} 0L0 ${r + 1}L${-r - 1} 0Z`} {...HANDLE_STYLE} strokeLinejoin="miter" />
  return <rect x={-r} y={-r} width={size} height={size} {...HANDLE_STYLE} shapeRendering="crispEdges" />
}

export function SquareHandle({ x, y, size = 8, children, ...rest }: { x: number; y: number; size?: number; children?: ReactNode } & SVGProps<SVGGElement>) {
  return <g pointerEvents="all" {...rest}>
    <rect x={x - 7} y={y - 7} width={14} height={14} fill="transparent" />
    <g transform={`translate(${x} ${y})`}><HandleMark size={size} /></g>
    {children}
  </g>
}

/** Подпись у ручки во время наведения и тяги — одна на все рамки */
export function HandleLabel({ text }: { text: string }) {
  return <g pointerEvents="none" transform="translate(12 -28)">
    <rect width={text.length * 6.3 + 16} height={22} rx={5} fill="#14161e" fillOpacity={0.95} stroke="white" strokeOpacity={0.08} />
    <text x={8} y={15} fill="white" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</text>
  </g>
}
