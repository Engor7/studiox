import { isDynamic } from '../lib/behaviors'
import { Fragment, useRef, useState, type ReactNode } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Blend,
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  Copy,
  Crosshair,
  Film,
  Image as ImageIcon,
  Italic,
  Maximize,
  Minimize,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  Clock,
  Contrast,
  ArrowRightToLine,
  SquareSplitHorizontal,
  AudioLines,
  FolderMinus,
  FolderOpen,
  Link2,
  Square,
  Unlink,
  Lightbulb,
  Box,
} from 'lucide-react'
import { selectedClip, useEditor } from '../store/editor'
import { FONTS, fontDef } from '../lib/text'
import { baseSize, canCut, clipEnd, coverScale, hasSound, hasSource, lightName, textName } from '../lib/project'
import { clipDefs, colorToHex, hasImage, hexToColor, isObject, type SectionName } from '../lib/props'
import { EffectsPanel } from './props/EffectsPanel'
import { makeBackdrop } from '../lib/effects'
import { AdjustFields } from './props/AdjustFields'
import { MaskGlyph, MaskList, MaskTools, MatteRow } from './props/MasksPanel'
import { canHaveMatte } from '../lib/matte'
import { evalProp, editFrame } from '../lib/anim'
import { writeProp } from '../lib/keys'
import { applyPreset, type PresetId } from '../lib/presets'
import { neighbors, trackCount, trackIndexOf } from '../lib/tracks'
import { frameStart, toFrames } from '../lib/timecode'
import { deleteClip, moveClipTime, settleClip, splitAt } from '../lib/cuts'
import { commitClip, syncClipSubjects } from '../lib/engine'
import { TimecodeInput } from './ui/TimecodeInput'
import { canFreezeFrame, deleteCutout, duplicateClip, openCutout, restoreBackground, toggleTool3d } from '../lib/edit'
import { ContextMenu, freezeMenu, parentMenu } from './timeline/menus'
import { ungroupSelection } from '../lib/groups'
import { childLimits, descendants, effectiveLocked, growParents } from '../lib/tree'
import { detachAudio, joinAudio, rejoinPlan, removeAudio, restoreAudio } from '../lib/audio'
import { BLEND_MODES, type BlendMode, type Clip, type Color, type CutClip, type GroupClip, type LightClip, type LightType, type SourceClip, type TextClip, type Value, type Vec3 } from '../lib/types'
import { Button, Section, Segmented, SubGroup, Toggle, cx } from './ui/controls'
import { NumberField, PropLine, usePropValue } from './props/PropControls'
import { EaseSection } from './props/EaseLibrary'

const COLORS = ['#ffffff', '#111111', '#ff4d6d', '#ffd60a', '#3ddc97', '#4cc9f0', '#b5179e', '#f77f00']

export function Inspector() {
  const clip = useEditor(selectedClip)
  return (
    <>
      <EaseSection />
      {clip && <ClipInspector key={clip.id} clip={clip} />}
    </>
  )
}

function GroupCard({ clip }: { clip: GroupClip }) {
  const count = useEditor((s) => descendants(s.clips, clip.id).length)
  const fps = useEditor((s) => s.project.fps) || 30
  return (
    <div className="space-y-2 border-b border-line p-4">
      <div className="flex items-center gap-2 text-[12.5px]">
        <FolderOpen size={14} className="text-muted" />
        <span className="font-semibold">{count ? `Объектов внутри: ${count}` : 'Пустая папка'}</span>
        <span className="ml-auto font-mono text-[10.5px] text-dim">{toFrames(clip.duration, fps)} к</span>
      </div>
      {count > 0 ? (
        <Button
          className="w-full !py-1.5 !text-[11.5px]"
          title="Содержимое останется на месте (⇧⌘G)"
          onClick={() => {
            useEditor.getState().setSelection([clip.id])
            ungroupSelection()
          }}
        >
          <FolderMinus size={13} /> Разгруппировать
        </Button>
      ) : (
        <p className="text-[11px] leading-snug text-dim">Перетащи в папку слои на таймлайне.</p>
      )}
    </div>
  )
}

