/// Панель инструментов таймлайна, полоса отрезка I/O, масштаб, время.
import { useEffect, useState, type CSSProperties } from 'react'
import { Brackets, ChartSpline, ChevronsLeftRight, Contrast, Copy, FolderPlus, FoldHorizontal, Grid3x3, Lightbulb, Link2, Magnet, MousePointer2, Pause, Play, Plus, Redo2, Repeat2, Scissors, Spline, SquareSplitHorizontal, StepBack, StepForward, Trash2, Type, Undo2, X, ZoomIn, ZoomOut, Focus } from 'lucide-react'
import { addLibraryShape } from '../../lib/shapeLibrary'
import { GLASS, GlassIcon } from '../ui/GlassIcon'
import { addBackground, backgroundTypes } from '../../lib/background'
import { ShapesButton } from '../library/LibraryPanel'
import { SoundsButton } from '../library/SoundsButton'
import { LineMenuButton } from './LineMenu'
import { notify, useEditor } from '../../store/editor'
import * as cuts from '../../lib/cuts'
import { redo, undo } from '../../lib/history'
import { playback } from '../../lib/playback'
import { addEmptyLayer, addNull } from '../../lib/groups'
import { addMaskLayer } from '../../lib/maskEdit'
import { MaskGlyph } from '../props/MasksPanel'
import { addLight } from '../../lib/nav'
import { MotionBlurIcon } from './LabelRow'
import { toggleGraph } from '../../lib/keys'
import { clipLabel, newAdjustClip, newLineClip } from '../../lib/project'
import { addFocusLayer } from '../../lib/cameraFocus'
import { stageBoxes } from '../../lib/layerOverlay'
import { formatSpan, formatTC, frameStart } from '../../lib/timecode'
import { zoomFit, zoomStep, zoomTo } from '../../lib/timelineView'
import { TimecodeInput } from '../ui/TimecodeInput'
import { ContextMenu, type MenuItem } from './menus'
import { AddBtn, IconBtn, RangeBtn, ToolBtn } from './parts'

