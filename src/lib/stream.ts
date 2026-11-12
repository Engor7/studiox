/// Потоки для воспроизведения без <video>: кадры декодируются через WebCodecs (mediabunny) с запасом вперёд,
/// звук — кусками в Web Audio точно по расписанию. Часы таймлайна — звуковой движок, поэтому склейки
/// совпадают до кадра и до сэмпла, а несколько слоёв одного видео не мешают друг другу.
import { isDynamic } from './behaviors'
import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, type InputAudioTrack, type InputVideoTrack, type WrappedAudioBuffer, type WrappedCanvas } from 'mediabunny'
import { scheduleVolume, volumePoints, volumeNow } from './volume'
import type { SoundAsset, SourceClip, VideoAsset, VideoClip } from './types'

interface Media {
  video: InputVideoTrack | null
  audio: InputAudioTrack | null
}

const media = new Map<string, Promise<Media>>()

/** Другой проект: те же id могут значить другие файлы. */
export const closeMedia = () => media.clear()

/** Дорожки файла (открываются один раз на видео). */
function openMedia(asset: SoundAsset): Promise<Media> {
  let m = media.get(asset.id)
  if (!m) {
    m = (async () => {
      const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
      const video = asset.kind === 'video' ? await input.getPrimaryVideoTrack() : null
      const audio = asset.hasAudio ? await input.getPrimaryAudioTrack() : null
      return {
        video: video && (await video.canDecode()) ? video : null,
        audio: audio && (await audio.canDecode()) ? audio : null,
      }
    })()
    m.catch(() => media.delete(asset.id))
    media.set(asset.id, m)
  }
  return m
}

/** Сколько кадров декодировать вперёд */
const AHEAD = 5
/** Длинная сторона кадра при воспроизведении (4K декодируется, но в превью не нужен) */
const MAX_SIDE = 1920

/** Кадры одного клипа: [from, to) секунд исходника, по порядку, с запасом вперёд. */
export class VideoStream {
  private iter: AsyncGenerator<WrappedCanvas, void, unknown> | null = null
  private queue: WrappedCanvas[] = []
  private cur: WrappedCanvas | null = null
  private pulling = false
  private done = false
  private closed = false
  failed = false

  constructor(
    readonly clip: VideoClip,
    asset: VideoAsset,
    from: number,
    to: number,
    private onFrame: () => void,
  ) {
    const k = Math.min(1, MAX_SIDE / Math.max(asset.width, asset.height))
    void openMedia(asset)
      .then((m) => {
        if (this.closed) return
        if (!m.video) {
          this.failed = true
          return
        }
        // Свой пул холстов у каждого потока: кадры в очереди и на экране не перезаписываются
        const sink = new CanvasSink(m.video, {
          width: Math.max(2, Math.round(asset.width * k)),
          height: Math.max(2, Math.round(asset.height * k)),
          fit: 'fill',
          poolSize: AHEAD + 3,
        })
        this.iter = sink.canvases(from, to)
        this.pump()
      })
      .catch(() => (this.failed = true))
  }

  private pump() {
    if (this.pulling || this.closed || this.done || !this.iter || this.queue.length >= AHEAD) return
    this.pulling = true
    this.iter.next().then(
      (r) => {
        this.pulling = false
        if (this.closed) return
        if (r.done) this.done = true
        else {
          this.queue.push(r.value)
          if (!this.cur && this.queue.length === 1) this.onFrame()
        }
        this.pump()
      },
      () => {
        this.pulling = false
        this.failed = true
      },
    )
  }

  /** Первый кадр готов (или показывать нечего) — можно запускать часы. */
  get ready() {
    return this.failed || this.done || !!this.cur || this.queue.length > 0
  }

  /** Кадр для момента t (секунды исходника): последний, что начался не позже t. Никогда — кадр вне [from, to). */
  frame(t: number): WrappedCanvas | null {
    while (this.queue.length && (this.queue[0].timestamp <= t + 1e-4 || !this.cur)) this.cur = this.queue.shift()!
    this.pump()
    return this.cur
  }

  close() {
    this.closed = true
    this.queue = []
    this.cur = null
    void this.iter?.return(undefined).catch(() => {})
  }
}

/** Насколько вперёд планировать звук, с */
const AUDIO_AHEAD = 1.5
/** Нарастание / затухание звука на краях клипа — без щелчков на склейках */
const EDGE = 0.004

/**
 * Звук одного клипа: куски декодируются и ставятся в расписание Web Audio точно на свои моменты.
 * Время таймлайна T звучит в момент контекста base + (T − t0).
 */
export class AudioStream {
  private iter: AsyncGenerator<WrappedAudioBuffer, void, unknown> | null = null
  private nodes = new Set<AudioBufferSourceNode>()
  private pending: WrappedAudioBuffer[] = []
  private base: number | null = null
  private closed = false
  private done = false
  private edge: GainNode
  private out: GainNode
  /** Откуда брать громкость: при её правке во время воспроизведения поток не пересоздаётся */
  private volumeClip: SourceClip

