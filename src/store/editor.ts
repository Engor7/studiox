import { morphConflict, MORPH_CONFLICT } from '../lib/morph'
import { mapVector } from '../lib/vectorMap'
import type { AnimationPreview } from '../lib/animationPreview'
import type { CounterPreview } from '../lib/counterLooks'
import { create, type StateCreator } from 'zustand'
import type { ExportProgress, ExportResult } from '../lib/exporter'
import { createJSONStorage, persist } from 'zustand/middleware'
import { MODELS, type ModelId } from '../lib/models'
import type { SpaceView } from '../lib/space'
import type { StageView } from '../lib/stageView'
import type { AlignReference } from '../lib/align'
import { selectionLayoutDefaults, type SelectionLayout } from '../lib/layout'
import { setCardAssets } from '../lib/carousel/size'
import { DEFAULT_OVERLAY, type OverlaySettings } from '../lib/overlays'
import { TRACKERS, type TrackerId } from '../lib/trackers'
import { DEFAULT_PROJECT, DEFAULT_PROJECT_NAME, newId, newTextClip } from '../lib/project'
import { pickColor } from '../lib/objectColors'
import { frameStart, snapToFrame } from '../lib/timecode'
import { aliveKeys, retimeProject, retimeRange } from '../lib/retime'
import { fits, moveTrack, normalize, siblingRows, toNewTrack, trackIds, trackIndex } from '../lib/tracks'
import { effectiveLocked, growParents } from '../lib/tree'
import type { Asset, Clip, EasePreset, GroupClip, Project, SubtitleStyle, SubtitleDoc, Subject, SubjectRuntime, TextClip, Value, Vec3, ViewMode } from '../lib/types'

export interface ExportState {
  status: 'idle' | 'running' | 'done' | 'error'
  progress: number
  error: string | null
  url: string | null
  fileName: string | null
  detail?: ExportProgress | null
  result?: Omit<ExportResult, 'blob'> | null
  inMemory?: boolean
}

export interface ModelLoad {
  name: string
  loaded: number
  total: number
  ready: boolean
  device: string | null
}

/** Инструмент выделения: добавить в объект, убрать из объекта, рамка вокруг объекта */
export type PromptTool = 'add' | 'remove' | 'box' | 'brush' | 'pen'

/** Окно «Вырезать объект» */
export interface CutState {
  clipId: string | null
  subjectId: string | null
  /** Клики по кадру уточняют объект */
  editing: boolean
  tool: PromptTool
  view: ViewMode
  /** Время внутри окна — секунды исходника */
  srcTime: number
}

/** Инструмент таймлайна: выделение или лезвие (клик по клипу — разрезать) */
export type TimelineTool = 'select' | 'blade'

/** Отрезок между отметками начала и конца (I / O), секунды таймлайна, [a, b) */
export interface MarkRange {
  a: number
  b: number
}

/**
 * Какие свойства показаны под строкой таймлайна: все разделы (стрелка), выбранные (A P S R T)
 * или анимированные (U). Нет записи — строка свёрнута.
 * open — папка была открыта стрелкой, когда на ней показали свойства клавишей: содержимое остаётся видно.
 */
export type RowView = { mode: 'all' } | { mode: 'list'; paths: string[]; open?: boolean } | { mode: 'anim'; open?: boolean }

/** Строки содержимого папки видны */
export const rowOpen = (v: RowView | undefined) => !!v && (v.mode === 'all' || !!v.open)

/** Редактор кривых: графики значения или скорости */
export type GraphMode = 'value' | 'speed'

/** Ширина колонки названий таймлайна */
export const LABEL_W_DEFAULT = 320
export const LABEL_W_MIN = 240
export const LABEL_W_MAX = 640

const NO_KEYS: ReadonlySet<string> = new Set()
const NO_SELECTION: string[] = []

export const IDLE_RUNTIME: SubjectRuntime = { phase: 'idle', dirtyFwd: null, dirtyBwd: null, done: 0, total: 0, error: null }

