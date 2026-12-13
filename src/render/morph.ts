/// Совмещаем внешние контуры в координатах двух текстур до проекции в сцену.
/// Радиус по каждому лучу ищется один раз на пару, без чтения пикселей обратно на CPU.
import * as THREE from 'three'
import { numAt } from '../lib/anim'
import type { SpaceItem } from './Space'

const vertexShader = `
in vec3 position;
out vec2 uv;
void main(){
  uv = position.xy;
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}`
const common = `
precision highp float;
in vec2 uv;
uniform sampler2D a, b;
out vec4 color;
const float tau = 6.28318530718;
`
const contour = common + `
float radius(sampler2D img, vec2 dir){
  for(int i=0; i<128; ++i){
    float r = 1. - float(i)/128.;
    if(textureLod(img, .5 + dir*r, 0.).a < .45) continue;
    float hi = min(1., r + 1./128.);
    for(int j=0; j<5; ++j){
      float m = (r+hi)*.5;
      if(textureLod(img, .5 + dir*m, 0.).a < .45) hi=m;
      else r=m;
    }
    return r;
  }
  return 1.;
}
void main(){
  vec2 d = vec2(cos(tau*uv.x),sin(tau*uv.x));
  d *= .5/max(abs(d.x),abs(d.y));
  color = vec4(radius(a,d),radius(b,d),0.,1.);
}`

const flow = common + `
uniform sampler2D edge;
uniform float t, force, light, margin, contourLimit;
uniform int style;
uniform bool full;
vec4 sampleAt(sampler2D img, vec2 p){
  if(max(abs(p.x),abs(p.y))>1.) return vec4(0.);
  return textureLod(img,.5+.5*p,0.);
}
void main(){
  vec2 p = (uv*2.-1.)*margin;
  float pulse = 4.*t*(1.-t);
  float k = pulse*force;
  float phase = p.x*.74 + p.y*.26;
  float front = t*2.-1.-phase*.68;
  if(style==1){
    p.y -= k*.19*sin(4.*front + 1.2);
    p.x += k*.08*sin(4.*p.y + 5.*t);
    front += sin(3.*p.y+4.*t)*.16;
  } else if(style==2){
    float turn = k*2.6*max(0.,1.-length(p)*.71);
    p = mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*p;
    front = t*2.-.55-length(p)*.64;
  } else if(style==3){
    p *= 1.+k*.52*dot(p,p);
    front = t*2.-1.+.42*cos(3.*length(p));
  } else {
    p.x *= 1.+k*.18*cos(p.y*3.);
  }
  if(full){
    vec2 original = uv*2.-1.;
    p = mix(p,original,smoothstep(.55,1.,max(abs(original.x),abs(original.y))));
    p = clamp(p,-1.,1.);
  }
  float m = max(abs(p.x),abs(p.y));
  float angle = m>0.00001 ? fract(atan(p.y,p.x)/tau) : 0.;
  vec2 r = texture(edge,vec2(angle,.5)).rg;
  // Не тянуть мелкие фрагменты букв через пустой центр.
  r = mix(vec2(1.),r,smoothstep(.15,contourLimit,min(r.x,r.y)));
  vec2 scale = r / mix(r.x,r.y,t);
  vec4 x = sampleAt(a,p*scale.x);
  vec4 y = sampleAt(b,p*scale.y);
  float blend = mix(t,smoothstep(-.32,.32,front),k);
  color = mix(x,y,blend);
  float glint = exp(-24.*front*front)*light*pulse;
  color.rgb += (color.a-color.rgb)*glint*.65;
}`

function material(fragmentShader: string) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader, fragmentShader, depthTest: false, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.NoBlending,
    uniforms: { a: { value: null }, b: { value: null }, edge: { value: null }, contourLimit: { value: .55 }, t: { value: 0 },
      force: { value: 0 }, light: { value: 0 }, style: { value: 0 }, full: { value: false }, margin: { value: 1 } },
  })
}

