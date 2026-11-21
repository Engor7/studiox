/// Режимы движения карусели и общая библиотека кривых с теми же миниатюрами, что у ключей.
import { useEditor } from '../../store/editor'
import { numAt } from '../../lib/anim'
import { EASE_FAMILIES, EASE_SIDES, EASY_EASE, FAMILY_TITLE, LINEAR, easeName, familyEase, sameEase } from '../../lib/ease'
import { writeProp } from '../../lib/keys'
import { patchCarousel, setCarouselMotion } from '../../lib/carousel/actions'
import type { Carousel, Ease, GroupClip } from '../../lib/types'
import { Button, Disclosure, FieldRow, Select, cx } from '../ui/controls'
import { CurveSvg } from './EaseLibrary'
import { PropLine } from './PropControls'

const BASIC: { name: string; ease: Ease }[] = [
  { name: 'Ровно', ease: LINEAR }, { name: 'Мягко', ease: EASY_EASE }, { name: 'Резко', ease: { kind: 'fn', fn: 'outExpo' } },
]
const MODES: { value: Carousel['motion']; label: string; icon: string }[] = [
  { value: 'still', label: 'Стоит', icon: 'M7 5v14M17 5v14' }, { value: 'drive', label: 'Едет', icon: 'M3 12h18M15 6l6 6-6 6' },
  { value: 'steps', label: 'Шагами', icon: 'M2 19h7v-7h7V5h6' }, { value: 'keys', label: 'Ключами', icon: 'M12 3l8 9-8 9-8-9Z' },
]
const EDGES = [{ value: 'none', label: 'Нет' }, { value: 'spin', label: 'Раскрутка' }, { value: 'assemble', label: 'Сборка' }, { value: 'depth', label: 'Из глубины' }] as const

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
  return <fieldset disabled={locked} data-carousel-motion="" className="space-y-0.5 border-t border-line pt-2">
    <div className="mb-1.5 text-[11.5px] text-muted">Движение</div>
    <div role="radiogroup" aria-label="Движение" className="mb-2 grid grid-cols-4 gap-1">
      {MODES.map(m => <button key={m.value} type="button" role="radio" data-carousel-mode={m.value} aria-checked={car.motion === m.value}
        className={cx('flex flex-col items-center gap-1 rounded-md p-1.5 text-[10px] ring-1', car.motion === m.value ? 'bg-accent/15 text-accent ring-accent/50' : 'bg-raised text-muted ring-line hover:text-fg')}
        onClick={() => setCarouselMotion(clip.id, m.value)}>
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d={m.icon} /></svg>{m.label}
      </button>)}
    </div>
    <PropLine clipId={clip.id} path="car.pos" variant="inspector" />
    {drive && <PropLine clipId={clip.id} path="car.speed" variant="inspector" />}
    {(drive || step) && <FieldRow label="Направление"><Button data-carousel-direction="" title="Сменить направление" className="!px-3 !py-0.5 !text-[12px]" onClick={() => writeProp(clip.id, directionPath, direction === 0 ? -1 : -direction)}>{direction < 0 ? '←' : '→'} ⇄</Button></FieldRow>}
    {step && <>
      {['car.stand', 'car.travel'].map(path => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />)}
      <StepEase clip={clip} />
      {['car.bounce', 'car.step'].map(path => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />)}
    </>}
    {drive && ['car.accel', 'car.brake'].map(path => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />)}
    <Disclosure title="Появление и уход" defaultOpen={false}>
      {(['enter', 'exit'] as const).map(edge => <div key={edge} data-carousel-edge={edge} className="mb-2">
        <FieldRow label={edge === 'enter' ? 'Появление' : 'Уход'}><Select value={car[edge] ?? 'none'} onChange={e => patchCarousel(clip.id, { [edge]: e.target.value })}>{EDGES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></FieldRow>
        {car[edge] && car[edge] !== 'none' && <PropLine clipId={clip.id} path={edge === 'enter' ? 'car.inDur' : 'car.outDur'} variant="inspector" />}
      </div>)}
      {((car.enter && car.enter !== 'none') || (car.exit && car.exit !== 'none')) && <PropLine clipId={clip.id} path="car.stagger" variant="inspector" />}
    </Disclosure>
  </fieldset>
}
