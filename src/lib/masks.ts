import { inflateSync } from 'fflate'
import type { MaskPixels, Subject } from './types'

/** Сжатая маска кадра (deflate, Uint8 w×h); null — кадр посчитан, объекта на нём нет. */
export type Packed = ArrayBuffer | null
export type MaskLayer = 'coarse' | 'fine'

interface Track {
  w: number
  h: number
  coarse: Map<number, Packed>
  fine: Map<number, Packed>
  /** Маски кадров вне отрезка объекта (слой подрезали) — вернутся, если отрезок снова расширят */
  stash: { coarse: Map<number, Packed>; fine: Map<number, Packed> }
}

const emptyTrack = (w: number, h: number): Track => ({ w, h, coarse: new Map(), fine: new Map(), stash: { coarse: new Map(), fine: new Map() } })
const cloneTrack = (t: Track): Track => ({
  w: t.w,
  h: t.h,
  coarse: new Map(t.coarse),
  fine: new Map(t.fine),
  stash: { coarse: new Map(t.stash.coarse), fine: new Map(t.stash.fine) },
})

/** Сколько удалённых объектов держать для отмены (⌘Z) */
const TRASH = 48

const DECODED_CACHE = 28
const UNION_CACHE = 24

/**
 * Маски всех объектов по кадрам (вне React: они большие и меняются часто).
 * coarse — маска трекера, fine — она же после уточнения краёв сетью матирования.
 * Рендер берёт объединение включённых объектов.
 */
class MaskBank {
  private tracks = new Map<string, Track>()
  /** Удалённые объекты — чтобы отмена вернула их маски без пересчёта */
  private trash = new Map<string, Track>()
  private decoded = new Map<string, Uint8Array>()
  private unions = new Map<string, { gen: number; px: MaskPixels | null }>()
  /** Меняется при любом изменении масок — рендерер по нему чистит кэш текстур. */
  generation = 0
  /** Меняется, только когда поменялись сами маски: перерисовка и отмена его не трогают. По нему видно, есть ли что сохранять. */
  revision = 0

  reset() {
    this.tracks.clear()
    this.trash.clear()
    this.decoded.clear()
    this.unions.clear()
    this.generation++
    this.revision++
  }

  /** Объект и размер его сетки масок (сетка видео, которому он принадлежит). */
  register(id: string, w: number, h: number) {
    const t = this.tracks.get(id)
    if (t) {
      t.w = w
      t.h = h
    } else this.tracks.set(id, emptyTrack(w, h))
  }

  dims(id: string) {
    const t = this.tracks.get(id)
    return t ? { w: t.w, h: t.h } : null
  }

  /** Копия масок под новым id (дубль слоя). Сжатые буферы общие — они неизменяемы. */
  copy(from: string, to: string) {
    const t = this.tracks.get(from)
    if (!t) return
    this.tracks.set(to, cloneTrack(t))
    this.unions.clear()
  }

  /** Перенести маски кадров [a, b] объекта from в объект into (склейка частей слоя). */
  absorb(into: string, from: string, a: number, b: number) {
    const src = this.tracks.get(from)
    if (!src) return
    this.revision++
    const dst = this.track(into)
    for (const layer of ['coarse', 'fine'] as const) {
      for (const [f, d] of src[layer]) {
        if (f < a || f > b) continue
        dst[layer].set(f, d)
        dst.stash[layer].delete(f)
        this.decoded.delete(`${into}|${layer}|${f}`)
      }
    }
    // У части-донора уточнения может не быть там, где у получателя оно было (и устарело)
    for (let f = a; f <= b; f++) {
      if (!src.coarse.has(f) || src.fine.has(f)) continue
      dst.fine.delete(f)
      this.decoded.delete(`${into}|fine|${f}`)
    }
    this.unions.clear()
  }

  /** Все маски слоя, вместе с запасом: для записи на диск. Буферы неизменяемы, по ним видно, что поменялось. */
  packedAll(id: string, layer: MaskLayer): Map<number, Packed> {
    const t = this.tracks.get(id)
    return t ? new Map([...t.stash[layer], ...t[layer]]) : new Map()
  }

  /** Сжатая маска кадра как есть (для передачи в воркер). */
  packed(id: string, frame: number, layer: MaskLayer): Packed | undefined {
    return this.tracks.get(id)?.[layer].get(frame)
  }

  touch() {
    this.generation++
  }

  private track(id: string) {
    let t = this.tracks.get(id)
    if (!t) {
      t = emptyTrack(1, 1)
      this.tracks.set(id, t)
    }
    return t
  }

  set(id: string, frame: number, layer: MaskLayer, data: Packed) {
    const t = this.track(id)
    this.revision++
    t[layer].set(frame, data)
    this.decoded.delete(`${id}|${layer}|${frame}`)
    if (layer === 'coarse') {
      // Маска трекера поменялась — уточнение краёв для этого кадра устарело
      t.fine.delete(frame)
      this.decoded.delete(`${id}|fine|${frame}`)
    }
    this.unions.clear()
  }

