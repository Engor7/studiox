/// Сцена кадра: подряд идущие в стопке слои — плоскости в одной сцене Three.js с общей камерой и светом.
/// Плоскости рисуются в свою цель с MSAA: сначала непрозрачные части с записью глубины, затем мягкие края сзади вперёд.
/// Цель хранится как обычно у GL, снизу вверх: при сборке кадра она выводится с переворотом.
import * as THREE from 'three'
import { colorAt, numAt, vecAt } from '../lib/anim'
import { cameraWorldMatrix, projMatrix, toScreen, v3, viewMatrix, type CamPose } from '../lib/space'
import { applyMat4, mulMat4, parentMat4, type Mat4 } from '../lib/transform'
import type { Clip, LightClip, ModelEnv, Project, Vec3 } from '../lib/types'
import { BLUR_FS, BLUR_VS, MAX_KEYS, MAX_SAMPLES, type BlurPlan } from './motionBlur'
import { ribbonLocal, type Ribbon } from '../lib/carousel/ribbon'
import { ringPoint, type TextRing } from './textRing'
import type { DepthField } from '../lib/depth'
import { SHADE_GLSL } from './depthShade'
import { ModelEnvs } from './modelEnv'
import { ContactShadow } from './contactShadow'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { modelData } from '../lib/model3d'
import { modelDepthMaterial, modelMaterial, modelShadeUniforms } from './modelMaterial'

export interface SpaceItem {
  clip: Clip
  tex: THREE.Texture
  x0: number
  y0: number
  x1: number
  y1: number
  m4: Mat4
  opacity: number
  opaque: boolean
  bend?: [number, number]
  ribbon?: { data: Ribbon; frame: Mat4; ink: [number, number] }
  ring?: TextRing
  /** Вырезанный объект рядом с кольцом, 3D-линией или текстом на ней: закрывает то, что за его плоскостью по глубине */
  subject?: { tex: THREE.Texture; opacity: number; m4: Mat4; x0: number; y0: number; x1: number; y1: number }
  /** Линия с глубиной на плоскости к камере: покрытие (доля длины в A и G) и во сколько раз точка на доле дальше плоскости */
  depth?: { cover: THREE.Texture; table: THREE.Texture; x0: number; y0: number; x1: number; y1: number }
  /**
   * Буквы на 3D-линии: у каждой буквы своя клетка растра. position — место в растре (доли квада),
   * place — где эта точка в слое (доли квада по X и Y, Z в единицах слоя), normal — в единицах слоя.
   */
  curve?: { key: string; uv: Float32Array; place: Float32Array; normal: Float32Array; alpha: Float32Array; index: Uint32Array }
  /** Движется при открытом затворе: рисуется шейдером смаза */
  blur?: BlurPlan | null
  /** Блок «Глубина»: темнее и туман вдали, ярче вблизи — по мировой Z пикселя между near и far */
  /** Яркость карточки карусели («Выделить главную») */
  dim?: number
  shade?: Pick<DepthField, 'near' | 'far' | 'dark' | 'fog' | 'fogColor' | 'bright'> | null
  /** 3D-модель: вместо плоскости — копия сцены файла */
  model?: ModelPlace
}

/** Модель в кадре: всё, что зависит от времени, посчитано заранее — сцена не хранит состояния между кадрами. */
export interface ModelPlace {
  asset: string
  /** Из нормированной модели в мир, вместе с поворотом на месте и подъёмом над полом */
  matrix: Mat4
  /** Система пола без подъёма: мировые оси либо оси слоя, всегда без поворота на месте */
  base: Mat4
  /** Окружение: какое, сила, поворот в градусах */
  env: { kind: ModelEnv; amount: number; turn: number }
  /** Анимация файла и её секунда */
  anim: { name: string; time: number } | null
  /** Пол с контактной тенью: плотность, мягкость 0…1, подъём модели в долях её размера */
  floor: { density: number; soft: number; lift: number } | null
}

export interface SpaceContext {
  pose: CamPose
  project: Project
  /** Окно вывода в пикселях проекта: в свободном виде шире кадра */
  size: { width: number; height: number }
  W: number
  H: number
  clips: Clip[]
  time: number
  /** Свет, активный в этом кадре */
  active: LightClip[]
  /** Сетка пола: только в редакторе */
  grid: boolean
  /** Предел сэмплов смаза: снижается только на воспроизведении */
  blurMax?: number
  /** Цель шире кадра: запас за кадром для эффектов папки. Кадр внутри неё прежний до байта */
  view?: FrameView
}

/** Окно вывода с запасом за кадром: w×h пикселей цели, кадр W×H лежит в нём с отступом ox, oy (сверху вниз). Отступы чётные: шум тени чередуется по пикселям 2×2 */
export interface FrameView {
  w: number
  h: number
  ox: number
  oy: number
}

/**
 * Мягкая тень: сначала пробы по всему диску; все согласны — точка целиком в тени или на свету, и этого хватает.
 * В полутени — полный набор. Узор поворачивается по пикселям, поэтому вместо полос лёгкий шум, а его убирает усреднение по квадрату 2×2.
 */
const SHADOW_PROBES = 16
const SHADOW_TAPS = 64
/**
 * Шаг глубины между соседями по стопке, в единицах NDC: совпавшие плоскости не мерцают, верхняя выигрывает.
 * Смаз сравнивает свою глубину, посчитанную в шейдере, с картой глубины: шум этого сравнения около 3e-7 в окне,
 * MSAA у совпавших наклонённых квадов разного размера требует большего запаса: 2e-6 прятали текст при X=37,73°,
 * Z=12,348. 2e-5 отделяет их и в этой сцене; геометрия и положение слоёв остаются прежними.
 */
const STACK_BIAS = 2e-5
const SHADOW_MAP = 2048

/**
 * Плавная тень: фильтр Three.js с большим числом выборок. Все приёмники — плоскости, поэтому глубина в каждой выборке
 * считается по плоскости приёмника: широкое размытие на скользящем свете не даёт самозатенения.
 */
function softShadowChunk() {
  // Соседи по квадрату 2×2 через производные: шум вдвое меньше и ничего не стоит. Только на широкой полутени: на узкой склон крутой, ступени по 2 пикселя заметнее шума
  const quad = (across: string) => `
				vec2 quad = mod( floor( gl_FragCoord.xy ), 2.0 ) - 0.5;
				shadow -= smoothstep( 10.0, 40.0, ${across} ) * ( dFdx( shadow ) * quad.x + dFdy( shadow ) * quad.y );`
  const adaptive = (loop: (n: number) => string) => `
				shadow = 0.0;
				${loop(SHADOW_PROBES)}
				if ( shadow > 0.001 && shadow < ${SHADOW_PROBES}.0 - 0.001 ) {
					shadow = 0.0;
					${loop(SHADOW_TAPS)}
					shadow /= ${SHADOW_TAPS}.0;
				} else {
					shadow /= ${SHADOW_PROBES}.0;
				}`
  let c = THREE.ShaderChunk.shadowmap_pars_fragment
  c = c.replace(
    /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5, phi \)[\s\S]*?\) \* 0\.2;/,
    `vec3 ddx = dFdx( shadowCoord.xyz );
				vec3 ddy = dFdy( shadowCoord.xyz );
				float det = ddx.x * ddy.y - ddx.y * ddy.x;
				vec2 grad = abs( det ) > 1e-14 ? vec2( ddy.y * ddx.z - ddx.y * ddy.z, ddx.x * ddy.z - ddy.x * ddx.z ) / det : vec2( 0.0 );
				// Сравнение идёт по четырём соседним текселям карты: на наклоне их глубина расходится
				float slope = ( abs( grad.x ) + abs( grad.y ) ) * max( texelSize.x, texelSize.y ) * 1.5;
				${adaptive(
          (n) => `for ( int i = 0; i < ${n}; i ++ ) {
					vec2 off = vogelDiskSample( i, ${n}, phi ) * radius;
					shadow += texture( shadowMap, vec3( shadowCoord.xy + off, shadowCoord.z + dot( off, grad ) - slope ) );
				}`,
        )}
				${quad('radius.x / max( fwidth( shadowCoord.x ), 1e-7 )')}`,
  )
  c = c.replace(
    /for \( int i = 0; i < 5; i \+\+ \) \{\s*vec2 offset = vogelDiskSample\( i, 5, phi \);[\s\S]*?shadow \*= 0\.2;/,
    `vec3 planeN = normalize( cross( dFdx( lightToPosition ), dFdy( lightToPosition ) ) );
			float planeD = dot( planeN, lightToPosition );
			${adaptive(
        (n) => `for ( int i = 0; i < ${n}; i ++ ) {
				vec2 offset = vogelDiskSample( i, ${n}, phi );
				vec3 direction = bd3D + ( tangent * offset.x + bitangent * offset.y ) * texelSize;
				vec3 absDirection = abs( direction );
				float den = dot( planeN, direction );
				float along = abs( den ) > 1e-4 ? max( planeD / den, 1e-3 ) : lightDistance;
				float dp = depthA + depthB * ( lightDistance / along ) / max( max( absDirection.x, absDirection.y ), absDirection.z );
				shadow += texture( shadowMap, vec4( direction, dp ) );
			}`,
      )}
			${quad('texelSize / max( length( fwidth( bd3D ) ), 1e-7 )')}`,
  )
  return c
}