  constructor(
    private ctx: AudioContext,
    readonly clip: SourceClip,
    asset: SoundAsset,
    private t0: number,
    from: number,
    to: number,
    private fps: number,
    /** Окно клипа с учётом групп: вне него клип не слышен */
    private win: [number, number] = [clip.start, clip.start + clip.duration],
  ) {
    this.volumeClip = clip
    this.edge = ctx.createGain()
    this.out = ctx.createGain()
    this.out.gain.value = Math.max(0, volumeNow(clip, Math.max(clip.start, t0), fps))
    this.edge.connect(this.out).connect(ctx.destination)
    void openMedia(asset)
      .then((m) => {
        if (this.closed) return
        if (!m.audio) {
          this.done = true
          return
        }
        this.iter = new AudioBufferSink(m.audio).buffers(from, to)
        void this.run()
      })
      .catch(() => (this.done = true))
  }

  /** Первые куски звука уже декодированы — можно запускать часы. */
  get ready() {
    return this.done || this.pending.length > 0 || this.base !== null
  }

  private at(T: number) {
    return this.base! + (T - this.t0)
  }

  /** Часы запущены: момент контекста, в который звучит t0. */
  begin(base: number) {
    if (this.base !== null) return
    this.base = base
    const s = Math.max(this.win[0], this.t0)
    const e = this.win[1]
    const g = this.edge.gain
    if (e - s > EDGE * 2) {
      g.setValueAtTime(0, this.at(s))
      g.linearRampToValueAtTime(1, this.at(s) + EDGE)
      g.setValueAtTime(1, this.at(e) - EDGE)
      g.linearRampToValueAtTime(0, this.at(e))
    }
    this.applyVolume()
    for (const wb of this.pending) this.schedule(wb)
    this.pending = []
  }

  private async run() {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    try {
      for await (const wb of this.iter!) {
        if (this.closed) break
        if (this.base === null) this.pending.push(wb)
        else this.schedule(wb)
        // Не уходим вперёд дальше, чем нужно: расписание держим на AUDIO_AHEAD секунд
        while (!this.closed) {
          if (this.base === null ? this.pending.length < 24 : this.at(this.toTimeline(wb.timestamp)) < this.ctx.currentTime + AUDIO_AHEAD) break
          await sleep(120)
        }
      }
    } catch {
      // поток закрыт или не декодируется — просто без звука
    }
    this.done = true
  }

  private toTimeline(srcT: number) {
    return this.clip.start + (srcT - this.clip.srcIn)
  }

  private schedule(wb: WrappedAudioBuffer) {
    const [a, end] = this.win
    let T = this.toTimeline(wb.timestamp)
    let offset = 0
    if (T < a) {
      offset = a - T
      T = a
    }
    let when = this.at(T)
    const now = this.ctx.currentTime
    if (when < now) {
      offset += now - when
      when = now
    }
    if (offset >= wb.buffer.duration - 1e-4 || T >= end) return
    const node = this.ctx.createBufferSource()
    node.buffer = wb.buffer
    node.connect(this.edge)
    node.start(when, offset)
    node.stop(this.at(end))
    this.nodes.add(node)
    node.onended = () => {
      node.disconnect()
      this.nodes.delete(node)
    }
  }

  /** Громкость клипа поменялась (значение или ключи): расписание громкости — заново от текущего момента. */
  setClip(clip: SourceClip) {
    this.volumeClip = clip
    this.applyVolume()
  }

  private applyVolume() {
    if (this.base === null) return
    const c = this.volumeClip
    const now = this.ctx.currentTime
    const param = this.out.gain
    const T = this.t0 + Math.max(0, now - this.base)
    // Анимации нет — короткое сглаживание, чтобы движение ползунка не щёлкало
    if (!isDynamic(c.props.volume)) {
      param.cancelScheduledValues(now)
      param.setTargetAtTime(Math.max(0, c.props.volume.v as number), now, 0.01)
      return
    }
    scheduleVolume(param, volumePoints(c, this.fps), this.at.bind(this), now, volumeNow(c, T, this.fps))
  }

  close() {
    this.closed = true
    this.pending = []
    // Сначала мягко гасим (иначе остановка щёлкнет), потом останавливаем
    const now = this.ctx.currentTime
    const g = this.out.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(0, now + 0.012)
    const nodes = [...this.nodes]
    this.nodes.clear()
    setTimeout(() => {
      for (const n of nodes) {
        try {
          n.stop()
        } catch {}
        n.disconnect()
      }
      this.edge.disconnect()
      this.out.disconnect()
    }, 40)
    void this.iter?.return(undefined).catch(() => {})
  }
}
