import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny'
import { formatTC } from './timecode'
import type { AudioAsset, VideoAsset } from './types'

export async function probeAudio(file: File, id: string): Promise<AudioAsset> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) throw new Error('Браузер не может прочитать звук этого файла')
    const [duration, sampleRate] = await Promise.all([input.computeDuration(), track.getSampleRate()])
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('У звукового файла нет длительности')
    return { kind: 'audio', id, name: file.name, file, url: URL.createObjectURL(file), duration, sampleRate, hasAudio: true }
  } finally {
    input.dispose()
  }
}

async function fingerprint(file: File) {
  const head = await file.slice(0, 1 << 20).arrayBuffer()
  const meta = new TextEncoder().encode(`${file.name}|${file.size}|${file.lastModified}`)
  const buf = new Uint8Array(meta.byteLength + head.byteLength)
  buf.set(meta, 0)
  buf.set(new Uint8Array(head), meta.byteLength)
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Максимальная длинная сторона сетки масок. */
const MASK_LONG_SIDE = 1440

export function maskGrid(width: number, height: number) {
  const scale = Math.min(1, MASK_LONG_SIDE / Math.max(width, height))
  return { maskW: Math.max(2, Math.round(width * scale)), maskH: Math.max(2, Math.round(height * scale)) }
}

export async function probeVideo(file: File, id: string): Promise<VideoAsset> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('В файле нет видеодорожки')
    if (!(await track.canDecode())) {
      throw new Error(`Браузер не умеет декодировать кодек «${(await track.getCodec()) ?? 'неизвестный'}»`)
    }
    const [width, height, duration, audio, codec, fp] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      input.computeDuration(),
      input.getPrimaryAudioTrack(),
      track.getCodec(),
      fingerprint(file),
    ])
    // Таблица времён всех кадров (только метаданные пакетов — быстро даже для длинных роликов)
    const times: number[] = []
    for await (const p of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
      times.push(p.timestamp)
    }
    times.sort((a, b) => a - b)
    const frameTimes = Float64Array.from(times)
    const span = frameTimes.length > 1 ? frameTimes[frameTimes.length - 1] - frameTimes[0] : 0
    const fps = frameTimes.length > 1 && span > 0 ? (frameTimes.length - 1) / span : 30
    return {
      kind: 'video',
      id,
      file,
      url: URL.createObjectURL(file),
      name: file.name,
      width,
      height,
      duration,
      fps,
      frameCount: frameTimes.length,
      frameTimes,
      ...maskGrid(width, height),
      codec,
      hasAudio: !!audio,
      fingerprint: fp,
    }
  } finally {
    input.dispose()
  }
}

export function formatTime(t: number, fps?: number) {
  if (!Number.isFinite(t)) t = 0
  if (fps) return formatTC(t, fps)
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatDuration(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '—'
  if (sec < 60) return `${Math.ceil(sec)} с`
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m} мин ${s} с`
}
