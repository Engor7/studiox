/// «Выровнять»: громкость слоя под цель по настоящему звуку клипа. Файл декодируется и идёт через ту же цепочку
/// (эффекты, панорама, появление), но без громкости слоя: что выставить, то и прозвучит. Ничего не пересчитывается
/// в самом звуке — ставится обычное значение громкости, его можно менять дальше.
import { useEditor, notify } from '../store/editor'
import { loadAudioWorklets } from './audioFx'
import { dbToGain } from './audioFx/types'
import { chainTail } from './audioChain'
import { renderClip } from './audioRender'
import { batchHistory } from './history'
import { VOLUME_MAX, hasSound, volumeProp } from './project'
import { selectedClips } from './selection'
import type { Clip, SoundAsset, SourceClip } from './types'

/** Цель средней громкости, LUFS: как у голоса и роликов в соцсетях, с запасом на сведение нескольких слоёв */
export const TARGET_LUFS = -16
/** Пик не выше, дБ полной шкалы: после сжатия в AAC не перегружается */
export const PEAK_CEILING = -1

const RATE = 48000

/** K-взвешивание BS.1770-4 для 48 кГц: полка +4 дБ выше ~1,5 кГц, затем срез ниже ~38 Гц. Коэффициенты из стандарта. */
const K_STAGES = [
  { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] },
  { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] },
]

function kWeight(x: Float32Array) {
  let y: Float64Array = Float64Array.from(x)
  for (const { b, a } of K_STAGES) {
    const out = new Float64Array(y.length)
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0
    for (let i = 0; i < y.length; i++) {
      const v = y[i]
      const r = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2
      x2 = x1
      x1 = v
      y2 = y1
      y1 = r
      out[i] = r
    }
    y = out
  }
  return y
}

export interface Loudness {
  /** Интегральная громкость, LUFS */
  lufs: number
  /** Пик по сэмплам, доли полной шкалы */
  peak: number
}

/**
 * Интегральная громкость по BS.1770-4: блоки 400 мс с шагом 100 мс, абсолютный порог −70 LUFS, относительный −10 LU.
 * null — тишина: выравнивать нечего.
 */
export function loudnessOf(channels: Float32Array[], rate = RATE): Loudness | null {
  let peak = 0
  for (const ch of channels) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]))
  const weighted = channels.map(kWeight)
  const block = Math.round(0.4 * rate), step = Math.round(0.1 * rate)
  const len = channels[0].length
  const z: number[] = []
  // Короче блока — один блок по всей длине
  for (let s = 0; s + block <= Math.max(len, block); s += step) {
    const e = Math.min(len, s + block)
    let sum = 0
    for (const w of weighted) for (let i = s; i < e; i++) sum += w[i] * w[i]
    z.push(sum / Math.max(1, e - s))
    if (e >= len) break
  }
  const lk = (v: number) => -0.691 + 10 * Math.log10(v)
  const abs = z.filter((v) => v > 0 && lk(v) > -70)
  if (!abs.length || peak <= 0) return null
  const gate = lk(abs.reduce((a, b) => a + b, 0) / abs.length) - 10
  const rel = abs.filter((v) => lk(v) > gate)
  return { lufs: lk(rel.reduce((a, b) => a + b, 0) / rel.length), peak }
}

/** Громкость, при которой слой звучит на цель, но пик не выше потолка. */
export const levelFor = (m: Loudness) => Math.min(VOLUME_MAX, dbToGain(TARGET_LUFS - m.lufs), dbToGain(PEAK_CEILING) / m.peak)

/** Звук клипа целиком, с хвостом эффектов, без громкости слоя. */
export async function measureClip(c: SourceClip, asset: SoundAsset, fps: number): Promise<Loudness | null> {
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((c.duration + chainTail(c)) * RATE)), RATE)
  await loadAudioWorklets(ctx)
  await renderClip(ctx, c, asset, c.start, c.start + c.duration, c.start, fps, () => false, false)
  const buf = await ctx.startRendering()
  return loudnessOf([buf.getChannelData(0), buf.getChannelData(1)])
}

/** Громкость с ключами меняется целиком: самый громкий ключ встаёт на найденное значение, форма огибающей та же. */
export function withLevel(c: Clip, level: number): Clip {
  const p = volumeProp(c)
  if (!p.keys.length) return { ...c, props: { ...c.props, volume: { ...p, v: level } } } as Clip
  const top = Math.max(...p.keys.map((k) => k.v))
  const k = top > 0 ? level / top : 0
  return { ...c, props: { ...c.props, volume: { ...p, keys: p.keys.map((x) => ({ ...x, v: Math.min(VOLUME_MAX, x.v * k) })) } } } as Clip
}

/** «Выровнять» у всех выделенных слоёв со звуком: у каждого своя громкость, одна отмена на всех. */
export async function levelSelected(id: string) {
  const s = useEditor.getState()
  const fps = s.project.fps || 30
  const targets = selectedClips(id).filter((c): c is SourceClip => hasSound(c, s.assets))
  const found = new Map<string, number>()
  for (const c of targets) {
    const asset = s.assets[c.assetId]
    if (asset?.kind !== 'video' && asset?.kind !== 'audio') continue
    const m = await measureClip(c, asset, fps)
    if (m) found.set(c.id, levelFor(m))
  }
  if (!found.size) {
    notify('В звуке тишина — выравнивать нечего')
    return
  }
  batchHistory(() => useEditor.setState((st) => ({ clips: st.clips.map((c) => (found.has(c.id) ? withLevel(c, found.get(c.id)!) : c)) })))
}
