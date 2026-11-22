/// Карточка карусели: форма плитками, карточки, числа формы, вид и главная карточка.
import type { ReactNode } from 'react'
import { useEditor } from '../../store/editor'
import { carouselToFolder, fitToFrame, patchCarousel, radiusHint, resetCarouselView, setCarouselForm, setFrameCards, setRadiusHint } from '../../lib/carousel/actions'
import { formDefs, isPathForm, CLOSED_FORMS } from '../../lib/carousel/defs'
import type { CarouselForm, GroupClip } from '../../lib/types'
import { Button, Disclosure, FieldRow, Segmented, Select, Toggle, cx } from '../ui/controls'
import { NumberField } from '../ui/NumberField'
import { PropLine } from './PropControls'
import { CarouselMotion } from './CarouselMotion'
import { DepthFields, EdgeFields } from './DepthFields'
import { CarouselLibrary } from './CarouselLibrary'
import { ChevronDown, Sparkles } from 'lucide-react'

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const card = (x: number, y: number, w = 5, h = 7, r = 0) => <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={1} transform={r ? `rotate(${r} ${x} ${y})` : undefined} {...S} />

/** Значки: сама форма и карточки на ней. */
const ICONS: Record<CarouselForm, ReactNode> = {
  inside: <path d="M3 4 Q12 11 21 4 M3 20 Q12 13 21 20 M3 4V20 M21 4V20" {...S} />,
  sCurve: <path d="M3 18 C20 22 4 2 21 6 M3 12 C20 16 4 -4 21 0" {...S} />,
  twist: <path d="M2 5 C12 5 12 19 22 19 M2 19 C12 19 12 5 22 5 M2 5V19 M22 5V19" {...S} />,
  custom: <path d="M3 18 C3 0 21 24 21 6" {...S} />,
  line: <>{card(5, 12)}{card(12, 12)}{card(19, 12)}</>,
  arc: <><path d="M3 17 Q12 3 21 17" {...S} strokeOpacity={0.35} />{card(5.5, 13.5, 4.5, 6, -38)}{card(12, 9, 4.5, 6)}{card(18.5, 13.5, 4.5, 6, 38)}</>,
  circle: <><circle cx={12} cy={12} r={7.5} {...S} strokeOpacity={0.35} />{card(12, 4.5, 4.5, 4)}{card(19.5, 12, 4, 4.5)}{card(12, 19.5, 4.5, 4)}{card(4.5, 12, 4, 4.5)}</>,
  ring: <><ellipse cx={12} cy={12} rx={9} ry={4} {...S} strokeOpacity={0.35} />{card(7, 9, 3.5, 5)}{card(17, 9, 3.5, 5)}{card(12, 15, 6, 7)}</>,
  helix: <><path d="M5 19 Q12 21 19 17 Q12 13 5 13 Q12 11 19 7 Q12 3 5 5" {...S} strokeOpacity={0.35} />{card(7, 18, 4, 5)}{card(17, 12, 4, 5)}{card(7, 6, 4, 5)}</>,
  wave: <><path d="M2 12 Q6.5 4 11 12 T20 12" {...S} strokeOpacity={0.35} />{card(5, 9, 4, 5, -25)}{card(12, 13.5, 4, 5, 25)}{card(19, 10, 4, 5, -20)}</>,
  stack: <>{card(14, 9, 8, 10)}{card(12, 11, 8, 10)}<rect x={6} y={8} width={8} height={10} rx={1} {...S} fill="var(--color-panel, #18181d)" /></>,
  sphere: <><circle cx={12} cy={12} r={8} {...S} strokeOpacity={0.35} /><ellipse cx={12} cy={12} rx={3.5} ry={8} {...S} strokeOpacity={0.35} />{card(12, 12, 4.5, 5.5)}{card(6.5, 8, 3, 4)}{card(17.5, 15.5, 3, 4)}</>,
}

export const FORMS: { form: CarouselForm; label: string; title?: string }[] = [
  { form: 'line', label: 'Прямая' }, { form: 'arc', label: 'Дуга' }, { form: 'circle', label: 'Круг' }, { form: 'wave', label: 'Волна' }, { form: 'ring', label: 'Кольцо', title: 'Кольцо 3D' },
  { form: 'inside', label: 'Изнутри' }, { form: 'sCurve', label: 'S-изгиб' }, { form: 'twist', label: 'Скрутка' }, { form: 'custom', label: 'Своя линия' },
  { form: 'helix', label: 'Спираль', title: 'Спираль 3D' }, { form: 'stack', label: 'Стопка' }, { form: 'sphere', label: 'Сфера' },
]

