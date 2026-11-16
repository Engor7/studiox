/// Все эффекты. Новый эффект — модуль в этой папке и строка здесь.
import { ascii } from './ascii'
import { colorCorrect } from './colorCorrect'
import { colorWave } from './colorWave'
import { crt } from './crt'
import { curves } from './curves'
import { deepGlow } from './deepGlow'
import { desaturate } from './desaturate'
import { dim } from './dim'
import { dropShadow } from './dropShadow'
import { film } from './film'
import { gaussBlur } from './gaussBlur'
import { glass } from './glass'
import { glitch } from './glitch'
import { hsl } from './hsl'
import { innerShadow } from './innerShadow'
import { lut } from './lut'
import { nebula } from './nebula'
import { noise } from './noise'
import { pixels } from './pixels'
import { pixelate } from './pixelate'
import { radialBlur } from './radialBlur'
import { REVEAL_PARAMS } from './reveal'
import { ripple } from './ripple'
import { outline } from './outline'
import { smear } from './smear'
import { soft } from './soft'
import { sparkles } from './sparkles'
import { subtitlePlate } from './subtitlePlate'
import { sweep } from './sweep'
import { thermal } from './thermal'
import { warp } from './warp'
import type { EffectDef } from './types'

/** Переход есть у всех: последней группой карточки. */
export const EFFECTS: EffectDef[] = [gaussBlur, radialBlur, smear, colorCorrect, lut, curves, hsl, desaturate, dim, noise, pixels, pixelate, glitch, crt, sparkles, thermal, film, ascii, glass, innerShadow, warp, ripple, colorWave, nebula, deepGlow, soft, sweep, dropShadow, outline, subtitlePlate]
  .map((def) => ({ ...def, params: [...def.params, ...REVEAL_PARAMS] }))

export const effectDef = (type: string) => EFFECTS.find((e) => e.type === type)
