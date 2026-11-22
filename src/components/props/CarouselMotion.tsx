/// Блоки «Движение» и «Появление и уход» карусели. Плавность шага — общая библиотека кривых, как у ключей.
import { useEditor } from '../../store/editor'
import { numAt } from '../../lib/anim'
import { EASE_FAMILIES, EASE_SIDES, EASY_EASE, FAMILY_TITLE, LINEAR, easeName, familyEase, sameEase } from '../../lib/ease'
import { writeProp } from '../../lib/keys'
import { patchCarousel, setCarouselMotion } from '../../lib/carousel/actions'
import type { Carousel, Ease, GroupClip } from '../../lib/types'
import { Button, Disclosure, FieldRow, Segmented, Select, cx } from '../ui/controls'
import { Block } from './CarouselPanel'
import { CurveSvg } from './EaseLibrary'
import { PropLine } from './PropControls'

const BASIC: { name: string; ease: Ease }[] = [
  { name: 'Ровно', ease: LINEAR }, { name: 'Мягко', ease: EASY_EASE }, { name: 'Резко', ease: { kind: 'fn', fn: 'outExpo' } },
]
const MODES: { value: Carousel['motion']; label: string; title: string }[] = [
  { value: 'still', label: 'Стоит', title: 'Карусель стоит; «Позиция» — какая карточка главная' }, { value: 'drive', label: 'Едет', title: 'Едет ровно с заданной скоростью' },
  { value: 'steps', label: 'Шагами', title: 'Стоит, переезжает на карточку, снова стоит' }, { value: 'keys', label: 'Ключами', title: 'Позиция по ключам на таймлайне' },
]
const EDGES = [{ value: 'none', label: 'Нет' }, { value: 'fade', label: 'Проявление' }, { value: 'assemble', label: 'Сборка' }, { value: 'depth', label: 'Из глубины' }, { value: 'spin', label: 'Раскрутка' }] as const

function StepEase({ clip }: { clip: GroupClip }) {
  const presets = useEditor(s => s.easePresets), ease = clip.carousel!.stepEase ?? EASY_EASE
  const button = (e: Ease, label: string, id: string) => <button type="button" key={id} data-carousel-ease={id} title={label} aria-label={label} aria-pressed={sameEase(ease, e)}
    className={cx('min-w-0 rounded-md bg-bg p-1 ring-1', sameEase(ease, e) ? 'text-accent ring-accent/70' : 'text-muted ring-line hover:text-fg')}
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

export function CarouselMotion({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const car = clip.carousel!, time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drive = car.motion === 'drive', step = car.motion === 'steps'
  const directionPath = drive ? 'car.speed' : 'car.direction', direction = numAt(clip, directionPath, time, fps, 1)
  const line = (path: string) => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />
  return <fieldset disabled={locked} data-carousel-motion="">
    <Block title="Движение">
      <div role="radiogroup" aria-label="Движение" className="mb-1.5 grid grid-cols-4 gap-1 rounded-lg bg-bg p-0.5 ring-1 ring-line">
        {MODES.map(m => <button key={m.value} type="button" role="radio" data-carousel-mode={m.value} aria-checked={car.motion === m.value} title={m.title}
          className={cx('rounded-md py-1 text-[11px] transition-colors', car.motion === m.value ? 'bg-raised text-fg ring-1 ring-line-strong' : 'text-muted hover:text-fg')}
          onClick={() => setCarouselMotion(clip.id, m.value)}>{m.label}</button>)}
      </div>
      {(car.motion === 'still' || car.motion === 'keys') && line('car.pos')}
      {drive && line('car.speed')}
      {step && <>{line('car.stand')}{line('car.travel')}</>}
      {(drive || step) && <FieldRow label="Направление"><Button data-carousel-direction="" title="Сменить направление" className="!px-3 !py-0.5 !text-[12px]" onClick={() => writeProp(clip.id, directionPath, direction === 0 ? -1 : -direction)}>{direction < 0 ? '← назад' : 'вперёд →'}</Button></FieldRow>}
      {step && <StepEase clip={clip} />}
      {drive && <>{line('car.accel')}{line('car.brake')}</>}
      {(drive || step) && <Disclosure title="Ещё" defaultOpen={false}>
        {line('car.pos')}
        {step && <>{line('car.bounce')}{line('car.step')}</>}
      </Disclosure>}
    </Block>
  </fieldset>
}

/** Появление и уход: как, в каком порядке и за сколько секунд — всё от первой карточки до последней. */
export function CarouselEdges({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const car = clip.carousel!, time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  return <fieldset disabled={locked}>
    <Block title="Появление и уход">
      {(['enter', 'exit'] as const).map(edge => {
        const kind = car[edge] ?? 'none', order = edge === 'enter' ? 'car.stagger' : 'car.outStagger'
        // Старые проекты: у ухода своей очереди нет — общая
        const stagger = clip.props[order] ? numAt(clip, order, time, fps, 0.5) : numAt(clip, 'car.stagger', time, fps, 0.5)
        return <div key={edge} data-carousel-edge={edge}>
          <FieldRow label={edge === 'enter' ? 'Появление' : 'Уход'}><Select value={kind} onChange={e => patchCarousel(clip.id, { [edge]: e.target.value })}>{EDGES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></FieldRow>
          {kind !== 'none' && <>
            <FieldRow label="Порядок"><span data-carousel-order={edge}><Segmented size="sm" value={stagger > 0.02 ? 'one' : 'all'}
              onChange={v => writeProp(clip.id, order, v === 'one' ? 0.8 : 0)}
              options={[{ value: 'all', label: 'Все сразу' }, { value: 'one', label: 'По очереди', title: 'Карточки одна за другой; «За» — от первой до последней' }]} /></span></FieldRow>
            <PropLine clipId={clip.id} path={edge === 'enter' ? 'car.inDur' : 'car.outDur'} variant="inspector" />
          </>}
        </div>
      })}
    </Block>
  </fieldset>
}
