/// Чтение заголовков TTF/OTF: имя семейства, насыщенность, курсив, ширина, буквы. Общее для импорта и сервера.
// Только стираемый TypeScript: файл импортирует и Node без сборки (scripts/fonts-import.mjs).

export interface FontInfo {
  /** Типографское семейство (nameID 16), иначе обычное (nameID 1) */
  family: string
  /** Семейство Windows (nameID 1): у ширины и редких начертаний оно своё */
  legacy: string
  /** Начертание (nameID 17 или 2) */
  sub: string
  weight: number
  /** Диапазон оси wght у вариативного шрифта */
  range?: [number, number]
  italic: boolean
  /** usWidthClass: 5 — обычная ширина */
  width: number
  mono: boolean
  /** Первый байт PANOSE: 2 — текстовый, 3 — рукописный, 4 — декоративный, 5 — символы */
  panose: number[]
  latin: boolean
  cyr: boolean
}

const tag = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3))

function tables(v: DataView) {
  const sig = v.getUint32(0)
  if (sig !== 0x00010000 && sig !== 0x4f54544f && sig !== 0x74727565) throw new Error('Не TTF и не OTF')
  const out = new Map<string, { at: number; len: number }>()
  for (let i = 0, n = v.getUint16(4); i < n; i++) {
    const r = 12 + i * 16
    out.set(tag(v, r), { at: v.getUint32(r + 8), len: v.getUint32(r + 12) })
  }
  return out
}

function names(v: DataView, at: number) {
  const count = v.getUint16(at + 2), base = at + v.getUint16(at + 4)
  // Windows-английский надёжнее всего; у русских шрифтов бывают только русские записи
  const rank = (platform: number, lang: number) => platform === 3 ? (lang === 0x409 ? 0 : 1) : platform === 0 ? 2 : platform === 1 && lang === 0 ? 3 : 9
  const best = new Map<number, { rank: number; text: string }>()
  for (let i = 0; i < count; i++) {
    const r = at + 6 + i * 12
    const platform = v.getUint16(r), lang = v.getUint16(r + 4), id = v.getUint16(r + 6), len = v.getUint16(r + 8), off = base + v.getUint16(r + 10)
    const k = rank(platform, lang)
    if (k === 9 || (best.get(id)?.rank ?? 10) <= k || off + len > v.byteLength) continue
    let text = ''
    if (platform === 1) for (let j = 0; j < len; j++) text += String.fromCharCode(v.getUint8(off + j))
    else for (let j = 0; j + 1 < len; j += 2) text += String.fromCharCode(v.getUint16(off + j))
    text = text.replace(/\0/g, '').trim()
    if (text) best.set(id, { rank: k, text })
  }
  return (id: number) => best.get(id)?.text ?? ''
}

/** Набор кодов, у которых есть глиф: cmap 4 и 12 */
function covers(v: DataView, at: number, codes: number[]) {
  let sub = -1, subRank = 9
  for (let i = 0, n = v.getUint16(at + 2); i < n; i++) {
    const r = at + 4 + i * 8, platform = v.getUint16(r), enc = v.getUint16(r + 2), off = at + v.getUint32(r + 4)
    const format = v.getUint16(off)
    const k = platform === 3 && enc === 10 && format === 12 ? 0 : platform === 0 && format === 12 ? 1 : platform === 3 && enc === 1 && format === 4 ? 2 : platform === 0 && format === 4 ? 3 : 9
    if (k < subRank) { sub = off; subRank = k }
  }
  if (sub < 0) return codes.map(() => false)
  if (v.getUint16(sub) === 12) {
    const groups = v.getUint32(sub + 12)
    return codes.map((c) => {
      for (let g = 0; g < groups; g++) {
        const r = sub + 16 + g * 12
        if (c >= v.getUint32(r) && c <= v.getUint32(r + 4)) return v.getUint32(r + 8) + c - v.getUint32(r) !== 0
      }
      return false
    })
  }
  const seg = v.getUint16(sub + 6) / 2, ends = sub + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, ranges = deltas + seg * 2
  return codes.map((c) => {
    for (let s = 0; s < seg; s++) {
      if (c > v.getUint16(ends + s * 2)) continue
      const start = v.getUint16(starts + s * 2)
      if (c < start) return false
      const delta = v.getInt16(deltas + s * 2), ro = v.getUint16(ranges + s * 2)
      if (!ro) return ((c + delta) & 0xffff) !== 0
      const g = v.getUint16(ranges + s * 2 + ro + (c - start) * 2)
      return g !== 0 && ((g + delta) & 0xffff) !== 0
    }
    return false
  })
}

const WEIGHTS: Record<string, number> = {
  hair: 100, hairline: 100, thin: 100, extralight: 200, ultralight: 200, light: 300, semilight: 350, demilight: 350,
  regular: 400, normal: 400, book: 400, medium: 500, semibold: 600, demibold: 600, demi: 600, bold: 700,
  extrabold: 800, ultrabold: 800, heavy: 800, black: 900, ultra: 900, extrablack: 950, ultrablack: 950,
}
const ITALIC = new Set(['italic', 'italics', 'oblique', 'obl', 'kursiv', 'it'])
const NOISE = new Set(['trial', 'demo', 'variable', 'plain', 'roman', 'standard', 'personal', 'use', 'only', '☞'])

