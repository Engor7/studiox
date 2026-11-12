/// Управление общей библиотекой вне истории проекта; статическая сборка остаётся доступной для прослушивания.
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadSfx, loadSfxCategories, type SfxEntry } from '../../lib/library'

type LibraryState = { entries: SfxEntry[]; trash: SfxEntry[]; categories: Record<string, string> }
export type LibraryAction = { type: string; ids?: string[]; cat?: string; name?: string }
const endpoint = '/api/library/sfx/'
const channelName = 'studiox-library'

export function useSoundManager() {
  const [state, setState] = useState<LibraryState | null>(null)
  const [writable, setWritable] = useState(false), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [progress, setProgress] = useState<{ name: string; index: number; total: number; value: number } | null>(null)
  const alive = useRef(true), channel = useRef<BroadcastChannel | null>(null), request = useRef<XMLHttpRequest | null>(null)
  const version = useRef(0), working = useRef(false)
  const refresh = useCallback(async () => {
    const n = ++version.current
    try {
      const res = await fetch(endpoint + 'state', { cache: 'no-store' })
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
        const [entries, categories] = await Promise.all([loadSfx(true), loadSfxCategories()])
        if (alive.current && n === version.current) { setState({ entries, trash: [], categories }); setWritable(false); setError('') }
        return
      }
      const value: LibraryState = await res.json()
      if (alive.current && n === version.current) { setState(value); setWritable(true); setError(''); void loadSfx(true).catch(() => {}) }
    } catch { if (alive.current && n === version.current) setError('Не удалось загрузить библиотеку') }
  }, [])
  useEffect(() => {
    alive.current = true
    channel.current = new BroadcastChannel(channelName)
    const update = () => { if (!working.current) void refresh() }
    channel.current.onmessage = update
    window.addEventListener('focus', update)
    void refresh()
    return () => { alive.current = false; version.current++; request.current?.abort(); channel.current?.close(); window.removeEventListener('focus', update) }
  }, [refresh])
  const publish = useCallback((value: LibraryState) => {
    version.current++
    if (alive.current) setState(value)
    void loadSfx(true).catch(() => {})
    if (alive.current) channel.current?.postMessage('changed')
  }, [])
  const action = useCallback(async (input: LibraryAction) => {
    if (working.current) return false
    working.current = true; setBusy(true); setError(''); setMessage('')
    try {
      const res = await fetch(endpoint + 'action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      const value = await res.json()
      if (!res.ok) throw new Error(value.error ?? 'Не удалось изменить библиотеку')
      publish(value)
      return true
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Ошибка библиотеки'); return false }
    finally { working.current = false; if (alive.current) setBusy(false) }
  }, [publish])
  const upload = useCallback(async (files: File[], cat: string) => {
    if (working.current || !files.length) return
    working.current = true; setBusy(true); setError(''); setMessage('')
    let added = 0, duplicates = 0
    const failed: string[] = []
    try {
      for (const [index, file] of files.entries()) {
        if (!alive.current) break
        setProgress({ name: file.name, index: index + 1, total: files.length, value: 0 })
        try {
          const value = await new Promise<LibraryState | null>((done, reject) => {
            const xhr = new XMLHttpRequest(); request.current = xhr
            xhr.open('POST', endpoint + `upload?cat=${encodeURIComponent(cat)}`)
            xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name))
            xhr.upload.onprogress = (e) => { if (alive.current) setProgress({ name: file.name, index: index + 1, total: files.length, value: e.lengthComputable ? e.loaded / e.total : 0 }) }
            xhr.onload = () => {
              try {
                const data = JSON.parse(xhr.responseText)
                if (xhr.status === 200 && data.duplicate === true) { duplicates++; done(null) }
                else if (xhr.status >= 200 && xhr.status < 300) done(data)
                else reject(new Error(data.error ?? 'Ошибка загрузки'))
              } catch (e) { reject(e) }
            }
            xhr.onerror = () => reject(new Error('Нет соединения'))
            xhr.onabort = () => reject(new Error('Загрузка прервана'))
            xhr.send(file)
          })
          if (value) { added++; publish(value) }
        } catch (e) { failed.push(`${file.name}: ${e instanceof Error ? e.message : 'Ошибка'}`) }
      }
    } finally {
      working.current = false; request.current = null
      if (alive.current) { setBusy(false); setProgress(null); setMessage(`Добавлено: ${added}${duplicates ? ` · Уже есть: ${duplicates}` : ''}`); setError(failed.join(' · ')) }
    }
  }, [publish])
  return { state, writable, busy, error, message, progress, refresh, action, upload }
}
