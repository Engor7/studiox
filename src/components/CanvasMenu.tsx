/// Холст: кнопка в шапке и выпадающее окно с настройками кадра. Всё применяется сразу и отменяется через ⌘Z.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useEditor } from '../store/editor'
import { changeFps } from '../lib/edit'
import { CANVAS_MAX, CANVAS_MIN, FPS_OPTIONS, PROJECT_PRESETS, QUALITY_OPTIONS, customSize, outputSize, videoSize } from '../lib/project'
import { MAX_SHUTTER, MAX_TRAIL_FRAMES } from '../lib/types'
import { NumberField } from './props/PropControls'
import { FieldRow, Segmented, Disclosure, cx } from './ui/controls'
import { ColorValue } from './ui/ColorPopover'
import { colorToHex, hexToColor } from '../lib/props'

const BG_COLORS = ['#000000', '#ffffff', '#101014', '#ff4d6d', '#ffd60a', '#3ddc97', '#4361ee', 'transparent']
const CUSTOM = 'custom'

export function CanvasButton() {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={btn}
        type="button"
        data-canvas-btn=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Настройки холста"
        title="Настройки холста"
        onClick={() => setOpen(!open)}
        className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-raised hover:text-fg', open ? 'bg-raised text-fg' : 'text-muted')}
      >
        {/* andrsrxn/icons — Andrés Raxón: https://github.com/andrsrxn/icons/blob/main/LICENSE */}
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="m16 9.14l.93-.45c2.18-1.04 3.28-1.56 4.12-1.18a2 2 0 0 1 .49.3c.7.6.7 1.81.7 4.23c0 2.4 0 3.59-.7 4.18a2 2 0 0 1-.48.32c-.83.37-1.92-.13-4.09-1.13l-.97-.45" />
          <path fill="currentColor" d="M1.67 12c0-2.73 0-4.1.64-5.08a4 4 0 0 1 1.2-1.2c.99-.64 2.35-.64 5.07-.64h.69c2.72 0 4.08 0 5.07.64a4 4 0 0 1 1.2 1.2c.64.98.64 2.35.64 5.07s0 4.09-.64 5.08a4 4 0 0 1-1.2 1.2c-.99.63-2.35.63-5.07.63h-.69c-2.72 0-4.08 0-5.07-.63a4 4 0 0 1-1.2-1.2c-.64-1-.64-2.35-.64-5.08" opacity=".2" />
          <path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M8.77 18.92h.3c2.74 0 4.1 0 5.1-.64a4 4 0 0 0 1.19-1.19c.64-1 .64-2.36.64-5.09s0-4.1-.64-5.09a4 4 0 0 0-1.2-1.19c-.98-.64-2.35-.64-5.08-.64h-.3c-2.74 0-4.1 0-5.1.64A4 4 0 0 0 2.5 6.91c-.64 1-.64 2.36-.64 5.09s0 4.1.64 5.09a4 4 0 0 0 1.2 1.19c.98.64 2.35.64 5.08.64" />
        </svg>
      </button>
      {open && <CanvasPanel anchor={btn} onClose={() => setOpen(false)} />}
    </>
  )
}

function CanvasPanel({ anchor, onClose }: { anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: 0, top: 0 })

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r || !panel.current) return
      setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - panel.current.offsetWidth - 8)), top: r.bottom + 4 })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if ((e.target as Element).closest('[data-color-popover]')) return
      // Нажатие на кнопку закроет окно своим кликом, иначе оно тут же откроется снова
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.closest('[data-color-popover]')) active.blur()
        onClose()
      }
    }
    const key = (e: KeyboardEvent) => {
      // Esc в числовом поле отменяет ввод, окно закроет следующий
      if (e.code !== 'Escape' || e.target instanceof HTMLInputElement || document.querySelector('[data-color-popover]')) return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={panel}
      data-canvas-menu=""
      role="dialog"
      aria-label="Настройки холста"
      className="scroll-thin fixed z-[60] w-[min(440px,calc(100vw-16px))] space-y-3 overflow-y-auto rounded-lg bg-panel p-4 shadow-[0_16px_40px_-8px_#000] ring-1 ring-line-strong"
      style={{ left: at.left, top: at.top, maxHeight: `calc(100vh - ${at.top + 8}px)` }}
    >
      <FormatRow />
      <QualityRow />
      <PreviewRow />
      <FpsRow />
      <MatchVideo />
      <BackgroundRow />
      <MotionBlur />
    </div>,
    document.body,
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[56px_minmax(0,1fr)] gap-x-3">
      <span className="flex h-[29px] items-center text-[12px] text-fg/90">{label}</span>
      {children}
    </div>
  )
}

function FormatRow() {
  const project = useEditor((s) => s.project)
  const { width, height } = outputSize(project)
  const setProject = useEditor((s) => s.setProject)
  const [custom, setCustom] = useState(false)
  const preset = PROJECT_PRESETS.find((p) => p.width === project.width && p.height === project.height)
  const own = custom || !preset
  return (
    <Row label="Формат">
      <div className="min-w-0">
        <div data-canvas-format="">
          <Segmented
            size="sm"
            value={own ? CUSTOM : preset.label}
            onChange={(label) => {
              setCustom(label === CUSTOM)
              const p = PROJECT_PRESETS.find((x) => x.label === label)
              if (p) setProject({ width: p.width, height: p.height })
            }}
            options={[...PROJECT_PRESETS.map((p) => ({ value: p.label, label: p.label, title: p.title })), { value: CUSTOM, label: 'Свой', title: 'Свой размер кадра' }]}
          />
        </div>
        <div className="mt-1 flex h-[20px] items-center gap-1 text-[11px] text-dim tabular-nums" data-canvas-size="">
          {own ? (
            <>
              <span data-canvas-w="">
                <NumberField value={width} min={CANVAS_MIN} max={CANVAS_MAX} step={2} digits={0} onChange={(v) => setProject(customSize(project, v, height))} />
              </span>
              ×
              <span data-canvas-h="">
                <NumberField value={height} min={CANVAS_MIN} max={CANVAS_MAX} step={2} digits={0} onChange={(v) => setProject(customSize(project, width, v))} />
              </span>
            </>
          ) : (
            `${width}×${height}`
          )}
        </div>
      </div>
    </Row>
  )
}

