/// Клип на дорожке: статусы, кадры, волна звука, линия громкости, края для обрезки.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { Scissors, Vibrate, Crosshair } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { animFrames, canAnimate, type AnimEdge } from '../../lib/enterExit'
import { setAnimation } from '../../lib/animationActions'
import { checkpoint } from '../../lib/history'
import { adjustLabel } from '../../lib/adjustScope'
import { isDynamic } from '../../lib/behaviors'
import { numAt, clampToWindow, evalProp, visibleKeys } from '../../lib/anim'
import { filmstrip, useFilmstripOn } from '../../lib/filmstrip'
import { motionFrame } from '../../lib/stabPath'
import { stabEffect, stabInfo } from '../../lib/stabilize'
import { trackColor } from '../../lib/tracking'
import { trackParts } from '../../lib/sameFile'
import { fileFrame, trackStatus } from '../../lib/trackData'
import { frameAt } from '../../lib/frames'
import { writePropAtFrame } from '../../lib/keys'
import { VOLUME_MAX, canCut, hasSource, volumeProp } from '../../lib/project'
import { fadeGain, fadeLengths } from '../../lib/audioChain'
import { selectedClips } from '../../lib/selection'
import { formatTC } from '../../lib/timecode'
import { waveLevel, waveforms } from '../../lib/waveform'
import { beginTextEdge, restoreTextCut, setCutEdge, setTextCutEdge, toggleCut, usePauseEditor } from '../../lib/pauseEditor'
import { compoundParts, isCompound } from '../../lib/compound'
import { speedLabel, speedPart } from '../../lib/speed'
import type { EditCut } from '../../lib/autoEdit'
import type { Asset, Clip, SourceClip, VideoClip } from '../../lib/types'
import { cx } from '../ui/controls'
import { FxIcon, LayerIcon, LockIcon, VolumeIcon } from '../ui/LayerIcons'
import { usePointerDrag, type DragPoint } from '../ui/usePointerDrag'
import { CLIP_PAD, FILM_OFF_H, WAVE_H } from './layout'
import { KIND_COLOR, KIND_FILL, KIND_RING } from './kindColors'
import { themeColor, useTheme } from '../../lib/theme'
import { trackIndex } from '../../lib/tracks'


/** Громкость ↔ высота линии на волне (0..1): 100% — на 70% высоты, выше — усиление до 200%. */
const UNITY = 0.7
const volToLevel = (v: number) => (v <= 1 ? v * UNITY : UNITY + ((v - 1) / (VOLUME_MAX - 1)) * (1 - UNITY))
const levelToVol = (l: number) => (l <= UNITY ? l / UNITY : 1 + ((l - UNITY) / (1 - UNITY)) * (VOLUME_MAX - 1))
const volLabel = (v: number) => (v <= 0.001 ? 'без звука' : `${Math.round(v * 100)}%  ${v >= 0.999 && v <= 1.001 ? '0 дБ' : `${v > 1 ? '+' : '−'}${Math.abs(20 * Math.log10(v)).toFixed(1)} дБ`}`)

export interface ClipViz {
  id: string
  ids: string[]
  dy: number
  /** Строка, на которую ляжет клип */
  row: string | null
  /** Линия новой строки, px от верха дорожек */
  line: number | null
  overlap: boolean
  /** Группа, в которую ляжет клип */
  into: string | null
}

