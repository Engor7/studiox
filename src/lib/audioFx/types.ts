/// Звуковой эффект — модуль в этой папке: описание параметров и узлы Web Audio. Лежит в том же стеке clip.effects
/// и в props по пути fx:тип:id.параметр, что и визуальный, но кадр его не видит: его слышит только звуковая цепочка.
import type { EffectParam } from '../../render/effects/types'

/** Значения параметров при постройке узлов: у анимированных — в момент постройки, расписание ставит цепочка. */
export type AudioValues = Record<string, number>

/** Параметр эффекта → AudioParam узла. map переводит значение свойства в значение узла: мс в секунды, смесь в две громкости. */
export interface AudioBinding {
  key: string
  param: AudioParam
  map?: (v: number) => number
}

export interface AudioFxNodes {
  input: AudioNode
  output: AudioNode
  /** Все узлы эффекта: цепочка их отключает при замене */
  nodes: AudioNode[]
  bindings: AudioBinding[]
}

export interface AudioFxDef {
  type: string
  name: string
  params: EffectParam[]
  /**
   * Устройство узлов: какие ступени нужны, какой импульс. live — параметры с ключами или поведениями.
   * Сменилось — цепочка плавно меняет узлы эффекта, сам поток звука не пересоздаётся. Без функции устройство одно.
   */
  shape?: (v: AudioValues, live: Set<string>) => string
  /** Сколько эффект ещё звучит после конца звука, с: реверб и эхо. v — наибольшие значения с учётом ключей */
  tail?: (v: AudioValues) => number
  /** Узлы из модуля AudioWorklet: строятся после loadAudioWorklets */
  worklet?: true
  build: (ctx: BaseAudioContext, v: AudioValues, live: Set<string>) => AudioFxNodes
}

/** Звуковой эффект: тип начинается с «a-». Отдельно от списка эффектов, чтобы проверять без лишних импортов. */
export const isAudioFx = (type: string) => type.startsWith('a-')

/** Равная мощность: смесь 0 — только исходный звук ровно, 1 — только эффект. */
export const dryOf = (mix: number) => Math.cos(Math.min(1, Math.max(0, mix)) * Math.PI / 2)
export const wetOf = (mix: number) => Math.sin(Math.min(1, Math.max(0, mix)) * Math.PI / 2)

export const dbToGain = (db: number) => Math.pow(10, db / 20)

/** Заглядывание лимитера вперёд, с: на столько он задерживает звук */
export const LOOKAHEAD = 0.005
