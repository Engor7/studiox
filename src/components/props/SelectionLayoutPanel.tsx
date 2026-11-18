import { useEffect, useState } from 'react'
import { useEditor } from '../../store/editor'
import { alignCandidates, boxBounds } from '../../lib/align'
import { changeSelectionLayout, LAYOUT_3D, RIBBON, layoutKindDefs, resizeSelected, type SelectionLayoutPatch } from '../../lib/layout'
import { stageBoxes } from '../../lib/layerOverlay'
import type { LayoutKind } from '../../lib/types'
import { Button, Disclosure, FieldRow, Select, Toggle } from '../ui/controls'
import { NumberField } from './PropControls'

export function SelectionLayoutPanel() {
  const clips = useEditor(s => s.clips)
  const selection = useEditor(s => s.selection)
  const time = useEditor(s => s.time)
  const options = useEditor(s => s.selectionLayout)
  const free = useEditor(s => s.space.mode !== 'frame')
  const [size, setSize] = useState({ width: 0, height: 0 })
  const candidates = alignCandidates(clips, selection, time)
  const active = selection.length === options.ids.length && selection.every(id => options.ids.includes(id))
  const kind = active ? options.kind : null
  useEffect(() => {
    let next = 0
    const frame = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => {
        const bounds = stageBoxes().filter(b => candidates.some(c => c.id === b.id)).map(boxBounds)
        setSize({ width: Math.max(0, ...bounds.map(b => b.x1 - b.x0)), height: Math.max(0, ...bounds.map(b => b.y1 - b.y0)) })
      })
    })
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(next) }
  }, [clips, selection, time])
  if (candidates.length < 2) return null
  return <div data-selection-layout="" className="space-y-1 border-b border-line px-4 py-3">
    <FieldRow label="Раскладка">
      <Select data-selection-layout-kind="" aria-label="Раскладка выделения" className="w-[160px]" value={kind ?? ''} disabled={free}
        onChange={e => void changeSelectionLayout({ kind: (e.target.value || null) as LayoutKind | null })}>
        <option value="">Свободно</option><option value="row">Ряд</option><option value="column">Колонка</option><option value="grid">Сетка</option>
        <option value="circle">Круг</option><option value="arc">Дуга</option><option value="spiral">Спираль</option><option value="stack">Стопка</option>
        <option value="ring">Кольцо 3D</option><option value="helix">Винт</option><option value="sphere">Сфера</option><option value="screen">Экран</option><option value="tunnel">Туннель</option>
      </Select>
    </FieldRow>
    {(!kind || ['row', 'column', 'grid', 'screen'].includes(kind)) && <FieldRow label={kind === 'grid' || kind === 'screen' ? 'Между столбцами' : 'Отступ'}>
      <span data-selection-layout-gap=""><NumberField value={options.gap} step={1} digits={1} min={-2000} max={4000} disabled={free}
        onChange={gap => void changeSelectionLayout({ gap })} /></span>
    </FieldRow>}
    {(kind === 'grid' || kind === 'screen') && <>
      <FieldRow label="Между рядами"><span data-selection-layout-gap-y=""><NumberField value={options.gapY} step={1} digits={1} min={-2000} max={4000} disabled={free}
        onChange={gapY => void changeSelectionLayout({ gapY })} /></span></FieldRow>
      <FieldRow label="Столбцов"><span data-selection-layout-cols=""><NumberField value={options.cols} step={1} digits={0} min={1} max={50} disabled={free}
        onChange={cols => void changeSelectionLayout({ cols: Math.round(cols) })} /></span></FieldRow>
    </>}
    {kind && ['circle', 'arc', 'spiral', ...LAYOUT_3D].includes(kind) && <FieldRow label="Поворот элементов">
      <Select data-selection-layout-orient="" aria-label="Поворот элементов выделения" className="w-[160px]" value={options.ribbon && RIBBON.includes(kind) || LAYOUT_3D.includes(kind) && options.orient !== 'none' ? 'radial' : options.orient} disabled={free || options.ribbon && RIBBON.includes(kind)}
        onChange={e => void changeSelectionLayout({ orient: e.target.value as typeof options.orient })}>
        {LAYOUT_3D.includes(kind) ? <><option value="none">Лицом к зрителю</option><option value="radial">По форме</option></>
          : <><option value="none">Не поворачивать</option><option value="tangent">По касательной</option><option value="radial">От центра</option></>}
      </Select>
    </FieldRow>}
    {kind && RIBBON.includes(kind) && <>
      <fieldset data-layout-ribbon="" disabled={free}>
        <Toggle row label="Лента" checked={options.ribbon} onChange={ribbon => void changeSelectionLayout({ ribbon })} />
      </fieldset>
      {options.ribbon && layoutKindDefs(kind).some(d => d.group === 'Лента') && <Disclosure title="Лента" defaultOpen={false}>
        {layoutKindDefs(kind).filter(d => d.group === 'Лента' && d.path !== 'lay.waveSpeed' && d.path !== 'lay.waveBySpeed').map(d => {
          const key = d.path.slice(4) as keyof SelectionLayoutPatch
          return <FieldRow key={key} label={d.label}>
            <span data-selection-layout-param={key}><NumberField value={options[key] as number} step={d.step} digits={d.digits}
              min={d.min} max={d.max} unit={d.type === 'angle' ? '°' : ''} disabled={free}
              onChange={n => void changeSelectionLayout({ [key]: n })} /></span>
          </FieldRow>
        })}
      </Disclosure>}
    </>}
    {kind && <Disclosure title="К краям" defaultOpen={false}>
      {layoutKindDefs(kind).filter(d => d.group === 'К краям').map(d => {
        const key = d.path.slice(4) as keyof SelectionLayoutPatch, mul = d.type === 'percent' ? 100 : 1
        return <FieldRow key={key} label={d.label}>
          <span data-selection-layout-param={key}><NumberField value={(options[key] as number) * mul} step={(d.step ?? 1) * mul} digits={d.digits}
            min={d.min === undefined ? undefined : d.min * mul} max={d.max === undefined ? undefined : d.max * mul}
            unit={d.type === 'percent' ? '%' : d.type === 'angle' ? '°' : ''} disabled={free}
            onChange={n => void changeSelectionLayout({ [key]: n / mul })} /></span>
        </FieldRow>
      })}
    </Disclosure>}
    {kind && layoutKindDefs(kind).filter(d => !d.group && !['lay.cell', 'lay.gap', 'lay.gapY', 'lay.cols'].includes(d.path)).map(d => {
      const key = d.path.slice(4) as keyof SelectionLayoutPatch, value = options[key]
      const mul = d.type === 'percent' ? 100 : 1
      return <FieldRow key={d.path} label={d.label}>
        {Array.isArray(value) ? value.slice(0, 2).map((v, i) => <span key={i} data-selection-layout-param={`${key}-${i}`}>
          <NumberField value={v} step={d.step} digits={d.digits} disabled={free} onChange={n => {
            const next = [...value]
            next[i] = n
            void changeSelectionLayout({ [key]: next })
          }} />
        </span>) : <span data-selection-layout-param={key}>
          <NumberField value={(value as number) * mul} step={(d.step ?? 1) * mul} digits={d.digits}
            unit={d.type === 'percent' ? '%' : d.type === 'angle' ? '°' : ''}
            min={d.min === undefined ? undefined : d.min * mul} max={d.max === undefined ? undefined : d.max * mul} disabled={free}
            onChange={n => void changeSelectionLayout({ [key]: n / mul })} />
        </span>}
      </FieldRow>
    })}
    <FieldRow label="Размер элементов">
      <span className="text-[10px] text-dim">Ш</span><span data-selection-layout-width=""><NumberField value={size.width} step={1} digits={1} min={1} disabled={free || !size.width}
        title="Максимальная ширина · ввод задаёт ширину каждому с сохранением пропорций" onChange={value => void resizeSelected('width', value)} /></span>
      <span className="ml-1 text-[10px] text-dim">В</span><span data-selection-layout-height=""><NumberField value={size.height} step={1} digits={1} min={1} disabled={free || !size.height}
        title="Максимальная высота · ввод задаёт высоту каждому с сохранением пропорций" onChange={value => void resizeSelected('height', value)} /></span>
    </FieldRow>
    <Button data-selection-layout-fit="" disabled={free || !size.width} className="w-full !py-1.5 !text-[11.5px]" title="Одинаковая ширина по самому широкому элементу · пропорции сохраняются"
      onClick={() => void resizeSelected('width')}>Один размер</Button>
  </div>
}
