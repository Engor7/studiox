/// Материалы модели: линейный свет → sRGB кадра; необязательная глубина — по мировой Z поверхности.
import * as THREE from 'three'
import { SHADE_GLSL } from './depthShade'

export const modelShadeUniforms = () => ({
  uShadeOn: { value: false }, uShadeZ: { value: new THREE.Vector2() },
  uShade: { value: new THREE.Vector3() }, uFogColor: { value: new THREE.Vector4() },
})

const WORLD_Z = /* glsl */ `
vec4 studioWorld = vec4(transformed, 1.0);
#ifdef USE_BATCHING
studioWorld = batchingMatrix * studioWorld;
#endif
#ifdef USE_INSTANCING
studioWorld = instanceMatrix * studioWorld;
#endif
vModelZ = (modelMatrix * studioWorld).z;
`

export function modelMaterial(src: THREE.Material, bias: { value: number }, shade: ReturnType<typeof modelShadeUniforms>) {
  const m = src.clone()
  m.onBeforeCompile = sh => {
    sh.uniforms.uModelBias = bias
    sh.vertexShader = 'uniform float uModelBias;\n' + sh.vertexShader.replace('#include <shadowmap_vertex>', THREE.ShaderChunk.shadowmap_vertex.replace(/\.shadowNormalBias/g, '.shadowNormalBias + uModelBias'))
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin
        .replace(/RE_Direct\( directLight,/g, 'directLight.color = studioLin( directLight.color ); RE_Direct( directLight,')
        .replace('getAmbientLightIrradiance( ambientLightColor )', 'getAmbientLightIrradiance( studioLin( ambientLightColor ) )'))
      .replace('#include <colorspace_fragment>', 'gl_FragColor = sRGBTransferOETF( gl_FragColor );')
      .replace('void main() {', `vec3 studioLin( vec3 c ) {
        float m = max( c.r, max( c.g, c.b ) );
        return m > 0.0 ? m * sRGBTransferEOTF( vec4( c / m, 1.0 ) ).rgb : c;
      }
      void main() {`)
    // Нейтральная модель сохраняет прежнюю программу до байта.
    if (shade.uShadeOn.value) {
      Object.assign(sh.uniforms, shade)
      sh.vertexShader = 'varying float vModelZ;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + WORLD_Z)
      sh.fragmentShader = 'varying float vModelZ;\n' + SHADE_GLSL + '\n' + sh.fragmentShader
      sh.fragmentShader = sh.fragmentShader.replace('#include <premultiplied_alpha_fragment>', '#include <premultiplied_alpha_fragment>\n gl_FragColor = depthShade( gl_FragColor, vModelZ );')
    }
  }
  m.customProgramCacheKey = () => `studiox-model-${src.type}${shade.uShadeOn.value ? '-shade' : ''}`
  m.premultipliedAlpha = true
  return m
}

/** Та же геометрия, скелет, смещение и вырез текстуры, но в цвете — мировая Z для размытия. */
export function modelDepthMaterial(src: THREE.Material) {
  const s = src as THREE.MeshStandardMaterial
  const m = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking, side: s.side, map: s.map ?? null, alphaMap: s.alphaMap ?? null, alphaTest: s.alphaTest,
    opacity: s.opacity, displacementMap: s.displacementMap ?? null, displacementScale: s.displacementScale ?? 1, displacementBias: s.displacementBias ?? 0,
  })
  m.onBeforeCompile = sh => {
    sh.vertexShader = 'varying float vModelZ;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + WORLD_Z)
    sh.fragmentShader = 'varying float vModelZ;\n' + sh.fragmentShader.replace('gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );', 'gl_FragColor = vec4( vModelZ, 0.0, 0.0, 1.0 );')
  }
  m.customProgramCacheKey = () => 'studiox-model-world-z'
  return m
}