let shadowChunk: string | null = null

interface PlaneUniforms {
  uTex: { value: THREE.Texture | null }
  uOpacity: { value: number }
  uDim: { value: number }
  uOpaque: { value: boolean }
  uLit: { value: boolean }
  uExpand: { value: THREE.Vector2 }
  uBias: { value: number }
  /** Плоскость рисуется смазом: сама она только отбрасывает тень */
  uHide: { value: boolean }
  /** Запекание освещённого вида в свою текстуру: вершины — по развёртке, разделения на проходы нет */
  uBake: { value: boolean }
  uBend: { value: THREE.Vector2 }
  uSize: { value: THREE.Vector2 }
  uRibbon: { value: boolean }
  uJoined: { value: boolean }
  uSeamRange: { value: THREE.Vector2 }
  uPath: { value: THREE.Vector3[] }
  uBin: { value: THREE.Vector3[] }
  uRibbonWidth: { value: number }
  uRibbonFrame: { value: THREE.Matrix4 }
  uRibbonInv: { value: THREE.Matrix4 }
  uRing: { value: boolean }
  uRingShape: { value: THREE.Vector3 }
  uOrigin: { value: THREE.Vector2 }
  uRingBack: { value: number }
  uOcclude: { value: boolean }
  uSubject: { value: THREE.Texture | null }
  uSubjectInv: { value: THREE.Matrix3 }
  /** Плоскость объекта в координатах камеры: нормаль и сдвиг */
  uSubjectPlane: { value: THREE.Vector4 }
  uSubjectOpacity: { value: number }
  uTarget: { value: THREE.Vector2 }
  uCurve: { value: boolean }
  uDepthOn: { value: boolean }
  uDepthCover: { value: THREE.Texture | null }
  uDepthTab: { value: THREE.Texture | null }
  uDepthRect: { value: THREE.Vector4 }
  uShadeOn: { value: boolean }
  uShadeZ: { value: THREE.Vector2 }
  uShade: { value: THREE.Vector3 }
  uFogColor: { value: THREE.Vector4 }
  uInk: { value: THREE.Vector2 }
}


const RIBBON_POSITION = /* glsl */ `
uniform bool uRibbon;
uniform vec3 uPath[49], uBin[49];
uniform float uRibbonWidth;
uniform mat4 uRibbonFrame, uRibbonInv;
vec3 ribbonPosition(vec3 p) {
  vec3 along = (uRibbonFrame * vec4(p, 1.0)).xyz;
  float q = (along.x / uRibbonWidth + 0.5) * 48.0;
  int i = int(clamp(floor(q), 0.0, 47.0));
  float f = q - float(i);
  vec3 b = mix(uBin[i], uBin[i+1], f);
  vec3 n = normalize(cross(uPath[i+1] - uPath[i], b));
  vec3 v = mix(uPath[i], uPath[i+1], f) + b * along.y + n * along.z;
  return (uRibbonInv * vec4(v, 1.0)).xyz;
}`

const RING_POSITION = /* glsl */ `
vec3 ringPosition( vec2 uv ) {
  vec2 coord = ( uv - 0.5 ) * uSize + uOrigin;
  float a = coord.x / uRingShape.x + uRingShape.z;
  float z = -uRingShape.x * cos( a ), ct = cos( uRingShape.y ), st = sin( uRingShape.y );
  vec3 p = vec3( uRingShape.x * sin( a ), coord.y * ct - z * st, coord.y * st + z * ct );
  return vec3( ( p.xy - uOrigin ) / uSize + 0.5, p.z );
}`

