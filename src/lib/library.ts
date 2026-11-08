// Библиотеки фигур и звуков: каталоги лежат в public/library и грузятся по требованию.
// Каталоги собирает scripts/build-library.mjs (pnpm library).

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

export const SFX_CATEGORIES: Record<string, string> = {
  ambience: 'Атмосфера',
  clicks: 'Клики',
  clocks: 'Часы',
  creatures: 'Существа',
  errors: 'Ошибки',
  foley: 'Шумы',
  glass: 'Стекло',
  glitches: 'Глитчи',
  impacts: 'Удары',
  interface: 'Интерфейс',
  intros: 'Интро',
  magic: 'Магия',
  memes: 'Мемы',
  music: 'Музыка',
  notifications: 'Уведомления',
  percussion: 'Перкуссия',
  pops: 'Хлопки',
  robots: 'Роботы',
  success: 'Успех',
  text: 'Печать',
  voices: 'Голоса',
  whooshes: 'Свист',
}

const BASE = `${import.meta.env.BASE_URL}library`

export const shapeSvgUrl = (entry: ShapeEntry) => `${BASE}/shapes/svg/${entry.cat}/${entry.id}.svg`
export const shapePathUrl = (id: string) => `${BASE}/shapes/paths/${id}.json`
export const sfxUrl = (entry: SfxEntry) => `${BASE}/sfx/${entry.cat}/${entry.id}.${entry.ext}`

/** Загружает каталог один раз; неудачная попытка не кэшируется, следующий вызов повторит её. */
function catalog<T>(name: string): () => Promise<T[]> {
  let loading: Promise<T[]> | null = null
  return () => {
    loading ??= fetch(`${BASE}/${name}.json`).then((res) => {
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

/** Пики звука в числа 0–1 для отрисовки волны в строке списка. */
export function decodePeaks(peaks: string): Float32Array {
  const raw = atob(peaks)
  const out = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i) / 255
  return out
}
