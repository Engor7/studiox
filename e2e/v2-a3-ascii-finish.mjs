// A3: контуры. Экранная отделка удалена по просьбе пользователя в A4a; её прежние проверки заменены проверкой отсутствия обработки.
import path from 'node:path'
import { finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 330) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:ascii:${id}.${key}`
const reset = (size = [640, 360], p = {}) => ev(({ size, p }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false, ...p })
  window.__playback.seek(0)
}, { size, p })
const rect = (color = [0.6, 0.6, 0.6, 1], size) => ev(({ color, size }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4 }, { size: [...(size ?? [P.width, P.height]), 0], fill: color, radius: 0, strokeWidth: 0 })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { color, size })
const addFx = (id, type = 'ascii') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) => ev(({ id, p, v, keys }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, v], i) => ({ id: `a3${p}${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, p, v, keys })
const setFx = async (id, fx, v) => { for (const k in v) await setProp(id, fxp(fx, k), v[k]) }
// Изолированный настоящий FxRunner: процедурные источники и чтение промежуточных RGBA16F.
const rig = () => ev(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js')
  const { FxRunner } = await import('/src/render/FxRunner.ts')
  const { ensureAsciiFont } = await import('/src/render/effects/ascii/atlas.ts')
  const { pcg, hash01 } = await import('/src/render/effects/noiseGlsl.ts')
  await ensureAsciiFont()
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(16, 16), antialias: false })
  const runner = new FxRunner(renderer), def = window.__fx.EFFECTS.find(e => e.type === 'ascii')
  const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
  let serial = 0
  window.__a3 = { renderer, runner, def, frames: {},
    run(name, values = {}, config = {}) {
      const { W = 640, H = 320, pattern = 'flat', frame = 0, force = 0, rect = [0,0,1,1], px = 1 } = config
      const bytes = new Uint8Array(W*H*4)
      for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
        const q=x/W, r=y/H
        let c=[.4,.4,.4,1]
        if (pattern === 'square') c=[q>.25&&q<.75&&r>.25&&r<.75?1:0,0,0,1],c[1]=c[2]=c[0]
        if (pattern === 'diamond') c=[Math.abs(q-.5)+Math.abs(r-.5)<.3?1:0,0,0,1],c[1]=c[2]=c[0]
        if (pattern === 'noise') { const n=hash01(pcg(Math.floor(x/32),Math.floor(y/64),9187)[0]);c=[n,n,n,1] }
        if (pattern === 'checker') { const n=(Math.floor(x/13)+Math.floor(y/11))%2;c=[n,n,n,1] }
        if (pattern === 'spot') { const n=Math.abs(q-.5)<.025&&Math.abs(r-.5)<.05?1:0;c=[n,n,n,n] }
        if (pattern === 'ramp') c=[.2+.6*q,.2+.6*q,.2+.6*q,1]
        if (pattern === 'white') c=[1,1,1,1]
        const i=(y*W+x)*4
        for(let k=0;k<3;k++)bytes[i+k]=Math.round(c[k]*c[3]*255)
        bytes[i+3]=Math.round(c[3]*255)
      }
      const tex = new THREE.DataTexture(bytes,W,H)
      tex.minFilter=tex.magFilter=THREE.LinearFilter;tex.needsUpdate=true
      const v={...defaults,autoLevels:0,cutoff:0,boost:0,cols:20,spacing:.5,colorMode:0,mono:[1,1,1,1],bgMode:1,...values}
      let tone
      const impl={...def,render(ctx,input,v,data) {
        ctx={...ctx,rect}
        return def.render({...ctx,passTo(fragment,uniforms,w,h) {
          const img=force && fragment.includes('uStrength') ? ctx.passTo(`void main(){o=vec4(.4,1.0,1.0,${force+1}.0);}`,{},w,h) : ctx.passTo(fragment,uniforms,w,h)
          if(fragment.includes('uStrength'))tone=img
          return img
        }},input,v,data)
      }}
      renderer.resetState()
      runner.run('a3',String(++serial),[{def:impl,values:v,data:{ramp:' .:-=+*#%@'}}],{tex,x0:-W/2,y0:-H/2,x1:W/2,y1:H/2,opaque:false,frameSource:true},1,px,0,{frame,time:frame/30},{width:W,height:H})
      const read=img=>{const raw=new Uint16Array(img.width*img.height*4);renderer.readRenderTargetPixels(img.rt,0,0,img.width,img.height,raw);return Float32Array.from(raw,THREE.DataUtils.fromHalfFloat)}
      this.frames[name]={W,H,data:read(runner.cache.get('a3').img),tone:tone?{W:tone.width,H:tone.height,data:read(tone)}:null}
      tex.dispose();runner.endFrame(()=>true)
    },
    delta(a,b) {const A=this.frames[a].data,B=this.frames[b].data;let max=0;for(let i=0;i<A.length;i++)max=Math.max(max,Math.abs(A[i]-B[i]));return max},
  }
})
const gpu = (name,values={},config={}) => ev(({name,values,config})=>window.__a3.run(name,values,config),{name,values,config})
const delta = (a,b) => ev(([a,b])=>window.__a3.delta(a,b),[a,b])
const captureExport = frames => ev(async frames => {
  const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,fps=window.__editor.getState().project.fps,got=new Map()
  proto.render=function(sc){const r=orig.call(this,sc),n=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(n)&&sc.supersample!==undefined){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const data=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();got.set(n,data)}return r}
  try{const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
  const out=[]
  for(const n of frames){const a=got.get(n),b=(await window.__frame.framePixels(n)).data;let cnt=0;if(a)for(let i=0;i<a.length;i++)cnt+=a[i]!==b[i];out.push({n,missing:!a,cnt})}return out
},frames)