const mix = (x: number, y: number, t: number) => x + (y - x) * t
const bump = (t: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 2

// Рамка текстуры в мире с учётом опорной точки, родителя и запаса эффектов.
function pose(item: SpaceItem) {
  const m = new THREE.Matrix4().fromArray(item.m4)
  m.multiply(new THREE.Matrix4().makeTranslation((item.x0 + item.x1) / 2, (item.y0 + item.y1) / 2, 0))
  m.scale(new THREE.Vector3(item.x1 - item.x0, item.y1 - item.y0, 1))
  const center = new THREE.Vector3(), rotation = new THREE.Quaternion(), size = new THREE.Vector3()
  m.decompose(center, rotation, size)
  if (![rotation.x, rotation.y, rotation.z, rotation.w].every(Number.isFinite)) rotation.identity()
  else rotation.normalize()
  return { center, rotation, size }
}

export class MorphPass {
  private contour = material(contour)
  private flow = material(flow)

  render(a: SpaceItem, b: SpaceItem, time: number, fps: number, progress: number, kx: number, ky: number, width: number, height: number,
    draw: (mat: THREE.RawShaderMaterial, w: number, h: number) => THREE.Texture) {
    const { style, finish } = a.clip.morph!
    const get = (path: string, min = 0) => Math.max(min, Math.min(1, numAt(a.clip, path, time, fps)))
    const force = get('morphForce')
    const start = bump(progress / .29) * get('morphStart')
    const end = (progress - .61) / .39
    const recoil = finish === 'smooth' ? 0 : get('morphEnd') * (finish === 'bounce'
      ? -bump(end * 1.6) - .32 * bump((end - .625) / .375)
      : bump(end * 1.6) - .26 * bump((end - .625) / .375))
    const u = Math.max(0, Math.min(1, (progress - .08) / .72))
    const t = u*u*u*(10 + u*(-15 + 6*u))
    const p = pose(a), q = pose(b)
    // Два полноэкранных плана сжимаем внутри кадра, не оголяя фон по краям.
    const full = [p,q].every(({ center, size, rotation }) => Math.abs(rotation.w) > .99999 &&
      Math.abs(size.x) >= width + 2*Math.abs(center.x-width/2) - .01 &&
      Math.abs(size.y) >= height + 2*Math.abs(center.y-height/2) - .01)
    const span = Math.min(p.size.length(), q.size.length())
    const travel = p.center.distanceTo(q.center)
    const motion = t + (.09 * recoil - .06 * start) * Math.min(1, span / Math.max(1, travel))
    p.center.lerp(q.center, motion)
    p.center.y -= get('morphArc', -1) * 4*t*(1-t) * Math.max(span, travel) * .55
    p.rotation.slerp(q.rotation, t)
    p.size.lerp(q.size, t)
    const stretch = force * 4*t*(1-t) * (style === 'drop' ? -.21 : .12)
    if (full) {
      p.size.multiplyScalar(1 + .12*start + .14*Math.abs(recoil) + .24*force*4*t*(1-t))
    } else {
      p.size.x *= 1 + .21 * recoil - .16 * start + stretch
      p.size.y *= 1 + .12 * start - .14 * recoil - stretch * .65
    }
    const margin = full ? 1 : 1 + force * (style === 'wave' ? .22 : style === 'twist' ? .42 : style === 'silk' ? .23 : 0)
    const pixels = (v: number) => Math.max(64, Math.min(8192, Math.ceil(Math.abs(v) * margin / 64) * 64))
    for (const mat of [this.contour, this.flow]) {
      mat.uniforms.a.value = a.tex
      mat.uniforms.b.value = b.tex
    }
    const f = this.flow.uniforms
    // У треугольника луч к наклонной стороне может быть всего 1/3 радиуса
    // рамки. Если ослабить совмещение там, просвечивают углы квадрата.
    f.contourLimit.value = a.clip.kind === 'shape' && b.clip.kind === 'shape' ? .3 : .55
    f.edge.value = draw(this.contour, 2048, 1)
    f.style.value = { silk: 0, wave: 1, twist: 2, drop: 3 }[style]
    f.full.value = full
    f.margin.value = margin
    f.t.value = t
    f.light.value = get('morphLight')
    f.force.value = force
    const tex = draw(this.flow, pixels(p.size.x*kx), pixels(p.size.y*ky))
    const m4 = new THREE.Matrix4().compose(p.center, p.rotation, new THREE.Vector3(1, 1, 1)).toArray()
    const w = p.size.x * margin / 2, h = p.size.y * margin / 2
    return { box: { x0: -w/margin, y0: -h/margin, x1: w/margin, y1: h/margin }, clip: a.clip, tex, m4, x0: -w, x1: w, y0: -h, y1: h, opacity: mix(a.opacity, b.opacity, t), opaque: false }
  }

  dispose() {
    this.contour.dispose()
    this.flow.dispose()
  }
}
