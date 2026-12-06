/// Счётчик — карточка в «Эффектах» текстового слоя: текст с числом, «От — До», счёт, одна кнопка анимации и только её настройки. Внутри это свойство текста: шрифт и оформление остаются в карточке «Текст».
import { useEditor } from '../../store/editor'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { TbArrowBackUp, TbChevronRight, TbEye, TbEyeOff, TbTrash } from '../ui/icons'
import { COUNTER_EASE, counterRange, formatCounter } from '../../lib/counter'
import { applyCounterLook, enableCounter, resetCounterLook, setCounterEnabled, setCounterRange, setCounterSettings, setCounterText, setCounterTimer } from '../../lib/counterActions'
import { counterLook, currentLook, lookGroup, type CounterLookId } from '../../lib/counterLooks'
import { CounterLooks } from './CounterLooks'
import { EASE_FAMILIES, EASE_SIDES, easeName, familyEase, LINEAR, sameEase } from '../../lib/ease'
import type { CounterSettings, Ease, TextClip } from '../../lib/types'
import { NumberField, PropLine } from '../props/PropControls'
import { Button, cx, Disclosure, FieldRow, Segmented, Select, Toggle } from '../ui/controls'

const BASIC: { label: string; ease: Ease }[] = [
  { label: 'Мягко', ease: COUNTER_EASE }, { label: 'Ровно', ease: LINEAR },
  { label: 'С перелётом', ease: { kind: 'fn', fn: 'outBack' } }, { label: 'Пружина', ease: { kind: 'fn', fn: 'outElastic' } },
]
const CURVES: Ease[] = [...BASIC.map(p => p.ease), ...EASE_FAMILIES.flatMap(f => EASE_SIDES.map(s => familyEase(f, s.side))).filter(e => !BASIC.some(p => sameEase(p.ease, e)))]

/** Тот же стиль смены цифр в другом счёте; у барабана, колеса и слота пары нет — берётся поток. */
function switchRun(clip: TextClip, run: 'count' | 'change') {
  const look = currentLook(clip)
  if (look.group === run) return
  const twin = COUNTER_LOOKS_BY_MODE[run][clip.counter!.mode] ?? (run === 'count' ? 'tick' : 'flow')
  applyCounterLook(clip.id, counterLook(twin).id)
}
const COUNTER_LOOKS_BY_MODE: Record<'count' | 'change', Partial<Record<CounterSettings['mode'], CounterLookId>>> = {
  count: { flow: 'tick', slide: 'tick', cube: 'count-cube', flip: 'count-flip', blur: 'count-blur', pop: 'count-pop', scramble: 'count-scramble' },
  change: { flow: 'flow', cube: 'cube', flip: 'flip', blur: 'blur', pop: 'pop', scramble: 'scramble' },
}

/** Пока поле в фокусе, показывается набранное как есть: иначе нельзя стереть число и набрать новое. */
function CounterText({ clip, s }: { clip: TextClip; s: CounterSettings }) {
  const fps = useEditor(st => st.project.fps) || 30
  const [draft, setDraft] = useState<string | null>(null)
  const shown = formatCounter(counterRange(clip, fps).to, s)
  return <textarea data-counter-text aria-label="Текст счётчика" rows={1} value={draft ?? shown} placeholder="1 000 подписчиков"
    onFocus={() => setDraft(shown)} onBlur={() => setDraft(null)}
    onChange={e => { setDraft(e.target.value); setCounterText(clip.id, e.target.value.replace(/\n/g, ' ')) }}
    title="Число в тексте — то, до которого считает счётчик; слова вокруг остаются"
    className="w-full resize-none rounded-lg bg-bg px-2.5 py-2 text-[14px] ring-1 ring-line outline-none focus:ring-accent/60"
    style={{ fontFamily: `"${clip.fontFamily}"`, fontWeight: clip.fontWeight, fontStyle: clip.italic ? 'italic' : 'normal' }} />
}

