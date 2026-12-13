/// Готовый вид — самостоятельная копия параметров, а не ссылка из проекта в библиотеку.
import { TITLE_PAIRS } from './titlePairs'
import { makeAnim } from './enterExit'
import { effectDef } from '../render/effects'
import { DEFAULT_SUB_LAYOUT, displayOf, placementOf, phraseStyle, withDisplay } from './subtitles'
import type { Color, Project, SubtitleAppearance, SubtitleDisplay, SubtitleDoc, SubtitleStyle, Value } from './types'

export const SUB_STYLE_GROUPS = ['Пары', 'Минимализм', 'Постер', 'Подсветка', 'Плашка', 'По слову', 'Цвет']
const solid = () => ({ on: true, mode: 'solid' as const, stops: [] })
export const appearanceOf = (doc: SubtitleDoc): SubtitleAppearance => displayOf(doc).appearance ?? { fontFamily: 'Montserrat', fontWeight: 800, italic: false, fillPaint: solid(), strokePaint: solid(), effects: [] }
const rgba = (hex: string): Color => [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255, 1]

export function subtitleStyles(project: Project): SubtitleStyle[] {
  const fontSize = phraseStyle(project).values.fontSize
  const make = (id: string, name: string, group: string, options: { font?: string; italic?: boolean; tracking?: number; height?: number; radius?: number; stroke?: number; words?: number; weight?: number; size?: number; color?: string; upper?: boolean; mode?: SubtitleDisplay['mode']; word?: string; back?: string; future?: number; scale?: number; plate?: string; shadow?: boolean; animation?: string; gradient?: boolean } = {}): SubtitleStyle => {
    const o = options, size = fontSize * (o.size ?? 1)
    const d: SubtitleDisplay = { mode: o.mode ?? 'phrase', maxWords: o.words ?? 5, props: {}, enter: null, exit: null,
      layout: { ...DEFAULT_SUB_LAYOUT, chars: 22, casing: o.upper ? 'upper' : 'keep' }, placement: placementOf(project),
      appearance: { fontFamily: o.font ?? 'Montserrat', fontWeight: o.weight ?? 800, italic: o.italic ?? false, accent: null, fillPaint: solid(), strokePaint: solid(), effects: [] } }
    const put = (path: string, v: Value) => { d.props[path] = { v, keys: [] } }
    Object.entries({ fontSize: size, textColor: rgba(o.color ?? 'FFFFFF'), strokeWidth: size * (o.stroke ?? 0), strokeColor: [0, 0, 0, 1], lineHeight: o.height ?? 1.08, letterSpacing: size * (o.tracking ?? 0), wordHighlight: 1, wordBackground: o.back ? 1 : 0, wordBackgroundColor: rgba(o.back ?? '7033FF'), wordColorOn: o.word ? 1 : 0, wordColor: rgba(o.word ?? 'FFED59'), wordScale: o.scale ?? 1, wordPast: 1, wordFuture: o.future ?? 1, wordTransition: o.back ? 2 : 1, wordRadius: o.radius ?? 0.18, wordPadX: 0.14, wordPadY: 0.045 }).forEach(([p, v]) => put(p, v as Value))
    const fx = (type: string, values: Record<string, Value>) => {
      const id = type === 'subtitlePlate' ? 'sub-plate' : 'sub-shadow'
      d.appearance!.effects.push({ id, type, enabled: true, masks: [] })
      for (const p of effectDef(type)!.params) put(`fx:${type}:${id}.${p.key}`, values[p.key] ?? p.def)
    }
    if (o.plate) fx('subtitlePlate', { color: [...rgba(o.plate).slice(0, 3), 0.94] as Color, radius: size * (o.radius ?? 0.22), padX: size * 0.32, padY: size * 0.16 })
    if (o.shadow ?? !o.plate) fx('dropShadow', { distance: size * 0.045, softness: size * 0.115, opacity: 0.74 })
    if (o.animation) { const a = makeAnim(o.animation, Math.round(project.fps * 0.3)); if (a.text) a.text = { ...a.text, unit: 'word', timing: 'speech', wordDuration: 0.15 }; d.enter = a }
    if (o.gradient) {
      d.appearance!.fillPaint = { on: true, mode: 'linear', stops: [{ id: 'sub-a' }, { id: 'sub-b' }] }
      put('paint:fill:sub-a.color', rgba('FFDA64')); put('paint:fill:sub-a.pos', 0)
      put('paint:fill:sub-b.color', rgba('FF5DAA')); put('paint:fill:sub-b.pos', 1)
      put('paint:fill.angle', 90); put('paint:fill.center', [0.5, 0.5, 0]); put('paint:fill.scale', 1)
    }
    return { id, name, group, display: d }
  }
  const pairs = TITLE_PAIRS.map(pair => {
    const style = make(pair.id, pair.name, 'Пары', { size: 2, words: 3, shadow: false })
    Object.assign(style.display.appearance!, pair.fields)
    for (const [path, v] of Object.entries(pair.values)) style.display.props[path] = { v, keys: [] }
    return style
  })
  return [
    make('classic', 'Студия', 'Минимализм', { font: 'Onest', weight: 700, size: 1.22, tracking: -0.025 }),
    make('clean', 'Тишина', 'Минимализм', { font: 'Manrope', weight: 500, size: 1.12, color: 'FFF9EE' }),
    make('serif', 'Эссе', 'Минимализм', { font: 'Lora', weight: 600, italic: true, size: 1.26, color: 'FFF1D5' }),
    ...pairs,
    make('reels', 'Импульс', 'Постер', { font: 'Golos Text', weight: 900, upper: true, size: 1.35, tracking: -0.035, mode: 'highlight', word: 'D6FF41', scale: 1.06, words: 3 }),
    make('bold', 'Манифест', 'Постер', { font: 'Unbounded', weight: 800, size: 1.25, upper: true, tracking: -0.045, height: 0.97, words: 3 }),
    make('poster', 'Афиша', 'Постер', { font: 'Oswald', weight: 700, size: 1.65, upper: true, color: 'FFD057', words: 4 }),
    make('background', 'Ультрамарин', 'Подсветка', { mode: 'highlight', back: '304BFF', size: 1.16, height: 1.32, radius: 0.25 }),
    make('karaoke', 'Янтарь', 'Подсветка', { font: 'Onest', weight: 800, size: 1.28, mode: 'highlight', word: 'FFCD83', future: 0.46 }),
    make('mint', 'Мята', 'Подсветка', { font: 'Manrope', mode: 'both', back: 'ACFFE0', word: '102A25', size: 1.17, radius: 0.6, height: 1.32 }),
    make('plate', 'Графит', 'Плашка', { font: 'Inter', weight: 600, plate: '17181D', size: 1.1, radius: 0.34 }),
    make('paper', 'Машинопись', 'Плашка', { font: 'JetBrains Mono', weight: 600, plate: 'FFF5DC', color: '29241B', radius: 0.04 }),
    make('cobalt', 'Редакция', 'Плашка', { font: 'Roboto Condensed', weight: 800, italic: true, plate: '2447DA', upper: true, tracking: 0.035, radius: 0, size: 1.22 }),
    make('one', 'Масштаб', 'По слову', { font: 'Unbounded', mode: 'word', size: 2.3, tracking: -0.04, animation: 'text-spring' }),
    make('pulse', 'Вспышка', 'По слову', { font: 'Alumni Sans', weight: 900, italic: true, mode: 'word', size: 3.2, color: 'E1FF65', upper: true, animation: 'text-spring' }),
    make('soft-word', 'Автограф', 'По слову', { font: 'Caveat', weight: 700, mode: 'word', size: 2.8, animation: 'text-rise', color: 'FFE6C9' }),
    make('neon', 'Лёд', 'Цвет', { font: 'Tektur', weight: 700, color: '98FAFF', upper: true, tracking: 0.035, size: 1.16 }),
    make('sunset', 'Сорбет', 'Цвет', { font: 'Nunito', gradient: true, weight: 1000, size: 1.45, tracking: -0.025 }),
    make('shadow', 'Вишня', 'Цвет', { font: 'Dela Gothic One', weight: 400, color: 'FF91AA', size: 1.3, stroke: 0.035, words: 3 }),
  ]
}

export const styledDoc = (doc: SubtitleDoc, style: SubtitleStyle) => withDisplay(doc, structuredClone(style.display))
