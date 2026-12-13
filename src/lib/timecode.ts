/// Время на таймлайне с точностью до кадра: округление к сетке кадров проекта, таймкод «м:сс:кк» и его ввод.

/** Ближайшая граница кадра. */
export const snapToFrame = (t: number, fps: number) => Math.round(t * fps) / fps

/** Начало кадра, который показывается в момент t (плейхед стоит на нём). */
export const frameStart = (t: number, fps: number) => Math.floor(t * fps + 1e-3) / fps

/** Время для рендера: начало кадра проекта под моментом t. Превью и экспорт показывают одни и те же кадры. */
export const renderTime = (t: number, fps: number) => frameStart(t, fps) + 1e-6

/** Длительность в кадрах. */
export const toFrames = (t: number, fps: number) => Math.round(t * fps)

/** Таймкод «м:сс:кк» (кк — номер кадра внутри секунды). */
export function formatTC(t: number, fps: number, frameDigits = 2) {
  if (!Number.isFinite(t)) t = 0
  const neg = t < -1e-6
  t = Math.abs(t)
  const total = Math.floor(t * fps + 1e-3)
  // Работает и для дробной частоты (29,97): секунда, в которой этот кадр, и номер кадра в ней
  const sec = Math.floor((total + 1e-3) / fps)
  const f = Math.max(0, total - Math.ceil(sec * fps - 1e-3))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${neg ? '−' : ''}${m}:${String(s).padStart(2, '0')}:${String(f).padStart(frameDigits, '0')}`
}

/** Длительность для людей: «1,5 с · 45 к» */
export function formatSpan(t: number, fps: number) {
  const frames = toFrames(t, fps)
  const sec = t < 10 ? t.toFixed(2) : t < 100 ? t.toFixed(1) : t.toFixed(0)
  return `${sec.replace('.', ',')} с · ${frames} к`
}

export const TC_HELP =
  'Формат м:сс:кк (кк — кадр). Можно ввести 3.5 (секунды), 12к (кадры), 2:10 (секунды:кадры), +5к или −1 (сдвиг). ↑/↓ — ±1 кадр, с Shift — ±10.'

/**
 * Разбор введённого времени. Понимает:
 * «1:02:15» — м:сс:кк, «2:15» — сс:кк, «3.5» / «3,5» / «3с» — секунды, «45к» / «45f» — кадры,
 * «+5к», «-1.5» — сдвиг от текущего значения. null — не понял.
 */
export function parseTC(input: string, fps: number, current = 0): number | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.').replace(/[−–—]/g, '-')
  if (!s) return null
  let sign = 0
  if (s[0] === '+' || s[0] === '-') {
    sign = s[0] === '+' ? 1 : -1
    s = s.slice(1)
  }
  let v: number | null = null
  let m: RegExpMatchArray | null
  if ((m = s.match(/^(\d+)(к|кадр\S*|f|fr|frames?)$/))) v = Number(m[1]) / fps
  else if ((m = s.match(/^(\d+(?:\.\d*)?|\.\d+)(с|сек\S*|s|sec)?$/))) v = Number(m[1])
  else if (/^[\d:.]+$/.test(s) && s.includes(':')) {
    const parts = s.split(':')
    if (parts.some((p) => p === '' || !/^\d+(\.\d+)?$/.test(p))) return null
    if (parts[parts.length - 1].includes('.')) {
      // «1:03.5» — минуты и секунды с долями
      const secs = Number(parts.pop())
      const mins = parts.reduce((a, p) => a * 60 + Number(p), 0)
      v = mins * 60 + secs
    } else {
      // заполняем справа: кадры, секунды, минуты, часы
      const nums = parts.map(Number).reverse()
      const [f = 0, sec = 0, min = 0, h = 0] = nums
      if (nums.length > 4) return null
      v = h * 3600 + min * 60 + sec + f / fps
    }
  }
  if (v === null || !Number.isFinite(v)) return null
  return sign ? current + sign * v : v
}
