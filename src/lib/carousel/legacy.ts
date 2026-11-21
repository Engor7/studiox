/// Старые часы раскладок переводятся в обычные ключи позиции: прежний кадр сохраняется.
import { newKeyId, numAt } from '../anim'
import { phaseAt } from '../fxClock'
import type { GroupClip, Key } from '../types'

export function migrateCarouselMotion(g: GroupClip, fps: number) {
  if (!g.carousel || g.carousel.motionVersion === 1) return
  const speed = g.props['car.speed'], moving = speed && (speed.v !== 0 || speed.keys.length || speed.behaviors?.length)
  if (moving || g.carousel.motion === 'steps') {
    const keys: Key<number>[] = [], end = g.animIn + Math.max(1, Math.round(g.duration * fps))
    for (let f = 0; f < end; f++) {
      const t = g.start + (f - g.animIn) / fps
      let p = numAt(g, 'car.pos', t, fps) + phaseAt(g, 'car.speed', t, fps, 0, -20, 20)
      if (g.carousel.motion === 'steps') {
        const k = Math.floor(p), q = p - k, hold = Math.max(0, Math.min(0.95, numAt(g, 'car.hold', t, fps, 0.6)))
        const x = (q - hold) / (1 - hold), c = 1.70158 * numAt(g, 'car.bounce', t, fps, 0.3) * 2
        p = q <= hold ? k : k + 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
      }
      keys.push({ id: newKeyId(), f, v: p, ease: { kind: 'linear' } })
    }
    g.props['car.pos'] = { v: keys[0].v, keys }
    g.carousel.motion = 'keys'
  }
  delete g.props['car.hold']
  g.carousel.motionVersion = 1
}
