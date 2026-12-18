/// Оценка кадра — чистые функции: какие слои видны, в каком порядке, с какими матрицами, какой свет.
/// Без рендера: этими же данными пользуются попадание на холсте и выделение.
import { canAnimate } from '../lib/enterExit'
import { isDynamic } from '../lib/behaviors'
import { numAt } from '../lib/anim'
import { isActive } from '../lib/project'
import { isAudioFx } from '../lib/audioFx'
import { evalTransform, localMat4, mulMat4, parentMat4, slotMat4, tracked, IDENT4, type LayerTransform, type Mat4 } from '../lib/transform'
import type { Ribbon } from '../lib/carousel/ribbon'
import { carouselSlot } from '../lib/carousel/place'
import { trackIndex, type TrackRow } from '../lib/tracks'
import type { Clip, LightClip, Project } from '../lib/types'
import { effectDef } from './effects'

const NO_TRANSFORM: LayerTransform = { anchor: [0, 0, 0], position: [0, 0, 0], scale: [1, 1, 1], rotX: 0, rotY: 0, rotZ: 0, opacity: 1 }

export interface FrameNode {
  clip: Clip
  tf: LayerTransform
  /** Матрица слоя в мир */
  m4: Mat4
  /** Для попадания: группы сверху вниз, в которых лежит слой */
  path: string[]
  /** Группа: её содержимое в момент кадра, снизу вверх */
  children?: FrameNode[]
  /** Группа-картинка: содержимое собирается в свою цель, непрозрачность — к картинке целиком */
  isolate?: boolean
  /** Размытие в движении: своё или от группы */
  blur: boolean
  slot?: { index: number; d: number; half: number; bend: [number, number]; ribbon?: Ribbon; dim: number }
}

export interface FrameEval {
  tree: FrameNode[]
  /** Свет, активный в этом кадре */
  lights: LightClip[]
}

/** Визуальные эффекты слоя, которые сейчас работают. Звуковые лежат в том же стеке, их слышит только звуковая цепочка. */
export const activeEffects = (c: Clip) => (c.fxOn ? c.effects.filter((e) => e.enabled && !e.proximity && e.type !== 'knockout' && !isAudioFx(e.type) && !(c.kind === 'group' && effectDef(e.type)?.inherit)) : [])

/** Группа собирается в картинку, если есть эффекты, маски, маска по слою, режим наложения, непрозрачность не 100% или анимирована. Решается на весь клип, чтобы ничего не прыгало. */
export function isIsolated(c: Clip) {
  const p = c.props.opacity
  return (canAnimate(c) && (!!c.enter || !!c.exit)) || isDynamic(p) || (p.v as number) !== 1 || activeEffects(c).length > 0 || c.blend !== 'normal' || c.masks.some((m) => m.enabled) || !!c.matteFrom
}

export function evalFrame(clips: Clip[], project: Project, t: number): FrameEval {
  const fps = project.fps || 30
  const idx = trackIndex(clips)
  const lights: LightClip[] = []
  const walk = (rows: TrackRow[], parent: Clip | null, pm: Mat4, path: string[], parentBlur: boolean): FrameNode[] => {
    const out: FrameNode[] = []
    for (const r of rows) {
      // На строке в момент t активен максимум один клип; у частей группы строки содержимого общие
      const c = r.clips.find((x) => (parent ? x.parent === parent.id : true) && isActive(x, t))
      if (!c || c.kind === 'audio' || c.kind === 'null' || c.kind === 'focus') continue
      if (c.kind === 'light') {
        lights.push(c)
        continue
      }
      if (c.kind === 'adjust') {
        // Трансформа нет: действует на весь кадр и в рамках и попадании не участвует
        out.push({ clip: c, tf: { ...NO_TRANSFORM, opacity: Math.min(1, Math.max(0, numAt(c, 'opacity', t, fps, 1))) }, m4: IDENT4, path, blur: false })
        continue
      }
      const slot = parent ? carouselSlot(clips, parent, c, t, fps, project) : null
      const s = parent && !c.link ? slot?.m ?? slotMat4(clips, parent, c, t, fps, project) : null
      // Привязка или трекинг: родительская матрица — та же, что у всех инструментов
      const parentMatrix = c.link || tracked(c) ? parentMat4(clips, c, t, fps, project) : s ? mulMat4(pm, s) : pm
      const tf = evalTransform(c, t, fps, project, parentMatrix, clips)
      if (slot) tf.opacity *= slot.opacity
      const m4 = mulMat4(parentMatrix, localMat4(tf))
      const blur = parentBlur || c.motionBlur
      const node: FrameNode = { clip: c, tf, m4, path, blur }
      if (slot) node.slot = { index: slot.index, d: slot.d, half: slot.half, bend: slot.bend, ribbon: slot.ribbon, dim: slot.dim }
      if (c.kind === 'group') {
        node.isolate = isIsolated(c)
        node.children = walk(r.children, c, m4, [...path, c.id], blur)
      }
      out.push(node)
    }
    return out
  }
  const tree = walk(idx.roots, null, IDENT4, [], false)
  return { tree, lights }
}
