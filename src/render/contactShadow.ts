/// Контактная тень под моделью, как у model-viewer: модель снимается снизу ортокамерой в глубину (ближе к полу — темнее),
/// снимок размывается и кладётся на невидимую плоскость под нижней гранью рамки. Форма тени — форма объекта,
/// у точки касания плотная, к краям расплывается; от света проекта не зависит. Всё считается заново в каждом кадре.
import * as THREE from 'three'
import type { Mat4 } from '../lib/transform'

const SIZE = 512
/** Запас плоскости вокруг рамки модели, в её размерах: размытие не упирается в край */
const MARGIN = 0.5
/** Отводов размытия в каждую сторону: у широкой тени и у узкой у касания */
const TAPS = 40
const NEAR_TAPS = 16

/** Размытие по одной оси: красный канал (вся тень) — широко, зелёный (касание) — уже */
const blurMaterial = () => new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: { uTex: { value: null }, uDir: { value: new THREE.Vector2() }, uStep: { value: 1 }, uSigma: { value: 1 }, uNear: { value: 1 }, uNearStep: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform sampler2D uTex; uniform vec2 uDir; uniform float uStep; uniform float uSigma; uniform float uNear; uniform float uNearStep; varying vec2 vUv;
    void main() {
      float wide = 0.0, ws = 0.0;
      for (int i = -${TAPS}; i <= ${TAPS}; i++) {
        float x = float(i);
        float w = exp(-0.5 * x * x / (uSigma * uSigma));
        wide += texture2D(uTex, vUv + uDir * uStep * x).r * w;
        ws += w;
      }
      float near = 0.0, ns = 0.0;
      for (int i = -${NEAR_TAPS}; i <= ${NEAR_TAPS}; i++) {
        float x = float(i);
        float w = exp(-0.5 * x * x / (uNear * uNear));
        near += texture2D(uTex, vUv + uDir * uNearStep * x).g * w;
        ns += w;
      }
      gl_FragColor = vec4(wide / ws, near / ns, 0.0, 1.0);
    }`,
})

export class ContactShadow {
  /** Плоскость пола: лежит в сцене кадра рядом с моделью */
  readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private a = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true, colorSpace: THREE.NoColorSpace })
  private b = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false, colorSpace: THREE.NoColorSpace })
  private cam = new THREE.OrthographicCamera()
  private depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
  private scene = new THREE.Scene()
  private blur = blurMaterial()
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blur)
  private quadScene = new THREE.Scene()

  constructor() {
    // Красный — вся тень: близость к полу, у точки касания полная, к верху модели сходит на нет. Зелёный — только то, что касается пола
    this.depth.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );', 'float near = 1.0 - fragCoordZ; gl_FragColor = vec4( near * near, smoothstep( 0.82, 1.0, near ), 0.0, 1.0 );')
    }
    this.scene.overrideMaterial = this.depth
    this.cam.matrixAutoUpdate = false
    this.cam.matrixWorldAutoUpdate = false
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2)
    this.plane = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      side: THREE.DoubleSide,
      uniforms: { uMap: { value: this.a.texture }, uDensity: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // Края плоскости гаснут: даже очень мягкая тень не обрывается прямой линией
      fragmentShader: `uniform sampler2D uMap; uniform float uDensity; varying vec2 vUv;
        void main() {
          vec2 e = min(vUv, 1.0 - vUv);
          float fade = smoothstep(0.0, 0.08, e.x) * smoothstep(0.0, 0.08, e.y);
          vec2 s = texture2D(uMap, vUv).rg;
          float a = 1.0 - (1.0 - s.r * 0.8) * (1.0 - s.g * 0.45);
          gl_FragColor = vec4(0.0, 0.0, 0.0, a * uDensity * fade);
        }`,
    }))
    this.plane.matrixAutoUpdate = false
    this.plane.frustumCulled = false
    this.plane.castShadow = this.plane.receiveShadow = false
  }

  /**
   * Снять тень: root — модель в мире (с поворотом на месте и подъёмом), base — мир пола (нормированная модель без них),
   * size — рамка модели в нормированных единицах. soft — мягкость 0…1, lift — подъём: тень светлее и мягче.
   */
  update(r: THREE.WebGLRenderer, root: THREE.Object3D, base: Mat4, size: THREE.Vector3, density: number, soft: number, lift: number) {
    const half = Math.max(size.x, size.z) / 2 + MARGIN
    const floor = new THREE.Matrix4().fromArray(base).multiply(new THREE.Matrix4().makeTranslation(0, -size.y / 2, 0))
    this.plane.matrix.copy(floor).multiply(new THREE.Matrix4().makeScale(half * 2, 1, half * 2))
    this.plane.matrixWorldNeedsUpdate = true
    this.plane.updateMatrixWorld(true)
    this.plane.material.uniforms.uDensity.value = density
    // Ортокамера на полу смотрит вверх: экран X — ось X модели, экран вверх — её Z, как UV плоскости
    this.cam.left = -half
    this.cam.right = half
    this.cam.top = half
    this.cam.bottom = -half
    this.cam.near = 0
    this.cam.far = Math.max(0.05, size.y * 0.8)
    this.cam.updateProjectionMatrix()
    // Матрицы камеры — свои: updateMatrixWorld у камеры three.js выбрасывает масштаб, а здесь он нужен (единицы модели)
    this.cam.matrixWorld.copy(floor).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    this.cam.matrixWorldInverse.copy(this.cam.matrixWorld).invert()

    const target = r.getRenderTarget()
    const color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha()
    const parent = root.parent
    this.scene.add(root)
    r.setRenderTarget(this.a)
    r.setClearColor(0x000000, 0)
    r.clear(true, true, false)
    r.render(this.scene, this.cam)
    parent?.add(root)
    // Размытие в долях модели, в текселях: на подъёме тень расплывается шире
    const texel = SIZE / (half * 2)
    const sigma = (0.025 + soft * 0.1 + lift * 0.15) * texel
    const step = Math.max(1, (3 * sigma) / TAPS)
    this.blur.uniforms.uStep.value = step
    this.blur.uniforms.uSigma.value = sigma / step
    // Касание — вдвое уже всей тени: пол виден под острым углом, и узкое размытие на экране становится резким краем
    const near = sigma * 0.5, nearStep = Math.max(1, (3 * near) / NEAR_TAPS)
    this.blur.uniforms.uNearStep.value = nearStep
    this.blur.uniforms.uNear.value = near / nearStep
    this.pass(r, this.a.texture, this.b, 1 / SIZE, 0)
    this.pass(r, this.b.texture, this.a, 0, 1 / SIZE)
    r.setRenderTarget(target)
    r.setClearColor(color, alpha)
  }

  private pass(r: THREE.WebGLRenderer, from: THREE.Texture, to: THREE.WebGLRenderTarget, x: number, y: number) {
    this.blur.uniforms.uTex.value = from
    ;(this.blur.uniforms.uDir.value as THREE.Vector2).set(x, y)
    r.setRenderTarget(to)
    r.render(this.quadScene, this.cam)
  }

  dispose() {
    this.a.dispose()
    this.b.dispose()
    this.depth.dispose()
    this.blur.dispose()
    this.quad.geometry.dispose()
    this.plane.geometry.dispose()
    this.plane.material.dispose()
  }
}
