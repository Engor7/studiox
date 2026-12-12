/// Анимация карусели по времени клипа. Можно посмотреть каждую часть на своих слоях.
import { useEffect, useState } from 'react'
import { TbChevronLeft, TbChevronRight, TbPlayerPlay, TbPlayerStop } from '../ui/icons'
import { playback } from '../../lib/playback'
import { carouselRows } from '../../lib/carousel/place'
import { carouselTiming, fittedSteps } from '../../lib/carousel/motion'
import { CAR_EDGES, CAR_ORDERS, CAR_STARTS, CAR_SWIPES, CLOSED_FORMS, edgeOrder } from '../../lib/carousel/defs'
import { batchHistory } from '../../lib/history'
import { useEditor } from '../../store/editor'
import { numAt } from '../../lib/anim'
import { animFrames } from '../../lib/enterExit'
import { EASE_FAMILIES, EASE_SIDES, EASY_EASE, FAMILY_TITLE, LINEAR, easeName, familyEase, sameEase } from '../../lib/ease'
import { writeProp } from '../../lib/keys'
import { patchCarousel, setCarouselMotion } from '../../lib/carousel/actions'
import type { Carousel, CarouselSwipe, Ease, GroupClip } from '../../lib/types'
import { Button, Disclosure, FieldRow, Segmented, Select, cx, SEG, SEG_ON, SEG_OFF } from '../ui/controls'
import { CurveSvg } from './EaseLibrary'
import { PropLine } from './PropControls'

const BASIC: { name: string; ease: Ease }[] = [
  { name: 'Ровно', ease: LINEAR }, { name: 'Мягко', ease: EASY_EASE }, { name: 'Резко', ease: { kind: 'fn', fn: 'outExpo' } },
]
const MODES: { value: Carousel['motion']; label: string; title: string }[] = [
  { value: 'still', label: 'Без смены', title: 'Только позиция карточек' }, { value: 'drive', label: 'Поток', title: 'Едет ровно с заданной скоростью' },
  { value: 'steps', label: 'Шаги', title: 'Стоит, переезжает на карточку, снова стоит' }, { value: 'keys', label: 'Ключи', title: 'Позиция по ключам на таймлайне' },
]
function StepEase({ clip }: { clip: GroupClip }) {
  const presets = useEditor(s => s.easePresets), ease = clip.carousel!.stepEase ?? EASY_EASE
  const button = (e: Ease, label: string, id: string) => <button type="button" key={id} data-carousel-ease={id} title={label} aria-label={label} aria-pressed={sameEase(ease, e)}
    className={cx('min-w-0 bg-field p-1 ring-1', sameEase(ease, e) ? 'text-accent ring-accent/70' : 'text-muted ring-line hover:text-fg')}
    onClick={() => patchCarousel(clip.id, { stepEase: e })}>
    <CurveSvg ease={e} h={23} /><span className="block truncate text-[9px]">{label}</span>
  </button>
  return <div data-carousel-curves="" className="py-1">
    <div className="mb-1 text-[11px] text-muted">Плавность</div>
    <div className="grid grid-cols-3 gap-1">{BASIC.map((b, i) => button(b.ease, b.name, String(i)))}</div>
    <Disclosure title="Все плавности" defaultOpen={false}>
      <div className="grid grid-cols-3 gap-1">{EASE_FAMILIES.flatMap(f => EASE_SIDES.map(s => button(familyEase(f, s.side), `${FAMILY_TITLE[f]} · ${s.label}`, `${s.side}${f}`)))}</div>
      {presets.length > 0 && <div className="mt-1 grid grid-cols-3 gap-1">{presets.map(p => button(p.ease, p.name, p.id))}</div>}
      <span className="text-[10px] text-muted">{easeName(ease)}</span>
    </Disclosure>
  </div>
}

const PHASES = { enter: 'Появление', show: 'Показ', exit: 'Уход' }
type Phase = keyof typeof PHASES
const seconds = (value: number) => `${Number(value.toFixed(2)).toLocaleString('ru-RU')} с`

