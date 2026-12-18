/// Поиск эффектов — вкладка «Эффекты» левой панели и окно ⌘E (просьба 2026-12-14). Находит по русскому названию,
/// по-английски (id эффекта и привычные названия: blur, glow, shadow), транслитом («razmytie») и набранное не в той
/// раскладке: «cdtn» — это «свет», «пдфыы» — «glass». Сначала ищем как набрано; ничего не нашлось — в другой раскладке,
/// чтобы короткий запрос не тянул случайные совпадения из обеих раскладок сразу.

/** Пункт списка для поиска: название как в интерфейсе и тип эффекта (id) */
export type FxEntry = { label: string; type?: string }

/** Английские и привычные названия, которых нет ни в русском названии, ни в id. Слов, по которым уже ищут
 *  русские названия других эффектов (например «размытие»), здесь нет: они бы засоряли выдачу. */
const ALIASES: Record<string, string> = {
  chromaKey: 'chroma key green screen keying keylight зелёный синий фон кей',
  gaussBlur: 'gaussian blur',
  radialBlur: 'zoom blur',
  smear: 'motion blur',
  colorCorrect: 'color correction grading',
  hsl: 'hue saturation',
  desaturate: 'black white bw grayscale monochrome',
  dim: 'darken',
  noise: 'grain зерно шум',
  pixels: 'mosaic мозаика пиксели',
  pixelate: 'pixel screen',
  crt: 'tv scanlines телевизор',
  sparkles: 'dust particles',
  thermal: 'heat',
  foil: 'foil holographic chrome металл хром золото голограмма тиснение',
  heatmap: 'heat map тепловая карта термо',
  film: 'old film vintage',
  ascii: 'аски',
  glass: 'стекло',
  shake: 'camera shake',
  lineBoil: 'hand drawn wiggle',
  warp: 'bend',
  ripple: 'рябь',
  lens: 'distortion линза',
  colorWave: 'shockwave ударная волна',
  nebula: 'туманность',
  deepGlow: 'glow bloom свечение',
  soft: 'mist soft glow дымка свечение',
  lut: 'лут',
  sweep: 'shine glint light sweep',
  rim: 'rim light',
  lumen: 'light fold',
  windowLight: 'window light',
  dropShadow: 'shadow',
  outline: 'stroke',
  knockout: 'stroke cutout',
  bgDeep: 'silk background',
  bgSunburst: 'radial burst sun burst sunburst rays background солнечные лучи солнце радиальные полосы',
  bgNeuroNoise: 'neuro noise background нейронная сеть',
  bgGrainGradient: 'grain gradient background зерно трюше truchet blob sphere',
  bgMesh: 'mesh gradient background',
  bgTopo: 'topography background',
  bgCells: 'hexagon honeycomb background',
  bgGrid: 'background',
  bgDots: 'background',
  bgLines: 'background',
  petrol: 'oil background',
  subtitlePlate: 'subtitle background',
  whip: 'whip pan transition',
  cells: 'transition',
  burn: 'transition',
  ink: 'gouache transition',
  shatter: 'particles disintegrate',
  depthDof: 'depth of field blur',
  depthParallax: 'parallax 3d photo',
  depthView: 'depth map',
  stabilize: 'stabilization',
  'a-outro': 'fade out',
  'a-intro': 'fade in',
  'a-echo': 'delay',
  'a-width': 'stereo',
  'a-8d': 'surround',
  'a-eq': 'equalizer',
  'a-filter': 'lowpass highpass',
  'a-drive': 'distortion overdrive',
  'a-lofi': 'lo-fi',
  'a-pitch': 'voice',
  'a-comp': 'compressor',
  'a-limit': 'limiter gain loudness',
  'text:counter': 'counter number',
  'mask:draw': 'рисование от руки кисть write on draw stroke brush',
}

/** Клавиши: латиница ↔ кириллица на тех же местах (ЙЦУКЕН). ё — и на «`» (ПК), и на «\» (раскладка Mac) */
const KEYS: [string, string][] = [
  ['q', 'й'], ['w', 'ц'], ['e', 'у'], ['r', 'к'], ['t', 'е'], ['y', 'н'], ['u', 'г'], ['i', 'ш'], ['o', 'щ'], ['p', 'з'], ['[', 'х'], [']', 'ъ'],
  ['a', 'ф'], ['s', 'ы'], ['d', 'в'], ['f', 'а'], ['g', 'п'], ['h', 'р'], ['j', 'о'], ['k', 'л'], ['l', 'д'], [';', 'ж'], ["'", 'э'],
  ['z', 'я'], ['x', 'ч'], ['c', 'с'], ['v', 'м'], ['b', 'и'], ['n', 'т'], ['m', 'ь'], [',', 'б'], ['.', 'ю'], ['`', 'ё'],
  ['{', 'х'], ['}', 'ъ'], [':', 'ж'], ['"', 'э'], ['<', 'б'], ['>', 'ю'], ['~', 'ё'], ['\\', 'ё'],
]
const TO_CYR = new Map(KEYS)
const TO_LAT = new Map<string, string>()
for (const [lat, cyr] of KEYS) if (!TO_LAT.has(cyr)) TO_LAT.set(cyr, lat)

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()
const translit = (s: string) => [...s].map((ch) => TRANSLIT[ch] ?? ch).join('')
/** id эффекта словами: gaussBlur → «gauss blur», a-reverb → «reverb», text:counter → «counter» */
const idWords = (type: string) => type.replace(/^(a-|[a-z]+:)/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

/** Запрос в другой раскладке; null — менять нечего (только цифры и пробелы) */
function swapLayout(q: string): string | null {
  const cyr = /[а-я]/.test(q)
  const map = cyr ? TO_LAT : TO_CYR
  const out = norm([...q].map((ch) => map.get(ch) ?? ch).join(''))
  return out !== q ? out : null
}

const hays = new Map<string, string>()
function hay({ label, type }: FxEntry): string {
  const key = `${type ?? ''}|${label}`
  let h = hays.get(key)
  if (h === undefined) {
    const name = norm(label)
    h = [name, translit(name), type ? idWords(type) : '', type ? norm(ALIASES[type] ?? '') : ''].join(' | ')
    hays.set(key, h)
  }
  return h
}
/** Каждое слово запроса есть в названии, транслите, id или синонимах: «blur gauss» найдёт «Размытие по Гауссу» */
const hit = (q: string, e: FxEntry) => q.split(' ').every((word) => hay(e).includes(word))

/** Проверка пунктов по запросу; null — запрос пустой, показывать всё. all — все пункты, среди которых ищем:
 *  по ним решается, искать как набрано или в другой раскладке. */
export function fxFilter(query: string, all: FxEntry[]): ((e: FxEntry) => boolean) | null {
  const q = norm(query)
  if (!q) return null
  const direct = (e: FxEntry) => hit(q, e)
  if (all.some(direct)) return direct
  const alt = swapLayout(q)
  return alt ? (e: FxEntry) => hit(alt, e) : direct
}
