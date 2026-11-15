/// Все звуковые эффекты. Новый — модуль в этой папке и строка здесь. Тип начинается с «a-»: так путь fx: сразу
/// говорит, что параметр звуковой, и визуальное меню его не покажет.
import workletUrl from './processors.worklet.ts?worker&url'
import { chorus, drive, lofi, pitch, robot } from './character'
import { compressor, limiter } from './dynamics'
import { eq } from './eq'
import { echo, reverb, surround, width } from './space'
import { filter } from './tone'
import { intro, outro } from './transitions'
import { effectDef } from '../../render/effects'
import type { EffectParam } from '../../render/effects/types'
import { isAudioFx, type AudioFxDef } from './types'
import type { Clip, Color } from '../types'

/** Порядок — как в меню: по разделам AUDIO_CATEGORIES */
export const AUDIO_FX: AudioFxDef[] = [outro, intro, reverb, echo, width, surround, eq, filter, drive, chorus, robot, lofi, pitch, compressor, limiter]

export const audioFxDef = (type: string) => AUDIO_FX.find((d) => d.type === type)
export { isAudioFx }

/** Описание любого эффекта, визуального или звукового: путь fx: у них общий, общие имя и параметры. */
export function fxInfo(type: string): { name: string; params: EffectParam[]; audio: boolean; presets?: { label: string; id?: string; values: Record<string, number | Color> }[] } | undefined {
  const v = effectDef(type)
  if (v) return { name: v.name, params: v.params, audio: false, presets: v.presets }
  const a = audioFxDef(type)
  return a && { name: a.name, params: a.params, audio: true, presets: a.presets }
}

/** Работающие звуковые эффекты слоя по стеку. Выключатель эффектов слоя выключает и их. */
export const audioEffects = (c: Clip) => (c.fxOn ? c.effects.filter((e) => e.enabled && isAudioFx(e.type)) : [])

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>()
const ready = new WeakSet<BaseAudioContext>()

/** Модуль своих процессоров в контексте: один раз на контекст. false — не загрузился, такие эффекты пропускаются. */
export function loadAudioWorklets(ctx: BaseAudioContext): Promise<boolean> {
  let p = loaded.get(ctx)
  if (!p) {
    p = ctx.audioWorklet.addModule(workletUrl).then(() => (ready.add(ctx), true), () => false)
    loaded.set(ctx, p)
  }
  return p
}

export const workletReady = (ctx: BaseAudioContext) => ready.has(ctx)

/** «Улучшить голос»: срез гула, чистка низкой середины, присутствие, ровная громкость и потолок. Дальше всё правится как обычно. */
export const VOICE_CHAIN: { type: string; values: Record<string, number> }[] = [
  { type: 'a-eq', values: { lowCut: 80, low: 0, midFreq: 300, mid: -3, high: 3, highCut: 20000 } },
  { type: 'a-comp', values: { threshold: -24, ratio: 3, attack: 5, release: 120, makeup: 5 } },
  { type: 'a-limit', values: { gain: 0, ceiling: -1 } },
]
