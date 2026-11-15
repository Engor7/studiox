// Только явная подготовка замера C1. Приложение эти адреса не использует.
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'

const ROOT = path.resolve(import.meta.dirname, '../public/models/_trial')
const community = ['vision_encoder_fp16.onnx', 'vision_encoder_fp16.onnx_data', 'prompt_encoder_mask_decoder_fp16.onnx', 'prompt_encoder_mask_decoder_fp16.onnx_data', 'vision_encoder_q4f16.onnx', 'vision_encoder_q4f16.onnx_data']
const sources = [
  { id: 'sam2', repo: 'onnx-community/sam2.1-hiera-small-ONNX', rev: 'a7df49d8de14b9d2e4504d1687b0d568f905fd8d', folder: 'onnx', files: community.slice(0, 4) },
  { id: 'sam3', repo: 'onnx-community/sam3-tracker-ONNX', rev: '429305c8a5b3de597243d919a07e4e6bdcd00ef7', folder: 'onnx', files: community },
  { id: 'sam2-mask', repo: 'Geo-IA/evo-sam2.1-onnx', rev: 'b3234dc2bf3cfd9475755d20a5dd11308c56e6ae', folder: 'sam2.1_hiera_small', files: ['vision_encoder_fp16.onnx', 'prompt_encoder_mask_decoder_fp16.onnx'] },
]
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
for (const source of sources) {
  const dir = path.join(ROOT, source.id)
  await fs.mkdir(dir, { recursive: true })
  const response = await fetch(`https://huggingface.co/api/models/${source.repo}/revision/${source.rev}?blobs=true`)
  if (!response.ok) throw new Error(`Метаданные ${source.id}: HTTP ${response.status}`)
  const meta = await response.json(), files = []
  if (meta.sha !== source.rev) throw new Error(`Другая ревизия ${source.id}`)
  for (const name of source.files) {
    const entry = meta.siblings.find(x => x.rfilename === `${source.folder}/${name}`)
    if (!entry?.lfs?.sha256 || !entry.size) throw new Error(`Нет контрольной суммы ${source.id}/${name}`)
    const dest = path.join(dir, name), url = `https://huggingface.co/${source.repo}/resolve/${source.rev}/${entry.rfilename}`
    let bytes
    try { bytes = await fs.readFile(dest) } catch (e) { if (e.code !== 'ENOENT') throw e }
    if (!bytes || bytes.length !== entry.size || sha256(bytes) !== entry.lfs.sha256) {
      const r = await fetch(url)
      if (!r.ok) throw new Error(`${source.id}/${name}: HTTP ${r.status}`)
      bytes = Buffer.from(await r.arrayBuffer())
      if (bytes.length !== entry.size || sha256(bytes) !== entry.lfs.sha256) throw new Error(`Повреждён ${source.id}/${name}`)
      await fs.writeFile(dest, bytes)
    }
    files.push({ name, url, size: entry.size, sha256: entry.lfs.sha256 })
    console.log(`${source.id}/${name}: SHA-256 OK`)
  }
  await fs.writeFile(path.join(dir, 'source.json'), JSON.stringify({ ...source, files }, null, 2) + '\n')
}
