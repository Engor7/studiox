/// Окно субтитров читает исходные кадры тем же декодером, что экспорт: HTML video может иначе преобразовать цвет.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny'
import { frameAt } from './frames'
import type { SceneVideo } from '../render/types'
import type { VideoAsset } from './types'

export class SubtitleFrames {
  private readers = new Map<string, { input: Input; sink: Promise<VideoSampleSink | null>; sample: VideoSample | null; frame: number; job: Promise<SceneVideo | null> }>()
  private closed = false

  get(asset: VideoAsset, time: number): Promise<SceneVideo | null> {
    if (this.closed) return Promise.resolve(null)
    let r = this.readers.get(asset.id)
    if (!r) {
      const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
      r = { input, sink: input.getPrimaryVideoTrack().then(t => t ? new VideoSampleSink(t) : null), sample: null, frame: -1, job: Promise.resolve(null) }
      this.readers.set(asset.id, r)
    }
    const reader = r, frame = frameAt(asset.frameTimes, time)
    reader.job = reader.job.then(async () => {
      if (this.closed) return null
      if (reader.frame !== frame) {
        const sink = await reader.sink
        if (!sink || this.closed) return null
        const sample = await sink.getSample(Math.max(0, time))
        if (this.closed) { sample?.close(); return null }
        reader.sample?.close(); reader.sample = sample; reader.frame = frame
      }
      const s = reader.sample
      return s ? { image: s.toCanvasImageSource(), key: `${asset.id}:${frame}`, frame, width: s.displayWidth, height: s.displayHeight } : null
    })
    return reader.job
  }

  dispose() {
    if (this.closed) return
    this.closed = true
    for (const r of this.readers.values()) void Promise.allSettled([r.job, r.sink]).then(() => { r.sample?.close(); r.input.dispose() })
    this.readers.clear()
  }
}
