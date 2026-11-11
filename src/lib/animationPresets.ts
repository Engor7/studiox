/// Самодостаточные наборы: позы и характер копируются в клип, библиотека не меняет уже сохранённую анимацию.
import type { AnimPreset } from './enterExit'

export const ANIM_PRESETS: readonly AnimPreset[] = [
  { id: 'fade', name: 'Плавно', group: 'basic', desc: 'Чистое проявление без движения.', from: { opacity: 0 } },
  { id: 'rise', name: 'Всплытие', group: 'basic', desc: 'Лёгкий подъём из прозрачности.', from: { opacity: 0, y: 0.06 } },
  { id: 'slide', name: 'Сдвиг', group: 'basic', desc: 'Вход сбоку. Направление можно поменять.', from: { opacity: 0, x: -0.25 } },
  { id: 'spring', name: 'Выскок', group: 'basic', desc: 'Быстрое увеличение с одним перелётом и возвратом.', from: { opacity: 0, scale: 0.55 }, ease: { kind: 'fn', fn: 'outBack' } },
  { id: 'blur', name: 'Размытие', group: 'basic', desc: 'Из мягкого пятна в резкое изображение.', from: { opacity: 0, blur: 30 } },
  { id: 'rotate', name: 'Поворот', group: 'basic', desc: 'Разворот в плоскости с лёгким увеличением.', from: { opacity: 0, rotate: -45, scale: 0.8 } },

  { id: 'drift', name: 'Дрейф', group: 'soft', desc: 'Небольшой боковой дрейф с отдалением.', from: { opacity: 0, x: -0.08, y: 0.02, scale: 1.04 }, ease: { kind: 'fn', fn: 'outSine' } },
  { id: 'zoom-in', name: 'Мягкий зум', group: 'soft', desc: 'Плавное увеличение с фокусировкой.', from: { opacity: 0, scale: 0.72, blur: 12 } },
  { id: 'zoom-out', name: 'Отдаление', group: 'soft', desc: 'Крупный кадр спокойно отходит на место.', from: { opacity: 0, scale: 1.45, blur: 8 } },
  { id: 'lean', name: 'Лёгкий наклон', group: 'soft', desc: 'Спокойный подъём и выравнивание.', from: { opacity: 0, y: 0.04, rotate: -8 } },
  { id: 'wave', name: 'Волна', group: 'soft', desc: 'Изогнутая траектория снизу через мягкую дугу.', from: { opacity: 0, x: -0.25, y: 0.18 }, via: [{ at: 0.45, pose: { x: -0.12, y: -0.06 } }, { at: 0.75, pose: { x: -0.04, y: -0.025 } }] },
  { id: 'float', name: 'Парение', group: 'soft', desc: 'Почти невесомое приближение снизу.', from: { opacity: 0, y: 0.22, z: 0.12, rotateX: 15, scale: 0.9 }, ease: { kind: 'fn', fn: 'outSine' } },
  { id: 'diagonal', name: 'Диагональ', group: 'soft', desc: 'Вход с правого нижнего угла с лёгким разворотом.', from: { opacity: 0, x: 0.3, y: 0.25, scale: 0.85, rotate: 12 } },
  { id: 'unfold', name: 'Раскрытие', group: 'soft', desc: 'Тонкая горизонтальная полоска раскрывается по высоте.', from: { opacity: 0, scaleY: 0.03, y: 0.06 } },

  { id: 'whip', name: 'Хлёсткий влёт', group: 'accent', desc: 'Быстрый боковой взмах, размытие и короткий перелёт.', from: { opacity: 0, x: -0.9, rotate: -12, blur: 28 }, finish: { kind: 'overshoot', amount: 0.06, count: 1 } },
  { id: 'dash', name: 'Рывок', group: 'accent', desc: 'Резкое прибытие справа с фокусировкой.', from: { opacity: 0, x: 0.65, y: -0.1, scale: 1.1, blur: 18 }, ease: { kind: 'fn', fn: 'outExpo' } },
  { id: 'swoosh', name: 'Вжух', group: 'accent', desc: 'Широкая дуга из угла с разгоном и поворотом.', from: { opacity: 0, x: -0.8, y: -0.3, scale: 0.55, rotate: -35, blur: 18 }, via: [{ at: 0.45, pose: { x: -0.3, y: 0.1, rotate: -12 } }, { at: 0.75, pose: { x: -0.05, y: 0.035, rotate: -3 } }] },
  { id: 'flash', name: 'Мигание', group: 'accent', desc: 'Два коротких мигания с приближением.', from: { opacity: 0, scale: 1.3 }, via: [{ at: 0.18, pose: { opacity: 1, scale: 1.15 } }, { at: 0.3, pose: { opacity: 0.15, scale: 1.1 } }, { at: 0.43, pose: { opacity: 1, scale: 1.06 } }, { at: 0.55, pose: { opacity: 0.55, scale: 1.03 } }, { at: 0.72, pose: { opacity: 1, scale: 1.01 } }], ease: { kind: 'linear' } },
  { id: 'squash', name: 'Сжатие', group: 'accent', desc: 'Широкая сплющенная форма собирается в исходную.', from: { opacity: 0, scaleX: 1.6, scaleY: 0.25, rotate: -3 }, finish: { kind: 'overshoot', amount: 0.12, count: 1 } },
  { id: 'stretch', name: 'Растяжение', group: 'accent', desc: 'Узкий высокий силуэт расправляется с упругостью.', from: { opacity: 0, scaleX: 0.15, scaleY: 1.8, blur: 7 }, finish: { kind: 'spring', amount: 0.12, count: 2 } },
  { id: 'swirl', name: 'Вихрь', group: 'accent', desc: 'Быстрый оборот из маленькой точки.', from: { opacity: 0, rotate: -270, scale: 0.12, blur: 12 } },
  { id: 'hop', name: 'Скачок', group: 'accent', desc: 'Подскок снизу с тремя затухающими касаниями цели.', from: { opacity: 0, y: 0.45, scale: 0.9 }, finish: { kind: 'bounce', amount: 0.22, count: 3 } },
  { id: 'rubber', name: 'Пружинка', group: 'accent', desc: 'Сильное увеличение с колебаниями вокруг конечного размера.', from: { opacity: 0, scale: 0.15 }, finish: { kind: 'spring', amount: 0.2, count: 2 } },
  { id: 'zigzag', name: 'Зигзаг', group: 'accent', desc: 'Несколько плавных смен направления по пути к цели.', from: { opacity: 0, x: -0.4, y: 0.18, rotate: -15 }, via: [{ at: 0.35, pose: { x: -0.23, y: -0.12, rotate: 6 } }, { at: 0.7, pose: { x: -0.06, y: 0.06, rotate: -4 } }] },

  { id: 'card-left', name: 'Карточка слева', group: '3d', desc: 'Настоящий поворот по Y из глубины слева.', from: { opacity: 0, rotateY: -100, z: 0.1, x: -0.15 } },
  { id: 'card-right', name: 'Карточка справа', group: '3d', desc: 'Объёмный разворот справа вокруг вертикальной оси.', from: { opacity: 0, rotateY: 100, z: 0.1, x: 0.15 } },
  { id: 'flip-forward', name: 'Кувырок вперёд', group: '3d', desc: 'Переворот вокруг X с входом сверху.', from: { opacity: 0, rotateX: 110, z: 0.1, y: -0.15 } },
  { id: 'flip-back', name: 'Кувырок назад', group: '3d', desc: 'Переворот вокруг X с подъёмом снизу.', from: { opacity: 0, rotateX: -110, z: 0.1, y: 0.15 } },
  { id: 'from-depth', name: 'Из глубины', group: '3d', desc: 'Слой приближается по Z и мягко выравнивается.', from: { opacity: 0, z: 0.9, scale: 0.5, rotateX: 8, rotateY: -12 } },
  { id: 'flyby', name: 'Налёт', group: '3d', desc: 'Крупный близкий слой отлетает от камеры на место.', from: { opacity: 0, z: -0.45, scale: 1.2, rotateY: 18 } },
  { id: 'corkscrew', name: 'Штопор', group: '3d', desc: 'Три оси и глубина в одном вращательном входе.', from: { opacity: 0, rotateX: -45, rotateY: 60, rotate: -300, z: 0.55, scale: 0.2 }, via: [{ at: 0.55, pose: { rotateX: 20, rotateY: -15, rotate: -40, z: 0.12, scale: 0.85 } }] },
  { id: 'orbit', name: 'Орбита', group: '3d', desc: 'Облёт по объёмной дуге со сменой ракурса.', from: { opacity: 0, x: -0.35, y: 0.1, z: 0.7, rotateY: -75 }, via: [{ at: 0.45, pose: { x: 0.12, y: -0.08, z: 0.4, rotateY: 30, rotate: 8 } }, { at: 0.75, pose: { x: 0.08, y: -0.02, z: 0.15, rotateY: -12 } }] },
  { id: 'jump-3d', name: 'Выскок 3D', group: '3d', desc: 'Выскок из наклонённого положения с упругим приближением.', from: { opacity: 0, y: 0.35, z: -0.2, rotateX: -65, rotateY: -20, scale: 0.6 }, finish: { kind: 'spring', amount: 0.12, count: 2 } },
  { id: 'sail', name: 'Парус', group: '3d', desc: 'Тонкий наклонённый силуэт ловит полный объём.', from: { opacity: 0, rotateX: -20, rotateY: -80, rotate: -10, x: -0.15, scaleX: 0.6 } },
  { id: 'leaf', name: 'Лист', group: '3d', desc: 'Падение с переворотом через два разных ракурса.', from: { opacity: 0, rotateX: 75, rotateY: -35, rotate: 20, y: -0.3 }, via: [{ at: 0.45, pose: { rotateX: -15, rotateY: 25, rotate: -8, x: 0.05, y: 0.06 } }] },
  { id: 'coin', name: 'Монетка', group: '3d', desc: 'Полный оборот по Y с увеличением.', from: { opacity: 0, rotateY: -360, rotate: -15, z: 0.2, scale: 0.4 } },
  { id: 'barrel', name: 'Винт', group: '3d', desc: 'Полный оборот по X и лёгкое закручивание.', from: { opacity: 0, rotateX: -360, rotate: -30, z: 0.15, scale: 0.3 } },
  { id: 'angle', name: 'Ракурс', group: '3d', desc: 'Выразительная объёмная плоскость выравнивается в кадре.', from: { opacity: 0, rotateX: 40, rotateY: -50, rotate: -12, z: 0.2, scale: 0.8 } },
  { id: 'turnover', name: 'Разворот', group: '3d', desc: 'Полуоборот сразу вокруг двух осей.', from: { opacity: 0, rotateY: 180, rotate: 180, scale: 0.7 } },
  { id: 'dive', name: 'Нырок', group: '3d', desc: 'Вход сверху из глубины с выныриванием по дуге.', from: { opacity: 0, rotateX: -75, rotateY: 15, y: -0.18, z: 0.65 }, via: [{ at: 0.5, pose: { rotateX: -15, y: 0.08, z: 0.1 } }] },
  { id: 'tunnel', name: 'Туннель', group: '3d', desc: 'Дальний маленький слой быстро приближается с коротким перелётом.', from: { opacity: 0, z: 1.4, rotateX: 25, rotateY: 35, scale: 0.12 }, finish: { kind: 'overshoot', amount: 0.07, count: 1 } },
  { id: 'spiral-3d', name: 'Спираль 3D', group: '3d', desc: 'Пространственная спираль с изменением глубины и ракурса.', from: { opacity: 0, x: -0.35, y: -0.2, z: 0.8, rotateY: -60, rotate: -150 }, via: [{ at: 0.4, pose: { x: 0.14, y: -0.12, z: 0.4, rotateY: 30, rotate: -45 } }, { at: 0.7, pose: { x: 0.05, y: 0.08, z: 0.12, rotateY: -8, rotate: -10 } }] },
]

