/// Оформление второй строки субтитров.
import { fontDef } from '../../lib/fonts'
import { TITLE_PAIRS } from '../../lib/titlePairs'
import type { TextClip } from '../../lib/types'
import { FieldRow, Select, Toggle } from '../ui/controls'
import { FontPicker } from './FontPicker'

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
