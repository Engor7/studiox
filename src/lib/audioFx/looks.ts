/// Готовые звуки: набор обычных звуковых эффектов одним кликом, как голосовые эффекты в CapCut. Это не новая сущность —
/// карточки в стеке с пометкой `look`, их можно менять, двигать и удалять. В разделе один выбор: следующий заменяет
/// прежний, повторный клик снимает.
import { INTRO, OUTRO } from './transitions'

export const LOOK_GROUPS = ['Концовка', 'Вступление', 'Пространство', 'Характер', 'Голос', 'Сила'] as const
export type LookGroup = (typeof LOOK_GROUPS)[number]

export interface SoundLook {
  id: string
  name: string
  group: LookGroup
  /** Подсказка простыми словами */
  hint: string
  chain: { type: string; values: Record<string, number> }[]
}

const look = (group: LookGroup, id: string, name: string, hint: string, ...chain: SoundLook['chain']): SoundLook => ({ id, name, group, hint, chain })
const reverb = (size: number, decay: number, mix: number) => ({ type: 'a-reverb', values: { size, decay, mix } })
const echo = (time: number, feedback: number, mix: number) => ({ type: 'a-echo', values: { time, feedback, mix } })
const width = (w: number) => ({ type: 'a-width', values: { width: w } })
const eq = (values: Record<string, number>) => ({ type: 'a-eq', values })
const chorus = (rate: number, time: number, depth: number, feedback: number, mix: number) => ({ type: 'a-chorus', values: { rate, time, depth, feedback, mix } })
const drive = (d: number, tone: number, mix: number) => ({ type: 'a-drive', values: { drive: d, tone, mix } })
const lofi = (bits: number, rate: number, mix: number) => ({ type: 'a-lofi', values: { bits, rate, mix } })
const outro = (values: Record<string, number>) => ({ type: 'a-outro', values })
const intro = (values: Record<string, number>) => ({ type: 'a-intro', values })