export function ClipBlock({
  c,
  asset,
  sound,
  left,
  width,
  height,
  viewLeft,
  viewW,
  pps,
  fps,
  selected,
  ladder,
  step,
  into,
  linkColor,
  hiddenSpan,
  blade,
  viz,
  status,
  onDown,
  onTrimDown,
  onMenu,
  onTip,
}: {
  c: Clip
  asset: Asset | undefined
  /** У клипа есть звук — снизу волна с линией громкости */
  sound: boolean
  left: number
  width: number
  height: number
  /** Видимая часть дорожек: значки клипа прилипают к левому краю, кадры рисуются только в ней */
  viewLeft: number
  viewW: number
  pps: number
  fps: number
  selected: boolean
  /** Зажаты ⌥⌘ над выделенным: потянуть — лесенка */
  ladder?: boolean
  /** Номер ступени, пока тянем лесенку (0 — стоит) */
  step?: number
  /** Сюда положат перетаскиваемое */
  into?: boolean
  /** Доступный родитель движения под указателем */
  linkColor?: string
  /** Часть клипа за окном группы: там он не виден */
  hiddenSpan?: { left: number; right: number } | null
  blade: boolean
  viz: ClipViz | null
  status: { busy: boolean; pending: boolean } | null
  onDown: (e: RPointerEvent) => void
  onTrimDown: (e: RPointerEvent, edge: 'start' | 'end') => void
  onMenu: (e: RMouseEvent) => void
  onTip: (text: string | null, x: number, y: number) => void
}) {
  const color = KIND_COLOR[c.kind]
  const lengths = animFrames(c, fps)
  const edgePositions = [Math.max(15, Math.min(width - 15, lengths[0] * pps / fps)), Math.max(15, Math.min(width - 15, width - lengths[1] * pps / fps))]
  // Ручки шириной 14 px не наезжают друг на друга: на коротком клипе расходятся от середины
  if (c.enter && c.exit && edgePositions[1] - edgePositions[0] < 14) {
    const middle = Math.max(22, Math.min(width - 22, (edgePositions[0] + edgePositions[1]) / 2))
    edgePositions[0] = middle - 7
    edgePositions[1] = middle + 7
  }
  const scope = useEditor((s) => c.kind === 'adjust' && c.scope !== 'all' ? adjustLabel(s.clips, c) : null)
  const followTint = useEditor((s) => c.follow ? followColor(s.clips, c.follow) : undefined)
  const applied = canCut(c) && c.cutout?.applied
  const locked = c.locked
  const handle = Math.max(3, Math.min(8, width / 4))
  // Справа сверху: значок вида слоя и «fx», если есть эффекты. Узкому клипу — только самое нужное
  const showKind = width >= 40 && !(c.kind === 'audio' && width < 90)
  const showFx = c.effects.length > 0 && width >= 56
  const fxActive = c.fxOn && c.effects.some((e) => e.enabled)
  const pad = Math.max(0, Math.min(viewLeft - left, width - 60))
  // Внутри: кадры сверху, волна звука снизу
  // Составной клип рисуется как то, из чего он: кадры и волна частей
  const compound = c.kind === 'group' ? c.compound : null
  const waveH = c.kind === 'audio' || compound === 'audio' ? height : (c.kind === 'video' && sound) || compound === 'video' ? Math.min(WAVE_H, Math.max(Math.round(height / 2), height - FILM_OFF_H)) : 0
  const filmH = c.kind === 'video' || c.kind === 'image' || compound === 'video' ? height - waveH : 0
  // Холст — только на видимую часть клипа: на крупном масштабе клип шире любого холста
  const x0 = Math.max(0, Math.floor(viewLeft - left - 160))
  const x1 = Math.min(width, Math.ceil(viewLeft + viewW - left + 160))
  const media = filmH > 0 || waveH > 0
  // Диагональ анимации — по кадрам: на волне видео свои ручки появления и затухания звука
  const rampH = filmH > 0 && waveH > 0 ? filmH : height
  // Кадры на клипах выключены — над волной просто полоса цвета клипа
  const filmOn = useFilmstripOn((s) => s.on)
  const framed = filmH > 0 && filmOn
  // Значки поверх кадров или волны — на тёмной плашке; над полосой без кадров — как у текста
  const overlay = framed || filmH === 0 && waveH > 0
  // Значки состояния слева сверху — только если есть что показать: пустой плашки нет
  const speed = useEditor((s) => (hasSource(c) || isCompound(c) ? speedPart(s.clips, c)?.speed ?? 0 : 0))
  const changed = speed > 0 && Math.abs(speed - 1) > 0.004
  const badges = changed || step !== undefined || locked || applied || !!c.follow || (c.kind === 'video' && !!stabEffect(c)) || !!scope || asset?.kind === 'missing'
  // Над кадрами и волной значки — на тёмной плашке, у текста — по центру клипа
  // У папки значки состояния сверху, под ними — дорожки содержимого; значок вида — справа по центру
  const lanes = c.kind === 'group' && !compound
  const labelH = (c.kind === 'video' && (framed || waveH > 0)) || c.kind === 'audio' ? LABEL_H : c.kind === 'video' ? filmH : lanes ? FOLDER_LABEL_H : height
  // Значок папки — по центру высоты клипа справа (сверху у него почти не было места, просьба 2026-12-09); дорожки содержимого
  // кончаются перед значками, а не уходят под них
  const laneGap = lanes ? 6 + ((showKind ? 1 : 0) + (showFx ? 1 : 0)) * 15 + 4 : 0
  // Плашка поверх кадров и волны: в светлой теме — цветом самого клипа с белым значком, как у остальных клипов; чёрный квадрат
  // там выглядел дырой (просьба 2026-12-09). Без плашки (на заливке) подпись в светлой белая, как значок
  const light = useTheme((s) => s.theme === 'light')
  const chip = overlay ? 'rounded-[2px] bg-black/55 light:bg-(--clip) light:text-white px-1 leading-[15px]' : 'light:text-white'
  const src = hasSource(c) ? c : null
  const fadeHandles = !!src && !blade && !src.muted && !locked && width >= 44
  // Разметка «Убрать паузы» — только у слоя, открытого в окне
  const pauseCuts = usePauseEditor((s) => (s.clipId === c.id ? s.cuts : null))
  const wordCuts = usePauseEditor((s) => (s.clipId === c.id ? s.textCuts : null))
  const pauseAt = usePauseEditor((s) => s.at)
  return (
    <div
      data-clip={c.id}
      // Длительность — в подсказке при наведении: внутри клипа только значок (просьба 2026-12-08)
      title={`${c.name} · ${formatTC(c.duration, fps)}${changed ? ` · скорость ${speedLabel(speed)}` : ''}`}
      data-link-highlight={linkColor ? '' : undefined}
      // Вид клипа — .tl-clip в index.css: заливка цветом вида, тёмные черты цветом фона слева и справа (видны стыки),
      // наведение светлее, выделение ещё светлее и с рамкой светлым тоном цвета вида
      data-selected={selected || viz ? '' : undefined}
      data-into={into || viz?.overlap ? '' : undefined}
      data-media={framed ? '' : undefined}
      className={cx(
        'tl-clip group/clip absolute overflow-hidden',
        blade ? '' : ladder ? 'cursor-ew-resize' : 'cursor-grab active:cursor-grabbing',
        viz ? 'z-30 shadow-[0_10px_24px_-6px_var(--color-shade)]' : 'z-[2]',
        c.hidden && 'opacity-40',
        // Заблокированный клип не отвечает на мышь: клик проходит сквозь него, как по пустому месту
        locked && 'pointer-events-none',
      )}
      // Заливка непрозрачная: поднятый клип не просвечивает чужие клипы под ним
      style={{ left, width, top: CLIP_PAD, height, ['--clip' as string]: KIND_FILL[c.kind], ['--clip-ring' as string]: KIND_RING[c.kind], background: linkColor ? `color-mix(in srgb, ${linkColor} 30%, var(--color-panel))` : undefined, boxShadow: linkColor ? `0 0 0 2px ${linkColor}` : undefined, transform: viz?.dy ? `translateY(${viz.dy}px)` : undefined }}
      onPointerDown={onDown}
      onContextMenu={onMenu}
    >
      {media && x1 > x0 && (compound ? <CompoundMedia g={c} x0={x0} x1={x1} pps={pps} filmH={filmH} waveH={waveH} /> : <ClipCanvas c={c} asset={asset} x0={x0} x1={x1} pps={pps} filmH={filmH} waveH={waveH} />)}
      {c.kind === 'video' && c.motion && stabEffect(c) && filmH > 24 && x1 > x0 && <StabLine c={c} fps={fps} x0={x0} x1={x1} pps={pps} bottom={filmH - Math.min(3, c.tracks.length) * 3} />}
      {c.kind === 'video' && c.tracks.length > 0 && filmH > 16 && x1 > x0 && <TrackBars c={c} frameTimes={asset?.kind === 'video' ? asset.frameTimes : null} x0={x0} x1={x1} pps={pps} bottom={filmH} />}
      {lanes && x1 > x0 && <FolderLanes g={c} x0={x0} x1={Math.min(x1, width - laneGap)} pps={pps} top={badges ? FOLDER_LABEL_H : 4} height={height - (badges ? FOLDER_LABEL_H : 4) - 4} />}
      {badges && <div className="pointer-events-none absolute top-0 z-[3] flex items-center" style={{ left: 6 + pad, height: labelH, maxWidth: Math.max(0, width - 10 - pad - (showKind ? 15 : 0) - (showFx ? 15 : 0)) }}>
        <span className={cx('flex min-w-0 items-center gap-1 truncate text-[10.5px] font-medium text-fg/90', chip)}>
          {step !== undefined && (
            <span data-ladder-step={step + 1} className="shrink-0 bg-accent px-1 font-mono text-[9.5px] leading-[13px] font-bold text-white">
              {step + 1}
            </span>
          )}
          {changed && <span data-clip-speed={speed} className="shrink-0 tabular-nums">{speedLabel(speed)}</span>}
          {locked && <LockIcon size={10} className="shrink-0 text-white" />}
          {applied && <Scissors size={10} className="shrink-0 text-accent" />}
          {c.follow && <Crosshair size={10} className="shrink-0" aria-label="Едет за точкой" style={{ color: followTint }} />}
          {c.kind === 'video' && stabEffect(c) && <Vibrate size={10} className="shrink-0 text-accent" aria-label="Стабилизация" />}
          {scope && <span data-adjust-target="" className="max-w-[65%] shrink-0 truncate rounded-[2px] bg-black/40 px-1 text-[10px] text-white">→ {scope}</span>}
          {asset?.kind === 'missing' && <span className="shrink-0 text-warn" title={`Файл «${asset.name}» не найден`}>файл не найден</span>}
        </span>
      </div>}
      <div className="pointer-events-none absolute top-0 right-1.5 z-[3] flex items-center gap-1" style={{ height: lanes ? height : labelH }}>
        {status && !status.busy && status.pending && applied && (
          <span className="bg-warn px-1 text-[8.5px] font-bold text-black" title="Вырез досчитан не на всём слое">
            !
          </span>
        )}
        {(showKind || showFx) && (
          <span className={cx('flex items-center gap-1', overlay && 'rounded-[2px] bg-black/55 light:bg-(--clip) px-[3px] py-[2px]')}>
            {showKind && <span className={cx('flex shrink-0', overlay && !light ? '' : 'text-white')} style={overlay && !light ? { color } : undefined}><LayerIcon clip={c} asset={asset} size={11} /></span>}
            {showFx && (
              <span data-clip-fx={c.id} className={cx('flex shrink-0 text-white', !fxActive && 'opacity-40')} title={fxActive ? 'К слою применены эффекты' : 'Эффекты слоя выключены'}>
                <FxIcon size={11} />
              </span>
            )}
          </span>
        )}
      </div>
      {/* Зона анимации без заливки и границ по краям (просьба 2026-12-08): длительность видна по диагонали нарастания до ручки */}
      {canAnimate(c) && (['enter', 'exit'] as const).map((edge, i) => c[edge] && <div key={edge} data-anim-zone={edge} className="pointer-events-none absolute inset-y-0" style={{ [edge === 'enter' ? 'left' : 'right']: 0, width: lengths[i] * pps / fps }} />)}
      {canAnimate(c) && (blade || locked || width < 44) && (['enter', 'exit'] as const).map((edge, i) => c[edge] && <AnimRamp key={edge} edge={edge} x={edgePositions[i]} width={width} height={rampH} />)}
      {!blade && !locked && canAnimate(c) && width >= 44 && (['enter', 'exit'] as const).map((edge, i) => c[edge] && <AnimationHandle key={edge} c={c} edge={edge} frames={lengths[i]} pps={pps} fps={fps} offset={edgePositions[i]} width={width} height={rampH} onTip={onTip} />)}
      {status?.busy && <div className="shimmer pointer-events-none absolute inset-0 z-[2]" />}
      {hiddenSpan && hiddenSpan.left > 0 && <div className="pointer-events-none absolute inset-y-0 left-0 z-[3] bg-black/60 light:bg-white/60" style={{ width: hiddenSpan.left }} title="За окном папки: не видно" />}
      {hiddenSpan && hiddenSpan.right > 0 && <div className="pointer-events-none absolute inset-y-0 right-0 z-[3] bg-black/60 light:bg-white/60" style={{ width: hiddenSpan.right }} title="За окном папки: не видно" />}
      {src && waveH > 0 && (
        <>
          {src.muted ? (
            <span data-muted-label="" className="pointer-events-none absolute z-[3] flex items-center gap-1 rounded-[2px] bg-panel/90 px-1 text-[10px] whitespace-nowrap text-fg" style={{ left: 5 + pad, top: filmH + waveH - 16, height: 14 }}>
              <VolumeIcon muted size={11} />{width >= 90 && 'без звука'}
            </span>
          ) : (
            !isDynamic(volumeProp(src)) &&
            Math.abs(volumeProp(src).v - 1) > 0.004 &&
            width > 70 && (
              // Левее ручки затухания: значок едет вместе с ней и не закрывает её
              <span className="pointer-events-none absolute z-[3] bg-black/55 px-1 font-mono text-[9px] leading-[14px] text-white/75" style={{ top: filmH + waveH - 15, right: fadeHandles ? Math.min(width / 2, Math.max(9, fadeLengths(src)[1] * pps)) + 10 : 6 }}>
                {Math.round(volumeProp(src).v * 100)}%
              </span>
            )
          )}
          {!blade && !src.muted && !locked && <VolumeLine c={src} top={filmH} h={waveH} width={width} x0={x0} x1={x1} pps={pps} fps={fps} selected={selected} onTip={onTip} />}
          {fadeHandles && (['fadeIn', 'fadeOut'] as const).map((side) => <FadeHandle key={side} c={src} side={side} top={filmH} h={waveH} width={width} pps={pps} fps={fps} selected={selected} onTip={onTip} />)}
        </>
      )}
      {pauseCuts && <PauseMarks c={c} cuts={pauseCuts} at={pauseAt} pps={pps} fps={fps} filmH={filmH} waveH={waveH || height} x0={x0} x1={x1} onTip={onTip} />}
      {wordCuts && wordCuts.length > 0 && <PauseMarks words c={c} cuts={wordCuts} at={pauseAt} pps={pps} fps={fps} filmH={filmH} waveH={waveH || height} x0={x0} x1={x1} onTip={onTip} />}
      {!blade && !locked && (
        <>
          {/* Край для обрезки: при наведении — тонкая светлая черта у края, а не заливка */}
          <div className="group/trim absolute inset-y-0 left-0 z-[4] cursor-ew-resize" style={{ width: handle }} title={speed ? 'Потяни — обрезать начало, с ⌥ — сменить скорость' : 'Потяни — обрезать начало'} onPointerDown={(e) => onTrimDown(e, 'start')}>
            <span className="absolute inset-y-[3px] left-[2px] w-[2px] bg-white/0 transition-colors group-hover/trim:bg-white/80" />
          </div>
          <div className="group/trim absolute inset-y-0 right-0 z-[4] cursor-ew-resize" style={{ width: handle }} title={speed ? 'Потяни — обрезать конец, с ⌥ — сменить скорость' : 'Потяни — обрезать конец'} onPointerDown={(e) => onTrimDown(e, 'end')}>
            <span className="absolute inset-y-[3px] right-[2px] w-[2px] bg-white/0 transition-colors group-hover/trim:bg-white/80" />
          </div>
        </>
      )}
    </div>
  )
}