try {
  await rig()
  section('Контуры: направления и совпадение с настоящим атласом')
  const edge={edges:1,edgeSmooth:0,edgeStrength:1}
  for(const pattern of ['square','diamond']) {
    await gpu(pattern,edge,{pattern,W:640,H:640})
    for(let code=1;code<=4;code++)await gpu(`glyph${code}`,edge,{pattern,W:640,H:640,force:code})
    const match=await ev(pattern=>{
      const a=window.__a3,f=a.frames[pattern],t=f.tone,counts=[0,0,0,0];let max=0,wrong=0
      for(let y=2;y<t.H-2;y++)for(let x=2;x<t.W-2;x++){
        const i=(y*t.W+x)*4,code=t.data[i+3]-1
        if(code<1||t.data[i+2]!==1)continue
        counts[code-1]++
        const q=(x-1+.5)/20,r=(y-1+.5)/10
        // Вдали от углов квадрат даёт горизонталь/вертикаль, ромб — два знака диагоналей.
        if(pattern==='square'&&q>.35&&q<.65&&code!==1)wrong++
        if(pattern==='square'&&r>.35&&r<.65&&code!==3)wrong++
        if(pattern==='diamond'&&(code===2||code===4)&&Math.abs(q-.5)>.05&&Math.abs(r-.5)>.05&&code!==((q-.5)*(r-.5)>0?2:4))wrong++
        const ref=a.frames[`glyph${code}`]
        for(let py=(y-1)*64;py<y*64;py++)for(let px=(x-1)*32;px<x*32;px++)for(let k=0;k<4;k++)max=Math.max(max,Math.abs(f.data[(py*f.W+px)*4+k]-ref.data[(py*f.W+px)*4+k]))
      }
      return {counts,max,wrong}
    },pattern)
    ok(match.max===0&&match.wrong===0&&(pattern==='square'?match.counts[0]>0&&match.counts[2]>0:match.counts[1]>0&&match.counts[3]>0),`${pattern}: символы - / | \\ совпадают с образцами атласа: ${JSON.stringify(match)}`)
  }
  await gpu('flat',edge)
  ok(await ev(()=>window.__a3.frames.flat.tone.data.filter((v,i)=>i%4===3&&v>1).length)===0,'ровный фон: нет контурных символов и NaN')
  await gpu('edgeOff',{}, {pattern:'square'})
  await gpu('edgeTiny',{...edge,edgeStrength:.0001},{pattern:'square'})
  ok(await delta('edgeOff','edgeTiny')===0,'контуры с силой 0,0001 не меняют обычные буквы: атлас сохраняет их растр до half-бита')
  await gpu('noisy',edge,{pattern:'noise',W:640,H:640})
  await gpu('smooth',{...edge,edgeSmooth:1},{pattern:'noise',W:640,H:640})
  const contourCounts=await ev(()=>['noisy','smooth'].map(n=>window.__a3.frames[n].tone.data.filter((v,i)=>i%4===3&&v>1).length))
  ok(contourCounts[0]>0&&contourCounts[1]<contourCounts[0],`сглаживание до Собеля убирает шумные контуры: ${contourCounts}`)
  const ignoredStyles=[]
  for(const style of [3,5,6,7,8,9,10]){
    await gpu('off',{style},{pattern:'square'});await gpu('on',{style,...edge},{pattern:'square'})
    ignoredStyles.push(await delta('off','on'))
  }
  ok(ignoredStyles.every(d=>d===0),'Двоичный и шесть рисунков не получают контуров')

  section('ASCII без экранной постобработки')
  const removed={bloom:1,scanlines:1,curvature:1,chroma:1,vignetteDark:1,grain:1,flicker:1}
  const unchanged=[]
  for(let style=0;style<=11;style++){
    await gpu('clean',{style});await gpu('legacy',{style,...removed})
    unchanged.push(await delta('clean','legacy'))
  }
  ok(unchanged.every(v=>v===0),'семь удалённых параметров не влияют ни на один из 12 стилей до half-бита')
  ok(await ev(()=>Object.keys({bloom:1,scanlines:1,curvature:1,chroma:1,vignetteDark:1,grain:1,flicker:1}).every(k=>!window.__fx.EFFECTS.find(e=>e.type==='ascii').params.some(p=>p.key===k))),'Отделка удалена из реестра свойств ASCII')
  await reset()
  const id=await rect(),fx=await addFx(id)
  await ev(id=>window.__editor.getState().setSelection([id]),id);await wait()
  ok(await page.getByRole('button',{name:'Отделка',exact:true}).count()===0,'карточка ASCII больше не содержит Отделку')
  await page.getByRole('button',{name:'Контуры',exact:true}).click()
  await page.locator(`[data-prop="${fxp(fx,'edges')}"] button`).last().click();await wait()
  ok(await page.locator(`[data-prop="${fxp(fx,'edgeStrength')}"]`).count()===1,'контуры включаются настоящей кнопкой в своей группе')
  await setProp(id,fxp(fx,'style'),11)
  ok(await page.getByRole('button',{name:'Контуры',exact:true}).count()===0&&await page.getByRole('button',{name:'Движение частиц',exact:true}).count()===1,'у Частиц своя группа движения, контуры скрыты')
  await reset([960,540]);await importFile(page,path.join(FIX,'photo.jpg'),1)
  const photoId=await ev(()=>window.__editor.getState().clips[0].id),photoFx=await addFx(photoId)
  await setFx(photoId,photoFx,{edges:1,colorMode:2,cols:100})
  await hookPng(page,0,path.join(OUT,'v2-a3-photo-outlines.png'))
  await ev(photoId=>window.__editor.getState().setSelection([photoId]),photoId);await wait();await shot('v2-a3-photo-ui')
  const frames=await captureExport([0,10,20])
  ok(frames.every(f=>!f.missing&&f.cnt===0),'контуры на фотографии: экспорт равен превью до байта')
  await ev(()=>{window.__a3.runner.dispose();window.__a3.renderer.dispose()})
  ok(errors.length===0,'нет ошибок консоли')
}finally{await app.close()}
finish()
