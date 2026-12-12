/// Панель цвета поверх таймлайна. Все правки пишутся в обычные свойства эффекта.
import { memo, useEffect, useRef, useState, type PointerEvent } from 'react'
import { colorAt, numAt } from '../../lib/anim'
import { hsvToRgb, rgbToHsv } from '../../lib/color'
import { setFxPreview } from '../../lib/effects'
import { autoGrade, gradeSample } from '../../lib/grade'
import { batchHistory } from '../../lib/history'
import { formatTime } from '../../lib/media'
import { playback } from '../../lib/playback'
import { LOOKS } from '../../lib/looks'
import { fxPath } from '../../lib/props'
import { writeSelectedProp } from '../../lib/selectionActions'
import { effectiveLocked, effectiveWindow } from '../../lib/tree'
import type { Clip, Color } from '../../lib/types'
import { useEditor } from '../../store/editor'
import { NumberField } from '../ui/NumberField'
import { TbChevronLeft, TbEye, TbRefresh, TbSparkles } from '../ui/icons'
import './grade.css'

const groups = ['Все', ...new Set(LOOKS.map(l => l.group))]
const zones = [['Shadows', 'Тени', 'shadows'], ['Mids', 'Средние', 'mids'], ['Highs', 'Света', 'highlights']]
const close = () => useEditor.setState({ gradeEdit: null })

const Tile = memo(function Tile({ sample, index }: { sample: ImageData; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    const out = new ImageData(sample.width, sample.height)
    const fn = LOOKS[index].fn
    const src = sample.data
    for (let i = 0; i < src.length; i += 4) {
      const c = fn([src[i] / 255, src[i + 1] / 255, src[i + 2] / 255])
      for (let k = 0; k < 3; k++) out.data[i + k] = c[k] * 255
      out.data[i + 3] = src[i + 3]
    }
    ctx.putImageData(out, 0, 0)
  }, [sample, index])
  return <canvas ref={ref} width={sample.width} height={sample.height} className="h-full w-full object-cover" />
})

function Wheel({ zone, color, amount, change }: {
  zone: string; color: Color; amount: number; change: (color: Color, amount: number) => void
}) {
  const angle = rgbToHsv(color)[0] * Math.PI / 180
  // Квадратичная шкала даёт больше места для лёгкого тонирования.
  const radius = 50 * Math.sqrt(Math.min(1, Math.max(0, amount)))
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - r.left) * 2 / r.width - 1
    const y = (e.clientY - r.top) * 2 / r.height - 1
    const strength = Math.min(1, x * x + y * y)
    change(hsvToRgb([Math.atan2(x, -y) * 180 / Math.PI, .68, 1]), strength < .001 ? 0 : strength)
  }
  return (
    <div className="grade-spectrum grade-wheel" data-wheel={zone} title="По кругу — оттенок, от центра — сила. Двойной клик — убрать тонирование"
      onPointerDown={e => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        move(e)
      }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e) }}
      onDoubleClick={() => change(color, 0)}>
      <span style={{ left: 50 + radius * Math.sin(angle) + '%', top: 50 - radius * Math.cos(angle) + '%' }} />
    </div>
  )
}

