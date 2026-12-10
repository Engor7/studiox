/// Шрифты редактора из четырёх источников: встроенные (`public/fonts`, в git), установленные в программу
/// (`public/library/fonts`, файлы пользователя и скачанные из Google), каталог Google Fonts и системные шрифты Chrome.
/// Текст слоя хранит только имя семейства: где бы шрифт ни лежал, рисуется одинаково.
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { familyOf, guessStyle, parseFont, splitStyle, type FontStyle } from './fontFile'
import type { GoogleFont, LibFace, LibFamily } from './fontTypes'

export type { FontStyle }
export type FontSource = 'builtin' | 'library' | 'google' | 'system'

export interface FontDef {
  family: string
  weights: number[]
  italic?: boolean
  style: FontStyle
  /** Есть кириллица; у системных — проверено по ширине букв */
  cyr?: boolean
  source?: FontSource
}

/** Встроенные: копии Google Fonts в `public/fonts/`, подключены в index.html */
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
  { family: 'Roboto', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], italic: true, style: 'sans' },
  { family: 'Roboto Condensed', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], italic: true, style: 'sans' },
  { family: 'Roboto Slab', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], style: 'serif' },
  { family: 'Open Sans', weights: [300, 400, 500, 600, 700, 800], italic: true, style: 'sans' },
  { family: 'Golos Text', weights: [400, 500, 600, 700, 800, 900], style: 'sans' },
  { family: 'Onest', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], style: 'sans' },
  { family: 'Raleway', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], italic: true, style: 'sans' },
  { family: 'Nunito', weights: [200, 300, 400, 500, 600, 700, 800, 900, 1000], italic: true, style: 'sans' },
  { family: 'Jost', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], italic: true, style: 'sans' },
  { family: 'Exo 2', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], italic: true, style: 'sans' },
  { family: 'Geologica', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], style: 'sans' },
  { family: 'Alumni Sans', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], italic: true, style: 'display' },
  { family: 'PT Sans', weights: [400, 700], italic: true, style: 'sans' },
  { family: 'PT Serif', weights: [400, 700], italic: true, style: 'serif' },
  { family: 'Lora', weights: [400, 500, 600, 700], italic: true, style: 'serif' },
  { family: 'Cormorant', weights: [300, 400, 500, 600, 700], italic: true, style: 'serif' },
  { family: 'Prata', weights: [400], style: 'serif' },
  { family: 'Yeseva One', weights: [400], style: 'display' },
  { family: 'Ruslan Display', weights: [400], style: 'display' },
  { family: 'Tektur', weights: [400, 500, 600, 700, 800, 900], style: 'display' },
  { family: 'Rubik Mono One', weights: [400], style: 'display' },
  { family: 'Press Start 2P', weights: [400], style: 'display' },
  { family: 'Pacifico', weights: [400], style: 'hand' },
  { family: 'Marck Script', weights: [400], style: 'hand' },
  { family: 'Bad Script', weights: [400], style: 'hand' },
  { family: 'Amatic SC', weights: [400, 700], style: 'hand' },
  { family: 'JetBrains Mono', weights: [100, 200, 300, 400, 500, 600, 700, 800], italic: true, style: 'mono' },
].map((f) => ({ ...f, style: f.style as FontStyle, cyr: true, source: 'builtin' as const }))

const BUILTIN = new Map(FONTS.map((f) => [f.family.toLowerCase(), f]))

interface FontsState {
  /** Установленные в программу, без семейств, которые лишь дополняют встроенные */
  library: FontDef[]
  /** Начертания из библиотеки, дописанные к встроенным семействам (Inter 100–300 и курсив) */
  extra: Record<string, { weights: number[]; italic: boolean }>
  google: GoogleFont[] | null
  system: FontDef[] | null
  systemError: string
  favorites: string[]
  recent: string[]
  /** Названия в списке своим шрифтом */
  preview: boolean
  /** Примерка: строка под мышью или выбранная стрелками сразу видна на холсте */
  tryOn: boolean
  cyrOnly: boolean
}

