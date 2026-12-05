/// Какие карточки эффектов свёрнуты (просьба 2026-12-06): только вид панели — не в проекте и не в истории отмены,
/// запоминается в браузере по id эффекта. Список ограничен: старые id вытесняются новыми.
import { create } from 'zustand'

const KEY = 'studiox.fxCollapsed'
const LIMIT = 2000

const load = (): Record<string, true> => {
  try {
    const ids = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(ids) ? Object.fromEntries(ids.map((id: string) => [id, true])) : {}
  } catch {
    return {}
  }
}

export const useFxCollapsed = create<{ ids: Record<string, true> }>(() => ({ ids: load() }))

export function setFxCollapsed(ids: string[], collapsed: boolean) {
  const next = { ...useFxCollapsed.getState().ids }
  for (const id of ids) {
    delete next[id]
    if (collapsed) next[id] = true
  }
  const keep = Object.keys(next).slice(-LIMIT)
  try {
    localStorage.setItem(KEY, JSON.stringify(keep))
  } catch {}
  useFxCollapsed.setState({ ids: Object.fromEntries(keep.map((id) => [id, true])) })
}
