/// Потоки для воспроизведения без <video>: кадры декодируются через WebCodecs (mediabunny) с запасом вперёд,
/// звук — кусками в Web Audio точно по расписанию. Часы таймлайна — звуковой движок, поэтому склейки
/// совпадают до кадра и до сэмпла, а несколько слоёв одного видео не мешают друг другу.
import { ALL_FORMATS, BlobSource, CanvasSink, Input, type InputAudioTrack, type InputVideoTrack, type WrappedCanvas } from 'mediabunny'
import { AudioChain } from './audioChain'
import { clipTime, srcTime } from './project'
import { clipSound, type ClipSound } from './timeStretch'
import type { SoundAsset, SourceClip, VideoAsset, VideoClip } from './types'

interface Media {
  video: InputVideoTrack | null
  audio: InputAudioTrack | null
}

const media = new Map<string, Promise<Media>>()

/** Другой проект: те же id могут значить другие файлы. */
export const closeMedia = () => media.clear()
/** Файла больше нет в проекте. */
export const dropMedia = (assetId: string) => media.delete(assetId)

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

/** Моменты исходника, которые покажут кадры проекта на отрезке [from, to) исходника. */
function* shownTimes(c: VideoClip, from: number, to: number, fps: number) {
  for (let n = Math.floor(clipTime(c, from) * fps + 1e-3); ; n++) {
    const t = srcTime(c, n / fps + 1e-6)
    if (t >= to) return
    yield Math.max(from, t) + 1e-4
  }
}

/** Кадры одного клипа: [from, to) секунд исходника, по порядку, с запасом вперёд. */
export class VideoStream {
  private iter: AsyncGenerator<WrappedCanvas | null, void, unknown> | null = null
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
    /** Частота проекта: ускоренному клипу отдаются только кадры, которые будут показаны, — лишние не рисуются на холст */
    fps = 0,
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
        this.iter = fps && clip.speed > 1 ? sink.canvasesAtTimestamps(shownTimes(clip, from, to, fps)) : sink.canvases(from, to)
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
        else if (r.value) {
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

/**
 * Звук одного клипа: куски декодируются и ставятся в расписание Web Audio точно на свои моменты.
 * Время таймлайна T звучит в момент контекста base + (T − t0). Куски идут в звуковую цепочку слоя (lib/audioChain.ts).
 */
export class AudioStream {
  private iter: AsyncGenerator<ClipSound, void, unknown> | null = null
  private nodes = new Set<AudioBufferSourceNode>()
  private pending: ClipSound[] = []
  private base: number | null = null
  private closed = false
  private done = false
  private chain: AudioChain

  constructor(
    private ctx: AudioContext,
    readonly clip: SourceClip,
    asset: SoundAsset,
    private t0: number,
    /** С какого момента таймлайна заводить звук */
    from: number,
    fps: number,
    /** Окно клипа с учётом групп: вне него клип не слышен */
    private win: [number, number] = [clip.start, clip.start + clip.duration],
    /** Куда идёт звук: мастер воспроизведения */
    dest: AudioNode = ctx.destination,
  ) {
    this.chain = new AudioChain(ctx, clip, fps)
    this.chain.output.connect(dest)
    void openMedia(asset)
      .then((m) => {
        if (this.closed) return
        if (!m.audio) {
          this.done = true
          return
        }
        this.iter = clipSound(m.audio, clip, from, this.win[1])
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
    this.chain.start(this.at.bind(this), Math.max(this.win[0], this.t0), this.win[1], this.ctx.currentTime)
    for (const s of this.pending) this.schedule(s)
    this.pending = []
  }

  private async run() {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    try {
      for await (const s of this.iter!) {
        if (this.closed) break
        if (this.base === null) this.pending.push(s)
        else this.schedule(s)
        // Не уходим вперёд дальше, чем нужно: расписание держим на AUDIO_AHEAD секунд
        while (!this.closed) {
          if (this.base === null ? this.pending.length < 24 : this.at(s.at) < this.ctx.currentTime + AUDIO_AHEAD) break
          await sleep(120)
        }
      }
    } catch {
      // поток закрыт или не декодируется — просто без звука
    }
    this.done = true
  }

  private schedule({ at, buffer }: ClipSound) {
    const [a, end] = this.win
    let T = at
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
    if (offset >= buffer.duration - 1e-4 || T >= end) return
    const node = this.ctx.createBufferSource()
    node.buffer = buffer
    node.connect(this.chain.input)
    node.start(when, offset)
    // Кусок останавливается ровно на своём конце: иначе при пересчёте частоты (файл 44,1 кГц, контекст 48 кГц)
    // его последний кадр звучит вместе с первым кадром следующего — одиночный выброс, щелчок на каждом стыке
    node.stop(Math.min(this.at(end), when + buffer.duration - offset))
    this.nodes.add(node)
    node.onended = () => {
      node.disconnect()
      this.nodes.delete(node)
    }
  }

  /** Звук слоя поменялся (громкость, панорама, эффекты, появление): расписание — заново от текущего момента, поток тот же. */
  setClip(clip: SourceClip) {
    if (!this.closed) this.chain.update(clip, this.ctx.currentTime)
  }

  close() {
    this.closed = true
    this.pending = []
    // Сначала мягко гасим (иначе остановка щёлкнет), потом останавливаем
    this.chain.close()
    const nodes = [...this.nodes]
    this.nodes.clear()
    setTimeout(() => {
      for (const n of nodes) {
        try {
          n.stop()
        } catch {}
        n.disconnect()
      }
    }, 40)
    void this.iter?.return(undefined).catch(() => {})
  }
}