export const useFonts = create<FontsState>()(persist((): FontsState => ({
  library: [], extra: {}, google: null, system: null, systemError: '',
  favorites: [], recent: [], preview: true, tryOn: true, cyrOnly: true,
}), {
  name: 'studiox-fonts',
  storage: createJSONStorage(() => localStorage),
  partialize: (s) => ({ favorites: s.favorites, recent: s.recent, preview: s.preview, tryOn: s.tryOn, cyrOnly: s.cyrOnly }),
}))

const weightsOf = (faces: LibFace[]) => {
  const out = new Set<number>()
  for (const f of faces) {
    if (!Array.isArray(f.weight)) { out.add(f.weight); continue }
    // Вариативный — круглые насыщенности внутри диапазона; края лишь у узкого диапазона без круглых
    const [a, b] = f.weight, before = out.size
    for (let w = Math.ceil(a / 100) * 100; w <= b; w += 100) out.add(w)
    if (out.size === before) out.add(a)
  }
  return [...out].sort((a, b) => a - b)
}

const libDef = (f: LibFamily): FontDef => ({ family: f.family, weights: weightsOf(f.faces), italic: f.faces.some((x) => x.italic), style: f.style, cyr: f.cyr, source: 'library' })

/** Начертания одного семейства, зарегистрированные в document.fonts: их убирает удаление */
const registered = new Map<string, FontFace[]>()

/**
 * Регистрирует начертания библиотеки. Шрифт грузится, только когда его рисуют.
 * У встроенного семейства добавляется лишь то, чего у него нет: старые проекты рисуются теми же файлами.
 */
function register(fam: LibFamily) {
  const builtin = BUILTIN.get(fam.family.toLowerCase())
  const lo = builtin ? Math.min(...builtin.weights) : 0, hi = builtin ? Math.max(...builtin.weights) : 0
  const faces: FontFace[] = []
  const added: number[] = []
  let italic = false
  for (const f of fam.faces) {
    const [a, b] = Array.isArray(f.weight) ? f.weight : [f.weight, f.weight]
    const covered = builtin && (!f.italic || builtin.italic)
    const parts: [number, number][] = covered ? [[a, Math.min(b, lo - 1)], [Math.max(a, hi + 1), b]] : [[a, b]]
    for (const [x, y] of parts) {
      if (x > y) continue
      faces.push(new FontFace(builtin?.family ?? fam.family, `url("/library/fonts/${f.file.split('/').map(encodeURIComponent).join('/')}")`, {
        weight: x === y ? String(x) : `${x} ${y}`, style: f.italic ? 'italic' : 'normal', display: 'swap',
      }))
      added.push(...weightsOf([{ file: '', weight: x === y ? x : [x, y] }]))
      italic ||= !!f.italic
    }
  }
  for (const face of faces) document.fonts.add(face)
  registered.set(fam.family.toLowerCase(), faces)
  return builtin ? { builtin: builtin.family, weights: added, italic } : null
}

function unregister(family: string) {
  for (const face of registered.get(family.toLowerCase()) ?? []) document.fonts.delete(face)
  registered.delete(family.toLowerCase())
}

function applyLibrary(list: LibFamily[]) {
  const library: FontDef[] = [], extra: FontsState['extra'] = {}
  for (const fam of list) {
    unregister(fam.family)
    const merged = register(fam)
    if (!merged) { library.push(libDef(fam)); continue }
    if (!merged.weights.length) continue
    const prev = extra[merged.builtin]
    extra[merged.builtin] = { weights: [...new Set([...(prev?.weights ?? []), ...merged.weights])].sort((a, b) => a - b), italic: !!prev?.italic || merged.italic }
  }
  version++
  useFonts.setState({ library, extra })
}

let ready: Promise<void> | null = null
let libraryList: LibFamily[] = []
let version = 0
/** Растёт при каждой смене библиотеки: ключ кэшей раскладки текста */
export const libraryVersion = () => version

