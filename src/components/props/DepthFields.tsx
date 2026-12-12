/// Блок «Глубина» (3D-слой, папка, карусель) и «Края» карусели.
import { patchCarousel } from '../../lib/carousel/actions'
import { depthUsed } from '../../lib/depth'
import { effectiveLocked } from '../../lib/tree'
import { patchSelectedClips } from '../../lib/selectionActions'
import { useEditor } from '../../store/editor'
import type { Clip, GroupClip } from '../../lib/types'
import { Disclosure, FieldRow, Segmented, Toggle } from '../ui/controls'
import { PropLine } from './PropControls'

const LOOK = ['depth.near', 'depth.far', 'depth.maxBlur', 'depth.chroma', 'depth.stretch', 'depth.dim']
const EDGES = ['car.edgeZone', 'car.edgeFlare', 'car.edgeSmear', 'car.edgeFringe', 'car.edgeBlur']

/** Свойство включено: не ноль или с ключами. */
const on = (c: Clip, path: string) => { const p = c.props[path]; return !!p && (p.keys.length > 0 || (p.v as number) > 0) }

export function DepthFields({ clip }: { clip: Clip }) {
  const locked = useEditor(s => effectiveLocked(s.clips, clip)), camera = useEditor(s => s.clips.some(c => c.kind === 'focus'))
  if (!clip.props['depth.dark']) return null
  const car = clip.kind === 'group' ? clip.carousel : null
  const line = (path: string) => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />
  return <div className="min-w-0" data-depth-block="">
    <Disclosure title="Глубина" defaultOpen={depthUsed(clip)}>
      <fieldset disabled={locked}>
        {line('depth.farColor')}
        {line('depth.dark')}
        {line('depth.colorEnd')}
        {line('depth.fog')}
        {on(clip, 'depth.fog') && line('depth.fogColor')}
        {line('depth.bright')}
        {camera && <FieldRow label="Размытие" title="Есть слой «Фокус камеры»: размытие по глубине общее для всей сцены. «Своё» — размытие этого блока">
          <span data-depth-camera=""><Segmented size="xs" value={clip.depthFocus} onChange={depthFocus => patchSelectedClips(clip.id, () => ({ depthFocus }))}
            options={[{ value: 'camera', label: 'От камеры', title: 'Резкость как у всей сцены: фокус камеры' }, { value: 'own', label: 'Своё', title: 'Своё размытие и фокус этого блока' }]} /></span>
        </FieldRow>}
        {!(camera && clip.depthFocus !== 'own') && line('depth.blur')}
        {!(camera && clip.depthFocus !== 'own') && on(clip, 'depth.blur') && <>
          {line('depth.zone')}
          {car && <FieldRow label="Фокус">
            <span data-depth-focus=""><Segmented size="xs" value={car.focus ?? 'main'} onChange={focus => patchCarousel(clip.id, { focus })}
              options={[{ value: 'main', label: 'На главной', title: 'Резкая главная карточка, фокус едет вместе с ней' }, { value: 'free', label: 'Своя', title: 'Своя глубина: ручка фокуса на холсте' }]} /></span>
          </FieldRow>}
          {(!car || car.focus === 'free') && line('depth.focus')}
          <Disclosure title="Вид размытия" defaultOpen={false}>{LOOK.map(line)}</Disclosure>
        </>}
      </fieldset>
    </Disclosure>
  </div>
}

export function EdgeFields({ clip, locked }: { clip: GroupClip; locked: boolean }) {
  const car = clip.carousel!
  return <div className="min-w-0" data-carousel-edges="">
    <Disclosure title="Края" defaultOpen={car.edges === true}>
      <fieldset disabled={locked}>
        <span data-carousel-edges-on=""><Toggle row label="Вспышка, смаз и кайма к краям" checked={car.edges === true} onChange={edges => patchCarousel(clip.id, { edges })} /></span>
        {car.edges && EDGES.map(path => <PropLine key={path} clipId={clip.id} path={path} variant="inspector" />)}
      </fieldset>
    </Disclosure>
  </div>
}
