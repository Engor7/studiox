/// Слой «Модель» в инспекторе: готовые подачи, «Вращать», анимация файла, окружение и пол.
/// Числа — обычные свойства с секундомером и ключами; скорость вращения — в поведении у «Поворота на месте».
import { useEditor } from '../../store/editor'
import { modelAnimations } from '../../lib/model3d'
import { applyModelShow, MODEL_ENVS, MODEL_LOOPS, MODEL_SHOWS, modelSpin, toggleModelSpin } from '../../lib/modelShow'
import { patchSelectedClips } from '../../lib/selectionActions'
import { effectiveLocked } from '../../lib/tree'
import type { ModelClip, ModelEnv, ModelLoop } from '../../lib/types'
import { FieldRow, Segmented, Select, Toggle, cx } from '../ui/controls'
import { PropLine } from './PropControls'

const patch = (clip: ModelClip, p: Partial<ModelClip>) => patchSelectedClips(clip.id, (c) => (c.kind === 'model' ? p : null))

export function ModelFields({ clip }: { clip: ModelClip }) {
  const fps = useEditor((s) => s.project.fps) || 30
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  // Список анимаций появляется, когда файл разобран: подписка на файлы проекта перерисует карточку
  useEditor((s) => s.assets[clip.assetId])
  const anims = modelAnimations(clip.assetId)
  const line = (path: string) => <PropLine clipId={clip.id} path={path} variant="inspector" />
  return <fieldset disabled={locked} data-model-fields="" className="min-w-0">
    <FieldRow label="Показ">
      <div data-model-shows="" className="flex gap-1">
        {MODEL_SHOWS.map((s) => <button key={s.id} type="button" data-model-show={s.id} title={s.title}
          className="rounded-md bg-bg px-2 py-[3px] text-[11.5px] text-muted ring-1 ring-line transition-colors hover:text-fg hover:ring-accent/50"
          onClick={() => applyModelShow(clip.id, s.id, fps)}>{s.name}</button>)}
      </div>
    </FieldRow>
    <div data-model-spin="">
      <Toggle row checked={!!modelSpin(clip)} onChange={() => toggleModelSpin(clip.id)} label="Вращать" />
    </div>
    {line('turn')}

    {anims.length > 0 && <div data-model-anim-block="" className="mt-2 border-t border-line pt-1">
      <FieldRow label="Анимация">
        <Select data-model-anim="" aria-label="Анимация" className="w-[150px]" value={clip.anim ?? ''} onChange={(e) => patch(clip, { anim: e.target.value || null })}>
          <option value="">Нет</option>
          {anims.map((a) => <option key={a.name} value={a.name}>{a.name} · {a.duration.toFixed(1).replace('.', ',')} с</option>)}
        </Select>
      </FieldRow>
      {clip.anim && <>
        {line('animSpeed')}
        {line('animStart')}
        <FieldRow label="Повтор">
          <div data-model-loop="">
            <Segmented<ModelLoop> size="xs" value={clip.animLoop} onChange={(animLoop) => patch(clip, { animLoop })} options={MODEL_LOOPS.map((l) => ({ value: l.id, label: l.name }))} />
          </div>
        </FieldRow>
      </>}
    </div>}

    <div className="mt-2 border-t border-line pt-1">
      <FieldRow label="Окружение">
        <Select data-model-env="" aria-label="Окружение" className="w-[150px]" value={clip.modelEnv} title={MODEL_ENVS.find((e) => e.id === clip.modelEnv)?.title}
          onChange={(e) => patch(clip, { modelEnv: e.target.value as ModelEnv })}>
          {MODEL_ENVS.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select>
      </FieldRow>
      {clip.modelEnv !== 'none' && <>
        {line('envLight')}
        {line('envTurn')}
      </>}
    </div>

    <div className={cx('mt-2 border-t border-line pt-1')} data-model-floor="">
      <Toggle row checked={clip.floor} onChange={(floor) => patch(clip, { floor })} label="Пол" />
      {clip.floor && <>
        <FieldRow label="Положение">
          <Select data-model-floor-space="" aria-label="Положение пола" className="w-[150px]" value={clip.floorSpace}
            onChange={(e) => patch(clip, { floorSpace: e.target.value as ModelClip['floorSpace'] })}>
            <option value="world">Внизу кадра</option>
            <option value="local">С объектом</option>
          </Select>
        </FieldRow>
        {line('floorDensity')}
        {line('floorSoft')}
        {line('floorLift')}
      </>}
    </div>
  </fieldset>
}
