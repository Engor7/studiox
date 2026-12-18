/// Раскладка таймлайна: плоский список отображаемых строк из дорожек и раскрытий,
/// активный объект строки и правило показа ключей по выделению.
import { axisOf, axisPath } from '../../lib/propAxes'
import { isDynamic } from '../../lib/behaviors'
import { BEHAVIORS, bhPath } from '../../lib/behaviorDefs'
import { animFrames, canAnimate, findAnimPreset } from '../../lib/enterExit'
import { fxInfo, isAudioFx } from '../../lib/audioFx'
import { rowOpen, type RowView } from '../../store/editor'
import { useFilmstripOn } from '../../lib/filmstrip'
import { hasSound } from '../../lib/project'
import { animatedPaths, clipPaths } from '../../lib/keys'
import { SECTIONS_OPEN, allMasks, clipDefs, formatNumber, isObject, propDef, propTitle, shownFxDefs, type PropDef } from '../../lib/props'
import { maskName } from '../../lib/layerMasks'
import { depthRows } from '../../lib/depth'
import { trackIndex, tracksOf, type TrackRow } from '../../lib/tracks'
import type { Asset, Behavior, Clip, Effect } from '../../lib/types'

/** Строка текста / картинки */
export const ROW_H = 34
/** Строка раздела и строка свойства */
export const SECTION_H = 22
export const PROP_H = 24
export const RULER_H = 26
/** Панель кнопок над дорожками вместе с нижней линией: на этой же высоте линия у колонки индикаторов уровня */
export const TOOLBAR_H = 49
/** Отступ клипа от краёв строки */
export const CLIP_PAD = 5
/** Кадры внутри видеоклипа */
export const FILM_H = 38
/** Кадры выключены кнопкой у таймлайна: над волной остаётся узкая полоса значков, видео ниже (просьба 2026-12-08) */
export const FILM_OFF_H = 17
/** Волна звука под кадрами видео */
export const WAVE_H = 20
/** Звуковой клип */
export const AUDIO_H = 30
/** Полоса горизонтальной прокрутки под дорожками */
export const HBAR_H = 12
/** Отступ оси времени от колонки названий: ключ на кадре 0 и головка плейхеда видны целиком */
export const T_PAD = 10
/** Отступ строки содержимого группы, на уровень */
export const DEPTH_STEP = 14

/**
 * Высота клипа без отступов: видео — кадры (+ волна, если есть звук), звук — волна. film — кадры на клипах включены:
 * без них у видео вместо кадров узкая полоса, видео без звука — как обычная строка.
 */
export function clipHeight(c: Clip, assets: Record<string, Asset>, film = true) {
  const filmH = film ? FILM_H : FILM_OFF_H
  if (c.kind === 'video') return hasSound(c, assets) ? filmH + WAVE_H : film ? FILM_H : ROW_H - CLIP_PAD * 2
  if (c.kind === 'audio') return AUDIO_H
  // Составной клип выглядит как то, из чего он: кадры и волна частей
  if (c.kind === 'group' && c.compound) return c.compound === 'video' ? filmH + WAVE_H : AUDIO_H
  return ROW_H - CLIP_PAD * 2
}

/**
 * Активный объект строки: выделенный, иначе тот, что под плейхедом, иначе первый.
 * К нему относятся название и свойства строки.
 */
export function activeClip(clips: Clip[], selection: string[], time: number): Clip | undefined {
  for (let i = selection.length - 1; i >= 0; i--) {
    const sel = clips.find((c) => c.id === selection[i])
    if (sel) return sel
  }
  return clips.find((c) => time >= c.start - 1e-4 && time < c.start + c.duration - 1e-4) ?? clips[0]
}

/** Чьи ключи видны на строке: выделенные объекты; на строке ничего не выделено — все. */
export function shownClips(clips: Clip[], selection: string[]) {
  const sel = selection.length ? clips.filter((c) => selection.includes(c.id)) : []
  return sel.length ? sel : clips
}

interface RowBase {
  key: string
  /** Дорожка, к которой относится строка */
  track: string
  /** Вершина блока, в котором строка едет при перетаскивании: дорожка верхнего уровня */
  root: string
  /** Уровень вложенности в группы */
  depth: number
  top: number
  height: number
}

export type DisplayRow =
  | (RowBase & { kind: 'track'; row: TrackRow })
  /** sub — раздел внутри раздела: эффект под «Эффектами» */
  | (RowBase & { kind: 'section'; section: string; label?: string; sub?: boolean; inactive?: boolean; open: boolean; paths: string[]; clips: Clip[] })
  | (RowBase & { kind: 'applied'; clipId: string; entry: 'enter' | 'exit' | 'motionBlur' | 'effects'; label: string; detail?: string; paths: string[]; clips: Clip[] })
  | (RowBase & { kind: 'prop'; path: string; clipId: string; label: string; flat: boolean; sub?: boolean; clips: Clip[] })

