import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { notify, primaryId, useEditor } from './store/editor'
import { playback } from './lib/playback'
import { CLIPBOARD_EMPTY, duplicateClips, importFiles, toggleTool3d } from './lib/edit'
import { groupSelection, ungroupSelection } from './lib/groups'
import { effectiveLocked } from './lib/tree'
import { tracksOf } from './lib/tracks'
import * as cuts from './lib/cuts'
import { initHistory, redo, undo } from './lib/history'
import { clearKeySelection, copySelectedKeys, deleteSelectedKeys, hasKeyClipboard, nudgeSelectedKeys, pasteKeys, revealAnimated, revealProps, setKeyType, toggleGraph } from './lib/keys'
import { fitSelected, navZoom, setSpaceView } from './lib/nav'
import { armHand, canHand, cancelHand, fitStage, PAD_X, PAD_Y, releaseHand, zoomStage100, zoomStageStep } from './lib/stageView'
import { zoomFit, zoomStep } from './lib/timelineView'
import { beginCrop, endCrop, useLayerCrop } from './lib/layerCrop'
import { canCut, projectDuration } from './lib/project'
import { toggleOverlaySection } from './lib/overlayActions'
import { openProject, saveProject, saveProjectAs } from './lib/persist/fileMenu'
import { Stage } from './components/Stage'
import { Timeline } from './components/timeline/Timeline'
import { ViewPanel } from './components/stage/ViewPanel'
import { CanvasButton } from './components/CanvasMenu'
import { selectedMask } from './lib/maskEdit'
import { valueAt } from './lib/anim'
import { writeSelectedProp } from './lib/selectionActions'
import { isObject, maskPath } from './lib/props'
import { CutModal } from './components/cut/CutModal'
import { SubtitlesModal } from './components/subs/SubtitlesModal'
import { PausesPanel } from './components/timeline/PausesPanel'
import { SidePanel } from './components/SidePanel'
import { LeftPanel } from './components/LeftPanel'
import { initPauseSync } from './lib/pauseEditor'
import { initFocusRelease, ownsKey } from './lib/focus'
import { initSubtitleSync, useSubEditor } from './lib/subtitleEditor'
import { ExportDialog } from './components/ExportDialog'
import { FileMenu, HeaderTools, LostFiles, ProjectTitle, ToolRail } from './components/ProjectHeader'
import { OverlayTool } from './components/stage/OverlayMenu'
import { OpeningOverlay, RelinkDialog, SaveAskDialog, StorageDialog } from './components/ProjectDialogs'
import { ImportError } from './components/ImportError'
import { cx } from './components/ui/controls'
import { HotkeysDialog, useHotkeysDialog } from './components/HotkeysDialog'
import { EffectPicker, openEffectPicker, useEffectPicker } from './components/EffectPicker'
import { fxHint } from './components/EffectsBrowser'
import { clipboardFiles } from './lib/systemClipboard'
import { dragWidth, LEFT_WIDTH, railWidth, SIDE_WIDTH, setStageWidth, STAGE_WIDTH, useSidePanel } from './lib/sidePanel'

/** Открыто окно, у которого свои клавиши */
const isBlocked = (s = useEditor.getState()) => !!(s.exportOpen || s.cut.clipId || s.askSave || s.relinkOpen || s.storageOpen || s.opening || useHotkeysDialog.getState().open || useEffectPicker.getState().open || useSubEditor.getState().open)

// Клавиши забирает только поле текста; ползунок и список с Tab — ещё стрелки. Кнопка в фокусе — ничего
const isTyping = (el: EventTarget | null, code = '') => el instanceof HTMLElement && el.dataset.hotkeys === undefined && ownsKey(el, code)

