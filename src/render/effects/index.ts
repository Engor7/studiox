/// Все эффекты. Новый эффект — модуль в этой папке и строка здесь.
import { ascii } from './ascii'
import { colorCorrect } from './colorCorrect'
import { colorWave } from './colorWave'
import { curves } from './curves'
import { deepGlow } from './deepGlow'
import { desaturate } from './desaturate'
import { dim } from './dim'
import { dropShadow } from './dropShadow'
import { film } from './film'
import { gaussBlur } from './gaussBlur'
import { glass } from './glass'
import { hsl } from './hsl'
import { lut } from './lut'
import { nebula } from './nebula'
import { noise } from './noise'
import { pixels } from './pixels'
import { radialBlur } from './radialBlur'
import { REVEAL_PARAMS } from './reveal'
import { ripple } from './ripple'
import { outline } from './outline'
import { soft } from './soft'
import { subtitlePlate } from './subtitlePlate'
import { warp } from './warp'
import type { EffectDef } from './types'

/** Переход есть у всех: последней группой карточки. */
export const EFFECTS: EffectDef[] = [gaussBlur, radialBlur, colorCorrect, lut, curves, hsl, desaturate, dim, noise, pixels, film, ascii, glass, warp, ripple, colorWave, nebula, deepGlow, soft, dropShadow, outline, subtitlePlate]
  .map((def) => ({ ...def, params: [...def.params, ...REVEAL_PARAMS] }))

export const effectDef = (type: string) => EFFECTS.find((e) => e.type === type)