/** Блок дорожки: сама строка, её свойства, строки содержимого. */
export interface RowBlock {
  top: number
  height: number
  /** Высота самой строки */
  main: number
}

export interface RowsLayout {
  /** Все отображаемые строки сверху вниз */
  display: DisplayRow[]
  blocks: Map<string, RowBlock>
  total: number
}

export interface LayoutOptions {
  assets: Record<string, Asset>
  rowView: Record<string, RowView>
  sectionOpen: Record<string, boolean>
  effectRowHeights: Record<string, number>
  selection: string[]
  fps: number
  /** Активный объект раскрытых строк */
  active: Map<string, string>
  /** Кадры на клипах включены (кнопка у таймлайна): от этого зависит высота видео */
  film: boolean
}

/** У эффекта с большим числом параметров на таймлайне только анимированные: иначе строка раздуется на два десятка рядов. */
const MANY_FX_PARAMS = 8
const splitChild = (c: Clip, path: string) => !!c.props[axisOf(path)?.path ?? '']?.split

type Push = (x: Record<string, unknown> & { kind: DisplayRow['kind']; key: string; height: number }) => void

/** Плоский список: выбранные или анимированные свойства, в порядке реестра. */
function flatProps(r: TrackRow, wanted: Set<string>, o: LayoutOptions, push: Push, depth: number) {
  const active = r.clips.find((c) => c.id === o.active.get(r.id)) ?? activeClip(r.clips, o.selection, 0) ?? r.clips[0]
  const shown = shownClips(r.clips, o.selection)
  const seen = new Set<string>()
  for (const c of [active, ...shown]) {
    for (const d of clipDefs(c)) {
      if (!wanted.has(d.path) || seen.has(d.path)) continue
      if (d.path === 'volume' && !hasSound(c, o.assets)) continue
      seen.add(d.path)
      push({ kind: 'prop', key: `p:${r.id}:${d.path}`, track: r.id, depth, height: PROP_H, path: d.path, clipId: c.id, label: d.label, flat: true, clips: r.clips })
    }
  }
}

function animatedOf(r: TrackRow, o: LayoutOptions) {
  const wanted = new Set<string>()
  for (const c of shownClips(r.clips, o.selection)) for (const p of animatedPaths(c, o.assets, o.fps)) wanted.add(p)
  return wanted
}

