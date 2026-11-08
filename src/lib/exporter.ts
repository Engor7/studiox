/// Экспорт проекта: покадровая сборка слоёв композитором → H.264/VP9, звук видеослоёв сводится в один трек.
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_VERY_HIGH,
  VideoSampleSink,
  WebMOutputFormat,
  type VideoSample,
} from 'mediabunny'
import { FrameRenderer } from '../render/FrameRenderer'
import type { SceneVideo } from '../render/types'
import { frameAt } from './frames'
import { audible, projectDuration, srcTime } from './project'
import { effectiveWindow, isVisibleAt } from './tree'
import { scheduleVolume, volumeNow, volumePoints } from './volume'
import type { Asset, Clip, Project, SourceClip, Subject, VideoAsset, VideoClip } from './types'

export type ExportFormat = 'mp4' | 'webm-alpha'

export interface ExportOptions {
  project: Project
  clips: Clip[]
  assets: Record<string, Asset>
  subjects: Subject[]
  format: ExportFormat
  quality: 'high' | 'max'
  onProgress: (p: number) => void
}

export interface ExportJob {
  promise: Promise<{ blob: Blob; fileName: string }>
  cancel: () => void
}

const SAMPLE_RATE = 48000

/** Сведение звука всех слоёв (видео со звуком и звуковых) в один стерео-буфер. */
async function mixAudio(clips: Clip[], assets: Record<string, Asset>, duration: number, fps: number, cancelled: () => boolean) {
  const withAudio = clips.filter((c): c is SourceClip => audible(clips, c, assets))
  if (!withAudio.length) return null
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * SAMPLE_RATE)), SAMPLE_RATE)
  for (const c of withAudio) {
    const asset = assets[c.assetId] as VideoAsset
    const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
    try {
      const track = await input.getPrimaryAudioTrack()
      if (!track || !(await track.canDecode())) continue
      const gain = ctx.createGain()
      const volume = ctx.createGain()
      // Окно с учётом групп: вне окна группы слой не слышен
      const [start, end] = effectiveWindow(clips, c)
      if (end <= start) continue
      // Короткое нарастание / затухание на краях клипа — без щелчков на склейках
      const fade = Math.min(0.004, (end - start) / 4)
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(1, start + fade)
      gain.gain.setValueAtTime(1, end - fade)
      gain.gain.linearRampToValueAtTime(0, end)
      // Громкость — то же расписание, что и при воспроизведении
      scheduleVolume(volume.gain, volumePoints(c, fps), (T) => T, 0, volumeNow(c, c.start, fps))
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
        node.start(when, offset)
        node.stop(end)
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

  const promise = (async () => {
    const { project, clips, assets, subjects } = opts
    const alpha = opts.format === 'webm-alpha'
    const W = project.width
    const H = project.height
    const fps = project.fps || 30
    const duration = projectDuration(clips)
    if (duration <= 0) throw new Error('Проект пуст')
    const frames = Math.max(1, Math.round(duration * fps))

    const format = alpha ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' })
    const target = new BufferTarget()
    output = new Output({ format, target })
    const canvas = new OffscreenCanvas(W, H)
    const comp = new FrameRenderer(canvas, { alpha })
    const quality = opts.quality === 'max' ? QUALITY_VERY_HIGH : QUALITY_HIGH
    const video = new CanvasSource(canvas, { codec: alpha ? 'vp9' : 'avc', quality, alpha: alpha ? 'keep' : 'discard', keyFrameInterval: 2 })
    output.addVideoTrack(video, { frameRate: fps })

    const videoClips = clips.filter((c): c is VideoClip => c.kind === 'video')
    const mixed = await mixAudio(clips, assets, duration, fps, () => cancelled)
    const audio = mixed ? new AudioBufferSource({ codec: alpha ? 'opus' : 'aac', quality: QUALITY_HIGH }) : null
    if (audio) output.addAudioTrack(audio)
    await output.start()
    if (audio && mixed) {
      await audio.add(mixed)
      audio.close()
    }

    // Для каждого видеослоя — свой последовательный декодер по нужным моментам исходника
    const inputs = new Map<string, Input>()
    const readers = new Map<string, { it: AsyncGenerator<VideoSample | null>; cur: VideoSample | null; key: number }>()
    const frameIndices = (c: VideoClip) => {
      const out: number[] = []
      for (let n = 0; n < frames; n++) if (isVisibleAt(clips, c, n / fps + 1e-6)) out.push(n)
      return out
    }
    for (const c of videoClips) {
      const asset = assets[c.assetId] as VideoAsset | undefined
      if (!asset) continue
      let input = inputs.get(asset.id)
      if (!input) {
        input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
        inputs.set(asset.id, input)
      }
      const track = await input.getPrimaryVideoTrack()
      if (!track) continue
      const times = frameIndices(c).map((n) => Math.max(0, srcTime(c, n / fps + 1e-6)))
      readers.set(c.id, { it: new VideoSampleSink(track).samplesAtTimestamps(times), cur: null, key: 0 })
    }

    try {
      for (let n = 0; n < frames; n++) {
        if (cancelled) throw new Error('Экспорт отменён')
        const t = n / fps + 1e-6
        // Подтягиваем кадры активных видеослоёв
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
          const asset = assets[c.assetId] as VideoAsset | undefined
          if (!r?.cur || !asset) return null
          const img = r.cur.toCanvasImageSource()
          return {
            image: img,
            key: r.key,
            frame: frameAt(asset.frameTimes, r.cur.timestamp + 1e-4),
            width: r.cur.displayWidth,
            height: r.cur.displayHeight,
          }
        }
        comp.render({ project, clips, assets, subjects, time: t, W, H, video: source })
        await video.add(n / fps, 1 / fps)
        opts.onProgress((n + 1) / frames)
      }
      video.close()
      await output.finalize()
    } finally {
      for (const r of readers.values()) {
        r.cur?.close()
        void r.it.return(undefined)
      }
      for (const i of inputs.values()) i.dispose()
      comp.dispose()
    }
    const buffer = target.buffer
    if (!buffer) throw new Error('Пустой результат экспорта')
    const firstVideo = videoClips[0]
    const base = firstVideo ? (assets[firstVideo.assetId] as VideoAsset | undefined)?.name.replace(/\.[^.]+$/, '') : null
    return { blob: new Blob([buffer], { type: format.mimeType }), fileName: `${base ?? 'studiox'}_studiox.${alpha ? 'webm' : 'mp4'}` }
  })()

  return {
    promise,
    cancel: () => {
      cancelled = true
      void output?.cancel()
    },
  }
}
