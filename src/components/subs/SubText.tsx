/// Текст субтитров в окне: фразы со временем, слово — кликом, правка прямо в строке.
/// Строка — contentEditable: пока в ней курсор, её DOM принадлежит браузеру; черновик меняется на выходе из строки,
/// на Enter (разделить) и Backspace в начале (склеить). Подсветка звучащего слова ставится атрибутом, без перерисовки.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Search, X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { playFrom, setDoc, useSubEditor } from '../../lib/subtitleEditor'
import { displayOf, doubtOf, findAll, findRegex, mergePhrase, ranges, replaceAll, setPhraseText, slots, splitPhrase, tokens } from '../../lib/subtitles'
import type { SubtitleDoc } from '../../lib/types'
import { Button } from '../ui/controls'
import { clock } from './SubtitlesModal'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Номера слов фразы, которые задевает поиск. */
function matched(words: { text: string }[], find: string): Set<number> {
  const out = new Set<number>()
  if (!find) return out
  const starts: number[] = []
  let s = ''
  words.forEach((w, i) => {
    starts.push(s.length + (i ? 1 : 0))
    s += (i ? ' ' : '') + w.text
  })
  for (const m of s.matchAll(findRegex(find))) {
    const a = m.index
    const b = a + m[0].length
    words.forEach((w, i) => {
      if (starts[i] < b && starts[i] + w.text.length > a) out.add(i)
    })
  }
  return out
}

function caretOffset(el: HTMLElement): number {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return -1
  const r = document.createRange()
  r.selectNodeContents(el)
  r.setEnd(sel.anchorNode!, sel.anchorOffset)
  return r.toString().length
}

function placeCaret(el: HTMLElement, offset: number) {
  el.focus()
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let left = offset
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent!.length
    if (left <= len) {
      window.getSelection()!.collapse(n, left)
      return
    }
    left -= len
  }
  const r = document.createRange()
  r.selectNodeContents(el)
  r.collapse(false)
  window.getSelection()!.removeAllRanges()
  window.getSelection()!.addRange(r)
}

const plain = (el: HTMLElement) => el.innerText.replace(/ /g, ' ')

