/// Счётчик остаётся текстом: формат рядом с ключами, шрифт и оформление — в прежней карточке.
import { useEditor } from '../../store/editor'
import { useCallback, useRef, useState } from 'react'
import { COUNTER_EASE, counterRange, counterSettings } from '../../lib/counter'
import { enableCounter, setCounterRange, setCounterSettings, setCounterTimer } from '../../lib/counterActions'
import { CounterLooks } from './CounterLooks'
import { EASE_FAMILIES, EASE_SIDES, easeName, familyEase, LINEAR, sameEase } from '../../lib/ease'
import type { CounterSettings, Ease, TextClip } from '../../lib/types'
import { NumberField, PropLine } from '../props/PropControls'
import { Button, Disclosure, FieldRow, Select, Toggle } from '../ui/controls'

const BASIC: { label: string; ease: Ease }[] = [
  { label: 'Мягко', ease: COUNTER_EASE }, { label: 'Ровно', ease: LINEAR },
  { label: 'С перелётом', ease: { kind: 'fn', fn: 'outBack' } }, { label: 'Пружина', ease: { kind: 'fn', fn: 'outElastic' } },
]
const CURVES: Ease[] = [...BASIC.map(p => p.ease), ...EASE_FAMILIES.flatMap(f => EASE_SIDES.map(s => familyEase(f, s.side))).filter(e => !BASIC.some(p => sameEase(p.ease, e)))]

