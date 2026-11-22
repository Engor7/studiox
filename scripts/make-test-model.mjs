/// Проверочные модели для e2e: куб со стороной 1, у каждой грани свой матовый цвет. Цвета граней — в sRGB, в .glb идут линейными, как требует glTF.
/// Рядом тот же куб в OBJ + MTL (в MTL цвет пишется в sRGB) и STL-башня 0,5 × 0,5 × 1 высотой по Z, как пишут программы печати.
/// node scripts/make-test-model.mjs [путь] — по умолчанию e2e/fixtures/models/cube6.glb, остальные файлы ложатся в ту же папку
import fs from 'node:fs'
import path from 'node:path'

const out = process.argv[2] ?? path.join(import.meta.dirname, '..', 'e2e', 'fixtures', 'models', 'cube6.glb')

/** Грань: нормаль, две оси по грани и цвет sRGB 0..255 */
export const FACES = [
  { name: 'front', n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], color: [210, 60, 60] },
  { name: 'back', n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], color: [60, 200, 210] },
  { name: 'right', n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], color: [60, 180, 60] },
  { name: 'left', n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], color: [200, 60, 200] },
  { name: 'top', n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], color: [230, 210, 50] },
  { name: 'bottom', n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], color: [50, 80, 220] },
]

const lin = (c) => {
  const x = c / 255
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
}

const pos = [], nor = [], idx = []
for (const [i, f] of FACES.entries()) {
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    pos.push(...[0, 1, 2].map((k) => f.n[k] * 0.5 + f.u[k] * a * 0.5 + f.v[k] * b * 0.5))
    nor.push(...f.n)
  }
  const o = i * 4
  idx.push(o, o + 1, o + 2, o, o + 2, o + 3)
}
const P = Buffer.from(new Float32Array(pos).buffer), N = Buffer.from(new Float32Array(nor).buffer), I = Buffer.from(new Uint16Array(idx).buffer)
const bin = Buffer.concat([P, N, I, Buffer.alloc((4 - (I.length % 4)) % 4)])

const json = {
  asset: { version: '2.0', generator: 'studiox make-test-model' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'cube6' }],
  buffers: [{ byteLength: bin.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: P.length, target: 34962 },
    { buffer: 0, byteOffset: P.length, byteLength: N.length, target: 34962 },
    { buffer: 0, byteOffset: P.length + N.length, byteLength: I.length, target: 34963 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
    { bufferView: 1, componentType: 5126, count: nor.length / 3, type: 'VEC3' },
    ...FACES.map((_, i) => ({ bufferView: 2, byteOffset: i * 12, componentType: 5123, count: 6, type: 'SCALAR' })),
  ],
  materials: FACES.map((f) => ({ name: f.name, pbrMetallicRoughness: { baseColorFactor: [...f.color.map(lin), 1], metallicFactor: 0, roughnessFactor: 1 } })),
  meshes: [{ primitives: FACES.map((_, i) => ({ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 + i, material: i })) }],
}
let text = Buffer.from(JSON.stringify(json))
text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)])
const total = 12 + 8 + text.length + 8 + bin.length
const head = Buffer.alloc(12)
head.writeUInt32LE(0x46546c67, 0)
head.writeUInt32LE(2, 4)
head.writeUInt32LE(total, 8)
const chunk = (data, type) => {
  const h = Buffer.alloc(8)
  h.writeUInt32LE(data.length, 0)
  h.writeUInt32LE(type, 4)
  return Buffer.concat([h, data])
}
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, Buffer.concat([head, chunk(text, 0x4e4f534a), chunk(bin, 0x004e4942)]))
console.log(out)

const dir = path.dirname(out)
const obj = ['mtllib cube6.mtl']
for (let i = 0; i < pos.length; i += 3) obj.push(`v ${pos[i]} ${pos[i + 1]} ${pos[i + 2]}`)
for (const f of FACES) obj.push(`vn ${f.n.join(' ')}`)
for (const [i, f] of FACES.entries()) {
  const o = i * 4 + 1
  obj.push(`usemtl ${f.name}`, `f ${o}//${i + 1} ${o + 1}//${i + 1} ${o + 2}//${i + 1}`, `f ${o}//${i + 1} ${o + 2}//${i + 1} ${o + 3}//${i + 1}`)
}
fs.writeFileSync(path.join(dir, 'cube6.obj'), obj.join('\n') + '\n')
fs.writeFileSync(path.join(dir, 'cube6.mtl'), FACES.map((f) => `newmtl ${f.name}\nKd ${f.color.map((c) => (c / 255).toFixed(6)).join(' ')}\nKs 0 0 0\nNs 0\n`).join('\n'))

// Башня: те же грани, сжатые до 0,5 по X и Y, высота 1 по Z
const tris = []
for (let i = 0; i < idx.length; i += 3) tris.push(idx.slice(i, i + 3).map((k) => [pos[k * 3] * 0.5, pos[k * 3 + 1] * 0.5, pos[k * 3 + 2]]))
const stl = Buffer.alloc(84 + tris.length * 50)
stl.writeUInt32LE(tris.length, 80)
for (const [t, tri] of tris.entries()) {
  const at = 84 + t * 50, f = FACES[Math.floor(t / 2)]
  f.n.forEach((v, k) => stl.writeFloatLE(v, at + k * 4))
  tri.forEach((p, j) => p.forEach((v, k) => stl.writeFloatLE(v, at + 12 + j * 12 + k * 4)))
}
fs.writeFileSync(path.join(dir, 'tower.stl'), stl)
