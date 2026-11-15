import { useState, type ReactNode } from 'react'
import {
  Eye,
  EyeOff,
  Loader2,
  MousePointerClick,
  Brush,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Square,
  Trash2,
  Undo2,
  Wand2,
  Check,
  Cpu,
} from 'lucide-react'
import { IDLE_RUNTIME, useEditor, type PromptTool } from '../../store/editor'
import { MODELS, MODEL_ORDER, type ModelId } from '../../lib/models'
import { TRACKERS, TRACKER_ORDER } from '../../lib/trackers'
import { packMB, type ModelPack } from '../../lib/modelFiles'
import { useModelFiles } from '../../lib/modelStore'
import { undoCut, clearCutFrame, useCutSelect, showCutMarks, newCutObject, deleteCutObject } from '../../lib/cutSelect'
import { masks } from '../../lib/masks'
import { cutPlayer } from '../../lib/cutPlayer'
import {
  recomputeSubject,
  refineSubject,
  setMatting,
  setTracker,
  stopSubject,
  trackSubject,
  updateSubject,
} from '../../lib/engine'
import type { Subject, SubjectRuntime, CutClip } from '../../lib/types'
import { EdgesPanel } from '../panels/EdgesPanel'
import { Button, Dots, ProgressBar, Section, Segmented, Slider, Toggle, cx } from '../ui/controls'
import { ModelInstall } from '../ui/ModelInstall'

const COLORS = ['#ff4d6d', '#4cc9f0', '#ffd60a', '#3ddc97', '#c77dff', '#f77f00']

function statusText(s: Subject, rt: SubjectRuntime) {
  if (rt.phase === 'queued') return 'в очереди'
  if (rt.phase === 'tracking') return `отслеживание ${rt.done}/${rt.total || '…'}`
  if (rt.phase === 'refining') return `${s.kind === 'auto' ? 'анализ' : 'края'} ${rt.done}/${rt.total || '…'}`
  if (rt.phase === 'error') return 'ошибка'
  if (s.kind === 'tracked' && s.anchor < 0) return 'кликни по объекту'
  if (rt.dirtyFwd !== null || rt.dirtyBwd !== null) return 'нужно обновить'
  const layer = s.kind === 'auto' || s.detail ? 'fine' : 'coarse'
  if (masks.count(s.id, layer) >= s.end - s.start + 1) return 'готово'
  return ''
}

