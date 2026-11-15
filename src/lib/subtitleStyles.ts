/// Готовый вид — самостоятельная копия параметров, а не ссылка из проекта в библиотеку.
import { makeAnim } from './enterExit'
import { effectDef } from '../render/effects'
import { DEFAULT_SUB_LAYOUT, displayOf, placementOf, phraseStyle, withDisplay } from './subtitles'
import type { Color, Project, SubtitleAppearance, SubtitleDisplay, SubtitleDoc, SubtitleStyle, Value } from './types'

export const SUB_STYLE_GROUPS = ['Простые', 'Жирные', 'Подсветка', 'Плашка', 'По слову', 'Яркие']
const solid = () => ({ on: true, mode: 'solid' as const, stops: [] })
export const appearanceOf = (doc: SubtitleDoc): SubtitleAppearance => displayOf(doc).appearance ?? { fontFamily: 'Montserrat', fontWeight: 800, italic: false, fillPaint: solid(), strokePaint: solid(), effects: [] }
const rgba = (hex: string): Color => [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255, 1]

export function subtitleStyles(project: Project): SubtitleStyle[] {
  const fontSize = phraseStyle(project).values.fontSize
  const make = (id: string, name: string, group: string, options: { font?: string; weight?: number; size?: number; color?: string; upper?: boolean; mode?: SubtitleDisplay['mode']; word?: string; back?: string; future?: number; scale?: number; plate?: string; shadow?: boolean; animation?: string; gradient?: boolean } = {}): SubtitleStyle => {
    const o = options, size = fontSize * (o.size ?? 1)
    const d: SubtitleDisplay = { mode: o.mode ?? 'phrase', maxWords: 5, props: {}, enter: null, exit: null,
      layout: { ...DEFAULT_SUB_LAYOUT, casing: o.upper ? 'upper' : 'keep' }, placement: placementOf(project),
      appearance: { fontFamily: o.font ?? 'Montserrat', fontWeight: o.weight ?? 800, italic: false, fillPaint: solid(), strokePaint: solid(), effects: [] } }
    const put = (path: string, v: Value) => { d.props[path] = { v, keys: [] } }
    Object.entries({ fontSize: size, textColor: rgba(o.color ?? 'FFFFFF'), strokeWidth: o.plate || o.back === 'A8F2DB' ? 0 : Math.max(1, size * 0.065), strokeColor: [0, 0, 0, 1], lineHeight: 1.12, letterSpacing: 0, wordHighlight: 1, wordBackground: o.back ? 1 : 0, wordBackgroundColor: rgba(o.back ?? '7033FF'), wordColorOn: o.word ? 1 : 0, wordColor: rgba(o.word ?? 'FFED59'), wordScale: o.scale ?? 1, wordPast: 1, wordFuture: o.future ?? 1, wordTransition: o.back ? 2 : 1, wordRadius: 0.16, wordPadX: 0.13, wordPadY: 0.09 }).forEach(([p, v]) => put(p, v as Value))
    const fx = (type: string, values: Record<string, Value>) => {
      const id = type === 'subtitlePlate' ? 'sub-plate' : 'sub-shadow'
      d.appearance!.effects.push({ id, type, enabled: true, masks: [] })
      for (const p of effectDef(type)!.params) put(`fx:${type}:${id}.${p.key}`, values[p.key] ?? p.def)
    }
    if (o.plate) fx('subtitlePlate', { color: [...rgba(o.plate).slice(0, 3), 0.82] as Color, radius: size * 0.22, padX: size * 0.32, padY: size * 0.16 })
    if (o.shadow) fx('dropShadow', { distance: size * 0.08, softness: size * 0.2, opacity: 0.95 })
    if (o.animation) { const a = makeAnim(o.animation, Math.round(project.fps * 0.3)); if (a.text) a.text = { ...a.text, unit: 'word', timing: 'speech', wordDuration: 0.15 }; d.enter = a }
    if (o.gradient) {
      d.appearance!.fillPaint = { on: true, mode: 'linear', stops: [{ id: 'sub-a' }, { id: 'sub-b' }] }
      put('paint:fill:sub-a.color', rgba('FFDA64')); put('paint:fill:sub-a.pos', 0)
      put('paint:fill:sub-b.color', rgba('FF5DAA')); put('paint:fill:sub-b.pos', 1)
      put('paint:fill.angle', 90); put('paint:fill.center', [0.5, 0.5, 0]); put('paint:fill.scale', 1)
    }
    return { id, name, group, display: d }
  }
  return [
    make('classic', 'Классика', 'Простые'), make('clean', 'Чистый', 'Простые', { font: 'Inter', weight: 600, shadow: true }), make('serif', 'Кино', 'Простые', { font: 'Playfair Display', weight: 700, shadow: true }),
    make('reels', 'Рилс', 'Жирные', { weight: 900, upper: true, mode: 'highlight', word: 'FFE84A', scale: 1.1 }), make('bold', 'Акцент', 'Жирные', { font: 'Unbounded', weight: 900, upper: true }), make('poster', 'Постер', 'Жирные', { font: 'Oswald', weight: 700, size: 1.25, upper: true, color: 'FFE361' }),
    make('background', 'Подложка', 'Подсветка', { mode: 'highlight', back: '7033FF' }), make('karaoke', 'Караоке', 'Подсветка', { mode: 'highlight', word: 'B3FF79', future: 0.35 }), make('mint', 'Мята', 'Подсветка', { font: 'Manrope', mode: 'both', back: 'A8F2DB', color: 'FFFFFF', word: '102A25', shadow: true }),
    make('plate', 'Плашка', 'Плашка', { plate: '12121C' }), make('paper', 'Бумага', 'Плашка', { font: 'Inter', weight: 700, plate: 'F5F0E7', color: '17171D' }), make('cobalt', 'Кобальт', 'Плашка', { weight: 900, plate: '163DDA', upper: true }),
    make('one', 'По слову крупно', 'По слову', { font: 'Unbounded', mode: 'word', size: 1.6, animation: 'text-spring' }), make('pulse', 'Пульс', 'По слову', { mode: 'word', size: 1.6, color: 'FFE65A', upper: true, animation: 'text-spring' }), make('soft-word', 'Слово', 'По слову', { font: 'Manrope', mode: 'word', size: 1.5, shadow: true, animation: 'text-rise' }),
    make('neon', 'Неон', 'Яркие', { font: 'Russo One', weight: 400, color: '7CFFE8', shadow: true, upper: true }), make('sunset', 'Закат', 'Яркие', { gradient: true, shadow: true, weight: 900 }), make('shadow', 'Тень', 'Яркие', { font: 'Rubik', shadow: true, size: 1.15 }),
  ]
}

export const styledDoc = (doc: SubtitleDoc, style: SubtitleStyle) => withDisplay(doc, structuredClone(style.display))
