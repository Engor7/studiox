/// Кисть на GPU: точное расстояние до капсул через дерево рамок. Законченные мазки остаются в префиксе поля,
/// при движении руки заново считается только последний. Float32 сохраняет точность перед сглаживанием края.
import * as THREE from 'three'
import type { BrushStroke } from '../lib/types'
import type { MaskSpace } from './FxRunner'

const VS = `in vec3 position; out vec2 vUv; void main(){vUv=position.xy;gl_Position=vec4(position.xy*2.0-1.0,0.0,1.0);}`
const PRE = `precision highp float; precision highp int; precision highp sampler2D; in vec2 vUv; out vec4 o;`
const FIELD = `
uniform sampler2D uTree; uniform vec4 uBox; uniform int uNodes,uSegments; uniform float uRadius,uBand;
vec4 at(int i){int w=textureSize(uTree,0).x;return texelFetch(uTree,ivec2(i%w,i/w),0);}
float segmentD(vec2 p,int i){vec4 s=at(uNodes*2+i);vec2 d=s.zw-s.xy;float t=clamp(dot(p-s.xy,d)/max(dot(d,d),1e-12),0.0,1.0);vec2 q=p-s.xy-t*d;return dot(q,q);}
void main(){
 vec2 p=mix(uBox.xy,uBox.zw,vUv);float best=1e30;
 for(int j=0;j<8;j++)best=min(best,segmentD(p,(uSegments-1)*j/7));
 int i=0;
 for(int visit=0;visit<uNodes;visit++){
  if(i>=uNodes)break;
  vec4 b=at(i*2),n=at(i*2+1);vec2 q=max(max(b.xy-p,p-b.zw),0.0);
  if(dot(q,q)>=best){i=int(n.z);continue;}
  if(n.y>0.0){for(int j=0;j<4;j++){if(j>=int(n.y))break;best=min(best,segmentD(p,int(n.x)+j));}i=int(n.z);}
  else i++;
 }
 o=vec4(clamp(sqrt(best)-uRadius,-uBand,uBand),0.0,0.0,1.0);
}`
const JOIN = `uniform sampler2D uBefore,uStroke;uniform float uFusion;uniform bool uErase;
void main(){float a=texture(uBefore,vUv).r,b=texture(uStroke,vUv).r;if(uErase)a=-a;
float h=max(uFusion-abs(a-b),0.0)/max(uFusion,1e-8);float d=min(a,b)-h*h*uFusion*.25;
o=vec4(uErase?-d:d,0.0,0.0,1.0);}`
const CLEAR = `uniform float uValue;void main(){o=vec4(uValue,0.0,0.0,1.0);}`

type Segment = [number, number, number, number]
// Два RGBA-текселя на узел: рамка, диапазон листа и переход за поддерево. Обход без стека не расходует локальную память GPU.
function strokeTree(stroke: BrushStroke) {
  const nodes: number[][] = [], ordered: Segment[] = []
  const p = stroke.pts, segments: Segment[] = []
  for (let i = 0; i < Math.max(2, p.length - 2); i += 2) { const j = Math.min(i + 2, p.length - 2); segments.push([p[i], p[i + 1], p[j], p[j + 1]]) }
  const build = (list: Segment[]) => {
    const index = nodes.length, n = [Infinity,Infinity,-Infinity,-Infinity,0,0,0,0]
    nodes.push(n)
    for (const s of list) { n[0]=Math.min(n[0],s[0],s[2]);n[1]=Math.min(n[1],s[1],s[3]);n[2]=Math.max(n[2],s[0],s[2]);n[3]=Math.max(n[3],s[1],s[3]) }
    if (list.length <= 4) { n[4] = ordered.length; n[5] = list.length; ordered.push(...list) }
    else { const x = n[2]-n[0] > n[3]-n[1];list.sort((a,b)=>x?a[0]+a[2]-b[0]-b[2]:a[1]+a[3]-b[1]-b[3]);const mid=list.length>>1;build(list.slice(0,mid));build(list.slice(mid)) }
    n[6] = nodes.length
    return index
  }
  build(segments)
  const count = nodes.length * 2 + ordered.length, w = Math.min(1024, 2 ** Math.ceil(Math.log2(count))), h = Math.ceil(count / w)
  const data = new Float32Array(w * h * 4)
  nodes.forEach((n,i)=>data.set(n,i*8));ordered.forEach((s,i)=>data.set(s,nodes.length*8+i*4))
  const texture = new THREE.DataTexture(data,w,h,THREE.RGBAFormat,THREE.FloatType)
  texture.needsUpdate=true
  return { texture, nodes: nodes.length, segments: ordered.length }
}

