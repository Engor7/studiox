import { axisOf } from '../lib/propAxes'
import { baseAt } from '../lib/anim'
import { isDynamic } from '../lib/behaviors'
import { Fragment, useState, type ReactNode } from 'react'
import { TbAlignCenter, TbAlignLeft, TbAlignRight, TbArrowsMaximize, TbArrowsMinimize, TbCarousel, TbChevronDown, TbCube, TbCursorText, TbEye, TbEyeOff, TbFolderMinus, TbFolderOpen, TbItalic, TbLink, TbSparkles, TbTexture, TbStack, TbTransform, TbTrash, TbUnlink, TbVolume, TbVolumeOff } from './ui/icons'
import { AdjustIcon, FocusIcon, LightIcon, LineIcon, MaskIcon, ShapesIcon, SubtitlesIcon, TextIcon, TrackIcon } from './ui/ToolIcons'
import { selectedClip, useEditor } from '../store/editor'
import { fontDef, nearestWeight, useFonts } from '../lib/fonts'
import { FontPicker, tryFontOn } from './text/FontPicker'
import { HighlightFields, SubtitleSettings } from './subs/SubtitleSettings'
import { TextPathFields } from './text/TextPathFields'
import { AccentFields, PairCards } from './text/TitlePairs'
import { pairPatch } from '../lib/titlePairs'
import { changeSubtitleDisplay } from '../lib/subtitleEditor'
import { SUB_MODES } from '../lib/subtitles'
import { baseSize, coverScale, hasSound, hasSource, lightName, textName } from '../lib/project'
import { openFolder, openSubtitles } from '../lib/subtitleEditor'
import { compoundParts } from '../lib/compound'
import { videoPartAt } from '../lib/sameFile'
import { clipDefs, colorToHex, hasImage, hexToColor, isObject, type SectionName } from '../lib/props'
import { LineFields } from './props/LineFields'
import { MotionPathFields } from './props/MotionPathFields'
import { isPathShape } from '../lib/vectorShape'
import { makeSelectedBackdrop } from '../lib/effectSelection'
import { AdjustFields } from './props/AdjustFields'
import { MaskList, MaskTools, MatteRow } from './props/MasksPanel'
import { canHaveMatte } from '../lib/matte'
import { evalProp, editFrame } from '../lib/anim'
import { writeProp } from '../lib/keys'
import { patchSelectedClips, writeSelectedProp } from '../lib/selectionActions'
import { selectedClips } from '../lib/selection'
import { toFrames } from '../lib/timecode'
import { toggleTool3d } from '../lib/edit'
import { ContextMenu, parentMenu } from './timeline/menus'
import { ungroupSelection } from '../lib/groups'
import { makeCarousel } from '../lib/carousel/actions'
import { plural } from '../lib/plural'
import { descendants, effectiveLocked } from '../lib/tree'
import { detachAudio, joinAudio, rejoinPlan, removeAudio, restoreAudio } from '../lib/audio'
import { isAudioFx } from '../lib/audioFx/types'
import { LevelMeter, SoundFields } from './props/SoundFields'
import { BLEND_MODES, type BlendMode, type Clip, type Color, type GroupClip, type LightClip, type LightType, type SourceClip, type TextClip, type Vec3 } from '../lib/types'
import { FieldRow, Select, Button, Section, Segmented, Disclosure, Toggle, cx } from './ui/controls'
import { NumberField, PropLine, usePropValue } from './props/PropControls'
import { EaseSection } from './props/EaseLibrary'
import { TrackFields } from './props/TrackFields'
import { FollowField } from './props/FollowField'
import { PaintFields } from './props/PaintFields'
import { AlignPanel } from './props/AlignPanel'
import { CarouselPanel } from './props/CarouselPanel'
import { ModelFields } from './props/ModelFields'
import { FocusFields } from './props/FocusFields'
import { DepthFields } from './props/DepthFields'
import { depthUsed } from '../lib/depth'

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

