/// Шапка: «Меню» (проект, экспорт, место на диске, горячие клавиши, тема, раскладка окна), название проекта с точкой несохранённых изменений, напоминание о потерянных файлах.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Download, FilePlus2, FolderOpen, HardDrive, Keyboard, PanelRight, Save, SaveAll, SunMoon } from 'lucide-react'
import { AdjustIcon, BackgroundIcon, FocusIcon, FolderIcon, LightIcon, MaskIcon, NullIcon, ScissorsIcon, SpeechIcon, SubtitlesIcon, TextIcon, TrackIcon } from './ui/ToolIcons'
import { TbCursorText, TbScissors } from './ui/icons'
import { addTrack, useTracking } from '../lib/tracking'
import { effectiveLocked } from '../lib/tree'
import { setSectionOpen } from '../lib/sectionsOpen'
import { openSubtitles } from '../lib/subtitleEditor'
import { openPauses, openTextEdit } from '../lib/pauseEditor'
import { pauseSource } from '../lib/autoEdit'
import { isCompound } from '../lib/compound'
import { videoPartAt } from '../lib/sameFile'
import { addEmptyLayer, addNull } from '../lib/groups'
import { SoundsButton } from './library/SoundsButton'
import { addMaskLayer } from '../lib/maskEdit'
import { addLight } from '../lib/nav'
import { addFocusLayer } from '../lib/cameraFocus'
import { stageBoxes } from '../lib/layerOverlay'
import { addBackground, backgroundTypes } from '../lib/background'
import { hasUnsaved, selectedClip, useEditor } from '../store/editor'
import { cutPartOf, openCutout } from '../lib/edit'
import { openProject, saveProject, saveProjectAs, startNewProject } from '../lib/persist/fileMenu'
import { canCut, lostAssets, newAdjustClip } from '../lib/project'
import { frameStart } from '../lib/timecode'
import { ContextMenu, type MenuItem } from './timeline/menus'
import { ShapeTool } from './library/LibraryPanel'
import { LineTool } from './timeline/LineMenu'
import { cx } from './ui/controls'
import { openHotkeys } from './HotkeysDialog'
import { setTheme, useTheme, type ThemeChoice } from '../lib/theme'
import { setLayout, setToolsPlace, useSidePanel, type Layout, type ToolsPlace } from '../lib/sidePanel'
import { toolMenuAt } from './ui/holdPress'

export function FileMenu() {
  const canNew = useEditor((s) => s.clips.length > 0 || !!s.projectFolder)
  const canExport = useEditor((s) => s.clips.length > 0)
  const choice = useTheme((s) => s.choice)
  const themeItem = (value: ThemeChoice, label: string): MenuItem => ({ label, icon: choice === value ? <Check size={13} /> : null, onClick: () => setTheme(value) })
  const layout = useSidePanel((s) => s.layout)
  const layoutItem = (value: Layout, label: string): MenuItem => ({ label, icon: layout === value ? <Check size={13} /> : null, onClick: () => setLayout(value) })
  const tools = useSidePanel((s) => s.tools)
  const toolsItem = (value: ToolsPlace, label: string): MenuItem => ({ label, icon: tools === value ? <Check size={13} /> : null, onClick: () => setToolsPlace(value) })
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  // Меню закрывается по нажатию вне его: нажатие на саму кнопку не должно открыть его снова
  const wasOpen = useRef(false)
  const items: MenuItem[] = [
    { label: 'Новый', icon: <FilePlus2 size={13} />, disabled: !canNew, onClick: () => void startNewProject() },
    { label: 'Открыть…', hint: '⌘O', icon: <FolderOpen size={13} />, onClick: () => void openProject() },
    { sep: true },
    { label: 'Сохранить', hint: '⌘S', icon: <Save size={13} />, onClick: () => void saveProject() },
    { label: 'Сохранить как…', hint: '⇧⌘S', icon: <SaveAll size={13} />, onClick: () => void saveProjectAs() },
    { label: 'Экспорт…', icon: <Download size={13} />, disabled: !canExport, onClick: () => useEditor.getState().setExportOpen(true) },
    { sep: true },
    { label: 'Место на диске…', icon: <HardDrive size={13} />, onClick: () => useEditor.setState({ storageOpen: true }) },
    { label: 'Горячие клавиши', icon: <Keyboard size={13} />, onClick: openHotkeys },
    { label: 'Тема', icon: <SunMoon size={13} />, items: [themeItem('dark', 'Тёмная'), themeItem('light', 'Светлая'), themeItem('system', 'Как в системе')] },
    { label: 'Раскладка', icon: <PanelRight size={13} />, items: [layoutItem('normal', 'Обычная'), layoutItem('tall', 'Холст справа'), { sep: true }, toolsItem('header', 'Инструменты в шапке'), toolsItem('rail', 'Инструменты колонкой')] },
  ]
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!at}
        onPointerDown={() => (wasOpen.current = !!at)}
        onClick={(e) => {
          if (wasOpen.current) return
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ x: r.left, y: r.bottom + 4 })
        }}
        className={cx('rounded-md px-2 py-0.5 text-[13px] font-medium transition-colors hover:bg-raised hover:text-fg', at ? 'bg-raised text-fg' : 'text-muted')}
      >
        Меню
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}

