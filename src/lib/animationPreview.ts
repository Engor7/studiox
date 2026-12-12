/// Просмотр пресета на текущем кадре: исходник и ключи стоят на месте, меняется только добавка появления.
import { animAt, type AnimEdge, type ClipAnim } from './enterExit'
import { evalTransform, parentMat4 } from './transform'
import { valueAt } from './anim'
import { textAnimationPreviews } from './textAnimation'
import { headPreview, headWindow } from './lineHeads'
import type { Clip, Project, Prop } from './types'

export interface AnimationPreview { clipId: string; edge: AnimEdge; animation: ClipAnim; progress: number }

/** Копия уже хранит прорисовку в обрезке пути; заливке нужна её исходная фаза без обрезки. */
export const lineFillPreviews = new WeakMap<object, number>()

export function previewAnimation(clips: Clip[], p: AnimationPreview | null, time: number, project: Project): Clip[] {
  if (!p) return clips
  const fps = project.fps || 30
  return clips.map(c => {
    if (c.id !== p.clipId) return c
    if (c.kind === 'text' && p.animation.text) {
      const copy = { ...c, enter: null, exit: null }
      textAnimationPreviews.set(copy, { animation: p.animation, progress: p.edge === 'enter' ? p.progress : 1 - p.progress })
      return copy
    }
    const base = evalTransform({ ...c, enter: null, exit: null }, time, fps, project, parentMat4(clips, c, time, fps, project), clips)
    const n = p.animation.frames
    const t = p.edge === 'enter' ? n * p.progress / fps : (2 * n + n * p.progress) / fps
    const v = animAt({ ...c, start: 0, duration: (3 * n + 1) / fps, enter: null, exit: null, [p.edge]: p.animation }, t, fps)
    const props = { ...c.props }
    const put = (path: string, value: Prop['v']) => { props[path] = { v: value, keys: [] } }
    put('position', [base.position[0] + v.x * project.width, base.position[1] + v.y * project.height, base.position[2] + v.z * project.height])
    put('scale', [base.scale[0] * v.scale * v.scaleX, base.scale[1] * v.scale * v.scaleY, base.scale[2]])
    put('rotation', [base.rotX + v.rotateX, base.rotY + v.rotateY, base.rotZ + v.rotate])
    put('opacity', base.opacity * v.opacity)
    if (c.kind === 'line') {
      // Прорисовка — внутри «Начала» и «Конца», как в кадре
      const a = valueAt<number>(c, 'strokeStart', time, fps, 0), b = valueAt<number>(c, 'strokeEnd', time, fps, 1)
      put('strokeStart', a + (b - a) * v.drawStart)
      put('strokeEnd', a + (b - a) * v.drawEnd)
    }
    const effects = c.fxOn ? c.effects : []
    if (v.blur > 0) {
      put('fx:gaussBlur:anim-preview.amount', v.blur)
      put('fx:gaussBlur:anim-preview.repeat', 0)
    }
    // Пластичность — тот же «Желе», что скрытым шагом в кадре: опора снизу, без инерции
    const jelly = !!v.squash || !!v.sway || !!v.twist || v.liquid > 0
    if (jelly) for (const [k, value] of Object.entries({ squash: v.squash, sway: v.sway, twist: v.twist, liquid: v.liquid, inertia: 0, wobble: 0, anchor: 1, flow: 0.6 })) put(`fx:jelly:anim-preview-jelly.${k}`, value)
    const copy = { ...c, props, followPath: c.followPath ? { ...c.followPath, orient: false } : null, enter: null, exit: null, fxOn: true, effects: [
      ...(jelly ? [{ id: 'anim-preview-jelly', type: 'jelly', enabled: true, masks: [] }] : []),
      ...(v.blur > 0 ? [{ id: 'anim-preview', type: 'gaussBlur', enabled: true, masks: [] }] : []), ...effects] }
    // Наконечники «в конце прорисовки» должны знать, сколько осталось дорисовать: в копии прорисовка уже в «Начале» и «Конце»
    if (c.kind === 'line') {
      headPreview.set(copy, headWindow(c.heads, valueAt<number>(c, 'strokeStart', time, fps, 0), valueAt<number>(c, 'strokeEnd', time, fps, 1), v.drawStart, v.drawEnd))
      lineFillPreviews.set(copy, Math.min(v.drawEnd, 1 - v.drawStart))
    }
    return copy
  })
}