function LookSettings({ clip, s }: { clip: TextClip; s: CounterSettings }) {
  const set = (patch: Partial<CounterSettings>) => setCounterSettings(clip.id, patch)
  const line = (path: string, label?: string) => <PropLine clipId={clip.id} path={path} variant="inspector" label={label} />
  const direction = <FieldRow label="Направление"><Select data-counter-direction aria-label="Направление цифр" className="w-[140px]" value={s.direction} onChange={e => set({ direction: e.target.value as CounterSettings['direction'] })}><option value="auto">Авто</option><option value="up">Вверх</option><option value="down">Вниз</option></Select></FieldRow>
  const face = <>
    <Toggle row label="Плашка" checked={s.cubeFace} onChange={cubeFace => set({ cubeFace })} />
    {s.cubeFace && <>{line('countFaceColor')}{line('countFaceRadius')}</>}
  </>
  if (s.counting) {
    // Отсчёт со сменами: время одной смены и характер; «Волна» здесь не нужна — цифры меняются своим ходом.
    const tick = <>{line('countTick')}{(s.mode === 'flow' || s.mode === 'cube') && line('countBounce')}</>
    const rest: Partial<Record<CounterSettings['mode'], ReactNode>> = {
      flow: <>{direction}{line('countBlur')}{line('countFade')}</>,
      cube: <>{direction}{line('countPerspective')}{line('countBlur')}{face}</>,
      flip: <>{line('countPerspective')}{face}</>,
      blur: line('countBlur', 'Размытие'),
    }
    return <div data-counter-look-settings={`count-${s.mode}`} className="space-y-0.5">{tick}{rest[s.mode]}</div>
  }
  const body: Record<CounterSettings['mode'], ReactNode> = {
    plain: null,
    drum: <>{line('countBlur')}{line('countFade')}</>,
    wheel: <>{line('countNeighbors')}{line('countDepth')}{line('countBlur')}{s.wheelAll && <Toggle row label="Остановка по очереди" checked={s.wheelStagger} onChange={wheelStagger => set({ wheelStagger })} />}</>,
    flow: <>{direction}{line('countStagger')}{line('countBlur')}{line('countFade')}</>,
    slide: <>{direction}{line('countStagger')}{line('countBlur')}{line('countFade')}</>,
    cube: <>{direction}{line('countPerspective')}{line('countStagger')}{line('countBlur')}{face}</>,
    flip: <>{direction}{line('countPerspective')}{line('countStagger')}{face}</>,
    blur: <>{direction}{line('countBlur', 'Размытие')}{line('countStagger')}</>,
    pop: line('countStagger'),
    scramble: line('countStagger'),
  }
  return body[s.mode] ? <div data-counter-look-settings={s.mode} className="space-y-0.5">{body[s.mode]}</div> : null
}

const Tool = ({ title, onClick, children, data }: { title: string; onClick: () => void; children: ReactNode; data?: string }) =>
  <button type="button" title={title} {...(data ? { [data]: '' } : {})} onMouseDown={e => e.preventDefault()} onClick={onClick} className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[4px] text-dim transition-colors hover:bg-hover hover:text-fg">{children}</button>

/** Счётчик в стеке эффектов текста: та же шапка, что у эффекта, — свернуть, глаз, сброс, удалить. Стоит первым: меняет сами буквы до остальных эффектов. */
export function CounterCard({ clip }: { clip: TextClip }) {
  const [open, setOpen] = useState(true), on = clip.counter!.enabled !== false
  return <div data-effect-counter className={cx('rounded-lg bg-raised/60 ring-1 ring-line', !on && 'opacity-60')}>
    <div className="flex h-[30px] items-center gap-0.5 pr-1 pl-2">
      <button type="button" title={open ? 'Свернуть параметры' : 'Показать параметры'} onMouseDown={e => e.preventDefault()} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1 text-left text-[12px] font-medium select-none">
        <TbChevronRight size={12} className={cx('shrink-0 text-dim transition-transform duration-100', open && 'rotate-90')} />
        <span className="truncate">Счётчик</span>
      </button>
      <Tool title={on ? 'Выключить счётчик: слой покажет обычный текст' : 'Включить счётчик'} data="data-counter-enabled" onClick={() => setCounterEnabled(clip.id, !on)}>{on ? <TbEye size={13} /> : <TbEyeOff size={13} />}</Tool>
      <Tool title="Сбросить анимацию счётчика" data="data-counter-reset" onClick={() => resetCounterLook(clip.id)}><TbArrowBackUp size={12} /></Tool>
      <Tool title="Удалить счётчик: останется текст с конечным числом" data="data-counter-remove" onClick={() => enableCounter(clip.id, false)}><TbTrash size={13} /></Tool>
    </div>
    {open && <div className="pr-2 pb-2 pl-4"><CounterFields clip={clip} /></div>}
  </div>
}