/** Подпись справа в заголовке раздела: число и длина, приглушённо */
const Meta = ({ children }: { children: ReactNode }) => <span className="shrink-0 text-[11px] text-dim tabular-nums">{children}</span>

function GroupCard({ clip }: { clip: GroupClip }) {
  const count = useEditor((s) => descendants(s.clips, clip.id).length)
  const fps = useEditor((s) => s.project.fps) || 30
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  if (clip.compound) return <CompoundCard clip={clip} count={count} />
  if (clip.subtitles) return (
    <Section title="Субтитры" labels icon={<SubtitlesIcon size={16} />} right={<Meta>{clip.subtitles.breaks.length} фраз · {clip.subtitles.lang === 'en' ? 'English' : 'русский'}</Meta>}>
      <Button variant="panel" className="w-full" onClick={() => openFolder(clip.id)}>
        <TbCursorText size={14} strokeWidth={1.75} /> <span data-edit-subtitles>Изменить текст</span>
      </Button>
      <SubtitleSettings doc={clip.subtitles} clip={clip} onChange={patch => changeSubtitleDisplay(clip.id, patch)} />
    </Section>
  )
  const meta = <Meta>{clip.carousel ? `${count} ${plural(count, 'карточка', 'карточки', 'карточек')}` : count ? `${count} ${plural(count, 'объект', 'объекта', 'объектов')}` : 'пустая'} · {toFrames(clip.duration, fps)} к</Meta>
  return (
    <Section title={clip.carousel ? 'Карусель' : 'Папка'} labels icon={clip.carousel ? <TbCarousel size={16} strokeWidth={1.75} /> : <TbFolderOpen size={16} strokeWidth={1.75} />} right={meta}>
      {count > 0 ? (
        <div className={cx('grid gap-2', !clip.carousel && 'grid-cols-2')}>
          <Button variant="panel"
            title="Содержимое останется на месте (⇧⌘G)"
            onClick={() => {
              useEditor.getState().setSelection([clip.id])
              ungroupSelection()
            }}
          >
            <TbFolderMinus size={14} strokeWidth={1.75} /> Разгруппировать
          </Button>
          {!clip.carousel && <Button variant="panel" data-carousel-make="" disabled={locked} title="Карточки встанут на путь: ряд, дуга, кольцо, спираль…" onClick={() => makeCarousel(clip.id)}>
            <TbCarousel size={14} strokeWidth={1.75} /> Карусель
          </Button>}
        </div>
      ) : (
        <p className="text-[11px] leading-snug text-dim">Перетащи в папку слои на таймлайне.</p>
      )}
      {clip.carousel && <CarouselPanel clip={clip} locked={locked} />}
    </Section>
  )
}

/** Составной клип: сколько частей, «Разъединить», субтитры по звуку частей. */
function CompoundCard({ clip, count }: { clip: GroupClip; count: number }) {
  const fps = useEditor((s) => s.project.fps) || 30
  const sound = useEditor((s) => compoundParts(s.clips, clip).filter((c) => hasSound(c, s.assets)).length)
  return (
    <Section title="Составной клип" icon={<TbStack size={16} strokeWidth={1.75} />} right={<Meta>{count} {plural(count, 'часть', 'части', 'частей')} · {toFrames(clip.duration, fps)} к</Meta>}>
      <div data-compound-card="" className={cx('grid gap-2', sound ? 'grid-cols-2' : 'grid-cols-1')}>
        <Button variant="panel"
          title="Части снова станут отдельными клипами на своих местах (⇧⌘G)"
          onClick={() => {
            useEditor.getState().setSelection([clip.id])
            ungroupSelection()
          }}
        >
          <TbFolderMinus size={14} strokeWidth={1.75} /> <span data-compound-split="">Разъединить</span>
        </Button>
        {sound > 0 && (
          <Button variant="panel" onClick={() => openSubtitles(compoundParts(useEditor.getState().clips, clip).map((c) => c.id))}>
            <SubtitlesIcon size={14} /> Субтитры
          </Button>
        )}
      </div>
    </Section>
  )
}

