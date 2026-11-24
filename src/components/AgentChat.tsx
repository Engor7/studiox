import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Check, Loader2, RotateCcw, Sparkles, Square, X } from 'lucide-react'
import { pickAgent, resetAgent, sendToAgent, stopAgent, toggleAgent, toolTitle, useAgentChat, type ChatMsg, type ChatPart } from '../lib/agentChat'
import { playback } from '../lib/playback'
import { cx } from './ui/controls'

const IDEAS = [
  'Убери паузы и «эээ» в речи',
  'Сделай заголовок в начале ролика',
  'Добавь снизу плашку с именем и должностью',
  'Поставь звуки на склейки и появления текста',
  'Посмотри ролик и предложи оформление',
]

/**
 * «Ассистент»: колонка слева от холста. Пишешь, что сделать с роликом, — Claude Code монтирует командами редактора,
 * каждая правка видна сразу и отменяется ⌘Z. Вызовы команд — тихими строками, кадры, которые он смотрел, — миниатюрами.
 */
export function AgentChat() {
  const open = useAgentChat((s) => s.open)
  const available = useAgentChat((s) => s.available)
  const messages = useAgentChat((s) => s.messages)
  const busy = useAgentChat((s) => s.busy)
  const agents = useAgentChat((s) => s.agents)
  const agent = useAgentChat((s) => s.agent)
  const current = agents.find((a) => a.id === agent)
  const [text, setText] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)

  // Новое внизу видно, если пользователь не отлистал вверх
  useEffect(() => {
    const el = list.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages, busy])

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus())
  }, [open])

  if (!open) return null
  const send = (t = text) => {
    if (!t.trim() || busy) return
    stick.current = true
    sendToAgent(t)
    setText('')
  }
  return (
    <aside data-agent-chat="" className="flex w-[380px] shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <Sparkles size={14} className="text-accent" />
        <span className="text-[12.5px] font-semibold">Ассистент</span>
        {agents.length > 1 && (
          <div data-agent-pick="" className="flex rounded-md bg-bg p-[2px] ring-1 ring-line">
            {agents.map((a) => (
              <button key={a.id} type="button" data-agent-id={a.id} onClick={() => pickAgent(a.id)} title={a.installed ? `${a.name}: свой разговор, прежний не пропадёт` : `${a.name} не установлен. ${a.install}`}
                className={cx('rounded-[4px] px-1.5 text-[11px] leading-[18px] font-medium', a.id === agent ? 'bg-hover text-fg ring-1 ring-line-strong' : a.installed ? 'text-muted hover:text-fg' : 'text-dim/60 line-through decoration-dim/40')}>
                {a.name}
              </button>
            ))}
          </div>
        )}
        <button type="button" data-agent-reset="" onClick={resetAgent} disabled={!messages.length} className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted hover:bg-hover hover:text-fg disabled:opacity-0" title="Новый разговор: прежний забудется, правки в проекте останутся">
          <RotateCcw size={12} /> Новый
        </button>
        <button type="button" onClick={() => toggleAgent(false)} className="text-muted hover:text-fg" title="Скрыть чат: разговор сохранится">
          <X size={15} />
        </button>
      </div>

      <div ref={list} data-agent-messages="" onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }} className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {!available && <p className="text-[12px] leading-relaxed text-dim">Ассистент работает, когда редактор запущен через <code className="text-fg/80">pnpm dev</code>: ему нужен Claude Code на этом компьютере.</p>}
        {available && current && !current.installed && <p className="rounded-lg bg-raised/60 px-2.5 py-2 text-[12px] leading-relaxed text-warn ring-1 ring-line">{current.name} не установлен на этом компьютере. {current.install} Потом перезапусти pnpm dev.</p>}
        {available && !messages.length && current?.installed !== false && (
          <div className="space-y-3 pt-2">
            <p className="text-[12.5px] leading-relaxed text-muted">Напиши, что сделать с роликом. {current?.name ?? 'Ассистент'} видит проект, расшифровку речи и кадры, монтирует, ставит звуки и анимацию сам — всё отменяется ⌘Z.</p>
            <div className="flex flex-col items-start gap-1.5">
              {IDEAS.map((t) => (
                <button key={t} type="button" onClick={() => send(t)} className="rounded-lg bg-raised px-2.5 py-1.5 text-left text-[12px] text-fg/90 ring-1 ring-line hover:bg-hover">{t}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => <Message key={i} m={m} />)}
        {busy && !messages.at(-1)?.parts.some((p) => p.kind === 'tool' && p.status === 'run') && (
          <div data-agent-thinking="" className="flex items-center gap-2 text-[11.5px] text-dim"><Loader2 size={12} className="animate-spin" /> Думает…</div>
        )}
      </div>

      <div className="shrink-0 border-t border-line p-2.5">
        <div className="flex items-end gap-2 rounded-xl bg-raised px-2.5 py-2 ring-1 ring-line focus-within:ring-line-strong">
          <textarea
            ref={input}
            data-agent-input=""
            value={text}
            rows={1}
            placeholder={busy ? 'Ассистент работает…' : 'Что сделать с роликом?'}
            onChange={(e) => {
              setText(e.target.value)
              const el = e.target
              el.style.height = 'auto'
              el.style.height = `${Math.min(140, el.scrollHeight)}px`
            }}
            onKeyDown={(e) => {
              if (e.code === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
              if (e.code === 'Escape') (e.target as HTMLElement).blur()
            }}
            className="max-h-[140px] min-h-[20px] flex-1 resize-none bg-transparent text-[13px] leading-5 outline-none placeholder:text-dim"
          />
          {busy ? (
            <button type="button" data-agent-stop="" onClick={stopAgent} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-fg/90 text-bg hover:bg-fg" title="Остановить">
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button type="button" data-agent-send="" onClick={() => send()} disabled={!text.trim() || !available} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-white disabled:opacity-30" title="Отправить (Enter)">
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </div>
    </aside>
  )
}

function Message({ m }: { m: ChatMsg }) {
  if (m.role === 'user') {
    const t = m.parts[0]
    return (
      <div className="flex justify-end">
        <div data-agent-user="" className="max-w-[85%] rounded-2xl rounded-br-md bg-raised px-3 py-2 text-[13px] leading-[19px] whitespace-pre-wrap ring-1 ring-line">{t?.kind === 'text' ? t.text : ''}</div>
      </div>
    )
  }
  return (
    <div data-agent-reply="" className={cx('space-y-1.5', m.error && 'text-warn')}>
      {m.parts.map((p, i) => (p.kind === 'text' ? <Markdown key={i} text={p.text} /> : <ToolRow key={p.id} p={p} />))}
    </div>
  )
}

function ToolRow({ p }: { p: Extract<ChatPart, { kind: 'tool' }> }) {
  const time = typeof p.input.time === 'number' ? p.input.time : null
  return (
    <div data-agent-tool={p.name} data-status={p.status} className="text-[11.5px] leading-4">
      <div className="flex min-w-0 items-center gap-1.5 text-dim">
        {p.status === 'run' ? <Loader2 size={11} className="shrink-0 animate-spin" /> : p.status === 'ok' ? <Check size={11} className="shrink-0 text-ok/80" /> : <X size={11} className="shrink-0 text-warn" />}
        <span className="shrink-0 text-muted">{toolTitle(p.name)}</span>
        {p.note && <span className={cx('truncate', p.status === 'error' && 'text-warn/90')} title={p.note}>{p.note}</span>}
      </div>
      {p.image && (
        <button type="button" onClick={() => time !== null && playback.seek(time)} className="mt-1.5 ml-[17px] block overflow-hidden rounded-md ring-1 ring-line" title={time !== null ? 'Плейхед на этот кадр' : undefined}>
          <img src={p.image} alt="" className="max-h-[150px] max-w-[200px]" />
        </button>
      )}
    </div>
  )
}

/** Немного разметки ответа: абзацы, списки, **жирный**, `код` */
function Markdown({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/)
  return (
    <div className="space-y-2 text-[13px] leading-[19px] text-fg/90">
      {blocks.map((b, i) => {
        const lines = b.split('\n')
        if (lines.every((l) => /^\s*([-*•]|\d+[.)])\s/.test(l))) {
          return <ul key={i} className="space-y-0.5 pl-1">{lines.map((l, j) => <li key={j} className="flex gap-1.5"><span className="text-dim">{/^\s*\d/.test(l) ? l.match(/\d+/)![0] + '.' : '•'}</span><span>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s/, ''))}</span></li>)}</ul>
        }
        return <p key={i} className="whitespace-pre-wrap">{inline(b.replace(/^#+\s*/gm, ''))}</p>
      })}
    </div>
  )
}

function inline(s: string): ReactNode {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((x, i) => {
    if (x.startsWith('**') && x.endsWith('**')) return <strong key={i} className="font-semibold text-fg">{x.slice(2, -2)}</strong>
    if (x.startsWith('`') && x.endsWith('`')) return <code key={i} className="rounded bg-raised px-1 text-[12px] text-fg/90">{x.slice(1, -1)}</code>
    return <Fragment key={i}>{x}</Fragment>
  })
}