export interface FxPreview {
  clipId: string
  values: Record<string, Value>
  data?: Record<string, unknown>
  /** Поля слоя на время просмотра; его props дополняют свойства слоя (стиль «Градиент» у линии) */
  patch?: Partial<Clip>
}

export interface EditorState {
  /** Название проекта: не настройка кадра, поэтому не в project и не в отмене */
  projectName: string
  /** Есть правки, которых нет в папке проекта */
  unsaved: boolean
  /** Имя папки проекта; null — проект ещё не сохранялся */
  projectFolder: string | null
  /** Идёт сохранение в папку: сколько файлов скопировано из скольких */
  saving: { done: number; total: number } | null
  /** Растёт, когда открыт другой проект: панели и холст создаются заново, ничего не помнят о прошлом */
  session: number
  /** Проект открывается из папки */
  opening: boolean
  /** Открыт вопрос «сохранить изменения?» */
  askSave: boolean
  /** Открыто окно ненайденных файлов */
  relinkOpen: boolean
  /** Открыто окно «Место на диске» */
  storageOpen: boolean
  project: Project
  assets: Record<string, Asset>
  /** Слои снизу вверх: последний — поверх всех */
  clips: Clip[]
  /** Выделенные объекты; последний — главный: его показывает инспектор */
  selection: string[]
  /** Поле имени на таймлайне: только интерфейс, вне истории и документа */
  renamingId: string | null
  /** Выделенные ключи (id). Выделение ключей и объектов независимо: рамка по ключам объекты не меняет. */
  keySelection: ReadonlySet<string>
  /** Что показано под строками таймлайна, по дорожкам */
  rowView: Record<string, RowView>
  /** Открыт ли раздел свойств: `${track}:${section}`. Нет записи — как по умолчанию у раздела */
  sectionOpen: Record<string, boolean>
  labelWidth: number
  /** Редактор кривых вместо дорожек */
  graphOpen: boolean
  graphMode: GraphMode
  /** Свойства, выбранные для графиков (`clipId:path`). Действует, пока выделение объектов то же самое: тот же массив. */
  graphFocus: { selection: string[]; items: string[] } | null
  /** Свои кривые: хранятся между запусками */
  subtitleStyles: SubtitleStyle[]
  subtitlePreview: { folderId: string; doc: SubtitleDoc; time: number } | null
  /** Примерка готовой карусели: папка в готовом виде только для холста, без истории и файла; time — свой ход примерки */
  carouselPreview: { group: GroupClip; preset: string; time?: number } | null
  /** У какой карусели открыты «Готовые карусели»: открываются сами у только что созданной */
  carouselLibrary: string | null
  /** Фокус камеры на холсте: ждёт тык пипетки, тянут прицел (подсветка резкого), подсветка включена кнопкой */
  focusUi: { pick: boolean; peak: boolean; show: boolean }
  easePresets: EasePreset[]
  /** Просмотр значения при наведении: только холст, в проект и отмену не попадает */
  animPreview: AnimationPreview | null
  counterPreview: CounterPreview | null
  fxPreview: FxPreview | null
  /** Эффект, который правится на холсте: только интерфейс */
  gradeEdit: string | null
  /** zone — на холсте пипетка зоны глубины эффекта по глубине (`lib/depthFront.ts`), а не его собственная правка */
  fxEdit: { clipId: string; effectId: string; zone?: true } | null
  paintEdit: { clipId: string; side: 'fill' | 'stroke' } | null
  inspectorEffect: { clipId: string; effectId: string } | null
  effectRowHeights: Record<string, number>
  /** Маска, которая правится на холсте: только интерфейс. Действует, пока её слой — главный в выделении */
  maskSel: { clipId: string; maskId: string; tool?: 'hand' | 'pen' | 'edit' } | null
  /** Цветная область выбранной маски: настройка просмотра, вне проекта и истории */
  showMaskCoverage: boolean
  /** Пунктир источника из По слою: по умолчанию скрыт */
  showMatteOutline: boolean
  /** Рисование новой линии пером или от руки и слой, который сейчас рисуется: только интерфейс */
  lineTool: { kind: 'pen' | 'free'; clipId: string | null } | null
  /** Линия, точки которой правятся на холсте: только интерфейс. Действует, пока она главная в выделении */
  lineEdit: string | null
  /** Выбранные точки правимой линии: по ним стрелки X Y Z на холсте и точные числа в инспекторе. Только интерфейс */
  linePoints: number[]
  motionPathTool: { clipId: string; mode: 'pen' | 'free' | 'pick'; path: import('../lib/bezier').BezierPath } | null
  textCurveTool: { clipId: string; mode: 'edit' | 'pen' | 'pick' } | null
  /** Вид на холсте: только редактор, в историю и экспорт не попадает */
  space: SpaceView
  /** Доля разрешения рендера только на холсте */
  previewQuality: 1 | 0.5 | 0.25
  /** Оси манипулятора: слоя или мира */
  /** Сетка пола и значок осей */
  showGuides: boolean
  /** Сетка кадрирования, направляющие и безопасные зоны; отдельно от сетки пола */
  overlay: OverlaySettings
  libraryOpen: boolean
  soundsOpen: boolean
  sfxFavorites: string[]
  sfxRecent: string[]
  sfxVolume: number
  sfxHover: boolean
  shapePreviewColors: boolean
  shapeInsertColors: boolean
  /** Плавность рисования линии от руки, 0…1: сглаживание штриха до перевода в кривые */
  freehandSmooth: number
  /** Новая линия появляется прорисовкой с плейхеда; выключено — сразу целиком */
  lineDrawIn: boolean
  brushSize: number
  brushSmooth: number
  shapeFavorites: string[]
  effectRecent: string[]
  shapeRecent: string[]
  /** Масштаб и сдвиг холста в виде «Камера»: только редактор, в историю и экспорт не попадает */
  stageView: StageView
  /** null — по кадру для одного слоя, по выделению для нескольких; выбор вне истории. */
  alignReference: AlignReference | null
  selectionLayout: SelectionLayout
  /** Масштаб вписанного кадра, экранные пиксели на пиксель проекта: его знает холст, показывает панель вида */
  stageFit: number
  /** Пробел зажат над холстом: тянешь — двигается холст */
  stageHand: boolean
  time: number
  playing: boolean
  /** Повтор всего ролика при просмотре */
  loopPlayback: boolean
  importing: boolean
  importError: string | null