/** Паузы под удаление — красные полосы на волне слоя (над кадрами — лёгкий тон). Клик снимает или возвращает, края тянутся. */
function PauseMarks({ c, cuts, at, pps, fps, filmH, waveH, x0, x1, onTip, words = false }: { c: Clip; cuts: EditCut[]; at: number; words?: boolean; pps: number; fps: number; filmH: number; waveH: number; x0: number; x1: number; onTip: (text: string | null, x: number, y: number) => void }) {
  const d = c.start - at
  return (
    <>
      {cuts.map((k, i) => {
        const left = (k.a + d - c.start) * pps
        const width = Math.max(2, (k.b - k.a) * pps)
        if (left > x1 || left + width < x0) return null
        return <PauseMark key={i} i={i} cut={k} left={left} width={width} pps={pps} fps={fps} d={d} filmH={filmH} waveH={waveH} onTip={onTip} words={words} />
      })}
    </>
  )
}

/** words — вырез вычеркнутых слов из «Текста»: клик возвращает слова, края тянутся так же */
function PauseMark({ i, cut, left, width, pps, fps, d, filmH, waveH, onTip, words }: { words: boolean; i: number; cut: EditCut; left: number; width: number; pps: number; fps: number; d: number; filmH: number; waveH: number; onTip: (text: string | null, x: number, y: number) => void }) {
  const tip = (k: EditCut, x: number, y: number) => onTip(`${((k.b - k.a)).toFixed(2).replace('.', ',')} с · ${Math.round((k.b - k.a) * fps)} кадр.`, x, y)
  const click = usePointerDrag({
    threshold: 3,
    start: () => ({}),
    move: () => {},
    end: (_p, _i, moved, cancelled) => !moved && !cancelled && (words ? restoreTextCut(i) : toggleCut(i)),
  })
  const edge = (side: 'a' | 'b') => ({
    threshold: 1,
    start: (p: DragPoint) => {
      if (words) beginTextEdge()
      return { x: p.clientX, t: cut[side] + d }
    },
    move: (p: DragPoint, s: { x: number; t: number }) => {
      ;(words ? setTextCutEdge : setCutEdge)(i, side, s.t + (p.clientX - s.x) / pps)
      const k = words ? usePauseEditor.getState().textCuts[i] : usePauseEditor.getState().cuts[i]
      if (k) tip(k, p.clientX, p.clientY)
    },
    end: () => onTip(null, 0, 0),
  })
  const ea = usePointerDrag(edge('a'))
  const eb = usePointerDrag(edge('b'))
  const on = cut.on
  return (
    <div data-pause-mark={words ? undefined : i} data-word-mark={words ? i : undefined} data-on={on ? '' : undefined} className="absolute inset-y-0 z-[5] cursor-pointer" style={{ left, width }} title={words ? `Вырежется: «${cut.text ?? ''}». Клик — вернуть` : on ? 'Пауза будет вырезана. Клик — оставить' : 'Пауза останется. Клик — вырезать'} {...click}>
      {filmH > 0 && <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: filmH, background: on ? '#ff3b5226' : 'transparent' }} />}
      <div
        className="pointer-events-none absolute inset-x-0"
        style={{ top: filmH, height: waveH, background: on ? '#ff3b52b3' : 'repeating-linear-gradient(135deg, #ff3b5240 0 2px, transparent 2px 6px)', boxShadow: on ? 'inset 1px 0 #ff8a9a, inset -1px 0 #ff8a9a' : 'inset 0 0 0 1px #ff6b7dcc' }}
      />
      {width >= 8 && (['a', 'b'] as const).map((side) => (
        <div key={side} data-pause-edge={side} className="absolute inset-y-0 w-[5px] cursor-ew-resize hover:bg-white/40" style={{ [side === 'a' ? 'left' : 'right']: -2 }} {...(side === 'a' ? ea : eb)} />
      ))}
    </div>
  )
}

