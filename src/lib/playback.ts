/// Воспроизведение проекта.
/// На паузе и при перемотке кадр даёт <video> (по одному на видеослой) и кэш перемотки — это мгновенно.
/// При воспроизведении <video> не играют: кадры декодируются потоками WebCodecs с запасом вперёд
/// (следующий клип — заранее), звук ставится в расписание Web Audio, а часы таймлайна идут по звуку.
/// Так склейки точны до кадра и сэмпла, и несколько слоёв одного видео не мешают друг другу —
/// у <video> часы ведёт его собственный звук, и на стыках и при наложении копий он спотыкался.
import { useEditor } from '../store/editor'
import { frameAt, seekTime } from './frames'
import { audible, hasSource, hasVolume, projectDuration, soundPart, srcTime } from './project'
import { chainTail } from './audioChain'
import { loadAudioWorklets } from './audioFx'
import { effectiveHidden, effectiveMuted, effectiveWindow, isVisibleAt } from './tree'
import { renderTime } from './timecode'
import { thumbs } from './thumbs'
import { AudioStream, VideoStream } from './stream'
import { afterCuts, beforeCuts, cutByTracks, keptPieces, type Skips } from './skips'
import type { SceneVideo } from '../render/types'
import type { Clip, SoundAsset, SourceClip, VideoAsset, VideoClip } from './types'

interface Entry {
  el: HTMLVideoElement
  asset: VideoAsset
  /** Растёт с каждым новым показанным кадром */
  key: number
  frame: number
  lastSeek: number
  /** Куда перемотать, когда закончится текущий поиск кадра (перемотки не наслаиваются) */
  pending: number | null
  /** Кадр, который сейчас на экране (для отладки отставания) */
  shown: number
}

/** Запущенное воспроизведение */
interface Engine {
  /** Время таймлайна, с которого пошли часы */
  t0: number
  /** Момент звукового контекста, в который звучит t0 (null — часы по системному времени) */
  base: number | null
  /** performance.now(), соответствующий t0, — для часов без звука */
  p0: number
  started: boolean
  video: Map<string, VideoStream>
  audio: Map<string, AudioStream>
  /** Что в клипах влияет на потоки — если поменялось, потоки пересоздаются */
  keys: Map<string, string>
  /** Какой звук слоя (громкость, панорама, эффекты, появление) уже в расписании */
  volumes: Map<string, string>
  /** Для проверки, что звуковые часы идут */
  lastAudible: number
  lastAudibleAt: number
  /** «Прослушать»: куски слоёв после вырезов по id слоя — из них берутся кадры видео */
  pieces: Map<string, SourceClip[]>
}

/** Что звучит и показывается при воспроизведении: слой (или его кусок после вырезов) и окно, где он слышен. */
interface Playable {
  c: SourceClip
  /** Слой проекта, из которого кусок */
  origin: SourceClip
  win: [number, number]
}

const st = () => useEditor.getState()

/** Всё, что слышит звуковая цепочка слоя. Изменилось — расписание заново от текущего момента, поток тот же. */
const soundKey = (c: SourceClip) => {
  const { effects, props } = soundPart(c)
  return JSON.stringify([c.animIn, c.fadeIn, c.fadeOut, c.fxOn, effects, props])
}

/** За сколько секунд до начала клипа заводить его потоки */
const LOOKAHEAD = 1.2
/** Сколько ждать первых кадров перед стартом часов, мс */
const START_WAIT = 700

/** Что в клипе и его группах влияет на потоки. Окно — с учётом групп: вне него слой не виден и не слышен. */
const streamKey = (clips: Clip[], p: Playable) =>
  `${p.c.assetId}|${p.c.start}|${p.c.duration}|${p.c.srcIn}|${p.c.speed}|${p.c.keepPitch}|${p.win.join()}|${effectiveHidden(clips, p.origin)}|${effectiveMuted(clips, p.origin)}|${hasVolume(p.c)}|${p.c.kind === 'video' && p.c.noAudio}`