export function SubText() {
  const doc = useSubEditor((s) => s.doc)
  const findOpen = useSubEditor((s) => s.findOpen)
  const find = useSubEditor((s) => s.find)
  const fps = useEditor((s) => s.project.fps) || 30
  const list = useRef<HTMLDivElement>(null)
  const focusNext = useRef<{ phrase: number; offset: number } | null>(null)
  /** Курсор переезжает в соседнюю строку после Enter или Backspace: её уход из старой строки — не правка */
  const moving = useRef(false)
  const [, bump] = useState(0)

  // Звучащее слово: атрибут на его span, без перерисовки строк
  useEffect(() => {
    let last: Element | null = null
    const paint = (time: number, d: SubtitleDoc | null) => {
      if (!d || !list.current) return
      let k = -1
      for (let i = 0; i < d.words.length && d.words[i].t0 <= time + 1e-6; i++) k = i
      const on = k >= 0 && time < Math.max(d.words[k].t1, d.words[k + 1]?.t0 ?? d.words[k].t1) ? list.current.querySelector(`[data-w="${k}"]`) : null
      if (on === last) return
      last?.removeAttribute('data-on')
      on?.setAttribute('data-on', '')
      last = on
      if (on && useSubEditor.getState().playing) (on as HTMLElement).scrollIntoView({ block: 'nearest' })
    }
    paint(useSubEditor.getState().time, useSubEditor.getState().doc)
    return useSubEditor.subscribe((s) => paint(s.time, s.doc))
  }, [doc])

  useLayoutEffect(() => {
    const f = focusNext.current
    if (!f || !list.current) return
    focusNext.current = null
    const el = list.current.querySelector<HTMLElement>(`[data-phrase-text="${f.phrase}"]`)
    if (el) placeCaret(el, f.offset < 0 ? plain(el).length : f.offset)
    moving.current = false
  })

  const rows = useMemo(() => {
    if (!doc) return []
    const th = doubtOf(doc.model)
    const s = slots({ ...doc, display: { ...displayOf(doc), mode: 'phrase' } }, 0, fps)
    return ranges(doc).map(([from, to], i) => {
      const words = doc.words.slice(from, to)
      const hit = matched(words, findOpen ? find : '')
      const html = words.map((w, k) => `<span data-w="${from + k}" class="sw${w.conf < th ? ' sw-doubt' : ''}${hit.has(k) ? ' sw-hit' : ''}">${esc(w.text)}</span>`).join(' ')
      return { from, to, start: s[i].start, end: s[i].end, html, text: words.map((w) => w.text).join(' ') }
    })
  }, [doc, fps, find, findOpen])

  if (!doc) return <div className="flex-1" />

  /** Текст строки в черновик. Сравнение — с текущим черновиком, а не с прошлой отрисовкой: после Enter строка уже другая. */
  const commit = (i: number, el: HTMLElement) => {
    const d = useSubEditor.getState().doc!
    const r = ranges(d)[i]
    if (!r || moving.current) return d
    const now = plain(el)
    if (tokens(now).join(' ') === d.words.slice(r[0], r[1]).map((w) => w.text).join(' ')) return d
    const next = setPhraseText(d, i, now)
    setDoc(next)
    return next
  }

  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault()
      const at = caretOffset(el)
      const before = tokens(plain(el).slice(0, Math.max(0, at))).length
      const d = commit(i, el)
      const r = ranges(d)[i]
      if (r && before > 0 && before < r[1] - r[0]) {
        moving.current = true
        setDoc(splitPhrase(d, i, before))
        focusNext.current = { phrase: i + 1, offset: 0 }
      } else el.blur()
      bump((n) => n + 1)
      return
    }
    if (e.code === 'Backspace' && i > 0) {
      const sel = window.getSelection()
      if (caretOffset(el) === 0 && sel?.isCollapsed) {
        e.preventDefault()
        const d = commit(i, el)
        const prevLen = ranges(d)[i - 1] ? d.words.slice(...ranges(d)[i - 1]).map((w) => w.text).join(' ').length : 0
        moving.current = true
        setDoc(mergePhrase(d, i))
        focusNext.current = { phrase: i - 1, offset: prevLen + 1 }
        bump((n) => n + 1)
      }
    }
  }

  const onClick = (i: number) => (e: React.MouseEvent<HTMLDivElement>) => {
    const w = (e.target as HTMLElement).closest('[data-w]')
    if (!w) return
    const d = useSubEditor.getState().doc!
    const word = d.words[Number(w.getAttribute('data-w'))]
    if (word) playFrom(word.t0, rows[i].end)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        <span className="text-[12px] font-semibold">Текст</span>
        <span className="text-[11px] text-dim">
          {rows.length} {plural(rows.length, 'фраза', 'фразы', 'фраз')} · {doc.words.length} {plural(doc.words.length, 'слово', 'слова', 'слов')}
        </span>
        <button type="button" data-sub-find-toggle title="Найти и заменить (⌘F)" onClick={() => useSubEditor.setState((s) => ({ findOpen: !s.findOpen }))} className="ml-auto text-muted hover:text-fg">
          <Search size={14} />
        </button>
      </div>
      {findOpen && <FindBar doc={doc} />}
      <div ref={list} data-sub-list className="subtext scroll-thin min-h-0 flex-1 overflow-y-auto pb-3">
        {rows.map((r, i) => (
          <div key={`${r.from}-${i}`} data-phrase={i} className="flex gap-3 px-4 py-1.5 hover:bg-raised/40">
            <button type="button" tabIndex={-1} className="w-11 shrink-0 pt-[3px] text-left font-mono text-[10.5px] tabular-nums text-dim hover:text-fg" onClick={() => playFrom(r.start, r.end)}>
              {clock(r.start)}
            </button>
            <div
              data-phrase-text={i}
              contentEditable
              suppressContentEditableWarning
              spellCheck={false}
              className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-[13px] leading-[1.6] outline-none focus:bg-raised"
              onBlur={(e) => commit(i, e.currentTarget)}
              onKeyDown={onKeyDown(i)}
              onClick={onClick(i)}
              dangerouslySetInnerHTML={{ __html: r.html }}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10
  const b = n % 100
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many
}

function FindBar({ doc }: { doc: SubtitleDoc }) {
  const find = useSubEditor((s) => s.find)
  const replace = useSubEditor((s) => s.replace)
  const { count } = findAll(doc, find)
  return (
    <div data-sub-findbar className="mx-4 mb-2 space-y-1.5 rounded-xl bg-raised/60 p-2.5 ring-1 ring-line">
      <div className="flex items-center gap-2">
        <input
          data-sub-find
          value={find}
          placeholder="Найти"
          onChange={(e) => useSubEditor.setState({ find: e.target.value })}
          className="min-w-0 flex-1 rounded-md bg-bg px-2 py-1 text-[12px] outline-none ring-1 ring-line focus:ring-accent"
        />
        <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-dim">{find ? `${count} ${plural(count, 'раз', 'раза', 'раз')}` : ''}</span>
        <button type="button" title="Закрыть (Esc)" onClick={() => useSubEditor.setState({ findOpen: false })} className="text-muted hover:text-fg">
          <X size={13} />
        </button>
      </div>
      <div className="flex items-center gap-2">
        <input
          data-sub-replace
          value={replace}
          placeholder="Заменить на"
          onChange={(e) => useSubEditor.setState({ replace: e.target.value })}
          onKeyDown={(e) => e.code === 'Enter' && count && setDoc(replaceAll(doc, find, replace))}
          className="min-w-0 flex-1 rounded-md bg-bg px-2 py-1 text-[12px] outline-none ring-1 ring-line focus:ring-accent"
        />
        <Button className="!px-2.5 !py-1 !text-[11.5px]" disabled={!count} onClick={() => setDoc(replaceAll(doc, find, replace))}>
          <span data-sub-replace-all>Заменить все</span>
        </Button>
      </div>
    </div>
  )
}