function Preview({ clip, phase }: { clip: GroupClip; phase: Phase }) {
  const fps = useEditor(s => s.project.fps), playing = useEditor(s => s.playing)
  const [active, setActive] = useState(false)
  const c = carouselTiming(clip, fps)
  const from = Math.max(clip.start, c.origin + (phase === 'enter' ? 0 : phase === 'show' ? c.enter : c.end - c.exit))
  const to = Math.min(clip.start + clip.duration - 1 / fps, c.origin + (phase === 'enter' ? c.enter : phase === 'show' ? c.end - c.exit : c.end))
  useEffect(() => {
    if (!active) return
    const start = performance.now(), cursor = useEditor.getState().time
    let raf = 0
    const tick = (now: number) => {
      const elapsed = (now - start) / 1000, s = useEditor.getState()
      if (s.playing || s.time !== cursor || elapsed > to - from + 0.3 || (s.carouselPreview && s.carouselPreview.preset !== 'phase')) {
        setActive(false)
        return
      }
      const time = Math.min(to, from + elapsed)
      playback.preview(time)
      useEditor.setState({ carouselPreview: { group: clip, preset: 'phase', time } })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      const s = useEditor.getState()
      if (s.carouselPreview?.preset === 'phase') {
        useEditor.setState({ carouselPreview: null })
        if (!s.playing) playback.preview(s.time)
      }
    }
  }, [active, clip, from, to])
  const title = active ? 'Остановить просмотр' : `Посмотреть «${PHASES[phase]}» на холсте`
  return <button type="button" data-carousel-play={phase} disabled={to <= from || playing} title={title} aria-label={title} aria-pressed={active}
    className={cx('flex h-6 w-6 items-center justify-center bg-field enabled:hover:text-fg disabled:opacity-30', active ? 'text-accent' : 'text-muted')}
    onClick={() => setActive(!active)}>{active ? <TbPlayerStop size={14} /> : <TbPlayerPlay size={14} />}</button>
}