function CounterFields({ clip }: { clip: TextClip }) {
  const [looks, showLooks] = useState(false), anchor = useRef<HTMLButtonElement>(null), closeLooks = useCallback(() => showLooks(false), [])
  const fps = useEditor(s => s.project.fps) || 30, saved = useEditor(s => s.easePresets)
  const s = clip.counter, r = counterRange(clip, fps), curves = [...CURVES, ...saved.map(p => p.ease)]
  const curve = curves.findIndex(e => sameEase(e, r.ease))
  const set = (patch: Partial<CounterSettings>) => setCounterSettings(clip.id, patch)
  return <div data-counter={s ? s.mode : 'off'} className="space-y-2">
    {s && <>
      <CounterText clip={clip} s={s} />
      <FieldRow label="От"><span data-counter-from><NumberField value={r.from} digits={s.decimals} onChange={from => setCounterRange(clip.id, { from })} /></span></FieldRow>
      <FieldRow label="До"><span data-counter-to><NumberField value={r.to} digits={s.decimals} onChange={to => setCounterRange(clip.id, { to })} /></span></FieldRow>
      <FieldRow label="Длительность"><span data-counter-duration><NumberField value={r.duration} min={Math.max(1, clip.props.count.keys.length - 1) / fps} max={3600} step={1 / fps} digits={2} unit=" с" onChange={duration => setCounterRange(clip.id, { duration })} /></span></FieldRow>
      <FieldRow label="Плавность"><Select data-counter-ease aria-label="Плавность счётчика" className="w-[168px]" value={curve} onChange={e => setCounterRange(clip.id, { ease: curves[Number(e.target.value)] })}>
        {curve < 0 && <option value={-1}>{easeName(r.ease)}</option>}{curves.map((e, i) => <option key={i} value={i}>{i >= CURVES.length ? saved[i - CURVES.length].name : BASIC[i]?.label ?? easeName(e)}</option>)}
      </Select></FieldRow>
      <PropLine clipId={clip.id} path="count" variant="inspector" />
      <FieldRow label="Счёт"><span data-counter-run className="block w-[168px]"><Segmented size="xs" value={lookGroup(clip)} onChange={v => switchRun(clip, v)}
        options={[{ value: 'count', label: 'Все числа', title: 'Число пробегает все значения' }, { value: 'change', label: 'Сразу', title: 'Число одним переходом перетекает из «От» в «До»' }]} /></span></FieldRow>
      <FieldRow label="Анимация">
        <button type="button" ref={anchor} data-counter-looks-open aria-expanded={looks} onClick={() => showLooks(v => !v)}
          className="flex w-[168px] items-center justify-between rounded-md bg-raised px-2.5 py-1 text-[11.5px] text-fg ring-1 ring-line hover:bg-hover">
          <span data-counter-look-name>{currentLook(clip).name}</span><TbChevronRight size={13} className="text-muted" />
        </button>
      </FieldRow>
      {looks && <CounterLooks clip={clip} anchor={anchor} onClose={closeLooks} />}
      <LookSettings clip={clip} s={s} />
      <Disclosure title="Формат числа" defaultOpen={false}>
        <FieldRow label="Формат"><Select data-counter-format aria-label="Формат счётчика" className="w-[140px]" value={s.format} onChange={e => set({ format: e.target.value as CounterSettings['format'] })}><option value="number">Число</option><option value="time">Время</option><option value="compact">Сокращённо</option></Select></FieldRow>
        {s.format === 'number' && <>
          <FieldRow label="После запятой"><span data-counter-decimals><NumberField value={s.decimals} min={0} max={6} step={1} digits={0} onChange={decimals => set({ decimals: Math.round(decimals) })} /></span></FieldRow>
          <FieldRow label="Тысячи"><Select data-counter-separator aria-label="Разделитель тысяч" className="w-[140px]" value={s.separator} onChange={e => set({ separator: e.target.value as CounterSettings['separator'] })}><option value="space">Пробел</option><option value="comma">Запятая</option><option value="dot">Точка</option><option value="none">Нет</option></Select></FieldRow>
          <FieldRow label="Минимум цифр"><span data-counter-min><NumberField value={s.minDigits} min={1} max={15} digits={0} step={1} onChange={minDigits => set({ minDigits: Math.round(minDigits) })} /></span></FieldRow>
        </>}
        {s.format === 'time' && <div data-counter-time className="space-y-1">
          <Toggle row label="С часами" checked={s.hours} onChange={hours => set({ hours })} />
          <Toggle row label="Десятые" checked={s.tenths} onChange={tenths => set({ tenths })} />
          <div className="flex gap-1"><Button data-counter-timer className="flex-1 !px-1 !text-[10.5px]" onClick={() => setCounterTimer(clip.id, false)}>Таймер</Button><Button data-counter-countdown className="flex-1 !px-1 !text-[10.5px]" onClick={() => setCounterTimer(clip.id, true)}>Обратный отсчёт</Button></div>
        </div>}
        {s.format === 'compact' && <FieldRow label="Обозначения"><Select data-counter-locale className="w-[140px]" value={s.compactLocale} onChange={e => set({ compactLocale: e.target.value as 'ru' | 'en' })}><option value="ru">К · М · Млрд</option><option value="en">K · M · B</option></Select></FieldRow>}
      </Disclosure>
    </>}
  </div>
}
