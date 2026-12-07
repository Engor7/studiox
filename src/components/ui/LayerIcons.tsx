/// Значки слоёв (2026-12-07): вид слоя в строке таймлайна и в правом верхнем углу клипа, выключатели строки (глаз, замок,
/// звук, привязка). Рисунки дал пользователь, почти все — Tabler Icons (Paweł Kuna, MIT), обводка 2; служебные слои —
/// те же, что в шапке. Цвет — currentColor.
import type { ReactNode } from 'react'
import { isPathShape } from '../../lib/vectorShape'
import type { Asset, Clip } from '../../lib/types'
import { AdjustIcon, FocusIcon, LightIcon, LineIcon, MaskIcon, NullIcon } from './ToolIcons'

/** strokeWidth — в единицах сетки рисунка (24 или 32) */
type IconProps = { size?: number; className?: string; strokeWidth?: number }

function Tabler({ size = 14, className, strokeWidth = 2, d, children }: IconProps & { d?: string; children?: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={strokeWidth}>
      {d ? <path d={d} /> : children}
    </svg>
  )
}

const D = {
  model: 'M21 16.008V7.99a1.98 1.98 0 0 0-1-1.717l-7-4.008a2.02 2.02 0 0 0-2 0L4 6.273c-.619.355-1 1.01-1 1.718v8.018c0 .709.381 1.363 1 1.717l7 4.008a2.02 2.02 0 0 0 2 0l7-4.008c.619-.355 1-1.01 1-1.718M12 22V12m0 0l8.73-5.04m-17.46 0L12 12',
  video: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm4-2v16m8-16v16M4 8h4m-4 8h4m-4-4h16m-4-4h4m-4 8h4',
  text: 'M14 15.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M3 19V8.5a3.5 3.5 0 0 1 7 0V19m-7-6h7m11-1v7',
  shape: 'M10 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0m7 3a2 2 0 1 0 4 0a2 2 0 1 0-4 0M3 11a2 2 0 1 0 4 0a2 2 0 1 0-4 0m10 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6.5 9.5l3.5-3m4-1L17 7m1.5 3L16 17m-2.5.5l-7-5',
  folder: 'M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2',
  carousel: 'm3.604 7.197l7.138-3.109a.96.96 0 0 1 1.27.527l4.924 11.902a1 1 0 0 1-.514 1.304L9.285 20.93a.96.96 0 0 1-1.271-.527L3.09 8.5a1 1 0 0 1 .514-1.304zM15 4h1a1 1 0 0 1 1 1v3.5M20 6q.396.168.768.315a1 1 0 0 1 .53 1.311L19 13',
  compound: 'M16 16v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2z',
  circle: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0',
  oval: 'M6 12a6 9 0 1 0 12 0a6 9 0 1 0-12 0',
  triangle: 'M10.363 3.591L2.257 17.125a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636-2.87L13.637 3.59a1.914 1.914 0 0 0-3.274 0',
  square: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  fx: 'M3 19a2 2 0 0 0 2 2c2 0 2-4 3-9s1-9 3-9a2 2 0 0 1 2 2m-8 7h6m4 0l6 6m-6 0l6-6',
}

const SoundIcon = (p: IconProps) => (
  <Tabler {...p}>
    <path d="M3 17a3 3 0 1 0 6 0a3 3 0 0 0-6 0m10 0a3 3 0 1 0 6 0a3 3 0 0 0-6 0" />
    <path d="M9 17V4h10v13M9 8h10" />
  </Tabler>
)

const ImageIcon = (p: IconProps) => (
  <Tabler {...p}>
    <path d="M15 8h.01M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" />
    <path d="m3 16l5-5c.928-.893 2.072-.893 3 0l5 5" />
    <path d="m14 14l1-1c.928-.893 2.072-.893 3 0l3 3" />
  </Tabler>
)

const CounterIcon = (p: IconProps) => (
  <Tabler {...p}>
    <path d="M14 10.5v3a1.5 1.5 0 0 0 3 0v-3a1.5 1.5 0 0 0-3 0M8 9h1.5a1.5 1.5 0 0 1 0 3H9h.5a1.5 1.5 0 0 1 0 3H8m-5-3v.01M7.5 4.2v.01m0 15.59v.01M4.2 16.5v.01m0-9.01v.01" />
    <path d="M12 21a9 9 0 0 0 0-18" />
  </Tabler>
)

