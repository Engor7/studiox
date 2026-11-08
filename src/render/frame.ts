/// Оценка кадра — чистые функции: какие слои видны, в каком порядке, с какими матрицами, какая камера и свет.
/// Без рендера: этими же данными пользуются попадание на холсте и выделение.
import { isActive } from '../lib/project'
import { evalTransform, layerMatrix, localMat4, mulAffine, mulMat4, IDENT4, type Affine, type LayerTransform, type Mat4 } from '../lib/transform'
import { trackIndex, type TrackRow } from '../lib/tracks'
import type { CameraClip, Clip, LightClip, Project } from '../lib/types'

export interface FrameNode {
  clip: Clip
  tf: LayerTransform
  /** Матрица слоя в пиксели проекта с учётом всех групп: для плоских слоёв */
  world: Affine
  /** Матрица слоя в мир */
  m4: Mat4
  /** Слой в пространстве: всё, кроме закреплённого в кадре */
  spatial: boolean
  /** Для попадания: группы сверху вниз, в которых лежит слой */
  path: string[]
  /** Группа: её содержимое в момент кадра, снизу вверх */
  children?: FrameNode[]
  /** Группа-картинка: содержимое собирается в свою цель, непрозрачность — к картинке целиком */
  isolate?: boolean
  /** Размытие в движении: своё или от группы */
  blur: boolean
}

export interface FrameEval {
  tree: FrameNode[]
  /** Камера: одна на весь ролик, её слоя может не быть */
  camera: CameraClip | null
  /** Свет, активный в этом кадре */
  lights: LightClip[]
}

/** Эффекты слоя, которые сейчас работают. */
export const activeEffects = (c: Clip) => (c.fxOn ? c.effects.filter((e) => e.enabled) : [])

/** Группа собирается в картинку, если есть эффекты, непрозрачность не 100% или анимирована. Решается на весь клип, чтобы ничего не прыгало. */
export function isIsolated(c: Clip) {
  const p = c.props.opacity
  return p.keys.length > 0 || (p.v as number) !== 1 || activeEffects(c).length > 0
}

export function evalFrame(clips: Clip[], project: Project, t: number): FrameEval {
  const fps = project.fps || 30
  const idx = trackIndex(clips)
  // Камера снимает весь ролик: от времени и групп она не зависит
  const camera = clips.find((c): c is CameraClip => c.kind === 'camera') ?? null
  const lights: LightClip[] = []
  const walk = (rows: TrackRow[], parent: Clip | null, pw: Affine | null, pm: Mat4, path: string[], parentBlur: boolean): FrameNode[] => {
    const out: FrameNode[] = []
    for (const r of rows) {
      // На строке в момент t активен максимум один клип; у частей группы строки содержимого общие
      const c = r.clips.find((x) => (parent ? x.parent === parent.id : true) && isActive(x, t))
      if (!c || c.kind === 'audio' || c.kind === 'camera') continue
      if (c.kind === 'light') {
        lights.push(c)
        continue
      }
      const tf = evalTransform(c, t, fps)
      const m = layerMatrix(tf)
      const world = pw ? mulAffine(pw, m) : m
      const m4 = mulMat4(pm, localMat4(c.is3D, tf))
      const blur = parentBlur || c.motionBlur
      const node: FrameNode = { clip: c, tf, world, m4, spatial: c.is3D, path, blur }
      if (c.kind === 'group') {
        node.isolate = isIsolated(c)
        node.children = walk(r.children, c, world, m4, [...path, c.id], blur)
      }
      out.push(node)
    }
    return out
  }
  const tree = walk(idx.roots, null, null, IDENT4, [], false)
  return { tree, camera, lights }
}
