/// Шрифты библиотеки: раскладка файлов по семействам, каталог и скачивание Google Fonts.
// Общее для `scripts/fonts.mjs` и сервера (`fonts-plugin.ts`). Только стираемый TypeScript: его импортирует Node без сборки.
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { familyOf, guessStyle, type FontInfo, type FontStyle } from '../src/lib/fontFile.ts'
import type { GoogleFont, LibFace, LibFamily } from '../src/lib/fontTypes.ts'

export { familyOf }

export const slug = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || createHash('sha1').update(s).digest('hex').slice(0, 10)

export interface Parsed { file: string; size: number; info: FontInfo }
export interface Planned extends Parsed { family: string; weight: number; range?: [number, number] }

/**
 * Файлы → семейства. Дубли и лишнее уходят в отказ с причиной, ничего не теряется.
 * Совпали два начертания — насыщенность берётся из названия (Thin/ExtraLight у части шрифтов записаны одним числом).
 */
export function planFamilies(parsed: Parsed[], googleStyle: (family: string) => FontStyle | undefined) {
  const rejected: { file: string; reason: string }[] = []
  type Item = Planned & { nameWeight?: number }
  const groups = new Map<string, Item[]>()
  const add = (p: Item) => {
    const key = p.family.toLowerCase()
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push({ ...p, family: groups.get(key)![0]?.family ?? p.family })
  }
  for (const p of parsed) {
    if (!p.info.latin && !p.info.cyr) { rejected.push({ file: p.file, reason: 'нет ни латиницы, ни кириллицы' }); continue }
    add({ ...p, ...familyOf(p.info), weight: p.info.weight, range: p.info.range })
  }
  // Лучший из дублей: с кириллицей, затем больший файл
  const better = (a: Parsed, b: Parsed) => Number(b.info.cyr) - Number(a.info.cyr) || b.size - a.size
  const plain = (sub: string) => sub.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter((w) => w && !/^(italics?|oblique|obl|kursiv)$/i.test(w)).join(' ') || 'Regular'
  const families: { family: string; style: FontStyle; cyr: boolean; faces: Planned[] }[] = []
  const done = new Set<string>()
  // Начертание, которое не делит насыщенность ни по числу, ни по названию, уходит в своё семейство («Nexa Heavy»), и его группа разбирается заново
  for (let pass = 0; pass < 4; pass++) for (const [gk, list] of [...groups]) {
    if (done.has(gk)) continue
    done.add(gk)
    const keep: Planned[] = []
    for (const italic of [false, true]) {
      const same = list.filter((p) => p.info.italic === italic)
      const variable = same.filter((p) => p.range).sort(better)
      if (variable.length) {
        keep.push(variable[0])
        for (const p of [...variable.slice(1), ...same.filter((p) => !p.range)]) rejected.push({ file: p.file, reason: `есть вариативный ${variable[0].file}` })
        continue
      }
      const byWeight = new Map<number, Item[]>()
      const put = (p: Item, w: number) => { p.weight = w; byWeight.set(w, [...(byWeight.get(w) ?? []), p]) }
      for (const p of same) put(p, p.weight)
      // Некруглая насыщенность (Thin = 250 у старых Montserrat) — названная, если она свободна
      for (const [w, list] of [...byWeight]) {
        const n = list[0].nameWeight
        if (w % 100 && list.length === 1 && n !== undefined && !byWeight.has(n)) { byWeight.delete(w); put(list[0], n) }
      }
      // Совпали числом — каждый переезжает на насыщенность из своего названия
      for (const [w, list] of [...byWeight]) {
        if (list.length < 2) continue
        const go = list.filter((p) => p.nameWeight !== undefined && p.nameWeight !== w)
        if (!go.length) continue
        const stay = list.filter((p) => !go.includes(p))
        if (stay.length) byWeight.set(w, stay)
        else byWeight.delete(w)
        for (const p of go) put(p, p.nameWeight!)
      }
      for (const dup of byWeight.values()) {
        dup.sort(better)
        keep.push(dup[0])
        for (const p of dup.slice(1)) {
          if (plain(p.info.sub).toLowerCase() === plain(dup[0].info.sub).toLowerCase() || pass === 3) rejected.push({ file: p.file, reason: `дубль начертания ${dup[0].file}` })
          else add({ ...p, family: `${p.family} ${plain(p.info.sub)}` })
        }
      }
    }
    if (!keep.length) continue
    const first = keep[0]
    families.push({
      family: first.family,
      style: googleStyle(first.info.family) ?? guessStyle({ family: first.family, mono: first.info.mono, panose: first.info.panose }),
      cyr: keep.some((p) => p.info.cyr),
      faces: keep.sort((a, b) => Number(a.info.italic) - Number(b.info.italic) || a.weight - b.weight),
    })
  }
  return { families, rejected }
}