function subRows(r: TrackRow, view: RowView, o: LayoutOptions, push: Push, depth: number) {
  if (view.mode === 'all') {
    const active = r.clips.find((c) => c.id === o.active.get(r.id)) ?? r.clips[0]
    if (active.effects.length) push({ kind: 'applied', key: `a:${r.id}:effects`, track: r.id, depth, height: o.effectRowHeights[active.id] ?? 28, clipId: active.id, entry: 'effects', label: 'Эффекты слоя', paths: [], clips: r.clips })
    const paths = new Set(clipPaths(active, o.assets))
    // Числа масок на таймлайне — только с ключами: иначе каждая маска добавляла бы по семь строк
    const defs = clipDefs(active).filter((d) => !d.path.startsWith('bh:') && paths.has(d.path) && (!d.mask || (isDynamic(active.props[d.path]) || splitChild(active, d.path))))
    const sections = [...new Set(defs.map((d) => d.section))]
    const visual = active.effects.filter((e) => !isAudioFx(e.type))
    // Блок «Глубина» работает — его силы и фокус видны строками и без ключей, чтобы их можно было сразу анимировать
    const depthMain = new Set(depthRows(active))
    if ((visual.length || active.motionBlur && isObject(active) && active.kind !== 'null') && !sections.includes('Эффекты')) sections.push('Эффекты')
    /** Эффект — подраздел со своими параметрами. Неанимируемые и списки правятся в инспекторе */
    const effectSections = (list: Effect[], inSection: PropDef[]) => {
      for (const e of list) {
        const name = `fx:${e.id}`
        const kk = `${r.id}:${name}`
        const open2 = o.sectionOpen[kk] ?? true
        const own = inSection.filter((d) => d.fx?.id === e.id)
        push({ kind: 'section', key: `s:${kk}`, track: r.id, depth, height: SECTION_H, section: name, label: `${e.proximity ? 'Влияние · ' : ''}${fxInfo(e.type)?.name ?? e.type}${e.enabled ? '' : ' · выкл.'}`, inactive: !e.enabled || !active.fxOn || (e.proximity && active.kind === 'group' && !active.proximity?.enabled), sub: true, open: open2, paths: own.map((d) => d.path), clips: r.clips })
        if (!open2) continue
        for (const d of shownFxDefs(active, e, e.proximity).flatMap(d => [d, ...(active.props[d.path]?.split ? [0, 1, ...(d.dims === 2 ? [] : [2])].map(i => propDef(axisPath(d.path, i), active.kind)!) : [])])) {
          if (d.type === 'select' || d.fixed || (own.length > MANY_FX_PARAMS && !(isDynamic(active.props[d.path]) || splitChild(active, d.path)))) continue
          push({ kind: 'prop', key: `p:${r.id}:${d.path}`, track: r.id, depth, height: PROP_H, path: d.path, clipId: active.id, label: d.label, flat: false, sub: true, clips: r.clips })
        }
      }
    }
    for (const section of sections) {
      const k = `${r.id}:${section}`
      const open = o.sectionOpen[k] ?? (active.kind === 'group' ? false : SECTIONS_OPEN[section])
      const inSection = defs.filter((d) => d.section === section)
      // Обычный раздел без единой строки не показываем: иначе пустой заголовок, который нечем раскрыть
      const plain = section !== 'Маски' && section !== 'Эффекты' && section !== 'Звук'
      const rows = plain ? inSection.filter((d) => !d.rare || isDynamic(active.props[d.path]) || !!splitChild(active, d.path) || depthMain.has(d.path)) : []
      if (plain && !rows.length) continue
      push({ kind: 'section', key: `s:${k}`, track: r.id, depth, height: SECTION_H, section, open, paths: inSection.map((d) => d.path), clips: r.clips })
      if (!open) continue
      // Маски → «Эллипс» → анимированные числа. Неанимированные числа маски правятся в инспекторе
      if (section === 'Маски') {
        for (const m of allMasks(active)) {
          const own = inSection.filter((d) => d.mask === m.id && (isDynamic(active.props[d.path]) || splitChild(active, d.path)))
          if (!own.length) continue
          const kk = `${r.id}:mask:${m.id}`
          const open2 = o.sectionOpen[kk] ?? true
          push({ kind: 'section', key: `s:${kk}`, track: r.id, depth, height: SECTION_H, section: `mask:${m.id}`, label: maskName(active, m, true), sub: true, open: open2, paths: own.map((d) => d.path), clips: r.clips })
          if (!open2) continue
          for (const d of own) push({ kind: 'prop', key: `p:${r.id}:${d.path}`, track: r.id, depth, height: PROP_H, path: d.path, clipId: active.id, label: d.label, flat: false, sub: true, clips: r.clips })
        }
        continue
      }
      // Эффекты → Тень → параметры
      if (section === 'Эффекты') {
        if (active.motionBlur && isObject(active) && active.kind !== 'null') push({ kind: 'applied', key: `a:${r.id}:motionBlur`, track: r.id, depth, height: PROP_H, clipId: active.id, entry: 'motionBlur', label: 'Размытие в движении', paths: [], clips: r.clips })
        effectSections(visual, inSection)
        continue
      }
      // Звук → громкость, панорама → Эквалайзер → параметры
      if (section === 'Звук') {
        for (const d of inSection) if (!d.fx) push({ kind: 'prop', key: `p:${r.id}:${d.path}`, track: r.id, depth, height: PROP_H, path: d.path, clipId: active.id, label: d.label, flat: false, clips: r.clips })
        effectSections(active.effects.filter((e) => isAudioFx(e.type)), inSection)
        continue
      }
      for (const d of rows) push({ kind: 'prop', key: `p:${r.id}:${d.path}`, track: r.id, depth, height: PROP_H, path: d.path, clipId: active.id, label: d.label, flat: false, clips: r.clips })
    }
    if (canAnimate(active) && (active.enter || active.exit)) {
      const k = `${r.id}:Анимация`, open = o.sectionOpen[k] ?? active.kind !== 'group'
      push({ kind: 'section', key: `s:${k}`, track: r.id, depth, height: SECTION_H, section: 'Анимация', open, paths: [], clips: r.clips })
      if (open) for (const [i, edge] of (['enter', 'exit'] as const).entries()) {
        const a = active[edge]
        if (!a) continue
        const preset = findAnimPreset(a.preset)
        push({ kind: 'applied', key: `a:${r.id}:${edge}`, track: r.id, depth, height: PROP_H, clipId: active.id, entry: edge, label: `${edge === 'enter' ? 'Появление' : 'Исчезновение'} · ${preset?.name ?? 'Своя анимация'}`, detail: `${formatNumber(animFrames(active, o.fps)[i] / o.fps, 2)} с`, paths: [], clips: r.clips })
      }
    }
    const behaviors = Object.entries(active.props).flatMap(([path, p]) => (p.behaviors ?? []).map(b => ({ path, b })))
    if (behaviors.length) {
      const params = (b: Behavior) => Object.keys(active.props).filter(path => path.startsWith(bhPath(b, '')))
      const all = behaviors.flatMap(({ b }) => params(b))
      const k = `${r.id}:Поведения`, open = o.sectionOpen[k] ?? active.kind !== 'group'
      push({ kind: 'section', key: `s:${k}`, track: r.id, depth, height: SECTION_H, section: 'Поведения', open, paths: all, clips: r.clips })
      if (open) for (const { path, b } of behaviors) {
        const name = `bh:${b.id}`, kk = `${r.id}:${name}`, open2 = o.sectionOpen[kk] ?? false
        const owner = propDef(path, active.kind), own = params(b)
        const title = b.type === 'spin' && path !== 'rotation' && owner?.type !== 'angle' ? 'Рост значения' : BEHAVIORS[b.type].name
        push({ kind: 'section', key: `s:${kk}`, track: r.id, depth, height: SECTION_H, section: name, label: `${owner ? propTitle(owner) : path} · ${title}${b.enabled ? '' : ' · выкл.'}`, inactive: !b.enabled, sub: true, open: open2, paths: own, clips: r.clips })
        if (open2) for (const path of own) push({ kind: 'prop', key: `p:${r.id}:${path}`, track: r.id, depth, height: PROP_H, path, clipId: active.id, label: propDef(path)?.label ?? '', flat: false, sub: true, clips: r.clips })
      }
    }
    return
  }
  // U на папке — только её собственные свойства, как у прекомпозиции в After Effects
  flatProps(r, view.mode === 'list' ? new Set(view.paths) : animatedOf(r, o), o, push, depth)
}