export function ProjectTitle() {
  const name = useEditor((s) => s.projectName)
  const folder = useEditor((s) => s.projectFolder)
  const dirty = useEditor(hasUnsaved)
  const exporting = useEditor((s) => s.exportState.status === 'running')
  const progress = useEditor((s) => s.exportState.progress)
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (draft !== null) input.current?.select()
    // Только при входе в правку: дальше выделение не трогаем
  }, [draft === null])

  useEffect(() => {
    document.title = exporting ? `${Math.floor(progress * 100)}% · Экспорт` : `${dirty ? '● ' : ''}${name} — StudioX`
  }, [name, dirty, exporting, progress])

  const commit = () => {
    const next = draft?.trim()
    if (next) useEditor.setState({ projectName: next })
    setDraft(null)
  }

  if (draft !== null) {
    return (
      // Поле по ширине текста: подложка с тем же текстом задаёт ширину колонки
      <span className="inline-grid max-w-[320px] min-w-[80px] text-[13px] font-medium">
        <span className="invisible col-start-1 row-start-1 truncate px-1.5 py-0.5 whitespace-pre">{draft || ' '}</span>
        <input
          ref={input}
          aria-label="Название проекта"
          // Своей ширины у поля нет: её задаёт подложка
          size={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') setDraft(null)
          }}
          className="col-start-1 row-start-1 w-full min-w-0 rounded bg-raised px-1.5 py-0.5 text-fg ring-1 ring-accent outline-none"
        />
      </span>
    )
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {dirty && <span data-unsaved-dot title={folder ? 'Есть несохранённые изменения: ⌘S' : 'Проект ещё не сохранён в папку: ⌘S'} className="h-[7px] w-[7px] shrink-0 rounded-full bg-accent" />}
      <button
        type="button"
        data-project-name
        onClick={() => setDraft(name)}
        title={`${folder ? `Папка «${folder}». ` : ''}Клик — переименовать`}
        className="max-w-[320px] truncate rounded px-1.5 py-0.5 text-[13px] font-medium text-fg transition-colors hover:bg-raised"
      >
        {name}
      </button>
    </span>
  )
}

/** Панель инструментов шапки (2026-12-05) — с 2026-12-06 у правого края шапки, группами через разделитель. Добавить в кадр:
 *  «Фигура», «Линия», «Текст», «Фон» (меню узоров под кнопкой), «Звуки» (библиотека под кнопкой). Служебные слои: «Папка», «Null», «Маска», «Корректирующий слой», «Свет» (меню видов под кнопкой), «Фокус камеры». «Кадрирование» (сетки, направляющие, зоны) — с 2026-12-06 слева, рядом с кнопкой холста (App.tsx).
 *  Последняя группа — нейросеть и анализ: «Трекинг» и «Речь» (2026-12-08, раньше разделы правой панели), «Вырезать объект».
 *  Нечего делать у выделенного — кнопка неактивна, причина в подсказке. */
