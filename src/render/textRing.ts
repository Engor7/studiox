/// Кольцо в единицах слоя: одна геометрия для рендера, ручек и приёмки.
import { numAt } from '../lib/anim'
import { phaseAt } from '../lib/fxClock'
import { canCut } from '../lib/project'
import type { Clip, CutClip, TextClip, Vec3 } from '../lib/types'
import { textPathGeometry } from './text'

export interface TextRing {
  radius: number
  tilt: number
  rotation: number
  back: number
}

export function textRing(c: TextClip, t: number, fps: number): TextRing {
  return {
    radius: Math.max(1, numAt(c, 'tpRadius', t, fps, 180)),
    tilt: numAt(c, 'tpTilt', t, fps, 20) * Math.PI / 180,
    rotation: ((numAt(c, 'tpRotation', t, fps) + phaseAt(c, 'tpSpin', t, fps, 30, -720, 720)) % 360) * Math.PI / 180,
    back: c.ringBack === 'hide' ? 0 : c.ringBack === 'show' ? 1 : numAt(c, 'tpBackOpacity', t, fps, 0.35),
  }
}

export function ringPoint(r: TextRing, x: number, y = 0): Vec3 {
  const a = x / r.radius + r.rotation, z = -r.radius * Math.cos(a)
  return [r.radius * Math.sin(a), y * Math.cos(r.tilt) - z * Math.sin(r.tilt), y * Math.sin(r.tilt) + z * Math.cos(r.tilt)]
}

export function textRingGeometry(c: TextClip, t: number, fps: number) {
  const r = textRing(c, t, fps), g = textPathGeometry(c, t, fps)
  return { ...r, points: g.points.map(p => ({ ...p, angle: p.x / r.radius + r.rotation, position: ringPoint(r, p.x, p.y) })) }
}

/**
 * Объект внутри кольца, 3D-линии или текста на ней: ближайший по стопке слой с вырезом, выше или ниже, при равенстве — нижний.
 * Он перекрывает их по настоящей глубине, поэтому порядок слоёв между ними не важен.
 */
export function ringSubject(clip: Clip, clips: Clip[], usable: (c: CutClip) => boolean): CutClip | null {
  const i = clips.findIndex(c => c.id === clip.id)
  let best: CutClip | null = null, dist = Infinity
  clips.forEach((c, j) => {
    if (canCut(c) && c.cutout?.applied && Math.abs(j - i) < dist && usable(c)) { best = c; dist = Math.abs(j - i) }
  })
  return best
}
