// A4: настоящий Chrome/Metal, RGBA16F, численные свойства роя и настоящие слои/экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
const app=await open({viewport:{width:1512,height:1100}})
const {page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg)
const fxp=(id,key)=>`fx:ascii:${id}.${key}`
const wait=(ms=330)=>page.waitForTimeout(ms)
const reset=(size=[640,360],p={})=>ev(({size,p})=>{
 const S=window.__editor
 S.setState({clips:[],subjects:[],rowView:{},sectionOpen:{},selection:[],keySelection:new Set(),graphOpen:false,graphFocus:null,range:null})
 S.getState().setProject({width:size[0],height:size[1],fps:30,quality:1,background:'#000000',motionBlur:false,...p})
 window.__playback.seek(0)
},{size,p})
const rect=(color=[1,1,1,1],size)=>ev(({color,size})=>{
 const S=window.__editor,P=S.getState().project,c=window.__project.newShapeClip(P,0,{duration:4},{size:[...(size??[P.width,P.height]),0],fill:color,radius:0,strokeWidth:0})
 S.getState().setSelection([]);S.getState().addClip(c);S.getState().setSelection([]);return c.id
},{color,size})
const addFx=id=>ev(id=>window.__effects.addEffect(id,'ascii'),id)
const setProp=(id,p,v,keys=[])=>ev(({id,p,v,keys})=>{
 const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id)
 s.updateClip(id,{props:{...c.props,[p]:{v,keys:keys.map(([f,v],i)=>({id:`a4a${p}${i}`,f,v,ease:{kind:'linear'}}))}}})
},{id,p,v,keys})
const setFx=async(id,fx,v)=>{for(const k in v)await setProp(id,fxp(fx,k),v[k])}
const snap=(name,n=0)=>ev(async({name,n})=>{window.__snaps??={};window.__snaps[name]=await window.__frame.framePixels(n)},{name,n})
const diff=(a,b)=>ev(([a,b])=>{
 const A=window.__snaps[a].data,B=window.__snaps[b].data;let max=0,cnt=0
 for(let i=0;i<A.length;i++){const d=Math.abs(A[i]-B[i]);max=Math.max(max,d);cnt+=d>0}return{max,cnt}
},[a,b])
const setup=()=>ev(async()=>{
 const T=await import('/node_modules/.vite/deps/three.js'),{FxRunner}=await import('/src/render/FxRunner.ts')
 const {pcg,hash01}=await import('/src/render/effects/noiseGlsl.ts')
 const renderer=new T.WebGLRenderer({canvas:new OffscreenCanvas(16,16)}),runner=new FxRunner(renderer)
 const def=window.__fx.EFFECTS.find(e=>e.type==='ascii'),defaults=Object.fromEntries(def.params.map(p=>[p.key,p.def]))
 let serial=0
 window.__a4={renderer,runner,def,frames:{},pcg,hash01,
 run(name,values={},config={}){
  const {W=960,H=540,pattern='square',frame=0,pointMask=0,unitPoints=false,probe=false,px=1,rect=[0,0,1,1],measure=false}=config
  const bytes=new Uint8Array(W*H*4)
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const q=x/W,r=y/H;let v=1,a=1
   if(pattern==='square')v=q>.35&&q<.65&&r>.35&&r<.65?1:0
   if(pattern==='spot')v=q>.47&&q<.53&&r>.45&&r<.55?1:0,a=v
   if(pattern==='steps')v=[.45,.6,.8,1][Math.min(3,Math.floor(q*4))]
   if(pattern==='black')v=0
   if(pattern==='gray')v=.35
   const i=(y*W+x)*4;bytes[i]=bytes[i+1]=bytes[i+2]=Math.round(v*255);bytes[i+3]=Math.round(a*255)
  }
  const tex=new T.DataTexture(bytes,W,H);tex.minFilter=tex.magFilter=T.LinearFilter;tex.needsUpdate=true
  const v={...defaults,style:11,pAmount:1,autoLevels:0,cutoff:0,boost:0,bgMode:4,colorMode:0,mono:[1,1,1,1],pDrift:0,pGather:1,pSplash:0,animate:1,pSpeedPhase:frame/30,...values}
  const impl={...def,render(ctx,input,v,data){
   return def.render({...ctx,rect,points(vertex,fragment,uniforms,count,base){
    window.__a4.drawCount=count
    if(probe){
     vertex=vertex.replace('out vec4 vColor;','out vec4 vColor; out float vSpark;').replace('bool spark = ms.x >= 1.0-uSplash;','bool spark = ms.x >= 1.0-uSplash; vSpark=spark?1.0:0.0;')
     vertex=`#define main originalMain\n${vertex}\n#undef main\nvoid main(){originalMain();if(gl_VertexID>=8192||vColor.a<=0.0){gl_Position=vec4(2.,2.,0.,1.);return;}vColor=vec4(gl_Position.xy,vSpark,1.);vec2 p=vec2(gl_VertexID%int(uSize.x),gl_VertexID/int(uSize.x));gl_Position=vec4((p+0.5)/uSize*2.-1.,0.,1.);gl_PointSize=1.;}`
     fragment='in vec4 vColor;out vec4 o;void main(){o=vColor;}'
    }
    if(pointMask||unitPoints)vertex=`#define main originalMain\n${vertex}\n#undef main\nvoid main(){originalMain();${pointMask?`if(gl_VertexID%${pointMask}!=0)gl_Position=vec4(2.,2.,0.,1.);`:''}${unitPoints?'gl_PointSize=1.0;vColor=vec4(1.0);':''}}`
    const img=ctx.points(vertex,fragment,uniforms,count,base);window.__a4.lastPoints=img
    return img
   }},input,v,data)
  }}
  renderer.resetState()
  const run=()=>runner.run('a4',String(++serial),[{def:impl,values:v}],{tex,x0:-W/2,y0:-H/2,x1:W/2,y1:H/2,opaque:false,frameSource:true},1,px,0,{frame,time:frame/30},{width:W,height:H})
  run()
  let ms
  if(measure){const gl=renderer.getContext();gl.finish();const start=performance.now();run();gl.finish();ms=performance.now()-start}
  const read=img=>{const raw=new Uint16Array(img.width*img.height*4);renderer.readRenderTargetPixels(img.rt,0,0,img.width,img.height,raw);return Float32Array.from(raw,T.DataUtils.fromHalfFloat)}
  this.frames[name]={W,H,data:read(probe?this.lastPoints:runner.cache.get('a4').img)}
  tex.dispose();runner.endFrame(()=>true);return ms
 },
 delta(a,b){const A=this.frames[a].data,B=this.frames[b].data;let max=0;for(let i=0;i<A.length;i++)max=Math.max(max,Math.abs(A[i]-B[i]));return max},
 stats(name){const {W,H,data:d}=this.frames[name];let sum=0,area=0,xsum=0,ysum=0,out=[0,0,0,0],bands=[0,0,0]
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const a=d[(y*W+x)*4+3];sum+=a;area+=a>1/255;xsum+=a*x;ysum+=a*y
   if(x>W*.66)out[0]+=a;if(y>H*.66)out[1]+=a;if(x<W*.34)out[2]+=a;if(y<H*.34)out[3]+=a
   if(x>W*.66&&x<W*.96&&y>H*.25&&y<H*.75)bands[Math.min(2,Math.floor((x/W-.66)/.1))]+=a
  }return{sum,area,x:xsum/sum,y:ysum/sum,out,bands}
 },
 components(name){const {W,H,data:d}=this.frames[name],seen=new Uint8Array(W*H),areas=[[],[],[],[]]
  for(let i=0;i<seen.length;i++){if(seen[i]||d[i*4+3]<.015)continue
   const q=[i];seen[i]=1;let area=0,xs=0
   for(let j=0;j<q.length;j++){const k=q[j],x=k%W,y=Math.floor(k/W);area++;xs+=x
    for(const [dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]){const xx=x+dx,yy=y+dy,n=yy*W+xx;if(xx>=0&&xx<W&&yy>=0&&yy<H&&!seen[n]&&d[n*4+3]>=.015){seen[n]=1;q.push(n)}}
   }const band=Math.min(3,Math.floor(xs/area/W*4));areas[band].push(area)
  }return areas.map(a=>({count:a.length,median:a.sort((a,b)=>a-b)[Math.floor(a.length/2)]}))
 },
 }
})
const gpu=(name,values={},config={})=>ev(({name,values,config})=>window.__a4.run(name,values,config),{name,values,config})
const delta=(a,b)=>ev(([a,b])=>window.__a4.delta(a,b),[a,b])
const stats=name=>ev(name=>window.__a4.stats(name),name)
const live={style:11,bgMode:1,animate:1}
const captureExport=frames=>ev(async frames=>{
 const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,fps=window.__editor.getState().project.fps,got=new Map()
 proto.render=function(sc){const r=orig.call(this,sc),n=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(n)&&sc.supersample!==undefined){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const data=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();got.set(n,data)}return r}
 try{const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
 const out=[];for(const n of frames){const a=got.get(n),b=(await window.__frame.framePixels(n)).data;let cnt=0;if(a)for(let i=0;i<a.length;i++)cnt+=a[i]!==b[i];out.push({n,missing:!a,cnt})}return out
},frames)
const probe=(name,v={},frame=60)=>gpu(name,{pDrift:0,pGather:1,pSplash:1,pSpread:0,...v},{W:1024,H:512,pattern:'white',frame,probe:true})
const readProbe=name=>ev(name=>Array.from(window.__a4.frames[name].data.slice(0,8192*4)),name)
const photo=path.join(FIX,'photo.jpg')
try{
 section('Количество и доля вылетающих')
 await setup()
 const amounts=[]
 for(const amount of[1,2,4]){
  await gpu('amount'+amount,{pAmount:amount},{W:1448,H:1448,pattern:'white'})
  amounts.push({amount,count:await ev(()=>window.__a4.drawCount),...(await stats('amount'+amount))})
 }
 ok(amounts.every(v=>v.count===524176*v.amount),'100/200/400% рисуют 524176/1048352/2096704 постоянных точек')
 ok(amounts.every(v=>Math.abs(v.sum/amounts[0].sum-1)<.05),`количество до 400% сохраняет яркость ±5%: ${amounts.map(v=>v.sum/amounts[0].sum)}`)
 const fractions=[]
 for(const pSplash of[0,.2,1]){await probe('fraction',{pSplash});const d=await readProbe('fraction');let alive=0,flying=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>0){alive++;flying+=d[i+2]}fractions.push({pSplash,alive,flying})}
 ok(fractions[0].flying===0&&fractions[2].flying===fractions[2].alive&&fractions.every(v=>v.alive===8192)&&Math.abs(fractions[1].flying/8192-.2)<.02,`Вылетает теперь от 0 до всех точек, 20% с погрешностью выборки: ${JSON.stringify(fractions)}`)

 section('Направление, дальность и разброс')
 await probe('short',{pReach:.5});await probe('long',{pReach:1});await probe('diagonal',{pAngle:45});await probe('spread',{pSpread:120});await probe('origin',{pSplash:0})
 const trajectories=await ev(()=>{
  const f=window.__a4.frames,base=f.origin.data,short=f.short.data,long=f.long.data,diagonal=f.diagonal.data,spread=f.spread.data
  let linear=0,angleError=0,spreadCount=0,count=0
  for(let i=0;i<8192*4;i+=4){if(!base[i+3])continue;const x=(long[i]-base[i])*512,y=(long[i+1]-base[i+1])*256;if(Math.hypot(x,y)<12)continue
   linear=Math.max(linear,Math.abs((long[i]-base[i])*512-2*(short[i]-base[i])*512))
   angleError=Math.max(angleError,Math.abs((diagonal[i]-base[i])*512-(diagonal[i+1]-base[i+1])*256))
   spreadCount+=Math.abs((spread[i+1]-base[i+1])*256)>4;count++
  }return{linear,angleError,spreadCount,count}
 })
 // Четыре закодированные half-координаты при ширине 1024: ошибка комбинации ограничена 3 px.
 ok(trajectories.linear<=3&&trajectories.count>1000,`удвоение дальности удваивает смещение ±3 px half-кодирования: ${JSON.stringify(trajectories)}`)
 ok(trajectories.angleError<=3,'направление 45° даёт одинаковые X/Y в пикселях прямоугольного слоя ±3 px')
 ok(trajectories.spreadCount>trajectories.count*.6,'Разброс 120° раскрывает конус, Дальность управляет полётом независимо от доли')
 await probe('down',{pMelt:1,pAngle:180})
 const down=await ev(()=>{const a=window.__a4.frames.down.data,b=window.__a4.frames.origin.data;let wrong=0,moved=0;for(let i=0;i<8192*4;i+=4)if(a[i+3]&&a[i+1]-b[i+1]>.005){moved++;wrong+=Math.abs(a[i]-b[i])>.001}return{wrong,moved}})
 ok(down.wrong===0&&down.moved>1000,'Стекание направляет поток вниз и совместимо с выбором характера')

 section('Ветер, волны и вихрь по формулам')
 for(const behavior of[1,2,3])await probe('behavior'+behavior,{pBehavior:behavior,pFlow:1,pSplash:1})
 const formula=await ev(()=>{
  const rig=window.__a4,{pcg,hash01}=rig,result=[]
  for(const behavior of[1,2,3]){
   const d=rig.frames['behavior'+behavior].data;let max=0,checked=0
   for(let id=0;id<8192;id+=17){const h=pcg(id,1,9187),r=h.map(hash01),q=[(id%724+r[0])/724,(Math.floor(id/724)+r[1])/724],physical=[q[0]*2,q[1]]
    const k=Math.min(63,Math.floor(r[0]*64)),phase=2*(.1+.22*k/63),life=(phase-Math.floor(phase)+r[1])%1,reach=.1+.7*r[2]
    let bx=0,by=0
    if(behavior===1){bx=reach*(.2*life+.8*life*life)*.5;by=Math.sin(physical[1]*13+2+life*4)*life*.16}
    if(behavior===2){bx=reach*life*life*.5;by=Math.sin(life*12+physical[1]*9-2)*life*.16}
    if(behavior===3){const a=life*5.2;bx=Math.cos(a)*life*life*reach*.5;by=Math.sin(a)*life*life*reach}
    if(!d[id*4+3])continue
    max=Math.max(max,Math.abs(d[id*4]-(2*q[0]-1+bx)),Math.abs(d[id*4+1]-(2*q[1]-1+by)));checked++
   }result.push({behavior,max,checked})
  }return result
 })
 // Координаты пишутся в RGBA16F, у |p|≤2 один half-шаг не больше 1/1024.
 ok(formula.every(v=>v.checked>400&&v.max<=1/1024),`три разных траектории совпали с формулами ±1 half-шаг: ${JSON.stringify(formula)}`)

 await probe('windZero',{pBehavior:1,pFlow:1,pReach:0});await probe('windField',{pBehavior:1,pFlow:1,pReach:0,pSplash:0})
 const stopped=await ev(()=>{const a=window.__a4.frames.windZero.data,b=window.__a4.frames.windField.data;let max=0;for(let i=0;i<8192*4;i+=4)for(let k=0;k<2;k++)max=Math.max(max,Math.abs(a[i+k]-b[i+k]));return max})
 ok(stopped===0,'Дальность 0 останавливает весь полёт, включая поперечные порывы ветра; неподвижный рисунок остаётся на месте')

 section('Куски держат изображение внутри и расходятся независимо')
 await probe('pieces0',{pBehavior:4,pFlow:1,pSplash:0,pChunk:.12});await probe('pieces',{pBehavior:4,pFlow:1,pChunk:.12})
 const rigid=await ev(()=>{
  const rig=window.__a4,a=rig.frames.pieces0.data,b=rig.frames.pieces.data,groups=new Map();let max=0,pairs=0
  for(let id=0;id<8192;id++){
   if(!a[id*4+3]||!b[id*4+3])continue
   const h=rig.pcg(id,1,9187).map(rig.hash01),q=[(id%724+h[0])/724,(Math.floor(id/724)+h[1])/724],key=`${Math.floor(q[0]/.06)}:${Math.floor(q[1]/.12)}`
   const pair=groups.get(key)
   if(pair===undefined){groups.set(key,id);continue}
   if(Math.abs((a[id*4]-a[pair*4])*512)<20)continue
   const da=Math.hypot((a[id*4]-a[pair*4])*512,(a[id*4+1]-a[pair*4+1])*256),db=Math.hypot((b[id*4]-b[pair*4])*512,(b[id*4+1]-b[pair*4+1])*256)
   max=Math.max(max,Math.abs(da-db));pairs++
  }return{max,pairs,groups:groups.size}
 })
 ok(rigid.pairs>1000&&rigid.groups>10&&rigid.max<=3,`точки внутри куска сохраняют взаимные расстояния ±3 px half-кодирования: ${JSON.stringify(rigid)}`)
 await probe('smallPieces',{pBehavior:4,pFlow:1,pChunk:.04});await probe('largePieces',{pBehavior:4,pFlow:1,pChunk:.2})
 ok(await delta('smallPieces','largePieces')>0,'Размер кусков меняет разбиение, а не число точек')
 const stationary=[]
 for(let behavior=0;behavior<5;behavior++){
  const v={pBehavior:behavior,pSplash:.55,pDrift:1,pFlow:1,pDisperse:0}
  await probe('from0',v,0);await probe('to60',v,60)
  stationary.push(await ev(behavior=>{const a=window.__a4.frames.from0.data,b=window.__a4.frames.to60.data;let base=0,baseMoved=0,flying=0,flyingMoved=0;for(let i=0;i<8192*4;i+=4)if(a[i+3]&&b[i+3]){const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]));if(a[i+2]===0){base++;baseMoved+=d>0}else{flying++;flyingMoved+=d>.002}}return{behavior,base,baseMoved,flying,flyingMoved}},behavior))
 }
 ok(stationary.every(v=>v.base>1000&&v.baseMoved===0&&v.flyingMoved>v.flying*.75),`при всех поведениях неподвижная часть стоит до half-бита, двигаются только вылетающие: ${JSON.stringify(stationary)}`)
 const repeats=[]
 for(let behavior=0;behavior<5;behavior++){
  const v={pBehavior:behavior,pFlow:1,pSplash:.7,pDrift:.4}
  await gpu('direct',v,{frame:60});await gpu('past',v,{frame:0});await gpu('future',v,{frame:120});await gpu('jump',v,{frame:60})
  repeats.push(await delta('direct','jump'))
 }
 ok(repeats.every(d=>d===0),'все пять поведений без состояния: кадр после перемотки совпадает до half-бита')
 await gpu('paused0',{pBehavior:2,pFlow:1,animate:0},{frame:0});await gpu('paused60',{pBehavior:2,pFlow:1,animate:0},{frame:60})
 ok(await delta('paused0','paused60')===0,'Анимация выкл останавливает и частицы, и волну')
 const quality=[]
 for(const behavior of[2,4]){
  for(const [name,W,H]of[['hd',1920,1080],['fourK',3840,2160]])await gpu(name,{pBehavior:behavior,pAmount:4,pFlow:1,pDrift:0,pGather:1,pSplash:.6,pDisperse:.2},{W,H,pattern:'white',frame:60,probe:true})
  quality.push(await ev(()=>{const a=window.__a4.frames.hd.data,b=window.__a4.frames.fourK.data;let max=0;for(let i=0;i<8192*4;i++)max=Math.max(max,Math.abs(a[i]-b[i]));return max}))
 }
 ok(quality.every(v=>v===0),'Волны и Куски при 400%: нормализованные координаты и доля вылета совпадают Full HD/4K до half-бита')
 const perf=await gpu('maximum',{pAmount:4,pBehavior:2,pFlow:1,pSplash:.8,pDrift:.35},{W:1080,H:1920,pattern:'white',measure:true})
 console.log('A4a: 2096704 точки, волны, 1080×1920:',perf,'мс')
 ok(perf<12,`максимальное количество с волнами <12 мс: ${perf.toFixed(2)} мс`)
 await ev(()=>{window.__a4.runner.dispose();window.__a4.renderer.dispose();delete window.__a4})

 section('Карточка и старый проект без Отделки')
 await reset([960,540]);await importFile(page,photo,1)
 let id=await ev(()=>window.__editor.getState().clips[0].id),fx=await addFx(id)
 await ev(id=>window.__editor.getState().setSelection([id]),id);await wait()
 const style=page.locator(`[data-prop="${fxp(fx,'style')}"] select`);await style.selectOption('11');await wait()
 const props=await ev(({id,fx})=>{const c=window.__editor.getState().clips.find(c=>c.id===id);return{animate:c.props[`fx:ascii:${fx}.animate`].v,amount:c.props[`fx:ascii:${fx}.pAmount`].v,flying:c.props[`fx:ascii:${fx}.pSplash`].v,groups:window.__fx.EFFECTS.find(e=>e.type==='ascii').params.map(p=>p.group).filter(Boolean)}},{id,fx})
 ok(props.animate===1&&props.amount===2&&props.flying===.55&&!props.groups.includes('Отделка')&&await page.getByRole('button',{name:'Движение частиц',exact:true}).count()===1,'по умолчанию 200% точек и вылетает 55%; Анимация в Движении частиц, Отделки нет')
 const amountField=page.locator(`[data-prop="${fxp(fx,'pAmount')}"]`)
 await amountField.scrollIntoViewIfNeeded();await snap('beforeAmount');await wait()
 await amountField.locator('[data-numfield]').click();await amountField.locator('input').fill('400');await amountField.locator('input').press('Enter');await wait();await snap('afterAmount')
 ok(await ev(({id,fx})=>window.__editor.getState().clips.find(c=>c.id===id).props[`fx:ascii:${fx}.pAmount`].v===4,{id,fx}),'реальное поле позволяет выставить 400%')
 await page.keyboard.press('Meta+KeyZ');await snap('undoAmount');ok((await diff('beforeAmount','undoAmount')).cnt===0,'количество 400% отменяется одним шагом до байта')
 await setFx(id,fx,{bgMode:1,pSplash:.65,pFlow:1,pReach:1.2,pAmount:2})
 const behaviorField=page.locator(`[data-prop="${fxp(fx,'pBehavior')}"] select`)
 await behaviorField.selectOption('4');await wait()
 ok(await page.locator(`[data-prop="${fxp(fx,'pChunk')}"]`).count()===1,'размер кусков появляется только в нужном поведении')
 await behaviorField.selectOption('1');await wait();ok(await page.locator(`[data-prop="${fxp(fx,'pChunk')}"]`).count()===0,'при Ветре размер кусков скрыт')
 await shot('v2-a4a-motion-ui')
 await ev(({id,fx})=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),props={...c.props};for(const k of['bloom','scanlines','curvature','chroma','vignetteDark','grain','flicker'])props[`fx:ascii:${fx}.${k}`]={v:1,keys:[{id:`obsolete-${k}`,f:0,v:1,ease:{kind:'linear'}}]};S.getState().updateClip(id,{props})},{id,fx})
 await snap('legacy',20);const beforeReload=await ev(()=>Array.from(window.__snaps.legacy.data))
 await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor&&!!window.__frame);await wait(500)
 const migrated=await ev(async({id,fx,beforeReload})=>{const c=window.__editor.getState().clips.find(c=>c.id===id),removed=['bloom','scanlines','curvature','chroma','vignetteDark','grain','flicker'];const data=(await window.__frame.framePixels(20)).data;return{missing:removed.every(k=>!c.props[`fx:ascii:${fx}.${k}`]),same:data.every((v,i)=>v===beforeReload[i]),amount:c.props[`fx:ascii:${fx}.pAmount`].v}},{id,fx,beforeReload})
 ok(migrated.missing&&migrated.same&&migrated.amount===2,'перезагрузка удаляет отменённые экранные параметры с ключами, остальные значения и кадр сохраняются')

 section('Пять вариантов на фото, ключи и настоящий экспорт')
 await ev(id=>window.__editor.getState().updateClip(id,{duration:.6}),id)
 const results=[]
 for(let behavior=0;behavior<5;behavior++){
  await setFx(id,fx,{pBehavior:behavior,pAmount:2,pReach:1.2,pSplash:.65,pFlow:1,pChunk:.1})
  await setProp(id,fxp(fx,'pSpeed'),1,[[0,.5],[18,1.5]])
  await setProp(id,fxp(fx,'pDisperse'),0,[[0,0],[18,.8]])
  for(const n of[0,6,12])await hookPng(page,n,path.join(OUT,`v2-a4a-photo-${behavior}-${n}.png`))
  results.push({behavior,frames:await captureExport([0,6,12])})
 }
 ok(results.every(v=>v.frames.every(f=>!f.missing&&f.cnt===0)),`все поведения со скоростью и распадом по ключам: экспорт равен превью до байта ${JSON.stringify(results)}`)
 await setFx(id,fx,{pBehavior:4});await setProp(id,fxp(fx,'pDisperse'),0);await setProp(id,fxp(fx,'pSpeed'),1)
 await snap('beforeSplit',12);await wait();await ev(id=>window.__cuts.splitAt(.3,id),id);await snap('afterSplit',12)
 ok((await diff('beforeSplit','afterSplit')).cnt===0,'куски после разреза сохраняют траекторию до байта')
 await wait();await page.keyboard.press('Meta+KeyZ');await setProp(id,'rotation',[16,28,7]);const threeD=await captureExport([0,6,12])
 ok(threeD.every(f=>!f.missing&&f.cnt===0),'кусочки на 3D-слое: экспорт равен превью до байта')
 await hookPng(page,6,path.join(OUT,'v2-a4a-chunks-3d.png'))
 await setProp(id,'rotation',[0,0,0]);await setProp(id,fxp(fx,'pDisperse'),0,[[0,0],[18,1]])
 const movie=await exportTo(page,'v2-a4a-chunks-motion');for(const n of[0,6,12,17])exportFrame(movie,n,path.join(OUT,`v2-a4a-movie-${n}.png`))
 ok(fs.statSync(movie).size>1000,'короткий MP4 с распадом на куски создан, четыре кадра извлечены')
 await page.setViewportSize({width:1024,height:900});await ev(id=>window.__editor.getState().setSelection([id]),id);await wait()
 await page.locator(`[data-prop="${fxp(fx,'pDisperse')}"]`).scrollIntoViewIfNeeded();await shot('v2-a4a-narrow')
 await page.getByRole('button',{name:'Движение частиц',exact:true}).click();await shot('v2-a4a-collapsed')
 await page.getByRole('button',{name:'Движение частиц',exact:true}).click();await shot('v2-a4a-expanded')
 await page.setViewportSize({width:1512,height:1100})
 const rocket=await ev(()=>{
  const canvas=new OffscreenCanvas(700,720),c=canvas.getContext('2d');c.fillStyle='#000';c.fillRect(0,0,700,720)
  const g=c.createLinearGradient(290,0,410,0);g.addColorStop(0,'#ecd8ff');g.addColorStop(.35,'#b879ff');g.addColorStop(.7,'#7526c4');g.addColorStop(1,'#210936');c.fillStyle=g
  c.beginPath();c.moveTo(350,155);c.bezierCurveTo(307,205,304,300,312,369);c.lineTo(273,446);c.lineTo(311,430);c.lineTo(321,454);c.lineTo(379,454);c.lineTo(389,430);c.lineTo(427,446);c.lineTo(388,369);c.bezierCurveTo(396,300,393,205,350,155);c.fill()
  const wings=c.createLinearGradient(270,390,430,390);wings.addColorStop(0,'#fff0ff');wings.addColorStop(.5,'#d896ff');wings.addColorStop(1,'#fff0ff');c.fillStyle=wings
  c.beginPath();c.moveTo(310,350);c.lineTo(269,445);c.lineTo(302,433);c.lineTo(323,377);c.fill();c.beginPath();c.moveTo(390,350);c.lineTo(431,445);c.lineTo(398,433);c.lineTo(377,377);c.fill()
  c.fillStyle='#040206';c.beginPath();c.ellipse(360,285,23,37,-.12,0,Math.PI*2);c.fill()
  const flame=c.createLinearGradient(0,465,0,610);flame.addColorStop(0,'#fff6ed');flame.addColorStop(.25,'#ffb48a');flame.addColorStop(.65,'#ff5b0a');flame.addColorStop(1,'#160000');c.fillStyle=flame
  c.beginPath();c.moveTo(324,465);c.lineTo(376,465);c.bezierCurveTo(382,510,370,565,350,610);c.bezierCurveTo(330,565,318,510,324,465);c.fill()
  return canvas.convertToBlob({type:'image/png'}).then(async b=>Array.from(new Uint8Array(await b.arrayBuffer())))
 })
 const rocketPath=path.join(FIX,'a4-rocket.png');fs.writeFileSync(rocketPath,Buffer.from(rocket))
 await reset([700,720]);await importFile(page,rocketPath,1)
 const rocketId=await ev(()=>window.__editor.getState().clips[0].id),rocketFx=await addFx(rocketId)
 await setFx(rocketId,rocketFx,{style:11,bgMode:1,pAmount:4,pSplash:.75,pReach:1.5,pFlow:1.5,pChunk:.1,pSpeed:1.5})
 for(let behavior=0;behavior<5;behavior++){
  await setFx(rocketId,rocketFx,{pBehavior:behavior})
  for(const n of[0,15,30,60])await hookPng(page,n,path.join(OUT,`v2-a4a-rocket-${behavior}-${n}.png`))
 }
 await setFx(rocketId,rocketFx,{pBehavior:2});await ev(()=>window.__editor.setState({previewQuality:.25}));await wait(800)
 await shot('v2-a4a-waves-quarter');await ev(()=>window.__editor.setState({previewQuality:1}))
 await reset([540,960]);await importFile(page,fixtures().video,1)
 const videoId=await ev(()=>window.__editor.getState().clips[0].id),videoFx=await addFx(videoId)
 await ev(videoId=>window.__editor.getState().updateClip(videoId,{duration:.6}),videoId)
 await setFx(videoId,videoFx,{style:11,bgMode:1,pBehavior:2,pFlow:1.5,pSplash:.8,pAmount:4})
 await ev(({videoId,videoFx})=>window.__layerMasks.addMask(videoId,'ellipse',{w:540,h:960},videoFx),{videoId,videoFx})
 const wavesVideo=await captureExport([0,6,12])
 await hookPng(page,12,path.join(OUT,'v2-a4a-video-waves-mask.png'))
 ok(wavesVideo.every(f=>!f.missing&&f.cnt===0),'настоящее видео, волны, 400% и маска эффекта: экспорт равен превью до байта')
 ok(errors.length===0,`нет ошибок консоли: ${errors.length}`)
}finally{await app.close()}
finish()