/**
 * Точки слежения видео: по полоске на точку у самого низа кадров — сплошная там, где точка посчитана, бледная — где
 * потеряна. Вместо слоёв и ключей: видно, что и где посчитано.
 */
function TrackBars({ c, frameTimes, x0, x1, pps, bottom }: { c: VideoClip; frameTimes: ArrayLike<number> | null; x0: number; x1: number; pps: number; bottom: number }) {
  if (!frameTimes) return null
  const list = c.tracks.slice(0, 3)
  return <svg data-track-bars="" className="pointer-events-none absolute z-[1]" style={{ left: x0, top: bottom - list.length * 3, width: x1 - x0, height: list.length * 3 }} width={x1 - x0} height={list.length * 3}>
    {list.map((t, i) => {
      const status = trackStatus(t, frameTimes)
      // Отрезки одинакового состояния вдоль видимой части клипа
      const spans: { a: number; b: number; s: string }[] = []
      for (let x = x0; x < x1; x += 2) {
        const f = fileFrame(frameTimes, c.srcIn + (x / pps) * c.speed), st = status[f] ?? 'none'
        const last = spans[spans.length - 1]
        if (last && last.s === st) last.b = x + 2
        else spans.push({ a: x, b: x + 2, s: st })
      }
      const color = trackColor(c.tracks.indexOf(t))
      return <g key={t.id} data-track-bar={t.id}>
        {spans.filter((s) => s.s !== 'none').map((s, k) => <rect key={k} x={s.a - x0} y={(list.length - 1 - i) * 3} width={s.b - s.a} height={2} fill={color} fillOpacity={s.s === 'good' ? 0.95 : 0.3} />)}
      </g>
    })}
  </svg>
}

