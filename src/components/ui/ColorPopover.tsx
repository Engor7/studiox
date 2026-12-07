/// Общее окно цвета. В документ уходят только компоненты, которые действительно правят.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Pipette } from 'lucide-react'
import { clamp01, formatColor, hslToRgb, hsvToRgb, parseColor, rgbToHsl, rgbToHsv, type ColorFormat, type ColorSpace } from '../../lib/color'
import { checkpoint } from '../../lib/history'
import { colorToCss } from '../../lib/props'
import type { Color } from '../../lib/types'
import { useEditor } from '../../store/editor'
import { NumberField } from './NumberField'
import { Select, cx } from './controls'
import { usePointerDrag, type DragPoint } from './usePointerDrag'

const checker = 'repeating-conic-gradient(#73737c 0 25%, #37373f 0 50%) 0 0 / 8px 8px'
const RGB = [0, 1, 2]
type Change = (color: Color, components?: number[]) => void
const atomic = (fn: () => void) => { checkpoint(); fn(); checkpoint() }

export function ColorSwatch({ value, className }: { value: Color; className?: string }) {
  return <span data-color-swatch="" className={cx('relative inline-block h-[14px] w-[18px] shrink-0 overflow-hidden rounded-[3px] ring-1 ring-white/20 light:ring-black/20', className)} style={{ background: checker }}>
    <span className="absolute inset-0" style={{ background: colorToCss(value) }} />
  </span>
}

export function ColorValue({ value, onChange, disabled, showHex = true, alpha = false, header, label, background, hideAlpha, onOpenChange }: { value: Color; onChange: Change; disabled?: boolean; showHex?: boolean; alpha?: boolean; header?: ReactNode; label?: string; background?: string; hideAlpha?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false), [focusHex, setFocusHex] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null), id = useId()
  useEffect(() => {
    const other = (e: Event) => { if ((e as CustomEvent).detail !== id) setOpen(false) }
    window.addEventListener('studiox:color-open', other)
    return () => window.removeEventListener('studiox:color-open', other)
  }, [id])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  useEffect(() => { onOpenChange?.(open && !disabled); return () => onOpenChange?.(false) }, [open, disabled, onOpenChange])
  return <div data-color-value="" className="flex items-center gap-1.5">
    <button ref={anchor} type="button" data-color-trigger="" title="Выбрать цвет" aria-label={`Выбрать цвет ${formatColor(value)}`} aria-haspopup="dialog" aria-expanded={open && !disabled} disabled={disabled}
      onPointerDown={e => e.stopPropagation()} onClick={e => {
        setFocusHex(!!(e.target as HTMLElement).closest('[data-color-hex]'))
        window.dispatchEvent(new CustomEvent('studiox:color-open', { detail: id }))
        setOpen(!open)
      }} className="flex h-[22px] shrink-0 items-center gap-1.5 rounded px-1.5 hover:bg-hover disabled:opacity-50">
      {background ? <span data-gradient-swatch="" className="h-[14px] w-[26px] rounded-[3px] ring-1 ring-white/20 light:ring-black/20" style={{ background }} /> : <ColorSwatch value={alpha ? value : [value[0], value[1], value[2], 1]} />}
      {showHex && (label ? <span className="text-[10.5px] text-muted">{label}</span> : <span data-color-hex="" className="font-mono text-[10.5px] text-muted">{formatColor(value)}</span>)}
    </button>
    {alpha && !hideAlpha && <span data-color-alpha=""><NumberField strict value={value[3]} min={0} max={1} step={0.005} mul={100} unit="%" digits={0} disabled={disabled} title="Непрозрачность цвета · тяни или введи процент" onChange={a => onChange([value[0], value[1], value[2], a], [3])} /></span>}
    {open && !disabled && <ColorPopover anchor={anchor} value={value} onChange={onChange} alpha={alpha} focusHex={focusHex} header={header} onClose={() => setOpen(false)} />}
  </div>
}

