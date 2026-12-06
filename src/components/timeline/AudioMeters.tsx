/// Колонка индикаторов уровня справа от дорожек, как в монтажках: два столбика (левый и правый канал) на выходе
/// и регулятор общей громкости ролика на той же шкале. Столбики идут от зелёного через жёлтый к красному,
/// выше 0 дБ — перегруз: загорается красная лампочка над каналом, держится до клика. Столбики рисуются на холсте
/// каждый кадр без перерисовки React, только пока есть что показывать.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEditor } from '../../store/editor'
import { playback } from '../../lib/playback'
import { dbToPos, FALL_DB, FLOOR_DB, formatDb, gainAt, HOLD_MS, posOfGain, scaleMarks, toDb, TOP_DB } from '../../lib/meters'
import { RULER_H } from './layout'
import { usePointerDrag } from '../ui/usePointerDrag'

/** Отступы шкалы сверху (там лампочки перегруза) и снизу, px */
const PAD_T = 14, PAD_B = 10
const BAR_W = 7, BAR_GAP = 3
/** Цвета по высоте шкалы: от спокойного зелёного к жёлтому около −9 дБ и к красному у нуля */
const STOPS: [number, string][] = [[FLOOR_DB, '#0f9f6e'], [-30, '#22c55e'], [-15, '#84cc16'], [-9, '#facc15'], [-3, '#fb923c'], [0, '#ef4444'], [TOP_DB, '#ef4444']]

type Meter = { level: number; hold: number; at: number }

export function AudioMeters() {
  const playing = useEditor((s) => s.playing)
  const master = useEditor((s) => s.project.masterVolume)
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const peakRef = useRef<HTMLButtonElement>(null)
  const [h, setH] = useState(0)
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
    const top = PAD_T * dpr, bottom = hh - PAD_B * dpr
    const grad = g.createLinearGradient(0, bottom, 0, top)
    for (const [db, c] of STOPS) grad.addColorStop(dbToPos(db), c)
    const seg = 3 * dpr, lit = 2 * dpr
    const { meters, clip } = state.current
    meters.forEach((m, i) => {
      const x = Math.round(i * (BAR_W + BAR_GAP) * dpr), bw = Math.round(BAR_W * dpr)
      // Неосвещённые деления — те же цвета, едва заметно: шкала видна и в тишине
      g.globalAlpha = 0.13
      g.fillStyle = grad
      for (let y = bottom - lit; y >= top - 0.5; y -= seg) g.fillRect(x, y, bw, lit)
      g.globalAlpha = 1
      const yl = bottom - dbToPos(m.level) * (bottom - top)
      for (let y = bottom - lit; y >= yl - 0.5; y -= seg) g.fillRect(x, y, bw, lit)
      if (m.hold > FLOOR_DB) {
        const yh = Math.round(bottom - dbToPos(m.hold) * (bottom - top))
        g.fillRect(x, Math.max(top, yh - lit), bw, lit)
      }
      // Лампочка перегруза над каналом
      g.fillStyle = clip[i] ? '#ef4444' : '#ffffff14'
      g.beginPath()
      g.roundRect(x, 2 * dpr, bw, 6 * dpr, 1.5 * dpr)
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

  // Перерисовать по новой высоте, даже когда тихо
  useEffect(() => draw(), [h])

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
  return (
    <div data-audio-meters="" className="flex w-[92px] shrink-0 flex-col border-l border-line bg-panel select-none">
      {/* Полоса вровень с линейкой дорожек: слева — общая громкость, справа — наибольший пик за проигрывание */}
      <div className="flex shrink-0 items-center justify-between border-b border-line px-2 font-mono text-[10.5px] tabular-nums" style={{ height: RULER_H }}>
        <span data-master-db={masterDb.toFixed(2)} className="text-muted" title="Общая громкость ролика: слышна в превью и попадает в экспорт">
          {formatDb(masterDb)}
        </span>
        <button ref={peakRef} type="button" data-meter-peak="" className="rounded px-0.5 text-dim transition-colors hover:text-fg"
          title="Самый громкий пик за проигрывание, дБ: выше 0 — перегруз, в файле будет хрип. Клик — сбросить" onClick={resetPeak}>
          −∞
        </button>
      </div>
      <div ref={boxRef} className="relative min-h-0 flex-1">
        {/* Регулятор общей громкости */}
        <div className="absolute inset-y-0 left-0 w-[30px] cursor-ns-resize touch-none" data-master-fader="" {...drag}
          onDoubleClick={() => setMaster(1)}
          title={`Общая громкость ролика: ${formatDb(masterDb)} дБ. Тяни вверх-вниз, двойной клик — 0 дБ. Слышна в превью и попадает в экспорт`}>
          <div ref={trackRef} className="absolute left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-line-strong" style={{ top: PAD_T, bottom: PAD_B }} />
          <div className="absolute left-1/2 h-px w-3 -translate-x-1/2 bg-dim" style={{ top: yOf(0) }} />
          <div data-master-thumb="" className="pointer-events-none absolute left-1/2 flex h-[11px] w-[22px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[3px] bg-[#cfcfd8] shadow-[0_1px_3px_rgba(0,0,0,.6)]"
            style={{ top: PAD_T + (1 - posOfGain(master)) * scaleH }}>
            <div className="h-px w-full bg-black/45" />
          </div>
        </div>
        {/* Деления шкалы — общие для регулятора и столбиков */}
        <div className="pointer-events-none absolute inset-y-0 left-[30px] w-[30px]">
          {marks.map((d) => (
            <span key={d} className="absolute right-1 -translate-y-1/2 font-mono text-[9px] leading-none text-dim tabular-nums" style={{ top: yOf(d) }}>
              {d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '0'}
            </span>
          ))}
        </div>
        <canvas ref={canvasRef} data-meter-canvas="" onClick={resetPeak} title="Уровень на выходе: левый и правый канал. Лампочка сверху — был перегруз, клик — погасить"
          className="absolute top-0 left-[62px] h-full cursor-pointer" style={{ width: BAR_W * 2 + BAR_GAP }} />
      </div>
    </div>
  )
}
