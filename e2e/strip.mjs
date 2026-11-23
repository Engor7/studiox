/// Общая склейка раскадровок проекта и сайта: в странице, без внешних программ и зависимостей.
import fs from 'node:fs'

/** tiles: [{ png: base64, label }]. Размер кадра сохраняет пропорции, подпись лежит под ним. grid — тонкая сетка n×n поверх кадра. */
export async function writeStrip(page, file, tiles, { cols = 4, width = 360, grid = 0 } = {}) {
  if (!tiles.length) throw new Error('Для раскадровки нужен хотя бы один кадр')
  if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(width) || width < 1) throw new Error('cols и width должны быть положительными целыми')
  const png = await page.evaluate(async ({ tiles, cols, width, grid }) => {
    const decode = async (png) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
      return createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    }
    const first = await decode(tiles[0].png)
    const height = Math.max(1, Math.round(first.height * width / first.width))
    const gap = 8, caption = 28, columns = Math.min(cols, tiles.length)
    const rows = Math.ceil(tiles.length / columns)
    const canvas = new OffscreenCanvas(columns * (width + gap) + gap, rows * (height + caption + gap) + gap)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#17191d'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.font = '12px system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.imageSmoothingQuality = 'high'
    for (const [i, tile] of tiles.entries()) {
      const bitmap = i === 0 ? first : await decode(tile.png)
      const x = gap + (i % columns) * (width + gap)
      const y = gap + Math.floor(i / columns) * (height + caption + gap)
      // Снимки разных размеров тоже вписываются целиком, без обрезки и растяжения.
      const k = Math.min(width / bitmap.width, height / bitmap.height)
      ctx.drawImage(bitmap, x + (width - bitmap.width * k) / 2, y + (height - bitmap.height * k) / 2, bitmap.width * k, bitmap.height * k)
      if (grid > 0) {
        const gw = bitmap.width * k, gh = bitmap.height * k, gx = x + (width - gw) / 2, gy = y + (height - gh) / 2
        ctx.strokeStyle = 'rgba(0, 255, 160, 0.85)'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let g = 1; g < grid; g++) {
          const u = Math.round(gx + gw * g / grid) + 0.5, v = Math.round(gy + gh * g / grid) + 0.5
          ctx.moveTo(u, gy); ctx.lineTo(u, gy + gh)
          ctx.moveTo(gx, v); ctx.lineTo(gx + gw, v)
        }
        ctx.stroke()
      }
      bitmap.close()
      ctx.fillStyle = '#dfe2e8'
      ctx.fillText(tile.label, x + 6, y + height + caption / 2, width - 12)
    }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  }, { tiles, cols, width, grid })
  fs.writeFileSync(file, Buffer.from(png, 'base64'))
  return file
}
