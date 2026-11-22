/// Окружения модели: свет вокруг объекта и то, что отражается в металле и стекле. Сцены строятся здесь и один раз
/// сворачиваются в PMREM — без HDR из интернета. Оси glTF: Y вверх, Z к зрителю (Space поворачивает их в оси кадра).
/// Окружения различаются не яркостью, а устройством: откуда свет, насколько он собран и что видно в отражении.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { ModelEnv } from '../lib/types'

/** Светящаяся панель: прямоугольник яркости k, смотрит в центр сцены */
function panel(scene: THREE.Scene, k: number, w: number, h: number, at: [number, number, number], color: [number, number, number] = [1, 1, 1]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color[0] * k, color[1] * k, color[2] * k), side: THREE.DoubleSide }))
  m.position.set(...at)
  m.lookAt(0, 0, 0)
  scene.add(m)
}

/** Сфера вокруг с плавным переходом: верх, горизонт, низ. Края переходов широкие — в отражении нет полос */
function dome(scene: THREE.Scene, top: THREE.Color, horizon: THREE.Color, bottom: THREE.Color, softness = 0.35) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTop: { value: top }, uHor: { value: horizon }, uBot: { value: bottom }, uSoft: { value: softness } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uBot; uniform float uSoft; varying vec3 vDir;
      void main() {
        float y = normalize(vDir).y;
        vec3 c = y > 0.0 ? mix(uHor, uTop, smoothstep(0.0, uSoft + 0.45, y)) : mix(uHor, uBot, smoothstep(0.0, uSoft, -y));
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(40, 48, 24), material))
}

const grey = (v: number, tint: [number, number, number] = [1, 1, 1]) => new THREE.Color(v * tint[0], v * tint[1], v * tint[2])

function buildScene(kind: Exclude<ModelEnv, 'none' | 'studio'>): THREE.Scene {
  const s = new THREE.Scene()
  if (kind === 'soft') {
    // Пасмурное небо: светлый прохладный верх, мягкий горизонт, тёплый тёмный пол. Свет отовсюду сверху, тени мягкие
    dome(s, grey(1.35, [0.96, 1, 1.06]), grey(0.85, [1, 1, 1]), grey(0.16, [1.06, 1, 0.92]), 0.5)
    panel(s, 1.6, 30, 30, [0, 18, 0])
  } else if (kind === 'contrast') {
    // Тёмная студия, ключевой софтбокс слева спереди и узкий контровой справа сзади: блики собраны, тени глубокие
    dome(s, grey(0.05), grey(0.02), grey(0.008), 0.3)
    panel(s, 9, 9, 16, [-11, 3, 8])
    panel(s, 8, 2.4, 16, [12, 2, -6])
    panel(s, 2.5, 12, 4, [0, 14, 2])
  } else {
    // Почти темнота: тонкие полосы контрового света сверху сзади и сбоку обрисовывают край
    dome(s, grey(0.012), grey(0.006), grey(0.003), 0.3)
    panel(s, 6, 0.8, 16, [-9, 4, -10], [0.9, 0.95, 1.05])
    panel(s, 4, 0.8, 16, [10, 4, -8], [1.05, 0.98, 0.9])
    panel(s, 0.6, 10, 2, [0, 15, 0])
  }
  return s
}

/** Окружения одной сцены рисования: строятся при первой просьбе и живут, пока жив рендер. */
export class ModelEnvs {
  private maps = new Map<ModelEnv, THREE.Texture>()
  constructor(private three: THREE.WebGLRenderer) {}

  get(kind: ModelEnv): THREE.Texture | null {
    if (kind === 'none') return null
    const have = this.maps.get(kind)
    if (have) return have
    const pmrem = new THREE.PMREMGenerator(this.three)
    const scene = kind === 'studio' ? new RoomEnvironment() : buildScene(kind)
    const tex = pmrem.fromScene(scene, 0.04).texture
    scene.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      m.geometry.dispose()
      ;(m.material as THREE.Material).dispose()
    })
    if (scene instanceof RoomEnvironment) scene.dispose()
    pmrem.dispose()
    this.maps.set(kind, tex)
    return tex
  }

  dispose() {
    for (const t of this.maps.values()) t.dispose()
    this.maps.clear()
  }
}