export function CarouselMotion({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const [phase, setPhase] = useState<Phase>('show')
  const fps = useEditor(s => s.project.fps), timing = carouselTiming(clip, fps)
  // После разреза на вкладках остаются только секунды выбранной части.
  const inside = (t: number) => Math.min(clip.duration, Math.max(0, timing.origin + t - clip.start))
  const enter = inside(timing.enter), end = inside(timing.end - timing.exit + 1 / fps)
  const lengths = { enter, show: end - enter, exit: clip.duration - end }
  return <fieldset disabled={locked} data-carousel-motion="" className="space-y-2 border-t border-line pt-2">
    <div className="flex items-center justify-between text-[12px] font-medium text-muted">
      Анимация
      <Preview key={phase} clip={clip} phase={phase} />
    </div>
    <div className={cx('grid grid-cols-3 gap-0.5', SEG)}>
      {(Object.keys(PHASES) as Phase[]).map(id => <button key={id} type="button" data-carousel-phase={id}
        aria-pressed={phase === id} onClick={() => setPhase(id)}
        className={cx('py-1 text-[11px] font-medium', phase === id ? SEG_ON : SEG_OFF)}>
        {PHASES[id]}
        <span className="block text-[10px] font-normal opacity-75 tabular-nums">{lengths[id] > 1e-6 ? seconds(lengths[id]) : id === 'show' ? '0 с' : 'Нет'}</span>
      </button>)}
    </div>
    {phase === 'show' ? <Show clip={clip} /> : <Edge key={phase} clip={clip} edge={phase} />}
    {lengths.show <= 1 / fps + 1e-6 && <div data-carousel-short="" className="text-[11px] text-muted">Для смены карточек сократите появление или уход.</div>}
  </fieldset>
}

function Show({ clip }: { clip: GroupClip }) {
  const car = clip.carousel!, time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const rows = carouselRows(useEditor(s => s.clips), clip), count = rows.length
  const drive = car.motion === 'drive', step = car.motion === 'steps', fit = step && car.fitSteps && car.form !== 'sphere'
  const directionPath = drive ? 'car.speed' : 'car.direction', direction = numAt(clip, directionPath, time, fps, 1)
  const line = (path: string) => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />
  const base = numAt(clip, 'car.pos', time, fps)
  const numbered = car.form === 'stack' || CLOSED_FORMS.includes(car.form) || car.loop || fit
  const index = count ? ((Math.round(base) % count) + count) % count : 0
  const timing = carouselTiming(clip, fps), start = timing.origin + timing.enter
  const firstStep = Math.max(0, numAt(clip, 'car.stand', start, fps)) + Math.max(1 / fps, numAt(clip, 'car.travel', start, fps))
  const rhythm = fit ? fittedSteps(clip, fps, count) : null
  return <div data-carousel-block="Движение">
    <div role="radiogroup" aria-label="Движение" className={cx('mb-1.5 grid grid-cols-4 gap-0.5', SEG)}>
      {MODES.map(m => <button key={m.value} type="button" role="radio" data-carousel-mode={m.value} aria-checked={car.motion === m.value} title={m.title}
        className={cx('py-1 text-[11px] transition-colors', car.motion === m.value ? SEG_ON : SEG_OFF)}
        onClick={() => setCarouselMotion(clip.id, m.value)}>{m.label}</button>)}
    </div>
    {count > 1 && car.form !== 'sphere' && <FieldRow label={!numbered ? 'Сдвиг' : drive || step ? 'Начать с' : 'Карточка'}>
      <Button data-carousel-prev="" title="Предыдущая карточка" className="!p-1" onClick={() => writeProp(clip.id, 'car.pos', Math.round(base) - 1)}><TbChevronLeft size={14} /></Button>
      {numbered ? <Select className="w-[110px]" aria-label="Карточка" data-carousel-card="" value={index} onChange={e => writeProp(clip.id, 'car.pos', Number(e.target.value))}>
        {rows.map((r, i) => <option key={r.id} value={i}>{i + 1} · {r.clips.find(c => c.parent === clip.id)?.name}</option>)}
      </Select> : <span className="w-16 text-center text-[11px] tabular-nums">{base > 0 ? '+' : ''}{Number(base.toFixed(2))}</span>}
      <Button data-carousel-next="" title="Следующая карточка" className="!p-1" onClick={() => writeProp(clip.id, 'car.pos', Math.round(base) + 1)}><TbChevronRight size={14} /></Button>
    </FieldRow>}
    {!drive && !step && line('car.pos')}
    {step && car.form !== 'sphere' && <FieldRow label="Темп">
      <span data-carousel-pace=""><Segmented size="xs" value={fit ? 'fit' : 'manual'}
        options={[{ value: 'manual', label: 'Вручную' }, { value: 'fit', label: 'Все за клип', title: 'Поровну распределить показ всех карточек между появлением и уходом' }]}
        onChange={v => patchCarousel(clip.id, { fitSteps: v === 'fit' })} /></span>
    </FieldRow>}
    {drive && line('car.speed')}
    {step && !fit && <>
      {line('car.stand')}{line('car.travel')}
      {timing.exit > 0 && timing.show > 0 && firstStep > timing.show + 1e-9 &&
        <div className="py-1 text-[11px] text-muted">До ухода не успевает пройти первая смена. Сократите паузу или смену.</div>}
    </>}
    {rhythm && <div data-carousel-rhythm="" className="py-1 text-right text-[11px] text-muted tabular-nums">
      {rhythm.hold * fps >= 1 ? `Пауза ${seconds(rhythm.hold)} · Смена ${seconds(rhythm.travel)}`
        : timing.show * fps < count - 1 ? 'Для каждой карточки нужен хотя бы один кадр.' : 'Смена без перехода по кадрам'}
    </div>}
    {(drive || step) && <FieldRow label="Направление">
      <span data-carousel-direction=""><Segmented size="xs" value={direction < 0 ? 'back' : 'forward'}
        options={[{ value: 'back', label: '← Назад' }, { value: 'forward', label: 'Вперёд →' }]}
        onChange={v => writeProp(clip.id, directionPath, (v === 'back' ? -1 : 1) * (Math.abs(direction) || 1))} /></span>
    </FieldRow>}
    {car.form === 'stack' && car.motion !== 'still' && <FieldRow label="Листать"><Select data-carousel-swipe="" value={car.swipe ?? 'side'}
      onChange={e => patchCarousel(clip.id, { swipe: e.target.value as CarouselSwipe })}>
      {Object.entries(CAR_SWIPES).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </Select></FieldRow>}
    {step && <StepEase clip={clip} />}
    {drive && <>{line('car.accel')}{line('car.brake')}</>}
    {(drive || step) && <Disclosure title="Точная настройка" defaultOpen={false}>
      {line('car.pos')}
      {step && <>{line('car.bounce')}{fit ? line('car.travel') : line('car.step')}</>}
    </Disclosure>}
  </div>
}

const EXIT_NAMES: Record<string, string> = { fade: 'Затухание', depth: 'В глубину', spin: 'Закручивание', assemble: 'Разлёт' }

function Edge({ clip, edge }: { clip: GroupClip; edge: 'enter' | 'exit' }) {
  const car = clip.carousel!, time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const kind = car[edge] ?? 'none', order = edge === 'enter' ? 'enterOrder' : 'exitOrder'
  const path = edge === 'enter' ? 'car.stagger' : 'car.outStagger'
  const stagger = numAt(clip, path, time, fps, 0.5)
  const closed = CLOSED_FORMS.includes(car.form), orbit = closed && kind === 'orbit'
  const sequence = edgeOrder(car, edge)
  const start = edge === 'enter' ? 'enterStart' : 'exitStart'
  const trace = kind === 'trace', queued = trace || orbit || stagger > 0
  const traceName = car.form === 'helix' ? 'По спирали' : car.form === 'line' ? 'По линии' : 'По пути'
  const change = (value: string) => batchHistory(() => {
    patchCarousel(clip.id, { [edge]: value })
    if (value === 'orbit' && stagger === 0) writeProp(clip.id, path, 0.7)
  })
  const folder = animFrames(clip, fps)[edge === 'enter' ? 0 : 1] / fps
  return <div data-carousel-edge={edge}>
    {folder > 0 && <div data-carousel-folder-edge="" className="mb-1 text-[11px] text-muted">
      {edge === 'enter' ? 'Появление' : 'Исчезновение'} папки длится {seconds(folder)}. Меняется во вкладке «Анимации».
    </div>}
    <FieldRow label="Эффект"><Select data-carousel-effect={edge} className="w-[136px]" value={kind} onChange={e => change(e.target.value)}>
      {Object.entries(CAR_EDGES).map(([v, label]) => v === 'orbit' && !closed
        ? kind === v && <option key={v} value={v}>Раскрытие</option>
        : <option key={v} value={v}>{v === 'trace' ? traceName : edge === 'exit' ? EXIT_NAMES[v] ?? label : label}</option>)}
    </Select></FieldRow>
    {kind !== 'none' && <>
      <PropLine clipId={clip.id} path={edge === 'enter' ? 'car.inDur' : 'car.outDur'} variant="inspector" />
      <PropLine clipId={clip.id} path={edge === 'enter' ? 'car.inAmount' : 'car.outAmount'} variant="inspector" />
      {orbit ? <FieldRow label="Обход"><span data-carousel-orbit={edge}><Segmented size="xs" value={sequence}
        options={[{ value: 'cw', label: '↻ По часовой' }, { value: 'ccw', label: '↺ Против' }]}
        onChange={v => patchCarousel(clip.id, { [order]: v })} /></span></FieldRow>
      : !trace && <FieldRow label="Карточки"><span data-carousel-order={edge}><Segmented size="xs" value={stagger > 0 ? 'one' : 'all'}
        onChange={v => { if ((v === 'one') !== (stagger > 0)) writeProp(clip.id, path, v === 'one' ? 0.6 : 0) }}
        options={[{ value: 'all', label: 'Все сразу' }, { value: 'one', label: 'По очереди' }]} /></span></FieldRow>}
      {queued && !orbit &&
        <FieldRow label="Порядок"><Select className="w-[168px]" data-carousel-sequence={edge} value={sequence} onChange={e => patchCarousel(clip.id, { [order]: e.target.value })}>
          {Object.entries(CAR_ORDERS).map(([v, label]) => (closed || v !== 'cw' && v !== 'ccw') && <option key={v} value={v}>{v === 'main' && edge === 'exit' ? 'К главной' : label}</option>)}
        </Select></FieldRow>
      }
      {queued && (sequence === 'cw' || sequence === 'ccw') &&
        <FieldRow label="Начать"><Select className="w-[136px]" data-carousel-start={edge} value={car[start] ?? 'main'} onChange={e => patchCarousel(clip.id, { [start]: e.target.value })}>
          {Object.entries(CAR_STARTS).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </Select></FieldRow>
      }
      {queued && <PropLine clipId={clip.id} path={path} variant="inspector" />}
    </>}
  </div>
}