/** Цвет точки, за которой едет слой. */
function followColor(clips: Clip[], f: NonNullable<Clip['follow']>) {
  const v = trackParts(clips, f.videoId, f.trackId)[0]
  return v ? trackColor(v.tracks.findIndex((t) => t.id === f.trackId)) : undefined
}

/**
 * Влияние стабилизации на слой: тонкая линия по низу кадров — насколько сильно поправлен каждый кадр (выше — сильнее),
 * под ней мягкая заливка. Вместо ключей: смотреть, где тряска была сильной, а не править.
 */
function StabLine({ c, fps, x0, x1, pps, bottom }: { c: VideoClip; fps: number; x0: number; x1: number; pps: number; bottom: number }) {
  const fit = stabInfo(c, fps)
  if (!fit) return null
  const H = 14, step = 3
  const pts: string[] = []
  for (let x = x0; x <= x1; x += step) {
    const j = motionFrame(c.motion!.t, c.srcIn + (x / pps) * c.speed)
    pts.push(`${x - x0},${(H - 1 - fit.power[j] * (H - 4)).toFixed(1)}`)
  }
  const line = pts.join(' ')
  const id = `stab-${c.id}`
  return <svg data-stab-line="" className="pointer-events-none absolute z-[1]" style={{ left: x0, top: bottom - H, width: x1 - x0, height: H }} width={x1 - x0} height={H}>
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.4" /><stop offset="1" stopColor="var(--color-accent)" stopOpacity="0.05" /></linearGradient>
      <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="black" stopOpacity="0" /><stop offset="1" stopColor="black" stopOpacity="0.6" /></linearGradient>
    </defs>
    <rect x="0" y="0" width={x1 - x0} height={H} fill={`url(#${id}-bg)`} />
    <polygon points={`0,${H} ${line} ${x1 - x0},${H}`} fill={`url(#${id})`} />
    <polyline points={line} fill="none" stroke="var(--color-accent)" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
}

/** Полоса подписи у видео и звука, px */
const LABEL_H = 17
/** У папки: полоса значков состояния (замок и т. п.) сверху, если они есть; ниже — дорожки содержимого */
const FOLDER_LABEL_H = 13

/**
 * Что внутри папки: под значками по тонкой дорожке на каждую строку содержимого (до трёх верхних), на них — клипы цветом
 * своего вида и на своём времени. Видно, что папка объединяет, даже когда она закрыта (просьба 2026-12-08).
 */
function FolderLanes({ g, x0, x1, pps, top, height }: { g: Clip; x0: number; x1: number; pps: number; top: number; height: number }) {
  const clips = useEditor((s) => s.clips)
  const rows = useMemo(() => (trackIndex(clips).rows.get(g.track)?.children ?? []).slice().reverse().slice(0, 3), [clips, g.track])
  if (!rows.length || height < 3) return null
  const n = rows.length
  const lane = Math.max(2, Math.min(3, Math.floor((height - (n - 1)) / n)))
  const y0 = top + (height - (lane * n + (n - 1))) / 2
  return (
    <svg data-folder-lanes={g.id} className="pointer-events-none absolute z-[1]" style={{ left: x0, top: 0, width: x1 - x0, height: top + height }} width={x1 - x0} height={top + height}>
      {rows.map((r, i) =>
        r.clips.map((c) => {
          const a = Math.max(x0, (c.start - g.start) * pps)
          const b = Math.min(x1, (c.start + c.duration - g.start) * pps)
          if (b - a < 0.5) return null
          return <rect key={c.id} x={a - x0} y={y0 + i * (lane + 1)} width={b - a} height={lane} style={{ fill: KIND_COLOR[c.kind] }} fillOpacity={c.hidden ? 0.3 : 0.8} />
        }),
      )}
    </svg>
  )
}

/** Верхняя ручка не пересекает боковой захват обрезки даже при вписанном таймлайне. */
/** Центр ручки анимации от верха клипа, px: кружок целиком внутри клипа */
const HANDLE_Y = 6

/**
 * Нарастание анимации: тонкая диагональ от нижнего угла клипа к ручке — появление снизу слева вверх, исчезновение сверху
 * вниз вправо. Светлая линия на тёмной подложке-обводке: читается и на заливке, и на кадрах видео.
 */
function AnimRamp({ edge, x, width, height }: { edge: AnimEdge; x: number; width: number; height: number }) {
  const d = `M${edge === 'enter' ? 0 : width} ${height}L${x} ${HANDLE_Y}`
  return (
    <svg data-anim-ramp={edge} className="pointer-events-none absolute top-0 left-0 z-[2] overflow-visible" width={width} height={height}>
      <path d={d} stroke="rgb(0 0 0 / 0.45)" strokeWidth={2.5} fill="none" strokeLinecap="round" />
      <path d={d} stroke="rgb(255 255 255 / 0.8)" strokeWidth={1.1} fill="none" strokeLinecap="round" />
    </svg>
  )
}

