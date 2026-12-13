import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/theme'
import App from './App'
import { boot, bootStage, freshStart, persistDebug } from './lib/persist/autosave'
import { dropOldModelCache } from './lib/modelStore'
import { loadFontLibrary } from './lib/fonts'

/** Через сколько заставка говорит, чем занят запуск */
const SLOW_BOOT_MS = 4000

const bootNote = (text: string) => {
  const note = document.getElementById('boot-note')
  // Ошибку на заставке не затирать: она и есть причина
  if (note && !note.dataset.error) note.textContent = text
}

/** Выход, если сохранённый проект не открывается: программа запускается и без него. */
function offerFresh() {
  const box = document.getElementById('boot')
  if (!box || document.getElementById('boot-fresh')) return
  const btn = document.createElement('button')
  btn.id = 'boot-fresh'
  btn.textContent = 'Начать с чистого листа'
  btn.title = 'Копия проекта в браузере сотрётся. Папка проекта на диске останется, её можно открыть через «Файл»'
  btn.style.cssText = 'margin-top:6px;padding:7px 14px;border:1px solid #2a2a2a;background:#141414;color:#d0d6e0;font:500 13px Inter,system-ui,sans-serif;cursor:pointer'
  btn.onclick = () => { btn.disabled = true; freshStart() }
  box.append(btn)
}

