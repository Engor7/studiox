/// Панель инструментов таймлайна, полоса отрезка I/O, масштаб, время.
import { useEffect, useState, type CSSProperties } from 'react'
import { Brackets, ChartSpline, ChevronsLeftRight, Copy, FoldHorizontal, Trash2, X } from 'lucide-react'
import { notify, useEditor } from '../../store/editor'
import * as cuts from '../../lib/cuts'
import { playback } from '../../lib/playback'
import { MotionBlurIcon } from './LabelRow'
import { toggleGraph } from '../../lib/keys'
import { toggleMeters, useMeters } from '../../lib/meters'
import { beginCrop, endCrop, useLayerCrop } from '../../lib/layerCrop'
import { effectiveLocked } from '../../lib/tree'
import { canCut, clipLabel } from '../../lib/project'
import { formatSpan, formatTC, frameStart } from '../../lib/timecode'
import { toggleRowHover, useRowHover, zoomFit, zoomTo } from '../../lib/timelineView'
import { TimecodeInput } from '../ui/TimecodeInput'
import { FilmstripIcon, MediaIcon, RowHoverIcon } from '../ui/ToolIcons'
import { toggleFilmstrip, useFilmstripOn } from '../../lib/filmstrip'
import { TbBlade, TbCrop, TbMagnet, TbPause, TbPlay, TbPointer, TbRepeat, TbSquareDashed, TbVolume } from '../ui/icons'
import { IconBtn, RangeBtn } from './parts'
import { TOOLBAR_H } from './layout'
import { ToolBtn, ToolGroup } from '../ui/ToolGroup'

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
  const cropping = useLayerCrop(s => !!s.session)
  const cropTarget = useEditor(s => {
    const c = s.selection.length === 1 && s.clips.find(c => c.id === s.selection[0])
    return c && canCut(c) && !effectiveLocked(s.clips, c) ? c : null
  })
  const snapping = useEditor((s) => s.snapping)
  const rowHover = useRowHover((s) => s.on)
  const filmOn = useFilmstripOn((s) => s.on)
  const motionBlur = useEditor((s) => s.project.motionBlur)
  const technical = useEditor((s) => s.technicalView)
  const graphOpen = useEditor((s) => s.graphOpen)
  const metersOpen = useMeters((s) => s.open)
  const notice = useEditor((s) => s.notice)
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    setShown(notice.text)
    const id = setTimeout(() => setShown(null), 2200)
    return () => clearTimeout(id)
  }, [notice])
  return (
    // Три части (просьба 2026-12-06): слева «Медиа», выделение, лезвие и кадрирование, по центру воспроизведение и время, справа вид дорожек и масштаб.
    // Кадр вперёд и назад, разрез по плейхеду, склейка, отмена и повтор — только клавишами.
    <div className="tl-toolbar relative grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line px-3" style={{ height: TOOLBAR_H }}>
      <div data-timeline-edit-tools="" className="flex min-w-0 items-center gap-1">
        <ToolGroup>
          <ToolBtn data-media-button="" aria-label="Медиа" label="Медиа" title="Медиа — добавить файлы с текущего момента" onClick={onPickMedia}>
            <MediaIcon size={16} />
          </ToolBtn>
        </ToolGroup>
        <div className="mx-1 h-5 w-px bg-line" />
        <ToolGroup>
          {/* Размеры разные нарочно: курсор плотный и почти во всю клетку 24×24, ножницы лёгкие — так они на вид одного роста и толщины */}
          <ToolBtn active={!cropping && tool === 'select'} title="Выделение (V): двигать, обрезать за края, ⌥ + перетащить — копия · F — плейхед в начало" onClick={() => cropping ? endCrop(true) : useEditor.setState({ tool: 'select' })}>
            <TbPointer size={14} strokeWidth={2.2} />
          </ToolBtn>
          <ToolBtn active={tool === 'blade'} title="Лезвие (B): клик по клипу — разрезать в этом месте, с Shift — все слои · ⌘B — разрезать по плейхеду, ⌘J — склеить" onClick={() => useEditor.setState({ tool: tool === 'blade' ? 'select' : 'blade' })}>
            <TbBlade size={17} strokeWidth={1.9} />
          </ToolBtn>
          <ToolBtn data-layer-crop-button="" active={cropping} disabled={!cropTarget}
            title={cropping ? 'Применить кадрирование (Enter) · Esc — отменить' : cropTarget ? 'Кадрировать слой (Enter)' : 'Кадрировать слой — выдели одно фото или видео без замка'}
            onClick={() => cropping ? endCrop(true) : cropTarget && beginCrop(cropTarget)}>
            <TbCrop size={19} />
          </ToolBtn>
        </ToolGroup>
      </div>

      {/* Play — обычная кнопка в ряд с остальными, только ярче; повтор включается, как прилипание, — цветом значка */}
      <div data-timeline-transport="" className="flex items-center gap-1">
        <button
          type="button"
          data-play=""
          aria-label={playing ? 'Пауза' : 'Воспроизвести'}
          title="Пробел · ← → — кадр назад и вперёд"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => playback.toggle()}
          className="flex h-8 w-8 items-center justify-center bg-hover text-fg transition-colors hover:bg-line-strong"
        >
          {playing ? <TbPause size={15} /> : <TbPlay size={15} className="translate-x-px" />}
        </button>
        <IconBtn data-loop-playback="" aria-label="Повтор воспроизведения" aria-pressed={loopPlayback} active={loopPlayback}
          title={loopPlayback ? 'Повтор всего ролика включён: выключить' : 'Повтор всего ролика: включить'}
          onClick={() => useEditor.setState({ loopPlayback: !loopPlayback })}>
          <TbRepeat size={16} />
        </IconBtn>
        <TimeReadout duration={duration} />
      </div>

      {shown && (
        <div className="pointer-events-none absolute top-full left-1/2 z-40 mt-2 -translate-x-1/2 rounded-[3px] bg-pop px-2.5 py-1 text-[11.5px] whitespace-nowrap text-fg shadow-lg ring-1 ring-pop-line ring-1 ring-white/10">
          {shown}
        </div>
      )}

      {/* Справа два набора: переключатели вида и масштаб (весь ролик + ползунок), между ними отступ шире.
          В одну строку: на узком таймлайне (холст справа) ужимается ползунок, а не уезжает под линейку вторая строка */}
      <div data-timeline-options="" className="flex min-w-0 items-center justify-end gap-x-5">
        <div data-timeline-tools="" className="flex shrink-0 items-center gap-1.5">
          <IconBtn tone="violet" title={motionBlur ? 'Размытие в движении включено во всём проекте: выключить' : 'Размытие в движении выключено во всём проекте: включить'} active={motionBlur} onClick={() => useEditor.getState().setProject({ motionBlur: !motionBlur })}>
            <MotionBlurIcon size={16} strokeWidth={1.85} />
          </IconBtn>
          <IconBtn tone="orange" title={snapping ? 'Прилипание включено (N)' : 'Прилипание выключено (N)'} active={snapping} onClick={() => useEditor.setState({ snapping: !snapping })}>
            <TbMagnet size={15} />
          </IconBtn>
          <IconBtn tone="gold" data-row-hover-button="" aria-pressed={rowHover} active={rowHover} onClick={toggleRowHover}
            title={rowHover ? 'Подсветка строки под мышью включена: выключить' : 'Подсветка строки под мышью: включить'}>
            <RowHoverIcon size={15} />
          </IconBtn>
          <IconBtn tone="cyan" data-filmstrip-button="" aria-pressed={filmOn} active={filmOn} onClick={toggleFilmstrip}
            title={filmOn ? 'Кадры на клипах видео и картинок показаны: скрыть (меньше работы и памяти)' : 'Кадры на клипах скрыты: показать'}>
            <FilmstripIcon size={16} />
          </IconBtn>
          <IconBtn tone="blue" title={graphOpen ? 'Вернуться к дорожкам (⇧F3)' : 'Редактор кривых (⇧F3): графики значения и скорости выделенных свойств'} active={graphOpen} onClick={toggleGraph}>
            <ChartSpline size={14} strokeWidth={2.15} />
          </IconBtn>
          <IconBtn tone="mint" data-meters-button="" aria-pressed={metersOpen} active={metersOpen} onClick={toggleMeters}
            title={metersOpen ? 'Скрыть индикаторы уровня' : 'Индикаторы уровня и общая громкость ролика: видно перегруз звука'}>
            <TbVolume size={17} strokeWidth={1.8} />
          </IconBtn>
          <IconBtn tone="coral" data-technical-view-button="" aria-label="Технический просмотр" active={technical}
            title={technical ? 'Выключить технический просмотр' : 'Технический просмотр — цветные рамки слоёв и серые траектории движения на холсте'}
            onClick={() => useEditor.setState({ technicalView: !technical })}>
            <TbSquareDashed size={17} />
          </IconBtn>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <IconBtn title="Весь ролик (\)" onClick={zoomFit} disabled={!zoomed}>
            <ChevronsLeftRight size={19} strokeWidth={1.6} />
          </IconBtn>
          <ZoomSlider pps={pps} fitPps={fitPps} maxPps={maxPps} frameW={frameW} />
        </div>
      </div>
    </div>
  )
}