class Playback {
  private entries = new Map<string, Entry>()
  private container: HTMLDivElement | null = null
  private raf = 0
  private stopAt: number | null = null
  private listeners = new Set<() => void>()
  private engine: Engine | null = null
  private audio: AudioContext | null = null
  /** Общий выход всех слоёв: через него идёт индикатор уровня */
  private master: GainNode | null = null
  private meters: AnalyserNode[] = []
  private meterData = new Float32Array(2048)
  /** Модуль компрессора и лимитера загружен (или не загрузился): можно строить цепочки */
  private workletsDone = false
  /** Идёт «Прослушать»: часы идут по времени после вырезов, плейхед перескакивает через них */
  private skips: Skips | null = null
  /** Для отладки */
  readonly stats = { thumbFrames: 0, lagSum: 0, lagMax: 0, lagN: 0, streamFrames: 0, missed: 0 }

  /** Время кадра проекта, который показывается сейчас: воспроизведение идёт по кадрам проекта, как экспорт. */
  private frameTime() {
    return renderTime(st().time, st().project.fps || 30)
  }

  /** Подписка на «нужно перерисовать» (новый кадр, перемотка). */
  onFrame(fn: () => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    for (const fn of this.listeners) fn()
  }

  private host() {
    if (!this.container) {
      const d = document.createElement('div')
      d.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;overflow:hidden'
      document.body.appendChild(d)
      this.container = d
    }
    return this.container
  }

  /** Привести набор <video> к текущим видеослоям; при воспроизведении — и потоки. */
  syncClips() {
    const { clips, assets } = st()
    const ids = new Set<string>()
    for (const c of clips) {
      if (c.kind !== 'video') continue
      const asset = assets[c.assetId]
      if (asset?.kind !== 'video') continue
      ids.add(c.id)
      if (this.entries.has(c.id)) continue
      const el = document.createElement('video')
      el.src = asset.url
      el.preload = 'auto'
      el.playsInline = true
      el.muted = true
      el.width = 2
      el.height = 2
      const e: Entry = { el, asset, key: 0, frame: 0, lastSeek: -1, pending: null, shown: 0 }
      const onPresented = (_now: number, meta: VideoFrameCallbackMetadata) => {
        e.key++
        e.frame = frameAt(asset.frameTimes, meta.mediaTime)
        this.emit()
        el.requestVideoFrameCallback(onPresented)
      }
      el.requestVideoFrameCallback(onPresented)
      el.addEventListener('seeked', () => {
        // Пока искали кадр, пользователь утащил плейхед дальше — сразу ищем следующий
        if (e.pending !== null) {
          const next = e.pending
          e.pending = null
          if (Math.abs(next - el.currentTime) > 1e-3) {
            el.currentTime = next
            return
          }
        }
        e.key++
        e.frame = frameAt(asset.frameTimes, el.currentTime)
        this.emit()
      })
      el.addEventListener('loadeddata', () => {
        e.key++
        e.frame = frameAt(asset.frameTimes, el.currentTime)
        this.align(st().time)
        this.emit()
      })
      this.host().appendChild(el)
      this.entries.set(c.id, e)
    }
    for (const [id, e] of this.entries) {
      if (ids.has(id)) continue
      e.el.removeAttribute('src')
      e.el.load()
      e.el.remove()
      this.entries.delete(id)
    }
    if (this.engine) this.updateStreams(this.toPlay(st().time), true)
    else this.align(st().time)
  }

  /** На паузе: поставить каждый <video> на нужный кадр (неактивные — заранее на начало своего клипа). */
  private align(t: number) {
    if (this.engine) return
    for (const c of st().clips) {
      if (c.kind !== 'video') continue
      const e = this.entries.get(c.id)
      if (!e) continue
      const el = e.el
      if (!el.paused) el.pause()
      const target = isVisibleAt(st().clips, c, t) ? srcTime(c, t) : c.srcIn
      const want = seekTime(e.asset.frameTimes, frameAt(e.asset.frameTimes, target + 1e-4), e.asset.fps)
      if (el.readyState < 1 || e.lastSeek === want || Math.abs(el.currentTime - want) <= 1e-3) continue
      e.lastSeek = want
      if (el.seeking) e.pending = want
      else el.currentTime = want
    }
  }

  // ---------------- воспроизведение ----------------