/**
 * Строки разной высоты: видео со звуком выше всех, текст — ниже; под раскрытой строкой — её свойства и содержимое.
 * Свёрнутая папка прячет содержимое вместе с его свойствами: раскрытия строк внутри сохраняются и видны, когда папку откроют.
 */
export function layoutRows(rows: TrackRow[], o: LayoutOptions): RowsLayout {
  const display: DisplayRow[] = []
  const blocks = new Map<string, RowBlock>()
  let total = 0
  const pushTrack = (r: TrackRow, depth: number, root: string) => {
    let h = ROW_H
    for (const c of r.clips) h = Math.max(h, clipHeight(c, o.assets, o.film) + CLIP_PAD * 2)
    const top = total
    display.push({ kind: 'track', key: `t:${r.id}`, track: r.id, root, depth, top, height: h, row: r })
    total += h
    const push: Push = (x) => {
      display.push({ root, depth, ...x, top: total } as unknown as DisplayRow)
      total += x.height
    }
    const view = o.rowView[r.id]
    if (view) subRows(r, view, o, push, depth)
    if (rowOpen(view)) for (const c of [...r.children].reverse()) pushTrack(c, depth + 1, root)
    blocks.set(r.id, { top, height: total - top, main: h })
  }
  for (const r of rows) pushTrack(r, 0, r.id)
  return { display, blocks, total }
}

/** Часть состояния редактора, от которой зависит раскладка. */
export interface LayoutState {
  clips: Clip[]
  assets: Record<string, Asset>
  rowView: Record<string, RowView>
  sectionOpen: Record<string, boolean>
  effectRowHeights: Record<string, number>
  selection: string[]
  time: number
  project: { fps: number }
}

/** Строка-ключ активных объектов раскрытых строк: меняется, только если кто-то сменился. */
export function activeKeyOf(s: LayoutState) {
  let out = ''
  const { rows } = trackIndex(s.clips)
  for (const track in s.rowView) {
    const list = rows.get(track)?.clips
    const a = list && activeClip(list, s.selection, s.time)
    if (a) out += `${track}=${a.id}|`
  }
  return out
}

export function parseActiveKey(key: string) {
  const m = new Map<string, string>()
  for (const part of key.split('|')) {
    if (!part) continue
    const i = part.indexOf('=')
    m.set(part.slice(0, i), part.slice(i + 1))
  }
  return m
}

/** Раскладка по текущему состоянию — для обработчиков событий. */
export function layoutOf(s: LayoutState) {
  const rows = tracksOf(s.clips).reverse()
  const L = layoutRows(rows, {
    assets: s.assets,
    rowView: s.rowView,
    sectionOpen: s.sectionOpen,
    effectRowHeights: s.effectRowHeights,
    selection: s.selection,
    fps: s.project.fps || 30,
    active: parseActiveKey(activeKeyOf(s)),
    film: useFilmstripOn.getState().on,
  })
  return { rows, L }
}

/** Отображаемая строка под точкой y. */
export function displayRowAt(l: RowsLayout, y: number) {
  for (const r of l.display) if (y >= r.top && y < r.top + r.height) return r
  return null
}