function useHotkeys() {
  useEffect(() => {
    initHistory()
    initSubtitleSync()
    initPauseSync()
    const stopRelease = initFocusRelease()
    const onKey = (e: KeyboardEvent) => {
      const s = useEditor.getState()
      const blocked = isBlocked(s)
      const mod = e.metaKey || e.ctrlKey
      // ⌘S работает и из поля ввода, и браузеру никогда не достаётся: иначе он предложит сохранить страницу
      if (mod && e.code === 'KeyS') {
        e.preventDefault()
        if (blocked) return
        // Значение из поля должно попасть в сохранение
        if (isTyping(e.target)) (e.target as HTMLElement).blur()
        void (e.shiftKey ? saveProjectAs() : saveProject())
        return
      }
      if (isTyping(e.target, e.code) || blocked) return
      // Буквы — по физической клавише (e.code): работает и на русской раскладке
      const code = e.code
      const act = (fn: () => unknown) => {
        e.preventDefault()
        fn()
      }
      if (useLayerCrop.getState().session) {
        if (code === 'Escape' || (mod && code === 'KeyZ')) return act(() => endCrop(false))
        if (code === 'KeyV' && !mod) return act(() => endCrop(true))
        if (code === 'Enter' || code === 'NumpadEnter') return act(() => !e.repeat && endCrop(true))
      }
      if (s.space.mode === 'frame' && !e.altKey && !e.shiftKey) {
        if (code === 'Quote') return act(() => toggleOverlaySection(mod ? 'gridOn' : 'safeOn'))
        if (mod && code === 'Semicolon') return act(() => toggleOverlaySection('guidesOn'))
      }
      if (code === 'F9') {
        // F9 — Easy Ease, ⇧F9 — только вход, ⌘⇧F9 — только выход (как в AE)
        const type = mod && e.shiftKey ? 'easyOut' : e.shiftKey ? 'easyIn' : 'easy'
        return act(() => setKeyType(type) || notify('Выдели ключи: Easy Ease меняет их кривую'))
      }
      if (code === 'F3' && e.shiftKey) return act(toggleGraph)
      if (mod) {
        // Холст, а не страница: браузерное увеличение здесь ни к чему. В свободном виде — приближение вида. ⌘1 остаётся браузеру: это вкладки
        const free = s.space.mode === 'free'
        if (code === 'Equal' || code === 'NumpadAdd') return act(() => (free ? navZoom(1.25) : zoomStageStep(1)))
        if (code === 'Minus' || code === 'NumpadSubtract') return act(() => (free ? navZoom(0.8) : zoomStageStep(-1)))
        if (code === 'Digit0' || code === 'Numpad0') return act(() => (free ? fitSelected() : fitStage()))
        if (code === 'KeyO') return act(openProject)
        if (code === 'KeyZ') return act(() => (e.shiftKey ? redo() : undo()))
        if (code === 'KeyY') return act(redo)
        if (code === 'KeyD' && s.selection.length) return act(() => duplicateClips(s.selection))
        // ⌘E — окно выбора эффекта для выделенных слоёв
        if (code === 'KeyE') {
          const why = fxHint(s)
          return act(() => (why ? notify(why) : openEffectPicker()))
        }
        // ⌘A — все слои верхнего уровня сверху вниз по стопке: в этом порядке пойдёт и лесенка
        if (code === 'KeyA') {
          return act(() => {
            s.setSelection(tracksOf(s.clips).reverse().flatMap((r) => r.clips.filter((c) => !c.locked).map((c) => c.id)))
            clearKeySelection()
          })
        }
        if (code === 'KeyG') return act(() => (e.shiftKey ? ungroupSelection() || notify('Выдели папку') : groupSelection() || notify('Выдели объекты, которые объединить')))
        if (code === 'KeyB') return act(() => cuts.splitAtPlayhead(e.shiftKey) || notify('Плейхед не на клипе — нечего резать'))
        if (code === 'KeyJ') return act(() => cuts.joinSelected() || (s.selection.length < 2 && notify('Нечего склеивать: выдели части одной дорожки или часть, рядом с которой стык')))
        // Сначала выделенные ключи, потом как раньше
        if (code === 'KeyC' && s.keySelection.size) return act(() => copySelectedKeys() && notify('Ключи скопированы — ⌘V вставит их с плейхеда на выделенный объект'))
        if (code === 'KeyC' && (s.range || s.selection.length)) {
          return act(() => cuts.copySelection() && notify(s.range ? 'Кусок скопирован — ⌘V вставит с плейхеда, ⇧⌘V — раздвинув ролик' : 'Клип скопирован — ⌘V вставит с плейхеда'))
        }
        if (code === 'KeyX' && s.keySelection.size) return act(() => copySelectedKeys() && deleteSelectedKeys())
        if (code === 'KeyX' && (s.range || s.selection.length)) return act(cuts.cutSelection)
        // ⌘V доводит до конца событие paste: только в нём Chrome отдаёт картинки и файлы из буфера. ⇧⌘V его не вызывает
        if (code === 'KeyV' && e.shiftKey) return act(() => cuts.paste(true) || notify('Буфер пуст — сначала скопируй клип или отрезок (⌘C)'))
        // ⌘] / ⌘[ — слой выше / ниже, с Shift — на передний / задний план
        const main = primaryId(s)
        if ((code === 'BracketRight' || code === 'BracketLeft') && main) {
          const up = code === 'BracketRight'
          return act(() => (e.shiftKey ? s.moveClipTo(main, up ? Infinity : 0) : s.moveClip(main, up ? 1 : -1)))
        }
        return
      }
      if (e.altKey && (code === 'ArrowLeft' || code === 'ArrowRight')) {
        // ⌥←/→ — сдвинуть выделенные ключи, иначе выбранный клип, на кадр (с Shift — на 10)
        if (s.keySelection.size) act(() => nudgeSelectedKeys((code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)))
        else if (s.selection.length) act(() => cuts.nudgeClips(s.selection, (code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)))
        return
      }
      switch (code) {
        case 'F2':
        case 'Enter': {
          if (e.repeat) return
          if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')) return
          const c = s.clips.find((c) => c.id === s.selection.at(-1))
          if (!c || effectiveLocked(s.clips, c)) return
          if (code === 'F2') return act(() => useEditor.setState({ renamingId: c.id }))
          if (canCut(c) && s.selection.length === 1 && !s.lineTool && !s.motionPathTool) return act(() => beginCrop(c))
          // У линии и своей фигуры Enter — правка точек, как в редакторах графики; второй Enter её заканчивает (ловит само перо)
          if (c.kind === 'line' && s.selection.length === 1 && !s.lineTool) return act(() => useEditor.setState({ lineEdit: c.id, linePoints: [], textCurveTool: null }))
          return act(() => useEditor.setState({ renamingId: c.id }))
        }
        case 'Space':
          e.preventDefault()
          // Зажатый Пробел не щёлкает воспроизведением
          if (e.repeat) return
          // Над холстом Пробел ещё и рука: пока держишь, тянешь холст. Не потянул — при отпускании обычный play / pause
          if (canHand()) return armHand()
          return playback.toggle()
        case 'Digit1':
          if (e.shiftKey && s.space.mode === 'frame') act(zoomStage100)
          return
        case 'Digit3':
          if (!e.repeat) return act(() => toggleTool3d())
          return
        case 'ArrowLeft':
          return act(() => playback.step(e.shiftKey ? -10 : -1))
        case 'ArrowRight':
          return act(() => playback.step(e.shiftKey ? 10 : 1))
        case 'ArrowUp':
          return act(() => cuts.jumpEdit(-1))
        case 'ArrowDown':
          return act(() => cuts.jumpEdit(1))
        case 'Home':
          return act(() => playback.seek(0))
        case 'End':
          return act(() => playback.seek(projectDuration(s.clips)))
        case 'Delete':
        case 'Backspace':
          // Сначала выделенные ключи. Есть отрезок — удаляется он (с Shift — со сдвигом), иначе выбранный клип
          if (s.keySelection.size) return act(deleteSelectedKeys)
          if (s.range) return act(() => cuts.removeRange(e.shiftKey))
          if (s.selection.length) return act(() => cuts.deleteClips(s.selection, e.shiftKey))
          return
        case 'Escape':
          if (s.keySelection.size) return clearKeySelection()
          if (s.range) return cuts.clearRange()
          if (s.tool === 'blade') return useEditor.setState({ tool: 'select' })
          return s.select(null)
        case 'KeyI':
          return act(() => cuts.markIn())
        case 'KeyO':
          return act(() => cuts.markOut())
        case 'KeyX':
          return act(() => (e.altKey ? cuts.clearRange() : cuts.markClip()))
        case 'BracketLeft':
        case 'BracketRight': {
          const own = selectedMask(s)
          if (own && (own.mask.kind === 'brush' || own.mask.kind === 'draw')) return act(() => {
            if (s.playing || effectiveLocked(s.clips, own.clip)) return
            // На малых размерах округление шага в 20% не должно застревать на месте.
            const step = (v: number) => code === 'BracketRight'
              ? Math.max(Math.floor(v) + 1, Math.round(v * 1.2))
              : Math.max(1, Math.min(Math.ceil(v) - 1, Math.round(v / 1.2)))
            if (own.mask.kind === 'brush') {
              useEditor.setState({ brushSize: Math.min(2000, step(s.brushSize)) })
              return
            }
            const path = maskPath(own.mask.id, 'width')
            const width = valueAt<number>(own.clip, path, s.time, s.project.fps)
            const next = code === 'BracketLeft' && width < 1 ? 0 : step(width)
            if (next !== width) writeSelectedProp(own.clip.id, path, next)
          })
          // [ и ] — как в AE: начало или конец выделенных слоёв на плейхед
          return act(() => cuts.alignToPlayhead(s.selection, code === 'BracketLeft' ? 'start' : 'end') || notify('Выдели слои, которые поставить на плейхед'))
        }
        case 'KeyQ':
          return act(() => cuts.trimToPlayhead('start') || notify('Плейхед не на клипе'))
        case 'KeyW':
          return act(() => cuts.trimToPlayhead('end') || notify('Плейхед не на клипе'))
        case 'KeyB':
        case 'KeyC':
          return act(() => useEditor.setState({ tool: s.tool === 'blade' ? 'select' : 'blade' }))
        case 'KeyV':
          return act(() => useEditor.setState({ tool: 'select' }))
        case 'KeyF':
          // Воспроизведение продолжается с начала, пауза остаётся паузой
          return act(() => playback.seek(0))
        case 'KeyA':
        case 'KeyP':
        case 'KeyS':
        case 'KeyR':
        case 'KeyT':
          return act(() => revealProps(code, e.shiftKey))
        case 'KeyU':
          return act(revealAnimated)
        case 'Backquote':
          return act(() => setSpaceView(s.space.mode === 'frame' ? 'free' : 'frame'))
        case 'KeyD':
          return act(() => {
            if (s.clips.some(isObject)) fitSelected()
          })
        case 'KeyN':
          return act(() => {
            useEditor.setState({ snapping: !s.snapping })
            notify(s.snapping ? 'Прилипание выключено' : 'Прилипание включено')
          })
        case 'Equal':
        case 'NumpadAdd':
          return act(() => zoomStep(1))
        case 'Minus':
        case 'NumpadSubtract':
          return act(() => zoomStep(-1))
        case 'Backslash':
          return act(zoomFit)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && releaseHand()) playback.toggle()
    }
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isBlocked()) return
      e.preventDefault()
      const files = clipboardFiles(e.clipboardData)
      if (files.length) void importFiles(files)
      else if (hasKeyClipboard()) pasteKeys()
      else if (!cuts.paste()) notify(CLIPBOARD_EMPTY)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', cancelHand)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', cancelHand)
      stopRelease()
    }
  }, [])
}