const FORM_PARAMS = ['car.dir', 'car.radius', 'car.rise', 'car.amp', 'car.waveLen', 'car.offset', 'car.fan', 'car.shrink', 'car.coverage', 'car.twists', 'car.ribbonWidth']

export function CarouselPanel({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const car = clip.carousel!
  // Подсказки зависят от размеров карточек: пересчёт при любом изменении слоёв и кадра
  const clips = useEditor(s => s.clips)
  useEditor(s => s.time)
  const defs = formDefs(car), paths = new Set(defs.map(d => d.path))
  const path = isPathForm(car.form), closed = CLOSED_FORMS.includes(car.form)
  const hint = car.form === 'arc' ? 'Угол дуги' : car.form === 'helix' ? 'Карточек на виток' : null
  const library = useEditor(s => s.carouselLibrary === clip.id)
  return <div data-carousel-panel="" className="space-y-2">
    <button type="button" data-carousel-presets="" aria-expanded={library} disabled={locked} onMouseDown={e => e.preventDefault()}
      onClick={() => useEditor.setState({ carouselLibrary: library ? null : clip.id })}
      className={cx('flex h-[30px] w-full items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium ring-1 transition-colors disabled:opacity-40', library ? 'text-fg ring-accent/50 hover:bg-hover' : 'text-muted ring-line hover:bg-hover hover:text-fg')}>
      <Sparkles size={13} className={library ? 'text-accent' : undefined} /> Готовые карусели <ChevronDown size={13} className={cx('transition-transform', library && 'rotate-180')} />
    </button>
    {library && <CarouselLibrary clip={clip} locked={locked} />}
    <div data-carousel-forms="" role="radiogroup" aria-label="Форма" className="grid grid-cols-5 gap-1">
      {FORMS.map(({ form, label, title }) => <button key={form} type="button" role="radio" aria-checked={car.form === form} data-carousel-form={form} title={title ?? label} disabled={locked}
        onClick={() => setCarouselForm(clip.id, form)}
        className={cx('flex flex-col items-center gap-0.5 rounded-md px-0.5 pt-1.5 pb-1 text-[9.5px] leading-tight ring-1 transition-colors disabled:opacity-40',
          car.form === form ? 'bg-accent/15 text-accent ring-accent/50' : 'bg-raised text-muted ring-line enabled:hover:bg-hover enabled:hover:text-fg')}>
        <svg viewBox="0 0 24 24" width={26} height={26} aria-hidden>{ICONS[form]}</svg>
        <span className="w-full truncate text-center">{label}</span>
      </button>)}
    </div>

    <fieldset disabled={locked} className="space-y-0.5">
      <PropLine clipId={clip.id} path="car.cell" variant="inspector" />
      <FieldRow label="Подгонка">
        <span data-carousel-fit-mode=""><Segmented size="sm" value={car.fit} onChange={fit => patchCarousel(clip.id, { fit })}
          options={[{ value: 'contain', label: 'Вписать', title: 'Каждая карточка вписана в размер' }, { value: 'height', label: 'Одна высота', title: 'Одна высота, своя ширина' }]} /></span>
      </FieldRow>
      {paths.has('car.gap') && <PropLine clipId={clip.id} path="car.gap" variant="inspector" />}
      {car.form !== 'stack' && <FieldRow label="Посадка">
        <span data-carousel-seat=""><Segmented size="sm" value={car.seat} onChange={seat => patchCarousel(clip.id, { seat })}
          options={[{ value: 'face', label: 'Лицом', title: 'Лицом к зрителю: карточка не поворачивается' }, { value: 'path', label: 'По пути', title: 'Жёсткая карточка по касательной к пути' },
            ...(path ? [{ value: 'ribbon' as const, label: 'Лентой' }] : [])]} /></span>
      </FieldRow>}
    </fieldset>

    <fieldset disabled={locked} className="space-y-0.5 border-t border-line pt-2">
      {car.form === 'custom' && <FieldRow label="Линия"><span data-carousel-line=""><Select value={car.lineId ?? ''} onChange={e => patchCarousel(clip.id, { lineId: e.target.value || null })}><option value="">Выбрать линию</option>{clips.filter(c => c.kind === 'line' && c.parent !== clip.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></span></FieldRow>}
      {car.form === 'ring' && <span data-carousel-close=""><Toggle row label="Сомкнуть" checked={car.close} onChange={close => patchCarousel(clip.id, { close })} /></span>}
      {defs.filter(d => FORM_PARAMS.includes(d.path) && !(d.path === 'car.radius' && car.form === 'ring' && car.close)).map(d =>
        <PropLine key={d.path} clipId={clip.id} path={d.path} variant="inspector" />)}
      {hint && <FieldRow label={hint}>
        <span data-carousel-hint={car.form}><NumberField value={radiusHint(clip)} step={car.form === 'arc' ? 0.5 : 0.05} digits={car.form === 'arc' ? 1 : 1} min={car.form === 'arc' ? 1 : 0.5} max={car.form === 'arc' ? 3600 : 200}
          unit={car.form === 'arc' ? '°' : ''} disabled={locked} onChange={v => setRadiusHint(clip.id, v)} /></span>
      </FieldRow>}
      {car.form === 'stack' && <Disclosure title="Изгиб веера" defaultOpen={false}>
        <div data-carousel-fan="">
          <PropLine clipId={clip.id} path="car.fanCurve" variant="inspector" />
          <PropLine clipId={clip.id} path="car.fanPivot" variant="inspector" />
        </div>
      </Disclosure>}
      {!closed && car.form !== 'stack' && car.form !== 'sphere' && <span data-carousel-loop="" className="block">
        <Toggle row label="По кругу" checked={car.loop} onChange={loop => patchCarousel(clip.id, { loop })} />
      </span>}
      {car.loop && !closed && path && <FieldRow label="Карточек в кадре">
        <span data-carousel-frame-cards=""><NumberField value={car.frameCards ?? 0} step={0.5} digits={1} min={0} max={100} disabled={locked} onChange={v => setFrameCards(clip.id, v)} /></span>
      </FieldRow>}
      {car.seat === 'ribbon' && ['line', 'wave'].includes(car.form) && <div data-carousel-flex="">
        <Toggle row label="Гнётся на ходу" checked={car.flex === true} onChange={flex => patchCarousel(clip.id, { flex })} />
        {car.flex && <><PropLine clipId={clip.id} path="car.settle" variant="inspector" /><PropLine clipId={clip.id} path="car.flex" variant="inspector" /></>}
      </div>}
    </fieldset>

    <CarouselMotion clip={clip} locked={locked} />

    <fieldset disabled={locked} className="space-y-0.5 border-t border-line pt-2">
      <PropLine clipId={clip.id} path="car.tilt" variant="inspector" />
      <PropLine clipId={clip.id} path="car.turn" variant="inspector" />
      <div className="mt-1 flex gap-1.5">
        <Button data-carousel-fit="" disabled={locked} className="flex-1 !py-1.5 !text-[11.5px]" title="Вся карусель в кадре с полями" onClick={() => fitToFrame(clip.id)}>Вписать в кадр</Button>
        <Button data-carousel-reset="" disabled={locked} className="flex-1 !py-1.5 !text-[11.5px]" title="Числа формы, наклон, поворот и главная карточка — как у готовой формы; карусель вписана в кадр" onClick={() => resetCarouselView(clip.id)}>Сбросить вид</Button>
      </div>
    </fieldset>

    <DepthFields clip={clip} />
    <EdgeFields clip={clip} locked={locked} />

    {(path || car.form === 'stack') && <Disclosure key={car.form === 'stack' ? 'stack' : 'path'} title="Главная карточка" defaultOpen={car.form === 'stack'}>
      <fieldset disabled={locked} data-carousel-main="">
        {defs.filter(d => d.group === 'Главная карточка').map(d => <PropLine key={d.path} clipId={clip.id} path={d.path} variant="inspector" />)}
      </fieldset>
    </Disclosure>}

    <Button data-carousel-folder="" disabled={locked} className="w-full !py-1.5 !text-[11.5px]" title="Карточки останутся там, где стоят в этом кадре" onClick={() => carouselToFolder(clip.id)}>Сделать папкой</Button>
  </div>
}
