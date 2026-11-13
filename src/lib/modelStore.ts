/// Установлены ли нейросети в папке программы и установка недостающих через dev-сервер.
/// Состояние программы, а не проекта: в историю не попадает и при смене проекта не сбрасывается.
import { create } from 'zustand'
import type { ModelPack } from './modelFiles'

export type PackState = 'ok' | 'missing' | 'corrupt' | 'installing'

export interface PackStatus {
  state: PackState
  loaded: number
  total: number
  /** чем закончилась последняя установка, если неудачно */
  error: string | null
}

export const useModelFiles = create<Partial<Record<ModelPack, PackStatus>>>(() => ({}))

const OLD_CACHE = 'studiox-models-v1'
let polling: ReturnType<typeof setTimeout> | null = null

/** Старый кэш скачанных моделей больше не читается, а занимает до полугигабайта. */
export function dropOldModelCache() {
  void globalThis.caches?.delete(OLD_CACHE).catch(() => {})
}

/** Состояние всех моделей по размерам файлов на диске. Без dev-сервера окно узнает о пропаже от воркера. */
export async function refreshModels() {
  let packs: Record<ModelPack, PackStatus>
  try {
    const res = await fetch('/api/models/state', { cache: 'no-store' })
    if (!res.ok) return
    packs = (await res.json()).packs
  } catch {
    return
  }
  useModelFiles.setState(packs)
  if (polling) clearTimeout(polling)
  polling = Object.values(packs).some((p) => p.state === 'installing') ? setTimeout(() => void refreshModels(), 250) : null
}

/** Воркер не смог прочитать файл модели. */
export function markModel(pack: ModelPack, state: 'missing' | 'corrupt') {
  const cur = useModelFiles.getState()[pack]
  if (cur?.state === 'installing') return
  useModelFiles.setState({ [pack]: { state, loaded: 0, total: 0, error: cur?.error ?? null } })
}

/** Установка идёт на dev-сервере; ход читается опросом, поэтому переживает перезагрузку страницы. */
export async function installModel(pack: ModelPack) {
  const cur = useModelFiles.getState()[pack]
  useModelFiles.setState({ [pack]: { state: 'installing', loaded: 0, total: 0, error: null } })
  try {
    const res = await fetch('/api/models/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: pack }) })
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`)
  } catch (e) {
    useModelFiles.setState({ [pack]: { state: cur?.state === 'corrupt' ? 'corrupt' : 'missing', loaded: 0, total: 0, error: e instanceof Error ? e.message : String(e) } })
    return
  }
  await refreshModels()
}