function AnimationHandle({ c, edge, frames, pps, fps, offset, width, height, onTip }: { c: Clip; edge: AnimEdge; frames: number; pps: number; fps: number; offset: number; width: number; height: number; onTip: (text: string | null, x: number, y: number) => void }) {
  const [dragOffset, setDragOffset] = useState<number | null>(null)
  const tip = (n: number, x: number, y: number) => onTip(`${edge === 'enter' ? 'Появление' : 'Исчезновение'} · ${n} кадр. · ${(n / fps).toFixed(2)} с`, x, y)
  const sign = edge === 'enter' ? 1 : -1
  const handlers = usePointerDrag({
    threshold: 1,
    start: point => {
      const s = useEditor.getState()
      const ids = s.selection.includes(c.id) ? [...s.selection] : [c.id]
      if (!s.selection.includes(c.id)) s.select(c.id)
      const other = animFrames(c, fps)[edge === 'enter' ? 1 : 0]
      tip(frames, point.clientX, point.clientY)
      return { x: point.clientX, frames, ids, offset, pps, fps, max: Math.max(1, Math.round(c.duration * fps) - 1 - other) }
    },
    move: (point, d) => {
      const delta = (point.clientX - d.x) * d.fps / d.pps * sign
      const n = Math.max(1, d.frames + Math.round(delta))
      for (const id of d.ids) {
        const a = useEditor.getState().clips.find(x => x.id === id)?.[edge]
        if (a) setAnimation(id, edge, { ...a, frames: n })
      }
      // Кадры округлены, но захваченная ручка следует за мышью от своего нарисованного места.
      setDragOffset(d.offset + Math.min(d.max - d.frames, Math.max(1 - d.frames, delta)) * d.pps / d.fps * sign)
      tip(Math.min(d.max, n), point.clientX, point.clientY)
    },
    end: () => { setDragOffset(null); onTip(null, 0, 0) },
  })
  const x = dragOffset ?? offset
  // Ручка — белый кружок с тёмным краем на конце диагонали: заметна на любой заливке и на кадрах, под мышью чуть крупнее
  return <>
    <AnimRamp edge={edge} x={x} width={width} height={height} />
    <div data-anim-handle={edge} role="slider" aria-label={edge === 'enter' ? 'Длительность появления' : 'Длительность исчезновения'} aria-valuenow={frames} aria-valuemin={0} aria-valuemax={Math.max(0, Math.round(c.duration * fps) - 1)}
      className="group/anim absolute z-[7] flex h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center"
      style={{ left: x, top: HANDLE_Y }} title={`${edge === 'enter' ? 'Появление' : 'Исчезновение'} — потяни, чтобы изменить длительность`}
      {...handlers} onDoubleClick={e => e.stopPropagation()}>
      <span className={cx('h-[9px] w-[9px] rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.55),0_1px_3px_rgb(0_0_0/0.5)] transition-transform', dragOffset !== null ? 'scale-125' : 'group-hover/anim:scale-125')} />
    </div>
  </>
}

/** Блок составного клипа: кадры и волна каждой части на её месте, стыки — тонкой чертой. */
function CompoundMedia({ g, x0, x1, pps, filmH, waveH }: { g: Clip; x0: number; x1: number; pps: number; filmH: number; waveH: number }) {
  const clips = useEditor((s) => s.clips)
  const assets = useEditor((s) => s.assets)
  const parts = useMemo(() => (g.kind === 'group' ? compoundParts(clips, g) : []), [clips, g])
  return (
    <>
      {parts.map((p, i) => {
        const left = (p.start - g.start) * pps
        const w = p.duration * pps
        const a = Math.max(0, x0 - left)
        const b = Math.min(w, x1 - left)
        if (b <= a) return null
        return (
          <div key={p.id} className="pointer-events-none absolute top-0 overflow-hidden" style={{ left, width: w, height: filmH + waveH }}>
            <ClipCanvas c={p} asset={assets[p.assetId]} x0={a} x1={b} pps={pps} filmH={filmH} waveH={waveH} />
            {i > 0 && <div className="absolute inset-y-0 left-0 w-px bg-black/70" />}
          </div>
        )
      })}
    </>
  )
}

/** Кадры и волна звука внутри клипа — на холсте, только видимая часть [x0, x1) (px от начала клипа). */
function ClipCanvas({ c, asset, x0, x1, pps, filmH, waveH }: { c: Clip; asset: Asset | undefined; x0: number; x1: number; pps: number; filmH: number; waveH: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  // Дорисовываем по мере готовности миниатюр и волны
  const stripV = useSyncExternalStore(filmstrip.subscribe, filmstrip.getVersion)
  // Кадры выключены кнопкой у таймлайна: место под ними остаётся цветом клипа
  const filmOn = useFilmstripOn((s) => s.on)
  const waveV = useSyncExternalStore(waveforms.subscribe, waveforms.getVersion)
  const srcIn = hasSource(c) ? c.srcIn : 0
  const speed = hasSource(c) ? c.speed : 1
  const volume = hasSource(c) ? volumeProp(c) : null
  const fps = useEditor((s) => s.project.fps) || 30
  const muted = hasSource(c) && c.muted
  const kind = c.kind
  const height = filmH + waveH
  // Цвета волны — от темы: перерисовать при её смене
  const theme = useTheme((s) => s.theme)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = Math.max(1, Math.round((x1 - x0) * dpr))
    const H = Math.max(1, Math.round(height * dpr))
    if (cv.width !== W) cv.width = W
    if (cv.height !== H) cv.height = H
    const ctx = cv.getContext('2d')!
    ctx.clearRect(0, 0, W, H)
    if (filmH > 0 && asset && filmOn) drawFilm(ctx, asset, srcIn, speed, x0, x1, pps, filmH, dpr)
    if (waveH > 0 && asset && volume && (kind === 'video' || kind === 'audio')) drawWave(ctx, kind, asset.id, srcIn, speed, c, fps, muted, x0, pps, filmH, waveH, dpr, W)
  }, [stripV, waveV, filmOn, asset, kind, srcIn, speed, volume, c, fps, muted, x0, x1, pps, filmH, waveH, height, theme])
  return <canvas ref={ref} className="pointer-events-none absolute top-0" style={{ left: x0, width: x1 - x0, height }} />
}

