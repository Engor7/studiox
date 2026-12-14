/// Карточка «Хромакея»: пипетка цвета фона прямо по кадру (⇧ — ещё оттенок фона, ⌥ — это объект, остаётся плотным), просмотр маски
/// и оттенки фона строками, у каждого — убрать. Пороги, отсвет и край — из описания эффекта.
import { Pipette } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { valueAt } from '../../lib/anim'
import { formatColor } from '../../lib/color'
import { setFxPreview } from '../../lib/effects'
import { batchHistory } from '../../lib/history'
import { playback } from '../../lib/playback'
import { fxPath, propDef } from '../../lib/props'
import { resetSelectedProp, writeSelectedProp } from '../../lib/selectionActions'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Color, Effect, Value } from '../../lib/types'
import { isKeyColor, keyAlpha, keyLevels, KEY_SLOTS, MATTE_VIEW } from '../../render/effects/chromaKey'
import { useEditor } from '../../store/editor'
import { cx } from '../ui/controls'
import { TbSquareHalf, TbX } from '../ui/icons'
import { EffectParams } from './EffectParams'
import { HslPicker, type PickMods } from './HslPicker'
import { PropLine, usePropValue, ValueFields } from './PropControls'

const SHADES = KEY_SLOTS.slice(1)

/** Значения эффекта под плейхедом: пипетка решает по тому, что сейчас видно */
function valuesNow(clipId: string, effectId: string) {
  const s = useEditor.getState(), clip = s.clips.find((c) => c.id === clipId), fps = s.project.fps || 30
  const at = (key: string) => (clip ? valueAt<Value>(clip, fxPath('chromaKey', effectId, key), s.time, fps, 0) : 0)
  return { keys: KEY_SLOTS.map((k) => at(k) as Color), clean: at('clean') as number, solid: at('solid') as number }
}

function tip(color: Color, m: PickMods) {
  if (m.alt) return { ok: true, text: `Объект ${formatColor(color)}` }
  if (!isKeyColor(color)) return { ok: false, text: 'Нет цвета фона' }
  return { ok: true, text: `${m.shift ? '+ оттенок' : 'Фон'} ${formatColor(color)}` }
}

/** Оттенок фона: строка свойства, перед цветом — убрать оттенок (правый край цвета у всех строк один) */
function ShadeRow({ clip, path, locked }: { clip: Clip; path: string; locked: boolean }) {
  const value = usePropValue(clip, path)
  const d = propDef(path, clip.kind)!
  return (
    <PropLine clipId={clip.id} path={path} variant="inspector">
      <button type="button" data-key-shade-remove={path} disabled={locked} title="Убрать оттенок" aria-label="Убрать оттенок"
        onMouseDown={(e) => e.preventDefault()} onClick={() => resetSelectedProp(clip.id, path)}
        className="flex h-[18px] w-[15px] shrink-0 items-center justify-center text-dim opacity-0 transition-opacity group-hover/prop:opacity-100 hover:text-fg focus-visible:opacity-100 disabled:opacity-0">
        <TbX size={11} />
      </button>
      <ValueFields d={d} clip={clip} value={value} disabled={locked} showHex onChange={(v, components) => writeSelectedProp(clip.id, path, v, components)} />
    </PropLine>
  )
}

