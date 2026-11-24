/// Аура: где был слой в прошлом. Матрицы слоя в мир для возрастов частиц от 0 до жизни — считаются заново на каждый кадр,
/// без памяти между кадрами: кадр после прыжка равен кадру после проигрывания подряд.
import { isObject } from './props'
import { invMat4, worldMat4 } from './transform'
import type { Clip } from './types'

/** Сколько моментов прошлого: частица между ними берёт смесь соседних */
export const TRAIL_SLOTS = 32

/**
 * ha, hb — по TRAIL_SLOTS вершин vec4: (m0, m1, m4, m5) — линейная часть «слой → мир» в возрасте k·slot, (m12, m13, скорость, 0) — сдвиг
 * и скорость слоя, px проекта в секунду. ia, ib — «мир → слой» сейчас. scale — px мира на единицу слоя сейчас.
 * born — сколько секунд слой уже есть (частица не старше), reach — как далеко в прошлом был центр слоя, единицы слоя; ref — скорость полного выброса.
 * cover — сколько единиц слоя от его центра до дальнего угла кадра: облако живёт во всём кадре и не должно упираться в запас.
 * first — первый кадр проекта, где слой есть; pw, ph — размер кадра проекта; fps — частота проекта; stamp — печать содержимого слоя для памяти прошлых кадров.
 */
export interface TrailValues { ha: number[]; hb: number[]; ia: number[]; ib: number[]; scale: number; born: number; reach: number; ref: number; slot: number; first: number; pw: number; ph: number; fps: number; stamp: string; cover: number }

const stamps = new WeakMap<Clip, string>()

/** Печать слоя без настроек самой ауры: правка потока или цвета не стирает память кадров, правка слоя — стирает. */
function stampOf(c: Clip) {
  let s = stamps.get(c)
  if (s !== undefined) return s
  const own = (k: string) => k.startsWith('fx:aura:')
  const text = JSON.stringify({ ...c, props: Object.fromEntries(Object.entries(c.props).filter(([k]) => !own(k))), effects: c.effects.filter((e) => e.type !== 'aura') })
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  s = (h >>> 0).toString(36) + text.length.toString(36)
  stamps.set(c, s)
  return s
}

const memo = new WeakMap<Clip, { key: string; clips: Clip[]; v: TrailValues }>()
/** Корректирующий и прочие без положения: картинка кадра неподвижна, выброс полный. */
function still(base: Pick<TrailValues, 'born' | 'ref' | 'slot' | 'first' | 'pw' | 'ph' | 'fps' | 'stamp'>): TrailValues {
  const ha: number[] = [], hb: number[] = []
  for (let k = 0; k < TRAIL_SLOTS; k++) { ha.push(1, 0, 0, 1); hb.push(0, 0, base.ref * 2, 0) }
  return { ...base, ha, hb, ia: [1, 0, 0, 1], ib: [0, 0], scale: 1, reach: 0, cover: 0 }
}

export function trailValues(clips: Clip[], c: Clip, time: number, fps: number, size: { width: number; height: number }, life: number): TrailValues {
  const slot = Math.max(0.05, life) / (TRAIL_SLOTS - 1)
  // С нулевого кадра шкалы ключей, а не с начала части: разрез клипа не обрывает след
  const born = Math.max(0, time - (c.start - c.animIn / fps))
  const ref = 0.25 * Math.min(size.width, size.height)
  const base = { born, ref, slot, first: Math.round(c.start * fps), pw: size.width, ph: size.height, fps, stamp: stampOf(c) }
  const key = `${time}|${slot}|${size.width}|${size.height}`
  const hit = memo.get(c)
  // Родитель или точка слежения могли измениться без смены самого слоя: сверяем и список слоёв
  if (hit?.key === key && hit.clips === clips) return hit.v
  let v: TrailValues
  const now = isObject(c) && c.kind !== 'group' ? worldMat4(clips, c, time, fps, size) : null
  const inv = now && invMat4(now)
  if (!now || !inv) v = still(base)
  else {
    const m = Array.from({ length: TRAIL_SLOTS + 1 }, (_, k) => worldMat4(clips, c, time - k * slot, fps, size))
    const ha: number[] = [], hb: number[] = []
    let reach = 0
    for (let k = 0; k < TRAIL_SLOTS; k++) {
      const a = m[k], b = m[k + 1]
      // Скорость слоя: путь центра плюс поворот и масштаб на плече в четверть кадра
      const turn = Math.abs(Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])) % (2 * Math.PI)
      const grow = Math.abs(Math.log(Math.max(1e-6, Math.hypot(a[0], a[1])) / Math.max(1e-6, Math.hypot(b[0], b[1]))))
      const speed = (Math.hypot(a[12] - b[12], a[13] - b[13]) + (Math.min(turn, 2 * Math.PI - turn) + grow) * ref) / slot
      ha.push(a[0], a[1], a[4], a[5])
      hb.push(a[12], a[13], speed, 0)
      reach = Math.max(reach, Math.hypot(inv[0] * a[12] + inv[4] * a[13] + inv[12], inv[1] * a[12] + inv[5] * a[13] + inv[13]))
    }
    const scale = Math.sqrt(Math.abs(now[0] * now[5] - now[1] * now[4]))
    const cover = Math.max(...[[0, 0], [size.width, 0], [0, size.height], [size.width, size.height]].map(([x, y]) => Math.hypot(inv[0] * x + inv[4] * y + inv[12], inv[1] * x + inv[5] * y + inv[13])))
    v = { ...base, ha, hb, ia: [inv[0], inv[1], inv[4], inv[5]], ib: [inv[12], inv[13]], scale, reach, cover }
  }
  memo.set(c, { key, clips, v })
  return v
}