/** Инструменты: в шапке — строкой; в колонке (cols) — столбцом в один или два ряда, группы разделены чертой */
export function HeaderTools({ cols }: { cols?: 1 | 2 } = {}) {
  const picked = useEditor(selectedClip)
  // Составной клип — вырез по его видео: окно открывается на части под плейхедом, считает все части
  const part = useEditor(() => (picked && isCompound(picked) ? cutPartOf(picked.id)?.id ?? null : null))
  const clip = useEditor((s) => (part ? s.clips.find((c) => c.id === part) : picked))
  const missing = useEditor((s) => !!clip && canCut(clip) && s.assets[clip.assetId]?.kind !== clip.kind)
  const ready = !!clip && canCut(clip) && !missing
  const title = !clip ? 'Вырезать объект — выдели видео или фото'
    : !canCut(clip) ? 'Вырезать объект — только из видео или фото'
      : missing ? 'Вырезать объект — файл слоя не найден'
        : clip.cutout?.applied ? 'Изменить вырез' : 'Вырезать объект: людей, предметы, животных — кликами по кадру'
  const groups = [(
    <Fragment key="add">
      <ShapeTool />
      <LineTool />
      <button
        type="button"
        data-text-tool=""
        aria-label="Текст"
        title="Текст — новым слоем над выбранным"
        onClick={() => useEditor.getState().addText()}
        className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg"
      >
        <TextIcon />
      </button>
      <BackgroundTool />
      <SoundsButton />
    </Fragment>
  ), (
    <Fragment key="layers">
      <button type="button" data-folder-tool="" aria-label="Папка" title="Папка — перетащи в неё слои. Сгруппировать выделенное — ⌘G" onClick={addEmptyLayer} className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg">
        <FolderIcon />
      </button>
      <button type="button" data-null-tool="" aria-label="Null" title="Null — общая ось движения: прикрепи слои значком привязки" onClick={addNull} className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg">
        <NullIcon />
      </button>
      <button type="button" data-mask-tool="" aria-label="Маска" title="Маска — отдельный слой с масками: привяжи к нему слои значком привязки (или ⌘ + потянуть), они будут видны только внутри" onClick={addMaskLayer} className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg">
        <MaskIcon />
      </button>
      <button
        type="button"
        data-adjust-tool=""
        aria-label="Корректирующий слой"
        title="Корректирующий слой — его эффекты действуют на всё, что под ним"
        onClick={() => {
          const s = useEditor.getState()
          s.addClip(newAdjustClip(s.project, frameStart(s.time, s.project.fps || 30)))
        }}
        className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg"
      >
        <AdjustIcon />
      </button>
      <LightTool />
      <button type="button" data-add-focus="" aria-label="Фокус камеры" title="Фокус камеры — слой поверх всего: всё 3D размыто по глубине, как у объектива. «На что» и переводы фокуса — ключами" onClick={() => addFocusLayer(stageBoxes())} className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg">
        <FocusIcon />
      </button>
    </Fragment>
  ), (
    <Fragment key="ai">
      <TrackTool />
      <SpeechTool />
      <button
        type="button"
        data-cut-tool=""
        aria-label="Вырезать объект"
        title={title}
        disabled={!ready}
        onClick={() => clip && openCutout(clip.id)}
        className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-raised enabled:hover:text-fg disabled:opacity-40"
      >
        <ScissorsIcon />
      </button>
    </Fragment>
  )]
  if (cols) {
    return (
      <div data-header-tools="" role="toolbar" aria-label="Инструменты" aria-orientation="vertical" className="flex flex-col items-stretch gap-1">
        {groups.map((g, i) => (
          <Fragment key={i}>
            {i > 0 && <div className="mx-1 my-1 h-px shrink-0 bg-line" />}
            <div className={cx('grid gap-1', cols === 2 ? 'grid-cols-[32px_32px]' : 'grid-cols-[32px]')}>{g}</div>
          </Fragment>
        ))}
      </div>
    )
  }
  return (
    <div data-header-tools="" role="toolbar" aria-label="Инструменты" className="flex shrink-0 items-center gap-1">
      {groups.map((g, i) => <Fragment key={i}>{i > 0 && <Divider />}{g}</Fragment>)}
    </div>
  )
}

/** Колонка инструментов справа от панели слоя (просьба 2026-12-07): по высоте не помещается в один ряд — встаёт в два,
 *  и в два не помещается — листается. Окна инструментов открываются сбоку от кнопки (`toolPopup`, `toolMenuAt`). */
