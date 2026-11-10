// A3: площади и ранги в настоящем Chrome/Metal, затем слои, движение, интерфейс и экспорт.
import fs from 'node:fs'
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
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  const f = await window.__frame.framePixels(n)
  window.__snaps ??= {}; window.__snaps[name] = f
}, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, cnt = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); cnt += d > 0 }
  return { max, cnt }
}, { a, b })

// Изолированный настоящий FxRunner: процедурные источники и чтение промежуточных RGBA16F.
const rig = () => ev(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js')
  const { FxRunner } = await import('/src/render/FxRunner.ts')
  const { ensureAsciiFont } = await import('/src/render/effects/ascii/atlas.ts')
  const { finishAscii } = await import('/src/render/effects/ascii/finish.ts')
  const { pcg, hash01 } = await import('/src/render/effects/noiseGlsl.ts')
  await ensureAsciiFont()
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(16, 16), antialias: false })
  const runner = new FxRunner(renderer), def = window.__fx.EFFECTS.find(e => e.type === 'ascii')
  const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
  let serial = 0
  window.__a3 = { renderer, runner, def, frames: {},
    run(name, values = {}, config = {}) {
      const { W = 640, H = 320, pattern = 'flat', frame = 0, surface = false, force = 0, rect = [0,0,1,1], px = 1 } = config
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
        if(surface) return finishAscii(ctx,input,input,v,Math.round(v.cols*H/W*v.spacing))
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
    mean(name,k=0) {const d=this.frames[name].data;let sum=0;for(let i=k;i<d.length;i+=4)sum+=d[i];return sum/(d.length/4)},
    pixel(name,x,y) {const f=this.frames[name],i=(y*f.W+x)*4;return Array.from(f.data.slice(i,i+4))},
  }
})
const gpu = (name,values={},config={}) => ev(({name,values,config})=>window.__a3.run(name,values,config),{name,values,config})
const delta = (a,b) => ev(([a,b])=>window.__a3.delta(a,b),[a,b])
const mean = (name,k=0) => ev(([name,k])=>window.__a3.mean(name,k),[name,k])
const pixel = (name,x,y) => ev(([name,x,y])=>window.__a3.pixel(name,x,y),[name,x,y])
const captureExport = frames => ev(async frames => {
  const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,fps=window.__editor.getState().project.fps,got=new Map()
  proto.render=function(sc){const r=orig.call(this,sc),n=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(n)&&sc.supersample!==undefined){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const data=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();got.set(n,data)}return r}
  try{const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
  const out=[]
  for(const n of frames){const a=got.get(n),b=(await window.__frame.framePixels(n)).data;let cnt=0;if(a)for(let i=0;i<a.length;i++)cnt+=a[i]!==b[i];out.push({n,missing:!a,cnt})}return out
},frames)
const runsOver = frames => ev(async frames => {
  const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,out=[]
  let last
  proto.render=function(sc){const r=orig.call(this,sc);if(this!==window.__comp)last=this.stats.fxRuns;return r}
  try{for(const n of frames){await window.__frame.framePixels(n);out.push(last)}}finally{proto.render=orig}
  return out.map(n=>n-out[0])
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

  section('Отделка: малые значения, формулы и прозрачность')
  await gpu('zero',{}, {surface:true,pattern:'checker'})
  const tiny=[]
  for(const key of ['curvature','chroma','bloom','scanlines','vignetteDark','grain','flicker']){
    await gpu('tiny',{[key]:.0001,animate:1},{surface:true,pattern:'checker',frame:7})
    tiny.push([key,await delta('zero','tiny')])
  }
  ok(tiny.every(([,d])=>d<=1/255),`каждый шаг при 0,0001: ±1 уровень, ${JSON.stringify(tiny)}`)
  await gpu('curve',{curvature:1},{surface:true,pattern:'white'})
  const curve=await ev(()=>{const a=window.__a3,f=a.frames.curve;let aa=0;for(let i=3;i<f.data.length;i+=4)aa+=f.data[i]>0&&f.data[i]<1;return {center:a.pixel('curve',320,160),corner:a.pixel('curve',0,0),edge:a.pixel('curve',639,160),aa}})
  ok(curve.center[3]===1&&curve.corner[3]===0&&curve.edge[3]===0&&curve.aa>0,`кривизна: центр, углы внутрь, прозрачный сглаженный край: ${JSON.stringify(curve)}`)
  await gpu('chroma',{chroma:1},{surface:true,pattern:'ramp'})
  const chroma=await ev(()=>{const a=window.__a3,center=a.pixel('chroma',320,160);let rg=0,gb=0,max=0
    for(let x=450;x<600;x++) {const c=a.pixel('chroma',x,160),px=(x+.5)/640-.5,py=160.5/320-.5,by=px*(px*px+py*py)*.06*640
      const source=t=>{const i=Math.floor(t),f=t-i;return (Math.round((.2+.6*i/640)*255)*(1-f)+Math.round((.2+.6*(i+1)/640)*255)*f)/255}
      rg+=c[0]-c[1];gb+=c[1]-c[2];max=Math.max(max,Math.abs(c[0]-source(x+by)),Math.abs(c[2]-source(x-by)))
    }return {center,rg,gb,max}})
  ok(Math.max(...chroma.center.slice(0,3))-Math.min(...chroma.center.slice(0,3))<=1/255&&chroma.rg>0&&chroma.gb>0&&chroma.max<=1/255,`цветные края: центр равен, сдвиг по формуле ±1 уровень: ${JSON.stringify(chroma)}`)
  await gpu('spot',{}, {surface:true,pattern:'spot'})
  await gpu('glow',{bloom:1},{surface:true,pattern:'spot'})
  const halo=await ev(()=>[340,350,360,380].map(x=>window.__a3.pixel('glow',x,160)))
  ok(halo.every((c,i)=>c[0]>0&&c[3]>0&&(!i||c[0]<halo[i-1][0])),`свечение: RGB и альфа ореола убывают с расстоянием: ${JSON.stringify(halo)}`)
  await gpu('white',{}, {surface:true,pattern:'white'})
  await gpu('scan',{scanlines:.5},{surface:true,pattern:'white'})
  const scans=await ev(()=>{const a=window.__a3;let max=0,period=0;for(let y=0;y<192;y++){const got=a.pixel('scan',320,y)[0],f=(y+.5)/64*Math.PI;const expected=1-.5*.6*(.5-.5*Math.cos(f)*Math.sin(Math.PI/128)/(Math.PI/128));max=Math.max(max,Math.abs(got-expected));period=Math.max(period,Math.abs(got-a.pixel('scan',320,y+128)[0]))}return {max,period}})
  ok(scans.max<=1/255&&scans.period===0,`строки: синус, период две высоты клетки, интеграл по пикселю: ${JSON.stringify(scans)}`)
  await gpu('dark',{vignetteDark:.7},{surface:true,pattern:'white'})
  const dark=await ev(()=>{const a=window.__a3,p=a.pixel('dark',16,160)[0],q=(16.5/640-.5)*2,r=(160.5/320-.5)*2*.5,z=Math.min(1,q*q+r*r);return {center:a.pixel('dark',320,160)[0],edge:p,expected:1-.7*.8*z*z*(3-2*z)}})
  ok(dark.center===1&&Math.abs(dark.edge-dark.expected)<=1/255,'затемнение: центр прежний, край по радиальной формуле с пропорциями слоя')
  await gpu('grain0',{grain:.8},{surface:true,frame:0})
  await gpu('grain20',{grain:.8},{surface:true,frame:20})
  await gpu('grainLive',{grain:.8,animate:1},{surface:true,frame:20})
  await gpu('grainJump',{grain:.8,animate:1},{surface:true,frame:20})
  ok(await delta('grain0','grain20')===0&&await delta('grain20','grainLive')>0&&await delta('grainLive','grainJump')===0,'зерно: статично без animate, живёт с animate, повтор после прыжка до half-бита')
  const grainFormula=await ev(async()=>{const {pcg,hash01}=await import('/src/render/effects/noiseGlsl.ts'),a=window.__a3;let max=0;for(let y=23;y<100;y+=7)for(let x=31;x<200;x+=11){const expected=Math.round(.4*255)/255+(hash01(pcg(x,y,9187)[0])-.5)*.8*.12;max=Math.max(max,Math.abs(a.pixel('grain0',x,y)[0]-expected))}return max})
  ok(grainFormula<=1/255,`зерно размером 1: тот же PCG, численно ±1 уровень: ${grainFormula}`)
  const flick=[]
  for(let frame=0;frame<17;frame++){await gpu('flick',{animate:1,flicker:.2},{surface:true,frame});flick.push(await mean('flick'))}
  ok(Math.max(...flick)-Math.min(...flick)>.02&&flick.every(v=>v>=.4*.8-1/255&&v<=.4*1.2+1/255),`мерцание всей яркости в пределах заданной глубины: ${Math.min(...flick)}…${Math.max(...flick)}`)
  await gpu('flickOff',{flicker:1},{surface:true,frame:4});await gpu('base',{}, {surface:true})
  ok(await delta('flickOff','base')===0,'мерцание выключено без Живой отделки')

  section('Нулевые значения против предыдущего коммита')
  if(process.env.ASCII_BEFORE){
    const old=await open({url:process.env.ASCII_BEFORE})
    try {
      const scene=async(page,style)=>{
        await page.evaluate(style=>{const S=window.__editor;S.setState({clips:[],selection:[],subjects:[]});const s=S.getState();s.setProject({width:640,height:360,quality:1,fps:30,background:'#283144',motionBlur:false});const c=window.__project.newShapeClip(S.getState().project,0,{duration:1},{size:[640,360,0],fill:[.7,.3,.2,1],radius:0,strokeWidth:0});s.addClip(c);const fx=window.__effects.addEffect(c.id,'ascii');const t=S.getState().clips.find(t=>t.id===c.id);S.getState().updateClip(c.id,{props:{...t.props,[`fx:ascii:${fx}.style`]:{v:style,keys:[]}}})},style)
        return page.evaluate(()=>window.__frame.framePng(0))
      }
      const matches=[]
      for(const style of [0,1,5,10])matches.push((await scene(page,style))===(await scene(old.page,style)))
      ok(matches.every(Boolean),`четыре старые сцены без контуров и отделки до байта: ${matches}`)
    } finally {await old.close()}
  }

  section('Карточка, ключи и жизнь слоя')
  await reset()
  const id=await rect([.7,.4,.2,1]),fx=await addFx(id)
  await ev(id=>window.__editor.getState().setSelection([id]),id);await wait()
  await shot('v2-a3-card-closed')
  ok(await page.getByRole('button',{name:'Отделка',exact:true}).count()===1&&await page.locator(`[data-prop="${fxp(fx,'bloom')}"]`).count()===0,'Отделка свёрнута при нулевых значениях')
  await page.getByRole('button',{name:'Контуры',exact:true}).click()
  await page.locator(`[data-prop="${fxp(fx,'edges')}"] button`).last().click();await wait()
  ok(await page.locator(`[data-prop="${fxp(fx,'edgeSmooth')}"]`).count()===1,'Контуры включаются мышью и показывают Силу и Сглаживание')
  await page.getByRole('button',{name:'Отделка',exact:true}).click();await wait()
  const field=page.locator(`aside [data-prop="${fxp(fx,'bloom')}"]`)
  await setFx(id,fx,{colorMode:0,mono:[1,1,1,1]})
  await snap('uiBefore');await wait()
  await field.locator('[data-numfield]').click();await field.locator('input').fill('45');await field.locator('input').press('Enter');await snap('uiAfter');await wait()
  await page.keyboard.press('Meta+KeyZ');await snap('uiUndo')
  ok((await diff('uiBefore','uiAfter')).cnt>0&&(await diff('uiBefore','uiUndo')).cnt===0,'настоящее поле Свечение, одна отмена возвращает кадр до байта')
  await shot('v2-a3-card-open')
  const selector=page.locator(`[data-prop="${fxp(fx,'style')}"] select`)
  await selector.selectOption('3')
  ok(await page.getByRole('button',{name:'Контуры',exact:true}).count()===0&&await page.getByRole('button',{name:'Отделка',exact:true}).count()===1,'Двоичный скрывает Контуры, Отделка остаётся')
  await selector.selectOption('0')
  await setFx(id,fx,{edges:1,bloom:.38,scanlines:.35,curvature:.2,chroma:.3,vignetteDark:.35,grain:.14,flicker:.1,animate:1,mFlicker:.4,mFlickerRate:4,mDriftY:2})
  await setProp(id,fxp(fx,'bloom'),.38,[[0,.1],[60,.7]])
  for(const n of [20,59,60,61])await snap(`before${n}`,n)
  await snap('twice',20);await snap('far',99);await snap('jump',20)
  ok((await diff('before20','twice')).cnt===0&&(await diff('before20','jump')).cnt===0,'отделка вместе с мерцанием символов: повтор и прыжок до байта')
  await ev(id=>window.__cuts.splitAt(2,id),id)
  let cuts=0
  for(const n of [20,59,60,61]){await snap(`cut${n}`,n);cuts+=(await diff(`before${n}`,`cut${n}`)).cnt}
  ok(cuts===0,'разрез с живой отделкой, ключами и движением: обе стороны до байта')
  const copy=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id),copy=window.__project.cloneClip(c);s.setSelection([]);s.addClip(copy);s.updateClip(id,{hidden:true});return copy.id},id)
  await snap('copy',20)
  ok((await diff('before20','copy')).cnt===0,'копия сохраняет контуры, отделку, ключи и движение до байта')
  await ev(copy=>{const s=window.__editor.getState();s.setSelection([copy]);window.__groups.groupSelection()},copy)
  await snap('group',20)
  const saved=await ev(()=>Array.from(window.__snaps.group.data))
  await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('a3-ascii-stage',{create:true});await window.__folder.saveTo(dir);await window.__folder.openFrom(dir)})
  const folder=await ev(async()=>Array.from((await window.__frame.framePixels(20)).data))
  ok(saved.every((v,i)=>v===folder[i]),'настоящая OPFS: слой в группе, ключи отделки и кадр до байта')
  await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor&&!!window.__frame);await wait(500)
  const reloaded=await ev(async()=>Array.from((await window.__frame.framePixels(20)).data))
  ok(saved.every((v,i)=>v===reloaded[i]),'перезагрузка восстанавливает отделку до байта')
  const exported=await captureExport([3,20,61])
  ok(exported.every(v=>!v.missing&&v.cnt===0),`настоящий экспорт с отделкой и ключами равен превью: ${JSON.stringify(exported)}`)

  section('Фотография, видео, контуры фигуры и монитор')
  await reset([960,540]);await importFile(page,path.join(FIX,'photo.jpg'),1)
  const photoId=await ev(()=>window.__editor.getState().clips[0].id),photoFx=await addFx(photoId)
  await setFx(photoId,photoFx,{edges:1,colorMode:2,cols:100,bloom:.22,vignetteDark:.18})
  await hookPng(page,0,path.join(OUT,'v2-a3-photo-outlines.png'))
  await ev(id=>window.__editor.getState().setSelection([id]),photoId);await wait()
  await shot('v2-a3-photo-ui')
  const monitor={edges:0,colorMode:2,palette:1,bgMode:1,bloom:.38,scanlines:.35,curvature:.2,vignetteDark:.35,grain:.14,flicker:.1,animate:1}
  await setFx(photoId,photoFx,monitor)
  await hookPng(page,0,path.join(OUT,'v2-a3-photo-monitor.png'))
  await setFx(photoId,photoFx,{style:3,bloom:.5,mFlicker:.7,contrast:25,animate:1})
  for(const n of [0,3,6,9])await hookPng(page,n,path.join(OUT,`v2-a3-rain-${n}.png`))
  await ev(()=>window.__editor.setState({stageView:{scale:.5,ox:0,oy:0},previewQuality:.25}));await wait();await shot('v2-a3-quarter')
  await ev(()=>window.__editor.setState({previewQuality:1}));await page.setViewportSize({width:1024,height:800});
  if(!await page.locator(`[data-prop="${fxp(photoFx,'bloom')}"]`).count())await page.getByRole('button',{name:'Отделка',exact:true}).click()
  await page.locator(`[data-prop="${fxp(photoFx,'bloom')}"]`).scrollIntoViewIfNeeded();await shot('v2-a3-narrow')
  await page.setViewportSize({width:1512,height:1100})
  await reset([640,360]);await importFile(page,fixtures().video,1)
  const videoId=await ev(()=>window.__editor.getState().clips[0].id),videoFx=await addFx(videoId)
  await setFx(videoId,videoFx,{...monitor,edges:1,cols:60})
  await hookPng(page,15,path.join(OUT,'v2-a3-video-monitor.png'))
  const videoExport=await captureExport([3,15,30])
  ok(videoExport.every(v=>!v.missing&&v.cnt===0),`настоящее видео с отделкой: экспорт до байта ${JSON.stringify(videoExport)}`)

  section('Кэш картинки, сила, маска и отделка у всех стилей')
  await reset([640,360]);await importFile(page,fixtures().image,1)
  const stillId=await ev(()=>window.__editor.getState().clips[0].id),stillFx=await addFx(stillId)
  await setFx(stillId,stillFx,{edges:1,bloom:.4,grain:.2})
  const still=await runsOver([0,1,2,7,10])
  await setFx(stillId,stillFx,{animate:1})
  const live=await runsOver([0,1,2,7,10])
  await setFx(stillId,stillFx,{animate:0,mDriftX:5})
  const moving=await runsOver([0,1,2,7,10])
  ok(still.at(-1)===0&&live.at(-1)===4&&moving.at(-1)===4,`на картинке: кэш статичен, animate и движение его обновляют: ${still}; ${live}; ${moving}`)
  await ev(id=>window.__editor.getState().updateClip(id,{hidden:true}),stillId)
  const objectId=await rect([.7,.4,.2,1])
  await snap('maskOriginal')
  const maskFx=await addFx(objectId)
  await setFx(objectId,maskFx,{edges:1,bloom:.7,curvature:.7,chroma:.5,scanlines:.5,vignetteDark:.4,grain:.4,animate:1})
  await setFx(objectId,maskFx,{mix:0});await snap('mixZero')
  ok((await diff('maskOriginal','mixZero')).cnt===0,'сила 0 с полной отделкой сохраняет кадр до байта')
  await setFx(objectId,maskFx,{mix:1})
  const mask=await ev(({id,fx})=>window.__layerMasks.addMask(id,'rect',{w:640,h:360},fx),{id:objectId,fx:maskFx})
  await snap('masked')
  const outside=await ev(()=>{
    const a=window.__snaps.masked,b=window.__snaps.maskOriginal;let max=0
    for(let y=0;y<360;y++)for(let x=0;x<640;x++)if(x<155||x>485||y<85||y>275){const i=((359-y)*640+x)*4;for(let k=0;k<4;k++)max=Math.max(max,Math.abs(a.data[i+k]-b.data[i+k]))}return max
  })
  ok(outside===0,'маска применяется после отделки: снаружи исходный кадр до байта')
  await ev(({id,mask})=>window.__layerMasks.removeMask(id,mask),{id:objectId,mask})
  await snap('finishFlat');await setProp(objectId,'rotation',[18,30,9]);await snap('finish3d')
  await setProp(objectId,'rotation',[0,0,0]);await snap('finishBack')
  ok((await diff('finishFlat','finish3d')).cnt>1000&&(await diff('finishFlat','finishBack')).cnt===0,'3D слой с полной отделкой: поворот и точный возврат')
  await setProp(objectId,'rotation',[18,30,9])
  const styleExport=[]
  for(const style of [0,6,10]){
    await setFx(objectId,maskFx,{style,mFlicker:.5,curvature:.2})
    styleExport.push({style,frames:await captureExport([0,3,8])})
  }
  ok(styleExport.every(s=>s.frames.every(v=>!v.missing&&v.cnt===0)),`отделка, 3D и мерцание на буквах, брайле и плитках: экспорт до байта ${JSON.stringify(styleExport)}`)
  await setProp(objectId,'rotation',[0,0,0]);await setFx(objectId,maskFx,{mFlicker:0,animate:0,grain:0})
  const allStyles=[]
  for(let style=0;style<=10;style++){
    await setFx(objectId,maskFx,{style});await snap('styled')
    await hookPng(page,0,path.join(OUT,`v2-a3-style-${style}.png`))
    allStyles.push(await ev(()=>{const f=window.__snaps.styled;return f.data.some((v,i)=>i%4<3&&v>10)}))
  }
  ok(allStyles.every(Boolean),'все 11 стилей проходят полную цепочку отделки')

  section('Развёртка при масштабе 90%, Full HD/4K, прозрачный текст и простая фигура')
  await reset([640,360])
  const scanId=await rect([1,1,1,1]),scanFx=await addFx(scanId)
  await setFx(scanId,scanFx,{overlay:1,glyphOp:0,underlay:1,scanlines:.8,cols:400})
  const scanMeans=[]
  for(const scale of [1,.9]){
    await setProp(scanId,'scale',[scale,scale,1]);await snap('scale')
    scanMeans.push(await ev(scale=>{const f=window.__snaps.scale;let sum=0,n=0;for(let y=Math.ceil(180-170*scale);y<180+170*scale;y++)for(let x=100;x<540;x++){sum+=f.data[(y*f.W+x)*4];n++}return sum/n},scale))
  }
  // Среднее синуса за центральные 340 логических px: отклонение интеграла от 0,76 ограничено 1/(2π·число периодов).
  ok(scanMeans.every(v=>Math.abs(v-255*.76)<=1),`масштаб 100%/90%: средняя яркость развёртки по формуле ±1 уровень: ${scanMeans}`)
  await setProp(scanId,'scale',[1,1,1])
  await ev(()=>window.__editor.getState().setProject({width:1920,height:1080}))
  await setProp(scanId,'size',[1920,1080,0]);await setProp(scanId,'position',[960,540,0]);await setFx(scanId,scanFx,{cols:130,overlay:0,bloom:.4,curvature:.3,chroma:.2,scanlines:.35,vignetteDark:.3})
  const quality=await ev(async()=>{
    const s=window.__editor.getState();s.setProject({quality:1});const a=await window.__frame.framePixels(0);s.setProject({quality:2});const b=await window.__frame.framePixels(0);s.setProject({quality:1});let sa=0,sb=0;for(let i=0;i<a.data.length;i+=4)sa+=a.data[i];for(let i=0;i<b.data.length;i+=4)sb+=b.data[i];return {a:[a.W,a.H],b:[b.W,b.H],delta:Math.abs(sa/(a.W*a.H)-sb/(b.W*b.H))}
  })
  ok(quality.a[0]===1920&&quality.b[0]===3840&&quality.delta<=1,`Full HD/4K: отделка в единицах слоя, яркость ±1 уровень ${JSON.stringify(quality)}`)
  await hookPng(page,0,path.join(OUT,'v2-a3-fullhd.png'))
  await reset([640,360])
  const textId=await ev(()=>{const s=window.__editor.getState(),c=window.__project.newTextClip(s.project,0,{duration:1,text:'МОНИТОР'},{fontSize:90,textColor:[1,1,1,1]});s.addClip(c);return c.id})
  const textFx=await addFx(textId)
  await setFx(textId,textFx,{bgMode:4,colorMode:0,bloom:.8,grain:.2,cols:70})
  await hookPng(page,0,path.join(OUT,'v2-a3-transparent-text.png'))

  // Своя простая ракета: та же композиция, что на эталоне, без чужих ресурсов.
  const rocket=await ev(()=>{
    const canvas=new OffscreenCanvas(700,720),c=canvas.getContext('2d');c.fillStyle='#08090c';c.fillRect(0,0,700,720)
    const g=c.createLinearGradient(285,0,400,0);g.addColorStop(0,'#c8b9ee');g.addColorStop(.45,'#7068af');g.addColorStop(1,'#252742');c.fillStyle=g
    c.beginPath();c.moveTo(350,120);c.bezierCurveTo(300,190,300,290,305,345);c.lineTo(270,435);c.lineTo(310,420);c.lineTo(315,445);c.lineTo(385,445);c.lineTo(390,420);c.lineTo(430,435);c.lineTo(395,345);c.bezierCurveTo(400,290,400,190,350,120);c.fill()
    c.fillStyle='#101526';c.beginPath();c.ellipse(350,270,25,40,0,0,Math.PI*2);c.fill()
    const flame=c.createLinearGradient(0,445,0,650);flame.addColorStop(0,'#ffffff');flame.addColorStop(.35,'#aaa1e4');flame.addColorStop(1,'#08090c');c.fillStyle=flame;c.beginPath();c.moveTo(320,445);c.lineTo(380,445);c.lineTo(350,650);c.fill()
    return canvas.convertToBlob({type:'image/png'}).then(async b=>Array.from(new Uint8Array(await b.arrayBuffer())))
  })
  const rocketPath=path.join(FIX,'a3-rocket.png');fs.writeFileSync(rocketPath,Buffer.from(rocket))
  await reset([700,720]);await importFile(page,rocketPath,1)
  const rocketId=await ev(()=>window.__editor.getState().clips[0].id),rocketFx=await addFx(rocketId)
  await setFx(rocketId,rocketFx,{edges:1,colorMode:2,cols:100,bloom:.22,vignetteDark:.18})
  await hookPng(page,0,path.join(OUT,'v2-a3-rocket-outlines.png'))
  await setFx(rocketId,rocketFx,monitor)
  await hookPng(page,0,path.join(OUT,'v2-a3-rocket-monitor.png'))
  await ev(id=>window.__editor.getState().setSelection([id]),rocketId);await wait()
  if(!await page.locator(`[data-prop="${fxp(rocketFx,'bloom')}"]`).count())await page.getByRole('button',{name:'Отделка',exact:true}).click();await shot('v2-a3-rocket-card')
  await page.locator('aside > div').first().evaluate(el=>el.scrollTop=el.scrollHeight);await shot('v2-a3-card-scrolled')

  ok(errors.length===0,`нет ошибок консоли (${errors.length})`)
} finally { await app.close() }
finish()