/** Материал плоскости: Lambert Three.js, но картинка премультиплирована, край сглажен покрытием, без освещения — как есть. */
function planeMaterial(u: PlaneUniforms, solid: boolean, bent = false) {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: solid ? 0.5 : 0 })
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uSolid: { value: solid } })
    shadowChunk ??= softShadowChunk()
    sh.vertexShader =
      /* glsl */ `
      uniform vec2 uExpand;
      uniform float uBias;
      uniform bool uBake;
      varying vec2 vQuadUv;
      varying float vRingDepth;
      varying float vCurveAlpha;
      varying float vDepthW;
      ` +
      sh.vertexShader
        // Квад шире на полтора пикселя: край сглаживается покрытием в пиксельном шейдере, как у 2D-слоёв
        .replace('#include <begin_vertex>', 'vec3 transformed = vec3( mix( -uExpand, vec2( 1.0 ) + uExpand, position.xy ), 0.0 ); vRingDepth = 0.0; vCurveAlpha = 1.0; vQuadUv = transformed.xy;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n vDepthW = ( modelMatrix * vec4( transformed, 1.0 ) ).z;\n gl_Position.z -= uBias * gl_Position.w;\n if ( uBake ) gl_Position = vec4( position.xy * 2.0 - 1.0, 0.0, 1.0 );')
    if (bent) {
      sh.vertexShader = /* glsl */ `uniform vec2 uBend, uSize, uOrigin; uniform bool uRing, uCurve; uniform vec3 uRingShape; attribute vec3 aCurve; attribute float aCurveAlpha;\n${RING_POSITION}\n${RIBBON_POSITION}\n` + sh.vertexShader
        .replace('vQuadUv = transformed.xy;', /* glsl */ `
          vQuadUv = transformed.xy;
          vec2 c = ( transformed.xy - 0.5 ) * uSize;
          if ( abs( uBend.x ) > 1e-5 ) {
            float r = uSize.x / uBend.x, a = c.x / r;
            c.x = r * sin( a );
            transformed.z += r * ( 1.0 - cos( a ) );
          }
          if ( abs( uBend.y ) > 1e-5 ) {
            float r = uSize.y / uBend.y, a = c.y / r;
            c.y = r * sin( a );
            transformed.z += r * ( 1.0 - cos( a ) );
          }
          transformed.xy = c / uSize + 0.5;
          if ( uRing ) {
            vec2 coord = ( vQuadUv - 0.5 ) * uSize + uOrigin;
            float ct = cos( uRingShape.y ), st = sin( uRingShape.y );
            transformed = ringPosition( vQuadUv );
            vec3 center = vec3( ( vec2( 0.0, coord.y * ct ) - uOrigin ) / uSize + 0.5, coord.y * st );
            vRingDepth = -( modelViewMatrix * vec4( transformed - center, 0.0 ) ).z;
          }
          if (uRibbon) transformed = ribbonPosition(transformed);
          // Буква на 3D-линии: клетка растра стоит на своём месте кривой целиком, без растяжения
          if ( uCurve ) {
            vQuadUv = position.xy;
            transformed = aCurve;
            vCurveAlpha = aCurveAlpha;
          }
        `)
        .replace('#include <beginnormal_vertex>', /* glsl */ `
          #include <beginnormal_vertex>
          vec2 a = ( mix( -uExpand, vec2( 1.0 ) + uExpand, position.xy ) - 0.5 ) * uBend;
          objectNormal = vec3( -sin( a.x ) * cos( a.y ), -sin( a.y ) * cos( a.x ), -cos( a.x ) * cos( a.y ) );
          // Матрица квада растягивает X/Y, а глубина уже в единицах слоя
          objectNormal.xy *= uSize;
          if ( uRing ) {
            float a = ( ( position.x - 0.5 ) * uSize.x + uOrigin.x ) / uRingShape.x + uRingShape.z;
            objectNormal = vec3( sin( a ) * uSize.x, cos( a ) * sin( uRingShape.y ) * uSize.y, -cos( a ) * cos( uRingShape.y ) );
          }
          if (uRibbon) {
            vec3 p = vec3(position.xy, 0.0);
            vec3 dx = ribbonPosition(p + vec3(0.0001, 0.0, 0.0)) - ribbonPosition(p - vec3(0.0001, 0.0, 0.0));
            vec3 dy = ribbonPosition(p + vec3(0.0, 0.0001, 0.0)) - ribbonPosition(p - vec3(0.0, 0.0001, 0.0));
            objectNormal = normalize(cross(dy, dx));
          }
          if ( uCurve ) objectNormal = vec3( normal.xy * uSize, normal.z );
        `)
    }
    sh.fragmentShader =
      /* glsl */ `
      precision highp sampler2D;
      varying vec2 vQuadUv;
      uniform sampler2D uTex;
      uniform float uOpacity;
      uniform float uDim;
      uniform bool uOpaque, uLit, uSolid, uHide, uBake, uJoined;
      uniform vec2 uSeamRange;
      varying float vRingDepth;
      uniform float uRingBack;
      uniform bool uOcclude;
      uniform sampler2D uSubject;
      uniform mat3 uSubjectInv;
      uniform vec4 uSubjectPlane;
      uniform float uSubjectOpacity;
      uniform vec2 uTarget;
      varying float vCurveAlpha;
      uniform bool uDepthOn;
      uniform sampler2D uDepthCover, uDepthTab;
      uniform vec4 uDepthRect;
      uniform vec2 uInk, uExpand;
      varying float vDepthW;
      ${SHADE_GLSL}
      ` +
      sh.fragmentShader
        .replace('#include <shadowmap_pars_fragment>', shadowChunk)
        // При запекании квад лежит в цели развёрткой и gl_FrontFacing уже не про камеру: сторону задаёт положение камеры относительно плоскости
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n if ( uBake ) normal = normalize( vNormal ) * ( dot( vNormal, vViewPosition ) < 0.0 ? - 1.0 : 1.0 );')
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec2 w = max( fwidth( vQuadUv ), vec2( 1e-6 ) );
          vec2 cov = clamp( ( 0.5 - abs( vQuadUv - 0.5 ) ) / w + 0.5, 0.0, 1.0 );
          float edge = (uJoined ? 1.0 : cov.x) * cov.y;
          if ( edge <= 0.0 ) discard;
          // Сомкнутая лента: запас эффектов за краем карточки лёг бы на соседку
          if ( uJoined && ( vQuadUv.x < uInk.x - uExpand.x || vQuadUv.x > uInk.y + uExpand.x ) ) discard;
          // В растре фигуры есть прозрачный запас: на сомкнутом стыке продолжаем цвет изнутри края.
          vec2 texUv = vQuadUv;
          if (uJoined) texUv.x = clamp(texUv.x, uSeamRange.x, uSeamRange.y);
          vec4 tx = texture2D( uTex, texUv );
          if ( uOpaque ) tx.a = 1.0;
          tx *= uOpacity * edge * vCurveAlpha;
          if ( vRingDepth > 0.0 ) tx *= uRingBack;
          if ( uOcclude ) {
            vec3 seen = - vViewPosition;
            // Линия с глубиной лежит на плоскости к камере: настоящая точка на том же луче, во столько раз дальше
            if ( uDepthOn ) {
              vec4 c = texture2D( uDepthCover, vQuadUv * uDepthRect.xy + uDepthRect.zw );
              seen *= texture2D( uDepthTab, vec2( c.r >= c.b ? c.a : c.g, 0.5 ) ).r;
            }
            // Сторона плоскости объекта: камера в начале координат, у неё знак uSubjectPlane.w. Пересечение сглажено на пиксель
            float side = ( dot( uSubjectPlane.xyz, seen ) + uSubjectPlane.w ) * sign( uSubjectPlane.w );
            float behind = clamp( 0.5 - side / max( fwidth( side ), 1e-6 ), 0.0, 1.0 );
            vec3 q = uSubjectInv * vec3( gl_FragCoord.xy / uTarget * 2.0 - 1.0, 1.0 );
            vec2 uv = q.xy / q.z;
            if ( behind > 0.0 && all( greaterThanEqual( uv, vec2( 0.0 ) ) ) && all( lessThanEqual( uv, vec2( 1.0 ) ) ) ) tx *= 1.0 - behind * uSubjectOpacity * texture2D( uSubject, uv ).a;
          }
          tx = depthShade( tx, vDepthW );
          tx.rgb *= uDim;
          if ( uHide ) discard;
          // Непрозрачное — с записью глубины, мягкие края и прозрачность — отдельно, сзади вперёд
          if ( !uBake && uSolid != ( tx.a >= 0.998 ) ) discard;
          diffuseColor = tx;
          `,
        )
        .replace('vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;', 'vec3 outgoingLight = uLit ? reflectedLight.directDiffuse + reflectedLight.indirectDiffuse : diffuseColor.rgb;')
  }
  m.customProgramCacheKey = () => bent ? 'studiox-plane-bent' : 'studiox-plane'
  if (solid) {
    m.blending = THREE.NoBlending
  } else {
    m.transparent = true
    m.depthWrite = false
    m.blending = THREE.CustomBlending
    m.blendEquation = THREE.AddEquation
    m.blendSrc = THREE.OneFactor
    m.blendDst = THREE.OneMinusSrcAlphaFactor
    m.blendSrcAlpha = THREE.OneFactor
    m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor
  }
  return m
}

interface Plane {
  u: PlaneUniforms
  solid: THREE.Mesh
  soft: THREE.Mesh
  solidBent: THREE.Mesh | null
  softBent: THREE.Mesh | null
  /** Смаз: заводится, только когда понадобился */
  blur: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial> | null
  bake: THREE.WebGLRenderTarget | null
  /** Сетка букв на 3D-линии: своя у слоя, пересобирается при смене раскладки */
  curve: { geo: THREE.BufferGeometry; key: string } | null
}

/** Копия модели у слоя: геометрия и текстуры общие с файлом, материалы свои — у каждого слоя своё окружение и прозрачность. */
interface ModelInst {
  asset: string
  root: THREE.Group
  /** Копия сцены файла: на ней играет анимация */
  scene: THREE.Object3D
  meshes: THREE.Mesh[]
  mats: { m: THREE.Material; depth: THREE.MeshDepthMaterial; opacity: number; transparent: boolean; depthWrite: boolean }[]
  shade: ReturnType<typeof modelShadeUniforms>
  /** Проигрыватель анимации у каждого слоя свой: одна модель в двух слоях с разным временем не мешает себе */
  mixer: THREE.AnimationMixer | null
  action: THREE.AnimationAction | null
  env: ModelEnv | null
  floor: ContactShadow | null
}

interface LightRes {
  type: LightClip['lightType']
  light: THREE.AmbientLight | THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight
}

export class SpaceRenderer {
  private scene = new THREE.Scene()
  private persp = new THREE.PerspectiveCamera()
  private offset = new THREE.Matrix4()
  private geo: THREE.BufferGeometry
  private geoFine: THREE.BufferGeometry
  private geoRing: THREE.BufferGeometry
  private planes = new Map<string, Plane>()
  private models = new Map<string, ModelInst>()
  private envs: ModelEnvs
  /** Отступ точки модели вдоль нормали при чтении тени: широкая мягкая тень иначе затеняет кривую поверхность саму собой */
  private modelBias = { value: 0 }
  private lights = new Map<string, LightRes>()
  private grid: THREE.LineSegments | null = null
  /** Глубина непрозрачного для смаза: читается в шейдере. По размеру цели: кадр и окно с запасом бывают в одном кадре */
  private depthRTs = new Map<string, THREE.WebGLRenderTarget>()
  private gridKey = ''
  /** Свободные цели по размеру. Размер, не нужный целый кадр, освобождается в trim */
  private targets = new Map<string, THREE.WebGLRenderTarget[]>()
  private used = new Set<string>()
  private modelDepths = new Map<string, THREE.WebGLRenderTarget>()

  constructor(private three: THREE.WebGLRenderer) {
    const r = three
    this.envs = new ModelEnvs(three)
    r.shadowMap.enabled = true
    r.shadowMap.type = THREE.PCFShadowMap
    this.persp.matrixAutoUpdate = false
    this.persp.matrixWorldAutoUpdate = false
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2))
    // Лицевая сторона смотрит на камеру: она в отрицательном Z
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]), 3))
    geo.setIndex([0, 2, 1, 2, 3, 1])
    this.geo = geo
    const pos: number[] = [], uv: number[] = [], normal: number[] = [], index: number[] = []
    for (let y = 0; y <= 48; y++) for (let x = 0; x <= 48; x++) {
      pos.push(x / 48, y / 48, 0)
      uv.push(x / 48, y / 48)
      normal.push(0, 0, -1)
      if (x < 48 && y < 48) {
        const i = y * 49 + x
        index.push(i, i + 49, i + 1, i + 49, i + 50, i + 1)
      }
    }
    this.geoFine = new THREE.BufferGeometry()
    this.geoFine.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    this.geoFine.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    this.geoFine.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    this.geoFine.setIndex(index)
    const ring = new THREE.PlaneGeometry(1, 1, 512, 4)
    const rp = ring.getAttribute('position'), ru = ring.getAttribute('uv')
    for (let i = 0; i < rp.count; i++) rp.setXYZ(i, ru.getX(i), ru.getY(i), 0)
    this.geoRing = ring
  }

  // ---------------- плоскости ----------------

  private plane(id: string): Plane {
    let p = this.planes.get(id)
    if (p) return p
    const u: PlaneUniforms = {
      uTex: { value: null },
      uOpacity: { value: 1 },
      uDim: { value: 1 },
      uOpaque: { value: false },
      uLit: { value: false },
      uExpand: { value: new THREE.Vector2() },
      uBias: { value: 0 },
      uHide: { value: false },
      uBake: { value: false },
      uBend: { value: new THREE.Vector2() },
      uSize: { value: new THREE.Vector2() },
      uRibbon: { value: false },
      uJoined: { value: false },
      uSeamRange: { value: new THREE.Vector2(0, 1) },
      uPath: { value: Array.from({ length: 49 }, () => new THREE.Vector3()) },
      uBin: { value: Array.from({ length: 49 }, () => new THREE.Vector3(0, 1, 0)) },
      uRibbonWidth: { value: 1 },
      uRibbonFrame: { value: new THREE.Matrix4() },
      uRibbonInv: { value: new THREE.Matrix4() },
      uRing: { value: false },
      uRingShape: { value: new THREE.Vector3() },
      uOrigin: { value: new THREE.Vector2() },
      uRingBack: { value: 1 },
      uOcclude: { value: false },
      uSubject: { value: null },
      uSubjectInv: { value: new THREE.Matrix3() },
      uSubjectPlane: { value: new THREE.Vector4() },
      uSubjectOpacity: { value: 1 },
      uTarget: { value: new THREE.Vector2() },
      uCurve: { value: false },
      uDepthOn: { value: false },
      uDepthCover: { value: null },
      uDepthTab: { value: null },
      uDepthRect: { value: new THREE.Vector4(1, 1, 0, 0) },
      uShadeOn: { value: false },
      uShadeZ: { value: new THREE.Vector2() },
      uShade: { value: new THREE.Vector3() },
      uFogColor: { value: new THREE.Vector4() },
      uInk: { value: new THREE.Vector2(0, 1) },
    }
    const mesh = (m: THREE.Material) => {
      const o = new THREE.Mesh(this.geo, m)
      o.frustumCulled = false
      o.matrixAutoUpdate = false
      o.matrixWorldAutoUpdate = false
      this.scene.add(o)
      return o
    }
    const solid = mesh(planeMaterial(u, true))
    const soft = mesh(planeMaterial(u, false))
    p = { u, solid, soft, solidBent: null, softBent: null, blur: null, bake: null, curve: null }
    this.planes.set(id, p)
    return p
  }

  private bendMeshes(p: Plane) {
    if (p.solidBent) return
    // Плоский меш остаётся невидимым отбрасывателем тени
    const u = { ...p.u, uHide: { value: false } }
    const mesh = (solid: boolean) => {
      const o = new THREE.Mesh(this.geoFine, planeMaterial(u, solid, true))
      o.frustumCulled = false
      o.matrixAutoUpdate = false
      o.matrixWorldAutoUpdate = false
      this.scene.add(o)
      return o
    }
    p.solidBent = mesh(true)
    p.softBent = mesh(false)
    for (const m of [new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5, side: THREE.DoubleSide }), new THREE.MeshDistanceMaterial({ alphaTest: 0.5, side: THREE.DoubleSide })]) {
      m.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, p.u)
        sh.vertexShader = `uniform vec2 uSize, uOrigin; uniform vec3 uRingShape; uniform bool uCurve; attribute vec3 aCurve;\n${RING_POSITION}\n${RIBBON_POSITION}\n` + sh.vertexShader
        sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = uRibbon ? ribbonPosition(vec3(position.xy, 0.0)) : uCurve ? aCurve : ringPosition( position.xy );')
      }
      m.customProgramCacheKey = () => 'studiox-bent-shadow'
      if (m instanceof THREE.MeshDepthMaterial) p.solidBent.customDepthMaterial = m
      else p.solidBent.customDistanceMaterial = m
    }
  }

  /** Сетка букв на 3D-линии: пересобирается только при новой раскладке, иначе обновляются её числа. */
  private curveGeo(p: Plane, c: NonNullable<SpaceItem['curve']>) {
    if (p.curve?.key === c.key) return p.curve.geo
    const count = c.alpha.length
    let geo = p.curve?.geo
    if (!geo || geo.getAttribute('aCurveAlpha').count !== count || geo.getIndex()!.count !== c.index.length) {
      geo?.dispose()
      geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
      geo.setAttribute('aCurve', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
      geo.setAttribute('aCurveAlpha', new THREE.BufferAttribute(new Float32Array(count), 1))
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(c.index.length), 1))
    }
    const position = geo.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < count; i++) position.setXYZ(i, c.uv[i * 2], c.uv[i * 2 + 1], 0)
    ;(geo.getAttribute('uv') as THREE.BufferAttribute).copyArray(c.uv)
    ;(geo.getAttribute('normal') as THREE.BufferAttribute).copyArray(c.normal)
    ;(geo.getAttribute('aCurve') as THREE.BufferAttribute).copyArray(c.place)
    ;(geo.getAttribute('aCurveAlpha') as THREE.BufferAttribute).copyArray(c.alpha)
    geo.getIndex()!.copyArray(c.index)
    for (const name of ['position', 'uv', 'normal', 'aCurve', 'aCurveAlpha']) geo.getAttribute(name).needsUpdate = true
    geo.getIndex()!.needsUpdate = true
    p.curve = { geo, key: c.key }
    return geo
  }

  /** Смаз плоскости: квад на весь её путь, в общей очереди мягких плоскостей. */
  private blurMesh(p: Plane) {
    if (p.blur) return p.blur
    const m = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BLUR_VS,
      fragmentShader: BLUR_FS,
      uniforms: {
        uTex: { value: null },
        uDepthTex: { value: null },
        uInv: { value: new Float32Array(MAX_KEYS * 9) },
        uRow: { value: new Float32Array(MAX_KEYS * 3) },
        uOp: { value: new Float32Array(MAX_KEYS) },
        uK: { value: 2 },
        uKT: { value: 0 },
        uNow: { value: 1 },
        uTau: { value: new THREE.Vector2() },
        uDensity: { value: 1 },
        uMax: { value: MAX_SAMPLES },
        uPx: { value: new THREE.Vector2() },
        uDepthAB: { value: new THREE.Vector2() },
        uBias: { value: 0 },
        uH: { value: 1 },
        uShift: { value: new THREE.Vector2() },
        uOpMean: { value: 1 },
        uOpaque: { value: false },
        uBox: { value: new THREE.Vector4() },
        uShadeOn: { value: false },
        uShadeZ: { value: new THREE.Vector2() },
        uShade: { value: new THREE.Vector3() },
        uFogColor: { value: new THREE.Vector4() },
        uShadeZc: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    })
    const o = new THREE.Mesh(this.geo, m)
    o.frustumCulled = false
    o.matrixAutoUpdate = false
    o.matrixWorldAutoUpdate = false
    this.scene.add(o)
    p.blur = o
    return o
  }

  /**
   * Перед главным проходом, если что-то смазывается: глубина непрозрачного (заодно обновляется карта теней)
   * и освещённый вид каждой смазанной плоскости на момент кадра: и размытие, и след потом идут по этой текстуре.
   */
  private beforeBlur(blurred: SpaceItem[], cam: THREE.Camera, W: number, H: number, lit: boolean) {
    const r = this.three
    const key = `${W}x${H}`
    this.used.add(key)
    let depthRT = this.depthRTs.get(key)
    if (!depthRT) {
      depthRT = new THREE.WebGLRenderTarget(W, H, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false, depthTexture: new THREE.DepthTexture(W, H, THREE.UnsignedIntType), colorSpace: THREE.NoColorSpace })
      this.depthRTs.set(key, depthRT)
    }
    const planes = [...this.planes.values()]
    const shown = [...planes.flatMap((p) => [p.soft, p.solid, ...(p.solidBent ? [p.solidBent, p.softBent!] : []), ...(p.blur ? [p.blur] : [])]), ...[...this.models.values()].map((m) => m.root)].map((o) => [o, o.visible] as const)
    const gridOn = this.grid?.visible ?? false
    for (const p of this.planes.values()) {
      p.soft.visible = false
      if (p.softBent) p.softBent.visible = false
      if (p.blur) p.blur.visible = false
    }
    if (this.grid) this.grid.visible = false
    r.setRenderTarget(depthRT)
    r.setClearColor(0x000000, 0)
    r.clear(true, true, false)
    r.render(this.scene, cam)
    // Карта теней уже свежая
    r.shadowMap.autoUpdate = false
    for (const it of blurred) {
      const pl = this.plane(it.clip.id)
      const receives = lit && it.clip.material.receivesLight
      pl.blur!.material.uniforms.uTex.value = it.tex
      if (!receives) continue
      const w = Math.min(2048, Math.max(16, Math.ceil(it.blur!.px[0])))
      const h = Math.min(2048, Math.max(16, Math.ceil(it.blur!.px[1])))
      if (!pl.bake || pl.bake.width !== w || pl.bake.height !== h) {
        pl.bake?.dispose()
        pl.bake = new THREE.WebGLRenderTarget(w, h, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false, colorSpace: THREE.NoColorSpace })
      }
      for (const p of this.planes.values()) {
        p.solid.visible = false
        p.soft.visible = false
        if (p.solidBent) p.solidBent.visible = p.softBent!.visible = false
      }
      for (const m of this.models.values()) m.root.visible = false
      pl.soft.visible = true
      const expand = pl.u.uExpand.value.clone()
      const opacity = pl.u.uOpacity.value
      pl.u.uExpand.value.set(0, 0)
      // Непрозрачность по выдержке считает смаз: в запечённом виде её нет
      pl.u.uOpacity.value = 1
      pl.u.uBake.value = true
      pl.u.uHide.value = false
      r.setRenderTarget(pl.bake)
      r.clear(true, false, false)
      r.render(this.scene, cam)
      pl.u.uBake.value = false
      pl.u.uHide.value = true
      pl.u.uExpand.value.copy(expand)
      pl.u.uOpacity.value = opacity
      pl.blur!.material.uniforms.uTex.value = pl.bake.texture
      pl.blur!.material.uniforms.uOpaque.value = false
    }
    for (const [o, v] of shown) o.visible = v
    if (this.grid) this.grid.visible = gridOn
  }

  private removePlane(id: string, p: Plane) {
    this.scene.remove(p.solid, p.soft)
    ;(p.solid.material as THREE.Material).dispose()
    ;(p.soft.material as THREE.Material).dispose()
    for (const o of [p.solidBent, p.softBent]) if (o) {
      this.scene.remove(o)
      ;(o.material as THREE.Material).dispose()
      o.customDepthMaterial?.dispose()
      o.customDistanceMaterial?.dispose()
    }
    if (p.blur) {
      this.scene.remove(p.blur)
      p.blur.material.dispose()
    }
    p.bake?.dispose()
    p.curve?.geo.dispose()
    this.planes.delete(id)
  }

  // ---------------- модели ----------------

  private model(id: string, asset: string): ModelInst | null {
    const have = this.models.get(id)
    if (have?.asset === asset) return have
    if (have) this.removeModel(id, have)
    const data = modelData(asset)
    if (!data) return null
    const root = new THREE.Group()
    root.matrixAutoUpdate = false
    // Обычный clone оставляет кости у оригинала: модель со скелетом рисовалась бы позой и местом оригинала
    const scene = cloneSkinned(data.scene)
    scene.matrixAutoUpdate = false
    scene.matrix.copy(data.fit)
    root.add(scene)
    const meshes: THREE.Mesh[] = []
    const mats: ModelInst['mats'] = []
    const shade = modelShadeUniforms()
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.frustumCulled = false
      meshes.push(mesh)
      const list = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((src) => {
        const m = modelMaterial(src, this.modelBias, shade)
        mats.push({ m, depth: modelDepthMaterial(src), opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite })
        return m
      })
      mesh.material = Array.isArray(mesh.material) ? list : list[0]
    })
    this.scene.add(root)
    const inst: ModelInst = { asset, root, scene, meshes, mats, shade, mixer: null, action: null, env: null, floor: null }
    this.models.set(id, inst)
    return inst
  }

  private removeModel(id: string, inst: ModelInst) {
    this.scene.remove(inst.root)
    inst.mixer?.stopAllAction()
    if (inst.floor) {
      this.scene.remove(inst.floor.plane)
      inst.floor.dispose()
    }
    for (const { m, depth } of inst.mats) { m.dispose(); depth.dispose() }
    this.models.delete(id)
  }

  /** Поза анимации файла на заданной секунде. Время задаётся каждый раз заново: прыжок равен проигрыванию подряд. */
  private animate(inst: ModelInst, anim: ModelPlace['anim']) {
    const clip = anim ? modelData(inst.asset)?.animations.find((a) => a.name === anim.name) : undefined
    if (inst.action && inst.action.getClip() !== clip) {
      // Остановка возвращает кости и узлы в позу файла
      inst.action.stop()
      inst.action = null
    }
    if (!clip) return
    if (!inst.action) {
      inst.mixer ??= new THREE.AnimationMixer(inst.scene)
      inst.action = inst.mixer.clipAction(clip).play()
    }
    inst.action.time = anim!.time
    inst.mixer!.update(0)
  }

  /** Модель в кадре: матрица, тени, прозрачность слоя и сила окружения. Возвращает углы рамки в мире. */
  private placeModel(it: SpaceItem, rank: number): Vec3[] {
    const inst = this.model(it.clip.id, it.model!.asset)
    if (!inst) return []
    const place = it.model!
    this.animate(inst, place.anim)
    inst.root.matrix.fromArray(place.matrix)
    inst.root.matrixWorldNeedsUpdate = true
    inst.root.updateMatrixWorld(true)
    inst.root.visible = it.opacity > 0.001
    const casts = it.clip.material.castsShadow && it.opacity > 0.02
    for (const mesh of inst.meshes) {
      mesh.castShadow = casts
      mesh.receiveShadow = it.clip.material.receivesShadow
      mesh.renderOrder = rank
    }
    const fade = it.opacity < 0.999
    const sh = it.shade && (it.shade.dark > 0 || it.shade.fog > 0 || it.shade.bright > 0) ? it.shade : null
    const shadeChanged = inst.shade.uShadeOn.value !== !!sh
    inst.shade.uShadeOn.value = !!sh
    if (sh) {
      inst.shade.uShadeZ.value.set(sh.near, sh.far)
      inst.shade.uShade.value.set(sh.dark, sh.fog, sh.bright)
      inst.shade.uFogColor.value.set(...sh.fogColor)
    }
    const env = this.envs.get(place.env.kind)
    const envChanged = inst.env !== place.env.kind
    inst.env = place.env.kind
    for (const r of inst.mats) {
      const m = r.m as THREE.MeshStandardMaterial
      if ('envMap' in m) {
        // Без окружения у материала другая программа
        if (envChanged) {
          m.envMap = env
          m.needsUpdate = true
        }
        // Окружение повёрнуто: у кадра Y смотрит вниз, а Z — от камеры, у glTF наоборот. «Поворот окружения» — вокруг вертикали
        m.envMapRotation.set(Math.PI, (place.env.turn * Math.PI) / 180, 0)
        m.envMapIntensity = place.env.amount
      }
      m.opacity = r.opacity * it.opacity
      const transparent = r.transparent || fade || !!sh && sh.fog > 0 && sh.fogColor[3] < 1
      if (m.transparent !== transparent || shadeChanged) m.needsUpdate = true
      m.transparent = transparent
      // И при появлении скрытые поверхности остаются скрытыми: без глубины они складывали свет и давали белую вспышку.
      m.depthWrite = r.depthWrite
    }
    const data = modelData(place.asset)!
    if (place.floor && inst.root.visible) {
      inst.floor ??= new ContactShadow()
      if (!inst.floor.plane.parent) this.scene.add(inst.floor.plane)
      inst.floor.plane.visible = true
      inst.floor.plane.renderOrder = rank
      inst.floor.update(this.three, inst.root, place.base, data.size, place.floor.density * it.opacity, place.floor.soft, place.floor.lift)
    } else if (inst.floor) inst.floor.plane.visible = false
    const h = data.size.clone().multiplyScalar(0.5)
    const out: Vec3[] = []
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(applyMat4(it.model!.matrix, sx * h.x, sy * h.y, sz * h.z))
    return out
  }

  // ---------------- свет ----------------

  private makeLight(c: LightClip): LightRes {
    let light: LightRes['light']
    if (c.lightType === 'ambient') light = new THREE.AmbientLight()
    else if (c.lightType === 'directional') light = new THREE.DirectionalLight()
    else if (c.lightType === 'point') light = new THREE.PointLight()
    else light = new THREE.SpotLight()
    this.scene.add(light)
    if ('target' in light) this.scene.add(light.target)
    if ('shadow' in light) {
      light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP)
      light.shadow.autoUpdate = false
    }
    return { type: c.lightType, light }
  }

  private removeLight(id: string, r: LightRes) {
    this.scene.remove(r.light)
    if ('target' in r.light) this.scene.remove(r.light.target)
    r.light.dispose()
    this.lights.delete(id)
  }

  /** Источники заведены заранее на все слои света проекта: неактивный гасится яркостью, иначе его появление даёт перекомпиляцию. */
  private updateLights(ctx: SpaceContext, casters: Vec3[]) {
    const fps = ctx.project.fps || 30
    this.modelBias.value = 0
    const all = ctx.clips.filter((c): c is LightClip => c.kind === 'light')
    for (const [id, r] of this.lights) {
      const c = all.find((x) => x.id === id)
      if (!c || c.lightType !== r.type) this.removeLight(id, r)
    }
    const active = new Set(ctx.active.map((c) => c.id))
    for (const c of all) {
      let r = this.lights.get(c.id)
      if (!r) {
        r = this.makeLight(c)
        this.lights.set(c.id, r)
      }
      const on = active.has(c.id)
      const light = r.light
      // Интенсивность 100% = π у Three.js: освещённая прямо плоскость выглядит как исходная картинка
      light.intensity = on ? Math.PI * numAt(c, 'intensity', ctx.time, fps, 1) : 0
      const col = colorAt(c, 'lightColor', ctx.time, fps)
      light.color.setRGB(col[0], col[1], col[2])
      const wantShadow = c.castShadow && c.lightType !== 'ambient'
      if ('shadow' in light) {
        light.castShadow = wantShadow
        light.shadow.autoUpdate = on && wantShadow
      }
      if (!on || c.lightType === 'ambient') continue
      const pm = parentMat4(ctx.clips, c, ctx.time, fps, ctx.project)
      const pos = vecAt(c, 'position', ctx.time, fps)
      const eye = applyMat4(pm, pos[0], pos[1], pos[2])
      light.position.set(eye[0], eye[1], eye[2])
      let toward: Vec3 = [eye[0], eye[1], eye[2] + 1]
      if (c.lightType !== 'point') {
        const tg = vecAt(c, 'target', ctx.time, fps)
        toward = applyMat4(pm, tg[0], tg[1], tg[2])
        ;(light as THREE.DirectionalLight).target.position.set(toward[0], toward[1], toward[2])
        ;(light as THREE.DirectionalLight).target.updateMatrixWorld()
      }
      light.updateMatrixWorld()
      if (light instanceof THREE.SpotLight) {
        light.angle = (Math.min(170, Math.max(1, numAt(c, 'coneAngle', ctx.time, fps, 60))) * Math.PI) / 360
        light.penumbra = Math.min(1, Math.max(0, numAt(c, 'coneSoft', ctx.time, fps, 0.3)))
        light.decay = 0
      } else if (light instanceof THREE.PointLight) light.decay = 0
      if (wantShadow && 'shadow' in light) this.fitShadow(c, light as THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight, eye, toward, casters, ctx)
    }
  }

  /** Камера тени — по сцене: разрешение карты не тратится на пустоту, единицы — пиксели проекта. */
  private fitShadow(c: LightClip, light: THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight, eye: Vec3, toward: Vec3, pts: Vec3[], ctx: SpaceContext) {
    const fps = ctx.project.fps || 30
    const s = light.shadow
    s.intensity = Math.min(1, Math.max(0, numAt(c, 'shadowDensity', ctx.time, fps, 0.7)))
    const soft = Math.max(0, numAt(c, 'shadowSoft', ctx.time, fps, 12))
    const forward = v3.norm(v3.sub(toward, eye))
    let worldPerTexel: number
    if (light instanceof THREE.DirectionalLight) {
      const cam = s.camera as THREE.OrthographicCamera
      cam.position.copy(light.position)
      cam.lookAt(light.target.position)
      cam.updateMatrixWorld()
      const inv = cam.matrixWorld.clone().invert()
      const q = new THREE.Vector3()
      let [x0, x1, y0, y1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]
      for (const p of pts) {
        q.set(p[0], p[1], p[2]).applyMatrix4(inv)
        x0 = Math.min(x0, q.x)
        x1 = Math.max(x1, q.x)
        y0 = Math.min(y0, q.y)
        y1 = Math.max(y1, q.y)
        z0 = Math.min(z0, q.z)
        z1 = Math.max(z1, q.z)
      }
      if (!pts.length) [x0, x1, y0, y1, z0, z1] = [-1, 1, -1, 1, -1, 1]
      const pad = 0.02 * Math.max(x1 - x0, y1 - y0, 1) + soft * 2
      cam.left = x0 - pad
      cam.right = x1 + pad
      cam.bottom = y0 - pad
      cam.top = y1 + pad
      cam.near = -z1 - pad - 1
      cam.far = -z0 + pad + 1
      cam.updateProjectionMatrix()
      worldPerTexel = Math.max(cam.right - cam.left, cam.top - cam.bottom) / SHADOW_MAP
    } else {
      let near = Infinity
      let far = 0
      let dist = 0
      for (const p of pts) {
        const d = v3.len(v3.sub(p, eye))
        near = Math.min(near, d)
        far = Math.max(far, d)
        dist += Math.abs(v3.dot(v3.sub(p, eye), forward))
      }
      if (!pts.length) [near, far, dist] = [1, 1000, 500]
      else dist /= pts.length
      const cam = s.camera as THREE.PerspectiveCamera
      cam.near = Math.max(1, near * 0.5)
      cam.far = Math.max(cam.near + 1, far * 1.2)
      if (light instanceof THREE.SpotLight) {
        worldPerTexel = (2 * Math.tan(Math.min(1.5, light.angle)) * Math.max(1, dist)) / SHADOW_MAP
        ;(light as THREE.SpotLight).distance = 0
      } else {
        worldPerTexel = (2 * Math.max(1, dist)) / SHADOW_MAP
      }
      cam.updateProjectionMatrix()
    }
    // Мягкость — в пикселях проекта на плоскости: одинаково в любом формате
    s.radius = Math.min(96, Math.max(0.6, soft / Math.max(1e-3, worldPerTexel)))
    this.modelBias.value = Math.max(this.modelBias.value, soft * 0.5 + worldPerTexel * 2)
    // Плоскость не затеняет саму себя: фильтр считает глубину по плоскости приёмника, остаётся запас на точность карты.
    // Смещение вдоль нормали не годится: плоскости двусторонние, с обратной стороны оно уводит точку под плоскость
    s.normalBias = 0
    s.bias = -0.00015
  }

  // ---------------- сетка пола ----------------

  private ensureGrid(p: Project) {
    const key = `${p.width}x${p.height}`
    if (this.grid && this.gridKey === key) return this.grid
    if (this.grid) {
      this.scene.remove(this.grid)
      this.grid.geometry.dispose()
      ;(this.grid.material as THREE.Material).dispose()
    }
    const step = Math.max(p.width, p.height) / 10
    const n = 20
    const cx = p.width / 2
    const y = p.height
    const pos: number[] = []
    const col: number[] = []
    const line = (a: Vec3, b: Vec3, c: [number, number, number]) => {
      pos.push(...a, ...b)
      col.push(...c, ...c)
    }
    for (let i = -n; i <= n; i++) {
      const axisX: [number, number, number] = i === 0 ? [0.28, 0.42, 0.75] : [0.2, 0.2, 0.24]
      const axisZ: [number, number, number] = i === 0 ? [0.72, 0.28, 0.3] : [0.2, 0.2, 0.24]
      line([cx + i * step, y, -n * step], [cx + i * step, y, n * step], axisX)
      line([cx - n * step, y, i * step], [cx + n * step, y, i * step], axisZ)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    const grid = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthWrite: false }))
    grid.frustumCulled = false
    grid.renderOrder = -1
    this.scene.add(grid)
    this.grid = grid
    this.gridKey = key
    return grid
  }

  // ---------------- кадр ----------------

  private acquire(W: number, H: number) {
    const key = `${W}x${H}`
    this.used.add(key)
    return (
      this.targets.get(key)?.pop() ??
      new THREE.WebGLRenderTarget(W, H, {
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 4,
        colorSpace: THREE.NoColorSpace,
      })
    )
  }

  /** Цель с готовой картинкой сцены; вернуть через release. */
  render(items: SpaceItem[], ctx: SpaceContext): THREE.WebGLRenderTarget {
    const { pose, project: p, size, W, H } = ctx
    const view = ctx.view ?? { w: W, h: H, ox: 0, oy: 0 }
    const blurred = items.filter((it) => it.blur && !it.model)
    const used = new Set<string>()
    const kx = W / size.width
    const corners: Vec3[] = []
    const casters: Vec3[] = []
    const litNow = ctx.active.length > 0
    // Что сзади чего: мягкие края рисуются сзади вперёд, у совпавших плоскостей порядок — как в стопке
    const order = items.map((it, i) => {
      const c = it.model ? applyMat4(it.model.matrix, 0, 0, 0) : applyMat4(it.m4, (it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2, 0)
      return { i, depth: toScreen(pose, c, size).depth }
    })
    order.sort((a, b) => (Math.abs(a.depth - b.depth) > 1e-3 ? b.depth - a.depth : a.i - b.i))
    const softRank = new Map(order.map((o, r) => [o.i, r]))
    const modelsUsed = new Set<string>()
    items.forEach((it, i) => {
      used.add(it.clip.id)
      if (it.model) {
        modelsUsed.add(it.clip.id)
        const cs = this.placeModel(it, softRank.get(i)!)
        corners.push(...cs)
        if (it.clip.material.castsShadow || it.clip.material.receivesShadow) casters.push(...cs)
        return
      }
      const pl = this.plane(it.clip.id)
      const bent = !!it.ribbon || !!it.ring || !!it.curve || !!it.bend && !!(it.bend[0] || it.bend[1])
      if (bent) this.bendMeshes(pl)
      if (pl.solidBent) pl.solidBent.geometry = pl.softBent!.geometry = it.curve ? this.curveGeo(pl, it.curve) : it.ring ? this.geoRing : this.geoFine
      const u = pl.u
      u.uTex.value = it.tex
      u.uOpacity.value = it.opacity
      u.uDim.value = it.dim ?? 1
      u.uHide.value = !!it.blur || bent
      u.uBake.value = false
      u.uOpaque.value = it.opaque
      u.uLit.value = litNow && it.clip.material.receivesLight
      u.uBias.value = i * STACK_BIAS
      const sx = it.x1 - it.x0
      const sy = it.y1 - it.y0
      u.uSize.value.set(sx, sy)
      u.uBend.value.set(it.bend?.[0] ?? 0, it.bend?.[1] ?? 0)
      u.uRibbon.value = !!it.ribbon
      u.uJoined.value = !!it.ribbon?.data.joined
      if (it.ribbon) {
        const d = it.ribbon.data
        for (let j = 0; j <= 48; j++) { u.uPath.value[j].fromArray(d.points[j]); u.uBin.value[j].fromArray(d.bins[j]) }
        u.uRibbonWidth.value = d.width
        const image = it.tex.image as { width?: number } | undefined
        const inset = 2 / Math.max(16, image?.width ?? sx)
        u.uSeamRange.value.set((it.ribbon.ink[0] - it.x0) / sx + inset, (it.ribbon.ink[1] - it.x0) / sx - inset)
        u.uInk.value.set((it.ribbon.ink[0] - it.x0) / sx, (it.ribbon.ink[1] - it.x0) / sx)
        u.uRibbonFrame.value.fromArray(mulMat4(it.ribbon.frame, [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, it.x0, it.y0, 0, 1]))
        u.uRibbonInv.value.copy(u.uRibbonFrame.value).invert()
      }
      u.uRing.value = !!it.ring
      u.uRingShape.value.set(it.ring?.radius ?? 1, it.ring?.tilt ?? 0, it.ring?.rotation ?? 0)
      u.uRingBack.value = it.ring?.back ?? 1
      u.uOrigin.value.set((it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2)
      u.uCurve.value = !!it.curve
      u.uOcclude.value = !!it.subject
      u.uSubject.value = it.subject?.tex ?? null
      u.uTarget.value.set(view.w, view.h)
      const sh = it.shade && (it.shade.dark > 0 || it.shade.fog > 0 || it.shade.bright > 0) ? it.shade : null
      u.uShadeOn.value = !!sh
      if (sh) {
        u.uShadeZ.value.set(sh.near, sh.far)
        u.uShade.value.set(sh.dark, sh.fog, sh.bright)
        u.uFogColor.value.set(...sh.fogColor)
      }
      u.uDepthOn.value = !!it.depth
      u.uDepthCover.value = it.depth?.cover ?? null
      u.uDepthTab.value = it.depth?.table ?? null
      if (it.depth) {
        const dw = it.depth.x1 - it.depth.x0, dh = it.depth.y1 - it.depth.y0
        u.uDepthRect.value.set(sx / dw, sy / dh, (it.x0 - it.depth.x0) / dw, (it.y0 - it.depth.y0) / dh)
      }
      const cs: Vec3[] = [applyMat4(it.m4, it.x0, it.y0, 0), applyMat4(it.m4, it.x1, it.y0, 0), applyMat4(it.m4, it.x1, it.y1, 0), applyMat4(it.m4, it.x0, it.y1, 0)]
      corners.push(...cs)
      if (it.curve) {
        const pl = it.curve.place
        for (let j = 0; j + 2 < pl.length; j += 3) {
          const q = applyMat4(it.m4, it.x0 + pl[j] * sx, it.y0 + pl[j + 1] * sy, pl[j + 2])
          corners.push(q); cs.push(q)
        }
      } else if (it.ring) {
        for (let j = 0; j <= 64; j++) for (const y of [it.y0, it.y1]) {
          const q = applyMat4(it.m4, ...ringPoint(it.ring, j / 64 * Math.PI * 2 * it.ring.radius, y))
          corners.push(q); cs.push(q)
        }
      } else if (it.ribbon) {
        for (let j = 0; j <= 48; j++) for (const y of [it.y0, it.y1]) {
          const q = ribbonLocal(it.ribbon.data, it.ribbon.frame, it.x0 + j / 48 * sx, y)
          corners.push(applyMat4(it.m4, ...q)); cs.push(applyMat4(it.m4, ...q))
        }
      } else if (bent) {
        // Границы по вершинам сетки: отрицательный изгиб и поворот кольца могут выйти за плоскую рамку
        const bounds = (size: number, angle: number) => {
          let lo = Infinity, hi = -Infinity, z0 = Infinity, z1 = -Infinity
          for (let j = 0; j <= 48; j++) {
            const c = (j / 48 - 0.5) * size
            const r = Math.abs(angle) > 1e-5 ? size / angle : 0
            const a = r ? c / r : 0
            const x = r ? r * Math.sin(a) : c
            const z = r ? r * (1 - Math.cos(a)) : 0
            lo = Math.min(lo, x)
            hi = Math.max(hi, x)
            z0 = Math.min(z0, z)
            z1 = Math.max(z1, z)
          }
          return { lo, hi, z0, z1 }
        }
        const x = bounds(sx, it.bend![0]), y = bounds(sy, it.bend![1])
        for (const dx of [x.lo, x.hi]) for (const dy of [y.lo, y.hi]) for (const z of [x.z0 + y.z0, x.z1 + y.z1])
          corners.push(applyMat4(it.m4, (it.x0 + it.x1) / 2 + dx, (it.y0 + it.y1) / 2 + dy, z))
      }
      // Запас квада — в пикселях вывода
      const s = cs.map((q) => toScreen(pose, q, size))
      const ax = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y) * kx
      const ay = Math.hypot(s[3].x - s[0].x, s[3].y - s[0].y) * kx
      u.uExpand.value.set(1.5 / Math.max(1, ax), 1.5 / Math.max(1, ay))
      const m = mulMat4(it.m4, [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, it.x0, it.y0, 0, 1])
      for (const o of [pl.solid, pl.soft, ...(pl.solidBent ? [pl.solidBent, pl.softBent!] : [])]) {
        o.matrixWorld.fromArray(m)
        o.visible = bent ? o !== pl.soft : o === pl.solid || o === pl.soft
        o.receiveShadow = it.clip.material.receivesShadow
      }
      pl.soft.renderOrder = softRank.get(i)!
      if (pl.softBent) pl.softBent.renderOrder = softRank.get(i)!
      if (it.blur) {
        pl.soft.visible = false
        const b = this.blurMesh(pl)
        const bu = b.material.uniforms
        b.visible = true
        b.renderOrder = softRank.get(i)!
        bu.uInv.value = it.blur.inv
        bu.uRow.value = it.blur.depth
        bu.uOp.value = it.blur.opacity
        bu.uOpMean.value = it.blur.opMean
        bu.uK.value = it.blur.keys
        bu.uKT.value = it.blur.trailKeys
        bu.uNow.value = it.blur.now
        ;(bu.uTau.value as THREE.Vector2).set(it.blur.tau[0], it.blur.tau[1])
        bu.uDensity.value = it.blur.density
        bu.uMax.value = ctx.blurMax ?? MAX_SAMPLES
        ;(bu.uPx.value as THREE.Vector2).set(it.blur.px[0], it.blur.px[1])
        bu.uBias.value = i * STACK_BIAS
        bu.uH.value = H
        ;(bu.uShift.value as THREE.Vector2).set(view.ox, view.h - view.oy - H)
        bu.uOpaque.value = it.opaque
        // Запечённый освещённый вид уже затемнён по пикселям
        bu.uShadeOn.value = !!sh && !(litNow && it.clip.material.receivesLight)
        if (sh) {
          ;(bu.uShadeZ.value as THREE.Vector2).set(sh.near, sh.far)
          ;(bu.uShade.value as THREE.Vector3).set(sh.dark, sh.fog, sh.bright)
          ;(bu.uFogColor.value as THREE.Vector4).set(...sh.fogColor)
          bu.uShadeZc.value = applyMat4(it.m4, (it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2, 0)[2]
        }
        const [x0, y0, x1, y1] = it.blur.box
        ;(bu.uBox.value as THREE.Vector4).set(((x0 + view.ox) / view.w) * 2 - 1, 1 - ((y0 + view.oy) / view.h) * 2, ((x1 + view.ox) / view.w) * 2 - 1, 1 - ((y1 + view.oy) / view.h) * 2)
        corners.push(...it.blur.world)
      } else if (pl.blur) pl.blur.visible = false
      const casts = it.clip.material.castsShadow && it.opacity > 0.02
      pl.solid.castShadow = casts && !it.ribbon && !it.ring && !it.curve
      if (pl.solidBent) {
        pl.solidBent.castShadow = casts && (!!it.ribbon || !!it.ring || !!it.curve)
        for (const m of [pl.solidBent.customDepthMaterial, pl.solidBent.customDistanceMaterial]) if (m) (m as THREE.MeshDepthMaterial).map = it.tex
      }
      pl.soft.castShadow = false
      // Карту и порог для тени Three.js берёт у материала самого объекта: тень идёт по альфе
      ;(pl.solid.material as THREE.MeshLambertMaterial).map = it.tex
      if (casts || it.clip.material.receivesShadow) casters.push(...cs)
    })
    for (const [id, inst] of this.models) {
      if (modelsUsed.has(id)) continue
      inst.root.visible = false
      if (inst.floor) inst.floor.plane.visible = false
      if (!ctx.clips.some((c) => c.id === id && c.kind === 'model' && c.assetId === inst.asset) || !modelData(inst.asset)) this.removeModel(id, inst)
    }
    for (const [id, pl] of this.planes) {
      if (used.has(id)) continue
      pl.solid.visible = false
      pl.soft.visible = false
      if (pl.solidBent) pl.solidBent.visible = pl.softBent!.visible = false
      if (pl.blur) pl.blur.visible = false
      if (!ctx.clips.some((c) => c.id === id)) this.removePlane(id, pl)
    }
    // Ближняя и дальняя плоскости — по сцене: глубина не теряется на пустоте
    let grid: THREE.LineSegments | null = null
    if (ctx.grid) {
      grid = this.ensureGrid(p)
      grid.visible = true
      const step = Math.max(p.width, p.height) * 2
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) corners.push([p.width / 2 + sx * step, p.height, sz * step])
    } else if (this.grid) this.grid.visible = false
    let dMin = Infinity
    let dMax = -Infinity
    for (const q of corners) {
      const d = toScreen(pose, q, size).depth
      dMin = Math.min(dMin, d)
      dMax = Math.max(dMax, d)
    }
    if (!corners.length) {
      dMin = 1
      dMax = 1000
    }
    const far = Math.max(dMax * 1.2, 10)
    const near = Math.max(dMin * 0.5, far * 1e-3, 1)
    const cam = this.persp
    cam.matrixWorld.fromArray(cameraWorldMatrix(pose))
    cam.matrixWorldInverse.fromArray(viewMatrix(pose))
    cam.projectionMatrix.fromArray(projMatrix(pose, size, near, far))
    // Окно шире кадра — как setViewOffset: та же перспектива, видна большая область. Без запаса матрица прежняя до бита
    if (view.w !== W || view.h !== H || view.ox || view.oy)
      cam.projectionMatrix.premultiply(this.offset.set(W / view.w, 0, 0, (W + 2 * view.ox) / view.w - 1, 0, H / view.h, 0, 1 - (H + 2 * view.oy) / view.h, 0, 0, 1, 0, 0, 0, 0, 1))
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    for (const it of items) {
      const subject = it.subject
      if (!subject || it.model) continue
      const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(new THREE.Matrix4().fromArray(subject.m4))
        .multiply(new THREE.Matrix4().set(subject.x1 - subject.x0, 0, 0, subject.x0, 0, subject.y1 - subject.y0, 0, subject.y0, 0, 0, 1, 0, 0, 0, 0, 1)).elements
      const u = this.plane(it.clip.id).u
      u.uSubjectInv.value.set(m[0], m[4], m[12], m[1], m[5], m[13], m[3], m[7], m[15]).invert()
      const mv = new THREE.Matrix4().multiplyMatrices(cam.matrixWorldInverse, new THREE.Matrix4().fromArray(subject.m4))
      const o = new THREE.Vector3().setFromMatrixPosition(mv)
      const n = new THREE.Vector3().setFromMatrixColumn(mv, 0).cross(new THREE.Vector3().setFromMatrixColumn(mv, 1)).normalize()
      u.uSubjectPlane.value.set(n.x, n.y, n.z, -n.dot(o))
      u.uSubjectOpacity.value = subject.opacity
    }

    this.updateLights(ctx, casters)

    const r = this.three
    if (blurred.length) {
      this.beforeBlur(blurred, cam, view.w, view.h, litNow)
      const a = (far + near) / (far - near)
      const b = (-2 * far * near) / (far - near)
      for (const it of blurred) {
        const u = this.plane(it.clip.id).blur!.material.uniforms
        u.uDepthTex.value = this.depthRTs.get(`${view.w}x${view.h}`)!.depthTexture
        ;(u.uDepthAB.value as THREE.Vector2).set(a, b)
      }
    }
    const rt = this.acquire(view.w, view.h)
    r.setRenderTarget(rt)
    r.setClearColor(0x000000, 0)
    r.clear(true, true, false)
    r.sortObjects = true
    r.render(this.scene, cam)
    r.sortObjects = false
    r.shadowMap.autoUpdate = true
    return rt
  }

  release(rt: THREE.WebGLRenderTarget) {
    const key = `${rt.width}x${rt.height}`
    const list = this.targets.get(key)
    if (list) list.push(rt)
    else this.targets.set(key, [rt])
  }

  /** Только после render: та же камера и уже выставленная поза модели, без света и контактной тени. */
  modelDepth(id: string, W: number, H: number): THREE.Texture {
    const key = `model-z:${W}x${H}`
    this.used.add(key)
    let rt = this.modelDepths.get(key)
    if (!rt) {
      rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false, generateMipmaps: false, colorSpace: THREE.NoColorSpace })
      this.modelDepths.set(key, rt)
    }
    const inst = this.models.get(id)!, r = this.three, target = r.getRenderTarget(), shadows = r.shadowMap.autoUpdate
    const shown = this.scene.children.map(o => [o, o.visible] as const), materials = inst.meshes.map(o => o.material)
    const depth = new Map(inst.mats.map(m => [m.m, m.depth]))
    for (const o of this.scene.children) o.visible = o === inst.root
    for (const o of inst.meshes) o.material = Array.isArray(o.material) ? o.material.map(m => depth.get(m)!) : depth.get(o.material)!
    try {
      r.resetState()
      r.shadowMap.autoUpdate = false
      r.setRenderTarget(rt)
      r.setClearColor(0x000000, 0)
      r.clear(true, true, false)
      r.render(this.scene, this.persp)
    } finally {
      inst.meshes.forEach((o, i) => { o.material = materials[i] })
      for (const [o, visible] of shown) o.visible = visible
      r.shadowMap.autoUpdate = shadows
      r.setRenderTarget(target)
    }
    return rt.texture
  }

  /** Конец кадра: цели размеров, которые в этом кадре не понадобились, освобождаются. */
  trim() {
    for (const [key, list] of this.targets) if (!this.used.has(key)) { for (const t of list) t.dispose(); this.targets.delete(key) }
    for (const [key, rt] of this.depthRTs) if (!this.used.has(key)) { rt.dispose(); this.depthRTs.delete(key) }
    for (const [key, rt] of this.modelDepths) if (!this.used.has(key)) { rt.dispose(); this.modelDepths.delete(key) }
    this.used.clear()
  }

  dispose() {
    for (const [id, p] of this.planes) this.removePlane(id, p)
    for (const [id, l] of this.lights) this.removeLight(id, l)
    for (const [id, m] of this.models) this.removeModel(id, m)
    this.envs.dispose()
    for (const list of this.targets.values()) for (const t of list) t.dispose()
    for (const rt of this.depthRTs.values()) rt.dispose()
    for (const rt of this.modelDepths.values()) rt.dispose()
    if (this.grid) {
      this.grid.geometry.dispose()
      ;(this.grid.material as THREE.Material).dispose()
    }
    this.geo.dispose()
    this.geoFine.dispose()
    this.geoRing.dispose()
  }
}