  /** Объекты, вырезаемые из видеослоёв */
  subjects: Subject[]
  runtime: Record<string, SubjectRuntime>
  matting: ModelId
  tracker: TrackerId
  modelLoad: Partial<Record<'tracker' | 'matting', ModelLoad>>
  /** Растёт при изменении масок — для перерисовки */
  maskVersion: number
  lastPredict: { subjectId: string; frame: number; iou: number; score: number; ms: number } | null
  cut: CutState

  exportState: ExportState
  exportOpen: boolean

  /** Таймлайн: инструмент, отрезок I/O, прилипание, масштаб (пикс/с; null — весь проект в окне) */
  tool: TimelineTool
  range: MarkRange | null
  snapping: boolean
  /** Цветные контуры и движение только на холсте, до закрытия проекта. */
  technicalView: boolean
  zoom: number | null
  /** Прокрутка таймлайна: только чтобы вернуться на то же место после перезагрузки */
  timelineScroll: { x: number; y: number }
  /** Однократно показать клип после раскрытия строк таймлайна */
  timelineReveal: string | null
  /** Сколько файлов ещё копируется на диск проекта */
  mediaCopying: number
  canUndo: boolean
  canRedo: boolean
  /** Короткое сообщение над таймлайном («Скопировано», «Плейхед не на клипе»…) */
  notice: { text: string; at: number } | null

