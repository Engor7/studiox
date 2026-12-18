/// Снять редактор со старого проекта, не перезагружая страницу: перезагрузка отзывает доступ к папке.
/// Здесь всё, что помнит проект по id файла или слоя. Новый кэш такого рода сбрасывается тоже здесь:
/// иначе после повторного открытия того же проекта те же id покажут старое. Панели и холст создаются заново сами (session).
import { useEditor } from '../../store/editor'
import { clearClipboard } from '../cuts'
import { resetEngine } from '../engine'
import { filmstrip } from '../filmstrip'
import { resetHistory } from '../history'
import { resetCutSelection } from '../cutSelect'
import { closeSubtitles } from '../subtitleEditor'
import { closePauses } from '../pauseEditor'
import { clearLevelCache } from '../autoEdit'
import { clearKeyClipboard } from '../keys'
import { masks } from '../masks'
import { playback } from '../playback'
import { resetSoundLibrary } from '../soundLibrary'
import { closeMedia } from '../stream'
import { thumbs } from '../thumbs'
import { waveforms } from '../waveform'
import { resetModels } from '../model3d'
import { resetDepth } from '../depthMap'

export function detachProject() {
  playback.pause()
  const old = useEditor.getState().assets
  const init = useEditor.getInitialState()
  useEditor.setState((s) => ({
    session: s.session + 1,
    opening: true,
    project: init.project,
    assets: {},
    clips: [],
    subjects: [],
    runtime: {},
    selection: init.selection,
    selectionLayout: init.selectionLayout,
    renamingId: null,
    keySelection: init.keySelection,
    rowView: {},
    sectionOpen: {},
    graphOpen: false,
    graphFocus: null,
    animPreview: null,
    counterPreview: null,
    fxPreview: null, subtitlePreview: null, carouselPreview: null, carouselLibrary: null,
    gradeEdit: null, fxEdit: null,
    paintEdit: null,
    maskSel: null,
    lineTool: null,
    motionPathTool: null,
    lineEdit: null,
    linePoints: [],
    textCurveTool: null,
    time: 0,
    loopPlayback: false,
    technicalView: false,
    range: null,
    zoom: null,
    timelineScroll: init.timelineScroll,
    timelineReveal: null,
    stageView: init.stageView,
    overlay: init.overlay,
    tool: init.tool,
    cut: init.cut,
    exportOpen: false,
    exportState: init.exportState,
    modelLoad: {},
    lastPredict: null,
    importing: false,
    importError: null,
    notice: null,
    askSave: false,
    relinkOpen: false,
    storageOpen: false,
    soundsOpen: false,
  }))
  // Слоёв больше нет: плееры уходят вместе с ними
  playback.syncClips()
  resetEngine()
  resetCutSelection()
  masks.reset()
  resetDepth()
  closeSubtitles()
  closePauses()
  clearLevelCache()
  thumbs.reset()
  waveforms.reset()
  resetModels()
  filmstrip.reset()
  closeMedia()
  resetSoundLibrary()
  clearClipboard()
  clearKeyClipboard()
  resetHistory()
  for (const a of Object.values(old)) {
    if (a.kind === 'video' || a.kind === 'audio') URL.revokeObjectURL(a.url)
    else if (a.kind === 'image') a.bitmap.close()
  }
}
