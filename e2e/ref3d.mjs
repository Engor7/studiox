/// Чистая страница three.js для сверки цвета модели: стандартный вывод (sRGB, без тонального сжатия), RoomEnvironment через PMREM.
/// Камера — как у кадра редактора: 50 мм на большую сторону, модель в центре на стороне side.
import fs from 'node:fs'
import path from 'node:path'

const THREE_DIR = path.join(import.meta.dirname, '..', 'node_modules', 'three')

/** Кадр W×H с моделью file: { rgba(x, y) } в долях кадра. rotation — градусы X Y Z слоя. */
export async function refFrame(ctx, file, { W, H, side, rotation = [0, 0, 0], env = 1 }) {
  const page = await ctx.newPage()
  await page.route('http://ref.local/**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><body style="margin:0"></body>' })
    if (url.pathname === '/model.glb') return route.fulfill({ contentType: 'model/gltf-binary', body: fs.readFileSync(file) })
    const local = path.join(THREE_DIR, url.pathname.replace(/^\/three\//, ''))
    return route.fulfill({ contentType: local.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', body: fs.readFileSync(local) })
  })
  await page.goto('http://ref.local/')
  const px = await page.evaluate(async ({ W, H, side, rotation, env }) => {
    const THREE = await import('three')
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js')
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    r.setPixelRatio(1)
    r.setSize(W, H)
    document.body.appendChild(r.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0, 0, 0)
    scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture
    scene.environmentIntensity = env
    const gltf = await new GLTFLoader().loadAsync('/model.glb')
    const m = gltf.scene
    const box = new THREE.Box3().setFromObject(m, true)
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3())
    const k = side / Math.max(size.x, size.y, size.z)
    m.position.sub(c)
    const holder = new THREE.Group()
    holder.add(m)
    holder.scale.setScalar(k)
    // Поворот слоя: в кадре Y вниз и Z от камеры, поэтому у поворотов вокруг Y и Z знак обратный, порядок тот же: Rz·Ry·Rx
    holder.rotation.set(rotation[0] * Math.PI / 180, -rotation[1] * Math.PI / 180, -rotation[2] * Math.PI / 180, 'ZYX')
    scene.add(holder)
    const zoom = (50 / 36) * Math.max(W, H)
    const cam = new THREE.PerspectiveCamera(2 * Math.atan(H / 2 / zoom) * 180 / Math.PI, W / H, 1, zoom * 4)
    cam.position.set(0, 0, zoom)
    r.render(scene, cam)
    const gl = r.getContext()
    const out = new Uint8Array(W * H * 4)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, out)
    return Array.from(out)
  }, { W, H, side, rotation, env })
  await page.close()
  return {
    data: px,
    rgba: (x, y) => {
      const i = ((H - 1 - Math.round(y * (H - 1))) * W + Math.round(x * (W - 1))) * 4
      return px.slice(i, i + 4)
    },
  }
}