/** Полоска кадров: миниатюры встык от начала клипа, каждая — кадр в её левом краю. */
function drawFilm(ctx: CanvasRenderingContext2D, asset: Asset, srcIn: number, speed: number, x0: number, x1: number, pps: number, filmH: number, dpr: number) {
  if (asset.kind === 'audio') return
  const th = Math.max(2, Math.round(filmH * dpr))
  const tw = Math.max(12, (filmH * asset.width) / asset.height)
  const i0 = Math.floor(x0 / tw)
  const i1 = Math.ceil(x1 / tw)
  const tilePx = Math.ceil(tw * dpr)
  ctx.fillStyle = '#ffffff0d'
  if (asset.kind === 'missing' || asset.kind === 'model') {
    for (let i = i0; i < i1; i++) ctx.fillRect(Math.round((i * tw - x0) * dpr) + 1, 1, tilePx - 2, th - 2)
  } else if (asset.kind === 'image') {
    const bmp = filmstrip.image(asset, th)
    for (let i = i0; i < i1; i++) {
      const x = Math.round((i * tw - x0) * dpr)
      if (bmp) ctx.drawImage(bmp, x, 0, tilePx, th)
      else ctx.fillRect(x + 1, 1, tilePx - 2, th - 2)
    }
  } else {
    const perTile = (tw / pps) * speed * (asset.fps || 30)
    // Справа налево: очередь распаковки берёт свежие запросы первыми — так кадры появятся слева направо
    for (let i = i1 - 1; i >= i0; i--) {
      const t = srcIn + ((i * tw) / pps) * speed
      const f = Math.min(asset.frameCount - 1, frameAt(asset.frameTimes, t + 1e-4))
      const bmp = filmstrip.frame(asset.id, f, th, Math.ceil(perTile / 2))
      const x = Math.round((i * tw - x0) * dpr)
      if (bmp) ctx.drawImage(bmp, x, 0, tilePx, th)
      else ctx.fillRect(x + 1, 1, tilePx - 2, th - 2)
    }
  }
  // Тонкие разделители между кадрами
  ctx.fillStyle = '#0000004d'
  for (let i = i0 + 1; i < i1; i++) ctx.fillRect(Math.round((i * tw - x0) * dpr), 0, 1, th)
}

/** Волна звука: столбики снизу вверх, высота — по громкости слоя (линия громкости — их потолок). */
function drawWave(
  ctx: CanvasRenderingContext2D,
  kind: 'video' | 'audio',
  assetId: string,
  srcIn: number,
  speed: number,
  clip: Clip,
  fps: number,
  muted: boolean,
  x0: number,
  pps: number,
  top: number,
  h: number,
  dpr: number,
  W: number,
) {
  const y0 = Math.round(top * dpr)
  const hh = Math.round(h * dpr)
  // При выключенном звуке и фон, и столбики нейтральные, но огибающая остаётся читаемой.
  ctx.fillStyle = muted ? themeColor('line-strong') : themeColor(`wave-${kind}`)
  ctx.fillRect(0, y0, W, hh)
  const w = waveforms.get(assetId)
  if (!w || !w.peaks.length) return
  const volume = volumeProp(clip)
  const [fi, fo] = hasSource(clip) ? fadeLengths(clip) : [0, 0]
  // Появление и затухание видны на волне так же, как ключи громкости
  const animated = isDynamic(volume) || fi > 0 || fo > 0
  const flat = volToLevel(volume.v) * (hh - 2)
  ctx.fillStyle = muted ? themeColor('muted') : themeColor(`wave-${kind}-hi`)
  ctx.beginPath()
  const dt = speed / (dpr * pps)
  for (let px = 0; px < W; px++) {
    const ta = srcIn + ((x0 + px / dpr) / pps) * speed
    const v = waveLevel(w, ta, ta + dt)
    if (v <= 0) continue
    // Столбики повторяют линию громкости, в том числе анимированную
    const T = clip.start + (x0 + px / dpr) / pps
    const level = animated ? volToLevel(Math.max(0, numAt(clip, 'volume', T, fps)) * (hasSource(clip) ? fadeGain(clip, T) : 1)) * (hh - 2) : flat
    const bh = Math.max(1, v * level)
    ctx.rect(px, y0 + hh - bh, 1, bh)
  }
  ctx.fill()
}

/**
 * Появление и затухание звука: квадратик в верхнем углу волны, на линии громкости. Тянешь к середине — длиннее,
 * шаг — кадр проекта. Двойной клик убирает. Правит все выделенные слои со звуком, одна отмена на жест.
 */
function FadeHandle({ c, side, top, h, width, pps, fps, selected, onTip }: { c: SourceClip; side: 'fadeIn' | 'fadeOut'; top: number; h: number; width: number; pps: number; fps: number; selected: boolean; onTip: (text: string | null, x: number, y: number) => void }) {
  const [fi, fo] = fadeLengths(c)
  const len = side === 'fadeIn' ? fi : fo
  // Не ближе 9 px к краю: там захват обрезки
  const x = side === 'fadeIn' ? Math.max(9, Math.min(width / 2 - 2, len * pps)) : Math.min(width - 9, Math.max(width / 2 + 2, width - len * pps))
  const y = top + (1 - volToLevel(Math.max(0, numAt(c, 'volume', side === 'fadeIn' ? c.start + len : c.start + c.duration - len, fps)))) * h
  const name = side === 'fadeIn' ? 'Появление звука' : 'Затухание звука'
  const tip = (v: number, cx: number, cy: number) => onTip(`${name} · ${v.toFixed(2).replace('.', ',')} с`, cx, cy)
  const set = (ids: string[], v: number) => useEditor.setState((s) => ({ clips: s.clips.map((x) => (ids.includes(x.id) && hasSource(x) ? { ...x, [side]: Math.min(x.duration, Math.max(0, v)) } : x)) }))
  const handlers = usePointerDrag({
    threshold: 1,
    start: point => {
      const s = useEditor.getState()
      if (!s.selection.includes(c.id)) s.select(c.id)
      const ids = selectedClips(c.id).filter(hasSource).map(x => x.id)
      tip(len, point.clientX, point.clientY)
      return { x: point.clientX, v: len, ids }
    },
    move: (point, d) => {
      const dx = (point.clientX - d.x) * (side === 'fadeIn' ? 1 : -1)
      const v = Math.max(0, Math.round((d.v + dx / pps) * fps) / fps)
      set(d.ids, v)
      tip(Math.min(c.duration, v), point.clientX, point.clientY)
    },
    end: () => onTip(null, 0, 0),
  })
  return (
    <div
      data-fade-handle={side}
      role="slider"
      aria-label={name}
      aria-valuenow={Math.round(len * 100) / 100}
      title={`${name} — тяни к середине клипа · двойной клик — убрать`}
      className={cx('absolute z-[5] flex h-[13px] w-[13px] -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center', len > 0 || selected ? 'opacity-100' : 'opacity-0 group-hover/clip:opacity-100')}
      // У звукового слоя линия громкости идёт через подпись: ручка ниже подписи, чтобы не закрывать имя и длительность
      style={{ left: x, top: Math.min(top + h - 6, Math.max(c.kind === 'audio' ? LABEL_H + 5 : top + 6, y)) }}
      {...handlers}
      onDoubleClick={(e) => {
        e.stopPropagation()
        checkpoint()
        set(selectedClips(c.id).filter(hasSource).map((x) => x.id), 0)
        checkpoint()
      }}
    >
      <span className="h-[7px] w-[7px] bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.7)]" />
    </div>
  )
}

