import { nextPoint } from './cut-bench-browser'

export async function quality(entry: { id: string; image: string; mask: string; object: number; binary?: boolean }) {
  const w = window as unknown as {
    __editor: typeof import('../src/store/editor').useEditor
    __masks: typeof import('../src/lib/masks').masks
    __cutSelect: typeof import('../src/lib/cutSelect')
  }
  const s = w.__editor.getState(), id = s.cut.subjectId!, dims = w.__masks.dims(id)!
  const { w: width, h: height } = dims
  const bitmap = await createImageBitmap(await (await fetch(`/e2e/fixtures/cut/${entry.mask}`)).blob())
  const ctx = new OffscreenCanvas(width, height).getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, width, height); bitmap.close()
  const rgba = ctx.getImageData(0, 0, width, height).data, gt = new Uint8Array(width * height)
  const rgb = [128 * (entry.object & 1), 128 * ((entry.object >> 1) & 1), 128 * ((entry.object >> 2) & 1)]
  for (let i = 0; i < gt.length; i++) gt[i] = +(entry.binary ? rgba[i * 4] >= 128 : rgb.every((c, j) => rgba[i * 4 + j] === c))
  const source = await createImageBitmap(await (await fetch(`/e2e/fixtures/cut/${entry.image}`)).blob())
  const snapshots: { phase: string; png: string }[] = []
  const snapshot = async (alpha: Uint8Array, phase: string) => {
    const matte = new OffscreenCanvas(width, height), mc = matte.getContext('2d')!
    const mask = mc.createImageData(width, height)
    for (let i = 0; i < alpha.length; i++) {
      mask.data[i * 4] = mask.data[i * 4 + 1] = mask.data[i * 4 + 2] = 255
      mask.data[i * 4 + 3] = alpha[i]
    }
    mc.putImageData(mask, 0, 0)
    const cut = new OffscreenCanvas(width, height), cc = cut.getContext('2d')!
    cc.drawImage(source, 0, 0, width, height)
    cc.globalCompositeOperation = 'destination-in'; cc.drawImage(matte, 0, 0)
    const panel = new OffscreenCanvas(width * 3, height), pc = panel.getContext('2d')!
    pc.fillStyle = 'black'; pc.fillRect(0, 0, width, height); pc.drawImage(matte, 0, 0)
    for (const [index, color] of ['white', '#00ff00'].entries()) {
      pc.fillStyle = color; pc.fillRect((index + 1) * width, 0, width, height)
      pc.drawImage(cut, (index + 1) * width, 0)
    }
    const blob = await panel.convertToBlob({ type: 'image/png' })
    const png = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    snapshots.push({ phase, png })
  }
  let pred: Uint8Array | null = null
  const curve: number[] = [], points = []
  for (let i = 0; i < 20; i++) {
    const p = nextPoint(gt, pred?.map(v => +(v >= 128)) ?? null, width, height)
    if (!p) break
    points.push(p)
    await w.__cutSelect.clickCut(id, 0, p.x, p.y, i ? p.label ? 'add' : 'remove' : 'replace')
    const sub = w.__editor.getState().subjects.find(s => s.id === id)!
    pred = w.__masks.subjectMask({ ...sub, detail: false }, 0)
    if (!pred) throw new Error(w.__cutSelect.useCutSelect.getState().error ?? 'Маска не появилась')
    let intersection = 0, union = 0
    for (let j = 0; j < gt.length; j++) { const a = pred[j] >= 128, b = gt[j] !== 0; intersection += +(a && b); union += +(a || b) }
    curve.push(intersection / union)
    if (i === 0 || i === 19) await snapshot(pred, i ? 'twenty' : 'first')
  }
  source.close()
  return { id: entry.id, curve, points, snapshots }
}