export const TEXT_ANIM_PRESETS: readonly AnimPreset[] = [
  { id: 'text-type', name: 'Печать', group: 'basic', desc: 'Буквы появляются по очереди, как при печати.', from: { opacity: 0 }, ease: { kind: 'hold' }, text: { unit: 'char', order: 'start', overlap: 0, clip: false } },
  { id: 'text-rise', name: 'Подъём', group: 'basic', desc: 'Слова мягко поднимаются снизу.', from: { opacity: 0, y: 0.08 }, text: { unit: 'word', order: 'start', overlap: 0.55, clip: false } },
  { id: 'text-curtain', name: 'Шторка', group: 'basic', desc: 'Строки выезжают из-под своего нижнего края.', from: { opacity: 0, y: 0.15 }, text: { unit: 'line', order: 'start', overlap: 0.4, clip: true } },
  { id: 'text-spring', name: 'Пружина', group: 'basic', desc: 'Буквы вырастают с упругим завершением.', from: { opacity: 0, scale: 0.15 }, finish: { kind: 'spring', amount: 0.22, count: 2 }, text: { unit: 'char', order: 'start', overlap: 0.7, clip: false } },
  { id: 'text-focus', name: 'Фокус', group: 'basic', desc: 'Буквы постепенно выходят из размытия.', from: { opacity: 0, blur: 16 }, text: { unit: 'char', order: 'start', overlap: 0.65, clip: false } },
]
