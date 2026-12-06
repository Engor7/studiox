/// Индикаторы уровня у таймлайна, как в монтажках: открыта ли колонка (запоминается), шкала в децибелах,
/// общая для столбиков и регулятора общей громкости, и баллистика столбиков.
import { create } from 'zustand'
import { VOLUME_MAX } from './project'

const KEY = 'studiox.meters'
const read = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const useMeters = create<{ open: boolean }>(() => ({ open: read() }))

export function toggleMeters() {
  const open = !useMeters.getState().open
  try {
    localStorage.setItem(KEY, open ? '1' : '0')
  } catch {}
  useMeters.setState({ open })
}

/** Верх шкалы — наибольшая общая громкость (200% ≈ +6 дБ): регулятор и столбики на одной шкале */
export const TOP_DB = 20 * Math.log10(VOLUME_MAX)
/** Низ шкалы: тише — уже тишина. Регулятор в самом низу — звук выключен */
export const FLOOR_DB = -60
/** Скорость спада столбика, дБ в секунду: подъём мгновенный, спад плавный, как у пиковых индикаторов */
export const FALL_DB = 26
/** Сколько держится отметка пика, мс */
export const HOLD_MS = 1500

export const toDb = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -Infinity)

/** Доля высоты шкалы снизу (0 — низ, 1 — верх) */
export const dbToPos = (db: number) => Math.max(0, Math.min(1, (db - FLOOR_DB) / (TOP_DB - FLOOR_DB)))

/** Положение регулятора → множитель громкости. У 0 дБ прилипает (полдецибела), в самом низу — тишина */
export function gainAt(pos: number, snap = true) {
  if (pos <= 0) return 0
  const db = FLOOR_DB + Math.min(1, pos) * (TOP_DB - FLOOR_DB)
  if (snap && Math.abs(db) < 0.5) return 1
  return Math.min(VOLUME_MAX, 10 ** (db / 20))
}

export const posOfGain = (g: number) => (g <= 0 ? 0 : dbToPos(toDb(g)))

/** Число децибел для подписи: «+2,5», «0,0», «−12,0», «−∞» */
export function formatDb(db: number) {
  if (!Number.isFinite(db) || db <= FLOOR_DB - 0.05) return '−∞'
  const r = Math.round(db * 10) / 10
  const s = Math.abs(r).toFixed(1).replace('.', ',')
  return r > 0 ? `+${s}` : r < 0 ? `−${s}` : s
}

/** Деления шкалы: шаг 6 дБ, в низкой колонке реже — подписи не ближе 12 px. 0 есть всегда */
export function scaleMarks(heightPx: number) {
  const perDb = heightPx / (TOP_DB - FLOOR_DB)
  const step = [6, 12, 24, 60].find((d) => d * perDb >= (d === 6 ? 15 : 12))
  if (!step) return [0]
  const out = step === 6 ? [6] : []
  for (let d = 0; d >= FLOOR_DB; d -= step) out.push(d)
  return out
}
