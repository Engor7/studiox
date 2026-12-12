/// Отладочный хук (только dev): кадр проекта через тот же рендер в размере проекта, без превью.
/// Для проверок: попиксельная сверка до и после монтажа, сверка превью и экспорта.
import { FrameRenderer } from '../render/FrameRenderer'
import { useEditor } from '../store/editor'
import { frameAt } from './frames'
import { outputSize, srcTime } from './project'
import { isVisibleAt } from './tree'
import { playback } from './playback'
import { ensureFonts } from './text'
import { renderTime } from './timecode'

let rig: { canvas: OffscreenCanvas; comp: FrameRenderer; session: number } | null = null

/** Рендер в размере проекта. Сменился формат или открыт другой проект — новый холст и новый рендер. */
function renderer(W: number, H: number) {
  const session = useEditor.getState().session
  if (rig && (rig.canvas.width !== W || rig.canvas.height !== H || rig.session !== session)) {
    rig.comp.dispose()
    rig = null
  }
  if (!rig) {
    const canvas = new OffscreenCanvas(W, H)
    rig = { canvas, comp: new FrameRenderer(canvas), session }
  }
  return rig.comp
}

/** Все активные видео стоят на нужном кадре и отдают оригинал, а не миниатюру из кэша перемотки. */
function videosReady(t: number) {
  const s = useEditor.getState()
  for (const c of s.clips) {
    if (c.kind !== 'video' || !isVisibleAt(s.clips, c, t)) continue
    const a = s.assets[c.assetId]
    if (a?.kind !== 'video') continue
    const v = playback.source(c)
    if (!v || !(v.image instanceof HTMLVideoElement) || v.frame !== frameAt(a.frameTimes, srcTime(c, t))) return false
  }
  return true
}

/** Счётчики рендера последнего кадра хука: например окна с запасом за кадром. */
export const frameStats = () => rig?.comp.stats

/** Пиксели кадра n проекта (RGBA, строки снизу вверх), размер — проекта. */
export async function framePixels(n: number) {
  const s0 = useEditor.getState()
  const fps = s0.project.fps || 30
  const t = renderTime((n + 0.5) / fps, fps)
  playback.pause()
  playback.seek(n / fps + 1e-4)
  const until = performance.now() + 8000
  while (!videosReady(t) && performance.now() < until) await new Promise((r) => setTimeout(r, 20))
  const s = useEditor.getState()
  const { width: W, height: H } = outputSize(s.project)
  const loaded = await ensureFonts(s.clips)
  const comp = renderer(W, H)
  if (loaded) comp.invalidate()
  comp.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: t, W, H, video: (c) => playback.source(c) })
  const gl = comp.gl
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  const data = new Uint8Array(W * H * 4)
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
  comp.three.resetState()
  return { data, W, H }
}

/** Кадр n в PNG (base64) — посмотреть глазами или сравнить с кадром экспорта. */
export async function framePng(n: number) {
  const { data, W, H } = await framePixels(n)
  const flip = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) flip.set(data.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4)
  const cv = new OffscreenCanvas(W, H)
  cv.getContext('2d')!.putImageData(new ImageData(flip, W, H), 0, 0)
  const blob = await cv.convertToBlob({ type: 'image/png' })
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** Миниатюра композиции для коррекции на слое без своего медиа. Не двигает курсор. */
export function gradeFrame(clipId: string, effectId: string, W: number, H: number) {
  const s = useEditor.getState()
  const clips = s.clips.map(c => c.id !== clipId ? c : {
    ...c, effects: c.effects.filter(e => e.id !== effectId),
  })
  const comp = renderer(W, H)
  comp.render({ project: s.project, clips, assets: s.assets, subjects: s.subjects, time: renderTime(s.time, s.project.fps), W, H, video: c => playback.source(c) })
  return rig!.canvas
}