export const faceOf = (p: Planned, file: string): LibFace => ({ file, weight: p.range ?? p.weight, ...(p.info.italic ? { italic: true } : {}) })

// ---------------- Google Fonts ----------------

const CATEGORY: Record<string, FontStyle> = { 'Sans Serif': 'sans', Serif: 'serif', Display: 'display', Handwriting: 'hand', Monospace: 'mono' }

/** Каталог Google Fonts, сжатый до нужного списку: семейство, категория, начертания, кириллица, популярность */
export async function fetchGoogleCatalog(): Promise<GoogleFont[]> {
  const text = await (await fetch('https://fonts.google.com/metadata/fonts')).text()
  const data = JSON.parse(text.slice(text.indexOf('{'))) as { familyMetadataList: { family: string; category: string; subsets: string[]; fonts: Record<string, unknown>; popularity: number }[] }
  return data.familyMetadataList
    .filter((f) => f.subsets.includes('latin') || f.subsets.includes('cyrillic'))
    .map((f) => {
      const keys = Object.keys(f.fonts)
      return {
        family: f.family,
        style: CATEGORY[f.category] ?? 'display',
        weights: [...new Set(keys.map((k) => parseInt(k)).filter((w) => w >= 100 && w <= 1000))].sort((a, b) => a - b),
        ...(keys.some((k) => k.endsWith('i')) ? { italic: true } : {}),
        ...(f.subsets.includes('cyrillic') ? { cyr: true } : {}),
        pop: f.popularity,
      }
    })
    .sort((a, b) => a.pop - b.pop)
}

/**
 * Файлы семейства — тот же список, что у кнопки «Download family» на fonts.google.com, сами файлы с fonts.gstatic.com.
 * Адрес css2 (fonts.googleapis.com) нужен не везде доступен, эти два — те же, что открывает сайт.
 * Вариативный шрифт лежит в корне списка, статические копии — в static/: берём корень.
 */
type Manifest = { fonts: { filename: string; url: string }[]; license?: { filename: string; contents: string } }
const manifests = new Map<string, Promise<Manifest>>()
export function googleFiles(family: string) {
  if (!manifests.has(family)) manifests.set(family, (async () => {
    const res = await fetch(`https://fonts.google.com/download/list?family=${encodeURIComponent(family)}`)
    if (!res.ok) throw new Error(`Google Fonts не отдал «${family}»: ${res.status}`)
    const text = await res.text()
    const { manifest } = JSON.parse(text.slice(text.indexOf('{'))) as { manifest: { files: { filename: string; contents: string }[]; fileRefs: { filename: string; url: string }[] } }
    const fonts = manifest.fileRefs.filter((r) => /\.(ttf|otf)$/i.test(r.filename) && !r.filename.startsWith('static/'))
    if (!fonts.length) throw new Error(`У «${family}» нет файлов шрифта`)
    return { fonts, license: manifest.files.find((f) => /^(OFL|LICENSE)/i.test(f.filename)) }
  })().catch((e) => { manifests.delete(family); throw e }))
  return manifests.get(family)!
}

/** Файл для образца в списке: прямой, обычный (не курсив) */
export async function googlePreviewUrl(family: string) {
  const { fonts: files } = await googleFiles(family)
  return (files.find((f) => !/italic/i.test(f.filename) && /regular|variable/i.test(f.filename)) ?? files.find((f) => !/italic/i.test(f.filename)) ?? files[0]).url
}

/** Скачивает семейство Google в `dir/<slug>/` и возвращает начертания с путями от `dir` */
export async function downloadGoogle(family: string, dir: string, parse: (b: Uint8Array) => FontInfo): Promise<{ faces: LibFace[]; cyr: boolean }> {
  const { fonts: files, license } = await googleFiles(family)
  const folder = slug(family)
  await mkdir(join(dir, folder), { recursive: true })
  if (license) await writeFile(join(dir, folder, license.filename), license.contents)
  const faces: LibFace[] = []
  let cyr = false
  for (const f of files) {
    const r = await fetch(f.url)
    if (!r.ok) throw new Error(`Не скачался файл «${family}»: ${r.status}`)
    const bytes = new Uint8Array(await r.arrayBuffer()), info = parse(bytes)
    const file = `${folder}/${slug(f.filename.replace(/\.\w+$/, ''))}${f.filename.match(/\.\w+$/)![0].toLowerCase()}`
    await writeFile(join(dir, file), bytes)
    cyr ||= info.cyr
    faces.push({ file, weight: info.range ?? info.weight, ...(info.italic ? { italic: true } : {}) })
  }
  return { faces, cyr }
}

export const sortFamilies = (list: LibFamily[]) => list.sort((a, b) => a.family.localeCompare(b.family, 'ru', { sensitivity: 'base' }))