function useFileDrop() {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e) || (e.target as Element)?.closest('[data-sounds-menu]')) return
      depth++
      setOver(true)
    }
    const leave = () => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const overH = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setOver(false)
      void importFiles(Array.from(e.dataTransfer?.files ?? []))
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', overH)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', overH)
      window.removeEventListener('drop', drop)
    }
  }, [])
  return over
}

export default function App() {
  const importing = useEditor((s) => s.importing)
  const copying = useEditor((s) => s.mediaCopying > 0)
  const saving = useEditor((s) => s.saving)
  const session = useEditor((s) => s.session)
  const layout = useSidePanel((s) => s.layout)
  const tall = layout === 'tall'
  const stageWidth = useSidePanel((s) => s.stageWidth)
  const split = useSidePanel((s) => s.split)
  const rail = useSidePanel((s) => s.tools === 'rail')
  const railW = useSidePanel((s) => (s.tools === 'rail' ? railWidth(s.railCols) : 0))
  const aspect = useEditor((s) => s.project.width / s.project.height)
  // «Холст справа»: холст — дорожка до своей ширины или до ширины кадра во всю высоту (поля как у вписанного кадра); панели
  // делят остаток долями и не уже своих минимумов. Сетка растит холст раньше долей, поэтому их минимумы его и ограничивают.
  // Широкому кадру по формату места не хватит: тогда обеим панелям остаётся их обычная ширина вместе
  // Доли — в процентах: у долей с суммой меньше 1 сетка отдаёт не всё место, когда одна панель упёрлась в минимум
  const fitW = `min(calc((100cqh - ${PAD_Y * 2}px) * ${aspect} + ${PAD_X * 2}px), calc(100cqw - ${LEFT_WIDTH.def + SIDE_WIDTH.def + (rail ? railW + 12 : 8)}px))`
  const grid = tall
    ? {
        gridTemplateColumns: `minmax(${LEFT_WIDTH.min}px, ${split * 100}fr) minmax(${SIDE_WIDTH.min}px, ${(1 - split) * 100}fr)${rail ? ` ${railW}px` : ''} minmax(${STAGE_WIDTH.min}px, ${stageWidth ? `${stageWidth}px` : fitW})`,
        gridTemplateAreas: rail ? '"left side rail stage" "tl tl tl stage"' : '"left side stage" "tl tl stage"',
      }
    : {
        gridTemplateColumns: `auto minmax(0, 1fr) auto${rail ? ` ${railW}px` : ''}`,
        gridTemplateAreas: rail ? '"left stage side rail" "tl tl tl tl"' : '"left stage side" "tl tl tl"',
      }
  const mainRef = useRef<HTMLElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragOver = useFileDrop()
  useHotkeys()
  const pick = () => fileRef.current?.click()
  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator

  return (
    // Области окна — шапка, панели, холст, таймлайн, индикаторы уровня — отдельные блоки; между ними щель цветом фона окна
    // шире тонкой линии, у края окна щели нет (просьбы 2026-12-07). Скруглений нет нигде в интерфейсе (просьба 2026-12-08).
    // Ручки размеров стоят в щелях.
    <div className="flex h-full flex-col gap-1">
      <input
        ref={fileRef}
        type="file"
        accept="video/*,image/*,audio/*,.mov,.mkv,.mp3,.wav,.m4a,.flac,.ogg,.glb,.gltf,.bin,.fbx,.obj,.mtl,.stl,.tga"
        multiple
        hidden
        onChange={(e) => {
          void importFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />

      <header className="flex h-12 shrink-0 items-center gap-3 bg-panel pr-4 pl-2">
        <FileMenu />
        <div className="h-4 w-px shrink-0 bg-line-strong" />
        <ProjectTitle />
        <div className="h-4 w-px shrink-0 bg-line-strong" />
        {/* Холст, кадрирование (сетки и зоны поверх кадра), вид (Камера / Свободный, масштаб) — слева, инструменты — у правого края (просьба 2026-12-06) */}
        <CanvasButton />
        <OverlayTool />
        <ViewPanel />
        <LostFiles />
        {importing && (
          <span className="flex items-center gap-1.5 text-[12px] text-muted">
            <Loader2 size={13} className="animate-spin" /> Импорт…
          </span>
        )}
        {saving && (
          <span className="boot-quiet flex shrink-0 items-center gap-1.5 text-[12px] whitespace-nowrap text-dim">
            <Loader2 size={13} className="animate-spin" /> Сохраняю проект{saving.total > 0 ? `: файл ${Math.min(saving.done + 1, saving.total)} из ${saving.total}` : '…'}
          </span>
        )}
        {copying && !importing && !saving && (
          <span className="boot-quiet flex shrink-0 items-center gap-1.5 text-[12px] whitespace-nowrap text-dim" title="Файлы копируются в браузер: после этого перезагрузке не нужны ни исходники, ни разрешения">
            <Loader2 size={13} className="animate-spin" /> Копирую файлы…
          </span>
        )}
        <ImportError />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!rail && <HeaderTools />}
        </div>
      </header>

      {!hasWebGPU && (
        <div className="bg-warn/10 px-4 py-1.5 text-center text-[12px] text-warn">
          Браузер без WebGPU — нейросети будут работать очень медленно. Лучше всего — свежий Chrome.
        </div>
      )}

      {/* Сетка областей (места — grid-area у панелей, колонки инструментов и таймлайна), чтобы смена раскладки не пересоздавала
          холст и терминал. Обычная: слева панель «Эффекты · Анимации · Чат», справа слой — только по бокам холста, таймлайн под ними
          на всю ширину окна (просьбы 2026-12-05, 2026-12-06). «Холст справа» (просьба 2026-12-07, для рилсов): холст от шапки до низа
          окна у правого края, панели рядом слева долями (по умолчанию поровну), таймлайн под ними. Колонка инструментов — справа
          от панели слоя. Внешний блок — контейнер запросов: cqw/cqh в дорожках сетки и в высоте таймлайна */}
      <div key={session} className="min-h-0 flex-1 [container-type:size]">
        <div
          data-layout={layout}
          className="grid h-full grid-rows-[minmax(0,1fr)_auto] gap-1"
          style={grid}
          onChange={(e) => {
            // После выбора возвращаем клавиатуру редактору, чтобы Пробел управлял воспроизведением.
            if (e.target instanceof HTMLSelectElement) e.target.blur()
          }}
        >
          <LeftPanel />
          <main
            ref={mainRef}
            // Рамка большого слоя выходит за холст, но не на соседние панели: иначе перехватывала бы их клики.
            className="flex min-w-0 flex-col overflow-hidden bg-stage [grid-area:stage]"
            onPointerDown={(e) => e.target === e.currentTarget && useEditor.getState().select(null)}
          >
            <Stage onPickMedia={pick} />
          </main>
          <SidePanel />
          {/* Таймлайн берёт высоту соседа перед собой как высоту области над ним — он должен идти сразу за панелью слоя */}
          <Timeline onPickMedia={pick} />
          {rail && <ToolRail />}
          {tall && (
            <div className="relative w-0 justify-self-start [grid-area:stage]">
              <div
                data-stage-resize=""
                onPointerDown={(e) => dragWidth(e, mainRef.current?.offsetWidth ?? 0, -1, setStageWidth)}
                onDoubleClick={() => setStageWidth(null)}
                className="absolute inset-y-0 -left-1.5 z-10 w-2 cursor-col-resize"
                title="Ширина холста · двойной клик — по формату кадра"
              />
            </div>
          )}
        </div>
      </div>

      <div className={cx('pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-accent/10 ring-4 ring-accent ring-inset transition-opacity', dragOver ? 'opacity-100' : 'opacity-0')}>
        <div className="modal px-6 py-4 text-[16px] font-semibold">Отпусти — файлы станут слоями</div>
      </div>
      <CutModal />
      <SubtitlesModal />
      <PausesPanel />
      <ExportDialog />
      <SaveAskDialog />
      <RelinkDialog />
      <StorageDialog />
      <HotkeysDialog />
      <EffectPicker />
      <OpeningOverlay />
    </div>
  )
}