  /** Настройки кадра как есть. fps здесь меняет только число, ключи остаются на своих номерах: для первого импорта и проверок. Интерфейс меняет частоту через setFps */
  setProject: (p: Partial<Project>) => void
  /** Выбор частоты пользователем: время сохраняется, ключи и границы клипов пересчитываются */
  setFps: (fps: number) => void
  /** Новый слой: на новой дорожке над выбранным (или поверх всех); track — на эту дорожку, если там свободно */
  addClip: (c: Clip, opts?: { track?: string }) => void
  addText: (p?: Partial<TextClip>, values?: Record<string, Value>) => void
  updateClip: (id: string, p: Partial<Clip>) => void
  /** Сдвинуть слой выше (+1) или ниже (−1) */
  moveClip: (id: string, dir: 1 | -1) => void
  /** Поставить слой на место index среди дорожек (0 — самая нижняя, Infinity — самая верхняя) */
  moveClipTo: (id: string, index: number) => void
  /** Выделить один объект или снять выделение */
  select: (id: string | null) => void
  /** Добавить объект к выделению или убрать из него (Shift) */
  toggleSelect: (id: string) => void
  setSelection: (ids: string[]) => void
  setCut: (p: Partial<CutState>) => void
  setExportOpen: (open: boolean) => void
}

/** Позиции слоёв и их ключей — в долях нового холста. */
function rescalePositions(clips: Clip[], from: Project, to: Project): Clip[] {
  const kx = to.width / from.width
  const ky = to.height / from.height
  // Глубина — по большей стороне, как и расстояние камеры: Z = 0 по-прежнему как 2D, а камера там же относительно кадра
  const kz = Math.max(to.width, to.height) / Math.max(from.width, from.height)
  const map = (v: Vec3): Vec3 => [v[0] * kx, v[1] * ky, v[2] * kz]
  return clips.map(c => {
    const clip = mapVector(mapVector(c, 'position', map), 'target', map)
    for (const edge of ['enter', 'exit'] as const) {
      const a = clip[edge]
      if (a?.origin) clip[edge] = { ...a, origin: { x: a.origin.x * kx, y: a.origin.y * ky } }
    }
    return clip
  })
}

// И действия стора, и прямые setState из таймлайна проходят одну проверку до записи в историю.
function withMorphGuard(init: StateCreator<EditorState>): StateCreator<EditorState> {
  return (write, get, api) => {
    const set: typeof write = (patch, replace?: boolean) => {
      const s = get()
      const next = typeof patch === 'function' ? patch(s) : patch
      if (next.clips && next.clips !== s.clips && morphConflict(s.clips, next.clips, (next.project ?? s.project).fps || 30)) {
        return write({ notice: { text: MORPH_CONFLICT, at: Date.now() } })
      }
      return replace ? write(next as EditorState, true) : write(next)
    }
    api.setState = set
    return init(set, get, api)
  }
}