/** Трекинг составного клипа: точки у его частей одного файла общие — раздел видео, что под плейхедом. */
function CompoundTrack({ g }: { g: GroupClip }) {
  const part = useEditor((s) => videoPartAt(s.clips, g, s.time))
  if (!part?.tracks.length) return null
  return <Section title="Трекинг" icon={<TrackIcon size={16} />}><TrackFields clip={part} /></Section>
}

function ClipInspector({ clip }: { clip: Clip }) {
  const inspectorEffect = useEditor((state) => state.inspectorEffect?.clipId === clip.id ? state.inspectorEffect : null)
  // Переход к звуковому эффекту раскрывает «Звук»; визуальные — во вкладке «Эффекты» левой панели
  const revealed = inspectorEffect && clip.effects.find((e) => e.id === inspectorEffect.effectId)
  const soundReveal = revealed && isAudioFx(revealed.type) ? inspectorEffect : null
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const update = useEditor((s) => s.updateClip)
  // Материал важен, только когда в сцене есть свет
  const lit = useEditor((s) => s.clips.some((c) => c.kind === 'light'))
  // Маски у слоя «Маска» — его содержимое, поэтому первым разделом; у остальных — после трансформа
  const masks = (
    <Section title="Маски" icon={<MaskIcon size={16} />} count={clip.masks.length} right={<MaskTools clip={clip} />}>
      <MaskList clip={clip} />
      {canHaveMatte(clip) && <MatteRow clip={clip} />}
      {clip.kind === 'mask' && <p className="text-[10.5px] leading-snug text-dim">Слой «Маска» в кадре не виден. Привяжи к нему слои значком привязки или ⌘ + потянуть: они будут видны только внутри его масок. Без масок — весь кадр.</p>}
    </Section>
  )
  return (
    <>
      <AlignPanel />
      {clip.kind === 'group' && <GroupCard clip={clip} />}
      {clip.kind === 'shape' && (
        <Section title="Фигура" icon={<ShapesIcon size={16} />}>
          <PropList clip={clip} section="Фигура" />
          <PaintFields clip={clip} />
          <Button variant="panel" data-make-backdrop="" disabled={locked} className="w-full" onClick={() => makeSelectedBackdrop(clip.id)}><TbSparkles size={14} strokeWidth={1.75} />Подложка</Button>
        </Section>
      )}
      {clip.kind === 'line' && (
        <Section title={isPathShape(clip) ? 'Фигура' : 'Линия'} labels icon={isPathShape(clip) ? <ShapesIcon size={16} /> : <LineIcon size={16} />}>
          <LineFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'model' && (
        <Section title="Модель" labels icon={<TbCube size={16} strokeWidth={1.75} />}>
          <ModelFields clip={clip} />
        </Section>
      )}
      {/* Новая точка — кнопкой «Трекинг» в шапке; раздел — у видео, где точки уже есть */}
      {clip.kind === 'video' && clip.tracks.length > 0 && <Section title="Трекинг" icon={<TrackIcon size={16} />}><TrackFields clip={clip} /></Section>}
      {clip.kind === 'group' && clip.compound && <CompoundTrack g={clip} />}
      {clip.kind === 'text' && (
        <Section title="Текст" labels icon={<TextIcon size={16} />}>
          <TextFields l={clip} />
          {!!clip.words?.length && <>
            <FieldRow label="Показ"><Select data-phrase-mode value={clip.subtitleMode} onChange={e => update(clip.id, { subtitleMode: e.target.value as TextClip['subtitleMode'] })} className="w-[190px]">{SUB_MODES.filter(m => m.value !== 'word').map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</Select></FieldRow>
            <Disclosure title="Подсветка слова" defaultOpen={false}><HighlightFields clip={clip} /></Disclosure>
          </>}
        </Section>
      )}
      {clip.kind === 'audio' && (
        <Section title="Звук" labels icon={<TbVolume size={16} strokeWidth={1.75} />} right={<LevelMeter />} reveal={soundReveal}>
          <AudioFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'light' && (
        <Section title="Свет" labels icon={<LightIcon size={16} />}>
          <LightFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'focus' && (
        <Section title="Фокус камеры" labels icon={<FocusIcon size={16} />}>
          <FocusFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'adjust' && (
        <Section title="Наложение" labels icon={<AdjustIcon size={16} />}>
          <PropList clip={clip} section="Наложение" />
          <AdjustFields clip={clip} />
        </Section>
      )}
      {clip.kind === 'mask' && masks}
      {isObject(clip) && (
        <Section title="Трансформ" labels icon={<TbTransform size={16} strokeWidth={1.75} />} right={<TransformTools clip={clip} />}>
          <TransformFields clip={clip} />
        </Section>
      )}
      {isObject(clip) && clip.kind !== 'null' && clip.kind !== 'mask' && lit && (
        <Section title="Материал" icon={<TbTexture size={16} strokeWidth={1.75} />}>
          <MaterialFields clip={clip} />
        </Section>
      )}
      {clip.kind !== 'mask' && hasImage(clip) && masks}
      {clip.kind === 'video' && (
        <Section title="Звук" labels icon={<TbVolume size={16} strokeWidth={1.75} />} right={<LevelMeter />} reveal={soundReveal}>
          <AudioFields clip={clip} />
        </Section>
      )}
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
  return (
    <>
      <Segmented
        size="sm"
        value={clip.lightType}
        options={LIGHT_TYPES}
        onChange={(lightType) => patchSelectedClips(clip.id, c => c.kind === 'light' ? { lightType, name: c.name === lightName(c.lightType) ? lightName(lightType) : c.name } as Partial<LightClip> : null)}
      />
      {clip.lightType !== 'ambient' && <Toggle row checked={clip.castShadow} onChange={(castShadow) => patchSelectedClips(clip.id, c => c.kind === 'light' ? { castShadow } as Partial<LightClip> : null)} label="Тени" />}
      <PropList clip={clip} section="Свет" />
      {clip.props.position && <ParentField clip={clip} />}
      <p className="text-[10.5px] leading-snug text-dim">Свет действует на все объекты. Глаз на строке выключает источник.</p>
    </>
  )
}

function MaterialFields({ clip }: { clip: Clip }) {
  const set = (p: Partial<Clip['material']>) => patchSelectedClips(clip.id, c => isObject(c) && c.kind !== 'null' && c.kind !== 'mask' ? { material: { ...c.material, ...p } } : null)
  return (
    <>
      {clip.kind !== 'model' && <Toggle row checked={clip.material.receivesLight} onChange={(receivesLight) => set({ receivesLight })} label="Принимает свет" />}
      <Toggle row checked={clip.material.castsShadow} onChange={(castsShadow) => set({ castsShadow })} label="Отбрасывает тени" hint={clip.kind === 'model' ? 'Своим объёмом' : 'По альфе слоя: вырезанный объект — своим силуэтом'} />
      <Toggle row checked={clip.material.receivesShadow} onChange={(receivesShadow) => set({ receivesShadow })} label="Принимает тени" />
    </>
  )
}


/** Строки свойств раздела — те же, что на таймлайне, с теми же секундомерами. */
function PropList({ clip, section }: { clip: Clip; section: SectionName }) {
  return (
    <div className="min-w-0">
      {clipDefs(clip)
        .filter((d) => !axisOf(d.path) && d.section === section && !d.rare && !((clip.kind === 'text' || clip.kind === 'shape') && ['fill', 'stroke', 'textColor', 'strokeColor', 'strokeWidth'].includes(d.path)))
        .map((d) => (
          <Fragment key={d.path}>
            {d.path === 'opacity' && hasImage(clip) && clip.kind !== 'mask' && <BlendRow clip={clip} />}
            <div className="min-h-[28px]">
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
  if (!asset || asset.kind === 'audio') return null
  const { w, h } = baseSize(asset, project)
  const vis = [w * Math.max(0, 1 - left - right), h * Math.max(0, 1 - top - bottom)]
  const set = (axis: 0 | 1, px: number) => {
    const s = useEditor.getState()
    for (const c of selectedClips(clip.id)) {
      if (c.kind !== 'video' && c.kind !== 'image') continue
      const asset = s.assets[c.assetId]
      if (!asset || asset.kind === 'audio') continue
      const f = editFrame(c, s.time, s.project.fps), size = baseSize(asset, project)
      const own = baseAt(c, 'scale', f) as Vec3
      const crop = (key: string) => evalProp(c.props[key], f) as number
      const visible = axis === 0 ? size.w * Math.max(0, 1 - crop('cropLeft') - crop('cropRight')) : size.h * Math.max(0, 1 - crop('cropTop') - crop('cropBottom'))
      const k = px / Math.max(1e-6, visible * Math.abs(own[axis]))
      if (!Number.isFinite(k) || k <= 0) continue
      const next: Vec3 = c.scaleLock ? [own[0] * k, own[1] * k, own[2]] : [...own]
      next[axis] = own[axis] * k
      writeProp(c.id, 'scale', next)
    }
  }
  return (
    <div data-pixel-size="" title="Размер в кадре, пиксели: масштаб × размер с обрезкой. На холсте: стороны — растянуть, Ctrl или ⌘ — обрезать">
      <FieldRow label="Размер, пкс">
        {([0, 1] as const).map((axis) => (
          <NumberField key={axis} value={vis[axis] * Math.abs(scale[axis])} step={1} digits={0} min={1} disabled={locked} title={`${axis ? 'Высота' : 'Ширина'} в кадре — тяни или введи число`} onChange={(v) => set(axis, v)} />
        ))}
      </FieldRow>
    </div>
  )
}

/** Режим наложения: поле слоя, не свойство. Секундомера нет, отступы как у строк свойств. */
function BlendRow({ clip }: { clip: Clip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  return (
    <div data-blend=""><FieldRow label={clip.kind === 'adjust' ? 'Режим' : 'Наложение'} htmlFor={`blend-${clip.id}`}>
        <Select
          id={`blend-${clip.id}`}
          aria-label={clip.kind === 'adjust' ? 'Режим наложения' : 'Наложение'}
          value={clip.blend}
          disabled={locked}
          onChange={(e) => patchSelectedClips(clip.id, c => hasImage(c) ? { blend: e.target.value as BlendMode } : null)}
          className="w-[108px]"
        >
          {BLEND_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
    </FieldRow></div>
  )
}

function ParentField({ clip }: { clip: Clip }) {
  const parent = useEditor((s) => s.clips.find((c) => c.id === clip.link))
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  return <div data-parent-field=""><FieldRow label="Родитель">
    <button type="button" data-parent-picker="" className="relative flex h-[24px] min-w-0 max-w-[190px] items-center gap-1.5 bg-field pr-6 pl-1.5 text-[11.5px] text-fg ring-1 ring-line outline-none hover:ring-line-strong focus-visible:ring-accent/60" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }) }}>
      <TbLink size={12} style={{ color: parent?.color }} /><span className="truncate">{parent?.name ?? 'Нет'}</span><TbChevronDown size={12} className="pointer-events-none absolute top-1/2 right-[6px] -translate-y-1/2 text-dim" />
    </button>
    </FieldRow>{menu && <ContextMenu x={menu.x} y={menu.y} items={parentMenu(selectedClips(clip.id).map(c => c.id))} onClose={() => setMenu(null)} />}
  </div>
}

/** Кнопки в заголовке «Трансформа»: вписать и заполнить кадр (видео и фото прямо на холсте), инструмент 3D. */
function TransformTools({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project)
  // Вписать и заполнить — для слоя прямо на холсте: в группе координаты свои
  const asset = useEditor((s) => (!clip.parent && !clip.link && (clip.kind === 'video' || clip.kind === 'image') ? s.assets[clip.assetId] : undefined))
  // Вписать и Заполнить — обычная правка значений: с включённым секундомером ставят ключи
  const fit = (cover: boolean) => {
    const s = useEditor.getState()
    for (const c of selectedClips(clip.id)) {
      if (c.parent || c.link || (c.kind !== 'video' && c.kind !== 'image')) continue
      const a = s.assets[c.assetId]
      if (!a || a.kind === 'audio') continue
      const k = cover ? coverScale(a, project) : 1
      const scale = baseAt(c, 'scale', editFrame(c, s.time, project.fps)) as Vec3
      writeProp(c.id, 'scale', [k, k, scale[2]])
      writeProp(c.id, 'position', [project.width / 2, project.height / 2, 0])
      writeProp(c.id, 'rotation', [0, 0, 0])
    }
  }
  const tool = 'flex h-6 items-center justify-center gap-1 transition-colors'
  return (
    <div className="flex items-center gap-0.5">
      {asset && <>
        <button type="button" data-fit="contain" aria-label="Вписать" title="Вписать: целиком в кадре" onClick={() => fit(false)} className={cx(tool, 'w-6 text-muted hover:bg-hover hover:text-fg')}><TbArrowsMinimize size={15} strokeWidth={1.75} /></button>
        <button type="button" data-fit="cover" aria-label="Заполнить" title="Заполнить кадр без полей" onClick={() => fit(true)} className={cx(tool, 'w-6 text-muted hover:bg-hover hover:text-fg')}><TbArrowsMaximize size={15} strokeWidth={1.75} /></button>
      </>}
      {clip.kind === 'null' && (
        <button
          type="button"
          data-null-icon=""
          aria-pressed={clip.iconWhenSelected}
          aria-label={clip.iconWhenSelected ? 'Значок на холсте только у выделенного' : 'Значок на холсте виден всегда'}
          title={clip.iconWhenSelected ? 'Значок Null на холсте виден, только когда Null выделен. Нажми — показывать всегда' : 'Значок Null на холсте виден всегда. Нажми — показывать, только когда Null выделен'}
          onClick={() => patchSelectedClips(clip.id, (c) => (c.kind === 'null' ? { iconWhenSelected: !clip.iconWhenSelected } as Partial<Clip> : null))}
          className={cx(tool, 'w-6 text-muted hover:bg-hover hover:text-fg')}
        >
          {clip.iconWhenSelected ? <TbEyeOff size={15} strokeWidth={1.75} /> : <TbEye size={15} strokeWidth={1.75} />}
        </button>
      )}
      <button
        type="button"
        data-tool3d=""
        aria-pressed={clip.tool3d}
        title="Стрелки и кольца на холсте: двигать по осям и вращать в объёме. На картинку не влияет (3)"
        onClick={() => toggleTool3d(selectedClips(clip.id).map(c => c.id))}
        className={cx(tool, 'ml-1 px-1.5 text-[11px] font-medium', clip.tool3d ? 'bg-accent/15 text-accent ring-1 ring-accent/40' : 'text-muted ring-1 ring-line hover:bg-hover hover:text-fg')}
      >
        <TbCube size={13} strokeWidth={1.75} /> 3D
      </button>
    </div>
  )
}

function TransformFields({ clip }: { clip: Clip }) {
  return (
    // Одним столбцом строк по 28 px, без зазоров между частями; редкое — свёрнутыми строками внизу
    <div className="min-w-0">
      <PropList clip={clip} section="Трансформ" />
      {(clip.tool3d || depthUsed(clip)) && !(clip.kind === 'group' && clip.carousel) && <DepthFields clip={clip} />}
      <ParentField clip={clip} />
      <FollowField clip={clip} />
      <MotionPathFields clip={clip} title={clip.kind === 'text' ? 'Движение всего слоя' : 'Движение по пути'} />
      {clip.props.cropTop && <CropFields clip={clip} />}
      {clip.props.bend && <div className="min-w-0" data-bend="">
        <Disclosure title="Изгиб" defaultOpen={false}>
          <PropLine clipId={clip.id} path="bend" variant="inspector" compact />
        </Disclosure>
      </div>}
    </div>
  )
}

const CROP_CELLS = [
  { path: 'cropTop', label: 'Сверху' },
  { path: 'cropRight', label: 'Справа' },
  { path: 'cropBottom', label: 'Снизу' },
  { path: 'cropLeft', label: 'Слева' },
]

/** Обрезка: четыре строки. Свёрнута, пока не используется. */
function CropFields({ clip }: { clip: Clip }) {
  const used = CROP_CELLS.some(({ path }) => isDynamic(clip.props[path]) || (clip.props[path].v as number) > 0)
  return (
    <div className="min-w-0" data-crop="">
      <Disclosure title="Обрезка" defaultOpen={used}>
        <div>
          {CROP_CELLS.map(({ path, label }) => (
            <div key={path} className="h-[28px] min-w-0">
              <PropLine clipId={clip.id} path={path} variant="inspector" label={label} compact />
            </div>
          ))}
        </div>
      </Disclosure>
    </div>
  )
}

function AudioFields({ clip }: { clip: SourceClip }) {
  const sound = useEditor((s) => hasSound(clip, s.assets))
  // Звуковой файл (mp3, wav) — звук всегда есть; у видео — если есть дорожка
  const fileHasAudio = useEditor((s) => {
    const a = s.assets[clip.assetId]
    return a?.kind === 'audio' || (a?.kind === 'video' && a.hasAudio)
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
        <Button variant="panel" className="w-full" onClick={() => restoreAudio(clip.id)}>
          {canJoin ? <TbLink size={13} /> : <TbVolume size={13} />} {canJoin ? 'Соединить со звуком' : 'Вернуть звук'}
        </Button>
      </div>
    )
  }
  return (
    <>
      <Toggle row checked={!clip.muted} onChange={(on) => patchSelectedClips(clip.id, c => hasSource(c) ? { muted: !on } : null)} label="Звук слоя" hint={clip.muted ? 'Выключен' : undefined} />
      <SoundFields clip={clip} />
      {clip.kind === 'video' ? (
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="panel" onClick={() => detachAudio(clip.id)} title="Звук станет отдельным слоем под видео — его можно двигать, резать и удалять отдельно">
            <TbUnlink size={12} /> Отделить звук
          </Button>
          <Button variant="panel" onClick={() => removeAudio(clip.id)} title="Убрать звук из этого слоя (вернуть можно здесь же или ⌘Z)">
            <TbVolumeOff size={12} /> Удалить звук
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="panel" disabled={!canJoin} onClick={() => joinAudio(clip.id)} title={canJoin ? 'Звук снова станет частью видео — синхронно с картинкой' : 'Нет видео этого файла без звука, с которым можно соединить'}>
            <TbLink size={12} /> Соединить с видео
          </Button>
          <Button variant="panel" onClick={() => removeAudio(clip.id)} title="Удалить звуковой слой (Del)">
            <TbTrash size={12} /> Удалить звук
          </Button>
        </div>
      )}
      {clip.muted && clip.kind === 'video' && (
        <p className="flex items-center gap-1.5 text-[11px] text-dim">
          <TbVolumeOff size={12} /> У копий-вырезов звук выключен, чтобы не удваивался.
        </p>
      )}
    </>
  )
}

function TextFields({ l }: { l: TextClip }) {
  const update = useEditor((s) => s.updateClip)
  const set = (p: Partial<TextClip> | ((c: TextClip) => Partial<TextClip>)) => patchSelectedClips(l.id, c => c.kind === 'text' ? typeof p === 'function' ? p(c) : p : null)
  // Библиотека грузится после первого показа: насыщенности её семейств появляются, когда она пришла
  useFonts((s) => s.library)
  useFonts((s) => s.extra)
  const def = fontDef(l.fontFamily)
  return (
    <>
      {!l.counter && <textarea
        value={l.text}
        // Название следует за текстом, пока его не переименовали вручную
        onChange={(e) => update(l.id, { text: e.target.value, name: l.name === textName(l.text) ? textName(e.target.value) : l.name } as Partial<TextClip>)}
        rows={2}
        className="w-full resize-y bg-field px-2.5 py-2 text-[14px] ring-1 ring-line outline-none focus:ring-accent/60"
        style={{ fontFamily: `"${l.fontFamily}"`, fontWeight: l.fontWeight, fontStyle: l.italic ? 'italic' : 'normal' }}
        placeholder="Текст"
      />}
      {!l.counter && l.textPath === 'none' && <Disclosure title="Пары шрифтов" defaultOpen={false}>
        <p className="text-[11px] text-muted">Подпись — последняя строка или последнее слово. Разделите текст клавишей Enter.</p>
        <PairCards apply={pair => set(c => pairPatch(c, pair))} />
        <AccentFields accent={l.accent} change={accent => set({ accent })} prop={path => <PropLine clipId={l.id} path={path} variant="inspector" compact />} />
      </Disclosure>}
      <div className="grid grid-cols-[1fr_auto] gap-1.5">
        <FontPicker
          value={l.fontFamily}
          onPick={(nd) => set(c => ({ fontFamily: nd.family, fontWeight: nearestWeight(nd, c.fontWeight), italic: nd.italic ? c.italic : false }))}
          onTry={(t) => tryFontOn(l, t)}
        />
        <Select
          aria-label="Начертание"
          value={l.fontWeight}
          onChange={(e) => set({ fontWeight: Number(e.target.value) })}
          className="w-[58px]"
          disabled={def.weights.length < 2}
        >
          {def.weights.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center gap-1.5">
        <Segmented
          size="sm"
          value={l.align}
          onChange={(align) => set({ align })}
          options={[
            { value: 'left', label: <TbAlignLeft size={13} />, title: 'Влево' },
            { value: 'center', label: <TbAlignCenter size={13} />, title: 'По центру' },
            { value: 'right', label: <TbAlignRight size={13} />, title: 'Вправо' },
          ]}
        />
        <button
          type="button"
          title="Заглавные"
          onClick={() => set({ uppercase: !l.uppercase })}
          className={cx('h-7 px-2 text-[11.5px] font-bold ring-1', l.uppercase ? 'bg-hover text-fg ring-line-strong' : 'text-muted ring-line')}
        >
          AA
        </button>
        <button
          type="button"
          title="Курсив"
          disabled={!def.italic}
          onClick={() => set({ italic: !l.italic })}
          className={cx('flex h-7 items-center px-2 ring-1 disabled:opacity-30', l.italic ? 'bg-hover text-fg ring-line-strong' : 'text-muted ring-line')}
        >
          <TbItalic size={13} />
        </button>
      </div>
      {l.fillPaint.mode === 'solid' && <QuickColors clip={l} />}
      <PropList clip={l} section="Текст" />
      <PaintFields clip={l} />
      <TextPathFields clip={l} />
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
    <div data-quick-colors="" className="flex flex-wrap items-center gap-1.5">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => writeSelectedProp(clip.id, 'textColor', hexToColor(c, cur[3]), [0, 1, 2])}
          className="h-5 w-5 ring-1 ring-white/20 light:ring-black/20 transition hover:scale-110"
          style={{ background: c, outline: colorToHex(cur) === c ? '2px solid var(--color-accent)' : undefined, outlineOffset: 2 }}
        />
      ))}
    </div>
  )
}

