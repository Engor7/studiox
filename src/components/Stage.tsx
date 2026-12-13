import { sampleScene, type SampleRequest } from './props/HslPicker'
import { previewSubtitles } from '../lib/subtitles'
import { previewAnimation } from '../lib/animationPreview'
import { previewCounter } from '../lib/counterLooks'
import type { EditorState } from '../store/editor'
import { addLibraryShape, SHAPE_DRAG } from '../lib/shapeLibrary'
import { useEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { Upload } from 'lucide-react'
import { FrameRenderer, type ViewInfo } from '../render/FrameRenderer'
import type { Scene } from '../render/types'
import { MAX_SAMPLES } from '../render/motionBlur'
import { useEditor } from '../store/editor'
import { valueAt } from '../lib/anim'
import { previewClips } from '../lib/effects'
import { clearKeySelection, insertKeyOnCurve, writeProp } from '../lib/keys'
import { buildPath, nearestPathFrame, type PathGeometry } from '../lib/path'
import { spatialHit } from '../lib/stageHit'
import { LineOverlay } from './stage/LineOverlay'
import { playback } from '../lib/playback'
import { AheadVideo, changedPreviewFrames, previewFrames } from '../lib/previewFrames'
import { ensureFonts } from '../lib/text'
import { baseSize, boxQuad, isActive, outputSize, projectDuration, type ClipBox } from '../lib/project'
import { renderTime } from '../lib/timecode'
import { navOrbit, navPan, navZoom, setViewport } from '../lib/nav'
import { hexToColor, isObject } from '../lib/props'
import { rayAt, rayPlane, toScreen, v3 } from '../lib/space'
import { FIT_VIEW, PIXELATED_FROM, fitScale, frameBox, markHandUsed, panStage, scalePercent, scrollStage, setStageHover, setStageWindow, zoomStageAt } from '../lib/stageView'
import { applyDir, applyMat4, evalTransform, invMat4, localMat4, parentMat4, transformAncestors, type Mat4 } from '../lib/transform'
import { effectiveLocked, isVisibleAt } from '../lib/tree'
import type { Clip, Vec3 } from '../lib/types'
import { Gizmo } from './stage/Gizmo'
import { cx } from './ui/controls'
import { MotionOverlay } from './stage/MotionOverlay'
import { MotionPathOverlay } from './stage/MotionPathOverlay'
import { AnimationPathOverlay } from './stage/AnimationPathOverlay'
import { MaskOutlines, MaskOverlay } from './stage/MaskOverlay'
import { FxOverlay } from './stage/FxOverlay'
import { TrackOverlay } from './stage/TrackOverlay'
import { CameraHoldOverlay } from './stage/CameraHoldOverlay'
import { GradientOverlay } from './stage/GradientOverlay'
import { frameOf as layerFrame, fromStage, rememberBoxes, toStage, type LayerFrame, type OverlayView } from '../lib/layerOverlay'
import { SceneOverlay } from './stage/SceneOverlay'
import { maskSteps, withMasks } from '../lib/layerMasks'
import { selectedMask } from '../lib/maskEdit'
import { FrameOverlay, OVERLAY_SNAP_SCREEN } from './stage/FrameOverlay'
import { nearestSnap, overlayCandidates } from '../lib/overlays'
import { resizeCandidates } from '../lib/multiResize'
import { MultiResizeOverlay } from './stage/MultiResizeOverlay'
import { ArrangeOverlay } from './stage/ArrangeOverlay'
import { TextPathOverlay } from './stage/TextPathOverlay'
import { TextCurveOverlay } from './stage/TextCurveOverlay'
import { CarouselOverlay } from './stage/CarouselOverlay'
import { FocusOverlay } from './stage/FocusOverlay'
import { CameraFocusOverlay } from './stage/CameraFocusOverlay'
import { FRAME_STYLE, SquareHandle } from './stage/SquareHandle'

/** Прилипание к центру холста, в долях его размера */
const SNAP = 0.012
/** Но не дальше этого на экране: при большом увеличении слой не должен липнуть издалека */
const SNAP_SCREEN = 8
/** Масштаб меняется: кадр в новом размере рисуется, когда жест остановился, мс */
const ZOOM_SETTLE = 120

const frameOf = (time: number, fps: number) => Math.floor(time * (fps || 30) + 1e-3)

/** Текущее значение свойства в момент плейхеда. */
function current<V extends Vec3>(c: Clip, path: string) {
  const s = useEditor.getState()
  return valueAt<V>(c, path, s.time, s.project.fps || 30)
}

/** Курсор уголка: по его направлению от центра рамки. */
function cornerCursor(cx: number, cy: number, x: number, y: number) {
  const a = ((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 360) % 180
  if (a < 22.5 || a >= 157.5) return 'ew-resize'
  if (a < 67.5) return 'nwse-resize'
  if (a < 112.5) return 'ns-resize'
  return 'nesw-resize'
}

/**
 * Какой уровень выделяет клик по слою: группа верхнего уровня; но если выделен объект внутри группы —
 * объекты той же группы, как в обычных редакторах: двойной клик вошёл внутрь, клик мимо вышел обратно.
 */
function pickLevel(hit: ClipBox, clips: Clip[], selection: string[]) {
  const chain = [...hit.path, hit.id]
  let level = 0
  for (const id of selection) {
    const c = clips.find((x) => x.id === id)
    if (!c?.parent) continue
    const i = chain.indexOf(c.parent)
    if (i >= 0) level = Math.max(level, i + 1)
  }
  return chain[Math.min(level, chain.length - 1)]
}

/** Что едет при перетаскивании: объект двигается в плоскости экрана на своей глубине. */
interface MoveItem {
  id: string
  /** Мировое положение опорной точки в начале */
  w3: Vec3
  /** Обратная матрица родителя */
  inv: Mat4
  /** Экранная рамка в начале жеста: новые прилипания не накапливают поправку между кадрами */
  bounds?: { x: number[]; y: number[] }
}

type Drag =
  | { kind: 'move'; items: MoveItem[]; sx: number; sy: number }
  /** Нажали внутри рамки выбранного слоя: потянули — двигаем его, просто кликнули — выбираем верхний слой под курсором */
  | { kind: 'press'; items: MoveItem[]; sx: number; sy: number; px: number; py: number }
  | { kind: 'scale'; id: string; cx: number; cy: number; d0: number; s0: Vec3 }
  /** Растянуть видео или картинку: масштаб по осям вокруг опорной точки. ax, ay — какие оси меняются */
  | { kind: 'stretch'; id: string; frame: LayerFrame; view: OverlayView; s0: Vec3; anchor: [number, number]; l0: [number, number]; ax: boolean; ay: boolean }
  /** Обрезка за край: края картинки в единицах слоя и обрезка на момент нажатия, по сторонам */
  | { kind: 'crop'; id: string; frame: LayerFrame; view: OverlayView; full: [number, number, number, number]; c0: [number, number, number, number]; l0: [number, number]; sx: number; sy: number }
  /** Размер фигуры: оси и плоскость слоя на момент нажатия, sx и sy — какой угол или сторона (−1, 0, 1) */
  | { kind: 'size'; id: string; frame: LayerFrame; view: OverlayView; s0: Vec3; p0: Vec3; axes: Mat4; sx: number; sy: number; l0: [number, number] }
  /** Рамка с пустого места */
  | { kind: 'band'; x0: number; y0: number; base: string[]; moved: boolean }

/** Обрезка по сторонам в порядке top, right, bottom, left. */
const CROP_SIDES = ['cropTop', 'cropRight', 'cropBottom', 'cropLeft']

/** Уголки рамки по часовой от левого верхнего, как `ClipBox.quad`. */
const CORNERS = ['-1,-1', '1,-1', '1,1', '-1,1']

/** Попадание по плоскости слоя: глубина или null. */

/** Холст проекта: все слои, выделение и перетаскивание мышью. */
/** Примерка готовой карусели: на холсте папка в готовом виде, в слоях проекта — прежняя. */
const previewCarousel = (clips: Clip[], p: EditorState['carouselPreview']) => p ? clips.map(c => c.id === p.group.id ? p.group : c) : clips

// Для прозрачного холста берём светлую клетку шахматки.
function canvasLuminance(background: string) {
  const [r, g, b] = hexToColor(background === 'transparent' ? '#2b2b33' : background)
    .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function Stage({ onPickMedia }: { onPickMedia: () => void }) {
  const project = useEditor((s) => s.project)
  const previewQuality = useEditor((s) => s.previewQuality)
  const output = outputSize(project)
  const selection = useEditor((s) => s.selection)
  const selected = useEditor((s) => s.selection.length === 1 ? s.clips.find((c) => c.id === s.selection[0]) : undefined)
  const time = useEditor((s) => s.time)
  const hasClips = useEditor((s) => s.clips.length > 0)
  const previewingAnimation = useEditor((s) => !!s.animPreview || !!s.counterPreview || !!s.carouselPreview)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const compRef = useRef<FrameRenderer | null>(null)
  /** Окно холста: кадр обрезается им, а не панелями */
  const [win, setWin] = useState({ width: 0, height: 0 })
  const free = useEditor((s) => s.space.mode === 'free')
  const view = useEditor((s) => s.stageView)
  const hand = useEditor((s) => s.stageHand)
  const playing = useEditor((s) => s.playing)
  const [panning, setPanning] = useState(false)
  const [boxes, setBoxes] = useState<ClipBox[]>([])
  /** Правится маска выбранного слоя: уголки размера слоя прячутся, чтобы не спорить с ручками маски */
  const [maskCoverageVisible, setMaskCoverageVisible] = useState(false)
  const maskOn = useEditor((s) => !!s.maskSel && s.selection[s.selection.length - 1] === s.maskSel.clipId)
  const fxOn = useEditor((s) => !!s.fxEdit && s.selection[s.selection.length - 1] === s.fxEdit.clipId)
  /** Рисуется новая линия: рамки и инструмент не мешают перу. Правятся точки линии: уголки прячутся, как у маски */
  const lineDrawing = useEditor((s) => !!s.lineTool || !!s.motionPathTool)
  const lineEditing = useEditor((s) => !!s.lineEdit && s.selection[s.selection.length - 1] === s.lineEdit || !!s.textCurveTool && s.selection.includes(s.textCurveTool.clipId))
  const mainId = useEditor((s) => s.selection[s.selection.length - 1])
  // Слой «Маска» выбрали — сразу правится его маска: размер окна меняется ручками маски, а не масштабом слоя
  useEffect(() => {
    const s = useEditor.getState()
    const c = s.clips.find((x) => x.id === mainId)
    if (c?.kind === 'mask' && c.masks.length && s.maskSel?.clipId !== c.id) useEditor.setState({ maskSel: { clipId: c.id, maskId: c.masks[c.masks.length - 1].id } })
  }, [mainId])
  const [viewInfo, setViewInfo] = useState<ViewInfo | null>(null)
  const viewRef = useRef<ViewInfo | null>(null)
  const navDrag = useRef<{ kind: 'orbit' | 'pan' | 'zoom' | 'canvas'; x: number; y: number } | null>(null)
  const [guides, setGuides] = useState({ v: false, h: false })
  const [overlaySnap, setOverlaySnap] = useState<{ x?: number; y?: number } | null>(null)
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)
  const sizeRef = useRef({ W: 1, H: 1, view: { width: 1, height: 1 } })
  const requestRef = useRef<() => void>(() => {})

  useEffect(() => {
    let comp: FrameRenderer
    try {
      comp = new FrameRenderer(canvasRef.current!)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return
    }
    compRef.current = comp
    if (import.meta.env.DEV) Object.assign(window, { __comp: comp })
    const canvas = canvasRef.current!
    // Потеря контекста: браузер вернёт его сам, все текстуры и цели создаются заново
    const onLost = (e: Event) => e.preventDefault()
    const onRestored = () => {
      comp.dispose()
      comp = new FrameRenderer(canvas)
      compRef.current = comp
      if (import.meta.env.DEV) Object.assign(window, { __comp: comp })
      request()
    }
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    let raf = 0
    let idle = 0
    let later = 0
    // Смаз при воспроизведении: сэмплов меньше, только если иначе не держится 60 fps. Пауза и экспорт — всегда полное качество
    let blurMax = MAX_SAMPLES
    let lastAt = 0
    let pace = 0
    const render = () => {
      raf = 0
      const s = useEditor.getState()
      const { W, H } = sizeRef.current
      const at = performance.now()
      if (s.playing && lastAt) {
        pace += (at - lastAt - pace) * 0.1
        if (pace > 19) blurMax = Math.max(32, Math.round(blurMax * 0.8))
        else if (pace < 17.2) blurMax = Math.min(MAX_SAMPLES, Math.round(blurMax * 1.05 + 1))
      } else {
        blurMax = MAX_SAMPLES
        pace = 16.7
      }
      lastAt = at
      const own = selectedMask(s)
      const tracing = own?.mask.kind === 'draw' && !s.playing && !s.animPreview && !!s.maskSel?.tool
      const previewMask = (tracing || s.showMaskCoverage) && !s.playing && !s.animPreview && own && !(s.space.mode === 'free' && (own.clip.kind === 'group' || own.clip.kind === 'adjust' || own.effectId && own.clip.fxTarget === 'back')) ? own : null
      comp.selectMaskPreview(previewMask?.mask.id ?? null)
      const scene: Scene = {
        project: s.project,
        clips: previewCounter(previewAnimation(previewClips(previewSubtitles(previewCarousel(s.clips, s.carouselPreview), s.subtitlePreview, s.project), s.fxPreview), s.animPreview, renderTime(s.time, s.project.fps || 30), s.project), s.counterPreview, renderTime(s.time, s.project.fps || 30), s.project),
        assets: s.assets,
        subjects: s.subjects,
        // Показываем кадры проекта, как в экспорте
        time: renderTime(s.subtitlePreview?.time ?? s.carouselPreview?.time ?? s.time, s.project.fps || 30),
        W,
        H,
        video: (c) => playback.source(c, s.subtitlePreview?.time),
        view: s.space,
        viewSize: sizeRef.current.view,
        grid: s.showGuides,
        peaking: (s.focusUi.peak || s.focusUi.show) && !s.playing,
        blurMax: s.playing ? blurMax : undefined,
        preview: true,
        playing: s.playing,
        cacheFocus: frameOf(s.time, s.project.fps),
        cachePreview: s.space.mode === 'frame' && !s.fxPreview && !s.subtitlePreview && !s.animPreview &&
          !s.carouselPreview && !s.counterPreview && !previewMask && !s.focusUi.peak && !s.focusUi.show,
        // Упрощённый смаз при воспроизведении в кэш не идёт, но готовый полный кадр показывается всегда
        cacheKeep: !(s.playing && s.project.motionBlur && blurMax < MAX_SAMPLES),
      }
      // Под пером нужен весь исходник, даже на нулевом кадре. В проект и кэш этот вид не попадает.
      if (tracing && own) {
        scene.cachePreview = false
        const group = own.mask.drawGroup
        scene.clips = scene.clips.map(c => {
          if (c.id === own.clip.id) return withMasks(c, own.effectId, own.list.filter(m => m.kind !== 'draw'))
          if (group && s.selection.includes(c.id) && c.masks.some(m => m.drawGroup === group) && !effectiveLocked(s.clips, c))
            return withMasks(c, null, c.masks.filter(m => m.kind !== 'draw'))
          return c
        })
      }
      const b = comp.render(scene)
      previewFrames.publish(comp.cachedFrames)
      shown = scene
      // Просмотренное — как в AE: проигранный кусок целиком (пропуски воспроизведения догоняются после остановки), на паузе — кадр
      if (scene.cachePreview) {
        const f = frameOf(s.time, s.project.fps)
        if (s.playing && lastSeen !== null && f > lastSeen && f - lastSeen <= 8) for (let k = lastSeen + 1; k <= f; k++) watched.add(k)
        else watched.add(f)
        lastSeen = f
      }
      pending = null
      if (s.playing) ahead.close()
      else wake(150)
      const coverageFrame = previewMask ? layerFrame(previewMask.clip, b, s.project, !!previewMask.effectId) : null
      const coverageStep = previewMask ? maskSteps(previewMask.clip, [{ ...previewMask.mask, enabled: true }], renderTime(s.time, s.project.fps || 30), s.project.fps || 30)[0] : undefined
      if (tracing && coverageStep?.pen) coverageStep.pen.progress = 1
      setMaskCoverageVisible(!!coverageFrame && !!coverageStep && comp.drawMaskPreview(coverageFrame, coverageStep))
      setBoxes(b)
      rememberBoxes(b)
      viewRef.current = comp.view
      setViewInfo(comp.view)
    }
    const request = () => {
      if (!raf) raf = requestAnimationFrame(render)
    }

    // Фоновый просчёт, как зелёная полоса в AE: в простое кадры от плейхеда вперёд считаются по порядку в кэш.
    const ahead = new AheadVideo(() => wake(0))
    let shown: Scene | null = null
    const sample = (event: Event) => {
      if (!shown) return
      const request = (event as CustomEvent<SampleRequest>).detail
      const target = request.canvas
      target.width = canvas.width
      target.height = canvas.height
      // WebGL не хранит буфер после показа. Снимаем слой до возврата к обычному кадру.
      comp.render(sampleScene(shown, request))
      target.getContext('2d', { willReadFrequently: true })!.drawImage(canvas, 0, 0)
      comp.render(shown)
    }
    canvas.addEventListener('studiox:sample', sample)
    let pending: { frame: number; tries: number; scene: Scene; since?: number } | null = null
    const wake = (delay: number) => {
      clearTimeout(later)
      later = window.setTimeout(() => {
        later = 0
        if (!idle) idle = requestIdleCallback(step, { timeout: 200 })
      }, delay)
    }
    /** Кадры, что не встают в кэш и с нескольких попыток: просчёт идёт мимо них до следующей правки */
    const skipped = new Set<number>()
    /** Просмотренные кадры: только их кэш досчитывает сам. Правка слоя их забывает — снова зелёными они станут, когда их посмотрят */
    const watched = new Set<number>()
    let lastSeen: number | null = null
    /** Кадр видео ещё декодируется: шаг ждёт его, а не рисует чужой */
    let stalled = false
    const ready = (sc: Scene, t: number) => {
      const ok = sc.clips.every((c) => {
        if (c.kind !== 'video' || !isActive(c, t)) return true
        const a = sc.assets[c.assetId]
        return a?.kind !== 'video' || !!ahead.source(c, a, t)
      })
      if (!ok) stalled = true
      return ok
    }
    /** Кадр n для кэша: не на экран, видео — точным кадром из своего потока */
    const sceneAt = (sc: Scene, n: number): Scene => {
      const fps = sc.project.fps || 30, time = renderTime(n / fps, fps)
      return {
        ...sc, time, background: true, playing: false, peaking: false, blurMax: undefined,
        video: (c) => {
          const a = sc.assets[c.assetId]
          return a?.kind === 'video' ? ahead.source(c, a, time) : null
        },
      }
    }
    const step = (deadline: IdleDeadline) => {
      idle = 0
      const s = useEditor.getState()
      const sc = shown
      if (raf || s.playing || !sc || document.hidden) return
      const until = performance.now() + Math.max(6, Math.min(30, deadline.timeRemaining()))
      const fps = sc.project.fps || 30, focus = sc.cacheFocus ?? 0
      const total = Math.ceil(projectDuration(sc.clips) * fps - 1e-6)
      const next = () => {
        if (!sc.cachePreview) return null
        const { from, to } = comp.previewWindow(focus, total)
        let best: number | null = null
        for (const f of watched) if (f >= from && f < to && (best === null || f < best) && !comp.hasPreview(f) && !skipped.has(f)) best = f
        return best
      }
      stalled = false
      while (performance.now() < until && !stalled) {
        const n = next()
        if (n === null) break
        if (pending?.frame !== n) pending = { frame: n, tries: 0, scene: sceneAt(sc, n) }
        if (!ready(pending.scene, pending.scene.time)) {
          // Кадр файла не декодируется дольше 3 с (битый кусок) — мимо него, полоса не встаёт
          pending.since ??= performance.now()
          if (performance.now() - pending.since < 3000) break
          skipped.add(n)
          stalled = false
          continue
        }
        // Кадр не встаёт в кэш и с нескольких попыток (модель грузится, нет кадра файла) — дальше не считаем до правки
        if (++pending.tries > 3) {
          skipped.add(n)
          continue
        }
        comp.render(pending.scene)
      }
      previewFrames.publish(comp.cachedFrames)
      if (stalled) wake(ahead.failed ? 2000 : 30)
      else if (next() !== null) wake(0)
    }
    requestRef.current = request
    const offFrame = playback.onFrame(request)
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.project !== prev.project || s.subjects !== prev.subjects ||
          s.space !== prev.space || s.showGuides !== prev.showGuides || s.maskVersion !== prev.maskVersion) {
        comp.clearPreviewFrames()
        skipped.clear()
        watched.clear()
      } else if (s.clips !== prev.clips || s.assets !== prev.assets) {
        const affected = changedPreviewFrames(prev.clips, s.clips, s.project, prev.assets, s.assets)
        comp.clearPreviewFrames(affected)
        for (const f of watched) if (affected(f)) watched.delete(f)
        skipped.clear()
      }
      if (s.clips !== prev.clips || s.assets !== prev.assets) playback.syncClips()
      if (s.clips !== prev.clips) {
        void ensureFonts(s.clips).then((loaded) => {
          if (loaded) {
            comp.invalidate()
            request()
          }
        })
      }
      if (
        s.clips !== prev.clips ||
        s.fxPreview !== prev.fxPreview ||
        s.subtitlePreview !== prev.subtitlePreview ||
        s.animPreview !== prev.animPreview ||
        s.carouselPreview !== prev.carouselPreview ||
        s.counterPreview !== prev.counterPreview ||
        s.assets !== prev.assets ||
        s.subjects !== prev.subjects ||
        s.project !== prev.project ||
        s.space !== prev.space ||
        s.showGuides !== prev.showGuides ||
        s.focusUi !== prev.focusUi ||
        // Тот же кадр проекта рисовать незачем
        frameOf(s.time, s.project.fps) !== frameOf(prev.time, prev.project.fps) ||
        s.maskSel !== prev.maskSel ||
        s.showMaskCoverage !== prev.showMaskCoverage ||
        s.selection !== prev.selection ||
        s.playing !== prev.playing ||
        s.maskVersion !== prev.maskVersion
      )
        request()
    })
    const onFonts = () => {
      comp.invalidate()
      request()
    }
    // Шрифты грузит и панель (список шрифтов): сброс растров и кэша кадров — только если шрифт есть у слоёв
    const onFontsLoaded = (e: Event) => {
      const families = new Set((e as FontFaceSetLoadEvent).fontfaces.map((f) => f.family.replace(/["']/g, '')))
      if (useEditor.getState().clips.some((c) => 'fontFamily' in c && families.has(c.fontFamily))) onFonts()
    }
    document.fonts.addEventListener('loadingdone', onFontsLoaded)
    playback.syncClips()
    request()
    // Проект мог восстановиться до появления холста: шрифты его слоёв никто ещё не просил
    void ensureFonts(useEditor.getState().clips).then((loaded) => {
      if (loaded && compRef.current === comp) onFonts()
    })
    return () => {
      cancelAnimationFrame(raf)
      cancelIdleCallback(idle)
      clearTimeout(later)
      ahead.close()
      previewFrames.publish([])
      offFrame()
      unsub()
      canvas.removeEventListener('studiox:sample', sample)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      document.fonts.removeEventListener('loadingdone', onFontsLoaded)
      comp.dispose()
      compRef.current = null
    }
  }, [])

  // Сколько места есть
  useEffect(() => {
    const el = wrapRef.current!
    setStageWindow(el)
    const ro = new ResizeObserver(([entry]) => setWin({ width: entry.contentRect.width, height: entry.contentRect.height }))
    ro.observe(el)
    return () => {
      ro.disconnect()
      setStageWindow(null)
    }
  }, [])

  // Камера — кадр в окне: вписанный или увеличенный. Свободный вид — всё окно в масштабе вписанного кадра: кадр не прыгает, вокруг него видно больше
  const fit = fitScale(win, project)
  const box = frameBox(win, project, view)
  const stage = free ? { w: Math.floor(win.width), h: Math.floor(win.height) } : { w: box.w, h: box.h }
  const stagePos = free ? { left: 0, top: 0 } : { left: box.left, top: box.top }
  /** Окно холста в пикселях проекта */
  const size = free && fit ? { width: stage.w / fit, height: stage.h / fit } : { width: project.width, height: project.height }
  // Настоящие пиксели кадра: выше 100% рендер больше не растёт, а при большом увеличении они видны как есть
  const pixelated = !free && scalePercent(box.scale) >= PIXELATED_FROM

  useEffect(() => {
    useEditor.setState({ stageFit: fit })
  }, [fit])

  // Другой формат — снова вписать. При запуске формат не менялся: масштаб мог восстановиться из автосохранения
  const shownFormat = useRef(`${project.width}×${project.height}`)
  useEffect(() => {
    const format = `${project.width}×${project.height}`
    if (shownFormat.current === format) return
    shownFormat.current = format
    useEditor.setState({ stageView: FIT_VIEW })
  }, [project.width, project.height])

  useEffect(() => {
    if (fit) setViewport({ width: Math.floor(win.width) / fit, height: Math.floor(win.height) / fit })
  }, [fit, win.width, win.height])

  useEffect(() => {
    if (!stage.w) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    // В камере предел — пиксели кадра, в свободном виде — прежний логический размер
    const W = Math.max(1, Math.round(Math.min(free ? Math.round(size.width) : output.width, Math.round(stage.w * dpr)) * previewQuality))
    const next = { W, H: Math.max(1, Math.round(W * (free ? size.height / size.width : output.height / output.width))), view: size }
    const cur = sizeRef.current
    const sameView = cur.view.width === size.width && cur.view.height === size.height
    if (sameView && cur.W === next.W && cur.H === next.H) return
    const apply = () => {
      sizeRef.current = next
      requestRef.current()
    }
    if (!sameView || cur.W <= 1) {
      apply()
      return
    }
    // Пока идёт жест, холст растягивается браузером: цели не пересоздаются на каждый шаг. Остановились — кадр в нужном размере
    const id = setTimeout(apply, ZOOM_SETTLE)
    return () => clearTimeout(id)
    // Размер окна — по значению: объект новый на каждую отрисовку
  }, [stage.w, stage.h, size.width, size.height, free, output.width, output.height, previewQuality])

  /** Пиксели проекта на экранный пиксель */
  const unit = stage.w ? size.width / stage.w : 1
  /** Указатель в пикселях проекта */
  const toProject = (e: { clientX: number; clientY: number }) => {
    const r = stageRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * size.width, y: ((e.clientY - r.top) / r.height) * size.height }
  }

  /** Все слои под точкой (пиксели проекта) — сверху вниз. Рамки групп и заблокированные не отвечают. Внутри 3D-сцены — ближайшая. */
  const hits = (x: number, y: number) => {
    const clips = useEditor.getState().clips
    if (!viewInfo) return []
    const margin = 6 * unit
    const out: ClipBox[] = []
    let run: { b: ClipBox; depth: number }[] = []
    let runBatch = -2
    const flush = () => {
      run.sort((p, q) => p.depth - q.depth)
      for (const r of run) out.push(r.b)
      run = []
    }
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i]
      if (b.group) continue
      const c = clips.find((k) => k.id === b.id)
      // Слой «Маска» размером с кадр и невидим: он перехватывал бы любой клик. Выбирается на таймлайне
      if (!c || c.kind === 'mask' || effectiveLocked(clips, c)) continue
      const depth = spatialHit(b, viewInfo.pose, size, x, y, margin)
      if (depth === null) continue
      if (b.batch !== runBatch) {
        flush()
        runBatch = b.batch
      }
      run.push({ b, depth })
    }
    flush()
    return out
  }

  /** Что поедет: выделенные объекты, без содержимого выделенных групп. */
  const moveItems = (): MoveItem[] => {
    const s = useEditor.getState()
    const f = s.project.fps || 30
    const set = new Set(s.selection)
    const out: MoveItem[] = []
    for (const id of s.selection) {
      const c = s.clips.find((x) => x.id === id)
      if (!c || !c.props.position || effectiveLocked(s.clips, c) || transformAncestors(s.clips, c).some((a) => set.has(a.id))) continue
      const o = current<Vec3>(c, 'position')
      const pm = parentMat4(s.clips, c, s.time, f, s.project)
      const inv = invMat4(pm)
      if (!inv) continue
      const b = boxes.find(b => b.id === id), q = b && boxQuad(b)
      out.push({ id, w3: applyMat4(pm, o[0], o[1], o[2]), inv, bounds: q && {
        x: [Math.min(...q.map(p => p[0])), Math.max(...q.map(p => p[0]))],
        y: [Math.min(...q.map(p => p[1])), Math.max(...q.map(p => p[1]))],
      } })
    }
    return out
  }

  const startMove = (e: RPointerEvent) => {
    const { x, y } = toProject(e)
    drag.current = { kind: 'move', items: moveItems(), sx: x, sy: y }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  }

  /** ⌘/Ctrl+клик — слой под текущим, и внутри групп тоже (каждый следующий клик — глубже по стопке). */
  const deepSelect = (e: RPointerEvent) => {
    const { x, y } = toProject(e)
    const list = hits(x, y)
    if (!list.length) return
    const sel = useEditor.getState().selection
    const i = list.findIndex((b) => sel.includes(b.id))
    const next = list[(i + 1) % list.length]
    useEditor.getState().select(next.id)
    startMove(e)
  }

  const pathView = () => {
    const v = viewRef.current
    return v ? { pose: v.pose, project: size } : null
  }

  /** ⌘ + клик по траектории выделенного слоя — новый ключ на этом кадре; анимация не меняется. */
  const pathKeyAt = (e: RPointerEvent) => {
    const s = useEditor.getState()
    const f = s.project.fps || 30
    const paths: PathGeometry[] = []
    const view = pathView()
    if (!view) return false
    for (const id of s.selection) {
      const c = s.clips.find((x) => x.id === id)
      const g = c && buildPath(s.clips, c, f, s.keySelection, view)
      if (g) paths.push(g)
    }
    const { x, y } = toProject(e)
    const hit = nearestPathFrame(paths, x, y, 7 * unit)
    if (!hit) return false
    const id = insertKeyOnCurve(hit.clipId, 'position', hit.f)
    if (id) useEditor.setState({ keySelection: new Set([id]) })
    return true
  }

  // Клик по холсту: выбранный слой не перехватывается верхними — его рамка обрабатывает клики сама
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    // Клик мимо выбранной маски заканчивает её правку
    if (useEditor.getState().maskSel) useEditor.setState({ maskSel: null })
    if ((e.metaKey || e.ctrlKey) && pathKeyAt(e)) return
    clearKeySelection()
    if (e.metaKey || e.ctrlKey) return deepSelect(e)
    const { x, y } = toProject(e)
    const top = hits(x, y)[0]
    const s = useEditor.getState()
    if (!top) {
      // Рамка с пустого места; с Shift — добавить к выделенному
      if (!e.shiftKey) s.select(null)
      drag.current = { kind: 'band', x0: x, y0: y, base: e.shiftKey ? s.selection : [], moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    const target = pickLevel(top, s.clips, s.selection)
    if (e.shiftKey) {
      s.toggleSelect(target)
      if (!useEditor.getState().selection.includes(target)) return
    } else if (!s.selection.includes(target)) s.select(target)
    startMove(e)
  }

  const onSelectionDown = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (useEditor.getState().maskSel) useEditor.setState({ maskSel: null })
    if ((e.metaKey || e.ctrlKey) && pathKeyAt(e)) return
    clearKeySelection()
    if (e.metaKey || e.ctrlKey) return deepSelect(e)
    const { x, y } = toProject(e)
    if (e.shiftKey) {
      const top = hits(x, y)[0]
      const s = useEditor.getState()
      if (top) s.toggleSelect(pickLevel(top, s.clips, s.selection))
      return
    }
    drag.current = { kind: 'press', items: moveItems(), sx: x, sy: y, px: e.clientX, py: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onHandleDown = (e: RPointerEvent<SVGElement>, id: string) => {
    e.stopPropagation()
    if (e.button !== 0) return
    const s = useEditor.getState()
    const clip = s.clips.find((c) => c.id === id)
    if (!clip) return
    // Масштаб идёт вокруг опорной точки
    const w = boxes.find((b) => b.id === id)?.pivot
    if (!w) return
    const r = stageRef.current!.getBoundingClientRect()
    const cx = r.left + (w[0] / project.width) * r.width
    const cy = r.top + (w[1] / project.height) * r.height
    drag.current = { kind: 'scale', id, cx, cy, d0: Math.hypot(e.clientX - cx, e.clientY - cy), s0: current(clip, 'scale') }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  /**
   * Ручки видео и картинки. Уголок — пропорциональный масштаб, как всегда; ⇧ + уголок и стороны — растянуть по осям;
   * Ctrl или ⌘ — обрезать: край срезается, картинка не двигается и не искажается.
   */
  const onMediaDown = (e: RPointerEvent<SVGElement>, id: string, sx: number, sy: number) => {
    if (e.button !== 0 || !viewInfo) return
    const s = useEditor.getState()
    const clip = s.clips.find((c) => c.id === id)
    if (!clip || (clip.kind !== 'video' && clip.kind !== 'image')) return
    const crop = e.ctrlKey || e.metaKey
    if (!crop && sx && sy && !e.shiftKey) return onHandleDown(e, id)
    e.stopPropagation()
    const frame = layerFrame(clip, boxes, project)
    const view = { pose: viewInfo.pose, project: size }
    const q = toProject(e)
    const l0 = frame && fromStage(frame, view, q.x, q.y)
    const asset = s.assets[clip.assetId]
    if (!frame || !l0 || !asset || asset.kind === 'audio') return
    if (crop) {
      const { w, h } = baseSize(asset, s.project)
      const c0 = CROP_SIDES.map((p) => valueAt<number>(clip, p, s.time, s.project.fps || 30, 0)) as [number, number, number, number]
      drag.current = { kind: 'crop', id, frame, view, full: [-w / 2, -h / 2, w / 2, h / 2], c0, l0, sx, sy }
    } else {
      const a = current(clip, 'anchor')
      drag.current = { kind: 'stretch', id, frame, view, s0: current(clip, 'scale'), anchor: [a[0], a[1]], l0, ax: !!sx, ay: !!sy }
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  /** Уголок или сторона фигуры: меняется «Размер», противоположный край стоит на месте. */
  const onSizeDown = (e: RPointerEvent<SVGElement>, id: string, sx: number, sy: number) => {
    e.stopPropagation()
    if (e.button !== 0 || !viewInfo) return
    const s = useEditor.getState()
    const clip = s.clips.find((c) => c.id === id)
    const frame = clip && layerFrame(clip, boxes, project)
    const view = { pose: viewInfo.pose, project: size }
    const q = toProject(e)
    const l0 = frame && fromStage(frame, view, q.x, q.y)
    if (!clip || !frame || !l0) return
    const t = renderTime(s.time, s.project.fps || 30)
    const axes = localMat4(evalTransform(clip, t, s.project.fps || 30, s.project, parentMat4(s.clips, clip, t, s.project.fps || 30, s.project), s.clips))
    drag.current = { kind: 'size', id, frame, view, s0: current(clip, 'size'), p0: current(clip, 'position'), axes, sx, sy, l0 }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: RPointerEvent<Element>) => {
    let d = drag.current
    if (!d) return
    if (d.kind === 'stretch') {
      const q = toProject(e)
      const l = fromStage(d.frame, d.view, q.x, q.y)
      if (!l) return
      // Взятая точка идёт за указателем: anchor + f·(l₀ − anchor) = l, по каждой оси отдельно
      const { anchor, l0, s0 } = d
      const f = (i: 0 | 1) => {
        const r = (l[i] - anchor[i]) / (l0[i] - anchor[i] || 1e-9)
        return Math.max(0.02 / Math.max(1e-6, Math.abs(s0[i])), Math.min(20, r))
      }
      writeProp(d.id, 'scale', [d.ax ? s0[0] * f(0) : s0[0], d.ay ? s0[1] * f(1) : s0[1], s0[2]])
      return
    }
    if (d.kind === 'crop') {
      const q = toProject(e)
      const l = fromStage(d.frame, d.view, q.x, q.y)
      if (!l) return
      const [x0, y0, x1, y1] = d.full
      const W = x1 - x0
      const H = y1 - y0
      const [top, right, bottom, left] = d.c0
      // Между краями остаётся хотя бы процент картинки
      const gap = 0.01
      const dx = (l[0] - d.l0[0]) / W
      const dy = (l[1] - d.l0[1]) / H
      if (d.sx < 0) writeProp(d.id, 'cropLeft', Math.max(0, Math.min(1 - right - gap, left + dx)))
      if (d.sx > 0) writeProp(d.id, 'cropRight', Math.max(0, Math.min(1 - left - gap, right - dx)))
      if (d.sy < 0) writeProp(d.id, 'cropTop', Math.max(0, Math.min(1 - bottom - gap, top + dy)))
      if (d.sy > 0) writeProp(d.id, 'cropBottom', Math.max(0, Math.min(1 - top - gap, bottom - dy)))
      return
    }
    if (d.kind === 'size') {
      const q = toProject(e)
      const l = fromStage(d.frame, d.view, q.x, q.y)
      if (!l) return
      // Всё в осях слоя на момент нажатия: там противоположный край неподвижен
      const grab: [number, number] = [(d.sx * d.s0[0]) / 2, (d.sy * d.s0[1]) / 2]
      const N: [number, number] = [d.sx ? grab[0] + l[0] - d.l0[0] : 0, d.sy ? grab[1] + l[1] - d.l0[1] : 0]
      let k = 1
      if (e.shiftKey) {
        // Пропорции: проекция на диагональ от неподвижной точки; у стороны вторая ось — в том же отношении
        const f0: [number, number] = e.altKey ? [0, 0] : [-grab[0], -grab[1]]
        const ax = grab[0] - f0[0]
        const ay = grab[1] - f0[1]
        k = ((N[0] - f0[0]) * ax + (N[1] - f0[1]) * ay) / Math.max(1e-9, ax * ax + ay * ay)
        N[0] = d.sx ? f0[0] + ax * k : 0
        N[1] = d.sy ? f0[1] + ay * k : 0
      }
      // ⌥ — от центра: противоположный край зеркален
      const F: [number, number] = e.altKey ? [-N[0], -N[1]] : [-grab[0], -grab[1]]
      const w = Math.max(1, d.sx ? Math.abs(N[0] - F[0]) : d.s0[0] * Math.abs(k))
      const h = Math.max(1, d.sy ? Math.abs(N[1] - F[1]) : d.s0[1] * Math.abs(k))
      const c = applyDir(d.axes, d.sx ? (N[0] + F[0]) / 2 : 0, d.sy ? (N[1] + F[1]) / 2 : 0, 0)
      writeProp(d.id, 'size', [Math.round(w * 10) / 10, Math.round(h * 10) / 10, d.s0[2] ?? 0])
      writeProp(d.id, 'position', [d.p0[0] + c[0], d.p0[1] + c[1], d.p0[2] + c[2]])
      return
    }
    if (d.kind === 'press') {
      // Сдвинули больше чем на 3 px — это перетаскивание выбранного слоя
      if (Math.hypot(e.clientX - d.px, e.clientY - d.py) < 3) return
      d = drag.current = { kind: 'move', items: d.items, sx: d.sx, sy: d.sy }
    }
    if (d.kind === 'scale') {
      const k = Math.hypot(e.clientX - d.cx, e.clientY - d.cy) / Math.max(4, d.d0)
      // Не ноль и не бесконечность: иначе слой не поймать мышью
      const big = Math.max(Math.abs(d.s0[0]), Math.abs(d.s0[1]), 1e-6)
      const f = Math.max(0.05 / big, Math.min(8 / big, k))
      writeProp(d.id, 'scale', [d.s0[0] * f, d.s0[1] * f, d.s0[2] * f])
      return
    }
    const { x: px, y: py } = toProject(e)
    if (d.kind === 'band') {
      d.moved = true
      const b = { x0: d.x0, y0: d.y0, x1: px, y1: py }
      setBand(b)
      const s = useEditor.getState()
      const x0 = Math.min(b.x0, b.x1)
      const x1 = Math.max(b.x0, b.x1)
      const y0 = Math.min(b.y0, b.y1)
      const y1 = Math.max(b.y0, b.y1)
      const picked = new Set(d.base)
      for (const box of boxes) {
        if (box.group) continue
        const c = s.clips.find((k) => k.id === box.id)
        if (!c || effectiveLocked(s.clips, c)) continue
        const q = boxQuad(box)
        const qx0 = Math.min(...q.map((p) => p[0]))
        const qx1 = Math.max(...q.map((p) => p[0]))
        const qy0 = Math.min(...q.map((p) => p[1]))
        const qy1 = Math.max(...q.map((p) => p[1]))
        if (qx1 >= x0 && qx0 <= x1 && qy1 >= y0 && qy0 <= y1) picked.add(pickLevel(box, s.clips, d.base))
      }
      s.setSelection([...picked])
      return
    }
    if (!d.items.length) return
    // Сдвиг на холсте — в координатах проекта; прилипание к центру — у главного объекта
    let dx = px - d.sx
    let dy = py - d.sy
    const main = d.items[d.items.length - 1]
    const pose = viewRef.current?.pose
    if (!pose) return
    // Прилипание к центру кадра — там, где слой виден в кадре
    if (!free) {
      const at = toScreen(pose, main.w3, project)
      const vx = at.x + dx
      const vy = at.y + dy
      const v = Math.abs(vx - project.width / 2) < Math.min(SNAP * project.width, SNAP_SCREEN * unit)
      const h = Math.abs(vy - project.height / 2) < Math.min(SNAP * project.height, SNAP_SCREEN * unit)
      if (v) dx = project.width / 2 - at.x
      if (h) dy = project.height / 2 - at.y
      setGuides({ v, h })
      const s = useEditor.getState()
      if (s.snapping && !e.metaKey && !e.ctrlKey && !s.animPreview) {
        const targets = overlayCandidates(project, s.overlay)
        const sx = nearestSnap([at.x + dx, ...(main.bounds?.x ?? []).map(x => x + dx)], targets.x, OVERLAY_SNAP_SCREEN * project.width / stage.w)
        const sy = nearestSnap([at.y + dy, ...(main.bounds?.y ?? []).map(y => y + dy)], targets.y, OVERLAY_SNAP_SCREEN * project.height / stage.h)
        if (sx) dx += sx.delta
        if (sy) dy += sy.delta
        setOverlaySnap(sx || sy ? { x: sx?.target, y: sy?.target } : null)
      } else setOverlaySnap(null)
    }
    for (const it of d.items) {
      // В плоскости экрана на глубине слоя: точка под указателем остаётся под указателем
      const a = rayPlane(rayAt(pose, d.sx, d.sy, size), it.w3, pose.forward)
      const b = rayPlane(rayAt(pose, d.sx + dx, d.sy + dy, size), it.w3, pose.forward)
      if (!a || !b) continue
      const w = v3.add(it.w3, v3.sub(b, a))
      writeProp(it.id, 'position', applyMat4(it.inv, w[0], w[1], w[2]))
    }
  }

  const onPointerUp = (e: RPointerEvent<Element>) => {
    const d = drag.current
    drag.current = null
    setGuides({ v: false, h: false })
    setOverlaySnap(null)
    setBand(null)
    if (d?.kind === 'press') clickTop(e)
  }

  /** Просто клик: выбираем то, что видно сверху под курсором (например, картинку над большим видео). */
  const clickTop = (e: { clientX: number; clientY: number; target?: EventTarget | null }) => {
    const nullId = e.target instanceof Element ? e.target.closest('[data-null]')?.getAttribute('data-null') : null
    if (nullId) { useEditor.getState().select(nullId); return }
    const { x, y } = toProject(e)
    const top = hits(x, y)[0]
    const s = useEditor.getState()
    if (top) s.select(pickLevel(top, s.clips, s.selection))
  }

  /** Двойной клик: на шаг внутрь группы; на тексте — к редактированию; на пустом месте — новый текст. */
  const dive = (e: RMouseEvent) => {
    const { x, y } = toProject(e)
    const top = hits(x, y)[0]
    const s = useEditor.getState()
    if (!top) {
      // Новый текст — только в кадре: со стороны непонятно, куда его ставить
      if (e.target === e.currentTarget && s.space.mode === 'frame') s.addText({}, { position: [x, y, 0] })
      return
    }
    const chain = [...top.path, top.id]
    const main = s.selection[s.selection.length - 1]
    const at = chain.indexOf(main)
    if (at >= 0 && at < chain.length - 1) {
      s.select(chain[at + 1])
      return
    }
    if (at < 0 && chain.length > 1) {
      s.select(chain[Math.min(1, chain.length - 1)])
      return
    }
    const c = s.clips.find((k) => k.id === top.id)
    // Двойной клик по выделенной линии — правка её точек и ручек
    if (c?.kind === 'line' && c.id === main && s.selection.length === 1) {
      useEditor.setState({ lineEdit: c.id, maskSel: null, fxEdit: null })
      return
    }
    if (c?.kind === 'text') {
      s.select(c.id)
      requestAnimationFrame(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('aside textarea')
        ta?.focus()
        ta?.select()
      })
    }
  }

  // ---------- навигация по сцене ----------

  const hasObjects = () => useEditor.getState().clips.some(isObject)

  /**
   * В виде «Камера» средняя кнопка и Пробел + тянуть двигают сам холст, остальное — обычная работа со слоем.
   * В свободном виде ⌥ или Пробел + тянуть — орбита, с ⇧ или средней кнопкой — панорама, ⌥ + правая кнопка — приближение.
   * Опорная точка и путь важнее: у них ⌥ своё, а Пробел — рука поверх всего, как в «Камере».
   */
  const onNavDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (!hasObjects()) return
    const s = useEditor.getState()
    if (s.space.mode === 'frame') {
      if (e.button !== 1 && !(e.button === 0 && s.stageHand)) return
      e.preventDefault()
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      navDrag.current = { kind: 'canvas', x: e.clientX, y: e.clientY }
      markHandUsed()
      setPanning(true)
      return
    }
    const grab = e.button === 0 && s.stageHand
    if (!grab && (e.target as Element).closest('[data-anchor],[data-path-handle],[data-path-key]')) return
    const mid = e.button === 1
    const left = e.button === 0 && (e.altKey || grab)
    const right = e.button === 2 && e.altKey
    if (!mid && !left && !right) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    navDrag.current = { kind: right ? 'zoom' : mid || e.shiftKey ? 'pan' : 'orbit', x: e.clientX, y: e.clientY }
    if (grab) {
      markHandUsed()
      setPanning(true)
    }
  }

  const onNavMove = (e: RPointerEvent<HTMLDivElement>) => {
    const n = navDrag.current
    if (!n) return
    e.stopPropagation()
    const dx = e.clientX - n.x
    const dy = e.clientY - n.y
    n.x = e.clientX
    n.y = e.clientY
    if (n.kind === 'canvas') panStage(dx, dy)
    else if (n.kind === 'orbit') navOrbit(dx, dy)
    else if (n.kind === 'pan') navPan(dx * unit, dy * unit)
    else navZoom(Math.exp((dx - dy) * 0.006))
  }

  const onNavUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (!navDrag.current) return
    e.stopPropagation()
    navDrag.current = null
    setPanning(false)
  }

  // Трекпад. Камера: щипок и ⌘ + колесо — масштаб холста к точке под курсором, два пальца — сдвиг, когда кадр больше окна.
  // Свободный вид: два пальца — орбита, Shift — панорама, щипок — приближение
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      // Щипок над холстом не увеличивает страницу
      if (e.ctrlKey || e.metaKey) e.preventDefault()
      if (!hasObjects()) return
      const s = useEditor.getState()
      if (s.space.mode === 'frame') {
        e.preventDefault()
        const line = e.deltaMode === 1 ? 16 : 1
        // Щипок приходит с ctrl и мелкими шагами, колесо мыши с ⌘ — крупными
        if (e.metaKey) zoomStageAt(Math.exp(-Math.max(-150, Math.min(150, e.deltaY * line)) * 0.003), e.clientX, e.clientY)
        else if (e.ctrlKey) zoomStageAt(Math.exp(-Math.max(-40, Math.min(40, e.deltaY * line)) * 0.01), e.clientX, e.clientY)
        else scrollStage(-e.deltaX * line, -e.deltaY * line)
        return
      }
      e.preventDefault()
      const r = stageRef.current?.getBoundingClientRect()
      const u = 1 / Math.max(1e-6, (r?.height ?? 1) / sizeRef.current.view.height)
      if (e.ctrlKey || e.metaKey) navZoom(Math.exp(-e.deltaY * 0.01))
      else if (e.shiftKey) navPan(-e.deltaX * u, -e.deltaY * u)
      else navOrbit(-e.deltaX, -e.deltaY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const luminance = hasClips ? 0 : canvasLuminance(project.background)
  const checker = project.background === 'transparent'
  const moveHandlers = { onPointerMove, onPointerUp, onPointerCancel: onPointerUp }
  // Рамки выделенных слоёв — в экранных пикселях холста
  const k = stage.w / size.width
  const frames = selection.flatMap((id) => {
    const b = boxes.find((x) => x.id === id)
    if (!b || lineDrawing) return []
    return [{ id, outline: b.outline?.map(([x, y]) => [x * k, y * k] as [number, number]), quad: boxQuad(b).map(([x, y]) => [x * k, y * k] as [number, number]) }]
  })
  const resizeClips = resizeCandidates(useEditor.getState().clips, selection, boxes, time)
  const resizeClip = selection.length === 1 ? selected : resizeClips.length === 1 ? resizeClips[0] : undefined
  const single = resizeClip && resizeClips.some(c => c.id === resizeClip.id) ? frames.find(f => f.id === resizeClip.id) : null
  const qc = single ? [(single.quad[0][0] + single.quad[2][0]) / 2, (single.quad[0][1] + single.quad[2][1]) / 2] : [0, 0]
  // У фигуры уголки и стороны меняют её размер: обводка и скругление не растягиваются. У видео и картинки стороны растягивают,
  // а с Ctrl или ⌘ ручки обрезают. У остальных уголки — масштаб, как в монтажках
  const media = resizeClip?.kind === 'video' || resizeClip?.kind === 'image'
  const sizeHandles = (() => {
    if (!single || !viewInfo || !resizeClip || (resizeClip.kind !== 'shape' && !media)) return null
    const f = layerFrame(resizeClip, boxes, project)
    if (!f) return null
    const view = { pose: viewInfo.pose, project: size }
    const out: { x: number; y: number; sx: number; sy: number }[] = []
    for (const [sx, sy] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) {
      const p = toStage(f, view, ((f.x0 + f.x1) + sx * (f.x1 - f.x0)) / 2, ((f.y0 + f.y1) + sy * (f.y1 - f.y0)) / 2)
      if (p) out.push({ x: p[0] * k, y: p[1] * k, sx, sy })
    }
    return out
  })()
  const stagePass = { down: onSelectionDown, move: onPointerMove, up: onPointerUp, click: clickTop, dive }
  // Пустая группа и свет рамки не имеют, но собственные оси у них есть.
  const gizmo = viewInfo && selected && !playing && !lineDrawing && !lineEditing && isVisibleAt(useEditor.getState().clips, selected, renderTime(time, project.fps || 30)) && (selected.tool3d && isObject(selected) || selected.kind === 'light' && free)
    ? <Gizmo key={`${selected.id}:${free}`} camera={!free} quad={single?.quad} pose={viewInfo.pose} k={k} unit={unit} size={size} toProject={toProject} pass={stagePass} /> : null

  return (
    <div
      ref={wrapRef}
      data-stage-window=""
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(SHAPE_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(SHAPE_DRAG)
        if (!id || !viewInfo) return
        e.preventDefault()
        e.stopPropagation()
        const { x, y } = toProject(e)
        const p = rayPlane(rayAt(viewInfo.pose, x, y, size), [0, 0, 0], [0, 0, 1])
        if (p) void addLibraryShape(id, p)
      }}
      // Окно — до краёв основной области сверху и по бокам: увеличенный кадр занимает всё и обрезается здесь,
      // панели не перекрывает. Снизу — ровный стык с таймлайном без зазора и наложения на кадр
      className="relative isolate min-h-0 flex-1 overflow-hidden"
      // Клик мимо холста — снять выделение
      onPointerDown={(e) => e.target === e.currentTarget && useEditor.getState().select(null)}
      onPointerDownCapture={onNavDown}
      onPointerMoveCapture={onNavMove}
      onPointerUpCapture={onNavUp}
      onPointerCancelCapture={onNavUp}
      onPointerEnter={() => setStageHover(true)}
      onPointerLeave={() => setStageHover(false)}
      // Ctrl + клик на Mac открывает меню браузера: пока обрезаем, оно не нужно
      onContextMenu={(e) => (e.altKey || drag.current?.kind === 'crop') && e.preventDefault()}
    >
      <div ref={stageRef} className="absolute" style={{ left: stagePos.left, top: stagePos.top, width: stage.w, height: stage.h }}>
        <div className="absolute inset-0 overflow-hidden" style={{ background: checker ? 'repeating-conic-gradient(#2b2b33 0 25%, #1d1d24 0 50%) 0 0 / 20px 20px' : '#000' }}>
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" style={{ imageRendering: pixelated ? 'pixelated' : undefined }} />
        </div>
        <div data-stage-input="" className="absolute inset-0 touch-none select-none" onPointerDown={onPointerDown} onDoubleClick={dive} {...moveHandlers}>
          {guides.v && <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-accent/70" />}
          {guides.h && <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-accent/70" />}
        </div>
        {/* В других видах холст — это окно в сцену: значки не вылезают на панели */}
        <FrameOverlay width={win.width} height={win.height} left={stagePos.left} top={stagePos.top} w={stage.w} h={stage.h} flash={overlaySnap} />
        <div data-stage-editing-overlays className={cx('pointer-events-none absolute inset-0', free && 'overflow-hidden')} style={{ visibility: previewingAnimation ? 'hidden' : undefined }}>
        {frames.length > 0 && (
          // Рамка выбранного слоя — поверх всего и не обрезается краями холста.
          // Перетаскивание внутри неё всегда двигает выбранный слой, даже если сверху лежат другие.
          <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width={stage.w} height={stage.h}>
            {frames.map((f) => (
              <polygon
                key={f.id}
                data-selection-frame={f.id}
                points={(f.outline ?? f.quad).map((p) => p.join(',')).join(' ')}
                fill="transparent"
                stroke={selected?.kind === 'group' && selected.carousel ? 'none' : FRAME_STYLE.stroke}
                strokeWidth={FRAME_STYLE.strokeWidth}
                strokeOpacity={resizeClips.length > 1 ? 0.5 : 1}
                pointerEvents="all"
                className="cursor-move"
                onPointerDown={onSelectionDown}
                onDoubleClick={dive}
                {...moveHandlers}
              >
                <title>{`Тяни — двигать выбранный слой · клик — выбрать верхний под курсором · уголки — размер · ⌘+клик — слой под ним · двойной клик — ${selected?.kind === 'line' ? 'править точки линии' : 'внутрь папки'}`}</title>
              </polygon>
            ))}
          </svg>
        )}
        {/* Порядок снизу вверх: рамка, инструмент, уголки, опорная точка и путь. */}
        {!free && gizmo}
        {!free && !playing && !maskOn && !fxOn && !lineDrawing && !lineEditing && (
          <MultiResizeOverlay boxes={boxes} k={k} toProject={toProject} pass={stagePass} flash={setOverlaySnap} />
        )}
        {!free && !playing && !maskOn && !fxOn && !lineDrawing && !lineEditing && <ArrangeOverlay boxes={boxes} k={k} toProject={toProject} />}
        {/* Уголки — размер. Со стороны размер не задают: для этого панель и строка свойства */}
        {single && !free && !maskOn && !fxOn && !lineEditing && sizeHandles && (
          <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width={stage.w} height={stage.h}>
            {sizeHandles.map(({ x, y, sx, sy }) => (
              <SquareHandle
                key={`${sx}${sy}`}
                data-size-handle={`${sx},${sy}`}
                // Уголки — с тем же номером, что у уголков масштаба: по часовой от левого верхнего
                data-selection-handle={sx && sy ? CORNERS.indexOf(`${sx},${sy}`) : undefined}
                x={x}
                y={y}
                size={sx && sy ? 8 : 7}
                style={{ cursor: cornerCursor(qc[0], qc[1], x, y) }}
                onPointerDown={(e) => (media ? onMediaDown(e, single.id, sx, sy) : onSizeDown(e, single.id, sx, sy))}
                onContextMenu={(e) => e.preventDefault()}
                {...moveHandlers}
              >
                <title>{media ? (sx && sy ? 'Тяни — масштаб (⇧ — без пропорций) · Ctrl или ⌘ — обрезать' : 'Тяни — растянуть · Ctrl или ⌘ — обрезать') : 'Тяни — размер фигуры (⇧ — пропорции, ⌥ — от центра)'}</title>
              </SquareHandle>
            ))}
          </svg>
        )}
        {single && !free && !maskOn && !fxOn && !lineEditing && !sizeHandles && resizeClip?.kind !== 'mask' && !(selected?.kind === 'group' && selected.carousel) && (
          <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible" width={stage.w} height={stage.h}>
            {single.quad.map(([x, y], i) => (
              <SquareHandle
                key={i}
                data-selection-handle={i}
                x={x}
                y={y}
                style={{ cursor: cornerCursor(qc[0], qc[1], x, y) }}
                onPointerDown={(e) => onHandleDown(e, single.id)}
                {...moveHandlers}
              />
            ))}
          </svg>
        )}
        {maskCoverageVisible && <span data-mask-coverage="" hidden aria-hidden="true" />}
        <MotionOverlay boxes={boxes} k={k} unit={unit} toProject={toProject} pass={stagePass} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} />
        <AnimationPathOverlay k={k} toProject={toProject} hidden={playing || free || maskOn || fxOn || lineDrawing || lineEditing || previewingAnimation} />
        <FxOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} free={free} />
        <GradientOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} />
        <TextPathOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} hidden={playing || free || maskOn || fxOn || lineDrawing || lineEditing || previewingAnimation} />
        {viewInfo && <SceneOverlay view={viewInfo} k={k} width={stage.w} height={stage.h} toProject={toProject} pass={stagePass} />}
        <TrackOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} hidden={playing || free || maskOn || fxOn || lineDrawing || lineEditing || previewingAnimation} />
        <CameraHoldOverlay k={k} toProject={toProject} hidden={playing || free || maskOn || fxOn || lineDrawing || lineEditing || previewingAnimation} />
        {/* Выбранная маска — поверх значков слоя: её ручки внутри рамки */}
        <MaskOverlay area boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} free={free} />
        <MaskOutlines boxes={boxes} k={k} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} free={free} />
        <MaskOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} free={free} />
        {/* Со стороны — стрелки и кольца */}
        {free && gizmo}
        {/* Перо и правка точек линии — поверх всего: клик по холсту ставит точку, а не выбирает слой */}
        <LineOverlay boxes={boxes} k={k} unit={unit} camera={!free} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} />
        <TextCurveOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} hidden={playing || free || previewingAnimation} />
        <MotionPathOverlay boxes={boxes} k={k} toProject={toProject} view={viewInfo ? { pose: viewInfo.pose, project: size } : null} hidden={playing || free || previewingAnimation || maskOn || fxOn} />
        {viewInfo && <CarouselOverlay view={{ pose: viewInfo.pose, project: size }} k={k} toProject={toProject} hidden={playing || lineDrawing || lineEditing || previewingAnimation || maskOn || fxOn} />}
        {viewInfo && <FocusOverlay view={{ pose: viewInfo.pose, project: size }} k={k} toProject={toProject} boxes={boxes} dock={{ w: stage.w, h: stage.h, room: free ? 0 : win.width - stagePos.left - stage.w, roomLeft: free ? 0 : stagePos.left, roomTop: free ? 0 : stagePos.top, roomBottom: free ? 0 : win.height - stagePos.top - stage.h }} hidden={playing || lineDrawing || lineEditing || previewingAnimation || maskOn || fxOn} />}
        {viewInfo && !free && <CameraFocusOverlay view={{ pose: viewInfo.pose, project: size }} k={k} toProject={toProject} boxes={boxes} hidden={playing || lineDrawing || lineEditing || previewingAnimation || maskOn || fxOn} />}
        </div>
        {band && (
          <div
            className="pointer-events-none absolute border border-white/70 bg-white/10"
            style={{ left: Math.min(band.x0, band.x1) * k, top: Math.min(band.y0, band.y1) * k, width: Math.abs(band.x1 - band.x0) * k, height: Math.abs(band.y1 - band.y0) * k }}
          />
        )}
        {!hasClips && !lineDrawing && (
          <button
            type="button"
            onClick={onPickMedia}
            data-empty-stage=""
            aria-label="Выбрать файлы"
            title="Каждый файл станет отдельным слоем"
            className="group absolute inset-0 flex cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden text-center"
            style={{ color: luminance > 0.179 ? 'black' : 'white' }}
          >
            <span className="flex items-center gap-2 rounded-[4px] border border-current/40 px-4 py-2 text-[13px] font-semibold transition-colors group-hover:border-current">
              <Upload size={16} />
              {stage.w >= 180 && 'Выбрать файлы'}
            </span>
            {stage.w >= 180 && stage.h >= 90 && (
              <span className={cx('text-[12px]', (luminance < 0.09 || luminance > 0.32) && 'opacity-80')}>
                или перетащи их сюда
              </span>
            )}
            {stage.w >= 140 && stage.h >= 140 && (
              <span className="mt-2 text-[11px] tabular-nums">Холст {output.width} × {output.height}</span>
            )}
          </button>
        )}
        {error && <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-accent">{error}</div>}
      </div>
      {(hand || panning) && <div data-stage-hand="" className={cx('absolute inset-0 z-20 touch-none', panning ? 'cursor-grabbing' : 'cursor-grab')} />}
    </div>
  )
}