function QualityRow() {
  const quality = useEditor((s) => s.project.quality)
  return (
    <Row label="Качество">
      <div data-canvas-quality="">
        <Segmented
          size="sm"
          value={String(quality)}
          onChange={(v) => useEditor.getState().setProject({ quality: Number(v) })}
          options={QUALITY_OPTIONS.map((q) => ({ value: String(q.value), label: q.label }))}
        />
      </div>
    </Row>
  )
}

function PreviewRow() {
  const quality = useEditor((s) => s.previewQuality)
  return (
    <Row label="Превью">
      <div data-canvas-preview="">
        <Segmented
          size="sm"
          value={String(quality)}
          onChange={(v) => useEditor.setState({ previewQuality: Number(v) as 1 | 0.5 | 0.25 })}
          options={[{ value: '1', label: 'Полное' }, { value: '0.5', label: '½' }, { value: '0.25', label: '¼' }]}
        />
      </div>
    </Row>
  )
}

function MatchVideo() {
  const project = useEditor((s) => s.project)
  const clips = useEditor((s) => s.clips)
  const assets = useEditor((s) => s.assets)
  const first = clips.find((c) => c.kind === 'video' && assets[c.assetId]?.kind === 'video')
  const a = first?.kind === 'video' ? assets[first.assetId] : null
  if (a?.kind !== 'video') return null
  const size = outputSize(project)
  const target = outputSize({ ...project, ...videoSize(a.width, a.height) })
  const fps = Math.min(120, Math.max(1, Math.round(a.fps)))
  if (size.width === target.width && size.height === target.height && project.fps === fps) return null
  return (
    <div className="pl-[68px]">
      <button
        type="button"
        data-canvas-match=""
        className="text-[12px] text-muted hover:text-fg"
        title={`${target.width}×${target.height} · ${fps} к/с`}
        onClick={() => {
          useEditor.getState().setProject(videoSize(a.width, a.height))
          changeFps(fps)
        }}
      >
        Как у видео
      </button>
    </div>
  )
}

function FpsRow() {
  const fps = useEditor((s) => s.project.fps)
  return (
    <Row label="Кадры">
      <div data-canvas-fps="">
        <Segmented
          size="sm"
          value={String(fps)}
          onChange={(v) => changeFps(Number(v))}
          options={FPS_OPTIONS.map((f) => ({ value: String(f), label: String(f), title: `${f} кадров в секунду` }))}
        />
      </div>
    </Row>
  )
}

function BackgroundRow() {
  const background = useEditor((s) => s.project.background)
  const setProject = useEditor((s) => s.setProject)
  return (
    <Row label="Фон">
      <div className="flex min-h-[29px] flex-wrap items-center gap-1.5" data-canvas-bg="">
        {BG_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c === 'transparent' ? 'Прозрачный фон' : `Фон ${c}`}
            title={c === 'transparent' ? 'Прозрачный (для экспорта в WebM с альфой)' : c}
            onClick={() => setProject({ background: c })}
            className="h-6 w-6 rounded-md ring-1 ring-white/15 transition hover:scale-110"
            style={{
              background: c === 'transparent' ? 'repeating-conic-gradient(#555 0 25%, #222 0 50%) 0 0 / 8px 8px' : c,
              outline: background === c ? '2px solid var(--color-accent)' : undefined,
              outlineOffset: 2,
            }}
          />
        ))}
        {background !== 'transparent' && (
          <div className="ml-auto">
            <ColorValue value={hexToColor(background)} onChange={v => setProject({ background: colorToHex(v) })} />
          </div>
        )}
      </div>
    </Row>
  )
}

function MotionBlur() {
  const shutterAngle = useEditor((s) => s.project.shutterAngle)
  const trailFrames = useEditor((s) => s.project.trailFrames)
  const trailGain = useEditor((s) => s.project.trailGain)
  const setProject = useEditor((s) => s.setProject)
  return (
    <Disclosure title="Размытие в движении" defaultOpen={false}>
      <FieldRow label="Размытие" title="100% — выдержка в один кадр. Включается у слоя на его строке">
        <span data-motion="blur">
          <NumberField value={shutterAngle} mul={100 / 360} min={0} max={MAX_SHUTTER} step={3.6} digits={0} unit="%" onChange={(v) => setProject({ shutterAngle: v })} />
        </span>
      </FieldRow>
      <FieldRow label="След" title="Тянется позади объекта, длина в кадрах">
        <span data-motion="trail">
          <NumberField value={trailFrames} min={0} max={MAX_TRAIL_FRAMES} step={1} digits={0} unit=" к" onChange={(v) => setProject({ trailFrames: Math.round(v) })} />
        </span>
      </FieldRow>
      {trailFrames > 0 && (
        <FieldRow label="Яркость следа">
          <span data-motion="gain">
            <NumberField value={trailGain} mul={100} min={0} max={2} step={0.01} digits={0} unit="%" onChange={(v) => setProject({ trailGain: v })} />
          </span>
        </FieldRow>
      )}
    </Disclosure>
  )
}
