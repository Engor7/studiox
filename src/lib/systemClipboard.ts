/// Буфер обмена компьютера: картинки и файлы из других программ. Свои клипы и ключи лежат отдельно — в cuts.ts и keys.ts.
import { useEditor } from '../store/editor'

/** Своя копия вытесняет из буфера прошлую картинку: ⌘V вставляет то, что скопировано последним. */
export const claimClipboard = (text: string) => void navigator.clipboard?.writeText(text || 'StudioX').catch(() => {})

/** Любую картинку без файла Chrome называет image.png: слою нужно имя, по которому его узнают. */
function named(f: File) {
  if (f.name !== 'image.png') return f
  const used = Object.values(useEditor.getState().assets).map((a) => Number(/^Вставка (\d+)\.png$/.exec(a.name)?.[1] ?? 0))
  return new File([f], `Вставка ${Math.max(0, ...used) + 1}.png`, { type: f.type })
}

export const clipboardFiles = (data: DataTransfer | null) => Array.from(data?.files ?? []).map(named)

/** Картинка из буфера без ⌘V. null — её там нет, ошибка — Chrome не дал прочитать. */
export async function clipboardImage() {
  for (const item of await navigator.clipboard.read()) {
    if (item.types.includes('image/png')) return named(new File([await item.getType('image/png')], 'image.png', { type: 'image/png' }))
  }
  return null
}
