import { useEffect, useRef, useState } from 'react'
import { Loader2, SquareTerminal } from 'lucide-react'
import { notify, primaryId, useEditor } from './store/editor'
import { playback } from './lib/playback'
import { duplicateClips, importFiles, toggleTool3d } from './lib/edit'
import { groupSelection, ungroupSelection } from './lib/groups'
import { effectiveLocked } from './lib/tree'
import { tracksOf } from './lib/tracks'
import * as cuts from './lib/cuts'
import { initHistory, redo, undo } from './lib/history'
import { clearKeySelection, copySelectedKeys, deleteSelectedKeys, hasKeyClipboard, nudgeSelectedKeys, pasteKeys, revealAnimated, revealProps, setKeyType, toggleGraph } from './lib/keys'
import { fitSelected, navZoom, setSpaceView } from './lib/nav'
import { armHand, canHand, cancelHand, fitStage, releaseHand, zoomStage100, zoomStageStep } from './lib/stageView'
import { zoomFit, zoomStep } from './lib/timelineView'
import { projectDuration } from './lib/project'
import { toggleOverlaySection } from './lib/overlayActions'
import { openProject, saveProject, saveProjectAs } from './lib/persist/fileMenu'
import { Stage } from './components/Stage'
import { Timeline } from './components/timeline/Timeline'
import { Inspector } from './components/Inspector'
import { ViewPanel } from './components/stage/ViewPanel'
import { isObject } from './lib/props'
import { CutModal } from './components/cut/CutModal'
import { SubtitlesModal } from './components/subs/SubtitlesModal'
import { PausesPanel } from './components/timeline/PausesPanel'
import { AgentTerminal } from './components/AgentTerminal'
import { toggleTerminal, useAgentTerm } from './lib/agentTerminal'
import { initPauseSync } from './lib/pauseEditor'
import { initFocusRelease, ownsKey } from './lib/focus'
import { initSubtitleSync, useSubEditor } from './lib/subtitleEditor'
import { CanvasButton } from './components/CanvasMenu'
import { ExportDialog } from './components/ExportDialog'
import { FileMenu, LostFiles, ProjectTitle } from './components/ProjectHeader'
import { OpeningOverlay, RelinkDialog, SaveAskDialog, StorageDialog } from './components/ProjectDialogs'
import { cx } from './components/ui/controls'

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
      const blocked = s.exportOpen || s.cut.clipId || s.askSave || s.relinkOpen || s.storageOpen || s.opening || useSubEditor.getState().open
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
        if (code === 'KeyV' && hasKeyClipboard() && !e.shiftKey) return act(pasteKeys)
        if (code === 'KeyV') return act(() => cuts.paste(e.shiftKey) || notify('Буфер пуст — сначала скопируй клип или отрезок (⌘C)'))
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
        case 'Enter': {
          if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')) return
          const c = s.clips.find((c) => c.id === s.selection.at(-1))
          if (!c || effectiveLocked(s.clips, c)) return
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
        case 'BracketRight':
          // [ и ] — как в AE: начало или конец выделенных слоёв на плейхед
          return act(() => cuts.alignToPlayhead(s.selection, code === 'BracketLeft' ? 'start' : 'end') || notify('Выдели слои, которые поставить на плейхед'))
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
        case 'KeyL':
          return act(() => useEditor.setState({ gizmoSpace: s.gizmoSpace === 'local' ? 'world' : 'local' }))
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
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', cancelHand)
    return () => {
      window.removeEventListener('keydown', onKey)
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

const HOTKEYS: [string, string][] = [
  ['⌘S · ⇧⌘S', 'сохранить проект в папку · в другую папку'],
  ['⌘O', 'открыть проект из папки'],
  ['Пробел', 'play / pause'],
  ['F', 'вернуть плейхед в начало, сохранив воспроизведение или паузу'],
  ['← →', 'по кадру (Shift — по 10)'],
  ['↑ ↓', 'к прошлой / следующей склейке'],
  ['⌘B', 'разрезать по плейхеду'],
  ['V · B', 'выделение · лезвие: клик по клипу — разрез'],
  ['⌘J', 'склеить части обратно'],
  ['Q / W', 'обрезать начало / конец до плейхеда'],
  ['[ · ]', 'начало · конец выделенных слоёв на плейхед'],
  ['I / O', 'начало / конец отрезка (кадр входит)'],
  ['X · ⌥X', 'отрезок по клипу · убрать отрезок'],
  ['Del', 'удалить (клип или отрезок)'],
  ['⇧Del', 'удалить и сомкнуть'],
  ['⌘C ⌘X ⌘V', 'копировать · вырезать · вставить'],
  ['⇧⌘V', 'вставить, раздвинув ролик'],
  ['⌥ + тянуть', 'копия клипа'],
  ['⌘/Ctrl + тянуть слой', 'на таймлайне: привязать к родителю'],
  ['⌥⌘ + тянуть', 'лесенка из выделенных: за тело — клипы, за край — начала или концы'],
  ['⌘A', 'выделить все слои (сверху вниз)'],
  ['⌥← →', 'сдвинуть выделенные ключи или клип на кадр'],
  ['⌘Z · ⇧⌘Z', 'отменить · повторить'],
  ['= − \\', 'таймлайн крупнее · мельче · весь ролик'],
  ['⌘= ⌘−', 'холст крупнее · мельче'],
  ['⌘0 · ⇧1', 'вписать холст · 100%: пиксель в пиксель'],
  ['щипок, ⌘ + колесо', 'масштаб холста к точке под курсором'],
  ['Пробел + тянуть', 'двигать холст; то же — средняя кнопка, два пальца — когда кадр больше окна'],
  ['N', 'прилипание вкл / выкл'],
  ['A P S R T', 'опорная точка · позиция · масштаб · поворот · непрозрачность (Shift — добавить)'],
  ['U', 'только анимированные свойства, ещё раз — свернуть'],
  ['Del ⌘C ⌘V', 'с выделенными ключами — действуют на них'],
  ['⌥ + ключ', 'растянуть группу ключей за крайний'],
  ['F9 · ⇧F9 · ⌘⇧F9', 'Easy Ease · только вход · только выход'],
  ['⇧F3', 'редактор кривых'],
  ['⌘ + клик', 'в редакторе: новый ключ на кривой'],
  ['⌥ + ручка', 'в редакторе: связать или разорвать ручки ключа'],
  ['⌥ + колесо', 'в редакторе: масштаб значений'],
  ['⌥ + опорная точка', 'на холсте: двигать без компенсации'],
  ['⌥ + ручка пути', 'на холсте: только эта ручка'],
  ['⌘ + клик по пути', 'на холсте: новый ключ позиции'],
  ['⌥ + тянуть по холсту', 'свободный вид: вращать; ⌥⇧ или средняя кнопка — двигать; ⌥ + правая или щипок — приблизить'],
  ['` (ё)', 'Камера ↔ Свободный'],
  ['3', 'стрелки и кольца 3D у выделенных слоёв'],
  ['D', 'свободный вид: показать выделенное; без выделения — всю сцену'],
  ['L', 'оси манипулятора: слоя / мира (Shift — шагами)'],
  ['⌘D', 'дублировать слой'],
  ['Shift + клик', 'добавить к выделению; рамка с пустого места — на холсте и таймлайне'],
  ['⌘G · ⇧⌘G', 'сгруппировать · разгруппировать'],
  ['⌘] ⌘[', 'слой выше / ниже (Shift — наверх / вниз)'],
]

/** Кнопка «Терминал» в шапке */
function TerminalButton() {
  const open = useAgentTerm((s) => s.open)
  const available = useAgentTerm((s) => s.available)
  if (!available) return null
  return (
    <button type="button" data-agent-toggle="" onClick={() => toggleTerminal()} title="Терминал: запусти в нём агента (claude, codex…) — он монтирует проект командами редактора"
      className={cx('flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold ring-1 transition-colors', open ? 'bg-accent-soft text-accent ring-accent/40' : 'text-muted ring-line hover:bg-hover hover:text-fg')}>
      <SquareTerminal size={13} /> Терминал
    </button>
  )
}

function Hotkeys() {
  return (
    <details className="group px-4 py-3 text-[11px] text-dim">
      <summary className="cursor-pointer list-none font-semibold text-muted select-none hover:text-fg">
        <span className="inline-block transition-transform group-open:rotate-90">›</span> Горячие клавиши
      </summary>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 leading-snug">
        {HOTKEYS.map(([k, v]) => (
          <div key={k} className="contents">
            <span className="font-mono whitespace-nowrap text-fg/80">{k}</span>
            <span>{v}</span>
          </div>
        ))}
      </div>
    </details>
  )
}

export default function App() {
  const importing = useEditor((s) => s.importing)
  const importError = useEditor((s) => s.importError)
  const copying = useEditor((s) => s.mediaCopying > 0)
  const saving = useEditor((s) => s.saving)
  const session = useEditor((s) => s.session)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragOver = useFileDrop()
  useHotkeys()
  const pick = () => fileRef.current?.click()
  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator

  return (
    <div className="flex h-full flex-col">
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

      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
        <img src="/logo.svg" alt="StudioX" title="StudioX" draggable={false} className="h-6 w-6 shrink-0" />
        <FileMenu />
        <div className="h-5 w-px shrink-0 bg-line" />
        <ProjectTitle />
        <CanvasButton />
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
        {importError && <span className="truncate text-[12px] text-accent">{importError}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <TerminalButton />
          <ViewPanel />
        </div>
      </header>

      {!hasWebGPU && (
        <div className="bg-warn/10 px-4 py-1.5 text-center text-[12px] text-warn">
          Браузер без WebGPU — нейросети будут работать очень медленно. Лучше всего — свежий Chrome.
        </div>
      )}

      <div key={session} className="flex min-h-0 flex-1 flex-col bg-stage" onChange={(e) => {
        // После выбора возвращаем клавиатуру редактору, чтобы Пробел управлял воспроизведением.
        if (e.target instanceof HTMLSelectElement) e.target.blur()
      }}>
        {/* Терминал и правая панель — только по бокам холста; таймлайн под ними на всю ширину окна (просьба 2026-12-05) */}
        <div className="flex min-h-0 flex-1">
          <AgentTerminal />
          <main
            // Рамка большого слоя выходит за холст, но не на соседние панели: иначе перехватывала бы их клики
            className="flex min-w-0 flex-1 flex-col overflow-hidden"
            onPointerDown={(e) => e.target === e.currentTarget && useEditor.getState().select(null)}
          >
            <Stage onPickMedia={pick} />
          </main>
          <aside data-inspector-panel="" className="flex w-[340px] shrink-0 flex-col border-l border-line bg-panel">
            <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
            <Inspector />
            </div>
            <Hotkeys />
          </aside>
        </div>
        <Timeline onPickMedia={pick} />
      </div>

      <div className={cx('pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-accent/10 ring-4 ring-accent ring-inset transition-opacity', dragOver ? 'opacity-100' : 'opacity-0')}>
        <div className="rounded-2xl bg-panel px-6 py-4 text-[16px] font-semibold shadow-2xl ring-1 ring-line">Отпусти — файлы станут слоями</div>
      </div>
      <CutModal />
      <SubtitlesModal />
      <PausesPanel />
      <ExportDialog />
      <SaveAskDialog />
      <RelinkDialog />
      <StorageDialog />
      <OpeningOverlay />
    </div>
  )
}