function ClipInspector({ clip }: { clip: Clip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const update = useEditor((s) => s.updateClip)
  const selected = useEditor((s) => s.selection.length)
  // Материал важен, только когда в сцене есть свет
  const lit = useEditor((s) => s.clips.some((c) => c.kind === 'light'))
  const moveClip = useEditor((s) => s.moveClip)
  const moveClipTo = useEditor((s) => s.moveClipTo)
  // Порядок — по дорожкам; клип, который делит дорожку с другими, можно вынести выше / ниже всегда
  const index = useEditor((s) => trackIndexOf(s.clips, clip.id))
  const count = useEditor((s) => trackCount(s.clips, clip.track))
  const shared = useEditor((s) => s.clips.some((c) => c.track === clip.track && c.id !== clip.id))
  const top = index >= count - 1 && !shared
  const bottom = index <= 0 && !shared
  const icon =
    clip.kind === 'video' ? <Film size={14} /> : clip.kind === 'image' ? <ImageIcon size={14} /> : clip.kind === 'audio' ? <AudioLines size={14} /> : clip.kind === 'shape' ? <Square size={14} /> : clip.kind === 'group' ? <FolderOpen size={14} /> : clip.kind === 'light' ? <Lightbulb size={14} /> : clip.kind === 'adjust' ? <Contrast size={14} /> : clip.kind === 'null' ? <Crosshair size={14} /> : clip.kind === 'mask' ? <MaskGlyph /> : <Type size={14} />
  // Маски у слоя «Маска» — его содержимое, поэтому первым разделом; у остальных — после трансформа
  const masks = (
    <Section title="Маски" icon={<MaskGlyph />} right={<MaskTools clip={clip} />}>
      <MaskList clip={clip} />
      {canHaveMatte(clip) && <MatteRow clip={clip} />}
      {clip.kind === 'mask' && <p className="text-[10.5px] leading-snug text-dim">Слой «Маска» в кадре не виден. Привяжи к нему слои значком привязки или ⌘ + потянуть: они будут видны только внутри его масок. Без масок — весь кадр.</p>}
    </Section>
  )
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="text-accent">{icon}</span>
        <input
          value={clip.name}
          onChange={(e) => update(clip.id, { name: e.target.value })}
          title={clip.name}
          className="min-w-0 flex-1 truncate rounded-md bg-transparent px-1 py-0.5 text-[13px] font-semibold outline-none hover:bg-raised focus:bg-raised"
        />
        <div className="flex shrink-0 items-center">
        <IconBtn title="На передний план (⌘⇧])" disabled={top} onClick={() => moveClipTo(clip.id, Infinity)}>
          <ChevronsUp size={14} />
        </IconBtn>
        <IconBtn title="Выше на один слой (⌘])" disabled={top} onClick={() => moveClip(clip.id, 1)}>
          <ArrowUp size={14} />
        </IconBtn>
        <IconBtn title="Ниже на один слой (⌘[)" disabled={bottom} onClick={() => moveClip(clip.id, -1)}>
          <ArrowDown size={14} />
        </IconBtn>
        <IconBtn title="На задний план (⌘⇧[)" disabled={bottom} onClick={() => moveClipTo(clip.id, 0)}>
          <ChevronsDown size={14} />
        </IconBtn>
        <IconBtn title="Дублировать" onClick={() => duplicateClip(clip.id)}>
          <Copy size={14} />
        </IconBtn>
        <IconBtn title="Удалить клип (Del)" onClick={() => deleteClip(clip.id, false)} danger>
          <Trash2 size={14} />
        </IconBtn>
        </div>
      </div>

      {selected > 1 && <p className="border-b border-line px-4 py-2 text-[11.5px] text-muted">Выделено объектов: {selected}. Здесь — свойства последнего.</p>}
      {clip.kind === 'group' && <GroupCard clip={clip} />}
      {clip.kind === 'shape' && (
        <Section title="Фигура" icon={<Square size={14} />}>
          <PropList clip={clip} section="Фигура" />
          <button type="button" data-make-backdrop="" disabled={locked} onMouseDown={(e) => e.preventDefault()} onClick={() => makeBackdrop(clip.id)} className="mt-2 flex h-[30px] w-full items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium text-muted ring-1 ring-line transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-40"><Sparkles size={13} />Подложка</button>
        </Section>
      )}
      {canCut(clip) && <CutoutCard clip={clip} />}
      {clip.kind === 'text' && (
        <Section title="Текст" icon={<Type size={14} />}>
          <TextFields l={clip} />
        </Section>
      )}
      {clip.kind === 'audio' && (
        <Section title="Звук" icon={<Volume2 size={14} />}>
          <AudioFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'light' && (
        <Section title="Свет" icon={<Lightbulb size={14} />}>
          <LightFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'adjust' && (
        <Section title="Наложение" icon={<Blend size={14} />}>
          <PropList clip={clip} section="Наложение" />
          <AdjustFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'mask' && masks}
      {isObject(clip) && (
        <Section title="Трансформ" icon={<SlidersHorizontal size={14} />}>
          <TransformFields clip={clip} />
        </Section>
      )}
      {isObject(clip) && clip.kind !== 'null' && clip.kind !== 'mask' && lit && (
        <Section title="Материал" icon={<Box size={14} />}>
          <MaterialFields clip={clip} />
        </Section>
      )}
      {clip.kind !== 'mask' && hasImage(clip) && masks}
      {hasImage(clip) && (
        <Section title="Эффекты" icon={<Sparkles size={14} />}>
          <EffectsPanel clip={clip} />
        </Section>
      )}
      {clip.kind === 'video' && (
        <Section title="Звук" icon={<Volume2 size={14} />}>
          <AudioFields clip={clip} />
        </Section>
      )}
      {isObject(clip) && clip.kind !== 'null' && clip.kind !== 'mask' && (
        <Section title="Анимация" icon={<Sparkles size={14} />}>
          <AnimationFields l={clip} />
        </Section>
      )}
      <Section title="Время" icon={<Clock size={14} />}>
        <TimingFields l={clip} />
      </Section>
    </>
  )
}

const LIGHT_TYPES: { value: LightType; label: string; title: string }[] = [
  { value: 'spot', label: 'Прожектор', title: 'Конус с мягким краем' },
  { value: 'directional', label: 'Направл.', title: 'Параллельные лучи, как солнце' },
  { value: 'point', label: 'Точечный', title: 'Во все стороны из одной точки' },
  { value: 'ambient', label: 'Окруж.', title: 'Равномерно со всех сторон' },
]

function LightFields({ clip }: { clip: LightClip }) {
  const update = useEditor((s) => s.updateClip)
  return (
    <>
      <Segmented
        size="sm"
        value={clip.lightType}
        options={LIGHT_TYPES}
        onChange={(lightType) => update(clip.id, { lightType, name: clip.name === lightName(clip.lightType) ? lightName(lightType) : clip.name } as Partial<LightClip>)}
      />
      {clip.lightType !== 'ambient' && <Toggle checked={clip.castShadow} onChange={(castShadow) => update(clip.id, { castShadow } as Partial<LightClip>)} label="Тени" />}
      <PropList clip={clip} section="Свет" />
      {clip.props.position && <ParentField clip={clip} />}
      <p className="text-[10.5px] leading-snug text-dim">Свет действует на все объекты. Глаз на строке выключает источник.</p>
    </>
  )
}

function MaterialFields({ clip }: { clip: Clip }) {
  const update = useEditor((s) => s.updateClip)
  const set = (p: Partial<Clip['material']>) => update(clip.id, { material: { ...clip.material, ...p } })
  return (
    <>
      <Toggle checked={clip.material.receivesLight} onChange={(receivesLight) => set({ receivesLight })} label="Принимает свет" />
      <Toggle checked={clip.material.castsShadow} onChange={(castsShadow) => set({ castsShadow })} label="Отбрасывает тени" hint="По альфе слоя: вырезанный объект — своим силуэтом" />
      <Toggle checked={clip.material.receivesShadow} onChange={(receivesShadow) => set({ receivesShadow })} label="Принимает тени" />
    </>
  )
}

function CutoutCard({ clip }: { clip: CutClip }) {
  const allSubjects = useEditor((s) => s.subjects)
  const subjects = allSubjects.filter((x) => x.clipId === clip.id)
  const applied = !!clip.cutout?.applied
  const lost = useEditor((s) => s.assets[clip.assetId]?.kind === 'missing')
  if (lost) return null
  return (
    <div className="border-b border-line p-4">
      {applied ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-[12.5px]">
            <Scissors size={14} className="text-accent" />
            <span className="font-semibold">Фон удалён</span>
            <span className="ml-auto text-[11px] text-muted">
              {subjects.length} {subjects.length === 1 ? 'объект' : 'объекта'}
            </span>
          </div>
          <div className="flex gap-1.5">
            <Button className="flex-1 !py-1.5 !text-[11.5px]" onClick={() => openCutout(clip.id)}>
              <Crosshair size={13} /> Изменить вырез
            </Button>
            <Button className="flex-1 !py-1.5 !text-[11.5px]" onClick={() => restoreBackground(clip.id)}>
              <RotateCcw size={13} /> Вернуть фон
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Button variant="primary" className="w-full" onClick={() => openCutout(clip.id)}>
            <Scissors size={14} /> {subjects.length ? 'Продолжить вырезание' : 'Вырезать объект'}
          </Button>
          <p className="text-[11px] leading-snug text-dim">
            Людей, предметы, животных — кликами по кадру. Фон слоя исчезнет, останутся только выбранные объекты.
          </p>
          {subjects.length > 0 && (
            <button type="button" className="text-[11px] text-dim underline hover:text-accent" onClick={() => deleteCutout(clip.id)}>
              Удалить начатый вырез
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** Строки свойств раздела — те же, что на таймлайне, с теми же секундомерами. */
function PropList({ clip, section }: { clip: Clip; section: SectionName }) {
  return (
    <div className="-mx-0.5">
      {clipDefs(clip)
        .filter((d) => d.section === section && !d.rare)
        .map((d) => (
          <Fragment key={d.path}>
            {d.path === 'opacity' && hasImage(clip) && clip.kind !== 'mask' && <BlendRow clip={clip} />}
            <div className="h-[28px]">
              <PropLine clipId={clip.id} path={d.path} variant="inspector" />
            </div>
            {d.path === 'scale' && (clip.kind === 'video' || clip.kind === 'image') && <PixelSizeRow clip={clip} />}
          </Fragment>
        ))}
    </div>
  )
}

/**
 * Итоговый размер видео или картинки в кадре, пиксели проекта: размер с обрезкой × масштаб. Ввод меняет масштаб,
 * с замком пропорций — по обеим осям. Ключи ставит, как и сам масштаб.
 */
function PixelSizeRow({ clip }: { clip: Clip & { assetId: string } }) {
  const project = useEditor((s) => s.project)
  const asset = useEditor((s) => s.assets[clip.assetId])
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const scale = usePropValue(clip, 'scale') as Vec3
  const top = usePropValue(clip, 'cropTop') as number
  const right = usePropValue(clip, 'cropRight') as number
  const bottom = usePropValue(clip, 'cropBottom') as number
  const left = usePropValue(clip, 'cropLeft') as number
  if (!asset) return null
  const { w, h } = baseSize(asset, project)
  const vis = [w * Math.max(0, 1 - left - right), h * Math.max(0, 1 - top - bottom)]
  const set = (axis: 0 | 1, px: number) => {
    const k = px / Math.max(1e-6, vis[axis] * Math.abs(scale[axis]))
    if (!Number.isFinite(k) || k <= 0) return
    const next: Vec3 = clip.scaleLock ? [scale[0] * k, scale[1] * k, scale[2]] : axis === 0 ? [scale[0] * k, scale[1], scale[2]] : [scale[0], scale[1] * k, scale[2]]
    writeProp(clip.id, 'scale', next)
  }
  return (
    <div data-pixel-size="" className="flex h-[28px] min-w-0 items-center gap-1 text-[12px]" title="Размер в кадре, пиксели: масштаб × размер с обрезкой. На холсте: стороны — растянуть, Ctrl или ⌘ — обрезать">
      <span className="w-[15px] shrink-0" />
      <span className="min-w-0 flex-1 truncate text-fg/90 select-none">Размер, пкс</span>
      <div className="flex shrink-0 items-center gap-1">
        {([0, 1] as const).map((axis) => (
          <NumberField key={axis} value={vis[axis] * Math.abs(scale[axis])} step={1} digits={0} min={1} disabled={locked} title={`${axis ? 'Высота' : 'Ширина'} в кадре — тяни или введи число`} onChange={(v) => set(axis, v)} />
        ))}
      </div>
      <span className="w-[45px] shrink-0" />
    </div>
  )
}

/** Режим наложения: поле слоя, не свойство. Секундомера нет, отступы как у строк свойств. */
function BlendRow({ clip }: { clip: Clip }) {
  const update = useEditor((s) => s.updateClip)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  return (
    <div data-blend="" className="flex h-[28px] min-w-0 items-center gap-1 text-[12px]">
      <span className="w-[15px] shrink-0" />
      <label htmlFor={`blend-${clip.id}`} className="min-w-0 flex-1 truncate text-fg/90 select-none">
        {clip.kind === 'adjust' ? 'Режим' : 'Наложение'}
      </label>
      <div className="relative mr-0.5 shrink-0">
        <select
          id={`blend-${clip.id}`}
          value={clip.blend}
          disabled={locked}
          onChange={(e) => update(clip.id, { blend: e.target.value as BlendMode })}
          className="block h-[22px] w-[108px] appearance-none rounded-md bg-bg pr-5 pl-1.5 text-[11.5px] ring-1 ring-line outline-none hover:ring-line-strong focus:ring-accent/60 disabled:opacity-40"
        >
          {BLEND_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 text-dim" />
      </div>
      <span className="w-[45px] shrink-0" />
    </div>
  )
}

function ParentField({ clip }: { clip: Clip }) {
  const parent = useEditor((s) => s.clips.find((c) => c.id === clip.link))
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  return <div className="flex h-7 items-center gap-2 text-[11px]" data-parent-field="">
    <span className="text-muted">Родитель</span>
    <button type="button" data-parent-picker="" className="ml-auto flex min-w-0 max-w-[190px] items-center gap-1.5 rounded bg-raised px-2 py-1 text-muted ring-1 ring-line hover:text-fg" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }) }}>
      <Link2 size={12} style={{ color: parent?.color }} /><span className="truncate">{parent?.name ?? 'Нет'}</span><ChevronDown size={11} className="shrink-0" />
    </button>
    {menu && <ContextMenu x={menu.x} y={menu.y} items={parentMenu([clip.id])} onClose={() => setMenu(null)} />}
  </div>
}

function TransformFields({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project)
  // Вписать и заполнить — для слоя прямо на холсте: в группе координаты свои
  const asset = useEditor((s) => (!clip.parent && !clip.link && (clip.kind === 'video' || clip.kind === 'image') ? s.assets[clip.assetId] : undefined))
  const center: Value = [project.width / 2, project.height / 2, 0]
  // Вписать и Заполнить — обычная правка значений: с включённым секундомером ставят ключи
  const fit = (k: number) => {
    const z = (clip.props.scale.v as number[])[2] ?? 1
    writeProp(clip.id, 'scale', [k, k, z])
    writeProp(clip.id, 'position', center)
    writeProp(clip.id, 'rotation', [0, 0, 0])
  }
  return (
    <>
      <div className="flex gap-1.5">
        {asset && <>
          <Button className="flex-1 !py-1.5 !text-[11px]" onClick={() => fit(1)} title="Целиком в холсте">
            <Minimize size={12} /> Вписать
          </Button>
          <Button className="flex-1 !py-1.5 !text-[11px]" onClick={() => fit(coverScale(asset, project))} title="Заполнить холст без полей">
            <Maximize size={12} /> Заполнить
          </Button>
        </>}
        <button
          type="button"
          data-tool3d=""
          aria-pressed={clip.tool3d}
          title="Стрелки и кольца на холсте: двигать по осям и вращать в объёме. На картинку не влияет (3)"
          onClick={() => toggleTool3d([clip.id])}
          className={cx('flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors', clip.tool3d ? 'bg-accent/15 text-accent ring-1 ring-accent/40' : 'bg-raised text-muted ring-1 ring-line hover:bg-hover hover:text-fg')}
        >
          <Box size={13} /> 3D
        </button>
      </div>
      <PropList clip={clip} section="Трансформ" />
      <ParentField clip={clip} />
      {clip.props.cropTop && <CropFields clip={clip} />}
      <p className="text-[10.5px] leading-snug text-dim">
        {clip.kind === 'null'
          ? 'Тяни значок на холсте — двигать Null. Масштаб и поворот — числами, кнопка 3D показывает стрелки и кольца. Третье число позиции — глубина: больше — дальше.'
          : `Третье число позиции — глубина: больше — дальше. На холсте: тяни — двигать, ${clip.kind === 'shape' ? 'уголки и стороны — размер фигуры (⇧ — пропорции, ⌥ — от центра)' : clip.kind === 'video' || clip.kind === 'image' ? 'уголки — масштаб, стороны и ⇧ + уголок — растянуть, Ctrl или ⌘ + ручка — обрезать' : 'уголки — размер'}. Кнопка 3D показывает стрелки и кольца поворота. Значок в центре — опорная точка (⌥ — без компенсации), ⌘+клик — слой под другим.`}
      </p>
    </>
  )
}

const CROP_CELLS = [
  { path: 'cropTop', label: 'Сверху' },
  { path: 'cropRight', label: 'Справа' },
  { path: 'cropBottom', label: 'Снизу' },
  { path: 'cropLeft', label: 'Слева' },
]

/** Обрезка: сетка 2×2. Свёрнута, пока не используется. */
function CropFields({ clip }: { clip: Clip }) {
  const used = CROP_CELLS.some(({ path }) => isDynamic(clip.props[path]) || (clip.props[path].v as number) > 0)
  return (
    <div className="-mx-0.5" data-crop="">
      <SubGroup title="Обрезка" defaultOpen={used}>
        <div className="grid grid-cols-2 gap-x-2">
          {CROP_CELLS.map(({ path, label }) => (
            <div key={path} className="h-[44px] min-w-0">
              <PropLine clipId={clip.id} path={path} variant="inspector" label={label} compact />
            </div>
          ))}
        </div>
      </SubGroup>
    </div>
  )
}

function AudioFields({ clip }: { clip: SourceClip }) {
  const update = useEditor((s) => s.updateClip)
  const sound = useEditor((s) => hasSound(clip, s.assets))
  const fileHasAudio = useEditor((s) => {
    const a = s.assets[clip.assetId]
    return a?.kind === 'video' && a.hasAudio
  })
  // Есть ли с чем соединить (звук и видео одного файла) — флажок, а не объект: без лишних перерисовок
  const canJoin = useEditor((s) => !!rejoinPlan(clip.id, s.clips))
  const lost = useEditor((s) => s.assets[clip.assetId]?.kind === 'missing')
  if (lost) return <p className="text-[11.5px] text-dim">Файл не найден, звука нет.</p>
  if (!fileHasAudio) return <p className="text-[11.5px] text-dim">В этом видео нет звуковой дорожки.</p>
  if (clip.kind === 'video' && !sound) {
    return (
      <div className="space-y-2">
        <p className="text-[11.5px] leading-snug text-dim">
          {canJoin ? 'Звук этого видео отделён на свой слой.' : 'Звук удалён из слоя.'}
        </p>
        <Button className="w-full !py-1.5 !text-[11.5px]" onClick={() => restoreAudio(clip.id)}>
          {canJoin ? <Link2 size={13} /> : <Volume2 size={13} />} {canJoin ? 'Соединить со звуком' : 'Вернуть звук'}
        </Button>
      </div>
    )
  }
  return (
    <>
      <Toggle checked={!clip.muted} onChange={(on) => update(clip.id, { muted: !on })} label="Звук слоя" hint={clip.muted ? 'Выключен' : undefined} />
      <div>
        <PropList clip={clip} section="Звук" />
        <p className="mt-0.5 text-[11px] leading-snug text-dim">Выше 100% — усиление. На таймлайне громкость — линия на волне звука: её можно тянуть мышью</p>
      </div>
      {clip.kind === 'video' ? (
        <div className="grid grid-cols-2 gap-1.5">
          <Button className="!py-1.5 !text-[11px]" onClick={() => detachAudio(clip.id)} title="Звук станет отдельным слоем под видео — его можно двигать, резать и удалять отдельно">
            <Unlink size={12} /> Отделить звук
          </Button>
          <Button className="!py-1.5 !text-[11px]" onClick={() => removeAudio(clip.id)} title="Убрать звук из этого слоя (вернуть можно здесь же или ⌘Z)">
            <VolumeX size={12} /> Удалить звук
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          <Button className="!py-1.5 !text-[11px]" disabled={!canJoin} onClick={() => joinAudio(clip.id)} title={canJoin ? 'Звук снова станет частью видео — синхронно с картинкой' : 'Нет видео этого файла без звука, с которым можно соединить'}>
            <Link2 size={12} /> Соединить с видео
          </Button>
          <Button className="!py-1.5 !text-[11px]" onClick={() => removeAudio(clip.id)} title="Удалить звуковой слой (Del)">
            <Trash2 size={12} /> Удалить звук
          </Button>
        </div>
      )}
      {clip.muted && clip.kind === 'video' && (
        <p className="flex items-center gap-1.5 text-[11px] text-dim">
          <VolumeX size={12} /> У копий-вырезов звук выключен, чтобы не удваивался.
        </p>
      )}
    </>
  )
}

function TextFields({ l }: { l: TextClip }) {
  const update = useEditor((s) => s.updateClip)
  const set = (p: Partial<TextClip>) => update(l.id, p)
  const def = fontDef(l.fontFamily)
  return (
    <>
      <textarea
        value={l.text}
        // Название следует за текстом, пока его не переименовали вручную
        onChange={(e) => set({ text: e.target.value, name: l.name === textName(l.text) ? textName(e.target.value) : l.name })}
        rows={2}
        className="w-full resize-y rounded-lg bg-bg px-2.5 py-2 text-[14px] ring-1 ring-line outline-none focus:ring-accent/60"
        style={{ fontFamily: `"${l.fontFamily}"`, fontWeight: l.fontWeight, fontStyle: l.italic ? 'italic' : 'normal' }}
        placeholder="Текст"
      />
      <div className="grid grid-cols-[1fr_auto] gap-1.5">
        <select
          value={l.fontFamily}
          onChange={(e) => {
            const nd = fontDef(e.target.value)
            const w = nd.weights.includes(l.fontWeight)
              ? l.fontWeight
              : nd.weights.reduce((a, b) => (Math.abs(b - l.fontWeight) < Math.abs(a - l.fontWeight) ? b : a))
            set({ fontFamily: nd.family, fontWeight: w, italic: nd.italic ? l.italic : false })
          }}
          className="rounded-lg bg-bg px-2 py-1.5 text-[12.5px] ring-1 ring-line outline-none"
        >
          {FONTS.map((f) => (
            <option key={f.family} value={f.family}>
              {f.family}
            </option>
          ))}
        </select>
        <select
          value={l.fontWeight}
          onChange={(e) => set({ fontWeight: Number(e.target.value) })}
          className="rounded-lg bg-bg px-2 py-1.5 text-[12.5px] ring-1 ring-line outline-none"
          disabled={def.weights.length < 2}
        >
          {def.weights.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-1.5">
        <Segmented
          size="sm"
          value={l.align}
          onChange={(align) => set({ align })}
          options={[
            { value: 'left', label: <AlignLeft size={13} />, title: 'Влево' },
            { value: 'center', label: <AlignCenter size={13} />, title: 'По центру' },
            { value: 'right', label: <AlignRight size={13} />, title: 'Вправо' },
          ]}
        />
        <button
          type="button"
          title="Заглавные"
          onClick={() => set({ uppercase: !l.uppercase })}
          className={cx('h-7 rounded-md px-2 text-[11.5px] font-bold ring-1', l.uppercase ? 'bg-hover text-fg ring-line-strong' : 'text-muted ring-line')}
        >
          AA
        </button>
        <button
          type="button"
          title="Курсив"
          disabled={!def.italic}
          onClick={() => set({ italic: !l.italic })}
          className={cx('flex h-7 items-center rounded-md px-2 ring-1 disabled:opacity-30', l.italic ? 'bg-hover text-fg ring-line-strong' : 'text-muted ring-line')}
        >
          <Italic size={13} />
        </button>
      </div>
      <QuickColors clip={l} />
      <PropList clip={l} section="Текст" />
    </>
  )
}

/** Быстрые цвета текста: обычная правка значения, с секундомером ставит ключ. */
function QuickColors({ clip }: { clip: TextClip }) {
  const fps = useEditor((s) => s.project.fps) || 30
  const prop = clip.props.textColor
  const f = useEditor((s) => (prop.keys.length ? editFrame(clip, s.time, fps) : 0))
  const cur = evalProp(prop, f) as Color
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => writeProp(clip.id, 'textColor', hexToColor(c, cur[3]))}
          className="h-5 w-5 rounded-full ring-1 ring-white/20 transition hover:scale-110"
          style={{ background: c, outline: colorToHex(cur) === c ? '2px solid var(--color-accent)' : undefined, outlineOffset: 2 }}
        />
      ))}
    </div>
  )
}

const IN_PRESETS: { id: PresetId; label: string; title: string }[] = [
  { id: 'in-fade', label: 'Плавно', title: 'Проявляется из прозрачности' },
  { id: 'in-rise', label: 'Снизу', title: 'Проявляется и поднимается' },
  { id: 'in-pop', label: 'Пружина', title: 'Вырастает с лёгким отскоком' },
]
const MOVE_PRESETS: { id: PresetId; label: string; title: string }[] = [
  { id: 'move-left', label: '← Влево', title: 'Проезжает справа налево за всё время клипа' },
  { id: 'move-right', label: 'Вправо →', title: 'Проезжает слева направо за всё время клипа' },
]

/** Пресеты — одноразовые действия: расставляют ключевые кадры, дальше это обычная анимация на ключах. */
function AnimationFields({ l }: { l: Clip }) {
  const [dur, setDur] = useState(0.4)
  const [travel, setTravel] = useState(0.6)
  const opts = { dur, travel }
  const Row = ({ items }: { items: { id: PresetId; label: string; title: string }[] }) => (
    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
      {items.map((p) => (
        <Button key={p.id} className="!px-1 !py-1.5 !text-[11px]" title={`${p.title}. Ставит ключевые кадры`} onClick={() => applyPreset(l.id, p.id, opts)}>
          {p.label}
        </Button>
      ))}
    </div>
  )
  return (
    <>
      <div className="flex items-center justify-between text-[12px]">
        <span className="text-fg/90">Длительность</span>
        <NumberField value={dur} step={0.01} digits={2} unit=" с" min={0.05} max={10} onChange={setDur} title="Сколько длится появление и исчезновение" />
      </div>
      <div className="space-y-1">
        <span className="text-[12px] text-fg/90">Появление</span>
        <Row items={IN_PRESETS} />
      </div>
      <div className="space-y-1">
        <span className="text-[12px] text-fg/90">Исчезновение</span>
        <Row items={[{ id: 'out-fade', label: 'Плавно', title: 'Плавно растворяется к концу клипа' }]} />
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-fg/90">Движение</span>
          <span className="flex items-center gap-1 text-[11px] text-dim">
            путь
            <NumberField value={travel} step={0.01} mul={100} digits={0} unit="%" min={0.05} max={4} onChange={setTravel} title="Длина пути в ширинах холста" />
          </span>
        </div>
        <Row items={MOVE_PRESETS} />
      </div>
      <p className="text-[10.5px] leading-snug text-dim">Кнопки ставят ключи на таймлайне — дальше их можно двигать и менять, как любые другие.</p>
    </>
  )
}

function TimingFields({ l }: { l: Clip }) {
  const [freezeAt, setFreezeAt] = useState<{ x: number; y: number } | null>(null)
  const freezeButton = useRef<HTMLDivElement>(null)
  const update = useEditor((s) => s.updateClip)
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps) || 30
  const asset = useEditor((s) => (hasSource(l) ? s.assets[l.assetId] : undefined))
  // Соседи по дорожке ограничивают растягивание (числа, а не объекты — без лишних перерисовок)
  const nextStart = useEditor((s) => neighbors(s.clips, l).next?.start ?? Infinity)
  const prevEnd = useEditor((s) => {
    const p = neighbors(s.clips, l).prev
    return p ? clipEnd(p) : 0
  })
  const fr = 1 / fps
  const end = clipEnd(l)
  const ph = frameStart(time, fps)
  const inside = ph > l.start + 1e-4 && ph < end - 1e-4
  const freezeDisabled = useEditor((s) => !canFreezeFrame(l, ph, s.clips, s.assets))
  const media = hasSource(l) && asset?.kind === 'video' ? asset : null
  // Конец не дальше соседа и не дальше конца исходника
  const maxEnd = Math.min(nextStart, media && hasSource(l) ? l.start + (media.duration - l.srcIn) : Infinity)
  const minStart = Math.max(prevEnd, media && hasSource(l) ? l.start - l.srcIn : 0)

  const move = (start: number) => {
    moveClipTime(l.id, Math.max(0, start))
    settleClip(l.id)
    if (l.kind === 'video') commitClip(l.id)
  }
  // Ребёнок вышел за край группы — группа растёт, если её строка позволяет
  const limits = useEditor((s) => {
    const lim = childLimits(s.clips, l)
    return `${lim.min}|${lim.max}`
  })
  const [limMin, limMax] = limits.split('|').map(Number)
  const setEnd = (e: number) => {
    update(l.id, { duration: Math.max(fr, Math.min(maxEnd, limMax, e) - l.start) })
    if (l.parent) useEditor.setState((x) => ({ clips: growParents(x.clips, l.id, fps) }))
    if (l.kind === 'video') {
      syncClipSubjects(l.id)
      commitClip(l.id)
    }
  }
  /** Сдвинуть начало без сдвига картинки (обрезать / вернуть начало) */
  const setIn = (start: number) => {
    const s = Math.min(end - fr, Math.max(minStart, limMin, start))
    const d = s - l.start
    // Шкала ключей сдвигается вместе с началом: те же ключи на тех же кадрах ролика
    const patch: Partial<Clip> = { start: s, duration: l.duration - d, animIn: l.animIn + Math.round(d * fps) }
    if (hasSource(l)) (patch as Partial<SourceClip>).srcIn = l.srcIn + d
    update(l.id, patch)
    if (l.parent) useEditor.setState((x) => ({ clips: growParents(x.clips, l.id, fps) }))
    if (l.kind === 'video') {
      syncClipSubjects(l.id)
      commitClip(l.id)
    }
  }

  return (
    <>
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1.5 text-[12px]">
        <span className="text-fg/90" title="Где клип начинается на таймлайне. Меняется — клип сдвигается целиком">
          Начало
        </span>
        <TimecodeInput className="justify-self-end" value={l.start} fps={fps} onChange={move} title="Начало клипа на таймлайне (сдвигает клип)" />
        <span className="text-fg/90">Конец</span>
        <TimecodeInput
          className="justify-self-end"
          value={end - fr}
          fps={fps}
          min={l.start}
          max={maxEnd - fr}
          onChange={(v) => setEnd(v + fr)}
          title="Последний кадр клипа (обрезает или удлиняет конец)"
        />
        <span className="text-fg/90">Длина</span>
        <div className="flex items-center justify-end gap-2">
          <span className="font-mono text-[10.5px] text-dim">{toFrames(l.duration, fps)} к</span>
          <TimecodeInput value={l.duration} fps={fps} min={fr} max={maxEnd - l.start} onChange={(v) => setEnd(l.start + v)} title="Длительность клипа" />
        </div>
        {hasSource(l) && (
          <>
            <span className="text-fg/90" title="С какого момента исходного видео начинается клип">
              Из исходника с
            </span>
            <TimecodeInput
              className="justify-self-end"
              value={l.srcIn}
              fps={fps}
              min={0}
              max={Math.max(0, (media?.duration ?? l.srcIn + l.duration) - l.duration)}
              onChange={(v) => {
                update(l.id, { srcIn: v })
                syncClipSubjects(l.id)
                commitClip(l.id)
              }}
              title="Сдвиг внутри исходника: клип стоит на месте, а показывает другой кусок видео"
            />
          </>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Button className="!py-1.5 !text-[11px]" disabled={!inside || l.kind === 'null'} onClick={() => splitAt(ph, l.id)} title="Разрезать клип по плейхеду (⌘B)">
          <SquareSplitHorizontal size={12} /> Разрезать
        </Button>
        <Button className="!py-1.5 !text-[11px]" onClick={() => move(ph)} title="Сдвинуть клип: начало — на плейхед">
          <ArrowRightToLine size={12} /> Начало сюда
        </Button>
        <Button className="!py-1.5 !text-[11px]" disabled={!inside} onClick={() => setIn(ph)} title="Убрать всё до плейхеда, клип остаётся на месте. Q — то же, но со сдвигом влево">
          Обрезать начало
        </Button>
        <Button className="!py-1.5 !text-[11px]" disabled={!inside} onClick={() => setEnd(ph)} title="Убрать всё после плейхеда. W — то же со сдвигом следующих клипов">
          Обрезать конец
        </Button>
        {l.kind === 'video' && (
          <div ref={freezeButton} data-freeze-frame className="col-span-2">
            <Button className="w-full !py-1.5 !text-[11px]" disabled={freezeDisabled} onClick={() => {
              const r = freezeButton.current!.getBoundingClientRect()
              setFreezeAt({ x: r.left, y: r.bottom + 4 })
            }} title="Сохранить текущий кадр как фото">
              <ImageIcon size={12} /> Стоп-кадр <ChevronDown size={12} />
            </Button>
          </div>
        )}
      </div>
      {freezeAt && <ContextMenu {...freezeAt} items={freezeMenu(l.id)} onClose={() => setFreezeAt(null)} />}
      <p className="text-[10.5px] leading-snug text-dim">
        Время — м:сс:кк (кк — кадр). В поле можно ввести 3.5 (секунды), 12к (кадры), +5к (сдвиг), ↑/↓ — по кадру.
      </p>
    </>
  )
}

function IconBtn({ children, onClick, title, disabled, danger }: { children: ReactNode; onClick: () => void; title: string; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cx('flex h-7 w-7 items-center justify-center rounded-md text-muted transition hover:bg-raised disabled:opacity-30', danger ? 'hover:text-accent' : 'hover:text-fg')}
    >
      {children}
    </button>
  )
}
