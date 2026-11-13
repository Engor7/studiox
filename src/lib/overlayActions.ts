/// Показ кадрирования — только интерфейс; координаты направляющих — документ и один шаг отмены.
import { notify, useEditor } from '../store/editor'
import { hasOverlay, type OverlaySettings } from './overlays'

export function setOverlay(patch: Partial<OverlaySettings>) {
  useEditor.setState(s => ({ overlay: { ...s.overlay, ...patch } }))
}
export function toggleOverlays() {
  const o = useEditor.getState().overlay
  setOverlay(hasOverlay(o) ? { enabled: !o.enabled } : { enabled: true, gridOn: true })
}
export function toggleOverlaySection(key: 'gridOn' | 'guidesOn' | 'safeOn') {
  const o = useEditor.getState().overlay, on = !o.enabled || !o[key]
  setOverlay({ [key]: on, ...(on ? { enabled: true } : {}) })
  const name = { gridOn: 'Сетка', guidesOn: 'Направляющие', safeOn: 'Безопасные зоны' }[key]
  notify(`${name}: ${on ? 'включено' : 'выключено'}`)
}