  /** Удалить объект. Маски уходят в корзину — отмена вернёт их через restore. */
  remove(id: string, keep = true) {
    const t = this.tracks.get(id)
    this.tracks.delete(id)
    if (t && keep) {
      this.trash.delete(id)
      this.trash.set(id, t)
      while (this.trash.size > TRASH) this.trash.delete(this.trash.keys().next().value!)
    }
    for (const k of [...this.decoded.keys()]) if (k.startsWith(`${id}|`)) this.decoded.delete(k)
    this.unions.clear()
  }

  /** Вернуть удалённый объект из корзины. false — его там нет. */
  restore(id: string) {
    const t = this.trash.get(id)
    if (!t) return false
    this.trash.delete(id)
    this.tracks.set(id, t)
    this.unions.clear()
    return true
  }

  clearLayer(id: string, layer: MaskLayer) {
    this.revision++
    this.track(id)[layer].clear()
    this.track(id).stash[layer].clear()
    for (const k of [...this.decoded.keys()]) if (k.startsWith(`${id}|${layer}|`)) this.decoded.delete(k)
    this.unions.clear()
  }

  deleteFrame(id: string, frame: number) {
    const t = this.tracks.get(id)
    if (!t) return
    for (const layer of ['coarse', 'fine'] as const) {
      t[layer].delete(frame)
      this.decoded.delete(`${id}|${layer}|${frame}`)
    }
    this.revision++
    this.unions.clear()
  }

  /** Отрезок объекта стал [start, end]: маски вне него убираются в запас, маски из запаса внутри — возвращаются. */
  fitRange(id: string, start: number, end: number) {
    const t = this.tracks.get(id)
    if (!t) return
    for (const layer of ['coarse', 'fine'] as const) {
      const live = t[layer]
      const stash = t.stash[layer]
      for (const [f, d] of live) {
        if (f >= start && f <= end) continue
        stash.set(f, d)
        live.delete(f)
      }
      for (const [f, d] of stash) {
        if (f < start || f > end) continue
        if (!live.has(f)) live.set(f, d)
        stash.delete(f)
      }
    }
    this.unions.clear()
  }

  /** Кадры, где слой посчитан. */
  frames(id: string, layer: MaskLayer): IterableIterator<number> {
    return (this.tracks.get(id)?.[layer] ?? new Map<number, Packed>()).keys()
  }

  has(id: string, frame: number, layer: MaskLayer) {
    return this.tracks.get(id)?.[layer].has(frame) ?? false
  }

  count(id: string, layer: MaskLayer) {
    return this.tracks.get(id)?.[layer].size ?? 0
  }

  private decode(id: string, layer: MaskLayer, frame: number): Uint8Array | null | undefined {
    const t = this.tracks.get(id)
    const packed = t?.[layer].get(frame)
    if (packed === undefined || !t) return undefined
    if (packed === null) return null
    const key = `${id}|${layer}|${frame}`
    let px = this.decoded.get(key)
    if (px) {
      this.decoded.delete(key)
      this.decoded.set(key, px)
      return px
    }
    px = inflateSync(new Uint8Array(packed), { out: new Uint8Array(t.w * t.h) })
    this.decoded.set(key, px)
    while (this.decoded.size > DECODED_CACHE) this.decoded.delete(this.decoded.keys().next().value!)
    return px
  }

  /** Маска объекта на кадре: уточнённая (если включено и готово) или трекера. undefined — не посчитана. */
  subjectMask(s: Subject, frame: number): Uint8Array | null | undefined {
    if (s.kind === 'auto') return this.decode(s.id, 'fine', frame)
    if (s.detail) {
      const fine = this.decode(s.id, 'fine', frame)
      if (fine !== undefined) return fine
    }
    return this.decode(s.id, 'coarse', frame)
  }

  /**
   * Объединение включённых объектов одного видеослоя на кадре исходника.
   * null — на этом кадре ничего не посчитано.
   */
  union(subjects: Subject[], frame: number): MaskPixels | null {
    const key = `${subjects.map((s) => s.id).join(',')}|${frame}`
    const cached = this.unions.get(key)
    if (cached && cached.gen === this.generation) return cached.px
    let result: MaskPixels | null = null
    let single: Uint8Array | null = null
    let merged: Uint8Array | null = null
    let computed = false
    let dims: { w: number; h: number } | null = null
    for (const s of subjects) {
      if (!s.enabled || frame < s.start || frame > s.end) continue
      const m = this.subjectMask(s, frame)
      if (m === undefined) continue
      computed = true
      dims ??= this.dims(s.id)
      if (!m) continue
      if (!single && !merged) single = m
      else {
        if (!merged) {
          merged = single!.slice()
          single = null
        }
        for (let i = 0; i < m.length; i++) if (m[i] > merged[i]) merged[i] = m[i]
      }
    }
    if (computed && dims) {
      const data = merged ?? single ?? new Uint8Array(dims.w * dims.h)
      result = { data, width: dims.w, height: dims.h }
    }
    this.unions.set(key, { gen: this.generation, px: result })
    while (this.unions.size > UNION_CACHE) this.unions.delete(this.unions.keys().next().value!)
    return result
  }
}

export const masks = new MaskBank()