export function Toolbar({
  onPickMedia,
  duration,
  zoomed,
  frameW,
  pps,
  fitPps,
  maxPps,
}: {
  onPickMedia: () => void
  duration: number
  zoomed: boolean
  frameW: number
  pps: number
  fitPps: number
  maxPps: number
}) {
  'use no memo'
  // Реестр эффектов дополняется: список фонов нельзя замораживать при первом показе.
  const playing = useEditor((s) => s.playing)
  const loopPlayback = useEditor((s) => s.loopPlayback)
  const tool = useEditor((s) => s.tool)
  const snapping = useEditor((s) => s.snapping)
  const motionBlur = useEditor((s) => s.project.motionBlur)
  const graphOpen = useEditor((s) => s.graphOpen)
  const canUndo = useEditor((s) => s.canUndo)
  const canRedo = useEditor((s) => s.canRedo)
  const notice = useEditor((s) => s.notice)
  const [shown, setShown] = useState<string | null>(null)
  const [lightMenu, setLightMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [backgroundMenu, setBackgroundMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const backgrounds = backgroundTypes()
  useEffect(() => {
    if (!notice) return
    setShown(notice.text)
    const id = setTimeout(() => setShown(null), 2200)
    return () => clearTimeout(id)
  }, [notice])
  return (
    <div className="relative flex shrink-0 flex-wrap items-center gap-2 gap-y-1 border-b border-line px-3 py-2">
      <div className="flex items-center gap-1">
        <IconBtn title="Кадр назад (←)" onClick={() => playback.step(-1)}>
          <StepBack size={15} />
        </IconBtn>
        <button
          type="button"
          title="Пробел"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => playback.toggle()}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-fg text-bg transition hover:scale-105"
        >
          {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
        </button>
        <IconBtn title="Кадр вперёд (→)" onClick={() => playback.step(1)}>
          <StepForward size={15} />
        </IconBtn>
        <button type="button" data-loop-playback="" aria-label="Повтор воспроизведения" aria-pressed={loopPlayback}
          title={loopPlayback ? 'Повтор всего ролика включён: выключить' : 'Повтор всего ролика: включить'}
          onMouseDown={(e) => e.preventDefault()} onClick={() => useEditor.setState({ loopPlayback: !loopPlayback })}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition hover:bg-raised ${loopPlayback ? 'bg-accent/10 text-accent' : 'text-muted hover:text-fg'}`}>
          <Repeat2 size={15} />
        </button>
      </div>
      <TimeReadout duration={duration} />

      <div className="mx-1 h-5 w-px bg-line" />
      <div className="flex items-center rounded-lg bg-bg p-0.5 ring-1 ring-line">
        <ToolBtn active={tool === 'select'} title="Выделение (V): двигать, обрезать за края, ⌥ + перетащить — копия · F — плейхед в начало" onClick={() => useEditor.setState({ tool: 'select' })}>
          <MousePointer2 size={14} />
        </ToolBtn>
        <ToolBtn active={tool === 'blade'} title="Лезвие (B): клик по клипу — разрезать в этом месте, с Shift — все слои" onClick={() => useEditor.setState({ tool: tool === 'blade' ? 'select' : 'blade' })}>
          <Scissors size={14} />
        </ToolBtn>
      </div>
      <IconBtn title="Разрезать по плейхеду (⌘B): выбранный слой или все под плейхедом" onClick={() => cuts.splitAtPlayhead() || notify('Плейхед не на клипе — нечего резать')}>
        <SquareSplitHorizontal size={15} />
      </IconBtn>
      <IconBtn title="Соединить (⌘J): выделенные части одной дорожки — в один клип; одна часть — склеить с соседней после разреза" onClick={() => cuts.joinSelected() || (useEditor.getState().selection.length < 2 && notify('Нечего склеивать: выдели части одной дорожки или часть, рядом с которой стык'))}>
        <Link2 size={15} />
      </IconBtn>
      <IconBtn title="Отменить (⌘Z)" disabled={!canUndo} onClick={undo}>
        <Undo2 size={15} />
      </IconBtn>
      <IconBtn title="Повторить (⇧⌘Z)" disabled={!canRedo} onClick={redo}>
        <Redo2 size={15} />
      </IconBtn>

      {shown && (
        <div className="pointer-events-none absolute top-full left-1/2 z-40 mt-2 -translate-x-1/2 rounded-md bg-black/90 px-2.5 py-1 text-[11.5px] whitespace-nowrap text-white shadow-lg ring-1 ring-white/10">
          {shown}
        </div>
      )}

      <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-1">
        <IconBtn title={motionBlur ? 'Размытие в движении включено во всём проекте: выключить' : 'Размытие в движении выключено во всём проекте: включить'} active={motionBlur} onClick={() => useEditor.getState().setProject({ motionBlur: !motionBlur })}>
          <MotionBlurIcon size={15} />
        </IconBtn>
        <IconBtn title={snapping ? 'Прилипание включено (N)' : 'Прилипание выключено (N)'} active={snapping} onClick={() => useEditor.setState({ snapping: !snapping })}>
          <Magnet size={15} />
        </IconBtn>
        <IconBtn title={graphOpen ? 'Вернуться к дорожкам (⇧F3)' : 'Редактор кривых (⇧F3): графики значения и скорости выделенных свойств'} active={graphOpen} onClick={toggleGraph}>
          <ChartSpline size={15} />
        </IconBtn>
        <IconBtn title="Весь ролик (\)" onClick={zoomFit} disabled={!zoomed}>
          <ChevronsLeftRight size={15} />
        </IconBtn>
        <ZoomSlider pps={pps} fitPps={fitPps} maxPps={maxPps} zoomed={zoomed} />
        <span className="w-[58px] shrink-0 font-mono text-[10px] whitespace-nowrap text-dim">{frameW >= 6 ? `кадр ${Math.round(frameW)}px` : ''}</span>
        <div className="mx-1 h-5 w-px bg-line" />
        <AddBtn onClick={onPickMedia} title="Видео или картинка — новым слоем с текущего момента">
          <Plus size={13} /> Медиа
        </AddBtn>
        <SoundsButton />
        <AddBtn onClick={() => useEditor.getState().addText()} title="Текст — новым слоем над выбранным">
          <Type size={13} /> Текст
        </AddBtn>
        <div data-line-tools="" className="flex shrink-0 items-center gap-0.5">
          <AddBtn onClick={() => { const s = useEditor.getState(); s.addClip(newLineClip(s.project, frameStart(s.time, s.project.fps || 30))) }} title="Линия — плавная кривая с прорисовкой: толщина, сужение, волна и градиент вдоль неё. Стрелка рядом — перо, от руки и готовые формы">
            <Spline size={13} /> Линия
          </AddBtn>
          <LineMenuButton />
        </div>
        <div data-shape-tools="" className="flex shrink-0 items-center gap-0.5">
          <AddBtn onClick={() => void addLibraryShape('rect')} title="Фигура — прямоугольник со скруглением, заливка и обводка">
            <GlassIcon shape={GLASS.shape} size={16} tone="blue" className="-my-[1.5px]" />
          </AddBtn>
          <ShapesButton />
        </div>
        {backgrounds.length > 0 && <AddBtn data-add-background="" onClick={(e) => {
          const r = (e?.currentTarget as HTMLElement | undefined)?.getBoundingClientRect()
          setBackgroundMenu({
            x: r?.left ?? 400,
            y: (r?.bottom ?? 400) + 4,
            items: backgrounds.map((d) => ({ label: d.name, onClick: () => { addBackground(d.type) } })),
          })
        }} title="Фон — слой во весь кадр с узором: сетка, точки, рельеф">
          <Grid3x3 size={13} /> Фон
        </AddBtn>}
        {backgroundMenu && <ContextMenu x={backgroundMenu.x} y={backgroundMenu.y} items={backgroundMenu.items} onClose={() => setBackgroundMenu(null)} />}
        <AddBtn onClick={addEmptyLayer} title="Папка — перетащи в неё слои. Сгруппировать выделенное — ⌘G">
          <FolderPlus size={13} /> Папка
        </AddBtn>
        <AddBtn onClick={addNull} title="Null — общая ось движения: прикрепи слои значком привязки">
          <Plus size={13} /> Null
        </AddBtn>
        <AddBtn onClick={addMaskLayer} title="Маска — отдельный слой с масками: привяжи к нему слои значком привязки (или ⌘ + потянуть), они будут видны только внутри">
          <MaskGlyph size={13} />
        </AddBtn>
        <AddBtn data-add-focus="" onClick={() => addFocusLayer(stageBoxes())} title="Фокус камеры — слой поверх всего: всё 3D размыто по глубине, как у объектива. «На что» и переводы фокуса — ключами">
          <Focus size={13} />
        </AddBtn>
        <AddBtn
          onClick={() => {
            const s = useEditor.getState()
            s.addClip(newAdjustClip(s.project, frameStart(s.time, s.project.fps || 30)))
          }}
          title="Корректирующий слой — его эффекты действуют на всё, что под ним"
        >
          <Contrast size={13} />
        </AddBtn>
        <AddBtn
          onClick={(e) => {
            const r = (e?.currentTarget as HTMLElement | undefined)?.getBoundingClientRect()
            setLightMenu({
              x: r?.left ?? 400,
              y: (r?.bottom ?? 400) + 4,
              items: [
                { label: 'Прожектор', onClick: () => addLight('spot') },
                { label: 'Направленный', onClick: () => addLight('directional') },
                { label: 'Точечный', onClick: () => addLight('point') },
                { label: 'Окружающий', onClick: () => addLight('ambient') },
              ],
            })
          }}
          title="Свет — слой: освещает все объекты"
        >
          <Lightbulb size={13} />
        </AddBtn>
        {lightMenu && <ContextMenu x={lightMenu.x} y={lightMenu.y} items={lightMenu.items} onClose={() => setLightMenu(null)} />}
      </div>
    </div>
  )
}


/**
 * Масштаб таймлайна ползунком, как в монтажках: влево — весь ролик, вправо — до отдельных кадров.
 * Шкала логарифмическая — каждый шаг ползунка меняет масштаб в одно и то же число раз.
 */
function ZoomSlider({ pps, fitPps, maxPps, zoomed }: { pps: number; fitPps: number; maxPps: number; zoomed: boolean }) {
  const span = Math.log(Math.max(1.0001, maxPps / fitPps))
  const value = Math.min(1, Math.max(0, Math.log(pps / fitPps) / span))
  const set = (v: number) => (v <= 0.001 ? zoomFit() : zoomTo(v === 1 ? maxPps : fitPps * Math.exp(v * span)))
  return (
    <div className="flex min-w-0 shrink items-center gap-0.5" title="Масштаб таймлайна: = / − · ⌘ + колесо или щипок — вокруг курсора · \ — весь ролик">
      <IconBtn title="Мельче (−)" onClick={() => zoomStep(-1)} disabled={!zoomed}>
        <ZoomOut size={15} />
      </IconBtn>
      <input
        type="range"
        aria-label="Масштаб таймлайна"
        className="range w-[120px] min-w-[48px] shrink focus:outline-none"
        // Горячие клавиши таймлайна работают, даже когда ползунок в фокусе (см. App: isTyping)
        data-hotkeys=""
        min={0}
        max={1}
        step={0.001}
        value={value}
        style={{ '--p': `${value * 100}%` } as CSSProperties}
        onChange={(e) => set(Number(e.target.value))}
        onDoubleClick={zoomFit}
        // Стрелки и пробел — горячие клавиши таймлайна, не ползунка
        onKeyDown={(e) => e.preventDefault()}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
      <IconBtn title="Крупнее (=)" onClick={() => zoomStep(1)} disabled={pps >= maxPps * 0.999}>
        <ZoomIn size={15} />
      </IconBtn>
    </div>
  )
}

/** Отрезок между отметками I / O и действия над ним. */
export function RangeBar() {
  const range = useEditor((s) => s.range)
  const fps = useEditor((s) => s.project.fps) || 30
  const count = useEditor((s) => s.selection.length)
  const label = useEditor((s) => {
    if (s.selection.length > 1) return `${s.selection.length} объектов`
    const c = s.selection.length ? s.clips.find((x) => x.id === s.selection[0]) : undefined
    return c ? clipLabel(c) : null
  })
  if (!range) return null
  const fr = 1 / fps
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-accent-soft/50 px-3 py-1.5 text-[11.5px]">
      <Brackets size={13} className="text-accent" />
      <span className="text-muted">Отрезок с</span>
      <TimecodeInput value={range.a} fps={fps} max={range.b - fr} onChange={(a) => cuts.setRange(a, range.b)} title="Первый кадр отрезка (I)" />
      <span className="text-muted">по</span>
      <TimecodeInput value={range.b - fr} fps={fps} min={range.a} onChange={(b) => cuts.setRange(range.a, b + fr)} title="Последний кадр отрезка (O) — входит в отрезок" />
      <span className="font-mono text-[11px] text-fg/80 tabular-nums">{formatSpan(range.b - range.a, fps)}</span>
      <span className="truncate text-dim" title={count ? 'Сними выделение (клик по пустому месту), чтобы действовать на все слои' : 'Выдели клип, чтобы действовать только на его дорожку'}>
        · {label ? `только дорожка «${label}»` : 'все слои'}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <RangeBtn primary title="Убрать кусок и сомкнуть: всё, что правее, сдвинется влево (⇧Del)" onClick={() => cuts.removeRange(true)}>
          <FoldHorizontal size={13} /> Вырезать и сомкнуть
        </RangeBtn>
        <RangeBtn title="Убрать кусок, оставив пустое место (Del)" onClick={() => cuts.removeRange(false)}>
          <Trash2 size={13} /> Удалить
        </RangeBtn>
        <RangeBtn
          title="Скопировать кусок (⌘C). Вставить с плейхеда — ⌘V, раздвинув ролик — ⇧⌘V"
          onClick={() => cuts.copyRange() && notify('Кусок скопирован — ⌘V вставит с плейхеда, ⇧⌘V — раздвинув ролик')}
        >
          <Copy size={13} /> Копировать
        </RangeBtn>
        <IconBtn title="Убрать отметки (Esc)" onClick={cuts.clearRange}>
          <X size={14} />
        </IconBtn>
      </div>
    </div>
  )
}

function TimeReadout({ duration }: { duration: number }) {
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps) || 30
  return (
    <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] whitespace-nowrap tabular-nums text-muted">
      <TimecodeInput
        value={frameStart(time, fps)}
        fps={fps}
        max={Math.max(0, duration - 1 / fps)}
        onChange={(t) => playback.seek(t + 1e-4)}
        title="Перейти к моменту"
        className="!text-fg"
      />
      <span>/ {formatTC(duration, fps)}</span>
    </div>
  )
}
