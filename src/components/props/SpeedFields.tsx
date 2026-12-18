/// Раздел «Скорость» у видео, звука и составного клипа: ползунок, готовые значения, длина и «Сохранять тон».
/// Ползунок — по октавам: 1× посередине, вдвое быстрее и вдвое медленнее на одном расстоянии от неё.
import type { CSSProperties } from 'react'
import { useEditor } from '../../store/editor'
import { compoundParts, isCompound } from '../../lib/compound'
import { hasSound, SPEED_MAX, SPEED_MIN } from '../../lib/project'
import { selectedClips } from '../../lib/selection'
import { hasSpeed, setKeepPitch, setSpeed, soundOf, speedFor, speedLabel, speedPart, SPEEDS } from '../../lib/speed'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, SourceClip } from '../../lib/types'
import { FieldRow, Section, Segmented, Toggle } from '../ui/controls'
import { TbSpeed } from '../ui/icons'
import { NumberField } from '../ui/NumberField'
import { TimecodeInput } from '../ui/TimecodeInput'

const OCTAVES = Math.log2(SPEED_MAX / SPEED_MIN)
const toSlider = (v: number) => Math.log2(v / SPEED_MIN) / OCTAVES
/** Рядом с готовым значением ползунок встаёт ровно на него */
const fromSlider = (x: number) => {
  const v = SPEED_MIN * 2 ** (x * OCTAVES)
  return SPEEDS.find((s) => Math.abs(Math.log2(v / s)) < 0.07) ?? Math.round(v * 100) / 100
}

export function SpeedSection({ clip }: { clip: Clip }) {
  const part = useEditor((s) => speedPart(s.clips, clip))
  return part ? <SpeedFields clip={clip} part={part} /> : null
}

function SpeedFields({ clip, part }: { clip: Clip; part: SourceClip }) {
  const fps = useEditor((s) => s.project.fps) || 30
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  // Свой звук, звук частей или отделённый звук этого видео
  const sound = useEditor((s) => (isCompound(clip) ? compoundParts(s.clips, clip) : [part]).some((c) => hasSound(c, s.assets) || soundOf(s.clips, c).length > 0))
  const fileFps = useEditor((s) => {
    const a = s.assets[part.assetId]
    return part.kind === 'video' && a?.kind === 'video' ? a.fps : 0
  })
  const { speed } = part
  const ids = () => {
    const { clips } = useEditor.getState()
    return selectedClips(clip.id).filter((c) => hasSpeed(clips, c)).map((c) => c.id)
  }
  const set = (v: number) => setSpeed(ids(), v)
  const preset = SPEEDS.find((v) => Math.abs(v - speed) < 0.004)
  return (
    <Section title="Скорость" icon={<TbSpeed size={16} strokeWidth={1.75} />} right={
      // Число в заголовке: видно и у свёрнутого раздела
      <span data-speed-value="" className="contents">
        <NumberField value={speed} log digits={2} unit="×" min={SPEED_MIN} max={SPEED_MAX} disabled={locked} onChange={set} />
      </span>
    }>
      <input data-speed="" type="range" className="range block" aria-label="Скорость" title="Двойной клик — обычная скорость" min={0} max={1} step={0.001} value={toSlider(speed)} disabled={locked}
        style={{ '--p': `${toSlider(speed) * 100}%` } as CSSProperties} onChange={(e) => set(fromSlider(Number(e.target.value)))} onDoubleClick={() => set(1)} />
      <Segmented size="sm" value={String(preset)} options={SPEEDS.map((v) => ({ value: String(v), label: speedLabel(v), disabled: locked }))} onChange={(v) => set(Number(v))} />
      <div>
        <FieldRow label="Длина" title="Сколько клип займёт на таймлайне: скорость подберётся сама">
          <span data-speed-length="" className="contents">
            <TimecodeInput value={clip.duration} fps={fps} min={1 / fps} disabled={locked} onChange={(t) => set(speedFor(useEditor.getState().clips, clip, t, fps))} />
          </span>
        </FieldRow>
        {sound && preset !== 1 && (
          <Toggle row checked={part.keepPitch} disabled={locked} onChange={(on) => setKeepPitch(ids(), on)} label="Сохранять тон" data={{ 'data-keep-pitch': '' }}
            hint={part.keepPitch ? undefined : speed > 1 ? 'Звук быстрее и выше, как у плёнки' : 'Звук медленнее и ниже, как у плёнки'} />
        )}
      </div>
      {speed < 1 && fileFps > 0 && fileFps * speed < fps * 0.99 && <p data-speed-hint="" className="text-[11px] leading-snug text-dim">{repeatHint(fileFps, fps)}</p>}
    </Section>
  )
}

/** Замедленному видео не хватает кадров: честно, до какой скорости движение ровное. */
function repeatHint(file: number, fps: number) {
  const smooth = fps / file
  return smooth < 0.99 ? `Движение плавное до ${speedLabel(Math.ceil(smooth * 100) / 100)}, медленнее кадры повторяются` : `В файле ${Math.round(file)} к/с — кадры повторяются. Плавнее — снимать 60 или 120 к/с`
}