export const LOOKS: SoundLook[] = [
  look('Концовка', 'outro-reverb', 'Тает в реверб', 'Конец растворяется в большом зале, хвост звучит после клипа. Отрежь кусок в конце музыки и нажми', outro({ style: OUTRO.reverb, length: 2, tail: 3 })),
  look('Концовка', 'outro-echo', 'Уходит в эхо', 'Последние доли повторяются слева и справа и затихают', outro({ style: OUTRO.echo, length: 1.5, tail: 4, step: 375 })),
  look('Концовка', 'outro-far', 'Улетает вдаль', 'Звук глохнет, тонет в отражениях и уходит далеко', outro({ style: OUTRO.far, length: 2.5, tail: 3 })),
  look('Концовка', 'outro-tape', 'Остановка плёнки', 'Звук тянется всё медленнее и ниже, как остановленная плёнка', outro({ style: OUTRO.tape, length: 1.2 })),
  look('Концовка', 'outro-muffle', 'Глохнет', 'Как будто закрыли дверь: остаётся только бас и тишина', outro({ style: OUTRO.muffle, length: 2 })),

  look('Вступление', 'intro-wall', 'Из-за стены', 'Сначала глухо, как из соседней комнаты, потом открывается', intro({ style: INTRO.wall, length: 2 })),
  look('Вступление', 'intro-far', 'Издалека', 'Звук приближается из глубины: тихо, глухо, в отражениях', intro({ style: INTRO.far, length: 2.5, tail: 2.5 })),
  look('Вступление', 'intro-phone', 'Из телефона', 'Сначала узко, как из динамика телефона, потом во весь звук', intro({ style: INTRO.phone, length: 2 })),

  look('Пространство', 'room', 'Комната', 'Небольшое помещение: звук живой, не сухой', reverb(0.2, 0.6, 0.2)),
  look('Пространство', 'hall', 'Зал', 'Концертный зал', reverb(0.65, 2.4, 0.3)),
  look('Пространство', 'cathedral', 'Собор', 'Огромное каменное пространство, долгий хвост', reverb(0.95, 6, 0.4), width(1.3)),
  look('Пространство', 'space', 'Космос', 'Бесконечный мерцающий хвост и ширина', chorus(0.2, 20, 0.5, 0.3, 0.4), reverb(1, 9, 0.5), width(1.6)),
  look('Пространство', 'mountains', 'Горы', 'Далёкое эхо, как в ущелье', echo(650, 0.45, 0.35), reverb(0.7, 2.5, 0.2)),
  look('Пространство', 'stadium', 'Стадион', 'Большая открытая арена', echo(420, 0.3, 0.25), reverb(0.9, 3.5, 0.35)),
  look('Пространство', '8d', '8D', 'Звук ходит по кругу вокруг головы — слушать в наушниках', { type: 'a-8d', values: { period: 8 } }, reverb(0.4, 1.2, 0.2)),
  look('Пространство', 'wide', 'Шире', 'Звук раздвигается за пределы колонок', width(1.6)),

  look('Характер', 'wall', 'За стеной', 'Музыка у соседей', eq({ low: 4, mid: -3, high: -12, highCut: 600 }), reverb(0.3, 0.8, 0.15)),
  look('Характер', 'underwater', 'Под водой', 'Глухо, плывёт и качается', { type: 'a-filter', values: { cut: -0.75, res: 0.3 } }, chorus(0.6, 10, 0.8, 0.3, 0.7), reverb(0.5, 1.5, 0.3)),
  look('Характер', 'phone', 'Телефон', 'Узкий звук динамика телефона', eq({ lowCut: 400, midFreq: 1500, mid: 5, highCut: 3400 }), drive(0.3, 0.6, 1)),
  look('Характер', 'radio', 'Рация', 'Хрипит и шипит, как переговорник', eq({ lowCut: 600, midFreq: 1800, mid: 6, highCut: 2800 }), drive(0.6, 0.5, 1), lofi(8, 8000, 0.5)),
  look('Характер', 'megaphone', 'Мегафон', 'Громкий рупор на улице', eq({ lowCut: 700, midFreq: 2000, mid: 6, highCut: 4500 }), drive(0.8, 0.45, 1), reverb(0.3, 0.5, 0.12)),
  look('Характер', 'old-radio', 'Старое радио', 'Тёплый узкий звук старого приёмника', eq({ lowCut: 300, midFreq: 1200, mid: 3, highCut: 4000 }), drive(0.35, 0.6, 1), lofi(10, 16000, 0.6)),
  look('Характер', 'lofi', 'Лоу-фай', 'Мягко, зернисто, чуть плывёт, как кассета', { type: 'a-filter', values: { cut: -0.3, res: 0.1 } }, lofi(10, 22050, 0.7), chorus(0.8, 5, 0.25, 0, 1)),
  look('Характер', '8bit', '8 бит', 'Звук старой приставки', lofi(5, 8000, 1)),

  look('Голос', 'chipmunk', 'Бурундук', 'Голос высоко и смешно', { type: 'a-pitch', values: { semi: 9 } }),
  look('Голос', 'giant', 'Великан', 'Низкий тяжёлый голос', { type: 'a-pitch', values: { semi: -7 } }, eq({ low: 4 }), reverb(0.5, 1.5, 0.2)),
  look('Голос', 'robot', 'Робот', 'Металлический голос машины', { type: 'a-robot', values: { freq: 60, mix: 0.9 } }, chorus(0.25, 3, 0.9, 0.6, 0.4)),
  look('Голос', 'alien', 'Пришелец', 'Странный высокий голос с металлом', { type: 'a-pitch', values: { semi: 4 } }, { type: 'a-robot', values: { freq: 800, mix: 0.5 } }, chorus(0.5, 8, 0.6, 0.4, 0.5)),
  look('Голос', 'double', 'Двойной голос', 'Как будто поют двое: шире и плотнее', chorus(1.5, 25, 0.15, 0, 0.5), width(1.4)),

  look('Сила', 'bass', 'Мощный бас', 'Больше низа и плотности', eq({ lowCut: 30, low: 6, midFreq: 400, mid: -1.5 }), { type: 'a-comp', values: { threshold: -20, ratio: 3, attack: 10, release: 150, makeup: 3 } }),
  look('Сила', 'bright', 'Ярче', 'Чище и звонче', eq({ lowCut: 40, midFreq: 300, mid: -2, high: 5 })),
  look('Сила', 'loud', 'Громко и плотно', 'Ровная громкость и запас до потолка', { type: 'a-comp', values: { threshold: -24, ratio: 4, attack: 5, release: 120, makeup: 6 } }, { type: 'a-limit', values: { gain: 3, ceiling: -1 } }),
  look('Сила', 'warm', 'Тёплый', 'Мягкий ламповый перегруз', drive(0.15, 0.8, 0.6), eq({ low: 2, high: -2 })),
]

export const soundLook = (id: string) => LOOKS.find((l) => l.id === id)