export function ToolRail() {
  const tall = useSidePanel((s) => s.layout === 'tall')
  const cols = useSidePanel((s) => s.railCols)
  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  // Высота в один ряд: в двух рядах её не измерить, а она нужна, чтобы понять, что один ряд снова поместится
  const oneRow = useRef(0)
  useLayoutEffect(() => {
    const fit = () => {
      const b = box.current, i = inner.current
      if (!b || !i) return
      const { railCols } = useSidePanel.getState()
      if (railCols === 1) oneRow.current = i.offsetHeight
      const room = b.clientHeight - parseFloat(getComputedStyle(b).paddingTop) * 2
      const want = oneRow.current > room ? 2 : 1
      if (want !== railCols) useSidePanel.setState({ railCols: want })
    }
    const ro = new ResizeObserver(fit)
    ro.observe(box.current!)
    ro.observe(inner.current!)
    return () => ro.disconnect()
  }, [])
  return (
    // Отдельный блок между щелями: в обычной раскладке справа край окна — там углы прямые
    <div ref={box} data-tool-rail="" data-rail-cols={cols} className={cx('scroll-thin flex min-h-0 justify-center overflow-y-auto bg-panel py-1.5 [grid-area:rail]', tall ? 'rounded-md' : 'rounded-l-md')}>
      <div ref={inner} className="h-max">
        <HeaderTools cols={cols} />
      </div>
    </div>
  )
}

/** Разделитель групп инструментов: что добавить в кадр · служебные слои · нейросеть */
const Divider = () => <div className="mx-1 h-5 w-px shrink-0 bg-line" />

/** «Фон» — слой во весь кадр с узором; виды берутся из эффектов категории «Фон», меню под кнопкой. */
function BackgroundTool() {
  const [menu, setMenu] = useState<{ x: number; y: number; right: number; items: MenuItem[] } | null>(null)
  if (!backgroundTypes().length) return null
  return <>
    <button
      type="button"
      data-add-background=""
      aria-label="Фон"
      aria-haspopup="menu"
      aria-expanded={!!menu}
      title="Фон — слой во весь кадр с узором: сетка, точки, рельеф"
      onClick={(e) => {
        // Список — на момент нажатия: реестр эффектов может пополниться после отрисовки шапки
        setMenu({ ...toolMenuAt(e.currentTarget), items: backgroundTypes().map((d) => ({ label: d.name, onClick: () => { addBackground(d.type) } })) })
      }}
      className={cx('flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-raised hover:text-fg', menu ? 'bg-raised text-fg' : 'text-muted')}
    >
      <BackgroundIcon />
    </button>
    {menu && <ContextMenu x={menu.x} y={menu.y} right={menu.right} items={menu.items} onClose={() => setMenu(null)} />}
  </>
}

/** «Свет» — слой света; вид (прожектор, направленный, точечный, окружающий) — в меню под кнопкой. */
function LightTool() {
  const [menu, setMenu] = useState<{ x: number; y: number; right: number } | null>(null)
  const items: MenuItem[] = [
    { label: 'Прожектор', onClick: () => addLight('spot') },
    { label: 'Направленный', onClick: () => addLight('directional') },
    { label: 'Точечный', onClick: () => addLight('point') },
    { label: 'Окружающий', onClick: () => addLight('ambient') },
  ]
  return <>
    <button
      type="button"
      data-light-tool=""
      aria-label="Свет"
      aria-haspopup="menu"
      aria-expanded={!!menu}
      title="Свет — слой: освещает все объекты"
      onClick={(e) => {
        setMenu(toolMenuAt(e.currentTarget))
      }}
      className={cx('flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-raised hover:text-fg', menu ? 'bg-raised text-fg' : 'text-muted')}
    >
      <LightIcon />
    </button>
    {menu && <ContextMenu x={menu.x} y={menu.y} right={menu.right} items={items} onClose={() => setMenu(null)} />}
  </>
}