export function ColorPopover({ anchor, value, onChange, alpha, focusHex, header, onClose }: { anchor: RefObject<HTMLElement | null>; value: Color; onChange: Change; alpha: boolean; focusHex: boolean; header?: ReactNode; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null)
  const [at, setAt] = useState({ left: 8, top: 8, side: 'below' })
  const [format, setFormat] = useState<ColorFormat>(() => {
    if (focusHex) return 'HEX'
    const saved = localStorage.getItem('studiox-color-format')
    return saved === 'RGB' || saved === 'HSL' ? saved : 'HEX'
  })
  const [hsv, setHsv] = useState(() => rgbToHsv(value))
  const [hsl, setHsl] = useState(() => rgbToHsl(value))
  const [draft, setDraft] = useState<string | null>(null)
  const eyedropper = useRef<AbortController | null>(null)
  const clips = useEditor(s => s.clips), background = useEditor(s => s.project.background)
  const colors: Color[] = [], seen = new Set<string>()
  const addColor = (color: Color) => {
    const key = formatColor(color, 'HEX', true)
    if (!seen.has(key) && colors.length < 16) { seen.add(key); colors.push(color) }
  }
  if (background !== 'transparent') { const parsed = parseColor(background); if (parsed) addColor(parsed.color) }
  for (const clip of clips) for (const prop of Object.values(clip.props)) {
    for (const c of [prop.v, ...prop.keys.map(k => k.v)]) if (Array.isArray(c) && c.length === 4 && c.every(v => typeof v === 'number')) addColor(c as Color)
  }

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect(), p = panel.current
      if (!r || !p) return
      const height = p.offsetHeight, below = r.bottom + 6 + height <= window.innerHeight - 8
      setAt({ left: Math.max(8, Math.min(r.right - p.offsetWidth, window.innerWidth - p.offsetWidth - 8)), top: Math.max(8, Math.min(below ? r.bottom + 6 : r.top - height - 6, window.innerHeight - height - 8)), side: below ? 'below' : 'above' })
    }
    place()
    const observer = new ResizeObserver(place)
    if (panel.current) observer.observe(panel.current)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [anchor])

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (panel.current?.contains(e.target as Node) || anchor.current?.contains(e.target as Node) || (header && (e.target as Element).closest('[data-gradient-overlay]'))) return
      // Сначала blur: после размонтирования текстовое поле уже не сможет применить ввод.
      if (document.activeElement instanceof HTMLInputElement && panel.current?.contains(document.activeElement)) document.activeElement.blur()
      onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.target instanceof HTMLInputElement) return
      e.stopImmediatePropagation()
      onClose()
      anchor.current?.focus()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [anchor, onClose, header])
  useEffect(() => () => eyedropper.current?.abort(), [])
  useEffect(() => {
    if (focusHex) { input.current?.focus(); input.current?.select() }
    else panel.current?.focus()
  }, [focusHex])
  useLayoutEffect(() => {
    setHsv(prev => {
      const rgb = hsvToRgb(prev)
      if (rgb.slice(0, 3).every((v, i) => Math.abs(v - value[i]) < 1e-8)) return prev
      const next = rgbToHsv(value)
      return [next[1] ? next[0] : prev[0], next[1], next[2]]
    })
    setHsl(prev => {
      if (hslToRgb(prev).slice(0, 3).every((v, i) => Math.abs(v - value[i]) < 1e-8)) return prev
      const next = rgbToHsl(value)
      return [next[1] ? next[0] : prev[0], next[2] === 0 || next[2] === 1 ? prev[1] : next[1], next[2]]
    })
    setDraft(null)
  }, [value[0], value[1], value[2], value[3]])

  const applyText = (text: string) => {
    const parsed = parseColor(text, value[3])
    if (!parsed) return false
    if (!alpha) parsed.color[3] = value[3]
    atomic(() => onChange(parsed.color, alpha ? parsed.components : RGB))
    setDraft(null)
    return true
  }
  const paste = (text: string) => /^(?:#|rgb\(|hsl\()/i.test(text.trim()) && applyText(text)
  const updateHsv = (next: ColorSpace) => {
    const color = hsvToRgb(next, value[3]), converted = rgbToHsl(color)
    setHsv(next)
    setHsl(prev => [next[0], converted[2] === 0 || converted[2] === 1 ? prev[1] : converted[1], converted[2]])
    onChange(color, RGB)
  }
  const invalid = draft !== null && !parseColor(draft, value[3])
  const EyeDropper = (window as unknown as { EyeDropper?: new () => { open: (options: { signal: AbortSignal }) => Promise<{ sRGBHex: string }> } }).EyeDropper

  return createPortal(<div ref={panel} data-color-popover="" data-side={at.side} role="dialog" aria-label="Цвет" tabIndex={-1}
    className="scroll-thin fixed z-[120] w-[240px] max-w-[calc(100vw-16px)] space-y-2.5 overflow-y-auto rounded-lg border border-line-strong bg-panel p-3 text-fg shadow-2xl outline-none"
    style={{ left: at.left, top: at.top, maxHeight: 'calc(100vh - 16px)' }}
    onPointerDown={e => e.stopPropagation()} onKeyDown={e => { if (!(e.metaKey || e.ctrlKey) || e.code !== 'KeyZ' || e.target instanceof HTMLInputElement) e.stopPropagation() }}>
    {header}
    <ColorTrack kind="sv" value={value} hsv={hsv} onHsv={updateHsv} onChange={onChange} />
    <div className="flex items-center gap-2">
      {EyeDropper && <button type="button" data-color-eyedropper="" aria-label="Пипетка" title="Выбрать цвет с экрана" className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg" onClick={async () => {
        eyedropper.current?.abort()
        const controller = new AbortController()
        eyedropper.current = controller
        try {
          const result = await new EyeDropper().open({ signal: controller.signal })
          if (!controller.signal.aborted) applyText(result.sRGBHex)
        } catch { /* Отмена системной пипетки оставляет текущий цвет. */ }
      }}><Pipette size={16} /></button>}
      <div className="min-w-0 flex-1 space-y-2.5">
        <ColorTrack kind="hue" value={value} hsv={hsv} onHsv={updateHsv} onChange={onChange} />
        {alpha && <ColorTrack kind="alpha" value={value} hsv={hsv} onHsv={updateHsv} onChange={onChange} />}
      </div>
    </div>
    <div className="flex h-6 items-center gap-1.5">
      <Select data-color-format="" aria-label="Формат цвета" value={format} className="w-[59px]" onChange={e => { const f = e.target.value as ColorFormat; setFormat(f); setDraft(null); localStorage.setItem('studiox-color-format', f) }}>
        <option>HEX</option><option>RGB</option><option>HSL</option>
      </Select>
      {format === 'HEX' ? <input ref={input} data-color-input="" aria-label="Значение цвета" aria-invalid={invalid} spellCheck={false} value={draft ?? formatColor(value)}
        onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft !== null) applyText(draft) }}
        onPaste={e => { const text = e.clipboardData.getData('text'); if (parseColor(text, value[3])) { e.preventDefault(); applyText(text) } }}
        onKeyDown={e => { e.stopPropagation(); if (e.code === 'Enter' && parseColor(e.currentTarget.value, value[3])) e.currentTarget.blur(); if (e.code === 'Escape') { if (draft !== null) setDraft(null); else { onClose(); anchor.current?.focus() } } }}
        className={cx('h-6 w-0 min-w-0 flex-1 rounded bg-bg px-1.5 font-mono text-[11px] ring-1 outline-none focus:ring-accent/70', invalid ? 'ring-red-400 focus:ring-red-400' : 'ring-line')} />
        : <div data-color-channels="" className="flex min-w-0 flex-1 justify-between gap-0.5">
          {(format === 'RGB' ? value.slice(0, 3).map(v => v * 255) : [hsl[0], hsl[1] * 100, hsl[2] * 100]).map((v, i) => <span key={`${format}${i}`} className="min-w-0" data-color-channel={i}>
            <NumberField strict value={v} min={0} max={format === 'RGB' ? 255 : i === 0 ? 360 : 100} step={1} digits={0} title={(format === 'RGB' ? ['R', 'G', 'B'] : ['H', 'S', 'L'])[i]} onPaste={paste} onChange={n => atomic(() => {
              if (format === 'RGB') { const c: Color = [...value]; c[i] = n / 255; onChange(c, RGB) }
              else {
                // У белого и чёрного RGB теряет H и S: сохраняем их до следующей правки светлоты.
                const c: ColorSpace = [...hsl]; c[i] = i ? n / 100 : n
                const color = hslToRgb(c, value[3]), converted = rgbToHsv(color)
                setHsl(c); setHsv([c[0], converted[1], converted[2]])
                onChange(color, RGB)
              }
            })} />
          </span>)}
        </div>}
      {alpha && <span data-color-opacity="" className="shrink-0"><NumberField strict value={value[3]} min={0} max={1} step={0.01} mul={100} unit="%" digits={0} title="Непрозрачность" onPaste={paste} onChange={a => atomic(() => onChange([value[0], value[1], value[2], a], [3]))} /></span>}
    </div>
    {colors.length > 0 && <div data-project-colors="" className="flex flex-wrap gap-1.5 border-t border-line pt-2.5" aria-label="Цвета проекта">
      {colors.map(c => <button type="button" key={formatColor(c, 'HEX', true)} title={formatColor(c, 'HEX', alpha)} aria-label={`Цвет проекта ${formatColor(c, 'HEX', alpha)}`} onClick={() => atomic(() => onChange([c[0], c[1], c[2], value[3]], RGB))} className="flex h-[21px] w-[21px] items-center justify-center rounded-full ring-1 ring-transparent hover:ring-accent">
        <ColorSwatch value={alpha ? c : [c[0], c[1], c[2], 1]} className="h-[17px] w-[17px] rounded-full" />
      </button>)}
    </div>}
  </div>, document.body)
}