/**
 * Начертание словами: насыщенность по названию (usWeightClass бывает неверным) и остаток —
 * вариант рисунка (Serif, Rounded, Condensed), который становится отдельным семейством.
 */
export function splitStyle(sub: string) {
  const words = sub.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).map((w) => w.toLowerCase()).filter(Boolean)
  let weight: number | undefined
  const rest: string[] = []
  for (let i = 0; i < words.length; i++) {
    const pair = words[i] + (words[i + 1] ?? '')
    if (/^(extra|ultra|semi|demi)/.test(words[i]) && WEIGHTS[pair] && words[i] !== 'ultra') { weight = WEIGHTS[pair]; i++; continue }
    // «Ultra Condensed» — ширина, а не насыщенность
    if (words[i] === 'ultra' && /condensed|wide|expanded|extended|compressed|narrow/.test(words[i + 1] ?? '')) { rest.push(words[i]); continue }
    if (WEIGHTS[words[i]] !== undefined) weight = WEIGHTS[words[i]]
    else if (!ITALIC.has(words[i]) && !NOISE.has(words[i])) rest.push(words[i])
  }
  const variant = sub.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter((w) => rest.includes(w.toLowerCase())).join(' ')
  return { weight, variant }
}

export function parseFont(buf: ArrayBuffer | Uint8Array): FontInfo {
  const v = buf instanceof Uint8Array ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf)
  const t = tables(v)
  const name = t.get('name'), os2 = t.get('OS/2'), head = t.get('head'), post = t.get('post'), cmap = t.get('cmap'), fvar = t.get('fvar')
  if (!name || !cmap) throw new Error('Нет таблиц name или cmap')
  const n = names(v, name.at)
  const legacy = n(1), family = n(16) || legacy, sub = n(17) || n(2) || 'Regular'
  if (!family) throw new Error('Нет имени семейства')
  let weight = os2 ? v.getUint16(os2.at + 4) : (splitStyle(sub).weight ?? 400)
  // Старые шрифты пишут 1–9 вместо 100–900
  if (weight > 0 && weight < 10) weight *= 100
  if (weight < 1 || weight > 1000) weight = (splitStyle(sub).weight ?? 400)
  const fsSelection = os2 ? v.getUint16(os2.at + 62) : 0
  const macStyle = head ? v.getUint16(head.at + 44) : 0
  // Флаги курсива пишут не все: смотрим и полное имя (Tuffy Italic, Jumper ThinItalic)
  const italic = !!(fsSelection & 1) || !!(macStyle & 2) || /italic|oblique|kursiv|\bobl\b/i.test(`${sub} ${n(4).replace(family, '').replace(legacy, '')}`)
  let range: [number, number] | undefined
  if (fvar) {
    const axes = fvar.at + v.getUint16(fvar.at + 4), count = v.getUint16(fvar.at + 8), size = v.getUint16(fvar.at + 10)
    for (let i = 0; i < count; i++) {
      const r = axes + i * size
      if (tag(v, r) === 'wght') range = [Math.round(v.getInt32(r + 4) / 65536), Math.round(v.getInt32(r + 12) / 65536)]
    }
    if (range && range[0] >= range[1]) range = undefined
  }
  const [A, z, CA, CYa, ca, cya] = covers(v, cmap.at, [0x41, 0x7a, 0x410, 0x42f, 0x430, 0x44f])
  return {
    family, legacy, sub, weight, range, italic,
    width: os2 ? v.getUint16(os2.at + 6) : 5,
    mono: post ? v.getUint32(post.at + 12) !== 0 : false,
    panose: os2 ? Array.from({ length: 10 }, (_, i) => v.getUint8(os2.at + 32 + i)) : [],
    latin: A && z,
    // Шрифты только прописными тоже кириллические: строчные у них часто те же глифы
    cyr: CA && CYa || ca && cya,
  }
}

/** Имя семейства в редакторе: вариант рисунка (Serif, Rounded, Condensed) — своё семейство, у нас есть только насыщенность и курсив */
export function familyOf(info: FontInfo) {
  const { weight, variant } = splitStyle(info.sub)
  const family = variant && !info.family.toLowerCase().endsWith(variant.toLowerCase()) ? `${info.family} ${variant}` : info.family
  return { family, nameWeight: weight }
}

export type FontStyle = 'sans' | 'serif' | 'display' | 'hand' | 'mono'

/** Категория по имени и PANOSE, когда нет каталога Google */
export function guessStyle(info: Pick<FontInfo, 'family' | 'mono' | 'panose'>): FontStyle {
  const f = info.family
  if (info.mono || /\bmono|code|courier|typewriter|console|terminal/i.test(f)) return 'mono'
  if (/script|hand|brush|marker|write|callig|kaligraf|pen\b|sketch|chalk|signature|draw/i.test(f)) return 'hand'
  if (/sans|grotesk|grotesque|gothic|helvet|arial|geometr/i.test(f)) return 'sans'
  if (/serif|antiqua|garamond|roman|slab|didot|bodoni|times|georgia|caslon/i.test(f)) return 'serif'
  const [kind, serif] = info.panose
  if (kind === 3) return 'hand'
  if (kind === 2 && serif >= 11 && serif <= 13) return 'sans'
  if (kind === 2 && serif >= 2 && serif <= 10) return 'serif'
  return 'display'
}
