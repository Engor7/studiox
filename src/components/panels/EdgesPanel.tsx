import { Sparkles } from 'lucide-react'
import { DEFAULT_MATTE, type MatteSettings } from '../../lib/types'
import { Section, Slider, Toggle, cx } from '../ui/controls'

const PRESETS: { name: string; hint: string; values: Partial<MatteSettings> }[] = [
  {
    name: 'Баланс',
    hint: 'Хорошо для большинства роликов',
    values: DEFAULT_MATTE,
  },
  {
    name: 'Волосы',
    hint: 'Максимум деталей на волосах и мелких элементах',
    values: { refine: true, refineRadius: 4, refineDetail: 0.8, refineAmount: 1, black: 0.02, white: 0.98, choke: 0, feather: 0.3, decontaminate: 1, temporal: 0.45 },
  },
  {
    name: 'Чистый контур',
    hint: 'Плотная маска без полупрозрачного мусора',
    values: { refine: true, refineRadius: 6, refineDetail: 0.4, refineAmount: 0.7, black: 0.12, white: 0.85, choke: -1, feather: 1, decontaminate: 0.8, temporal: 0.6 },
  },
  {
    name: 'Мягкий',
    hint: 'Растушёванный край для стилизованных роликов',
    values: { refine: true, refineRadius: 8, refineDetail: 0.3, refineAmount: 0.6, black: 0.05, white: 0.95, choke: -2, feather: 4, decontaminate: 0.9, temporal: 0.7 },
  },
]

const px = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} px`
const pct = (v: number) => `${Math.round(v * 100)}%`

/** Настройки краёв выреза (свои у каждого видеослоя). */
export function EdgesPanel({ matte: m, onChange }: { matte: MatteSettings; onChange: (m: MatteSettings) => void }) {
  const set = (p: Partial<MatteSettings>) => onChange({ ...m, ...p })
  const activePreset = PRESETS.find((p) =>
    Object.entries(p.values).every(([k, v]) => m[k as keyof MatteSettings] === v),
  )?.name

  return (
    <Section title="Края маски" icon={<Sparkles size={14} />} defaultOpen={false}>
      <div className="grid grid-cols-2 gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            title={p.hint}
            onClick={() => set({ ...DEFAULT_MATTE, ...p.values })}
            className={cx(
              'rounded-lg px-2 py-1.5 text-[12px] font-medium ring-1 transition-colors',
              activePreset === p.name ? 'bg-accent-soft text-fg ring-accent/60' : 'bg-raised text-muted ring-line hover:text-fg',
            )}
          >
            {p.name}
          </button>
        ))}
      </div>

      <Slider
        label="Стабильность во времени"
        value={m.temporal}
        min={0}
        max={1}
        format={pct}
        defaultValue={DEFAULT_MATTE.temporal}
        onChange={(temporal) => set({ temporal })}
        hint="Убирает мерцание краёв между кадрами, не размазывая быстрые движения"
      />

      <div className="space-y-3 rounded-xl bg-raised/60 p-3 ring-1 ring-line">
        <Toggle
          checked={m.refine}
          onChange={(refine) => set({ refine })}
          label="Уточнение по кадру"
          hint="Края маски подтягиваются к реальным контурам в полном разрешении"
        />
        <Slider
          label="Сила"
          value={m.refineAmount}
          min={0}
          max={1}
          format={pct}
          disabled={!m.refine}
          defaultValue={DEFAULT_MATTE.refineAmount}
          onChange={(refineAmount) => set({ refineAmount })}
        />
        <Slider
          label="Детализация"
          value={m.refineDetail}
          min={0}
          max={1}
          format={pct}
          disabled={!m.refine}
          defaultValue={DEFAULT_MATTE.refineDetail}
          onChange={(refineDetail) => set({ refineDetail })}
          hint="Выше — точнее волосы, но может цеплять похожий по цвету фон"
        />
        <Slider
          label="Радиус"
          value={m.refineRadius}
          min={1}
          max={16}
          step={1}
          format={(v) => `${v} px`}
          disabled={!m.refine}
          defaultValue={DEFAULT_MATTE.refineRadius}
          onChange={(refineRadius) => set({ refineRadius })}
        />
      </div>

      <Slider
        label="Убрать полупрозрачный мусор"
        value={m.black}
        min={0}
        max={0.6}
        format={pct}
        defaultValue={DEFAULT_MATTE.black}
        onChange={(black) => set({ black: Math.min(black, m.white - 0.05) })}
        hint="Всё, что прозрачнее порога, становится полностью прозрачным"
      />
      <Slider
        label="Плотность объекта"
        value={1 - m.white}
        min={0}
        max={0.6}
        format={pct}
        defaultValue={1 - DEFAULT_MATTE.white}
        onChange={(v) => set({ white: Math.max(1 - v, m.black + 0.05) })}
        hint="Делает «дырявые» места внутри объекта непрозрачными"
      />
      <Slider
        label="Поджать / расширить край"
        value={m.choke}
        min={-15}
        max={15}
        step={0.5}
        format={px}
        defaultValue={DEFAULT_MATTE.choke}
        onChange={(choke) => set({ choke })}
        hint="Минус — срезать кромку старого фона, плюс — нарастить"
      />
      <Slider
        label="Растушёвка"
        value={m.feather}
        min={0}
        max={20}
        step={0.1}
        format={(v) => `${v.toFixed(1)} px`}
        defaultValue={DEFAULT_MATTE.feather}
        onChange={(feather) => set({ feather })}
      />
      <Slider
        label="Очистка цвета краёв"
        value={m.decontaminate}
        min={0}
        max={1}
        format={pct}
        defaultValue={DEFAULT_MATTE.decontaminate}
        onChange={(decontaminate) => set({ decontaminate })}
        hint="Убирает ореол старого фона в волосах и на полупрозрачных краях"
      />
    </Section>
  )
}
