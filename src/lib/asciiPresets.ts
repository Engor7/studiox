/// Применение и временный просмотр ASCII используют один набор путей и сохраняют анимацию.
import { useEditor, type FxPreview } from '../store/editor'
import { ASCII_PRESETS, type AsciiPreset } from '../render/effects/ascii/presets'
import { reviveAscii } from '../render/effects/ascii/styles'
import { VIGNETTE_SHAPE } from '../render/effects/vignette'
import { valueAt } from './anim'
import { setEffectData, setFxPreview } from './effects'
import { checkpoint } from './history'
import { writeProp } from './keys'
import { fxPath } from './props'
import { effectiveLocked } from './tree'
import type { Clip, Effect } from './types'

export function asciiPreview(clip: Clip, effect: Effect, preset: AsciiPreset): FxPreview {
  return { clipId: clip.id, values: Object.fromEntries(Object.entries(preset.values)
    .filter(([key]) => !effect.vignetteFrom || !VIGNETTE_SHAPE.includes(key))
    .map(([key, value]) => [fxPath('ascii', effect.id, key), value])), data: { [effect.id]: preset.data } }
}

export function asciiPresetIndex(clip: Clip, effect: Effect, time: number, fps: number) {
  return ASCII_PRESETS.findIndex(p => JSON.stringify(reviveAscii(effect.data)) === JSON.stringify(p.data)
    && Object.entries(asciiPreview(clip, effect, p).values).every(([path, v]) => JSON.stringify(valueAt(clip, path, time, fps)) === JSON.stringify(v)))
}

export function applyAsciiPreset(clipId: string, effectId: string, index: number) {
  const s = useEditor.getState(), clip = s.clips.find(c => c.id === clipId)
  const effect = clip?.effects.find(e => e.id === effectId && e.type === 'ascii'), preset = ASCII_PRESETS[index]
  if (!clip || !effect || !preset || effectiveLocked(s.clips, clip)) return
  setFxPreview(null)
  checkpoint()
  for (const [path, value] of Object.entries(asciiPreview(clip, effect, preset).values)) writeProp(clipId, path, structuredClone(value))
  setEffectData(clipId, effectId, structuredClone(preset.data))
  checkpoint()
}
