// Библиотеки фигур и звуков: каталоги лежат в public/library и грузятся по требованию.
// Каталоги собирает scripts/build-library.mjs (pnpm library).
import { SFX_CATEGORIES } from './sfxCategories'

export type ShapeEntry = { id: string; cat: string; w: number; h: number }
export type SfxEntry = {
  id: string
  cat: string
  ext: string
  /** Название создаётся один раз и хранится в каталоге: «Клик 12». */
  name: string
  dur: number
  size: number
  /** 64 значения 0–255 в base64, см. decodePeaks. */
  peaks: string
  added?: number
  /** Исходное название удалённой категории, только у записи в корзине. */
  categoryName?: string
}

/** Порядок ключей — порядок категорий в интерфейсе. */
export const SHAPE_CATEGORIES: Record<string, string> = {
  geometric: 'Геометрия',
  stars: 'Звёзды',
  flowers: 'Цветы',
  organic: 'Органика',
  arrows: 'Стрелки',
  lines: 'Штрихи',
  symbols: 'Символы',
  bubbles: 'Облачка',
  banners: 'Плашки',
  frames: 'Рамки',
  patterns: 'Узоры',
  abstract: 'Абстракция',
}

export { SFX_CATEGORIES }

const BASE = `${import.meta.env.BASE_URL}library`

export const shapeSvgUrl = (entry: ShapeEntry) => `${BASE}/shapes/svg/${entry.cat}/${entry.id}.svg`
export const shapePathUrl = (id: string) => `${BASE}/shapes/paths/${id}.json`
export const sfxUrl = (entry: SfxEntry) => `${BASE}/sfx/${entry.cat}/${entry.id}.${entry.ext}`

/** Загружает каталог один раз; неудачная попытка не кэшируется, следующий вызов повторит её. */
function catalog<T>(name: string): (refresh?: boolean) => Promise<T[]> {
  let loading: Promise<T[]> | null = null
  return (refresh = false) => {
    if (refresh) loading = null
    loading ??= fetch(`${BASE}/${name}.json`, { cache: 'no-store' }).then((res) => {
      if (!res.ok) throw new Error(`Каталог ${name}: ${res.status}`)
      return res.json() as Promise<T[]>
    }).catch((err: unknown) => {
      loading = null
      throw err
    })
    return loading
  }
}

export const loadShapes = catalog<ShapeEntry>('shapes')
export const loadSfx = catalog<SfxEntry>('sfx')

/** Статическая копия тоже сохраняет пользовательские названия и пустые категории. */
export async function loadSfxCategories(): Promise<Record<string, string>> {
  try {
    const res = await fetch(`${BASE}/sfx-categories.json`, { cache: 'no-store' })
    if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
      const value = await res.json()
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string')) return value
    }
  } catch { /* Старые статические копии ещё не содержат файл подписей. */ }
  return SFX_CATEGORIES
}

/** Пики звука в числа 0–1 для отрисовки волны в строке списка. */
export function decodePeaks(peaks: string): Float32Array {
  const raw = atob(peaks)
  const out = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i) / 255
  return out
}