/** Библиотека программы: один раз за страницу. ensureFonts ждёт её, иначе первый кадр нарисуется запасным шрифтом */
export function loadFontLibrary() {
  ready ??= fetch('/library/fonts.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => [])
    .then((list: LibFamily[]) => { libraryList = Array.isArray(list) ? list : []; applyLibrary(libraryList) })
  return ready
}

function replaceFamilies(families: LibFamily[], removed: string[] = []) {
  const drop = new Set([...removed, ...families.map((f) => f.family)].map((f) => f.toLowerCase()))
  for (const f of removed) unregister(f)
  libraryList = [...libraryList.filter((f) => !drop.has(f.family.toLowerCase())), ...families]
  applyLibrary(libraryList)
}

/** Семейство по имени из любого источника. Неизвестное (удалили, проект с другой машины) — как есть, с обычными насыщенностями */
export function fontDef(family: string): FontDef {
  const key = family.toLowerCase()
  const s = useFonts.getState()
  const b = BUILTIN.get(key)
  if (b) {
    const x = s.extra[b.family]
    return x ? { ...b, weights: [...new Set([...b.weights, ...x.weights])].sort((p, q) => p - q), italic: b.italic || x.italic } : b
  }
  const found = s.library.find((f) => f.family.toLowerCase() === key) ?? s.system?.find((f) => f.family.toLowerCase() === key)
  if (found) return found
  const g = s.google?.find((f) => f.family.toLowerCase() === key)
  if (g) return { family: g.family, weights: g.weights, italic: g.italic, style: g.style, cyr: g.cyr, source: 'google' }
  return { family, weights: [400, 700], italic: true, style: 'sans' }
}

/** Насыщенность нового семейства, ближайшая к прежней */
export const nearestWeight = (def: FontDef, w: number) => def.weights.includes(w) ? w : def.weights.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a))

export const isInstalled = (family: string) => {
  const key = family.toLowerCase(), s = useFonts.getState()
  return BUILTIN.has(key) || s.library.some((f) => f.family.toLowerCase() === key) || !!s.system?.some((f) => f.family.toLowerCase() === key)
}

// ---------------- избранное, недавние ----------------

export function toggleFavorite(family: string) {
  useFonts.setState((s) => ({ favorites: s.favorites.includes(family) ? s.favorites.filter((f) => f !== family) : [...s.favorites, family] }))
}

export function pushRecent(family: string) {
  useFonts.setState((s) => ({ recent: [family, ...s.recent.filter((f) => f !== family)].slice(0, 8) }))
}

// ---------------- Google Fonts ----------------

let googleLoad: Promise<GoogleFont[]> | null = null
export function loadGoogleCatalog() {
  googleLoad ??= fetch('/library/google-fonts.json')
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => [])
    .then((list: GoogleFont[]) => { useFonts.setState({ google: list }); return list })
  return googleLoad
}

const post = async (url: string, body: BodyInit, headers: Record<string, string> = { 'Content-Type': 'application/json' }) => {
  const res = await fetch(url, { method: 'POST', body, headers })
  const data = await res.json().catch(() => ({ error: `Сервер ответил ${res.status}` }))
  if (!res.ok) throw new Error(data.error ?? `Сервер ответил ${res.status}`)
  return data
}

const installing = new Map<string, Promise<FontDef>>()

/** Скачивает семейство Google в программу (один раз) и возвращает его. Дальше оно работает без интернета */
export function installGoogleFont(family: string): Promise<FontDef> {
  if (isInstalled(family)) return Promise.resolve(fontDef(family))
  if (!installing.has(family)) installing.set(family, (async () => {
    await loadFontLibrary()
    const { family: fam } = (await post('/api/fonts/google', JSON.stringify({ family }))) as { family: LibFamily }
    replaceFamilies([fam])
    return fontDef(fam.family)
  })().finally(() => installing.delete(family)))
  return installing.get(family)!
}

/** Образец семейства Google, ещё не скачанного: обычное начертание через сервер под отдельным именем */
const previews = new Map<string, Promise<boolean>>()
export const googlePreviewFamily = (family: string) => `studiox-preview ${family}`
export function previewGoogleFont(family: string) {
  if (!previews.has(family)) {
    const face = new FontFace(googlePreviewFamily(family), `url("/api/fonts/google-preview?family=${encodeURIComponent(family)}")`)
    previews.set(family, face.load().then((f) => { document.fonts.add(f); return true }, () => false))
  }
  return previews.get(family)!
}