  private ensureAudio() {
    if (!this.audio) {
      try {
        this.audio = new AudioContext({ latencyHint: 'interactive' })
      } catch {
        return null
      }
      const ctx = this.audio
      this.master = ctx.createGain()
      this.master.gain.value = st().project.masterVolume
      this.master.connect(ctx.destination)
      const split = ctx.createChannelSplitter(2)
      this.master.connect(split)
      this.meters = [0, 1].map((i) => {
        const a = ctx.createAnalyser()
        a.fftSize = this.meterData.length
        split.connect(a, i)
        return a
      })
      void loadAudioWorklets(ctx).then(() => (this.workletsDone = true))
    }
    if (this.audio.state === 'suspended') void this.audio.resume().catch(() => {})
    return this.audio
  }

  /** Слои со звуком или кадрами для потоков. При «Прослушать» — их куски между вырезами, во времени после вырезов. */
  private playables(eng: Engine): Playable[] {
    const { clips, assets } = st()
    const sk = this.skips
    const fps = st().project.fps || 30
    const out: Playable[] = []
    eng.pieces.clear()
    for (const c of clips) {
      // Видеослои — кадры и звук, звуковые слои — только звук
      if (!hasSource(c) || effectiveHidden(clips, c)) continue
      const asset = assets[c.assetId]
      if (asset?.kind !== 'video' && asset?.kind !== 'audio') continue
      // Окно с учётом групп: вне окна группы слой не виден и не слышен
      const win = effectiveWindow(clips, c)
      if (!sk || !cutByTracks(clips, c, sk.tracks)) {
        out.push({ c, origin: c, win })
        continue
      }
      const parts = keptPieces(c, win, sk.cuts, sk.join, fps)
      eng.pieces.set(c.id, parts.map((p) => p.clip))
      for (const p of parts) out.push({ c: p.clip, origin: c, win: p.win })
    }
    return out
  }

  /** Время таймлайна → время часов воспроизведения (при «Прослушать» — после вырезов) */
  private toPlay = (t: number) => (this.skips ? afterCuts(this.skips.cuts, t) : t)
  private fromPlay = (v: number) => (this.skips ? beforeCuts(this.skips.cuts, v) : v)