/** Правая колонка окна «Вырезать объект». */
export function CutPanel({ clip }: { clip: CutClip }) {
  const allSubjects = useEditor((s) => s.subjects)
  const runtime = useEditor((s) => s.runtime)
  const selectedId = useEditor((s) => s.cut.subjectId)
  const updateClip = useEditor((s) => s.updateClip)
  useEditor((s) => s.maskVersion)
  const tracker = useEditor((s) => s.tracker)
  const matting = useEditor((s) => s.matting)
  const subjects = allSubjects.filter((s) => s.clipId === clip.id)
  const selected = subjects.find((s) => s.id === selectedId) ?? null

  return (
    <>
      <Section title="Что вырезаем" icon={<MousePointerClick size={14} />}>
        <ModelInstall packs={['sam2.1-select', 'cut-objects', 'cut-refine', TRACKERS[tracker].pack, MODELS[matting].pack]} />
        {subjects.length === 0 ? (
          <div className="space-y-2 rounded-xl border border-dashed border-line-strong p-3 text-[12px] text-muted">
            <p>
              Нажми «Объект» и кликни по человеку, предмету или животному на кадре. Можно несколько объектов — например, ещё и
              человека на заднем плане.
            </p>
            <Button variant="primary" className="w-full" onClick={() => newCutObject(clip.id, 'tracked')}>
              <MousePointerClick size={14} /> Объект
            </Button>
            <Button className="w-full" title="Лучше всего — человек на переднем плане" onClick={() => newCutObject(clip.id, 'auto')}>
              <Wand2 size={14} /> Главный объект
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              {subjects.map((s) => {
                const rt = runtime[s.id] ?? IDLE_RUNTIME
                const busy = rt.phase === 'tracking' || rt.phase === 'refining' || rt.phase === 'queued'
                const text = statusText(s, rt)
                return (
                  <div
                    key={s.id}
                    data-cut-object={s.id}
                    onPointerEnter={() => showCutMarks(s.id)}
                    onPointerLeave={() => showCutMarks(null)}
                    onClick={() => useEditor.getState().setCut({ subjectId: s.id, editing: s.kind === 'tracked', tool: 'add' })}
                    className={cx(
                      'group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 ring-1 transition-colors',
                      selectedId === s.id ? 'bg-accent-soft ring-accent/50' : 'bg-raised ring-line hover:ring-line-strong',
                    )}
                  >
                    <span className="h-3 w-3 shrink-0 rounded-full ring-2 ring-black/30" style={{ background: s.color }} />
                    <span className={cx('flex-1 truncate', !s.enabled && 'text-dim line-through')}>{s.name}</span>
                    {busy && <Loader2 size={12} className="animate-spin text-muted" />}
                    {text && (
                      <span
                        className={cx(
                          'text-[10.5px]',
                          rt.phase === 'error' ? 'text-accent' : text === 'нужно обновить' ? 'text-warn' : text === 'готово' ? 'text-ok' : 'text-dim',
                        )}
                      >
                        {text}
                      </span>
                    )}
                    <button
                      type="button"
                      title={s.enabled ? 'Не вырезать этот объект' : 'Вырезать этот объект'}
                      className="text-dim hover:text-fg"
                      onClick={(e) => {
                        e.stopPropagation()
                        updateSubject(s.id, { enabled: !s.enabled })
                      }}
                    >
                      {s.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                    <button
                      type="button"
                      title="Удалить объект"
                      className="text-dim opacity-0 group-hover:opacity-100 hover:text-accent"
                      onClick={(e) => {
                        e.stopPropagation()
                        deleteCutObject(s.id)
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )
              })}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Button className="!py-1.5 !text-[11.5px]" onClick={() => newCutObject(clip.id, 'tracked')} title="Ещё один объект — например, второй человек на заднем плане">
                <Plus size={13} /> Объект
              </Button>
              <Button className="!py-1.5 !text-[11.5px]" onClick={() => newCutObject(clip.id, 'auto')} title="Лучше всего — человек на переднем плане">
                <Wand2 size={13} /> Авто
              </Button>
            </div>
          </>
        )}
        {selected && <SubjectEditor key={selected.id} s={selected} still={clip.kind === 'image'} />}
      </Section>
      {clip.cutout && <EdgesPanel matte={clip.cutout.matte} onChange={(matte) => updateClip(clip.id, { cutout: { ...clip.cutout!, matte } })} />}
      <div className="p-4">
        <ModelSettings />
      </div>
    </>
  )
}

function SubjectEditor({ s, still }: { s: Subject; still: boolean }) {
  const rt = useEditor((x) => x.runtime[s.id] ?? IDLE_RUNTIME)
  const tool = useEditor((x) => x.cut.tool)
  useEditor((x) => x.cut.srcTime)
  const lastPredict = useEditor((x) => x.lastPredict)
  const loadState = useEditor((x) => x.modelLoad.tracker)
  const frame = cutPlayer.frame()
  const kf = s.keyframes.find((k) => k.frame === frame)
  const busy = rt.phase === 'tracking' || rt.phase === 'refining' || rt.phase === 'queued'
  const dirty = rt.dirtyFwd !== null || rt.dirtyBwd !== null
  const coarse = masks.count(s.id, 'coarse')
  const span = s.end - s.start + 1
  const setCut = useEditor.getState().setCut
  const selection = useCutSelect()

  const tools: { value: PromptTool; label: ReactNode; title: string }[] = [
    { value: 'add', label: <><MousePointerClick size={12} /> Выбор</>, title: 'Выбрать кликом или обвести мышью (V)' },
    { value: 'pen', label: <><PenTool size={12} /> Перо</>, title: 'Обвести по точкам (P). Enter — замкнуть, Esc — отменить' },
    { value: 'brush', label: <><Brush size={12} /> Кисть</>, title: 'Провести по объекту или поправить маску (B). ⌥ — убрать' },
  ]

  return (
    <div className="space-y-3 rounded-xl bg-raised/60 p-3 ring-1 ring-line">
      <div className="flex items-center gap-2">
        <input
          value={s.name}
          onChange={(e) => updateSubject(s.id, { name: e.target.value })}
          className="min-w-0 flex-1 rounded-md bg-bg px-2 py-1 text-[13px] font-semibold ring-1 ring-line outline-none focus:ring-accent/60"
        />
        <div className="flex gap-1">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateSubject(s.id, { color: c })}
              className="h-4 w-4 rounded-full ring-1 ring-white/20"
              style={{ background: c, outline: s.color === c ? '2px solid #fff' : undefined, outlineOffset: 1 }}
            />
          ))}
        </div>
      </div>

      {s.kind === 'tracked' ? (
        <>
            <div className="space-y-2">
              <Segmented size="sm" value={tool} onChange={(t) => setCut({ tool: t, editing: true })} options={tools} />
              <p className="text-[11px] leading-snug text-dim">
                {tool === 'pen' ? 'Ставь точки вокруг объекта. Клик по первой, двойной клик или Enter — выделить. Esc — отменить.' : tool === 'brush' ? selection.brushMode === 'object' ? 'Проведи по предмету — выделится целиком. ⇧ — добавить, ⌥ — убрать.' : 'Закрась нужное. ⌥ — стереть, [ и ] — размер.' : 'Кликни или обведи объект. ⇧ — добавить, ⌥ — убрать. Колёсико — крупнее или мельче.'}
              </p>
              {tool === 'brush' && <>
                <div data-cut-brush-mode><Segmented size="sm" value={selection.brushMode} onChange={brushMode => useCutSelect.setState({ brushMode })} options={[{ value: 'object', label: 'Объект', title: 'Выделить предмет целиком по мазку' }, { value: 'exact', label: 'Точно', title: 'Точная правка под кистью' }]} /></div>
                <Slider label="Размер кисти" value={selection.brushSize} min={1} max={600} defaultValue={40} format={v => `${Math.round(v)} px`} onChange={brushSize => useCutSelect.setState({ brushSize })} hint="[ и ] — изменить размер; ⌥ — стереть" />
                {selection.brushMode === 'exact' && <Slider label="Мягкость" value={selection.softness} min={0} max={1} defaultValue={0} format={v => `${Math.round(v * 100)}%`} onChange={softness => useCutSelect.setState({ softness })} />}
              </>}
              {selection.error && <p data-cut-error className="text-[11px] text-accent">{selection.error}</p>}
              {loadState && !loadState.ready && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-muted">
                    <span>Загрузка {loadState.name}</span>
                    <span className="tabular-nums">
                      {(loadState.loaded / 1e6).toFixed(0)} / {(loadState.total / 1e6).toFixed(0)} МБ
                    </span>
                  </div>
                  <ProgressBar value={loadState.total ? loadState.loaded / loadState.total : 0} indeterminate />
                </div>
              )}
              <div className="flex items-center gap-1.5 text-[11.5px]">
                <span className="text-muted">
                  Этот кадр:{' '}
                  {kf ? <b className="text-fg">{frame === s.anchor ? 'опорный' : 'с правкой'}</b> : coarse ? 'из отслеживания' : 'без подсказок'}
                </span>
                {lastPredict && lastPredict.subjectId === s.id && lastPredict.frame === frame && kf && (
                  <span className="ml-auto tabular-nums text-dim" title="Насколько сеть уверена в маске">
                    {Math.round(lastPredict.iou * 100)}%
                  </span>
                )}
              </div>
              {kf && (
                <div className="flex gap-1.5">
                  <Button className="flex-1 !py-1.5 !text-[11.5px]" onClick={() => undoCut()} title="⌘Z">
                    <Undo2 size={12} /> Отменить
                  </Button>
                  <Button className="flex-1 !py-1.5 !text-[11.5px]" onClick={() => clearCutFrame(s.id, frame)}>
                    <Trash2 size={12} /> Очистить кадр
                  </Button>
                </div>
              )}
            </div>

          {busy ? (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11.5px] text-muted">
                <span>{rt.phase === 'refining' ? 'Уточнение краёв' : rt.phase === 'queued' ? 'В очереди…' : 'Отслеживание'}</span>
                <span className="tabular-nums">
                  {rt.done} / {rt.total || '…'}
                </span>
              </div>
              <ProgressBar value={rt.total ? rt.done / rt.total : 0} indeterminate />
              <Button variant="danger" className="w-full !py-1.5" onClick={() => stopSubject(s.id)}>
                <Square size={12} fill="currentColor" /> Стоп
              </Button>
            </div>
          ) : !still && (
            <Button
              variant="primary"
              className="w-full"
              disabled={s.anchor < 0 || (!dirty && coarse >= span && (!s.detail || masks.count(s.id, 'fine') >= span))}
              onClick={() => trackSubject(s.id)}
              title="Enter"
            >
              <Play size={13} fill="currentColor" />
              {s.anchor < 0
                ? 'Сначала кликни по объекту'
                : coarse < span
                  ? 'Прогнать по всему слою'
                  : dirty
                    ? 'Обновить после правок'
                    : s.detail && masks.count(s.id, 'fine') < span
                      ? 'Уточнить края'
                      : 'Всё посчитано'}
            </Button>
          )}
          {rt.phase === 'error' && rt.error && <p className="rounded-lg bg-accent-soft p-2 text-[11.5px] text-accent">{rt.error}</p>}
          {!still && <p className="text-[10.5px] leading-snug text-dim">
            Ошибка на каком-то кадре — встань на него и добавь точку: пересчитается только часть дальше.
          </p>}

          <div className="space-y-2 border-t border-line pt-3">
            <Toggle
              checked={s.detail}
              onChange={(detail) => updateSubject(s.id, { detail })}
              label="Детали краёв (волосы)"
              hint={`${still ? 'При применении' : 'После отслеживания'} сеть ${MODELS[useEditor.getState().matting].name} уточняет контур. ~1 с на кадр.`}
            />
            {s.detail && (
              <Slider
                label="Зона уточнения"
                value={s.edge}
                min={0}
                max={1}
                format={(v) => `${Math.round(v * 100)}%`}
                defaultValue={0.5}
                onChange={(edge) => updateSubject(s.id, { edge })}
                hint="Насколько далеко от контура можно добавлять волосы и убирать фон."
              />
            )}
          </div>
        </>
      ) : (
        <>
          <p className="text-[11.5px] leading-snug text-muted">
            Сеть {MODELS[useEditor.getState().matting].name} сама находит главный объект кадра. Если вырезается не то или не всё —
            добавь «Объект» с кликами.
          </p>
          {busy ? (
            <div className="space-y-1.5">
              <ProgressBar value={rt.total ? rt.done / rt.total : 0} indeterminate />
              <Button variant="danger" className="w-full !py-1.5" onClick={() => stopSubject(s.id)}>
                <Square size={12} fill="currentColor" /> Стоп
              </Button>
            </div>
          ) : (
            masks.count(s.id, 'fine') < span && (
              <Button variant="primary" className="w-full" onClick={() => trackSubject(s.id)}>
                <Play size={13} fill="currentColor" /> Досчитать
              </Button>
            )
          )}
        </>
      )}

      <div className="flex gap-1.5">
        {s.kind === 'tracked' && s.detail && coarse > 0 && !busy && (
          <Button className="flex-1 !py-1.5 !text-[11px]" onClick={() => refineSubject(s.id, true)} title="Заново уточнить края (например, после смены сети)">
            <Check size={12} /> Края заново
          </Button>
        )}
        <Button className="flex-1 !py-1.5 !text-[11px]" disabled={busy || (s.kind === 'tracked' && s.anchor < 0)} onClick={() => recomputeSubject(s.id)}>
          <RotateCcw size={12} /> Пересчитать всё
        </Button>
        <Button variant="danger" className="!py-1.5 !text-[11px]" onClick={() => deleteCutObject(s.id)}>
          <Trash2 size={12} />
        </Button>
      </div>
    </div>
  )
}

