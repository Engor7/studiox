/// Свёрнутые разделы панелей (просьба 2026-12-06): свернул «Выравнивание» у одного слоя — оно свёрнуто у всех и после
/// перезагрузки. Ключ — название раздела; хранится только то, что человек менял руками, остальное — по умолчанию раздела.
/// Только вид панели: не в проекте и не в истории отмены, как свёрнутость карточек эффектов (fxCollapsed.ts).
import { create } from 'zustand'

const KEY = 'studiox.sectionsOpen'

const load = (): Record<string, boolean> => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

export const useSectionsOpen = create<{ open: Record<string, boolean> }>(() => ({ open: load() }))

export function setSectionOpen(title: string, open: boolean) {
  const next = { ...useSectionsOpen.getState().open, [title]: open }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {}
  useSectionsOpen.setState({ open: next })
}
