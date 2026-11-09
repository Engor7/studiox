/// Все эффекты. Новый эффект — модуль в этой папке и строка здесь.
import { desaturate } from './desaturate'
import { dim } from './dim'
import { dropShadow } from './dropShadow'
import { gaussBlur } from './gaussBlur'
import type { EffectDef } from './types'

export const EFFECTS: EffectDef[] = [gaussBlur, dropShadow, desaturate, dim]

export const effectDef = (type: string) => EFFECTS.find((e) => e.type === type)
