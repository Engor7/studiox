/// Цвет выбирается только по нажатию. В проект попадают обычные значения RGB и ключи.
import { useEditor } from '../store/editor'
import { baseAt, editFrame } from './anim'
import { hsvToRgb, rgbToHsv } from './color'
import { batchHistory } from './history'
import { writeProp } from './keys'
import { colorToHex, effectDefs, hexToColor, shownFxValues } from './props'
import { writeSelectedProp } from './selectionActions'
import type { Clip, Color, Effect } from './types'

// От тени до блика. У «Глубины» каждому из пяти участков соответствует свой цвет.
const ramps = [
  '080b26 24256b 6552ef 39ceff d2fff8',
  '190b24 651345 cf3460 ff9048 fff0b2',
  '031923 064552 009f92 5ee5ac e7ffca',
  '180a36 552592 ad58eb ff96ca fff1de',
  '100e20 373357 847bac ecb4b8 fff3db',
  '100c06 50250e b45212 ffb839 fff8cf',
  '041327 123f86 2477ec 72c8ff ebfaff',
  '180f19 57203c b33977 ff7595 ffe3d3',
  '071725 224259 508ba3 f7ad78 fff2cf',
  '0c101c 363364 8552bc fc8766 ffe890',
  '091722 114a48 589b4b c4e955 ffffdb',
  '0e0a21 401875 8c34fa f760df ffe6ff',
].map(row => row.split(' ').map(hex => hexToColor(hex)))

function sample(ramp: Color[], t: number, alpha: number): Color {
  const x = t * (ramp.length - 1), i = Math.min(Math.floor(x), ramp.length - 2)
  const channel = (k: number) => ramp[i][k] + (ramp[i + 1][k] - ramp[i][k]) * (x - i)
  return [channel(0), channel(1), channel(2), alpha]
}

// Только связанные цвета рисунка. Отдельные оттенки теней, света и фона не трогаем.
export function effectColors(clip: Clip, effect: Effect) {
  if (!['bgDeep', 'bgMesh', 'bgGrainGradient', 'bgNeuroNoise', 'bgAurora', 'heatmap', 'foil', 'petrol', 'depthColor', 'depthView', 'thermal', 'colorWave', 'innerShadow', 'noise', 'pixels'].includes(effect.type)) return []
  const values = shownFxValues(clip, effect)
  const paths = effectDefs(effect.type, effect.id)
    .filter(d => d.type === 'color' && /\.((color|c|f)\d+|near|far)$/.test(d.path) && (!d.when || d.when(values)))
    .map(d => d.path)
  return paths.length >= 2 ? paths : []
}

export function shuffleColors(clip: Clip, paths: string[], selection = false) {
  const { time, project } = useEditor.getState()
  const frame = editFrame(clip, time, project.fps)
  const current = paths.map(path => baseAt(clip, path, frame) as Color)
  const scale = /^fx:(bgDeep|bgNeuroNoise|bgAurora|foil|thermal|heatmap):/.test(paths[0])
  // Небольшой общий сдвиг оттенка оставляет контраст теней и света.
  const shift = Math.random() * 24 - 12
  const choices = ramps.map(ramp => current.map((c, i) => {
    const t = i / (paths.length - 1)
    const [h, s, v] = rgbToHsv(sample(ramp, scale ? t : 0.25 + 0.55 * t, c[3]))
    return hsvToRgb([h + shift, s, v], c[3])
  }))
  // Хотя бы один канал должен измениться на 20% шкалы, иначе два броска выглядят одинаково.
  const next = choices.filter(colors => colors.some((c, i) => c.some((v, k) => Math.abs(v - current[i][k]) >= 0.2)))
  const colors = next[Math.floor(Math.random() * next.length)]
  batchHistory(() => paths.forEach((path, i) => {
    if (selection) writeSelectedProp(clip.id, path, colors[i], [0, 1, 2])
    else writeProp(clip.id, path, colors[i])
  }))
  return colors.map(colorToHex)
}