export const useEditor = create<EditorState>()(
  persist(
    withMorphGuard((set, get) => ({
      projectName: DEFAULT_PROJECT_NAME,
      unsaved: false,
      projectFolder: null,
      saving: null,
      session: 0,
      opening: false,
      askSave: false,
      relinkOpen: false,
      storageOpen: false,
      project: DEFAULT_PROJECT,
      assets: {},
      clips: [],
      selection: [],
      renamingId: null,
      keySelection: NO_KEYS,
      rowView: {},
      sectionOpen: {},
      labelWidth: LABEL_W_DEFAULT,
      graphOpen: false,
      graphMode: 'value',
      graphFocus: null,
      subtitleStyles: [],
      subtitlePreview: null,
      carouselPreview: null,
      carouselLibrary: null,
      focusUi: { pick: false, peak: false, show: false },
      easePresets: [],
      animPreview: null,
      counterPreview: null,
      fxPreview: null,
      gradeEdit: null,
      fxEdit: null,
      paintEdit: null,
      inspectorEffect: null,
      effectRowHeights: {},
      maskSel: null,
      showMaskCoverage: true,
      showMatteOutline: false,
      lineTool: null,
      motionPathTool: null,
      lineEdit: null,
      linePoints: [],
      textCurveTool: null,
      space: { mode: 'frame', orbit: { target: [540, 960, 0], dist: 2667, yaw: 0, pitch: 0, zoom: 2667 } },
      previewQuality: 1,
      showGuides: true,
      overlay: DEFAULT_OVERLAY,
      libraryOpen: false,
      soundsOpen: false,
      sfxFavorites: [],
      sfxRecent: [],
      sfxVolume: 0.7,
      sfxHover: false,
      shapePreviewColors: false,
      shapeInsertColors: false,
      freehandSmooth: 0.5,
      lineDrawIn: true,
      brushSize: 80,
      brushSmooth: 0.5,
      shapeFavorites: [],
      effectRecent: [],
      shapeRecent: [],
      stageView: { scale: null, ox: 0, oy: 0 },
      alignReference: null,
      selectionLayout: selectionLayoutDefaults(),
      stageFit: 0,
      stageHand: false,
      time: 0,
      playing: false,
      loopPlayback: false,
      importing: false,
      importError: null,
      subjects: [],
      runtime: {},
      matting: 'ben2',
      tracker: 'precise',
      modelLoad: {},
      maskVersion: 0,
      lastPredict: null,
      cut: { clipId: null, subjectId: null, editing: false, tool: 'add', view: 'overlay', srcTime: 0 },
      exportState: { status: 'idle', progress: 0, error: null, url: null, fileName: null },
      exportOpen: false,
      tool: 'select',
      range: null,
      snapping: true,
      technicalView: false,
      zoom: null,
      timelineScroll: { x: 0, y: 0 },
      timelineReveal: null,
      mediaCopying: 0,
      canUndo: false,
      canRedo: false,
      notice: null,

      setProject: (p) =>
        set((s) => {
          const project = { ...s.project, ...p }
          // Смена формата: позиции пересчитываются пропорционально, вместе с ключами
          if (project.width === s.project.width && project.height === s.project.height) return { project }
          if (!p.guides) project.guides = {
            x: s.project.guides.x.map(x => x * project.width / s.project.width),
            y: s.project.guides.y.map(y => y * project.height / s.project.height),
          }
          // Трек живёт в единицах видео, а они зависят от кадра: ключи собираются заново
          return { project, clips: rescalePositions(s.clips, s.project, project), space: { ...s.space, mode: 'frame' as const, orbitSet: false } }
        }),
      setFps: (fps) =>
        set((s) => {
          const { clips, project } = s.project.fps === fps ? s : retimeProject(s.clips, s.project, fps, s.assets)
          return { clips, project: { ...project, fpsAuto: false }, time: snapToFrame(s.time, fps), range: retimeRange(s.range, fps), keySelection: aliveKeys(clips, s.keySelection) }
        }),
      addClip: (c, opts) =>
        set((s) => {
          const fps = s.project.fps || 30
          // Ключи стоят на кадрах: клип начинается на границе кадра
          const start = Math.max(0, frameStart(c.start, fps))
          const end = start + c.duration
          if (opts?.track && s.clips.some((x) => x.track === opts.track) && fits(s.clips, opts.track, start, end)) {
            const near = s.clips.filter((x) => x.track === opts.track)
            const placed = { ...c, start, track: opts.track, color: c.color || pickColor(s.clips, near) }
            return { clips: normalize([...s.clips, placed], trackIds(s.clips)), selection: [c.id], keySelection: NO_KEYS }
          }
          // Новая дорожка — прямо над дорожкой выбранного слоя (или поверх всех)
          const sel = primaryClip(s)
          const clips = [...s.clips]
          const track = newId('k')
          // На том же уровне, что и выделенный: новый слой внутри группы, если выделен объект в ней
          const parent = c.parent ?? sel?.parent ?? null
          const sibs = sel && sel.parent === parent ? siblingRows(s.clips, sel.track).map((r) => r.id) : trackIndex(s.clips).roots.map((r) => r.id)
          const rank = sel && sel.parent === parent ? sibs.flatMap((id) => (id === sel.track ? [id, track] : [id])) : [...sibs, track]
          clips.push({ ...c, start, track, parent, color: c.color || pickColor(s.clips, parent ? s.clips.filter((x) => x.parent === parent) : []) } as Clip)
          let out = normalize(clips, rank)
          if (parent) out = growParents(out, c.id, fps)
          return { clips: out, selection: [c.id], keySelection: NO_KEYS }
        }),
      addText: (p, values) => get().addClip(newTextClip(get().project, frameStart(get().time, get().project.fps || 30), p, values)),
      updateClip: (id, p) => set((s) => ({ clips: s.clips.map((c) => (c.id === id ? ({ ...c, ...p } as Clip) : c)) })),
      moveClip: (id, dir) =>
        set((s) => {
          const c = s.clips.find((x) => x.id === id)
          if (!c) return {}
          const order = siblingRows(s.clips, c.track).map((r) => r.id)
          const ti = order.indexOf(c.track)
          const shared = s.clips.some((x) => x.track === c.track && x.id !== id)
          if (shared) {
            // Клип делит дорожку с другими — выносим его на свою дорожку выше / ниже
            const above = dir > 0 ? c.track : (order[ti - 1] ?? null)
            return { clips: toNewTrack(s.clips, [id], above).clips }
          }
          const tj = ti + dir
          if (tj < 0 || tj >= order.length) return {}
          return { clips: moveTrack(s.clips, c.track, tj) }
        }),
      moveClipTo: (id, index) =>
        set((s) => {
          const c = s.clips.find((x) => x.id === id)
          if (!c) return {}
          const order = siblingRows(s.clips, c.track).map((r) => r.id)
          const j = Math.max(0, Math.min(order.length - 1, index))
          if (s.clips.some((x) => x.track === c.track && x.id !== id)) {
            return { clips: toNewTrack(s.clips, [id], j >= order.length - 1 ? order[order.length - 1] : j <= 0 ? null : order[j - 1]).clips }
          }
          return { clips: moveTrack(s.clips, c.track, j) }
        }),
      // Заблокированный слой выделить нельзя; смена объекта снимает выделение ключей
      select: (id) =>
        set((s) => {
          const c = id ? s.clips.find((x) => x.id === id) : undefined
          if (c && effectiveLocked(s.clips, c)) return {}
          const same = id ? s.selection.length === 1 && s.selection[0] === id : s.selection.length === 0
          return same ? {} : { selection: id ? [id] : NO_SELECTION, keySelection: NO_KEYS }
        }),
      toggleSelect: (id) =>
        set((s) => {
          const c = s.clips.find((x) => x.id === id)
          if (!c || effectiveLocked(s.clips, c)) return {}
          return { selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] }
        }),
      setSelection: (ids) => set(() => ({ selection: ids })),
      setCut: (p) => set((s) => ({ cut: { ...s.cut, ...p } })),
      setExportOpen: (exportOpen) => set({ exportOpen }),
    })),
    {
      name: 'studiox-settings',
      version: 5,
      storage: createJSONStorage(() => localStorage),
      // Настройки приложения. Проект живёт в автосохранении (lib/persist); project здесь только в старых версиях, он читается один раз.
      // Старые версии настроек просто сливаем с текущими (см. merge). До версии 5 размытие было другим: прежний угол и фаза иначе перебьют новые значения по умолчанию
      migrate: (persisted, version) => {
        const p = persisted as EditorState
        if (version >= 5 || !p?.project) return p
        const { shutterAngle: _a, shutterPhase: _b, ...project } = p.project as Project & { shutterPhase?: number }
        return { ...p, project: project as Project }
      },
      partialize: (s) => ({ matting: s.matting, tracker: s.tracker, labelWidth: s.labelWidth, easePresets: s.easePresets, subtitleStyles: s.subtitleStyles,
        shapePreviewColors: s.shapePreviewColors, shapeInsertColors: s.shapeInsertColors, freehandSmooth: s.freehandSmooth, lineDrawIn: s.lineDrawIn, showMaskCoverage: s.showMaskCoverage, showMatteOutline: s.showMatteOutline, brushSize: s.brushSize, brushSmooth: s.brushSmooth, shapeFavorites: s.shapeFavorites, shapeRecent: s.shapeRecent, effectRecent: s.effectRecent, sfxFavorites: s.sfxFavorites, sfxRecent: s.sfxRecent, sfxVolume: s.sfxVolume, sfxHover: s.sfxHover }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<EditorState> & { modelId?: ModelId }
        const matting = p.matting ?? p.modelId
        return {
          ...current,
          matting: matting && matting in MODELS ? matting : current.matting,
          tracker: p.tracker && p.tracker in TRACKERS ? p.tracker : current.tracker,
          project: { ...current.project, ...p.project },
          labelWidth: typeof p.labelWidth === 'number' ? Math.min(LABEL_W_MAX, Math.max(LABEL_W_MIN, p.labelWidth)) : current.labelWidth,
          subtitleStyles: Array.isArray(p.subtitleStyles) ? p.subtitleStyles.filter(v => v && typeof v.id === 'string' && v.display) : [],
          easePresets: Array.isArray(p.easePresets) ? p.easePresets : current.easePresets,
          sfxFavorites: Array.isArray(p.sfxFavorites) ? p.sfxFavorites.filter((v) => typeof v === 'string') : [],
          sfxRecent: Array.isArray(p.sfxRecent) ? p.sfxRecent.filter((v) => typeof v === 'string').slice(0, 30) : [],
          sfxHover: p.sfxHover === true,
          sfxVolume: typeof p.sfxVolume === 'number' ? Math.max(0, Math.min(1, p.sfxVolume)) : 0.7,
          shapePreviewColors: p.shapePreviewColors === true,
          shapeInsertColors: p.shapeInsertColors === true,
          showMaskCoverage: p.showMaskCoverage !== false,
          showMatteOutline: p.showMatteOutline === true,
          brushSize: typeof p.brushSize === 'number' && Number.isFinite(p.brushSize) ? Math.min(2000, Math.max(1, p.brushSize)) : current.brushSize,
          brushSmooth: typeof p.brushSmooth === 'number' && Number.isFinite(p.brushSmooth) ? Math.min(1, Math.max(0, p.brushSmooth)) : current.brushSmooth,
          lineDrawIn: typeof p.lineDrawIn === 'boolean' ? p.lineDrawIn : current.lineDrawIn,
          freehandSmooth: typeof p.freehandSmooth === 'number' && Number.isFinite(p.freehandSmooth) ? Math.min(1, Math.max(0, p.freehandSmooth)) : current.freehandSmooth,
          shapeFavorites: Array.isArray(p.shapeFavorites) ? p.shapeFavorites.filter((v) => typeof v === 'string') : [],
          effectRecent: Array.isArray(p.effectRecent) ? [...new Set(p.effectRecent.filter(v => typeof v === 'string'))].slice(0, 30) : [],
          shapeRecent: Array.isArray(p.shapeRecent) ? p.shapeRecent.filter((v) => typeof v === 'string').slice(0, 30) : [],
        }
      },
    },
  ),
)

