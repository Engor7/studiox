/// 3D-модели glTF: чтение файла, сборка .gltf с соседними файлами в один .glb, разобранная сцена в памяти по id файла.
/// Декодеры Draco, KTX2 и meshopt лежат в установленном three: Vite отдаёт их как ресурсы программы, интернет не нужен.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import dracoJs from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url'
import dracoWasm from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url'
import basisJs from 'three/examples/jsm/libs/basis/basis_transcoder.js?url'
import basisWasm from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url'
import { applyMat4, mulMat4, type Mat4 } from './transform'
import type { ModelAsset, Vec3 } from './types'

export const isModelFile = (f: File) => /\.(glb|gltf|fbx|obj|stl)$/i.test(f.name) || f.type === 'model/gltf-binary' || f.type === 'model/gltf+json'
/** Другие форматы 3D: понятное сообщение вместо молчания */
export const isOther3dFile = (f: File) => /\.(blend|dae|3ds|max|c4d|usdz?|ply|3mf|ma|mb)$/i.test(f.name)
export const OTHER_3D_MESSAGE = 'Сохрани модель как GLB (в Blender: Файл → Экспорт → glTF)'

export interface ModelData {
  /** Сцена файла. Не добавлять в сцену кадра: у каждого слоя своя копия */
  scene: THREE.Object3D
  /** Центр рамки в нуле, наибольший размер — единица */
  fit: THREE.Matrix4
  /** Рамка после fit: доли единицы */
  size: THREE.Vector3
  meshes: number
  /** Анимации файла: у каждого слоя свой проигрыватель на своей копии сцены */
  animations: THREE.AnimationClip[]
}

const loaded = new Map<string, ModelData>()

let loader: GLTFLoader | null = null
function gltfLoader() {
  if (loader) return loader
  const manager = new THREE.LoadingManager()
  const files: Record<string, string> = { 'studiox-basis/basis_transcoder.js': basisJs, 'studiox-basis/basis_transcoder.wasm': basisWasm }
  manager.setURLModifier((url) => files[url] ?? url)
  const draco = new DRACOLoader(manager).setDecoderPath({ js: dracoJs, wasm: dracoWasm } as unknown as string)
  const ktx2 = new KTX2Loader(manager).setTranscoderPath('studiox-basis/')
  ktx2.detectSupport(probeRenderer())
  loader = new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder)
  return loader
}

/** KTX2 выбирает формат сжатия по видеокарте: хватает расширений любого контекста WebGL2 этой машины. */
function probeRenderer() {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2')
  const ext = (name: string) => gl?.getExtension(name) ?? null
  const fake = { extensions: { has: (name: string) => !!ext(name), get: ext } }
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return fake as unknown as THREE.WebGLRenderer
}

/** Разобрать файл и запомнить сцену по id. Ошибка — текст для пользователя. */
export async function loadModel(asset: ModelAsset): Promise<ModelData> {
  const have = loaded.get(asset.id)
  if (have) return have
  let gltf
  try {
    gltf = await gltfLoader().parseAsync(await asset.file.arrayBuffer(), '')
  } catch (err) {
    console.warn('Модель не открылась', err)
    throw new Error('Файл модели не открывается: нужен glTF 2.0 (.glb или .gltf)')
  }
  const scene = gltf.scene
  scene.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(scene, true)
  if (box.isEmpty()) throw new Error('В файле нет видимой модели')
  let meshes = 0
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes++
  })
  const size = box.getSize(new THREE.Vector3())
  const k = 1 / Math.max(size.x, size.y, size.z, 1e-9)
  const center = box.getCenter(new THREE.Vector3())
  const fit = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z))
  const data = { scene, fit, size: size.multiplyScalar(k), meshes, animations: gltf.animations.filter((a) => a.duration > 0) }
  // Слой хранит анимацию по имени: безымянным — номер
  data.animations.forEach((a, i) => { a.name ||= `Анимация ${i + 1}` })
  loaded.set(asset.id, data)
  return data
}

export const modelData = (id: string) => loaded.get(id) ?? null

/** Имена и длины анимаций файла: для списка «Анимация» и времени проигрывания. */
export const modelAnimations = (id: string) => (loaded.get(id)?.animations ?? []).map((a) => ({ name: a.name, duration: a.duration }))

/** Файл ушёл из проекта: геометрии, материалы и текстуры освобождаются. Копии в сцене кадра делят их с оригиналом. */
export function dropModel(id: string) {
  const d = loaded.get(id)
  if (!d) return
  loaded.delete(id)
  d.scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    m.geometry.dispose()
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose()
      mat.dispose()
    }
  })
}

export function resetModels() {
  for (const id of [...loaded.keys()]) dropModel(id)
}

// ---------------- .gltf из нескольких файлов ----------------

const GLB_MAGIC = 0x46546c67

export interface PackedModel {
  /** Всегда .glb */
  file: File
  /** Имена файлов пачки (в нижнем регистре), которые модель забрала себе: буферы, текстуры, .mtl */
  used: Set<string>
  /** На что модель ссылается, но этого нет в пачке: открылась без них */
  missing: string[]
}

/** Любой поддержанный файл модели — в один .glb. FBX, OBJ и STL пересобираются модулем, который грузится только для них. */
export async function packModel(main: File, siblings: File[]): Promise<PackedModel> {
  if (/\.(fbx|obj|stl)$/i.test(main.name)) return (await import('./model3dConvert')).convertModel(main, siblings)
  const used = new Set<string>()
  return { file: await packGltf(main, siblings, used), used, missing: [] }
}

