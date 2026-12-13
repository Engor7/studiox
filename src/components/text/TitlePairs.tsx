/// Карточки рисует тот же растр, что и кадр, включая прозрачный просвет.
import { useEffect, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { newTextClip } from '../../lib/project'
import { ensureFonts } from '../../lib/text'
import { fontDef } from '../../lib/fonts'
import { TITLE_PAIRS, type TitlePair } from '../../lib/titlePairs'
import type { TextClip } from '../../lib/types'
import { textParams } from '../../render/text'
import { rasterAnimatedText } from '../../render/textAnimation'
import { FieldRow, Select, Toggle } from '../ui/controls'
import { FontPicker } from './FontPicker'

function Sample({ pair }: { pair: TitlePair }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const clip = newTextClip(useEditor.getState().project, 0, { ...pair.fields, text: 'ЛЕТО\nв городе' }, { ...pair.values, fontSize: 100 })
    void ensureFonts([clip]).then(() => {
      const canvas = ref.current
      if (!canvas) return
      const r = rasterAnimatedText(clip, textParams(clip, 0, 30), 1, null, 320, 140)
      if (!r) return
      const k = Math.min(290 / r.canvas.width, 120 / r.canvas.height)
      const w = k * r.canvas.width, h = k * r.canvas.height
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, 320, 140)
      ctx.drawImage(r.canvas, (320 - w) / 2, (140 - h) / 2, w, h)
    })
  }, [pair])
  return <canvas ref={ref} width={320} height={140} className="w-full" />
}

export function PairCards({ apply }: { apply: (pair: TitlePair) => void }) {
  return <div className="grid grid-cols-2 gap-1.5">
    {TITLE_PAIRS.map(pair => <button key={pair.id} type="button" data-title-pair={pair.id} onClick={() => apply(pair)}
      className="bg-field pb-1 text-[11px] text-muted ring-1 ring-line hover:text-fg hover:ring-accent"
      title={pair.fields.fontFamily + ' + ' + pair.fields.accent.fontFamily}>
      <Sample pair={pair} />{pair.name}
    </button>)}
  </div>
}

export function AccentFields({ accent, change, prop }: {
  accent: TextClip['accent']; change: (a: TextClip['accent']) => void; prop: (path: string) => React.ReactNode
}) {
  const font = accent && fontDef(accent.fontFamily)
  return <>
    <Toggle row label="Подпись внахлёст" checked={!!accent} onChange={on => change(on ? TITLE_PAIRS[0].fields.accent : null)} />
    {accent && font && <>
      <FieldRow label="Подпись"><div className="w-[165px]"><FontPicker className="w-full" value={accent.fontFamily}
        onPick={f => change({ fontFamily: f.family, fontWeight: f.weights.includes(accent.fontWeight) ? accent.fontWeight : f.weights.at(-1)!, italic: !!f.italic && accent.italic })} /></div></FieldRow>
      <FieldRow label="Начертание"><Select className="w-[80px]" value={accent.fontWeight} disabled={font.weights.length < 2}
        onChange={e => change({ ...accent, fontWeight: Number(e.target.value) })}>
        {font.weights.map(w => <option key={w} value={w}>{w}</option>)}
      </Select></FieldRow>
      {font.italic && <Toggle row label="Курсив подписи" checked={accent.italic} onChange={italic => change({ ...accent, italic })} />}
      {prop('accentColor')}{prop('accentSize')}{prop('accentOverlap')}{prop('accentGap')}
    </>}
  </>
}