/** Храним запас на случай, если последние эффекты недоступны на выбранном слое. */
export function rememberEffect(type: string) {
  useEditor.setState(s => ({ effectRecent: [type, ...s.effectRecent.filter(t => t !== type)].slice(0, 30) }))
}

/** Показать короткое сообщение над таймлайном. */
export const notify = (text: string) => useEditor.setState({ notice: { text, at: Date.now() } })

/** Есть ли что терять: пустой проект без папки терять нечего. */
export const hasUnsaved = (s: Pick<EditorState, 'unsaved' | 'clips' | 'projectFolder'>) => s.unsaved && (s.clips.length > 0 || !!s.projectFolder)

/** Главный из выделенных: последний выделенный. */
export const primaryId = (s: { selection: string[] }) => s.selection[s.selection.length - 1] ?? null

export const selectedClip = (s: Pick<EditorState, 'selection' | 'clips'>) => {
  const id = primaryId(s)
  return id ? (s.clips.find((c) => c.id === id) ?? null) : null
}

function primaryClip(s: Pick<EditorState, 'selection' | 'clips'>) {
  return selectedClip(s) ?? undefined
}

// Карусель вписывает карточки по размеру файла: общий путь матриц берёт размеры отсюда
setCardAssets((id) => {
  const a = useEditor.getState().assets[id]
  return a && a.kind !== 'audio' ? a : undefined
})