/**
 * Линия громкости на волне: тянуть вверх / вниз (Shift — точнее), двойной клик — 100%.
 * Анимированная громкость — кривая: тянешь кривую в какой-то точке — ключ на этом кадре.
 */
function VolumeLine({
  c,
  top,
  h,
  width,
  x0,
  x1,
  pps,
  fps,
  selected,
  onTip,
}: {
  c: SourceClip
  top: number
  h: number
  width: number
  x0: number
  x1: number
  pps: number
  fps: number
  selected: boolean
  onTip: (text: string | null, x: number, y: number) => void
}) {
  const p = volumeProp(c)
  const animated = isDynamic(p)
  /** Кадр шкалы под курсором: рядом с ключом — сам ключ. */
  const frameUnder = (clientX: number, el: Element) => {
    const box = (el as SVGGraphicsElement).ownerSVGElement ?? el
    const x = clientX - box.getBoundingClientRect().left + x0
    const near = visibleKeys(p, c, fps).find((k) => Math.abs((k.f - c.animIn) * (pps / fps) - x) < 6)
    return near ? near.f : clampToWindow(c, c.animIn + Math.round((x / pps) * fps), fps)
  }
  const handlers = usePointerDrag({
    threshold: 1,
    start: point => {
      const el = document.elementFromPoint(point.clientX, point.clientY)
      if (!el) return null
      const f = animated ? frameUnder(point.clientX, el) : 0
      const v0 = animated ? evalProp(p, f) : p.v
      useEditor.getState().select(c.id)
      onTip(`Громкость ${volLabel(v0)}`, point.clientX, point.clientY)
      return { y0: point.clientY, l0: volToLevel(v0), f }
    },
    move: (point, d) => {
      const l = Math.min(1, Math.max(0, d.l0 + ((d.y0 - point.clientY) / h) * (point.shiftKey ? 0.15 : 1)))
      let v = Math.round(levelToVol(l) * 100) / 100
      // 100% притягивает
      if (!point.shiftKey && Math.abs(v - 1) < 0.05) v = 1
      writePropAtFrame(c.id, 'volume', d.f, v)
      onTip(`Громкость ${volLabel(v)}`, point.clientX, point.clientY)
    },
    end: () => onTip(null, 0, 0),
  })
  const events = {
    ...handlers,
    onDoubleClick: (e: RMouseEvent<Element>) => {
      e.stopPropagation()
      writePropAtFrame(c.id, 'volume', animated ? frameUnder(e.clientX, e.currentTarget) : 0, 1)
    },
  }
  const [fi, fo] = fadeLengths(c)
  if (!animated && !fi && !fo) {
    const y = top + (1 - volToLevel(p.v)) * h
    return (
      <div
        className="group/vol absolute inset-x-0 z-[2] cursor-ns-resize touch-none"
        style={{ top: y - 4, height: 9 }}
        title={`Громкость ${volLabel(p.v)} — тяни вверх или вниз (Shift — точнее) · двойной клик — 100%`}
        data-volume-line=""
        {...events}
      >
        <div className={cx('absolute inset-x-0 top-1/2 h-px -translate-y-1/2 transition-colors', selected ? 'bg-white/90' : 'bg-white/40 group-hover/vol:bg-white/90')} />
      </div>
    )
  }
  // Кривая: только видимая часть [x0, x1), точка каждые 3 px плюс точные значения у ключей
  const pts: string[] = []
  const a = Math.max(0, x0)
  const b = Math.min(width, x1)
  const yAt = (x: number) => top + (1 - volToLevel(Math.max(0, numAt(c, 'volume', c.start + x / pps, fps)) * fadeGain(c, c.start + x / pps))) * h
  // Точки каждые 3 px и точные изломы на концах появления и затухания
  const xs = [...Array.from({ length: Math.floor((b - a) / 3) + 1 }, (_, i) => a + i * 3), ...[fi * pps, width - fo * pps].filter((x) => x > a && x < b)].sort((p, q) => p - q)
  for (const x of xs) pts.push(`${(x - x0).toFixed(1)},${yAt(x).toFixed(1)}`)
  const dots = animated ? visibleKeys(p, c, fps).map((k) => (k.f - c.animIn) * (pps / fps)) : []
  // Клип целиком за краем окна — рисовать нечего
  if (!pts.length) return null
  const d = `M${pts.join('L')}`
  return (
    <svg className="pointer-events-none absolute top-0 z-[2] overflow-visible" style={{ left: x0, width: Math.max(0, x1 - x0), height: top + h }}>
      <path data-volume-line="" d={d} fill="none" stroke="transparent" strokeWidth={10} pointerEvents="stroke" className="cursor-ns-resize touch-none" {...events}>
        <title>{animated ? 'Громкость с ключами — тяни кривую: ключ на этом кадре (Shift — точнее) · двойной клик — 100%' : `Громкость ${volLabel(p.v)} — тяни вверх или вниз (Shift — точнее) · двойной клик — 100%`}</title>
      </path>
      <path d={d} fill="none" stroke={selected ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)'} strokeWidth={1} pointerEvents="none" />
      {dots.map((x) => (
        <circle key={x} cx={x - x0} cy={yAt(x)} r={2} fill={c.color} stroke="rgba(0,0,0,0.7)" strokeWidth={0.75} pointerEvents="none" />
      ))}
    </svg>
  )
}
