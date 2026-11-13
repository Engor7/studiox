import { ensureAsciiFont } from '../render/effects/ascii/atlas'
import type { Clip, TextClip } from './types'

export interface FontDef {
  family: string
  weights: number[]
  italic?: boolean
  style: 'sans' | 'display' | 'serif' | 'hand'
}

/** Шрифты с кириллицей лежат в `public/fonts/` (копии Google Fonts), подключены в index.html. */
export const FONTS: FontDef[] = [
  { family: 'Montserrat', weights: [400, 500, 600, 700, 800, 900], italic: true, style: 'sans' },
  { family: 'Inter', weights: [400, 500, 600, 700, 800, 900], style: 'sans' },
  { family: 'Unbounded', weights: [400, 500, 600, 700, 800, 900], style: 'display' },
  { family: 'Rubik', weights: [400, 500, 600, 700, 800, 900], style: 'sans' },
  { family: 'Manrope', weights: [400, 500, 600, 700, 800], style: 'sans' },
  { family: 'Oswald', weights: [400, 500, 600, 700], style: 'display' },
  { family: 'Dela Gothic One', weights: [400], style: 'display' },
  { family: 'Russo One', weights: [400], style: 'display' },
  { family: 'Bebas Neue', weights: [400], style: 'display' },
  { family: 'Anton', weights: [400], style: 'display' },
  { family: 'Playfair Display', weights: [400, 500, 600, 700, 800, 900], italic: true, style: 'serif' },
  { family: 'Comfortaa', weights: [400, 500, 600, 700], style: 'sans' },
  { family: 'Lobster', weights: [400], style: 'hand' },
  { family: 'Caveat', weights: [400, 500, 600, 700], style: 'hand' },
]

export const fontDef = (family: string) => FONTS.find((f) => f.family === family) ?? FONTS[0]

export function fontSpec(l: TextClip, px: number) {
  return `${l.italic ? 'italic ' : ''}${l.fontWeight} ${px}px "${l.fontFamily}", sans-serif`
}

/** Подгружает нужные начертания. Возвращает true, если что-то догрузилось. */
export async function ensureFonts(layers: Clip[]) {
  let loadedNew = layers.some((l) => l.effects.some((e) => e.type === 'ascii')) ? await ensureAsciiFont() : false
  await Promise.all(
    layers.map(async (l) => {
      if (l.kind !== 'text') return
      const spec = fontSpec(l, 48)
      if (!document.fonts.check(spec, l.text || 'A')) {
        await document.fonts.load(spec, l.text || 'A')
        loadedNew = true
      }
    }),
  )
  return loadedNew
}
