/// Фрагменты фотографии с номерами, чтобы видеть порядок карточек при перелистывании.
export async function cards(h, count = 9, size = [1920, 1080]) {
  const photo = await h.photo()
  const images = await h.ev(({ id, count }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), image = s.assets[c.assetId].bitmap
    return Array.from({ length: count }, (_, i) => {
      const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 400
      const ctx = canvas.getContext('2d'), sh = image.height * (0.5 + i % 4 * 0.12), sw = sh * 1.5
      ctx.drawImage(image, (image.width - sw) * ((i * 7) % 9) / 8, (image.height - sh) * (i % 3) / 2, sw, sh, 0, 0, 600, 400)
      ctx.fillStyle = '#10121be0'; ctx.fillRect(14, 14, 80, 60)
      ctx.fillStyle = '#fff'; ctx.font = 'bold 42px sans-serif'; ctx.fillText(String(i + 1), 24, 60)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  }, { id: photo, count })
  await h.reset(size)
  const ids = []
  for (const [i, data] of images.entries()) {
    await h.page.locator('input[type=file]').first().setInputFiles({ name: `Берег ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })
    await h.page.waitForFunction(n => window.__editor.getState().clips.length === n && !window.__editor.getState().importing, i + 1)
    const id = await h.ev(() => window.__editor.getState().clips.at(-1).id)
    await h.patch(id, { start: 0, duration: 8 }); ids.push(id)
  }
  return ids
}
