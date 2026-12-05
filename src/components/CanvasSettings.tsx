/// Настройки холста: правая панель, когда ни один слой не выделен. Всё применяется сразу и отменяется через ⌘Z.
import { useState, type ReactNode } from 'react'
import { useEditor } from '../store/editor'
import { changeFps } from '../lib/edit'
import { CANVAS_MAX, CANVAS_MIN, FPS_OPTIONS, PROJECT_PRESETS, QUALITY_OPTIONS, customSize, outputSize, videoSize } from '../lib/project'
import { MAX_SHUTTER, MAX_TRAIL_FRAMES } from '../lib/types'
import { NumberField } from './props/PropControls'
import { FieldRow, Section, Segmented } from './ui/controls'
import { ColorValue } from './ui/ColorPopover'
import { colorToHex, hexToColor } from '../lib/props'

const BG_COLORS = ['#000000', '#ffffff', '#101014', '#ff4d6d', '#ffd60a', '#3ddc97', '#4361ee', 'transparent']
const CUSTOM = 'custom'

/** Правая панель без выделенного слоя (просьба 2026-12-06): кадр, качество, частота, фон, размытие в движении.
 *  Оба раздела по умолчанию свёрнуты и помнят, раскрыты ли. */
export function CanvasSettings() {
  return (
    <div data-canvas-settings="">
      <Section title="Холст" defaultOpen={false} remember="studiox.canvasOpen">
        <FormatRow />
        <QualityRow />
        <PreviewRow />
        <FpsRow />
        <MatchVideo />
        <BackgroundRow />
      </Section>
      <Section title="Размытие в движении" defaultOpen={false} remember="studiox.motionBlurOpen">
        <MotionBlur />
      </Section>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span className="mb-1.5 block text-[12px] text-fg/90">{label}</span>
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
    <div>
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
      <div className="flex min-h-[28px] flex-wrap items-center gap-1.5" data-canvas-bg="">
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
    <>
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
    </>
  )
}
