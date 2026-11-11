/// Текстовая библиотека: шесть быстрых вариантов и пять отдельных разделов.
import type { AnimPreset } from './enterExit'

export const TEXT_ANIM_GROUPS = [
  { id: 'type', name: 'Набор', desc: 'Буква за буквой, слово за словом' },
  { id: 'soft', name: 'Плавные', desc: 'Лёгкое движение и мягкий фокус' },
  { id: 'spring', name: 'Упругие', desc: 'Пружины, отскоки и эластичная форма' },
  { id: 'curtain', name: 'Шторки', desc: 'Появление из-за края строки' },
  { id: 'accent', name: 'Акценты', desc: 'Волна, веер и выразительный разлёт' },
] as const
export type TextAnimGroup = typeof TEXT_ANIM_GROUPS[number]['id']
export const TEXT_UNITS = { char: 'Буквы', word: 'Слова', line: 'Строки' }

export const TEXT_ANIM_PRESETS: readonly AnimPreset[] = [
  { id: 'text-type', name: 'Печать', group: 'basic', textGroup: 'type', desc: 'Буквы появляются по очереди, как при печати.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'char', order: 'start', overlap: 0, clip: false } },
  { id: 'text-rise', name: 'Подъём', group: 'basic', textGroup: 'soft', desc: 'Слова мягко поднимаются снизу.', from: { opacity: 0, y: 0.08 }, text: { unit: 'word', order: 'start', overlap: 0.55, clip: false } },
  { id: 'text-curtain', name: 'Шторка', group: 'basic', textGroup: 'curtain', desc: 'Строки выезжают из-под своего нижнего края.', from: { opacity: 0, y: 0.15 }, text: { unit: 'line', order: 'start', overlap: 0.4, clip: true } },
  { id: 'text-spring', name: 'Пружина', group: 'basic', textGroup: 'spring', desc: 'Буквы вырастают с упругим завершением.', from: { opacity: 0, scale: 0.15 }, finish: { kind: 'spring', amount: 0.22, count: 2 }, text: { unit: 'char', order: 'start', overlap: 0.7, clip: false } },
  { id: 'text-focus', name: 'Фокус', group: 'basic', textGroup: 'soft', desc: 'Буквы постепенно выходят из размытия.', from: { opacity: 0, blur: 16 }, text: { unit: 'char', order: 'start', overlap: 0.65, clip: false } },
  { id: 'text-wave', name: 'Волна', group: 'accent', textGroup: 'accent', desc: 'Соседние буквы приходят сверху и снизу по мягкой дуге.', from: { opacity: 0, y: 0.1, rotate: 12 }, via: [{ at: 0.65, pose: { y: -0.018, rotate: -3 } }], text: { unit: 'char', order: 'start', overlap: 0.82, clip: false, pattern: 'alternate' } },

  { id: 'text-type-back', name: 'Обратный набор', group: 'basic', textGroup: 'type', desc: 'Резкий набор букв с конца строки.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'char', order: 'end', overlap: 0, clip: false } },
  { id: 'text-type-center', name: 'Из середины', group: 'basic', textGroup: 'type', desc: 'Буквы набираются от центра к краям.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'char', order: 'center', overlap: 0, clip: false } },
  { id: 'text-type-random', name: 'Случайный набор', group: 'basic', textGroup: 'type', desc: 'Буквы собираются в устойчивом случайном порядке.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'char', order: 'random', overlap: 0, clip: false } },
  { id: 'text-word-step', name: 'По словам', group: 'basic', textGroup: 'type', desc: 'Каждое слово появляется целиком, без промежуточной прозрачности.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'word', order: 'start', overlap: 0, clip: false } },
  { id: 'text-line-step', name: 'По строкам', group: 'basic', textGroup: 'type', desc: 'Строки включаются последовательно, как реплики.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'line', order: 'start', overlap: 0, clip: false } },

  { id: 'text-drift', name: 'Боковой дрейф', group: 'soft', textGroup: 'soft', desc: 'Слова неторопливо скользят слева и останавливаются.', from: { opacity: 0, x: -0.08 }, ease: { kind: 'fn', fn: 'outSine' }, text: { unit: 'word', order: 'start', overlap: 0.72, clip: false } },
  { id: 'text-float', name: 'Воздух', group: 'soft', textGroup: 'soft', desc: 'Лёгкие буквы опускаются сверху с едва заметным увеличением.', from: { opacity: 0, y: -0.055, scale: 0.94 }, ease: { kind: 'fn', fn: 'outSine' }, text: { unit: 'char', order: 'start', overlap: 0.86, clip: false } },
  { id: 'text-mist', name: 'Туман', group: 'soft', textGroup: 'soft', desc: 'Слова приближаются из мягкого пятна и становятся резкими.', from: { opacity: 0, blur: 24, scale: 1.16, y: 0.025 }, text: { unit: 'word', order: 'start', overlap: 0.7, clip: false } },
  { id: 'text-breathe', name: 'Дыхание', group: 'soft', textGroup: 'soft', desc: 'Строки спокойно вырастают из центра.', from: { opacity: 0, scale: 0.88 }, ease: { kind: 'fn', fn: 'inOutSine' }, text: { unit: 'line', order: 'center', overlap: 0.8, clip: false } },

  { id: 'text-rubber', name: 'Резинка', group: 'accent', textGroup: 'spring', desc: 'Буквы расправляются из узких высоких штрихов.', from: { opacity: 0, scaleX: 0.15, scaleY: 1.7 }, finish: { kind: 'spring', amount: 0.16, count: 2 }, text: { unit: 'char', order: 'start', overlap: 0.76, clip: false } },
  { id: 'text-word-bounce', name: 'Прыгучие слова', group: 'accent', textGroup: 'spring', desc: 'Слова падают сверху и несколько раз отскакивают.', from: { opacity: 0, y: -0.14, rotate: -7 }, finish: { kind: 'bounce', amount: 0.38, count: 3 }, text: { unit: 'word', order: 'start', overlap: 0.56, clip: false } },
  { id: 'text-pop-center', name: 'Искра', group: 'accent', textGroup: 'spring', desc: 'Буквы выскакивают от середины с коротким перелётом.', from: { opacity: 0, scale: 0.08, rotate: -16 }, finish: { kind: 'overshoot', amount: 0.18, count: 1 }, text: { unit: 'char', order: 'center', overlap: 0.78, clip: false } },
  { id: 'text-squash', name: 'Сжатие', group: 'accent', textGroup: 'spring', desc: 'Широкие плоские слова пружинят до обычной формы.', from: { opacity: 0, scaleX: 1.8, scaleY: 0.18, y: 0.04 }, finish: { kind: 'spring', amount: 0.14, count: 2 }, text: { unit: 'word', order: 'start', overlap: 0.6, clip: false } },
  { id: 'text-pendulum', name: 'Качели', group: 'accent', textGroup: 'spring', desc: 'Соседние буквы раскачиваются в разные стороны.', from: { opacity: 0, y: -0.06, rotate: 48, scale: 0.8 }, finish: { kind: 'spring', amount: 0.2, count: 2 }, text: { unit: 'char', order: 'start', overlap: 0.84, clip: false, pattern: 'alternate' } },

  { id: 'text-curtain-top', name: 'Из-за верха', group: 'soft', textGroup: 'curtain', desc: 'Строки спускаются из-за верхнего края.', from: { opacity: 0, y: -0.15 }, text: { unit: 'line', order: 'start', overlap: 0.45, clip: true } },
  { id: 'text-word-mask', name: 'Слова из-за края', group: 'soft', textGroup: 'curtain', desc: 'Каждое слово поднимается из окна своей строки.', from: { opacity: 0, y: 0.12 }, text: { unit: 'word', order: 'start', overlap: 0.55, clip: true } },
  { id: 'text-curtain-alternate', name: 'Встречные строки', group: 'accent', textGroup: 'curtain', desc: 'Строки появляются попеременно сверху и снизу.', from: { opacity: 0, y: 0.16 }, text: { unit: 'line', order: 'start', overlap: 0.65, clip: true, pattern: 'alternate' } },
  { id: 'text-letter-mask', name: 'Буквы из-за края', group: 'soft', textGroup: 'curtain', desc: 'Буквы одна за другой выезжают снизу за границей строки.', from: { opacity: 0, y: 0.13 }, text: { unit: 'char', order: 'start', overlap: 0.8, clip: true } },
  { id: 'text-unfold', name: 'Развёртка', group: 'accent', textGroup: 'curtain', desc: 'Строки раскрываются из плоской полосы под шторкой.', from: { opacity: 0, scaleY: 0.04, y: 0.035 }, ease: { kind: 'fn', fn: 'outQuart' }, text: { unit: 'line', order: 'start', overlap: 0.5, clip: true } },

  { id: 'text-fan', name: 'Веер', group: 'accent', textGroup: 'accent', desc: 'Буквы собираются из широкого веера к середине.', from: { opacity: 0, x: 0.16, y: 0.055, rotate: 38, scale: 0.7 }, finish: { kind: 'overshoot', amount: 0.07, count: 1 }, text: { unit: 'char', order: 'center', overlap: 0.88, clip: false, pattern: 'fan' } },
  { id: 'text-scatter', name: 'Россыпь', group: 'accent', textGroup: 'accent', desc: 'Буквы прилетают с разных сторон и складываются в текст.', from: { opacity: 0, x: 0.18, y: 0.16, rotate: 75, scale: 0.4 }, text: { unit: 'char', order: 'random', overlap: 0.86, clip: false, pattern: 'scatter' } },
  { id: 'text-spin', name: 'Вертушка', group: 'accent', textGroup: 'accent', desc: 'Буквы поворачиваются в разные стороны, делая пол-оборота.', from: { opacity: 0, rotate: 180, scale: 0.2 }, ease: { kind: 'fn', fn: 'outQuart' }, text: { unit: 'char', order: 'start', overlap: 0.75, clip: false, pattern: 'alternate' } },
  { id: 'text-orbit', name: 'Обход', group: 'accent', textGroup: 'accent', desc: 'Слова проходят по небольшой дуге вокруг своего места.', from: { opacity: 0, x: -0.07, y: 0.04, rotate: -12 }, via: [{ at: 0.45, pose: { x: 0.025, y: -0.04, rotate: 5 } }], text: { unit: 'word', order: 'start', overlap: 0.7, clip: false } },
  { id: 'text-stamp', name: 'Штамп', group: 'accent', textGroup: 'accent', desc: 'Слова резко опускаются крупными отпечатками и садятся на место.', from: { opacity: 0, scale: 1.8, rotate: -8, blur: 8 }, ease: { kind: 'fn', fn: 'outExpo' }, finish: { kind: 'overshoot', amount: 0.06, count: 1 }, text: { unit: 'word', order: 'start', overlap: 0.25, clip: false } },
]