/** «Трекинг» — новая точка слежения у выделенного видео; сами точки, «Весь слой» и кто едет за точкой — раздел «Трекинг» правой панели. */
function TrackTool() {
  const picked = useEditor(selectedClip)
  // Составной клип — точка у его видео, что под плейхедом; у частей одного файла она общая
  const part = useEditor((s) => (picked && isCompound(picked) ? videoPartAt(s.clips, picked, s.time)?.id ?? null : null))
  const clip = useEditor((s) => (part ? s.clips.find((c) => c.id === part) : picked))
  const locked = useEditor((s) => !!clip && effectiveLocked(s.clips, clip))
  const missing = useEditor((s) => clip?.kind === 'video' && s.assets[clip.assetId]?.kind !== 'video')
  const busy = useTracking((s) => !!s.run)
  const title = !clip ? 'Трекинг — выдели видео'
    : clip.kind !== 'video' ? 'Трекинг — только у видео'
      : missing ? 'Трекинг — файл слоя не найден'
        : locked ? 'Трекинг — слой заблокирован'
          : busy ? 'Трекинг — идёт расчёт точки'
            : 'Трекинг: рамку — на объект, потом «Весь слой». За точкой смогут ехать текст и картинки'
  return (
    <button
      type="button"
      data-track-point=""
      aria-label="Трекинг"
      title={title}
      disabled={clip?.kind !== 'video' || missing || locked || busy}
      onClick={() => {
        if (!clip || !addTrack(clip.id)) return
        // Раздел может быть свёрнут или ниже края панели: точку надо сразу видеть
        setSectionOpen('Трекинг', true)
        requestAnimationFrame(() => document.querySelector('[data-inspector-panel] [data-section="Трекинг"]')?.scrollIntoView({ block: 'nearest' }))
      }}
      className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-raised enabled:hover:text-fg disabled:opacity-40"
    >
      <TrackIcon />
    </button>
  )
}

/** «Речь» — по звуку выделенного видео или звука: субтитры (по всем выделенным со звуком), паузы, монтаж по тексту; меню под кнопкой. */
function SpeechTool() {
  const clip = useEditor(selectedClip)
  // Составной клип — звук его частей подряд
  const sound = useEditor(() => !!clip && !!pauseSource(clip.id))
  const [menu, setMenu] = useState<{ x: number; y: number; right: number } | null>(null)
  const title = !clip ? 'Речь — выдели видео или звук'
    : clip.kind !== 'video' && clip.kind !== 'audio' && !isCompound(clip) ? 'Речь — только у видео и звука'
      : !sound ? 'Речь — у слоя нет звука'
        : 'Речь: субтитры, убрать паузы, монтаж по тексту'
  const items: MenuItem[] = clip ? [
    { label: 'Субтитры', data: 'make-subtitles', icon: <SubtitlesIcon size={13} />, onClick: () => {
      const sel = useEditor.getState().selection
      openSubtitles(sel.includes(clip.id) ? sel : [clip.id])
    } },
    { label: 'Убрать паузы', data: 'auto-pauses', icon: <TbScissors size={13} />, onClick: () => openPauses(clip.id) },
    { label: 'Монтаж по тексту', data: 'text-edit', icon: <TbCursorText size={13} />, onClick: () => openTextEdit(clip.id) },
  ] : []
  return <>
    <button
      type="button"
      data-speech-tool=""
      aria-label="Речь"
      aria-haspopup="menu"
      aria-expanded={!!menu}
      title={title}
      disabled={!sound}
      onClick={(e) => setMenu(toolMenuAt(e.currentTarget))}
      className={cx('flex h-8 w-8 items-center justify-center rounded-md transition-colors enabled:hover:bg-raised enabled:hover:text-fg disabled:opacity-40', menu ? 'bg-raised text-fg' : 'text-muted')}
    >
      <SpeechIcon />
    </button>
    {menu && <ContextMenu x={menu.x} y={menu.y} right={menu.right} items={items} onClose={() => setMenu(null)} />}
  </>
}

/** Напоминание о потерянных файлах: окно с ними может быть закрыто, а проблема осталась. */
export function LostFiles() {
  const count = useEditor((s) => lostAssets(s.clips, s.assets).length)
  if (!count) return null
  return (
    <button type="button" data-lost-files onClick={() => useEditor.setState({ relinkOpen: true })} className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] whitespace-nowrap text-warn transition-colors hover:bg-warn/10">
      <AlertTriangle size={13} /> Не найдено файлов: {count}
    </button>
  )
}