/** Проект восстанавливается до первого показа: пока идёт запуск, на экране заставка из index.html. */
async function start() {
  dropOldModelCache()
  // Шрифты программы регистрируются сразу: панель и холст знают их насыщенности с первого показа
  void loadFontLibrary()
  let waiting = false
  const slow = setInterval(() => {
    if (waiting) return
    bootNote(`Запуск затянулся — ${bootStage()}…`)
    offerFresh()
  }, SLOW_BOOT_MS)
  try {
    await boot(() => {
      waiting = true
      bootNote('StudioX уже открыт в другой вкладке. Закрой её, и проект откроется здесь.')
    })
  } finally {
    clearInterval(slow)
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  if (import.meta.env.DEV) installDebug()
}

start().catch((err) => {
  console.error('Запуск не удался', err)
  bootNote(`Ошибка при запуске: ${err instanceof Error ? err.message : String(err)}`)
  const note = document.getElementById('boot-note')
  if (note) note.dataset.error = '1'
  offerFresh()
})

function installDebug() {
  void Promise.all([import('./lib/layoutActions'), import('./lib/arrange')]).then(([a, b]) => Object.assign(window, { __layout: { ...a, ...b } }))
  void Promise.all([import('./lib/carousel/place'), import('./lib/carousel/actions'), import('./lib/carousel/path'), import('./lib/carousel/size'), import('./lib/carousel/ribbon'), import('./lib/carousel/handles')]).then(([place, actions, path, size, ribbon, handles]) => Object.assign(window, { __carousel: { ...place, ...actions, ...path, ...size, ...ribbon, ...handles } }))
  void import('./lib/background').then((m) => Object.assign(window, { __background: m }))
  void import('./lib/cameraFocus').then((m) => Object.assign(window, { __cameraFocus: m }))
  void import('./lib/depthMap').then((m) => Object.assign(window, { __depth: m }))
  void import('./lib/theme').then((m) => Object.assign(window, { __theme: { set: m.setTheme, get: () => m.useTheme.getState() } }))
  // Отладочный доступ из консоли / e2e-тестов
  void Promise.all([
    import('./store/editor'),
    import('./lib/masks'),
    import('./lib/engine'),
    import('./lib/playback'),
    import('./lib/edit'),
    import('./lib/cutPlayer'),
    import('./lib/thumbs'),
    import('./lib/cuts'),
    import('./lib/history'),
    import('./lib/audio'),
    import('./lib/waveform'),
    import('./lib/filmstrip'),
    import('./lib/timelineView'),
    import('./lib/keys'),
    import('./lib/anim'),
    import('./lib/animationActions'),
    import('./lib/debugFrame'),
    import('./lib/exporter'),
    import('./lib/groups'),
    import('./lib/project'),
    import('./lib/transform'),
    import('./lib/tracks'),
    import('./lib/tree'),
    import('./lib/ease'),
    import('./lib/curves'),
    import('./lib/graph'),
    import('./lib/path'),
    import('./lib/space'),
    import('./lib/nav'),
    import('./lib/effects'),
    import('./render/motionBlur'),
    import('./render/effects'),
    import('./lib/stageView'),
    import('./lib/persist/folder'),
    import('./lib/persist/fileMenu'),
    import('./lib/persist/relink'),
    import('./lib/persist/handle'),
    import('./lib/looks'),
    import('./lib/toneCurve'),
    import('./lib/maskEdit'),
    import('./lib/layerMasks'),
    import('./lib/bezier'),
    import('./lib/audioChain'),
    import('./lib/audioFx'),
    import('./lib/audioFx/space'),
    import('./lib/loudness'),
    import('./lib/effectSelection'),
    import('./lib/audioFx/transitions'),
    import('./lib/audioFx/character'),
    import('./lib/audioFx/looks'),
    import('./lib/cutSelect'),
    import('./render/text'),
    import('./lib/counter'),
    import('./lib/tracking'),
    import('./lib/trackData'),
    import('./lib/autoEdit'),
    import('./lib/pauseEditor'),
    import('./lib/roughCut'),
    import('./lib/roughText'),
    import('./lib/commands'),
    import('./lib/agentTerminal'),
  ]).then(([e, m, eng, p, ed, cp, th, cu, hi, au, wf, fs, tv, ke, an, pr, df, ex, gr, pj, tr, tk, te, ea, cv, gh, pa, sp, nv, fxl, mbl, fxr, sv, fo, fm, rl, hd, lk, tc, me, lm, bz, ach, afx, asp, lo, fsel, atr, ach2, alk, cs, txt, ctr, trk, tkk, aed, ped, rcut, rtxt, cmd, agc]) => {
    Object.assign(window, {
      __autoEdit: { ...aed, ...ped, ...rcut, ...rtxt },
      __commands: cmd,
      __agentTerm: agc,
      __editor: e.useEditor,
      __counter: ctr,
      __tracking: { ...trk, ...tkk },
      __textPath: { geometry: (c: Parameters<typeof txt.textPathGeometry>[0], t: number, fps: number) => txt.textPathGeometry(c, t, fps, e.useEditor.getState().clips, e.useEditor.getState().project) },
      __masks: m.masks,
      __engine: eng,
      __playback: p.playback,
      __edit: ed,
      __cut: cp.cutPlayer,
      __cutSelect: cs,
      __thumbs: th.thumbs,
      __cuts: cu,
      __history: hi,
      __audio: au,
      __waves: wf.waveforms,
      __strip: fs.filmstrip,
      __view: tv,
      __keys: ke,
      __anim: an,
      __animations: pr,
      __frame: df,
      __exporter: ex,
      __groups: gr,
      __project: pj,
      __transform: tr,
      __tracks: tk,
      __tree: te,
      __ease: ea,
      __curves: cv,
      __graph: gh,
      __path: pa,
      __space: sp,
      __nav: nv,
      __effects: fxl,
      __fx: fxr,
      __looks: lk,
      __toneCurve: tc,
      __layerMasks: { ...me, ...lm, bezier: bz },
      __sound: { ...ach, ...afx, ...asp, ...lo, ...atr, ...ach2, ...alk, addSelectedVoiceChain: fsel.addSelectedVoiceChain, addSelectedEffect: fsel.addSelectedEffect, applySelectedSoundLook: fsel.applySelectedSoundLook },
      __mb: mbl,
      __stageView: sv,
      __persist: persistDebug,
      __folder: { ...fo, ...fm, ...rl, recallFolder: hd.recallFolder },
    })
  })
  void import('./lib/model3d').then((m) => Object.assign(window, { __model3d: m }))
  void Promise.all([import('./lib/speech'), import('./lib/subtitles'), import('./lib/subtitleEditor')]).then(([speech, subs, subEditor]) => Object.assign(window, { __speech: speech, __subs: subs, __subEditor: subEditor }))
}
