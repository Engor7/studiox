/// У шрифтов без tnum цифры получают ячейку по самому широкому глифу. Обычный текст и счётчик используют одну типографику.
type Context = OffscreenCanvasRenderingContext2D

function numericRuns(c: Context, text: string) {
  if (!/\d/.test(text)) return null
  const widths = [...'0123456789'].map(d => c.measureText(d).width), digit = Math.max(...widths)
  if (digit - Math.min(...widths) < 0.01) return null
  let x = 0
  const runs = (text.match(/\d|[^\d]+/gu) ?? []).map(text => {
    const width = /^\d$/.test(text) ? digit : c.measureText(text).width
    const run = { text, x, width }; x += width
    return run
  })
  return { runs, width: x }
}

export function numberMeasure(c: Context, text: string) {
  const metric = c.measureText(text), numeric = numericRuns(c, text)
  if (!numeric) return metric
  const align = c.textAlign
  c.textAlign = 'left'
  let lo = 0, hi = 0
  for (const run of numeric.runs) {
    const m = c.measureText(run.text)
    lo = Math.min(lo, run.x - m.actualBoundingBoxLeft); hi = Math.max(hi, run.x + m.actualBoundingBoxRight)
  }
  c.textAlign = align
  const anchor = align === 'center' ? numeric.width / 2 : align === 'right' ? numeric.width : 0
  return { width: numeric.width, actualBoundingBoxLeft: anchor - lo, actualBoundingBoxRight: hi - anchor,
    actualBoundingBoxAscent: metric.actualBoundingBoxAscent, actualBoundingBoxDescent: metric.actualBoundingBoxDescent }
}

export function numberText(c: Context, text: string, x: number, y: number, stroke = false) {
  const numeric = numericRuns(c, text)
  const draw = (text: string, x: number) => stroke ? c.strokeText(text, x, y) : c.fillText(text, x, y)
  if (!numeric) { draw(text, x); return }
  const align = c.textAlign
  const left = x - (align === 'center' ? numeric.width / 2 : align === 'right' ? numeric.width : 0)
  c.textAlign = 'left'
  for (const run of numeric.runs) draw(run.text, left + run.x)
  c.textAlign = align
}
