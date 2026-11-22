/// FBX, OBJ и STL при импорте пересобираются в .glb: в проекте живёт один формат, и дальше модель идёт тем же путём, что glTF.
/// Старые материалы этих форматов (Phong, Lambert) переводятся в PBR, чтобы на модель действовали свет и окружение проекта.
/// Модуль грузится только при первом таком файле.
import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

/**
 * Цвета MTL, FBX и STL записаны в sRGB, а glTF хранит линейные. Загрузчики переводят сами только при включённом ColorManagement,
 * а в программе он выключен (FrameRenderer): переводим здесь.
 */
const linear = (c: THREE.Color) => c.clone().convertSRGBToLinear()
/** Нейтральный серый для модели без материалов: sRGB 180, чтобы при окружении 100% светлые грани не упирались в белый */
const neutral = () => new THREE.MeshStandardMaterial({ color: linear(new THREE.Color(0xb4b4b4)), roughness: 0.6, metalness: 0 })

const baseName = (uri: string) => decodeURIComponent(uri).split(/[\\/]/).pop()!.toLowerCase()

/**
 * Файл, имена файлов пачки, которые он забрал себе (текстуры, .mtl): из них не делаются свои слои,
 * и имена тех, на которые он ссылается, но их не бросили вместе с ним: модель открывается и без них, но пользователю надо сказать.
 */
export async function convertModel(main: File, siblings: File[]): Promise<{ file: File; used: Set<string>; missing: string[] }> {
  const byName = new Map(siblings.filter((f) => f !== main).map((f) => [f.name.toLowerCase(), f]))
  const used = new Set<string>(), missing = new Set<string>(), urls: string[] = [], mime = new Map<string, string>()
  const manager = new THREE.LoadingManager()
  manager.setURLModifier((url) => {
    if (/^(blob|data):/.test(url)) return url
    const f = byName.get(baseName(url))
    if (!f) {
      missing.add(decodeURIComponent(url).split(/[\\/]/).pop()!)
      return url
    }
    used.add(f.name.toLowerCase())
    const u = URL.createObjectURL(f)
    urls.push(u)
    if (/\.jpe?g$/i.test(f.name)) mime.set(u, 'image/jpeg')
    return u
  })
  manager.addHandler(/\.tga$/i, new TGALoader(manager))
  const settled = waitLoads(manager)
  try {
    const { root, animations } = await parse(main, manager, byName, used, missing)
    await settled()
    root.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map((x) => pbr(x, mime)) : pbr(m.material, mime)
    })
    // Свет и камеры из файла не нужны: модель освещает свет проекта
    const extra: THREE.Object3D[] = []
    root.traverse((o) => {
      if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera) extra.push(o)
    })
    for (const o of extra) o.removeFromParent()
    const exporter = new GLTFExporter()
    let out: ArrayBuffer
    try {
      out = (await exporter.parseAsync(root, { binary: true, animations })) as ArrayBuffer
    } catch (err) {
      // Анимация, которую glTF не выражает, не должна стоить всей модели
      if (!animations.length) throw err
      console.warn('Анимации модели не перенеслись', err)
      out = (await exporter.parseAsync(root, { binary: true })) as ArrayBuffer
    }
    return { file: new File([out], main.name.replace(/\.[^.]+$/, '.glb'), { type: 'model/gltf-binary', lastModified: main.lastModified }), used, missing: [...missing] }
  } catch (err) {
    console.warn('Модель не открылась', err)
    throw new Error('Файл модели не открывается')
  } finally {
    for (const u of urls) URL.revokeObjectURL(u)
  }
}

