/// Файлы текста из окна; загрузка остаётся черновиком до «Готово».
import { useRef, useState } from 'react'
import { downloadSubtitles, parseSrt } from '../../lib/subtitleFiles'
import { setDoc, useSubEditor } from '../../lib/subtitleEditor'
import { useEditor } from '../../store/editor'
import { Button, Disclosure } from '../ui/controls'

export function SubtitleFiles() {
  const doc = useSubEditor(s => s.doc), origin = useSubEditor(s => s.origin)
  const fps = useEditor(s => s.project.fps)
  const input = useRef<HTMLInputElement>(null), [error, setError] = useState('')
  return <div className="shrink-0 border-t border-line px-4 py-2"><Disclosure title="SRT / VTT" defaultOpen={false}>
    <div className="flex flex-wrap gap-2 py-1">
      <Button disabled={!doc} onClick={() => doc && downloadSubtitles(doc, origin, fps)}><span data-sub-srt>Скачать .srt</span></Button>
      <Button disabled={!doc} onClick={() => doc && downloadSubtitles(doc, origin, fps, true)}><span data-sub-vtt>Скачать .vtt</span></Button>
      <Button onClick={() => input.current?.click()}><span data-sub-import>Загрузить .srt</span></Button>
    </div>
    <input ref={input} data-sub-srt-input type="file" accept=".srt,application/x-subrip,text/plain" className="hidden" onChange={async e => {
      const file = e.target.files?.[0]; e.target.value = ''
      if (!file) return
      try { const next = parseSrt(await file.text(), origin, doc ?? undefined); setDoc(next); useSubEditor.setState(s => ({ span: Math.max(s.span, next.words.at(-1)!.t1), error: null })); setError('') } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    }} />
    {doc?.approximate && <p data-sub-approximate className="py-1 text-[11px] text-muted">Время слов приблизительное. «Распознать заново» уточнит его по звуку.</p>}
    {error && <p data-sub-file-error className="py-1 text-[11px] text-warn">{error}</p>}
  </Disclosure></div>
}
