/// Раздел «Звук» слоя: громкость и панорама с ключами, появление и затухание, «Выровнять», «Улучшить голос»,
/// стек звуковых эффектов. Индикатор уровня мастера — в шапке раздела, только пока идёт воспроизведение.
import { useEffect, useRef, useState } from 'react'
import { Gauge, Loader2, Mic } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { addSelectedVoiceChain } from '../../lib/effectSelection'
import { levelSelected } from '../../lib/loudness'
import { playback } from '../../lib/playback'
import { patchSelectedClips } from '../../lib/selectionActions'
import { hasSource } from '../../lib/project'
import { propDef } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { SourceClip } from '../../lib/types'
import { Button, FieldRow } from '../ui/controls'
import { NumberField } from '../ui/NumberField'
import { AudioEffectsPanel } from './EffectsPanel'
import { PropLine } from './PropControls'

function FadeRow({ clip, side, label }: { clip: SourceClip; side: 'fadeIn' | 'fadeOut'; label: string }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  return (
    <FieldRow label={label} title={side === 'fadeIn' ? 'Звук плавно нарастает от тишины в начале клипа' : 'Звук плавно уходит в тишину к концу клипа'}>
      <span data-fade={side} className="contents">
        <NumberField value={clip[side]} step={0.01} digits={2} unit=" с" min={0} max={clip.duration} disabled={locked}
          onChange={(v) => patchSelectedClips(clip.id, (c) => (hasSource(c) ? { [side]: Math.min(c.duration, Math.max(0, v)) } : null))} />
      </span>
    </FieldRow>
  )
}

const QUIET = -48
const toDb = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -Infinity)

/**
 * Уровень мастера: два канала, шкала −48…0 дБ, отметка пика держится секунду. Цвет — зелёный, у −6 дБ жёлтый,
 * у −1 дБ красный: так видно перегруз. Рисуется на холсте каждый кадр без перерисовки React.
 */
export function LevelMeter() {
  const playing = useEditor((s) => s.playing)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!playing) return
    const hold = [{ v: -Infinity, at: 0 }, { v: -Infinity, at: 0 }]
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const cv = ref.current
      if (!cv) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr)
      if (cv.width !== w) cv.width = w
      if (cv.height !== h) cv.height = h
      const g = cv.getContext('2d')!
      g.clearRect(0, 0, w, h)
      const now = performance.now()
      const bar = Math.floor((h - dpr) / 2)
      playback.levels().forEach((peak, i) => {
        const db = toDb(peak)
        const x = (d: number) => Math.round(Math.max(0, Math.min(1, (d - QUIET) / -QUIET)) * w)
        const y = i * (bar + dpr)
        g.fillStyle = '#ffffff14'
        g.fillRect(0, y, w, bar)
        g.fillStyle = db >= -1 ? '#f87171' : db >= -6 ? '#facc15' : '#4ade80'
        g.fillRect(0, y, x(db), bar)
        if (db >= hold[i].v || now - hold[i].at > 1000) hold[i] = { v: db, at: now }
        if (hold[i].v > QUIET) {
          g.fillStyle = hold[i].v >= -1 ? '#f87171' : '#ffffffcc'
          g.fillRect(Math.max(0, x(hold[i].v) - dpr), y, dpr, bar)
        }
      })
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [playing])
  if (!playing) return null
  return <canvas ref={ref} data-level-meter="" title="Уровень звука на выходе: левый и правый канал" className="h-[9px] w-[56px] rounded-[2px]" />
}

export function SoundFields({ clip }: { clip: SourceClip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const [leveling, setLeveling] = useState(false)
  const level = async () => {
    setLeveling(true)
    try {
      await levelSelected(clip.id)
    } finally {
      setLeveling(false)
    }
  }
  return (
    <>
      <div className="min-w-0">
        {['volume', 'pan'].filter((p) => propDef(p, clip.kind)).map((p) => (
          <div key={p} className="h-[28px]"><PropLine clipId={clip.id} path={p} variant="inspector" /></div>
        ))}
        <FadeRow clip={clip} side="fadeIn" label="Появление" />
        <FadeRow clip={clip} side="fadeOut" label="Затухание" />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <span data-sound-level="" className="contents">
          <Button className="!py-1.5 !text-[11px]" disabled={locked || leveling} onClick={() => void level()}
            title="Выставить громкость по настоящему звуку клипа: средняя −16 LUFS, пик не выше −1 дБ. Это обычное значение громкости, его можно менять дальше">
            {leveling ? <Loader2 size={12} className="animate-spin" /> : <Gauge size={12} />} Выровнять
          </Button>
        </span>
        <span data-voice-chain="" className="contents">
          <Button className="!py-1.5 !text-[11px]" disabled={locked} onClick={() => addSelectedVoiceChain(clip.id)}
            title="Добавить готовую цепочку: срез гула 80 Гц, чистка низкой середины, присутствие, компрессор и лимитер. Всё потом можно подвинуть">
            <Mic size={12} /> Улучшить голос
          </Button>
        </span>
      </div>
      <AudioEffectsPanel clip={clip} />
    </>
  )
}