async function parse(main: File, manager: THREE.LoadingManager, byName: Map<string, File>, used: Set<string>, missing: Set<string>) {
  const ext = main.name.split('.').pop()!.toLowerCase()
  if (ext === 'fbx') {
    const root = new FBXLoader(manager).parse(await main.arrayBuffer(), '')
    return { root, animations: root.animations }
  }
  if (ext === 'stl') {
    const geometry = new STLLoader(manager).parse(await main.arrayBuffer())
    const colored = !!(geometry as THREE.BufferGeometry & { hasColors?: boolean }).hasColors
    const material = neutral()
    if (colored) {
      const col = geometry.getAttribute('color')
      const c = new THREE.Color()
      for (let i = 0; i < col.count; i++) col.setXYZ(i, ...c.fromBufferAttribute(col as THREE.BufferAttribute, i).convertSRGBToLinear().toArray() as [number, number, number])
      material.color.setRGB(1, 1, 1)
      material.vertexColors = true
    }
    const mesh = new THREE.Mesh(geometry, material)
    // В STL вверх — ось Z (так пишут программы печати и CAD), в glTF — Y
    mesh.rotation.x = -Math.PI / 2
    const root = new THREE.Group().add(mesh)
    return { root, animations: [] }
  }
  const text = await main.text()
  const obj = new OBJLoader(manager)
  const libs = text.match(/^mtllib\s+(.+)$/gm)?.map((l) => l.replace(/^mtllib\s+/, '').trim()) ?? []
  let found = 0
  for (const lib of libs) {
    const f = byName.get(baseName(lib))
    if (!f) {
      missing.add(lib.split(/[\\/]/).pop()!)
      continue
    }
    found++
    used.add(f.name.toLowerCase())
    const materials = new MTLLoader(manager).parse(await f.text(), '')
    materials.preload()
    obj.setMaterials(materials)
  }
  const root = obj.parse(text)
  if (!found) {
    root.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) m.material = neutral()
    })
  }
  return { root, animations: [] as THREE.AnimationClip[] }
}

/** Текстуры грузятся сами по себе после разбора: ждать, пока менеджер не закончит все. */
function waitLoads(manager: THREE.LoadingManager) {
  let pending = 0, done: (() => void) | null = null
  const start = manager.itemStart, end = manager.itemEnd
  manager.itemStart = (url) => {
    pending++
    start(url)
  }
  manager.itemEnd = (url) => {
    end(url)
    if (--pending === 0) done?.()
  }
  return () => new Promise<void>((resolve) => (pending ? (done = resolve) : resolve()))
}

/** Текстура дошла: битая или ненайденная остаётся без картинки и в файл не идёт. */
function ready(t: THREE.Texture | null | undefined, mime: Map<string, string>) {
  const img = t?.image as { width?: number; src?: string } | undefined
  if (!t || !img || !img.width) return null
  if (img.src && mime.has(img.src)) t.userData.mimeType = mime.get(img.src)
  return t
}

/**
 * Phong и Lambert — в PBR. Блеск Phong становится шероховатостью по обычному соответствию √(2 / (n + 2)),
 * но только в меру зеркальной составляющей: с тёмным Ks поверхность матовая, сколько бы ни был блеск.
 */
function pbr(src: THREE.Material, mime: Map<string, string>): THREE.Material {
  if ((src as THREE.MeshStandardMaterial).isMeshStandardMaterial) return src
  const m = src as THREE.MeshPhongMaterial
  const spec = m.specular ? m.specular.r * 0.2126 + m.specular.g * 0.7152 + m.specular.b * 0.0722 : 0
  const gloss = m.shininess !== undefined ? Math.sqrt(2 / (m.shininess + 2)) : 1
  const k = Math.min(1, spec * 4)
  const out = new THREE.MeshStandardMaterial({
    name: m.name,
    color: linear(m.color ?? new THREE.Color(1, 1, 1)),
    map: ready(m.map, mime),
    normalMap: ready(m.normalMap, mime),
    emissive: linear(m.emissive ?? new THREE.Color(0, 0, 0)),
    emissiveMap: ready(m.emissiveMap, mime),
    emissiveIntensity: m.emissiveIntensity ?? 1,
    aoMap: ready(m.aoMap, mime),
    opacity: m.opacity,
    transparent: m.transparent,
    alphaTest: m.alphaTest,
    side: m.side,
    vertexColors: m.vertexColors,
    roughness: 1 + (gloss - 1) * k,
    metalness: 0,
  })
  if (m.normalScale) out.normalScale.copy(m.normalScale)
  src.dispose()
  return out
}