const target = (w:number,h:number) => new THREE.WebGLRenderTarget(w,h,{format:THREE.RedFormat,type:THREE.FloatType,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,depthBuffer:false,stencilBuffer:false,colorSpace:THREE.NoColorSpace})
type Cached = { layout: string; a: THREE.WebGLRenderTarget; b: THREE.WebGLRenderTarget; refs: BrushStroke[]; frame: number }
export class BrushMaskRaster {
  private scene = new THREE.Scene()
  private camera = new THREE.Camera()
  private mesh: THREE.Mesh
  private mats = new Map<string,THREE.RawShaderMaterial>()
  private cache = new Map<string,Cached>()
  private stroke: THREE.WebGLRenderTarget | null = null
  private joined: THREE.WebGLRenderTarget | null = null
  strokesRendered = 0
  constructor(private three: THREE.WebGLRenderer) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array([0,0,0,1,0,0,0,1,0,1,1,0]),3));geometry.setIndex([0,1,2,2,1,3])
    this.mesh=new THREE.Mesh(geometry);this.mesh.frustumCulled=false;this.scene.add(this.mesh)
  }
  private draw(fragment:string, values:Record<string,unknown>, out:THREE.WebGLRenderTarget) {
    let mat=this.mats.get(fragment)
    if(!mat){mat=new THREE.RawShaderMaterial({glslVersion:THREE.GLSL3,vertexShader:VS,fragmentShader:PRE+fragment,uniforms:Object.fromEntries(Object.keys(values).map(k=>[k,{value:null}])),depthTest:false,depthWrite:false,blending:THREE.NoBlending});this.mats.set(fragment,mat)}
    for(const k in values)mat.uniforms[k].value=values[k]
    mat.uniformsNeedUpdate=true;this.mesh.material=mat;this.three.setRenderTarget(out);this.three.render(this.scene,this.camera)
  }
  private raster(stroke:BrushStroke,sp:MaskSpace,band:number) {
    const tree=strokeTree(stroke)
    try { this.draw(FIELD,{uTree:tree.texture,uBox:sp.box,uNodes:tree.nodes,uSegments:tree.segments,uRadius:stroke.size/2,uBand:band},this.stroke!);this.strokesRendered++ } finally {tree.texture.dispose()}
  }
  field(key:string, strokes:BrushStroke[], fusion:number, feather:number, expand:number, sp:MaskSpace,w:number,h:number,frame:number) {
    // Корзина числа мазков сохраняет запас k/4 и позволяет дописывать штрихи, не перестраивая префикс каждый раз.
    const count=2**Math.ceil(Math.log2(Math.max(16,strokes.length)))
    const band=Math.max(feather,1/sp.px)/2+Math.abs(expand)+fusion*(1+(count+1)/4)+1/sp.px
    const layout=JSON.stringify([sp.box,w,h,fusion,band])
    let c=this.cache.get(key)
    if(c?.layout!==layout){if(c){c.a.dispose();c.b.dispose()}c={layout,a:target(w,h),b:target(w,h),refs:[],frame};this.cache.set(key,c);this.draw(CLEAR,{uValue:1e20},c.a)}
    c.frame=frame
    if(this.stroke?.width!==w||this.stroke.height!==h){this.stroke?.dispose();this.joined?.dispose();this.stroke=target(w,h);this.joined=target(w,h)}
    if(c.refs.length>strokes.length||c.refs.some((s,i)=>s!==strokes[i])){c.refs=[];this.draw(CLEAR,{uValue:1e20},c.a)}
    if(c.refs.length===strokes.length)return c.a.texture
    const join=(s:BrushStroke,out:THREE.WebGLRenderTarget)=>{this.raster(s,sp,band);this.draw(JOIN,{uBefore:c!.a.texture,uStroke:this.stroke!.texture,uFusion:fusion,uErase:!!s.erase},out)}
    for(let i=c.refs.length;i<strokes.length-1;i++){join(strokes[i],c.b);[c.a,c.b]=[c.b,c.a];c.refs.push(strokes[i])}
    if(!strokes.length)return c.a.texture
    join(strokes[strokes.length-1],this.joined!)
    return this.joined!.texture
  }
  drop(key:string){const c=this.cache.get(key);if(c){c.a.dispose();c.b.dispose();this.cache.delete(key)}}
  sweep(frame:number){for(const [key,c]of this.cache)if(frame-c.frame>=240)this.drop(key)}
  dispose(){for(const key of this.cache.keys())this.drop(key);this.stroke?.dispose();this.joined?.dispose();for(const m of this.mats.values())m.dispose();this.mesh.geometry.dispose()}
}
