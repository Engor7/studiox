/// Фокус после мыши. Кнопка, ползунок, переключатель после клика фокус не держат: Пробел, стрелки и буквы снова
/// у редактора, обводки нет. Фокус держат только поля ввода текста — в них печатают. С клавиатуры (Tab) всё как обычно.

const TEXT_TYPES = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password'])

/** В элементе печатают: клавиши — ему, а не редактору */
export function isTextField(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true
  return el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)
}

const NAV = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

/** Клавиша — элементу в фокусе, а не редактору: в поле текста — любая, у ползунка и списка (с Tab) — стрелки. Пробел — никогда, кроме текста. */
export function ownsKey(el: EventTarget | null, code: string): boolean {
  if (isTextField(el)) return true
  if (!NAV.has(code) || !(el instanceof HTMLElement)) return false
  return el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type === 'range') || el.getAttribute('role') === 'slider'
}

/** Элементы управления, которые после клика мышью отдают фокус. Список (select) — после выбора, это делает App. */
const CONTROL = 'button, input, [role=switch], [role=slider], [role=tab], [role=checkbox], [role=radio], [role=menuitem], [role=option], summary'

/** Отпустить фокус элемента управления: клавиши снова у редактора. */
export function releaseControl(el: Element | null = document.activeElement) {
  if (el instanceof HTMLElement && el !== document.body && !isTextField(el) && el.matches(CONTROL)) el.blur()
}

export function initFocusRelease() {
  // После обработчиков клика: если клик открыл поле и поставил в него курсор, фокус уже там и не трогается
  const up = () => setTimeout(() => releaseControl(), 0)
  // Пробел — воспроизведение, даже если кнопка в фокусе с Tab: нажать её он не должен (кнопка жмётся на отпускании,
  // а отпустят Пробел уже без фокуса). На window с захватом — раньше окон, которые сами ловят клавиши
  const key = (e: KeyboardEvent) => {
    if (e.code === 'Space' && !isTextField(e.target)) releaseControl(e.target as Element)
  }
  document.addEventListener('pointerup', up, true)
  window.addEventListener('keydown', key, true)
  return () => {
    document.removeEventListener('pointerup', up, true)
    window.removeEventListener('keydown', key, true)
  }
}