  /** Завести потоки клипов, которые идут сейчас или скоро начнутся; закрыть ненужные. t — время часов. */
  private updateStreams(t: number, recheck = false) {
    const eng = this.engine
    if (!eng) return
    const { clips, assets } = st()
    const ctx = this.audio
    const needed = new Set<string>()
    for (const p of this.playables(eng)) {
      const { c } = p
      const asset = assets[c.assetId] as VideoAsset | SoundAsset
      const [wa, wb] = p.win
      // Реверб и эхо звучат и после конца клипа: поток живёт, пока не отзвучит хвост, как в экспорте
      if (wb + chainTail(c) <= t + 1e-4 || wa > t + LOOKAHEAD || wb <= wa) continue
      needed.add(c.id)
      const key = streamKey(clips, p)
      if (recheck && eng.keys.get(c.id) !== key) this.dropStreams(c.id)
      eng.keys.set(c.id, key)
      const from = Math.max(t, wa, c.start)
      // Начинать поток в хвосте нечего: звука после конца клипа нет
      const inside = t < wb - 1e-4
      if (inside && c.kind === 'video' && asset.kind === 'video' && !eng.video.has(c.id)) eng.video.set(c.id, new VideoStream(c, asset, srcTime(c, from), srcTime(c, wb), () => this.emit(), st().project.fps || 30))
      if (inside && ctx && this.master && this.workletsDone && audible(clips, p.origin, assets) && !eng.audio.has(c.id)) {
        if (eng.started && eng.base === null && ctx.state === 'running') {
          const stamp = ctx.getOutputTimestamp()
          const now = performance.now()
          const sounding = stamp.contextTime && stamp.performanceTime
            ? stamp.contextTime + (now - stamp.performanceTime) / 1000
            : ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)
          // Звук появился после тихого начала: привязываем его к уже идущим часам без скачка времени.
          eng.base = sounding - Math.max(0, (now - eng.p0) / 1000)
          eng.lastAudibleAt = now
        }
        const a = new AudioStream(ctx, c, asset, eng.t0, from, st().project.fps || 30, [wa, wb], this.master)
        if (eng.base !== null) a.begin(eng.base)
        eng.audio.set(c.id, a)
        eng.volumes.set(c.id, soundKey(c))
      }
      // Громкость, панорама и эффекты меняются без пересоздания потока
      const stream = eng.audio.get(c.id)
      if (stream && eng.volumes.get(c.id) !== soundKey(c)) {
        eng.volumes.set(c.id, soundKey(c))
        stream.setClip(c)
      }
    }
    for (const id of [...eng.video.keys(), ...eng.audio.keys()]) if (!needed.has(id)) this.dropStreams(id)
  }

  private dropStreams(id: string) {
    const eng = this.engine
    if (!eng) return
    eng.video.get(id)?.close()
    eng.video.delete(id)
    eng.audio.get(id)?.close()
    eng.audio.delete(id)
    eng.keys.delete(id)
    eng.volumes.delete(id)
  }

  private stopEngine() {
    const eng = this.engine
    if (!eng) return
    for (const v of eng.video.values()) v.close()
    for (const a of eng.audio.values()) a.close()
    this.engine = null
  }

  /** Время таймлайна сейчас. По звуку: какой момент контекста сейчас реально звучит из колонок. */
  private clock(eng: Engine) {
    const ctx = this.audio
    const now = performance.now()
    if (eng.base !== null && ctx && ctx.state === 'running') {
      const ts = ctx.getOutputTimestamp()
      const audible =
        ts.contextTime && ts.performanceTime ? ts.contextTime + (now - ts.performanceTime) / 1000 : ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)
      if (audible !== eng.lastAudible) {
        eng.lastAudible = audible
        eng.lastAudibleAt = now
      }
      // Звуковое устройство встало (нет выхода, сон) — дальше по системному времени
      if (now - eng.lastAudibleAt < 300) return eng.t0 + Math.max(0, audible - eng.base)
      const t = eng.t0 + Math.max(0, eng.lastAudible - eng.base)
      eng.base = null
      eng.t0 = t
      eng.p0 = now
      return t
    }
    return eng.t0 + Math.max(0, (now - eng.p0) / 1000)
  }

  /** Запустить воспроизведение с момента таймлайна from: завести потоки, дождаться первых кадров, пустить часы. */
  private startEngine(from: number) {
    const t = this.toPlay(from)
    this.stopEngine()
    cancelAnimationFrame(this.raf)
    const eng: Engine = {
      t0: t,
      base: null,
      p0: performance.now(),
      started: false,
      video: new Map(),
      audio: new Map(),
      keys: new Map(),
      volumes: new Map(),
      lastAudible: -1,
      lastAudibleAt: performance.now(),
      pieces: new Map(),
    }
    this.engine = eng
    this.updateStreams(t)
    const t0 = performance.now()
    let shownFrame = -1
    const wait = () => {
      if (this.engine !== eng) return
      // Ждём клипы, которые идут сейчас или начнутся в ближайшие полсекунды
      const active = (id: string) => {
        const c = st().clips.find((x) => x.id === id) ?? [...eng.pieces.values()].flat().find((x) => x.id === id)
        return !!c && c.start < t + 0.5 && c.start + c.duration > t
      }
      const ctx0 = this.audio
      const { clips, assets } = st()
      // Сцена без звука не ждёт устройство и модули эффектов. Контекст уже создан жестом Play:
      // если звук добавят во время просмотра, потоки по-прежнему смогут начать по общим часам.
      const needsAudio = clips.some((c) => audible(clips, c, assets) && this.toPlay(effectiveWindow(clips, c)[1]) + chainTail(c) > t)
      // Звуковые потоки заводятся после загрузки модуля эффектов: дозаводим их здесь
      if (ctx0 && this.workletsDone) this.updateStreams(t)
      const ready =
        (!needsAudio || !ctx0 || (ctx0.state === 'running' && this.workletsDone)) &&
        [...eng.video].every(([id, v]) => !active(id) || v.ready) &&
        [...eng.audio].every(([id, a]) => !active(id) || a.ready)
      if (!ready && performance.now() - t0 < START_WAIT) {
        this.raf = requestAnimationFrame(wait)
        return
      }
      const ctx = this.audio
      eng.started = true
      eng.p0 = performance.now() + 40
      if (needsAudio && ctx && ctx.state === 'running') {
        eng.base = ctx.currentTime + 0.04
        for (const a of eng.audio.values()) a.begin(eng.base)
      }
      this.raf = requestAnimationFrame(loop)
    }
    const loop = () => {
      if (this.engine !== eng) return
      const now = this.clock(eng)
      const duration = this.playDuration
      if (this.stopAt !== null && now >= this.stopAt) {
        const end = this.stopAt
        this.pause()
        this.seek(end)
        return
      }
      if (now >= duration) {
        if (this.skips) {
          this.pause()
          return
        }
        if (st().loopPlayback && duration > 0) {
          this.seek(0)
          return
        }
        this.pause()
        this.seek(duration)
        return
      }
      useEditor.setState({ time: this.fromPlay(now) })
      this.updateStreams(now)
      // Новый кадр проекта — перерисовать; тот же кадр рисовать незачем
      const frame = Math.floor(now * (st().project.fps || 30) + 1e-3)
      if (frame !== shownFrame) {
        shownFrame = frame
        this.emit()
      }
      this.raf = requestAnimationFrame(loop)
    }
    this.raf = requestAnimationFrame(wait)
  }

  // ---------------- кадр для композитора ----------------

  /** Источник кадра для видеослоя (для композитора). */
  source(c: VideoClip, time = this.frameTime()): SceneVideo | null {
    const e = this.entries.get(c.id)
    if (!e) return null
    const a = e.asset
    const want = frameAt(a.frameTimes, srcTime(c, time))
    const eng = this.engine
    if (eng) {
      const v = this.toPlay(time)
      const piece = eng.pieces.get(c.id)?.find((p) => v >= p.start - 1e-6 && v < p.start + p.duration)
      const f = eng.video.get(piece?.id ?? c.id)?.frame(srcTime(c, time))
      if (f) {
        this.stats.streamFrames++
        return { image: f.canvas, key: `s${f.timestamp}`, frame: frameAt(a.frameTimes, f.timestamp + 1e-4), width: f.canvas.width, height: f.canvas.height }
      }
      // Поток ещё не выдал первый кадр: кадр из кэша перемотки или <video> на паузе — он заранее стоит
      // на первом кадре своего клипа; иначе на экране остаётся прошлый кадр слоя
      this.stats.missed++
      const bmp = thumbs.get(a.id, want)
      if (bmp) return { image: bmp, key: `t${want}`, frame: want, width: a.width, height: a.height }
      const el = e.el
      if (el.readyState >= 2 && !el.seeking && el.videoWidth && Math.abs(e.frame - want) <= 1) {
        return { image: el, key: e.key, frame: e.frame, width: el.videoWidth, height: el.videoHeight }
      }
      return null
    }
    const el = e.el
    // Во время поиска кадра элемент отдаёт пустоту
    const elReady = el.readyState >= 2 && !el.seeking && !!el.videoWidth
    const fromElement = elReady ? { image: el, key: e.key, frame: e.frame, width: el.videoWidth, height: el.videoHeight } : null
    // На паузе: пока оригинал ищет нужный кадр (перемотка мышью, шаг по кадрам), показываем кадр
    // из кэша перемотки — мгновенно. Как только оригинал встал на кадр — снова он, в полном качестве.
    const res = this.pausedSource(e, want, fromElement)
    if (res) e.shown = res.frame
    const lag = Math.abs(e.shown - want)
    this.stats.lagSum += lag
    this.stats.lagN++
    this.stats.lagMax = Math.max(this.stats.lagMax, lag)
    return res
  }

  private pausedSource(e: Entry, want: number, fromElement: SceneVideo | null): SceneVideo | null {
    if (fromElement && e.frame === want) return fromElement
    const a = e.asset
    const thumb = (frame: number, bmp: ImageBitmap): SceneVideo => {
      this.stats.thumbFrames++
      return { image: bmp, key: `t${frame}`, frame, width: a.width, height: a.height }
    }
    // Кэш перемотки сам распаковывает кадры по ходу движения плейхеда
    thumbs.focus(a.id, want)
    const bmp = thumbs.get(a.id, want)
    if (bmp) return thumb(want, bmp)
    // Точный ещё распаковывается — ближайший готовый лучше, чем застрявший старый кадр
    const shown = fromElement ? Math.abs(e.frame - want) : Math.abs(e.shown - want)
    const near = thumbs.nearest(a.id, want, Math.min(30, Math.max(1, shown - 1)))
    if (near) return thumb(near.frame, near.bmp)
    return fromElement
  }

  /** Пик мастера по каналам за последние ~40 мс, доли полной шкалы. Не играет — нули. */
  levels(): [number, number] {
    if (!st().playing || !this.meters.length) return [0, 0]
    return this.meters.map((a) => {
      a.getFloatTimeDomainData(this.meterData)
      let peak = 0
      for (let i = 0; i < this.meterData.length; i++) peak = Math.max(peak, Math.abs(this.meterData[i]))
      return peak
    }) as [number, number]
  }

  /** Общая громкость проекта на выходе: плавно за ~10 мс, без щелчка при движении регулятора во время воспроизведения. */
  setMaster(v: number) {
    if (this.master && this.audio) this.master.gain.setTargetAtTime(v, this.audio.currentTime, 0.01)
  }

  /** Общий выход звука: для проверок записи того, что слышно. */
  get masterNode() {
    return this.master
  }

  /** Перерисовать превью (например, распаковался кадр из кэша перемотки). */
  refresh() {
    this.emit()
  }

  get duration() {
    return projectDuration(st().clips)
  }

  /** Длина по часам воспроизведения: при «Прослушать» — после вырезов (дорожки без вырезов — как есть) */
  private get playDuration() {
    const sk = this.skips
    if (!sk) return this.duration
    const { clips } = st()
    return clips.reduce((m, c) => Math.max(m, cutByTracks(clips, c, sk.tracks) ? afterCuts(sk.cuts, c.start + c.duration) : c.start + c.duration), 0)
  }

  /** Идёт «Прослушать» */
  get auditioning() {
    return !!this.skips && st().playing
  }

  /**
   * «Прослушать» черновой монтаж с момента from: вырезаемые куски не звучат и не показываются, плейхед перескакивает
   * через них. Проект не меняется. Пауза (Пробел) или конец — обычный режим.
   */
  audition(skips: Skips, from: number) {
    this.pause()
    if (this.duration <= 0) return
    this.ensureAudio()
    this.skips = { ...skips, cuts: [...skips.cuts].sort((x, y) => x.a - y.a) }
    const t = this.fromPlay(this.toPlay(from))
    for (const e of this.entries.values()) e.el.pause()
    useEditor.setState({ playing: true, time: t })
    this.startEngine(t)
  }

  playRange(from: number, to: number) {
    this.pause()
    this.seek(from)
    this.play()
    this.stopAt = to
  }

  play() {
    const s = st()
    this.skips = null
    if (s.playing || this.duration <= 0) return
    // Звуковой контекст — по жесту пользователя (нажатие Play)
    this.ensureAudio()
    let t = s.time
    if (t >= this.duration - 0.02) t = 0
    for (const e of this.entries.values()) e.el.pause()
    useEditor.setState({ playing: true, time: t })
    this.startEngine(t)
  }

  pause() {
    this.stopAt = null
    cancelAnimationFrame(this.raf)
    this.stopEngine()
    this.skips = null
    if (!st().playing) return
    useEditor.setState({ playing: false })
    this.align(st().time)
    this.emit()
  }

  toggle() {
    if (st().playing) this.pause()
    else this.play()
  }

  seek(t: number) {
    this.stopAt = null
    const time = Math.max(0, Math.min(Math.max(0, this.duration - 1e-3), t))
    useEditor.setState({ time })
    if (st().playing) this.startEngine(time)
    else this.align(time)
    this.emit()
  }

  /** Кадры отдельного окна без изменения плейхеда и истории проекта. Звук окна играет своим плеером. */
  preview(t: number) { this.align(t) }

  /** Шаг на кадр проекта. */
  step(dir: number) {
    this.pause()
    const fps = st().project.fps || 30
    const f = Math.round(st().time * fps) + dir
    this.seek(f / fps + 1e-4)
  }
}

export const playback = new Playback()

useEditor.subscribe((s, p) => {
  if (s.project.masterVolume !== p.project.masterVolume) playback.setMaster(s.project.masterVolume)
})
thumbs.onDecoded(() => playback.refresh())
