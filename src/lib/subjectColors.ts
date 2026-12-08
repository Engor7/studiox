/// Цвета объектов в окне «Вырезать объект»: маска поверх кадра, точки, полосы на шкале. Только интерфейс, в кадр не попадают.
/// Просьба 2026-12-08: розовый акцент убран отовсюду — первый объект синий, розового и красного в палитре нет.
export const SUBJECT_COLORS = ['#3d8bff', '#22d3ee', '#3ecf8e', '#b18cff', '#ffc83d', '#ff8a3d']

/** Цвета прежней палитры — у объектов из старых проектов: заменяются на цвет с тем же номером. */
const OLD = ['#ff4d6d', '#4cc9f0', '#ffd60a', '#3ddc97', '#c77dff', '#f77f00']

export const subjectColor = (color: unknown) => {
  const i = typeof color === 'string' ? OLD.indexOf(color.toLowerCase()) : -1
  return i >= 0 ? SUBJECT_COLORS[i] : typeof color === 'string' ? color : SUBJECT_COLORS[0]
}
