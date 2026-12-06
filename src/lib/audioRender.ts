/// Звук слоя в OfflineAudioContext: экспорт и замер громкости для «Выровнять». Цепочка та же, что при воспроизведении.
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny'
import { AudioChain } from './audioChain'
import type { SoundAsset, SourceClip } from './types'

/**
 * Звук клипа в окне [start, end) таймлайна — в выход контекста, время контекста 0 = offset таймлайна.
 * withVolume: false — без громкости слоя. out — куда вести (по умолчанию выход контекста). false в ответе — отменено.
 */
export async function renderClip(ctx: OfflineAudioContext, c: SourceClip, asset: SoundAsset, start: number, end: number, offset: number, fps: number, cancelled: () => boolean, withVolume = true, out: AudioNode = ctx.destination): Promise<boolean> {
  const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) return true
    const chain = new AudioChain(ctx, c, fps, withVolume)
    chain.output.connect(out)
    chain.start((T) => T - offset, start, end, 0)
    for await (const wb of new AudioBufferSink(track).buffers(c.srcIn + (start - c.start), c.srcIn + (end - c.start))) {
      if (cancelled()) return false
      let when = c.start + (wb.timestamp - c.srcIn)
      let skip = 0
      if (when < start) {
        skip = start - when
        when = start
      }
      if (skip >= wb.buffer.duration || when >= end) continue
      const node = ctx.createBufferSource()
      node.buffer = wb.buffer
      node.connect(chain.input)
      node.start(when - offset, skip)
      // Ровно до конца куска: при пересчёте частоты последний кадр иначе накладывается на следующий кусок (AudioStream)
      node.stop(Math.min(end, when + wb.buffer.duration - skip) - offset)
    }
    return true
  } finally {
    input.dispose()
  }
}