export function GradePanel({ clip, id }: { clip: Clip; id: string }) {
  const time = useEditor(s => s.time)
  const fps = useEditor(s => s.project.fps)
  const playing = useEditor(s => s.playing)
  const clips = useEditor(s => s.clips)
  const [start, end] = effectiveWindow(clips, clip)
  const locked = effectiveLocked(clips, clip)
  const [sample, setSample] = useState<ImageData | null>(null)
  const [group, setGroup] = useState('Все')
  const [notice, setNotice] = useState('')
  const path = (key: string) => fxPath('colorCorrect', id, key)
  const read = (key: string) => numAt(clip, path(key), time, fps)
  const write = (key: string, value: number | Color) => writeSelectedProp(clip.id, path(key), value)
  const look = Math.round(read('look'))
  const enabled = clip.fxOn && clip.effects.find(e => e.id === id)?.enabled

  useEffect(() => {
    if (playing) return
    let stop: (() => void) | undefined
    const refresh = () => {
      const c = useEditor.getState().clips.find(c => c.id === clip.id)
      if (!c) return
      const next = gradeSample(c, id)
      setSample(next)
      if (next) stop?.()
      else if (!stop && c.kind === 'video') stop = playback.onFrame(refresh)
    }
    const timer = setTimeout(refresh, 100)
    return () => { clearTimeout(timer); stop?.() }
  }, [time, playing, clip.id, id])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => () => setFxPreview(null), [])

  const auto = (white: boolean) => {
    const result = autoGrade(clip, id, white)
    setNotice(result ? white ? 'Баланс белого настроен' : 'Цвет настроен' : white ? 'Нет нейтрального участка' : 'Перейдите на кадр слоя')
  }
  const slider = (key: string, label: string) => {
    const value = read(key)
    const stops = key === 'exposure', strength = key === 'lookAmount' || key.startsWith('tint') && key !== 'tint'
    const max = stops ? 4 : 1, min = strength ? 0 : -max
    const update = (v: number) => write(key, v)
    return (
      <div className="grade-slider" data-grade-slider={key}>
        <span title="Двойной клик — сбросить" onDoubleClick={() => update(key === 'lookAmount' ? 1 : 0)}>{label}</span>
        <input aria-label={label} type="range" min={min} max={max} step={.001} value={value}
          onChange={e => update(e.target.valueAsNumber)} />
        <NumberField value={value} min={min} max={max} step={stops ? .01 : .005} mul={stops ? 1 : 100}
          unit={stops ? '' : '%'} digits={stops ? 2 : 1} onChange={update} />
      </div>
    )
  }
  return (
    <section data-grade-panel="" className="absolute inset-0 z-20 flex flex-col border-t border-line bg-panel text-[11px] text-soft select-none">
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-line px-3">
        <button data-grade-close="" onClick={close}><TbChevronLeft size={14} />Таймлайн</button>
        <strong className="text-xs text-fg">Цветокоррекция</strong>
        <span className="truncate text-muted">{clip.name}</span>
        <div className="ml-auto flex items-center gap-3 tabular-nums text-muted">
          {formatTime(time, fps)}
          <input type="range" className="w-[15vw] cursor-ew-resize accent-accent" aria-label="Кадр слоя" data-grade-time=""
            min={Math.ceil(start * fps - .0001)} max={Math.ceil(end * fps - .0001) - 1} value={Math.floor(time * fps)}
            onPointerDown={() => playback.pause()} onChange={e => playback.seek(e.target.valueAsNumber / fps + .0001)} />
        </div>
        <span className="truncate text-num">{locked ? 'Слой заблокирован' : !enabled ? 'Эффект выключен' : notice}</span>
        <button data-grade-before="" title="Удерживайте, чтобы увидеть кадр без этой коррекции"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setFxPreview({ clipId: clip.id, values: {}, patch: { effects: clip.effects.filter(e => e.id !== id) } })
          }} onLostPointerCapture={() => setFxPreview(null)}><TbEye size={14} />До</button>
        <button data-grade-auto="" className="primary" disabled={locked || playing} onClick={() => auto(false)}
          title="Настроить свет, контраст, сочность и баланс белого по текущему кадру слоя"><TbSparkles size={14} />Умная коррекция</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="grade-body" inert={locked}>
          <div className="flex min-h-0 flex-col gap-2 border-r border-line">
            <div className="flex items-center gap-2">
              <strong className="text-fg">LUT</strong>
              <span className="truncate text-num">{LOOKS[look - 1]?.label ?? 'Без LUT'}</span>
              <select aria-label="Группа LUT" className="ml-auto bg-raised px-2 py-1" value={group} onChange={e => setGroup(e.target.value)}>
                {groups.map(g => <option key={g}>{g}</option>)}
              </select>
              <button data-grade-clear="" onClick={() => write('look', 0)} title="Убрать LUT"><TbRefresh size={13} /></button>
            </div>
            <div key={group} className="grade-tiles">
              {LOOKS.map((l, i) => (group === 'Все' || group === l.group) && (
                <button key={i} data-grade-look={i + 1} aria-pressed={look === i + 1}
                  onPointerEnter={() => setFxPreview({ clipId: clip.id, values: { [path('look')]: i + 1 } })}
                  onPointerLeave={() => setFxPreview(null)}
                  onClick={() => { setFxPreview(null); write('look', i + 1) }} title={l.label}>
                  {sample && <Tile sample={sample} index={i} />}
                  <span>{l.label}</span>
                </button>
              ))}
            </div>
            {slider('lookAmount', 'Сила LUT')}
          </div>
          <div className="grid grid-cols-3 items-center gap-5">
            {zones.map(([zone, title, tone]) => (
              <div key={zone} className="flex min-w-0 flex-col gap-1">
                <strong className="text-center text-xs text-fg">{title}</strong>
                <Wheel zone={zone} color={colorAt(clip, path('color' + zone), time, fps)} amount={read('tint' + zone)}
                  change={(color, amount) => batchHistory(() => {
                    if (amount) write('color' + zone, color)
                    write('tint' + zone, amount)
                  })} />
                {slider('tint' + zone, 'Цвет')}
                {slider(tone, 'Свет')}
              </div>
            ))}
          </div>
          <div className="flex flex-col justify-evenly border-l border-line">
            <div className="flex items-center justify-between">
              <strong className="text-fg">Баланс белого</strong>
              <button data-grade-white="" disabled={playing} onClick={() => auto(true)} title="По нейтральным участкам кадра">Авто</button>
            </div>
            {slider('temperature', 'Температура')}
            {slider('tint', 'Оттенок')}
            <div className="my-1 border-t border-line" />
            {slider('exposure', 'Экспозиция')}
            {slider('contrast', 'Контраст')}
            {slider('blacks', 'Чёрные')}
            {slider('whites', 'Белые')}
            {slider('saturation', 'Насыщенность')}
            {slider('vibrance', 'Сочность')}
          </div>
        </div>
      </div>
    </section>
  )
}
