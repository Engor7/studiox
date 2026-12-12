/// Карточка карусели. Сверху — готовые карусели; дальше блоки по порядку работы:
/// анимация → карточки → форма → главная карточка → вид → глубина и края. Редкое свёрнуто.
import type { ReactNode } from 'react'
import { TbChevronDown, TbSparkles } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { cardMetrics, carWorld, carouselToFolder, endlessSpan, fitToFrame, patchCarousel, radiusHint, resetCarouselView, setCarouselForm, setFrameCards, setRadiusHint } from '../../lib/carousel/actions'
import { formDefs, isPathForm, CLOSED_FORMS } from '../../lib/carousel/defs'
import type { CarouselForm, GroupClip } from '../../lib/types'
import { Button, Disclosure, FieldRow, Segmented, Select, Slider, Toggle, cx } from '../ui/controls'
import { baseAt, editFrame } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { NumberField } from '../ui/NumberField'
import { PropLine } from './PropControls'
import { CarouselMotion } from './CarouselMotion'
import { DepthFields, EdgeFields } from './DepthFields'
import { CarouselLibrary } from './CarouselLibrary'

export const FORMS: { form: CarouselForm; label: string }[] = [
  { form: 'line', label: 'Прямая' }, { form: 'arc', label: 'Дуга' }, { form: 'circle', label: 'Круг' }, { form: 'wave', label: 'Волна' }, { form: 'sCurve', label: 'S-изгиб' },
  { form: 'ring', label: 'Кольцо 3D' }, { form: 'helix', label: 'Спираль 3D' }, { form: 'inside', label: 'Изнутри' }, { form: 'lens', label: 'Линза' }, { form: 'twist', label: 'Скрутка' },
  { form: 'stack', label: 'Стопка' }, { form: 'sphere', label: 'Сфера' }, { form: 'custom', label: 'Своя линия' },
]

const FORM_PARAMS = ['car.dir', 'car.radius', 'car.rise', 'car.amp', 'car.waveLen', 'car.offset', 'car.fan', 'car.shrink', 'car.coverage', 'car.twists', 'car.ribbonWidth']
const MAIN = ['car.mainScale', 'car.mainNear', 'car.mainDim', 'car.mainTilt', 'car.visible']

/** «Отступ» ползунком в долях ширины карточки: одинаково понятно на любых фото и в любом формате, без скачков. */
function GapField({ clip }: { clip: GroupClip }) {
  const avg = Math.max(1, cardMetrics(carWorld(), clip).avg)
  const gap = baseAt(clip, 'car.gap', editFrame(clip, useEditor.getState().time, useEditor.getState().project.fps || 30)) as number
  return <div data-carousel-gap="" className="py-1">
    <Slider label="Отступ" value={Math.round(gap / avg * 100)} min={-40} max={150} step={1} defaultValue={6} format={v => `${v}%`}
      onChange={v => writeProp(clip.id, 'car.gap', Math.round(avg * v / 100))} />
  </div>
}

/** Блок панели: заголовок и строки под ним. */
export function Block({ title, children, data }: { title: string; children: ReactNode; data?: string }) {
  return <div data-carousel-block={data ?? title} className="space-y-0.5 border-t border-line pt-2">
    <div className="mb-1 text-[12px] font-medium text-muted select-none">{title}</div>
    {children}
  </div>
}