function ColorTrack({ kind, value, hsv, onHsv, onChange }: { kind: 'sv' | 'hue' | 'alpha'; value: Color; hsv: ColorSpace; onHsv: (hsv: ColorSpace) => void; onChange: Change }) {
  const track = useRef<HTMLDivElement>(null)
  const apply = (point: DragPoint, r: DOMRect, base: ColorSpace) => {
    const x = clamp01((point.clientX - r.left) / r.width), y = clamp01((point.clientY - r.top) / r.height)
    if (kind === 'sv') onHsv([base[0], x, 1 - y])
    else if (kind === 'hue') onHsv([x * 360, base[1], base[2]])
    else onChange([value[0], value[1], value[2], x], [3])
  }
  const drag = usePointerDrag({ immediate: true, start: () => ({ rect: track.current!.getBoundingClientRect(), hsv }), move: (p, d) => apply(p, d.rect, d.hsv) })
  const background = kind === 'sv' ? `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), ${colorToCss(hsvToRgb([hsv[0], 1, 1]))}`
    : kind === 'hue' ? 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)'
      : `linear-gradient(to right, transparent, ${colorToCss([value[0], value[1], value[2], 1])}), ${checker}`
  return <div ref={track} data-color-track={kind} role="slider" tabIndex={0} aria-label={kind === 'sv' ? 'Насыщенность и яркость' : kind === 'hue' ? 'Оттенок' : 'Прозрачность'} aria-valuemin={0} aria-valuemax={kind === 'hue' ? 360 : 100} aria-valuenow={kind === 'hue' ? hsv[0] : (kind === 'alpha' ? value[3] : hsv[1]) * 100}
    className={cx('relative touch-none cursor-crosshair ring-1 ring-white/10 light:ring-black/10 outline-none focus-visible:ring-accent', kind === 'sv' ? 'h-[144px] w-full rounded' : 'h-[18px] w-full rounded-[5px]')}
    style={{ background } as CSSProperties} {...drag} onPointerDown={e => { e.currentTarget.focus(); drag.onPointerDown(e) }} onKeyDown={e => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) return
      e.preventDefault(); e.stopPropagation()
      const step = (e.shiftKey ? 10 : 1) * (e.code === 'ArrowLeft' || e.code === 'ArrowDown' ? -1 : 1)
      atomic(() => {
        if (kind === 'alpha') onChange([value[0], value[1], value[2], clamp01(value[3] + step / 100)], [3])
        else if (kind === 'hue') onHsv([Math.min(360, Math.max(0, hsv[0] + step)), hsv[1], hsv[2]])
        else onHsv([hsv[0], clamp01(hsv[1] + (e.code === 'ArrowLeft' || e.code === 'ArrowRight' ? step / 100 : 0)), clamp01(hsv[2] + (e.code === 'ArrowUp' || e.code === 'ArrowDown' ? step / 100 : 0))])
      })
    }}>
    <span className={cx('pointer-events-none absolute -translate-x-1/2', kind === 'sv' ? 'h-[10px] w-[10px]' : 'h-[14px] w-[14px]', '-translate-y-1/2 rounded-full border-[1.5px] border-white shadow-[0_0_2px_1px_#0009]')} style={{ left: `${(kind === 'sv' ? hsv[1] : kind === 'hue' ? hsv[0] / 360 : value[3]) * 100}%`, top: kind === 'sv' ? `${(1 - hsv[2]) * 100}%` : '50%' }} />
  </div>
}
