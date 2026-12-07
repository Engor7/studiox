/// Колонка индикаторов уровня — отдельный блок справа от всего таймлайна (вместе с панелью кнопок), как в монтажках: два столбика (левый и правый канал) на выходе
/// и регулятор общей громкости ролика на той же шкале. Столбики идут от зелёного через жёлтый к красному,
/// выше 0 дБ — перегруз: загорается красная лампочка над каналом, держится до клика. Столбики рисуются на холсте
/// каждый кадр без перерисовки React, только пока есть что показывать.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEditor } from '../../store/editor'
import { playback } from '../../lib/playback'
import { dbToPos, FALL_DB, FLOOR_DB, formatDb, gainAt, HOLD_MS, posOfGain, scaleMarks, toDb, TOP_DB } from '../../lib/meters'
import { TOOLBAR_H } from './layout'
import { usePointerDrag } from '../ui/usePointerDrag'
import { useTheme } from '../../lib/theme'
import { useSidePanel } from '../../lib/sidePanel'
import { cx } from '../ui/controls'

/** Отступы шкалы сверху (там лампочки перегруза) и снизу, px */
const PAD_T = 20, PAD_B = 14
const BAR_W = 10, BAR_GAP = 4
/** Колонка: поля по краям, зона регулятора, шкала, столбики — px */
const EDGE = 12, FADER_W = 24, SCALE_W = 30
/** Цвета по высоте шкалы: от спокойного зелёного к жёлтому около −9 дБ и к красному у нуля */
const STOPS: [number, string][] = [[FLOOR_DB, '#0f9f6e'], [-30, '#22c55e'], [-15, '#84cc16'], [-9, '#facc15'], [-3, '#fb923c'], [0, '#ef4444'], [TOP_DB, '#ef4444']]

type Meter = { level: number; hold: number; at: number }