export function CarouselPanel({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const car = clip.carousel!
  // Подсказки зависят от размеров карточек: пересчёт при любом изменении слоёв и кадра
  const clips = useEditor(s => s.clips)
  useEditor(s => s.time)
  const library = useEditor(s => s.carouselLibrary === clip.id)
  const defs = formDefs(car), paths = new Set(defs.map(d => d.path))
  const path = isPathForm(car.form), closed = CLOSED_FORMS.includes(car.form)
  const fitted = car.motion === 'steps' && car.fitSteps
  const hint = car.form === 'arc' ? 'Угол дуги' : car.form === 'helix' ? 'Карточек на виток' : null
  const line = (p: string) => <PropLine key={p} clipId={clip.id} path={p} variant="inspector" />
  return <div data-carousel-panel="" className="space-y-2">
    <button type="button" data-carousel-presets="" aria-expanded={library} disabled={locked} onMouseDown={e => e.preventDefault()}
      onClick={() => useEditor.setState({ carouselLibrary: library ? null : clip.id })}
      className={cx('flex h-[30px] w-full items-center justify-center gap-1.5 text-[12px] font-medium ring-1 transition-colors disabled:opacity-40', library ? 'text-fg ring-accent/50 hover:bg-hover' : 'text-muted ring-line hover:bg-hover hover:text-fg')}>
      <TbSparkles size={13} className={library ? 'text-accent' : undefined} /> Готовые карусели <TbChevronDown size={13} className={cx('transition-transform', library && 'rotate-180')} />
    </button>
    {library && <CarouselLibrary clip={clip} locked={locked} />}
    <CarouselMotion key={clip.id} clip={clip} locked={locked} />

    <fieldset disabled={locked}>
      <Block title="Карточки">
        {line('car.cell')}
        {paths.has('car.gap') && <GapField clip={clip} />}
        {car.form !== 'stack' && <FieldRow label="Посадка">
          <span data-carousel-seat=""><Segmented size="xs" value={car.seat} onChange={seat => patchCarousel(clip.id, { seat })}
            options={[{ value: 'face', label: 'Лицом', title: 'Лицом к зрителю: карточка не поворачивается' }, { value: 'path', label: 'По пути', title: 'Жёсткая карточка по касательной к пути' },
              ...(path ? [{ value: 'ribbon' as const, label: 'Лентой', title: 'Карточка изгибается по пути' }] : [])]} /></span>
        </FieldRow>}
        <FieldRow label="Разные пропорции">
          <span data-carousel-fit-mode=""><Segmented size="xs" value={car.fit} onChange={fit => patchCarousel(clip.id, { fit })}
            options={[{ value: 'contain', label: 'Вписать', title: 'Каждая карточка вписана в размер' }, { value: 'height', label: 'Одна высота', title: 'Одна высота, своя ширина' }]} /></span>
        </FieldRow>
      </Block>
    </fieldset>

    <fieldset disabled={locked}>
      <Block title="Форма">
        <FieldRow label="Форма"><span data-carousel-forms=""><Select value={car.form} onChange={e => setCarouselForm(clip.id, e.target.value as CarouselForm)}>
          {FORMS.map(f => <option key={f.form} value={f.form}>{f.label}</option>)}
        </Select></span></FieldRow>
        {car.form === 'custom' && <FieldRow label="Линия"><span data-carousel-line=""><Select value={car.lineId ?? ''} onChange={e => patchCarousel(clip.id, { lineId: e.target.value || null })}><option value="">Выбрать линию</option>{clips.filter(c => c.kind === 'line' && c.parent !== clip.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></span></FieldRow>}
        {car.form === 'ring' && <span data-carousel-close=""><Toggle row label="Сомкнуть" checked={car.close} onChange={close => patchCarousel(clip.id, { close })} /></span>}
        {defs.filter(d => FORM_PARAMS.includes(d.path) && !(d.path === 'car.radius' && car.form === 'ring' && car.close)).map(d => line(d.path))}
        {car.form === 'lens' && car.seat === 'ribbon' && line('car.taper')}
        {hint && <FieldRow label={hint}>
          <span data-carousel-hint={car.form}><NumberField value={radiusHint(clip)} step={car.form === 'arc' ? 0.5 : 0.05} digits={1} min={car.form === 'arc' ? 1 : 0.5} max={car.form === 'arc' ? 3600 : 200}
            unit={car.form === 'arc' ? '°' : ''} disabled={locked} onChange={v => setRadiusHint(clip.id, v)} /></span>
        </FieldRow>}
        {car.form === 'stack' && <Disclosure title="Изгиб веера" defaultOpen={false}>
          <div data-carousel-fan="">{line('car.fanCurve')}{line('car.fanPivot')}</div>
        </Disclosure>}
        {!closed && path && !fitted && <span data-carousel-loop="" className="block">
          <Toggle row label="Бесконечный ряд" checked={car.loop} onChange={loop => patchCarousel(clip.id, { loop })} />
        </span>}
        {(car.loop || fitted) && !closed && path && <FieldRow label="Карточек в кадре" title="Сколько карточек вокруг главной вписать в кадр; 0 — весь ряд">
          <span data-carousel-frame-cards=""><NumberField value={endlessSpan(clip)} step={0.5} digits={1} min={0} max={100} disabled={locked} onChange={v => setFrameCards(clip.id, v)} /></span>
        </FieldRow>}
        {car.seat === 'ribbon' && ['line', 'wave'].includes(car.form) && <div data-carousel-flex="">
          <Toggle row label="Гнётся на ходу" checked={car.flex === true} onChange={flex => patchCarousel(clip.id, { flex })} />
          {car.flex && <>{line('car.settle')}{line('car.flex')}</>}
        </div>}
      </Block>
    </fieldset>

    <fieldset disabled={locked} data-carousel-main="">
      <Block title="Главная карточка">
        {defs.filter(d => MAIN.includes(d.path)).map(d => line(d.path))}
        {(path || car.form === 'stack') && <Disclosure title="Повернуть главную" defaultOpen={false}>{line('car.mainStraight')}{line('car.mainRotation')}</Disclosure>}
      </Block>
    </fieldset>

    <fieldset disabled={locked}>
      <Block title="Вид">
        {line('car.tilt')}
        {line('car.turn')}
        <div className="mt-1 flex gap-1.5">
          <Button variant="panel" data-carousel-fit="" disabled={locked} className="flex-1" title="Вся карусель в кадре с полями" onClick={() => fitToFrame(clip.id)}>Вписать в кадр</Button>
          <Button variant="panel" data-carousel-reset="" disabled={locked} className="flex-1" title="Числа формы, наклон, поворот и главная карточка — как у готовой формы; карусель вписана в кадр" onClick={() => resetCarouselView(clip.id)}>Сбросить вид</Button>
        </div>
      </Block>
    </fieldset>

    <div className="border-t border-line pt-1">
      <DepthFields clip={clip} />
      <EdgeFields clip={clip} locked={locked} />
    </div>

    <Button variant="panel" data-carousel-folder="" disabled={locked} className="w-full" title="Карточки останутся там, где стоят в этом кадре" onClick={() => carouselToFolder(clip.id)}>Сделать папкой</Button>
  </div>
}
