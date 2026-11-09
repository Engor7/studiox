/// Пресеты экспорта: размер сохраняет формат, битрейт зависит от площади кадра и частоты.
import { CANVAS_MAX, evenSide, outputSize } from './project'
import type { Project } from './types'

export const EXPORT_PRESETS = [
  { id: 'studio', title: 'MP4 Студия', desc: 'Архив и дальнейшая работа', bpp: 0.50, max: 240, side: Infinity, audio: 320 },
  { id: 'social', title: 'Соцсети', desc: 'Reels, TikTok, Shorts', bpp: 0.27, max: 50, side: 1080, audio: 256 },
  { id: 'web', title: 'Веб', desc: 'Сайт и быстрая загрузка', bpp: 0.13, max: 16, side: 1080, audio: 192 },
  { id: 'low', title: 'Веб (низкое)', desc: 'Черновик и отправка в чат', bpp: 0.10, max: 5, side: 720, audio: 128 },
] as const

export type PresetId = typeof EXPORT_PRESETS[number]['id']
export type ExportSize = 'preset' | 'project' | '4k' | '2k' | '1080' | '720'
export type ExportCodec = 'avc' | 'hevc' | 'av1' | 'vp9'
export interface FrameSize { width: number; height: number }

export const CODECS: { id: ExportCodec; title: string; desc: string }[] = [
  { id: 'avc', title: 'H.264', desc: 'Открывается почти везде' },
  { id: 'hevc', title: 'H.265', desc: 'Лучше сжимает, но открывается не везде' },
  { id: 'av1', title: 'AV1', desc: 'Программное кодирование: медленно' },
  { id: 'vp9', title: 'VP9', desc: 'Программное кодирование: медленно' },
]
export const codecTitle = (codec: ExportCodec) => CODECS.find((c) => c.id === codec)!.title
export const presetOf = (id: PresetId) => EXPORT_PRESETS.find((p) => p.id === id)!

export function sizeOf(project: Project, choice: ExportSize, preset: PresetId = 'studio'): FrameSize {
  const original = outputSize(project)
  if (choice === 'project') return original
  const short = choice === 'preset' ? Math.min(Math.min(original.width, original.height), presetOf(preset).side)
    : { '4k': 2160, '2k': 1440, '1080': 1080, '720': 720 }[choice]
  const k = Math.min(short / Math.min(project.width, project.height), CANVAS_MAX / Math.max(project.width, project.height))
  return { width: evenSide(project.width * k), height: evenSide(project.height * k) }
}

export const bitrateOf = (id: PresetId, size: FrameSize, fps: number) =>
  Math.round(Math.min(presetOf(id).max * 1e6, presetOf(id).bpp * size.width * size.height * fps))

export const estimateBytes = (bitrate: number, duration: number, audioBitrate = 0) =>
  Math.ceil((bitrate + audioBitrate) * duration / 8)

export const canSupersample = ({ width, height }: FrameSize) => Math.max(width, height) <= 2560 && Math.min(width, height) <= 1440

export interface ExportSettings {
  preset: PresetId
  alpha: boolean
  size: ExportSize
  codec: ExportCodec
  bitrate: number | null
  audio: boolean
  audioBitrate: number | null
  marked: boolean
  supersample: boolean
  name: string
}
const SETTINGS_KEY = 'studiox-export-v1'
export const DEFAULT_EXPORT: ExportSettings = { preset: 'studio', alpha: false, size: 'preset', codec: 'avc', bitrate: null, audio: true, audioBitrate: null, marked: false, supersample: false, name: '' }

export function loadExportSettings(): ExportSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null')
    if (!s || typeof s !== 'object') return { ...DEFAULT_EXPORT }
    return {
      preset: EXPORT_PRESETS.some((p) => p.id === s.preset) ? s.preset : 'studio',
      alpha: s.alpha === true,
      size: ['preset', 'project', '4k', '2k', '1080', '720'].includes(s.size) ? s.size : 'preset',
      codec: CODECS.some((c) => c.id === s.codec) ? s.codec : 'avc',
      bitrate: Number.isFinite(s.bitrate) && s.bitrate >= 0.1 && s.bitrate <= 240 ? s.bitrate : null,
      audio: s.audio !== false,
      audioBitrate: [128, 192, 256, 320].includes(s.audioBitrate) ? s.audioBitrate : null,
      marked: s.marked === true,
      supersample: s.supersample === true,
      name: typeof s.name === 'string' ? s.name.slice(0, 180) : '',
    }
  } catch { return { ...DEFAULT_EXPORT } }
}

export function saveExportSettings(settings: ExportSettings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch { /* Экспорт доступен и без хранилища настроек */ }
}
