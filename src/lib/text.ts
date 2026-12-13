import { ensureAsciiFont } from '../render/effects/ascii/atlas'
import { libraryVersion, loadFontLibrary } from './fonts'
import type { Clip, TextClip } from './types'

export function fontSpec(l: Pick<TextClip, 'italic' | 'fontWeight' | 'fontFamily'>, px: number) {
  return `${l.italic ? 'italic ' : ''}${l.fontWeight} ${px}px "${l.fontFamily}", sans-serif`
}

/**
 * Состояние шрифта для ключей кэшей раскладки. До регистрации библиотеки check() тоже true (семейства ещё нет),
 * поэтому версия библиотеки: иначе раскладка запасным шрифтом осталась бы и после загрузки.
 */
export const fontState = (l: TextClip, px: number) => `${document.fonts.check(fontSpec(l, px), l.text)}|${libraryVersion()}`

/** Подгружает нужные начертания. Возвращает true, если что-то догрузилось. */
export async function ensureFonts(layers: Clip[]) {
  let loadedNew = layers.some((l) => l.effects.some((e) => e.type === 'ascii')) ? await ensureAsciiFont() : false
  if (layers.some((l) => l.kind === 'text')) await loadFontLibrary()
  await Promise.all(
    layers.map(async (l) => {
      if (l.kind !== 'text') return
      if (l.accent) {
        const second = fontSpec(l.accent, 48)
        if (!document.fonts.check(second, l.text || 'A')) {
          await document.fonts.load(second, l.text || 'A')
          loadedNew = true
        }
      }
      const spec = fontSpec(l, 48)
      if (!document.fonts.check(spec, l.text || 'A')) {
        await document.fonts.load(spec, l.text || 'A')
        loadedNew = true
      }
    }),
  )
  return loadedNew
}