const MissingIcon = (p: IconProps) => (
  <Tabler {...p}>
    <path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2m-5-4v.01" />
    <path d="M12 14a1.5 1.5 0 1 0-1.14-2.474" />
  </Tabler>
)

/** Папка субтитров: папка с «Aa» в углу — рисунок пользователя в своей сетке 32 × 32 */
function SubtitlesIcon({ size = 14, className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path strokeWidth="2.66667" d="M13.3333 25.3333H6.66667C5.95942 25.3333 5.28115 25.0523 4.78105 24.5522C4.28095 24.0521 4 23.3738 4 22.6666V7.99992C4 7.29267 4.28095 6.6144 4.78105 6.1143C5.28115 5.6142 5.95942 5.33325 6.66667 5.33325H12L16 9.33325H25.3333C26.0406 9.33325 26.7189 9.6142 27.219 10.1143C27.719 10.6144 28 11.2927 28 11.9999V14.6666" />
      <path strokeWidth="1.6" d="M17 27V21C17 20.2044 17.3324 19.4413 17.9241 18.8787C18.5157 18.3161 19.3182 18 20.155 18C20.9917 18 21.7942 18.3161 22.3858 18.8787C22.9775 19.4413 23.3099 20.2044 23.3099 21V27M17 24H23.3099M27.0563 27V23.25C27.0563 22.7527 27.2641 22.2758 27.6339 21.9242C28.0036 21.5725 28.5052 21.375 29.0282 21.375C29.5511 21.375 30.0527 21.5725 30.4225 21.9242C30.7923 22.2758 31 22.7527 31 23.25V27M27.0563 25.125H31" />
    </svg>
  )
}

/** Замок пользователя в сетке 32 × 32: открытый — дужка поднята и открыта справа */
export function LockIcon({ size = 14, className, strokeWidth = 2.66667, open = false }: IconProps & { open?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.66675 17.3334C6.66675 16.6262 6.9477 15.9479 7.4478 15.4478C7.94789 14.9477 8.62617 14.6667 9.33341 14.6667H22.6667C23.374 14.6667 24.0523 14.9477 24.5524 15.4478C25.0525 15.9479 25.3334 16.6262 25.3334 17.3334V25.3334C25.3334 26.0407 25.0525 26.7189 24.5524 27.219C24.0523 27.7191 23.374 28.0001 22.6667 28.0001H9.33341C8.62617 28.0001 7.94789 27.7191 7.4478 27.219C6.9477 26.7189 6.66675 26.0407 6.66675 25.3334V17.3334Z" />
      <path d={open ? 'M10.6667 14.6667V8.00008C10.6667 6.58559 11.2287 5.22904 12.2288 4.22885C13.229 3.22865 14.5856 2.66675 16.0001 2.66675C17.4146 2.66675 18.7711 3.22865 19.7713 4.22885C20.7715 5.22904 21.3334 6.58559 21.3334 8.00008' : 'M10.6667 14.6667V9.33333C10.6667 7.91885 11.2287 6.56229 12.2288 5.5621C13.229 4.5619 14.5856 4 16.0001 4C17.4146 4 18.7711 4.5619 19.7713 5.5621C20.7715 6.56229 21.3334 7.91885 21.3334 9.33333V14.6667'} />
    </svg>
  )
}

/** Глаз: открытый — слой виден; скрытый — закрытый глаз с ресницами (выбрал пользователь из двух вариантов) */
export const EyeIcon = ({ closed = false, ...p }: IconProps & { closed?: boolean }) => closed
  ? <Tabler {...p} d="M21 9q-3.6 4-9 4T3 9m0 6l2.5-3.8M21 14.976L18.508 11.2M9 17l.5-4m5.5 4l-.5-4" />
  : (
    <Tabler {...p}>
      <path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0" />
      <path d="M21 12q-3.6 6-9 6t-9-6q3.6-6 9-6t9 6" />
    </Tabler>
  )

/** Динамик: со звуком — две волны, без звука — крестик */
export const VolumeIcon = ({ muted = false, ...p }: IconProps & { muted?: boolean }) => (
  <Tabler {...p} d={muted ? 'M6 15H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h2l3.5-4.5A.8.8 0 0 1 11 5v14a.8.8 0 0 1-1.5.5zm10-5l4 4m0-4l-4 4' : 'M15 8a5 5 0 0 1 0 8m2.7-11a9 9 0 0 1 0 14M6 15H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h2l3.5-4.5A.8.8 0 0 1 11 5v14a.8.8 0 0 1-1.5.5z'} />
)

