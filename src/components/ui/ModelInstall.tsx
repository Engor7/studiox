/// Строка «Модель не установлена · 219 МБ» с установкой на месте — там, где модель нужна.
/// Модели лежат в `public/models/`; после установки работают без интернета.
import { AlertTriangle, Download } from 'lucide-react'
import { MODEL_PACKS, packMB, type ModelPack } from '../../lib/modelFiles'
import { installModel, useModelFiles, type PackStatus } from '../../lib/modelStore'
import { Button, ProgressBar } from './controls'

export function ModelInstall({ packs }: { packs: ModelPack[] }) {
  const status = useModelFiles()
  const need = packs.filter((p, i) => packs.indexOf(p) === i && status[p] && status[p].state !== 'ok')
  if (!need.length) return null
  return (
    <div className="space-y-2">
      {need.map((p) => (
        <Row key={p} pack={p} s={status[p]!} />
      ))}
    </div>
  )
}

function Row({ pack, s }: { pack: ModelPack; s: PackStatus }) {
  const def = MODEL_PACKS[pack]
  const mb = (b: number) => Math.round(b / 1e6)
  return (
    <div data-model-install={pack} data-state={s.state} className="flex gap-2.5 rounded-xl bg-raised/60 p-3 ring-1 ring-line">
      <AlertTriangle size={14} className="mt-px shrink-0 text-warn" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-[12px] font-semibold">
          {s.state === 'corrupt' ? 'Файл модели повреждён' : s.state === 'installing' ? 'Установка модели' : 'Модель не установлена'}
          <span className="font-normal text-dim"> · {packMB(pack)} МБ</span>
        </div>
        <p className="text-[11px] leading-snug text-muted">
          {def.name} — {def.purpose}
        </p>
        {s.state === 'installing' ? (
          <div className="flex items-center gap-2 pt-1.5">
            <div className="flex-1">
              <ProgressBar value={s.total ? s.loaded / s.total : 0} indeterminate />
            </div>
            <span className="text-[10.5px] tabular-nums text-dim">
              {mb(s.loaded)} / {mb(s.total) || packMB(pack)} МБ
            </span>
          </div>
        ) : (
          <div className="pt-1.5">
            <Button className="!py-1.5 !text-[11.5px]" onClick={() => void installModel(pack)}>
              <Download size={12} /> {s.state === 'corrupt' ? 'Переустановить' : 'Установить'}
            </Button>
          </div>
        )}
        {s.error && <p className="text-[11px] leading-snug text-accent">{s.error}</p>}
      </div>
    </div>
  )
}
