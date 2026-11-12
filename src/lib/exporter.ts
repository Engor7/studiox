/// Покадровый экспорт: общий рендер, последовательные декодеры, потоковый MP4 с заголовком в начале.
import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSource,
  Input, Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_VERY_HIGH, StreamTarget,
  VideoSampleSink, WebMOutputFormat, canEncodeVideo, type VideoSample,
} from 'mediabunny'
import { FrameRenderer } from '../render/FrameRenderer'
import type { SceneVideo } from '../render/types'
import { canSupersample, codecTitle, type ExportCodec, type FrameSize } from './exportPresets'
import { frameAt } from './frames'
import { audible, outputSize, projectDuration, srcTime } from './project'
import { effectiveWindow, isVisibleAt } from './tree'
import { ensureFonts } from './text'
import { scheduleVolume, volumeNow, volumePoints } from './volume'
import type { Asset, Clip, Project, SourceClip, Subject, VideoClip } from './types'

export type ExportFormat = 'mp4' | 'webm-alpha'
export type ExportPhase = 'prepare' | 'audio' | 'frames' | 'finish'
export interface ExportProgress {
  phase: ExportPhase
  frame: number
  frames: number
  fps: number
  elapsed: number
  eta: number | null
  bytes: number
}
export type ExportWritable = Pick<FileSystemWritableFileStream, 'write' | 'close' | 'abort'>
export interface ExportOptions {
  project: Project
  clips: Clip[]
  assets: Record<string, Asset>
  subjects: Subject[]
  format: ExportFormat
  quality?: 'high' | 'max'
  size?: FrameSize
  codec?: ExportCodec
  bitrate?: number
  audioBitrate?: number
  audio?: boolean
  range?: { a: number; b: number }
  supersample?: boolean
  writable?: ExportWritable
  fileName?: string
  onProgress: (p: ExportProgress) => void
  /** Получатель закрывает прошлый bitmap. Без получателя кадр не копируется */
  onThumbnail?: (bitmap: ImageBitmap) => void
}
export interface ExportResult extends FrameSize {
  blob: Blob | null
  fileName: string
  bytes: number
  elapsed: number
  codec: ExportCodec
  bitrate: number
  frames: number
}
export interface ExportJob {
  promise: Promise<ExportResult>
  cancel: () => void
}
const SAMPLE_RATE = 48000
export const checkExportCodec = (codec: ExportCodec, size: FrameSize, fps: number, bitrate: number) =>
  canEncodeVideo(codec, { ...size, frameRate: fps, bitrate })

/** Сведение звука всех слоёв (видео со звуком и звуковых) в один стерео-буфер. */
async function mixAudio(clips: Clip[], assets: Record<string, Asset>, duration: number, fps: number, offset: number, cancelled: () => boolean) {
  const withAudio = clips.filter((c): c is SourceClip => audible(clips, c, assets))
  if (!withAudio.length) return null
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * SAMPLE_RATE)), SAMPLE_RATE)
  for (const c of withAudio) {
    const rangeStart = offset
    const asset = assets[c.assetId]
    if (asset?.kind !== 'video' && asset?.kind !== 'audio') continue
    const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
    try {
      const track = await input.getPrimaryAudioTrack()
      if (!track || !(await track.canDecode())) continue
      const gain = ctx.createGain()
      const volume = ctx.createGain()
      // Окно с учётом групп: вне окна группы слой не слышен
      const [windowStart, windowEnd] = effectiveWindow(clips, c)
      const start = Math.max(offset, windowStart), end = Math.min(offset + duration, windowEnd)
      if (end <= start) continue
      // Короткое нарастание / затухание на краях клипа — без щелчков на склейках
      const fade = Math.min(0.004, (end - start) / 4)
      gain.gain.setValueAtTime(0, start - offset)
      gain.gain.linearRampToValueAtTime(1, start - offset + fade)
      gain.gain.setValueAtTime(1, end - offset - fade)
      gain.gain.linearRampToValueAtTime(0, end - offset)
      // Громкость — то же расписание, что и при воспроизведении
      scheduleVolume(volume.gain, volumePoints(c, fps), (T) => T - offset, 0, volumeNow(c, Math.max(c.start, offset), fps))
      gain.connect(volume).connect(ctx.destination)
      for await (const wb of new AudioBufferSink(track).buffers(c.srcIn + (start - c.start), c.srcIn + (end - c.start))) {
        if (cancelled()) return null
        let when = c.start + (wb.timestamp - c.srcIn)
        let offset = 0
        if (when < start) {
          offset = start - when
          when = start
        }
        if (offset >= wb.buffer.duration || when >= end) continue
        const node = ctx.createBufferSource()
        node.buffer = wb.buffer
        node.connect(gain)
        node.start(when - rangeStart, offset)
        node.stop(end - rangeStart)
      }
    } finally {
      input.dispose()
    }
  }
  return ctx.startRendering()
}