/**
 * .gltf ссылается на .bin и картинки рядом. В проекте хранится один файл, поэтому всё собирается в .glb:
 * внешние буферы склеиваются в один, картинки ложатся в него же. Чего нет среди брошенных файлов — ошибка с именем файла.
 */
async function packGltf(main: File, siblings: File[], used: Set<string>): Promise<File> {
  if (/\.glb$/i.test(main.name)) return main
  let json: Record<string, unknown> & { buffers?: { uri?: string; byteLength: number }[]; bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[]; images?: { uri?: string; mimeType?: string; bufferView?: number }[] }
  try {
    json = JSON.parse(await main.text())
  } catch {
    throw new Error('Файл .gltf повреждён')
  }
  const byName = new Map(siblings.map((f) => [f.name.toLowerCase(), f]))
  const fetchUri = async (uri: string): Promise<ArrayBuffer> => {
    if (uri.startsWith('data:')) return (await fetch(uri)).arrayBuffer()
    const name = decodeURIComponent(uri).split(/[\\/]/).pop()!.toLowerCase()
    const f = byName.get(name)
    if (!f) throw new Error(`Не хватает файла «${decodeURIComponent(uri)}»: брось его вместе с .gltf или ${OTHER_3D_MESSAGE.toLowerCase()}`)
    used.add(name)
    return f.arrayBuffer()
  }
  const chunks: Uint8Array[] = []
  let length = 0
  const append = (buf: ArrayBuffer) => {
    const offset = length
    chunks.push(new Uint8Array(buf))
    length += buf.byteLength
    const pad = (4 - (length % 4)) % 4
    if (pad) {
      chunks.push(new Uint8Array(pad))
      length += pad
    }
    return offset
  }
  const bases = []
  for (const b of json.buffers ?? []) bases.push(b.uri !== undefined ? append(await fetchUri(b.uri)) : null)
  if (bases.some((b) => b === null)) throw new Error('Файл .gltf без данных буфера')
  for (const v of json.bufferViews ?? []) {
    v.byteOffset = (v.byteOffset ?? 0) + bases[v.buffer]!
    v.buffer = 0
  }
  json.bufferViews ??= []
  for (const img of json.images ?? []) {
    if (img.uri === undefined) continue
    const data = await fetchUri(img.uri)
    const ext = img.uri.split('?')[0].split('.').pop()?.toLowerCase()
    img.mimeType ??= img.uri.startsWith('data:') ? img.uri.slice(5, img.uri.indexOf(';')) : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'ktx2' ? 'image/ktx2' : 'image/jpeg'
    img.bufferView = json.bufferViews.push({ buffer: 0, byteOffset: append(data), byteLength: data.byteLength }) - 1
    delete img.uri
  }
  json.buffers = length ? [{ byteLength: length }] : []
  let text = new TextEncoder().encode(JSON.stringify(json))
  const jsonPad = (4 - (text.byteLength % 4)) % 4
  if (jsonPad) text = Uint8Array.from([...text, ...Array(jsonPad).fill(0x20)])
  const total = 12 + 8 + text.byteLength + (length ? 8 + length : 0)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, GLB_MAGIC, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, text.byteLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.set(text, 20)
  if (length) {
    let at = 20 + text.byteLength
    view.setUint32(at, length, true)
    view.setUint32(at + 4, 0x004e4942, true)
    at += 8
    for (const c of chunks) {
      out.set(c, at)
      at += c.byteLength
    }
  }
  return new File([out], main.name.replace(/\.gltf$/i, '.glb'), { type: 'model/gltf-binary', lastModified: main.lastModified })
}

// ---------------- место в кадре ----------------

/**
 * Из нормированной модели в мир: сторона рамки слоя side, оси glTF (Y вверх, Z к зрителю) — в оси кадра (Y вниз, Z от камеры).
 * Глубина масштабируется вместе со слоем: масштаб слоя по X и Y — у модели одинаковый объём.
 */
export function modelMatrix(m4: Mat4, side: number): Mat4 {
  const cx = Math.hypot(m4[0], m4[1], m4[2]), cy = Math.hypot(m4[4], m4[5], m4[6]), cz = Math.hypot(m4[8], m4[9], m4[10])
  const kz = cz > 1e-9 ? Math.sqrt(cx * cy) / cz : 1
  return mulMat4(m4, [side, 0, 0, 0, 0, -side, 0, 0, 0, 0, -side * kz, 0, 0, 0, 0, 1])
}

/** Углы рамки модели в мире. */
export function modelCorners(asset: string, matrix: Mat4): Vec3[] {
  const d = loaded.get(asset)
  if (!d) return []
  const out: Vec3[] = []
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) out.push(applyMat4(matrix, sx * d.size.x, sy * d.size.y, sz * d.size.z))
  return out
}

const caster = new THREE.Raycaster()

/** Луч из камеры по силуэту модели: точка попадания в мире или null — клик мимо модели внутри её рамки. */
export function modelRay(asset: string, matrix: Mat4, o: Vec3, d: Vec3): Vec3 | null {
  const data = loaded.get(asset)
  if (!data) return null
  const m = new THREE.Matrix4().fromArray(matrix).multiply(data.fit)
  const inv = m.clone().invert()
  const ray = new THREE.Ray(new THREE.Vector3(...o), new THREE.Vector3(...d)).applyMatrix4(inv)
  ray.direction.normalize()
  caster.ray.copy(ray)
  const hit = caster.intersectObject(data.scene, true)[0]
  if (!hit) return null
  const w = hit.point.applyMatrix4(m)
  return [w.x, w.y, w.z]
}