/** Цепь: привязка к родителю и склейка клипов */
export const LinkIcon = (p: IconProps) => <Tabler {...p} d="m9 15l6-6m-4-3l.463-.536a5 5 0 0 1 7.071 7.072L18 13m-5 5l-.397.534a5.07 5.07 0 0 1-7.127 0a4.97 4.97 0 0 1 0-7.071L6 11" />

/** Значок «fx»: к слою применены эффекты */
export const FxIcon = (p: IconProps) => <Tabler {...p} d={D.fx} />

export type LayerIconName = 'model' | 'video' | 'audio' | 'image' | 'text' | 'counter' | 'shape' | 'circle' | 'oval' | 'triangle' | 'square'
  | 'folder' | 'subtitles' | 'carousel' | 'compound' | 'adjust' | 'line' | 'null' | 'mask' | 'focus' | 'light' | 'missing'

/** Треугольник из библиотеки: ровно три вершины, только прямые отрезки. */
function isTriangle(d: string) {
  if (/[^MLZmlz\d\s.,eE+-]/.test(d) || (d.match(/[Mm]/g) ?? []).length !== 1) return false
  const nums = d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []
  const pts = new Set<string>()
  for (let i = 0; i + 1 < nums.length; i += 2) pts.add(`${+nums[i]},${+nums[i + 1]}`)
  return pts.size === 3
}

/** Пропорции фигуры по базовым значениям размера и масштаба: круг или овал. */
function aspect(c: Extract<Clip, { kind: 'shape' }>) {
  const size = c.props.size?.v as number[] | undefined, scale = c.props.scale?.v as number[] | undefined
  if (!size) return 1
  const w = size[0] * (scale?.[0] ?? 1), h = size[1] * (scale?.[1] ?? 1)
  return h > 0 ? w / h : 1
}

export function layerIconName(c: Clip, asset?: Asset): LayerIconName {
  if (asset?.kind === 'missing') return 'missing'
  switch (c.kind) {
    case 'video': case 'audio': case 'image': case 'model': case 'adjust': case 'null': case 'mask': case 'focus': case 'light':
      return c.kind
    case 'text': return c.counter ? 'counter' : 'text'
    case 'line': return isPathShape(c) ? 'shape' : 'line'
    case 'group': return c.subtitles ? 'subtitles' : c.carousel ? 'carousel' : c.compound ? 'compound' : 'folder'
    case 'shape':
      if (c.geom.kind === 'rect') return 'square'
      if (c.geom.kind === 'ellipse') return Math.abs(aspect(c) - 1) < 0.02 ? 'circle' : 'oval'
      return isTriangle(c.geom.d) ? 'triangle' : 'shape'
  }
}

const ICON: Record<LayerIconName, (p: IconProps) => ReactNode> = {
  model: (p) => <Tabler {...p} d={D.model} />,
  video: (p) => <Tabler {...p} d={D.video} />,
  audio: SoundIcon,
  image: ImageIcon,
  text: (p) => <Tabler {...p} d={D.text} />,
  counter: CounterIcon,
  shape: (p) => <Tabler {...p} d={D.shape} />,
  circle: (p) => <Tabler {...p} d={D.circle} />,
  oval: (p) => <Tabler {...p} d={D.oval} />,
  triangle: (p) => <Tabler {...p} d={D.triangle} />,
  square: (p) => <Tabler {...p} d={D.square} />,
  folder: (p) => <Tabler {...p} d={D.folder} />,
  subtitles: SubtitlesIcon,
  carousel: (p) => <Tabler {...p} d={D.carousel} />,
  compound: (p) => <Tabler {...p} d={D.compound} />,
  adjust: AdjustIcon,
  line: LineIcon,
  null: NullIcon,
  mask: MaskIcon,
  focus: FocusIcon,
  light: LightIcon,
  missing: MissingIcon,
}

/** Значок вида слоя. Овал шире своей высоты лежит на боку. */
export function LayerIcon({ clip, asset, size = 14, className }: { clip: Clip; asset?: Asset } & IconProps) {
  const name = layerIconName(clip, asset)
  // Компонентом, а не вызовом: у каждого рисунка свой кэш React Compiler, иначе при смене вида остаётся прежний рисунок
  const Icon = ICON[name]
  const wide = name === 'oval' && clip.kind === 'shape' && aspect(clip) > 1
  return (
    <span data-layer-icon={name} className={className} style={{ display: 'flex', transform: wide ? 'rotate(90deg)' : undefined }}>
      <Icon size={size} />
    </span>
  )
}
