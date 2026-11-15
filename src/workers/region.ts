/// SAM на уже закодированном кадре: пространственный поиск, отбор целых масок и NMS.
import { regionGeometry, REGION_SIDE, type CutRegion } from '../lib/cutRegion'
import { objectVariant } from '../lib/cutRefine'
import type { PromptBox, PromptPoint } from '../lib/types'
import type { SelectModel } from './select'
type Variant = { logits: Float32Array; score: number; area: number }
type Candidate = Variant & { point: PromptPoint; alternatives: Variant[] }

export async function decodeRegion(model: SelectModel, region: CutRegion, width: number, height: number) {
  const { inside, area, box, seeds, outside } = regionGeometry(region, width, height), S = REGION_SIDE
  const candidates: Candidate[] = []
  const collect = (variants: { logits: Float32Array; score: number }[], point: PromptPoint, search?: PromptBox) => {
    const valid = variants.flatMap(m => {
      let count = 0, contained = 0, corners = 0
      for (let i = 0; i < m.logits.length; i++) if (m.logits[i] > 0) { count++; contained += search ? +((i % S + .5) / S >= search.x0 && (i % S + .5) / S <= search.x1 && (Math.floor(i / S) + .5) / S >= search.y0 && (Math.floor(i / S) + .5) / S <= search.y1) : inside[i] }
      for (const i of [0, S - 1, S * (S - 1), S * S - 1]) corners += +(m.logits[i] > 0)
      if (m.score < .5 || !count) return []
      if (region.kind === 'loop' ? count < area * .01 || contained / count < .85 : corners >= 3 || m.logits[Math.min(S - 1, Math.floor(point.y * S)) * S + Math.min(S - 1, Math.floor(point.x * S))] <= 0) return []
      // Маленький неуверенный фрагмент пола может целиком поместиться в большой обводке.
      // Порог геометрии сам по себе не делает такой фрагмент предметом.
      if (region.kind === 'loop' && count < area * .1 && m.score < .9) return []
      if (search && (contained / count < .85 || count < (search.x1 - search.x0) * (search.y1 - search.y0) * S * S * .01)) return []
      return [{ ...m, area: count, point }]
    }).sort((a, b) => a.area - b.area)
    // Фон под соединяющим мазком тоже даёт высокий score. У предмета должны
    // согласоваться хотя бы два варианта SAM; один уверенный token стены
    // не получает права подавлять соседние подсказки и расширять поиск.
    const supported = region.kind === 'stroke' ? valid.filter(m => valid.some(other => {
      if (m === other) return false
      let overlap = 0
      for (let i = 0; i < S * S; i++) overlap += +(m.logits[i] > 0 && other.logits[i] > 0)
      return overlap / (m.area + other.area - overlap) > .8
    })) : valid
    const best = supported[objectVariant(supported)]
    if (best) candidates.push({ ...best, alternatives: supported })
  }
  // Сначала ищем независимые предметы в пространственных предложениях C1.
  // Промежуток мазка между двумя предложениями не становится третьим объектом.
  // Если детектор не знает ни одной вещи, остаётся свободный поиск SAM.
  const grounded = region.kind === 'stroke' ? seeds.flatMap(point => {
    const box = model.objectBox(point)
    return box ? [{ point, box }] : []
  }) : []
  const prompts = grounded.length ? grounded : seeds.map(point => ({ point, box: undefined }))
  for (const { point, box: search } of prompts) {
    // Соседние точки мазка на уже найденном предмете используют ту же маску.
    if (region.kind === 'stroke' && candidates.some(m => m.logits[Math.min(S - 1, Math.floor(point.y * S)) * S + Math.min(S - 1, Math.floor(point.x * S))] > 0)) continue
    collect(await model.decode(point, null, [], search), point, search)
  }
  if (region.kind === 'stroke') {
    const searches: PromptBox[] = []
    for (const m of candidates) {
      let x0 = S, y0 = S, x1 = 0, y1 = 0
      for (let i = 0; i < S * S; i++) if (m.logits[i] > 0) { x0 = Math.min(x0, i % S); y0 = Math.min(y0, Math.floor(i / S)); x1 = Math.max(x1, i % S + 1); y1 = Math.max(y1, Math.floor(i / S) + 1) }
      const dx = (x1 - x0) * .15, dy = (y1 - y0) * .15
      searches.push({ x0: Math.max(0, (x0 - dx) / S), y0: Math.max(0, (y0 - dy) / S), x1: Math.min(1, (x1 + dx) / S), y1: Math.min(1, (y1 + dy) / S) })
    }
    // Мазок может пройти по голове: проверяем целый предмет, включая примыкающие детали вне мазка.
    for (const search of searches) for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
      const point: PromptPoint = { x: search.x0 + (x + .5) / 3 * (search.x1 - search.x0), y: search.y0 + (y + .5) / 5 * (search.y1 - search.y0), label: 1 }
      collect(await model.decode(point, null), point, search)
    }
  }
  if (region.kind === 'loop' && seeds.length) {
    const positives = [...candidates].sort((a, b) => b.area - a.area).slice(0, 3).map(m => m.point)
    collect(await model.decodePrompts([{ x: box.x0, y: box.y0, label: 2 }, { x: box.x1, y: box.y1, label: 3 }, ...positives, ...outside]), seeds[0])
  }
  const kept: Candidate[] = []
  // Почти равная оценка — целое важнее части. NMS сохраняет одну маску, а не раздувает край всеми дублями.
  candidates.sort((a, b) => b.score - a.score)
  while (candidates.length) {
    const top = candidates[0].score
    const similar = candidates.filter(m => m.score >= top - .02)
    const best = similar.reduce((a, b) => b.area > a.area ? b : a)
    candidates.splice(candidates.indexOf(best), 1)
    if (kept.some(k => {
      let overlap = 0
      for (let i = 0; i < S * S; i++) overlap += +(best.logits[i] > 0 && k.logits[i] > 0)
      return overlap / Math.min(best.area, k.area) > .8
    })) continue
    kept.push(best)
  }
  const logits = new Float32Array(S * S).fill(-32)
  for (const m of kept) for (let i = 0; i < logits.length; i++) logits[i] = Math.max(logits[i], m.logits[i])
  const score = kept.length ? Math.min(...kept.map(m => m.score)) : 0
  const versions = [-1, 0, 1].map(direction => {
    const data = direction ? new Float32Array(S * S).fill(-32) : logits
    if (direction) for (const m of kept) {
      const variant = direction < 0 ? m.alternatives[0] : m.alternatives.at(-1)!
      for (let i = 0; i < data.length; i++) data[i] = Math.max(data[i], variant.logits[i])
    }
    return { logits: data, score, area: data.reduce((n, v) => n + +(v > 0), 0), primary: direction === 0 }
  })
  return versions.sort((a, b) => a.area - b.area)
}