export function CounterFields({ clip }: { clip: TextClip }) {
  const [looks, showLooks] = useState(false), anchor = useRef<HTMLButtonElement>(null), closeLooks = useCallback(() => showLooks(false), [])
  const fps = useEditor(s => s.project.fps) || 30, saved = useEditor(s => s.easePresets)
  const s = counterSettings(clip), r = counterRange(clip, fps), curves = [...CURVES, ...saved.map(p => p.ease)]
  const curve = curves.findIndex(e => sameEase(e, r.ease))
  const set = (patch: Partial<CounterSettings>) => setCounterSettings(clip.id, patch)
  return <div data-counter={s ? s.mode : 'off'} className="space-y-2">
    <Toggle row label="Счётчик" checked={!!s} onChange={on => enableCounter(clip.id, on)} />
    {s && <>
      <FieldRow label="От"><span data-counter-from><NumberField value={r.from} digits={s.decimals} onChange={from => setCounterRange(clip.id, { from })} /></span></FieldRow>
      <FieldRow label="До"><span data-counter-to><NumberField value={r.to} digits={s.decimals} onChange={to => setCounterRange(clip.id, { to })} /></span></FieldRow>
      <FieldRow label="Длительность"><span data-counter-duration><NumberField value={r.duration} min={Math.max(1, clip.props.count.keys.length - 1) / fps} max={3600} step={1 / fps} digits={2} unit=" с" onChange={duration => setCounterRange(clip.id, { duration })} /></span></FieldRow>
      <FieldRow label="Плавность"><Select data-counter-ease aria-label="Плавность счётчика" className="w-[168px]" value={curve} onChange={e => setCounterRange(clip.id, { ease: curves[Number(e.target.value)] })}>
        {curve < 0 && <option value={-1}>{easeName(r.ease)}</option>}{curves.map((e, i) => <option key={i} value={i}>{i >= CURVES.length ? saved[i - CURVES.length].name : BASIC[i]?.label ?? easeName(e)}</option>)}
      </Select></FieldRow>
      <FieldRow label="Вид"><Select data-counter-mode aria-label="Вид счётчика" className="w-[168px]" value={s.mode} onChange={e => set({ mode: e.target.value as CounterSettings['mode'] })}><option value="plain">Просто</option><option value="drum">Барабан</option><option value="flow">Поток</option><option value="wheel">Колесо</option><option value="cube">Куб</option></Select></FieldRow>
      <button type="button" ref={anchor} data-counter-looks-open className="w-full rounded-md bg-raised py-1.5 text-[11.5px] text-muted ring-1 ring-line hover:bg-hover hover:text-fg" onClick={() => showLooks(v => !v)}>Виды</button>
      {looks && <CounterLooks clip={clip} anchor={anchor} onClose={closeLooks} />}
      <PropLine clipId={clip.id} path="count" variant="inspector" />
      {(s.mode === 'flow' || s.mode === 'cube') && <PropLine clipId={clip.id} path="countTime" variant="inspector" />}
      <FieldRow label="Формат"><Select data-counter-format aria-label="Формат счётчика" className="w-[168px]" value={s.format} onChange={e => set({ format: e.target.value as CounterSettings['format'] })}><option value="number">Число</option><option value="time">Время</option><option value="compact">Сокращённо</option></Select></FieldRow>
      {s.format === 'time' && <div data-counter-time className="space-y-1">
        <Toggle row label="С часами" checked={s.hours} onChange={hours => set({ hours })} />
        <Toggle row label="Десятые" checked={s.tenths} onChange={tenths => set({ tenths })} />
        <div className="flex gap-1"><Button data-counter-timer className="flex-1 !px-1 !text-[10.5px]" onClick={() => setCounterTimer(clip.id, false)}>Таймер</Button><Button data-counter-countdown className="flex-1 !px-1 !text-[10.5px]" onClick={() => setCounterTimer(clip.id, true)}>Обратный отсчёт</Button></div>
      </div>}
      {s.format === 'compact' && <FieldRow label="Обозначения"><Select data-counter-locale className="w-[168px]" value={s.compactLocale} onChange={e => set({ compactLocale: e.target.value as 'ru' | 'en' })}><option value="ru">К · М · Млрд</option><option value="en">K · M · B</option></Select></FieldRow>}
      {s.mode === 'wheel' && <div data-counter-wheel>
        <PropLine clipId={clip.id} path="countNeighbors" variant="inspector" /><PropLine clipId={clip.id} path="countDepth" variant="inspector" />
        <Toggle row label="Крутятся все" checked={s.wheelAll} onChange={wheelAll => set({ wheelAll })} />
        {s.wheelAll && <Toggle row label="Остановка по очереди" checked={s.wheelStagger} onChange={wheelStagger => set({ wheelStagger })} />}
      </div>}
      {s.mode === 'cube' && <div data-counter-cube>
        <PropLine clipId={clip.id} path="countPerspective" variant="inspector" />
        <Toggle row label="Грань" checked={s.cubeFace} onChange={cubeFace => set({ cubeFace })} />
        {s.cubeFace && <><PropLine clipId={clip.id} path="countFaceColor" variant="inspector" /><PropLine clipId={clip.id} path="countFaceRadius" variant="inspector" /></>}
      </div>}
      <Disclosure title="Формат" defaultOpen={false}>
        {s.format === 'number' && <><FieldRow label="После запятой"><span data-counter-decimals><NumberField value={s.decimals} min={0} max={6} step={1} digits={0} onChange={decimals => set({ decimals: Math.round(decimals) })} /></span></FieldRow>
        <FieldRow label="Тысячи"><Select data-counter-separator aria-label="Разделитель тысяч" className="w-[140px]" value={s.separator} onChange={e => set({ separator: e.target.value as CounterSettings['separator'] })}><option value="space">Пробел</option><option value="comma">Запятая</option><option value="dot">Точка</option><option value="none">Нет</option></Select></FieldRow></>}
        <FieldRow label="Перед"><input data-counter-prefix aria-label="Перед числом" value={s.prefix} onChange={e => set({ prefix: e.target.value })} className="w-[140px] rounded bg-bg px-2 py-1 text-[11px] outline-none ring-1 ring-line focus:ring-accent" /></FieldRow>
        <FieldRow label="После"><input data-counter-suffix aria-label="После числа" value={s.suffix} onChange={e => set({ suffix: e.target.value })} className="w-[140px] rounded bg-bg px-2 py-1 text-[11px] outline-none ring-1 ring-line focus:ring-accent" /></FieldRow>
        {s.format === 'number' && <FieldRow label="Минимум цифр"><span data-counter-min><NumberField value={s.minDigits} min={1} max={15} digits={0} step={1} onChange={minDigits => set({ minDigits: Math.round(minDigits) })} /></span></FieldRow>}
      </Disclosure>
      {s.mode !== 'plain' && <Disclosure title="Движение цифр" defaultOpen={false}>
        {s.mode === 'flow' && <FieldRow label="Направление"><Select data-counter-direction aria-label="Направление потока" className="w-[140px]" value={s.direction} onChange={e => set({ direction: e.target.value as CounterSettings['direction'] })}><option value="auto">Авто</option><option value="up">Вверх</option><option value="down">Вниз</option></Select></FieldRow>}
        <PropLine clipId={clip.id} path="countBlur" variant="inspector" /><PropLine clipId={clip.id} path="countFade" variant="inspector" />
      </Disclosure>}
    </>}
  </div>
}