export function ChromaKeyBody({ clip, effect }: { clip: Clip; effect: Effect; children?: ReactNode }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const [picking, setPicking] = useState(false)
  const path = (key: string) => fxPath('chromaKey', effect.id, key)
  const matte = useEditor((s) => s.fxPreview?.clipId === clip.id && s.fxPreview.data?.[effect.id] === MATTE_VIEW)
  // Маска видна, пока открыта карточка: в проект и экспорт не попадает
  useEffect(() => () => {
    if (useEditor.getState().fxPreview?.data?.[effect.id] === MATTE_VIEW) setFxPreview(null)
  }, [effect.id])
  const shades = SHADES.filter((k) => {
    const p = clip.props[path(k)]
    return !!p && (p.keys.length > 0 || isKeyColor(p.v as Color))
  })

  /** Клик пипеткой: фон, ⇧ — ещё оттенок фона, ⌥ — этот цвет остаётся объектом. С клавишей пипетка не закрывается */
  const pick = (color: Color, m: PickMods) => {
    const v = valuesNow(clip.id, effect.id)
    batchHistory(() => {
      if (m.alt) {
        // Доля объекта у этого цвета должна дойти до верхнего порога; нижний отступает, только если мешает
        const raw = keyAlpha(color, v.keys)
        const [, hi] = keyLevels(v)
        if (raw >= hi) return
        const top = Math.max(0.02, raw - 0.02)
        if (v.clean > top - 0.03) writeSelectedProp(clip.id, path('clean'), Math.max(0, top - 0.03))
        writeSelectedProp(clip.id, path('solid'), 1 - top)
      } else if (m.shift) {
        // Свободный слот, иначе — вместо оттенка, ближайшего к новому: два почти одинаковых не нужны
        const dist = (i: number) => v.keys[i + 1].slice(0, 3).reduce((sum, x, k) => sum + (x - color[k]) ** 2, 0)
        let slot = SHADES.findIndex((_, i) => !isKeyColor(v.keys[i + 1]))
        if (slot < 0) slot = SHADES.reduce((best, _, i) => (dist(i) < dist(best) ? i : best), 0)
        writeSelectedProp(clip.id, path(SHADES[slot]), color)
      } else writeSelectedProp(clip.id, path('key'), color)
    })
    return m.alt || m.shift
  }

  const toggleMatte = () => setFxPreview(matte ? null : { clipId: clip.id, values: {}, data: { [effect.id]: MATTE_VIEW } })

  return (
    <>
      {picking && !locked && <HslPicker id={clip.id} effect={effect.id} live area={2} tip={tip} pick={pick} close={() => setPicking(false)} />}
      <div className="flex gap-1 pt-1 pb-1.5">
        <button type="button" data-key-pick="" data-pick-toggle="" aria-pressed={picking} disabled={locked}
          title="Пипетка: нажмите на фон в кадре · ⇧ — ещё оттенок фона · ⌥ — это объект · Esc — готово"
          onMouseDown={(e) => e.preventDefault()} onClick={() => { playback.pause(); setPicking(!picking) }}
          className={cx('flex h-7 min-w-0 flex-1 items-center justify-center gap-2 text-xs transition-colors disabled:opacity-40', picking ? 'bg-accent/30 text-fg' : 'bg-accent-soft text-num hover:bg-accent/25')}>
          <Pipette size={14} /> {picking ? 'Нажмите на фон' : 'Выбрать фон пипеткой'}
        </button>
        <button type="button" data-key-matte="" data-pick-toggle="" aria-pressed={matte}
          title={matte ? 'Вернуть обычный вид' : 'Показать маску: белое — объект, чёрное — вырезано, серое — полупрозрачно. Только для просмотра'}
          onMouseDown={(e) => e.preventDefault()} onClick={toggleMatte}
          className={cx('flex h-7 shrink-0 items-center gap-1.5 px-2 text-xs ring-1 transition-colors', matte ? 'bg-fg/90 text-bg ring-fg/90' : 'text-muted ring-line hover:bg-hover hover:text-fg')}>
          <TbSquareHalf size={14} /> Маска
        </button>
      </div>
      {picking && <div data-key-hint="" className="pb-1.5 text-center text-[11px] text-muted">⇧ — ещё оттенок · ⌥ — объект · Esc — готово</div>}
      <div className="min-h-[28px]"><PropLine clipId={clip.id} path={path('key')} variant="inspector" /></div>
      {shades.map((k) => <ShadeRow key={k} clip={clip} path={path(k)} locked={locked} />)}
      <EffectParams clip={clip} effect={effect} skip={[...KEY_SLOTS]} />
    </>
  )
}