function ModelSettings() {
  const [open, setOpen] = useState(false)
  const tracker = useEditor((s) => s.tracker)
  const matting = useEditor((s) => s.matting)
  const load = useEditor((s) => s.modelLoad)
  const files = useModelFiles()
  const size = (pack: ModelPack) =>
    files[pack] && files[pack].state !== 'ok' ? <span className="whitespace-nowrap text-warn">не установлена</span> : `${packMB(pack)} МБ`
  return (
    <div className="rounded-xl ring-1 ring-line">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[11.5px] text-muted hover:text-fg"
      >
        <Settings2 size={13} />
        <span className="flex-1">
          Нейросети: <span className="text-fg/90">{TRACKERS[tracker].name}</span> · <span className="text-fg/90">{MODELS[matting].name}</span>
        </span>
        {load.matting?.device === 'wasm' && <Cpu size={13} className="text-warn" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-dim">Ведение по видео (SAM 2.1)</div>
            {TRACKER_ORDER.map((id) => {
              const t = TRACKERS[id]
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTracker(id)}
                  className={cx(
                    'w-full rounded-lg p-2.5 text-left ring-1 transition-colors',
                    tracker === id ? 'bg-accent-soft ring-accent/60' : 'bg-raised ring-line hover:ring-line-strong',
                  )}
                >
                  <div className="flex items-center gap-2 text-[12px]">
                    <b>{t.name}</b>
                    <span className="text-dim">{t.model}</span>
                    <span className="ml-auto text-[10.5px] text-dim">{size(t.pack)}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted">{t.tagline}</p>
                </button>
              )
            })}
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-dim">Края и «главный объект»</div>
            {MODEL_ORDER.map((id: ModelId) => {
              const m = MODELS[id]
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMatting(id)}
                  className={cx(
                    'w-full rounded-lg p-2.5 text-left ring-1 transition-colors',
                    matting === id ? 'bg-accent-soft ring-accent/60' : 'bg-raised ring-line hover:ring-line-strong',
                  )}
                >
                  <div className="flex items-center gap-2 text-[12px]">
                    <b>{m.name}</b>
                    <span className="ml-auto flex items-center gap-3 text-[10.5px] text-dim">
                      <span className="flex items-center gap-1">
                        качество <Dots value={m.quality} />
                      </span>
                      {size(m.pack)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted">{m.tagline}</p>
                </button>
              )
            })}
            <p className="text-[10.5px] text-dim">Смена сети не пересчитывает готовое — нажми «Края заново» у объекта.</p>
          </div>
        </div>
      )}
    </div>
  )
}