// ---------------- свои файлы ----------------

/** Добавляет TTF/OTF в программу. Вернёт семейства, в которые они попали, и отказы по файлам */
export async function addFontFiles(files: File[]) {
  await loadFontLibrary()
  const families: string[] = [], errors: string[] = []
  for (const file of files) {
    try {
      // Повтор того же начертания отсекается здесь: сервер тоже проверяет, но его отказ шумит в консоли
      const info = parseFont(await file.arrayBuffer()), name = familyOf(info).family.toLowerCase(), weight = JSON.stringify(info.range ?? info.weight)
      const have = libraryList.find((f) => f.family.toLowerCase() === name)
      if (have?.faces.some((f) => !!f.italic === info.italic && JSON.stringify(f.weight) === weight)) throw new Error(`такое начертание уже есть в «${have.family}»`)
      const { family } = (await post(`/api/fonts/add?name=${encodeURIComponent(file.name)}`, file, { 'Content-Type': 'application/octet-stream' })) as { family: LibFamily }
      replaceFamilies([family])
      if (!families.includes(family.family)) families.push(family.family)
    } catch (e) { errors.push(`${file.name}: ${(e as Error).message}`) }
  }
  return { families, errors }
}

/** Убирает семейство из программы: файлы уходят в library-trash/fonts */
export async function removeLibraryFont(family: string) {
  await post('/api/fonts/remove', JSON.stringify({ family }))
  replaceFamilies([], [family])
  useFonts.setState((s) => ({ favorites: s.favorites.filter((f) => f !== family), recent: s.recent.filter((f) => f !== family) }))
}

// ---------------- системные ----------------

interface LocalFont { family: string; style: string }

/** Кириллица системного шрифта: глифы «ЖЯжя» шире или уже в двух разных запасных цепочках, если их нет в самом шрифте */
function hasCyr(family: string) {
  const ctx = document.createElement('canvas').getContext('2d')!
  const width = (fallback: string) => { ctx.font = `40px "${family}", ${fallback}`; return ctx.measureText('ЖЯжяЮщ').width }
  return Math.abs(width('monospace') - width('serif')) < 0.01
}

/** Системные шрифты Chrome (спросит разрешение). Семейства, которые есть в программе, не повторяются */
export async function loadSystemFonts() {
  const query = (window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts
  if (!query) { useFonts.setState({ systemError: 'Этот браузер не отдаёт системные шрифты' }); return }
  try {
    const list = await query()
    const byFamily = new Map<string, LocalFont[]>()
    for (const f of list) if (!f.family.startsWith('.')) byFamily.set(f.family, [...(byFamily.get(f.family) ?? []), f])
    const known = (family: string) => BUILTIN.has(family.toLowerCase()) || useFonts.getState().library.some((f) => f.family.toLowerCase() === family.toLowerCase())
    const system: FontDef[] = []
    for (const [family, faces] of byFamily) {
      if (known(family)) continue
      const styles = faces.map((f) => ({ weight: splitStyle(f.style).weight ?? 400, italic: /italic|oblique/i.test(f.style), variant: splitStyle(f.style).variant }))
      // Ширины (Condensed) у нас не выбираются: насыщенности — только обычной ширины, если она есть
      const plain = styles.filter((s) => !s.variant).length ? styles.filter((s) => !s.variant) : styles
      system.push({ family, weights: [...new Set(plain.map((s) => s.weight))].sort((a, b) => a - b), italic: plain.some((s) => s.italic), style: guessStyle({ family, mono: false, panose: [] }), cyr: hasCyr(family), source: 'system' })
    }
    useFonts.setState({ system: system.sort((a, b) => a.family.localeCompare(b.family)), systemError: '' })
  } catch (e) {
    useFonts.setState({ systemError: (e as Error).name === 'NotAllowedError' || (e as Error).name === 'SecurityError' ? 'Доступ к системным шрифтам не разрешён' : (e as Error).message })
  }
}