/**
 * Масштаб таймлайна ползунком, как в монтажках: влево — весь ролик, вправо — до отдельных кадров.
 * Шкала логарифмическая — каждый шаг ползунка меняет масштаб в одно и то же число раз.
 */
function ZoomSlider({ pps, fitPps, maxPps, frameW }: { pps: number; fitPps: number; maxPps: number; frameW: number }) {
  const span = Math.log(Math.max(1.0001, maxPps / fitPps))
  const value = Math.min(1, Math.max(0, Math.log(pps / fitPps) / span))
  const set = (v: number) => (v <= 0.001 ? zoomFit() : zoomTo(v === 1 ? maxPps : fitPps * Math.exp(v * span)))
  return (
    // Ширина кадра — в подсказке, а не подписью: место под подпись оставляло пустоту у правого края (2026-12-06)
    <div className="flex min-w-0 shrink items-center" title={`Масштаб таймлайна: = / − · ⌘ + колесо или щипок — вокруг курсора · \\ — весь ролик${frameW >= 1 ? ` · кадр ${Math.round(frameW)} px` : ''}`}>
      <input
        type="range"
        aria-label="Масштаб таймлайна"
        className="range range-quiet w-[120px] min-w-[48px] shrink focus:outline-none"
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
  const frameDigits = fps > 100 ? 3 : 2
  return (
    <div className="ml-1 flex shrink-0 items-center font-mono text-[12px] whitespace-nowrap tabular-nums text-muted">
      <TimecodeInput
        bare
        frameDigits={frameDigits}
        value={frameStart(time, fps)}
        fps={fps}
        max={Math.max(0, duration - 1 / fps)}
        onChange={(t) => playback.seek(t + 1e-4)}
        title="Перейти к моменту"
        className="!text-[12px] text-fg"
      />
      <span className="pl-0.5"><span>/ </span>{formatTC(duration, fps, frameDigits)}</span>
    </div>
  )
}