export function startExport(opts: ExportOptions): ExportJob {
  let cancelled = false
  let output: Output | null = null
  let cancelling: Promise<void> | null = null
  const cancelOutput = () => cancelling ??= output?.cancel().catch(() => {}) ?? Promise.resolve()
  const checkCancel = () => { if (cancelled) throw new Error('Экспорт отменён') }

  const promise = (async (): Promise<ExportResult> => {
    const started = performance.now()
    const { project, clips, assets, subjects } = opts
    const alpha = opts.format === 'webm-alpha'
    const size = opts.size ?? outputSize(project)
    const { width: W, height: H } = size
    const codec = alpha ? 'vp9' : opts.codec ?? 'avc'
    const fps = project.fps || 30
    const length = projectDuration(clips)
    const first = opts.range ? Math.max(0, Math.round(opts.range.a * fps)) : 0
    const last = opts.range ? Math.min(Math.round(length * fps), Math.round(opts.range.b * fps)) : Math.round(length * fps)
    const frames = Math.max(1, last - first)
    const offset = first / fps, duration = frames / fps
    let comp: FrameRenderer | null = null
    const inputs = new Map<string, Input>()
    const readers = new Map<string, { it: AsyncGenerator<VideoSample | null>; cur: VideoSample | null; key: number }>()
    let bytes = 0, encodedBytes = 0
    let frame = 0, phase: ExportPhase = 'prepare'
    let frameStart = 0, nextThumbnail = 0
    let encoding = false
    let thumbnail: Promise<void> | null = null
    const samples: { t: number; n: number }[] = []
    const report = () => {
      const now = performance.now()
      while (samples.length > 1 && samples[1].t < now - 2500) samples.shift()
      const a = samples[0]
      const speed = a && now > a.t ? (frame - a.n) * 1000 / (now - a.t) : 0
      opts.onProgress({ phase, frame, frames, fps: speed, elapsed: (now - started) / 1000,
        eta: frameStart && now - frameStart >= 1000 && speed > 0 ? (frames - frame) / speed : null,
        bytes: opts.writable ? bytes : encodedBytes })
    }
    const heartbeat = setInterval(report, 250)
    try {
      if (length <= 0 || last <= first) throw new Error('В выбранном отрезке нет кадров')
      if (![W, H].every((v) => Number.isInteger(v) && v >= 16 && v <= 4096 && v % 2 === 0)) throw new Error('Размер кадра должен быть чётным, от 16 до 4096')
      if (opts.supersample && !canSupersample(size)) throw new Error('Улучшенный рендер доступен для размера до 2K')
      report()
      await ensureFonts(clips)
      checkCancel()
      if (opts.codec || opts.bitrate) {
        if (!await checkExportCodec(codec, size, fps, opts.bitrate ?? 10e6)) throw new Error(`${codecTitle(codec)} недоступен для ${W}×${H} при ${fps} к/с. Выбери другой кодек или меньше размер`)
        checkCancel()
      }
      const format = alpha ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: opts.writable ? 'reserve' : 'in-memory' })
      const bufferTarget = opts.writable ? null : new BufferTarget()
      const writable = opts.writable
      // close выполняем после проверки отмены: cancel у StreamTarget тоже закрывает поток.
      const target = bufferTarget ?? new StreamTarget(new WritableStream({
        write: async (chunk) => {
          checkCancel()
          await writable!.write(chunk)
          bytes = Math.max(bytes, chunk.position + chunk.data.byteLength)
        },
      }), { chunked: true, chunkSize: 1 << 20 })
      output = new Output({ format, target })
      const canvas = new OffscreenCanvas(W, H)
      comp = new FrameRenderer(canvas, { alpha })
      const quality = opts.quality === 'max' ? QUALITY_VERY_HIGH : QUALITY_HIGH
      const video = new CanvasSource(canvas, {
        codec, ...(opts.bitrate === undefined ? { quality } : { bitrate: opts.bitrate }),
        alpha: alpha ? 'keep' : 'discard', keyFrameInterval: 2,
        onEncodedPacket: (packet) => { encodedBytes += packet.byteLength },
      })
      output.addVideoTrack(video, { frameRate: fps, maximumPacketCount: frames })
      phase = 'audio'
      report()
      const mixed = opts.audio === false ? null : await mixAudio(clips, assets, duration, fps, offset, () => cancelled)
      checkCancel()
      const audio = mixed ? new AudioBufferSource({ codec: alpha ? 'opus' : 'aac',
        ...(opts.audioBitrate === undefined ? { quality: QUALITY_HIGH } : { bitrate: opts.audioBitrate }),
        onEncodedPacket: (packet) => { encodedBytes += packet.byteLength },
      }) : null
      if (audio) output.addAudioTrack(audio, { maximumPacketCount: Math.ceil(duration * 100 * 1.34) + 2 })
      encoding = true
      await output.start()
      if (audio && mixed) {
        await audio.add(mixed)
        audio.close()
      }
      encoding = false
      checkCancel()

      const videoClips = clips.filter((c): c is VideoClip => c.kind === 'video')
      for (const c of videoClips) {
        checkCancel()
        const asset = assets[c.assetId]
        if (asset?.kind !== 'video') continue
        let input = inputs.get(asset.id)
        if (!input) {
          input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
          inputs.set(asset.id, input)
        }
        const track = await input.getPrimaryVideoTrack()
        if (!track) continue
        const times: number[] = []
        for (let n = 0; n < frames; n++) {
          const t = offset + n / fps + 1e-6
          if (isVisibleAt(clips, c, t)) times.push(Math.max(0, srcTime(c, t)))
        }
        readers.set(c.id, { it: new VideoSampleSink(track).samplesAtTimestamps(times), cur: null, key: 0 })
      }
      phase = 'frames'
      frameStart = performance.now()
      samples.push({ t: frameStart, n: 0 })
      report()
      for (let n = 0; n < frames; n++) {
        checkCancel()
        const t = offset + n / fps + 1e-6
        for (const c of videoClips) {
          if (!isVisibleAt(clips, c, t)) continue
          const r = readers.get(c.id)
          if (!r) continue
          const next = await r.it.next()
          if (!next.done && next.value) {
            r.cur?.close()
            r.cur = next.value
            r.key++
          }
        }
        const source = (c: VideoClip): SceneVideo | null => {
          const r = readers.get(c.id)
          const asset = assets[c.assetId]
          if (!r?.cur || asset?.kind !== 'video') return null
          return { image: r.cur.toCanvasImageSource(), key: r.key,
            frame: frameAt(asset.frameTimes, r.cur.timestamp + 1e-4), width: r.cur.displayWidth, height: r.cur.displayHeight }
        }
        comp.render({ project, clips, assets, subjects, time: t, W, H, video: source, supersample: opts.supersample })
        // Копирование начинается до кодирования и не задерживает цикл кадров.
        if (opts.onThumbnail && !thumbnail && performance.now() >= nextThumbnail) {
          nextThumbnail = performance.now() + 1000
          const k = Math.min(240 / W, 136 / H, 1)
          thumbnail = createImageBitmap(canvas, { resizeWidth: Math.max(1, Math.round(W * k)), resizeHeight: Math.max(1, Math.round(H * k)), resizeQuality: 'low' })
            .then((bitmap) => { if (cancelled) bitmap.close(); else opts.onThumbnail!(bitmap) })
            .catch(() => {})
            .finally(() => { thumbnail = null })
        }
        encoding = true
        await video.add(n / fps, 1 / fps)
        encoding = false
        frame = n + 1
        report()
        const now = performance.now()
        if (now - samples[samples.length - 1].t >= 100) samples.push({ t: now, n: frame })
      }
      checkCancel()
      phase = 'finish'
      report()
      encoding = true
      video.close()
      await output.finalize()
      encoding = false
      checkCancel()
      if (writable) await writable.close()
      const buffer = bufferTarget?.buffer
      if (!writable && !buffer) throw new Error('Пустой результат экспорта')
      const blob = buffer ? new Blob([buffer], { type: format.mimeType }) : null
      bytes = blob?.size ?? bytes
      encodedBytes = bytes
      report()
      const firstVideo = videoClips[0]
      const base = firstVideo ? assets[firstVideo.assetId]?.name.replace(/\.[^.]+$/, '') : null
      return { blob, fileName: opts.fileName ?? `${base ?? 'studiox'}_studiox.${alpha ? 'webm' : 'mp4'}`,
        ...size, bytes, frames, codec, bitrate: opts.bitrate ?? bytes * 8 / duration, elapsed: (performance.now() - started) / 1000 }
    } catch (err) {
      await cancelOutput()
      await opts.writable?.abort().catch(() => {})
      checkCancel()
      if (encoding && !(err instanceof DOMException && ['QuotaExceededError', 'NotAllowedError', 'NotFoundError'].includes(err.name))) {
        throw new Error(`Кодировщик не справился с ${W}×${H} при ${fps} к/с. Попробуй ${codec === 'hevc' ? 'H.264' : 'H.265'} или меньше размер`)
      }
      throw err
    } finally {
      clearInterval(heartbeat)
      await thumbnail
      for (const r of readers.values()) {
        r.cur?.close()
        await r.it.return(undefined).catch(() => {})
      }
      for (const i of inputs.values()) i.dispose()
      comp?.dispose()
    }
  })()
  return { promise, cancel: () => { cancelled = true; void cancelOutput() } }
}