export function AudioMeters() {
  // Холст справа во всю высоту: правый край индикаторов смотрит в щель, а не в край окна
  const tall = useSidePanel((s) => s.layout === 'tall')
  const playing = useEditor((s) => s.playing)
  const master = useEditor((s) => s.project.masterVolume)
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const peakRef = useRef<HTMLButtonElement>(null)
  const [h, setH] = useState(0)
  const theme = useTheme((s) => s.theme)
  /** Рисовать столбики: запускается воспроизведением, гаснет, когда всё опустилось */
  const [live, setLive] = useState(false)
  const state = useRef({ meters: [{ level: -Infinity, hold: -Infinity, at: 0 }, { level: -Infinity, hold: -Infinity, at: 0 }] as Meter[], clip: [false, false], peak: -Infinity })

  useLayoutEffect(() => {
    const el = boxRef.current!
    const ro = new ResizeObserver(() => setH(el.clientHeight))
    ro.observe(el)
    setH(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  const scaleH = Math.max(1, h - PAD_T - PAD_B)
  const yOf = (db: number) => PAD_T + (1 - dbToPos(db)) * scaleH

  const showPeak = () => {
    const el = peakRef.current
    if (!el) return
    const { peak, clip } = state.current
    const text = formatDb(peak)
    if (el.textContent !== text) el.textContent = text
    el.dataset.peak = Number.isFinite(peak) ? peak.toFixed(2) : ''
    el.dataset.clip = clip.map((c) => (c ? 1 : 0)).join('')
    el.classList.toggle('text-red-400', clip[0] || clip[1])
  }

  const draw = () => {
    const cv = canvasRef.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.round(cv.clientWidth * dpr), hh = Math.round(cv.clientHeight * dpr)
    if (cv.width !== w) cv.width = w
    if (cv.height !== hh) cv.height = hh
    const g = cv.getContext('2d')!
    g.clearRect(0, 0, w, hh)
    // Из стора, а не из замыкания: цикл кадров держит draw первого рендера
    const light = useTheme.getState().theme === 'light'
    const top = PAD_T * dpr, bottom = hh - PAD_B * dpr
    const grad = g.createLinearGradient(0, bottom, 0, top)
    for (const [db, c] of STOPS) grad.addColorStop(dbToPos(db), c)
    // Деления ровно от низа до верха шкалы: шаг ~3 px подогнан так, что верхнее упирается в верх, нижнее — в низ
    const gap = dpr, n = Math.max(1, Math.round((bottom - top + gap) / (3 * dpr))), stride = (bottom - top + gap) / n
    const segs = Array.from({ length: n }, (_, k) => {
      const y1 = bottom - Math.round(k * stride)
      return [bottom - Math.round((k + 1) * stride - gap), y1] as const
    })
    const lit = Math.round(stride - gap)
    const { meters, clip } = state.current
    meters.forEach((m, i) => {
      const x = Math.round(i * (BAR_W + BAR_GAP) * dpr), bw = Math.round(BAR_W * dpr)
      // Неосвещённые деления — те же цвета, едва заметно: шкала видна и в тишине
      g.globalAlpha = light ? 0.28 : 0.13
      g.fillStyle = grad
      for (const [y0, y1] of segs) g.fillRect(x, y0, bw, y1 - y0)
      g.globalAlpha = 1
      const yl = bottom - dbToPos(m.level) * (bottom - top)
      for (const [y0, y1] of segs) if (y0 >= yl - 0.5) g.fillRect(x, y0, bw, y1 - y0)
      if (m.hold > FLOOR_DB) {
        const yh = Math.round(bottom - dbToPos(m.hold) * (bottom - top))
        g.fillRect(x, Math.max(top, yh - lit), bw, lit)
      }
      // Лампочка перегруза над каналом
      g.fillStyle = clip[i] ? '#ef4444' : light ? '#0000001a' : '#ffffff14'
      g.beginPath()
      g.roundRect(x, 7 * dpr, bw, 5 * dpr, 1.5 * dpr)
      g.fill()
    })
  }

  // Новое воспроизведение — новый замер: пик и лампочки сброшены
  useEffect(() => {
    if (!playing) return
    const s = state.current
    s.peak = -Infinity
    s.clip = [false, false]
    showPeak()
    setLive(true)
  }, [playing])

  useEffect(() => {
    if (!live) {
      draw()
      return
    }
    let raf = 0, last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const s = state.current
      const raw = playback.levels()
      let active = useEditor.getState().playing
      s.meters.forEach((m, i) => {
        const db = toDb(raw[i])
        m.level = Math.max(db, m.level - FALL_DB * dt)
        if (db >= m.hold) Object.assign(m, { hold: db, at: now })
        else if (now - m.at > HOLD_MS) m.hold -= FALL_DB * dt
        if (raw[i] > 1) s.clip[i] = true
        s.peak = Math.max(s.peak, db)
        if (m.level > FLOOR_DB || m.hold > FLOOR_DB) active = true
      })
      showPeak()
      draw()
      if (active) raf = requestAnimationFrame(tick)
      else setLive(false)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [live])

  // Перерисовать по новой высоте и в другой теме, даже когда тихо
  useEffect(() => draw(), [h, theme])

  const resetPeak = () => {
    const s = state.current
    s.peak = -Infinity
    s.clip = [false, false]
    showPeak()
    draw()
  }

  const setMaster = (v: number) => {
    if (v !== useEditor.getState().project.masterVolume) useEditor.getState().setProject({ masterVolume: v })
  }
  const trackRef = useRef<HTMLDivElement>(null)
  const posAt = (clientY: number) => {
    const r = trackRef.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (r.bottom - clientY) / r.height))
  }
  const drag = usePointerDrag({
    immediate: true,
    // Взял ручку — тянется от своего места, клик мимо ручки — регулятор встаёт туда
    start: (p) => {
      const onThumb = Math.abs(p.clientY - (trackRef.current!.getBoundingClientRect().bottom - posOfGain(master) * scaleH)) <= 7
      return { y0: p.clientY, pos0: onThumb ? posOfGain(master) : posAt(p.clientY) }
    },
    move: (p, d) => setMaster(gainAt(d.pos0 + (d.y0 - p.clientY) / scaleH)),
  })

  const masterDb = toDb(master)
  const marks = scaleMarks(scaleH)
  const barsLeft = EDGE + FADER_W + SCALE_W + 2
  return (
    <div data-audio-meters="" className={cx('flex shrink-0 flex-col overflow-hidden bg-panel select-none', tall ? 'rounded-t-md' : 'rounded-tl-md')} style={{ width: barsLeft + BAR_W * 2 + BAR_GAP + EDGE }}>
      {/* Полоса вровень с панелью кнопок таймлайна: слева — общая громкость, справа — наибольший пик за проигрывание */}
      <div className="flex shrink-0 items-center justify-between border-b border-line font-mono text-[10.5px] tabular-nums" style={{ height: TOOLBAR_H, paddingInline: EDGE - 2 }}>
        <span data-master-db={masterDb.toFixed(2)} className="px-0.5 text-muted" title="Общая громкость ролика: слышна в превью и попадает в экспорт">
          {formatDb(masterDb)}
        </span>
        <button ref={peakRef} type="button" data-meter-peak="" className="rounded px-0.5 text-dim transition-colors hover:text-fg"
          title="Самый громкий пик за проигрывание, дБ: выше 0 — перегруз, в файле будет хрип. Клик — сбросить" onClick={resetPeak}>
          −∞
        </button>
      </div>
      <div ref={boxRef} className="relative min-h-0 flex-1">
        {/* Регулятор общей громкости: тонкая линия, метка 0 дБ, ручка с риской посередине, без тени (просьба 2026-12-07):
            в тёмной теме светлая, в светлой — тёмная, иначе сливается с панелью */}
        <div className="group absolute inset-y-0 cursor-ns-resize touch-none" style={{ left: EDGE, width: FADER_W }} data-master-fader="" {...drag}
          onDoubleClick={() => setMaster(1)}
          title={`Общая громкость ролика: ${formatDb(masterDb)} дБ. Тяни вверх-вниз, двойной клик — 0 дБ. Слышна в превью и попадает в экспорт`}>
          <div ref={trackRef} className="absolute left-1/2 w-px -translate-x-1/2 bg-line-strong" style={{ top: PAD_T, bottom: PAD_B }} />
          <div className="absolute left-1/2 h-px w-[14px] -translate-x-1/2 bg-line-strong" style={{ top: Math.round(yOf(0)) }} />
          <div data-master-thumb="" className="pointer-events-none absolute left-1/2 flex h-[9px] w-[18px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[2.5px] bg-gradient-to-b from-[#e4e4ea] to-[#a9a9b5] transition-[filter] group-hover:brightness-110 light:from-[#5b5b67] light:to-[#33333c] light:group-hover:brightness-125"
            style={{ top: PAD_T + (1 - posOfGain(master)) * scaleH }}>
            <div className="h-px w-[12px] bg-black/55 light:bg-white/70" />
          </div>
        </div>
        {/* Деления шкалы — общие для регулятора и столбиков: подпись и короткая риска у столбиков */}
        <div className="pointer-events-none absolute inset-y-0" style={{ left: EDGE + FADER_W, width: SCALE_W }}>
          {marks.map((d) => (
            <span key={d} data-mark="" className={`absolute right-[6px] -translate-y-1/2 font-mono text-[9px] leading-none tabular-nums ${d === 0 ? 'text-muted' : 'text-dim'}`} style={{ top: yOf(d) }}>
              {d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '0'}
            </span>
          ))}
          {/* Риски — в пределах столбиков: крайние не выступают за верх и низ шкалы */}
          {marks.map((d) => (
            <span key={d} data-tick="" className="absolute right-0 h-px w-[3px] bg-line-strong" style={{ top: Math.max(PAD_T, Math.min(h - PAD_B - 1, Math.round(yOf(d) - 0.5))) }} />
          ))}
        </div>
        <canvas ref={canvasRef} data-meter-canvas="" onClick={resetPeak} title="Уровень на выходе: левый и правый канал. Лампочка сверху — был перегруз, клик — погасить"
          className="absolute top-0 h-full cursor-pointer" style={{ left: barsLeft, width: BAR_W * 2 + BAR_GAP }} />
      </div>
    </div>
  )
}
