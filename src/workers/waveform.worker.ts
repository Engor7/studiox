/// Волна звука для таймлайна: звук файла декодируется один раз, от него остаются только пики
/// (максимум по модулю на каждый короткий отрезок времени). Несколько килобайт на минуту звука.
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny'

export type WaveRequest = { type: 'build'; assetId: string; file: File; rate: number }

export type WaveResponse =
  /** peaks — все пики от начала файла (то, что уже посчитано); done — посчитано до конца */
  | { type: 'peaks'; assetId: string; peaks: Float32Array; done: boolean }
  | { type: 'error'; assetId: string; message: string }

const scope = self as unknown as {
  postMessage(msg: WaveResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<WaveRequest>) => void) | null
}

async function build(req: WaveRequest) {
  const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) {
      scope.postMessage({ type: 'peaks', assetId: req.assetId, peaks: new Float32Array(0), done: true })
      return
    }
    const duration = await input.computeDuration()
    const rate = req.rate
    let peaks = new Float32Array(Math.max(1, Math.ceil(duration * rate) + 1))
    let buf = new Float32Array(0)
    let filled = 0
    let lastPost = performance.now()
    const post = (done: boolean) => {
      const copy = peaks.slice(0, done ? peaks.length : filled)
      scope.postMessage({ type: 'peaks', assetId: req.assetId, peaks: copy, done }, [copy.buffer])
      lastPost = performance.now()
    }
    for await (const s of new AudioSampleSink(track).samples()) {
      const n = s.numberOfFrames
      const k = rate / s.sampleRate
      const t0 = Math.max(0, s.timestamp) * rate
      if (buf.length < n) buf = new Float32Array(n)
      const last = Math.floor(t0 + n * k)
      if (last >= peaks.length) {
        // Длительность контейнера бывает чуть короче звука
        const grown = new Float32Array(last + rate)
        grown.set(peaks)
        peaks = grown
      }
      for (let ch = 0; ch < s.numberOfChannels; ch++) {
        s.copyTo(buf, { planeIndex: ch, format: 'f32-planar' })
        for (let i = 0; i < n; i++) {
          const b = Math.floor(t0 + i * k)
          const v = Math.abs(buf[i])
          if (v > peaks[b]) peaks[b] = v
        }
      }
      s.close()
      filled = Math.max(filled, Math.min(peaks.length, last + 1))
      if (performance.now() - lastPost > 250) post(false)
    }
    post(true)
  } finally {
    input.dispose()
  }
}

scope.onmessage = (e) => {
  const msg = e.data
  build(msg).catch((err: unknown) =>
    scope.postMessage({ type: 'error', assetId: msg.assetId, message: err instanceof Error ? err.message : String(err) }),
  )
}
