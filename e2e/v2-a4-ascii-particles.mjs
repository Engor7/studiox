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
 s.updateClip(id,{props:{...c.props,[p]:{v,keys:keys.map(([f,v],i)=>({id:`a4${p}${i}`,f,v,ease:{kind:'linear'}}))}}})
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
  const {W=960,H=540,pattern='square',frame=0,pointMask=0,unitPoints=false,positionProbe=false,px=1,rect=[0,0,1,1],measure=false}=config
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
    if(positionProbe){
     vertex=`#define main originalMain\n${vertex}\n#undef main\nvoid main(){originalMain();if(gl_VertexID>=8192||vColor.a<=0.0){gl_Position=vec4(2.,2.,0.,1.);return;}vColor=vec4(gl_Position.xy,0.,1.);vec2 p=vec2(gl_VertexID%int(uSize.x),gl_VertexID/int(uSize.x));gl_Position=vec4((p+0.5)/uSize*2.-1.,0.,1.);gl_PointSize=1.;}`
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
  this.frames[name]={W,H,data:read(positionProbe?this.lastPoints:runner.cache.get('a4').img)}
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
try{
 section('Частицы и формулы в RGBA16F')
 await setup()
 await gpu('black',{}, {pattern:'black'})
 ok((await stats('black')).sum===0,'чёрный вход: ни одной светящейся точки')
 await gpu('square');const baseline=await stats('square')
 ok(baseline.sum>0&&baseline.out.every(n=>n===0),'без искр, дыхания и разлёта за квадратом строго пусто')
 await gpu('cutoff',{cutoff:.6},{pattern:'gray'});await gpu('uncut',{cutoff:0},{pattern:'gray'})
 ok((await stats('cutoff')).sum===0&&(await stats('uncut')).sum>0,'порог 0,18+0,5·cutoff убирает серое 0,35')
 await gpu('all',{}, {pattern:'white',W:1448,H:1448});await gpu('half',{pAmount:.5},{pattern:'white',W:1448,H:1448})
 const all=await stats('all'),half=await stats('half')
 ok(Math.abs(half.sum/all.sum-1)<.05&&half.area<all.area,`50%: свет ±5%, покрытие меньше: ${JSON.stringify({ratio:half.sum/all.sum,area:[all.area,half.area]})}`)
 // Фиксируем размер и цвет, чтобы измерять координаты, а не усиление и округление слабых точек.
 await gpu('ids1',{pSize:.25},{pattern:'white',W:1448,H:1448,unitPoints:true})
 await gpu('ids05',{pSize:.25,pAmount:.5},{pattern:'white',W:1448,H:1448,unitPoints:true})
 const subset=await ev(()=>{const a=window.__a4.frames.ids1.data,b=window.__a4.frames.ids05.data;let extra=0;for(let i=3;i<a.length;i+=4)extra+=b[i]>0&&a[i]===0;return extra})
 ok(subset===0,'при 50% сохранены координаты подмножества исходных точек (однопиксельный зонд)')
 await gpu('depth',{pDepth:1,pSize:1.8},{pattern:'steps',W:2048,H:1024,pointMask:1313})
 const areas=await ev(()=>window.__a4.components('depth'))
 ok(areas.every(a=>a.count>20)&&areas.every((a,i)=>!i||a.median>areas[i-1].median),`размер связных областей растёт с яркостью: ${JSON.stringify(areas)}`)
 await gpu('still60',{}, {frame:60});ok(await delta('square','still60')===0,'дыхание 0 и искры 0: кадры 0 и 60 совпадают до half-бита')
 // У вылетающих точек меняется альфа рождения/затухания. Центр движения измеряем по вершинам без весов альфы.
 await gpu('drift0',{pDrift:1,pSplash:1,pReach:0},{frame:0,pattern:'white',W:1024,H:512,positionProbe:true})
 await gpu('drift60',{pDrift:1,pSplash:1,pReach:0},{frame:60,pattern:'white',W:1024,H:512,positionProbe:true})
 const drift=await ev(()=>{const f=window.__a4.frames,out=[];for(const name of['drift0','drift60']){const d=f[name].data;let x=0,y=0,count=0;for(let i=0;i<8192*4;i+=4)if(d[i+3]){x+=d[i]*512;y+=d[i+1]*256;count++}out.push({x:x/count,y:y/count,count})}return out})
 ok(await delta('drift0','drift60')>0&&drift.every(v=>v.count===8192)&&Math.hypot(drift[0].x-drift[1].x,drift[0].y-drift[1].y)<.3,`дыхание двигает вылетающие точки, среднее положение на месте ±0,3 px: ${JSON.stringify(drift)}`)
 for(const [name,angle]of[['right',0],['down',90],['left',180]])await gpu(name,{pSplash:1,pAngle:angle,pSpread:0},{frame:60})
 await gpu('melt',{pSplash:1,pMelt:1,pAngle:180,pSpread:0},{frame:60})
 // Поперечный разброс по формуле ненулевой; основная энергия конуса должна превосходить его боковую ширину.
 const sparks=await Promise.all(['right','down','left','melt'].map(stats))
 ok(sparks.every((s,i)=>s.out[i===3?1:i]>20&&s.out.filter((_,j)=>j!==(i===3?1:i)).every(n=>s.out[i===3?1:i]>n*20)),`искры вправо/вниз/влево, стекание вниз: ${JSON.stringify(sparks.map(s=>s.out))}`)
 ok(sparks[0].bands[0]>sparks[0].bands[1]&&sparks[0].bands[1]>sparks[0].bands[2],'плотность искр падает с расстоянием')
 await gpu('speed2',{pSplash:1,pDrift:1,pSpeed:2,pSpeedPhase:4},{frame:60});await gpu('time4',{pSplash:1,pDrift:1,pSpeedPhase:4},{frame:120})
 ok(await delta('speed2','time4')===0,'удвоенная скорость на 2 с равна обычной на 4 с до half-бита')
 const energies=[]
 for(let f=90;f<102;f++){await gpu('life',{pSplash:1},{frame:f});energies.push((await stats('life')).sum)}
 ok(energies.every((x,i)=>!i||Math.abs(x/energies[i-1]-1)<.01),`нет общего рывка в цикле: энергия соседних кадров ±1%`)
 await gpu('zero',{pDisperse:0});await gpu('dust50',{pDisperse:.5});await gpu('dust100',{pDisperse:1})
 const dust=await stats('dust50')
 ok(await delta('zero','square')===0&&(await stats('dust100')).sum===0&&Math.abs(dust.sum/baseline.sum-.5)<.05,`распад 0 до бита, 100% пусто, 50% — половина ±10%: ${dust.sum/baseline.sum}`)
 const fading=[]
 for(let i=0;i<=10;i++){await gpu('fade',{pDisperse:i/10});fading.push((await stats('fade')).sum)}
 ok(fading.every((x,i)=>!i||x<=fading[i-1]),'распад 0…100% монотонно убирает суммарный свет')
 await gpu('seed',{pSeed:2});ok(await delta('square','seed')>0,'другое зерно меняет расположение точек')
 await gpu('loose',{pGather:0});const loose=await stats('loose')
 const border=await ev(()=>{const r=window.__a4;const edge=n=>{const{W,H,data:d}=r.frames[n];let sum=0;for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(x<W*.35||x>W*.65||y<H*.35||y>H*.65)sum+=d[(y*W+x)*4+3];return sum};return[edge('loose'),edge('square')]})
 ok(border[0]>border[1]*5,'Форма 100% держит исходную границу, 0% размывает её случайными смещениями')
 await gpu('scale1',{}, {pattern:'white',W:1080,H:1920});await gpu('scale05',{}, {pattern:'white',W:540,H:960})
 const scales=await Promise.all(['scale1','scale05'].map(stats))
 ok(Math.abs((scales[1].sum/(540*960))/(scales[0].sum/(1080*1920))-1)<.05,`уменьшенная цель: средняя яркость ±5%: ${scales.map((s,i)=>s.sum/([1080*1920,540*960][i]))}`)
 await gpu('hour',{pSplash:1,pDrift:1,pSpeedPhase:10800},{frame:324000});await gpu('hourAgain',{pSplash:1,pDrift:1,pSpeedPhase:10800},{frame:324000})
 ok(await delta('hour','hourAgain')===0,'часовой таймлайн: повторяемые раздельные фазы дыхания и искр')
 await gpu('fullHd',{}, {pattern:'white',W:1920,H:1080});await gpu('fourK',{}, {pattern:'white',W:3840,H:2160})
 const quality=await Promise.all(['fullHd','fourK'].map(stats))
 ok(Math.abs((quality[1].sum/(3840*2160))/(quality[0].sum/(1920*1080))-1)<.05,`Full HD/4K: средняя яркость ±5%: ${quality.map((s,i)=>s.sum/([1920*1080,3840*2160][i]))}`)
 const perf=await gpu('perf',{pSplash:.55,pDrift:.35,pGather:.7},{W:1080,H:1920,pattern:'white',measure:true})
 console.log(' A4: 524176 точек, 1080×1920, полная цепочка без постобработки:',perf,'мс')
 ok(perf<12,`один замер полной цепочки <12 мс: ${perf.toFixed(2)} мс`)
 const freed=await ev(()=>{const a=window.__a4;a.runner.dispose();const m={...a.renderer.info.memory};a.renderer.dispose();delete window.__a4;return m})
 ok(freed.geometries===0&&freed.textures===0,`точки, материалы и RGBA16F освобождены: ${JSON.stringify(freed)}`)

 section('Настоящие слои, время, ключи, история и сохранение')
 await reset();let id=await rect([.8,.4,1,1],[230,200]),fx=await addFx(id)
 await setFx(id,fx,{...live,bgMode:4})
 await snap('direct60',60)
 for(let n=0;n<60;n++)await ev(n=>window.__frame.framePixels(n).then(()=>{}),n)
 await snap('after60',60);await snap('back20',20);await snap('jump60',60);await snap('back20Again',20)
 ok((await diff('direct60','after60')).cnt===0&&(await diff('direct60','jump60')).cnt===0&&(await diff('back20','back20Again')).cnt===0,'кадр 60 сразу/последовательно и перемотка назад совпадают до байта')
 const ext=await ev(async()=>{const{data,W,H}=await window.__frame.framePixels(60);let count=0;for(let y=0;y<H;y++)for(let x=440;x<W;x++)count+=data[((H-1-y)*W+x)*4]>0;return count})
 ok(ext>0,'прозрачная фигура: искры видны за правым краем слоя, запас не обрезан')
 await setFx(id,fx,{pSplash:0,pDrift:0,pGather:1,autoLevels:0})
 const layerMeans=[]
 for(const scale of[1,.5]){
  await setProp(id,'scale',[scale,scale,1])
  layerMeans.push(await ev(async scale=>{const{data,W,H}=await window.__frame.framePixels(20);let sum=0,count=0;for(let y=Math.ceil(H/2-80*scale);y<H/2+80*scale;y++)for(let x=Math.ceil(W/2-90*scale);x<W/2+90*scale;x++){sum+=data[(y*W+x)*4];count++}return sum/count},scale))
 }
 ok(Math.abs(layerMeans[1]/layerMeans[0]-1)<.05,`настоящий слой 100%/50%: яркость ±5%: ${layerMeans}`)
 await setProp(id,'scale',[1,1,1]);await setFx(id,fx,{pSplash:.55,pDrift:.35,pGather:.7,autoLevels:1})
 await setProp(id,fxp(fx,'pSpeed'),1,[[0,0],[30,2],[60,0]])
 const phase=await ev(({id,fx})=>{const c=window.__editor.getState().clips.find(c=>c.id===id),{fps}=window.__editor.getState().project;return import('/src/lib/fxClock.ts').then(({phaseAt})=>[0,30,60].map(n=>phaseAt(c,`fx:ascii:${fx}.pSpeed`,n/fps,fps,1,0,3)))},{id,fx})
 ok(phase.every((x,i)=>Math.abs(x-i)<1e-12),`ключи скорости: фазы 0, 1, 2 с (округление double): ${phase}`)
 await snap('beforeSplit',75);await wait();await ev(id=>window.__cuts.splitAt(2,id),id);await snap('afterSplit',75)
 ok((await diff('beforeSplit','afterSplit')).cnt===0,'разрез не меняет рой и накопленную скорость до байта')
 await wait();await page.keyboard.press('Meta+KeyZ')
 await ev(id=>window.__editor.getState().setSelection([id]),id);await wait()
 await shot('v2-a4-card-open')
 const field=page.locator(`[data-prop="${fxp(fx,'pSplash')}"]`)
 if(!await field.count())await page.getByRole('button',{name:'Частицы',exact:true}).click()
 await field.scrollIntoViewIfNeeded();await snap('uiBefore');await wait()
 await field.locator('[data-numfield]').click();await field.locator('input').fill('80');await field.locator('input').press('Enter');await wait();await snap('uiAfter')
 await page.keyboard.press('Meta+KeyZ');await snap('uiUndo')
 ok((await diff('uiBefore','uiAfter')).cnt>0&&(await diff('uiBefore','uiUndo')).cnt===0,'поле Вылетает настоящей мышью, одна отмена возвращает кадр до байта')
 ok(await page.locator(`[data-prop="${fxp(fx,'cols')}"]`).count()===0&&await page.getByRole('button',{name:'Движение',exact:true}).count()===0,'у частиц скрыты колонки и общая группа Движение')
 await setFx(id,fx,{pBehavior:0});await setProp(id,fxp(fx,'pDisperse'),0,[[0,0],[90,1]])
 const keyMeans=await ev(async()=>{const means=[];for(const n of[0,15,30,45,60,75,90]){const{data}=await window.__frame.framePixels(n);let sum=0;for(let i=0;i<data.length;i+=4)sum+=data[i];means.push(sum)}return means})
 ok(keyMeans.every((x,i)=>!i||x<keyMeans[i-1]),`настоящие ключи Распада монотонно убирают свет: ${keyMeans}`)
 await setProp(id,fxp(fx,'pDisperse'),0);await snap('copyBefore',20)
 const copy=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id),copy=window.__project.cloneClip(c);s.setSelection([]);s.addClip(copy);s.updateClip(id,{hidden:true});return copy.id},id)
 await snap('copy',20)
 ok((await diff('copyBefore','copy')).cnt===0,'копия с частицами, параметрами и скоростью совпадает с исходным слоем')
 await ev(copy=>{window.__editor.getState().setSelection([copy]);window.__groups.groupSelection()},copy)
 await snap('group',20);const saved=await ev(()=>Array.from(window.__snaps.group.data))
 await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('a4-ascii-stage',{create:true});await window.__folder.saveTo(dir);await window.__folder.openFrom(dir)})
 const folder=await ev(async()=>Array.from((await window.__frame.framePixels(20)).data))
 ok(saved.every((v,i)=>v===folder[i]),'проект с частицами в настоящем каталоге OPFS совпадает до байта')
 await ev(()=>window.__persist.flush())
 const realFiles=await ev(async()=>{const root=await navigator.storage.getDirectory(),names=[];for await(const[name]of root.entries())names.push(name);return names})
 await page.reload();await page.waitForFunction(()=>!!window.__editor&&!!window.__frame);await wait(500)
 const reload=await ev(async saved=>{const{data}=await window.__frame.framePixels(20);return data.every((x,i)=>x===saved[i])},saved)
 ok(realFiles.length>0&&reload,'группа и настоящая OPFS: перезагрузка восстанавливает тот же кадр до байта')
 const exported=await captureExport([3,20,61]);ok(exported.every(v=>!v.missing&&v.cnt===0),`экспорт частиц с ключами скорости равен превью: ${JSON.stringify(exported)}`)

 section('Фото, ракета, видео, маска и 3D')
 await reset([960,540]);await importFile(page,path.join(FIX,'photo.jpg'),1)
 id=await ev(()=>window.__editor.getState().clips[0].id);fx=await addFx(id);await setFx(id,fx,live)
 for(const n of[0,10,20,30])await hookPng(page,n,path.join(OUT,`v2-a4-photo-${n}.png`))
 await ev(id=>window.__editor.getState().setSelection([id]),id);await wait();await shot('v2-a4-photo-ui')
 await setProp(id,'rotation',[16,28,7]);const photoExport=await captureExport([0,10,20])
 ok(photoExport.every(v=>!v.missing&&v.cnt===0),'фото и поворот 3D: экспорт равен превью до байта')
 await hookPng(page,20,path.join(OUT,'v2-a4-photo-3d.png'))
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
 id=await ev(()=>window.__editor.getState().clips[0].id);fx=await addFx(id);await setFx(id,fx,live)
 for(const n of[0,10,20,30])await hookPng(page,n,path.join(OUT,`v2-a4-rocket-${n}.png`))
 // Drawing buffer очищается браузером после композитинга: читаем его внутри настоящего render.
 await ev(()=>{const c=window.__comp,orig=c.render;window.__previewOriginal=orig;c.render=function(sc){const r=orig.call(this,sc),gl=this.gl,W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const d=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();let sum=0;for(let i=0;i<d.length;i+=4)sum+=d[i];window.__previewStats={W,H,mean:sum/(W*H)};return r};window.__playback.seek(20/30)})
 const canvasStats=()=>ev(()=>window.__previewStats)
 await wait(600);const preview1=await canvasStats()
 await ev(()=>window.__editor.setState({previewQuality:.25}));await wait(800);const previewQuarter=await canvasStats()
 await shot('v2-a4-preview-quarter')
 ok(Math.abs(previewQuarter.W/preview1.W-.25)<.002&&Math.abs(previewQuarter.mean/preview1.mean-1)<.05,`настоящее превью ¼: размер и яркость ±5% ${JSON.stringify([preview1,previewQuarter])}`)
 await ev(()=>{window.__comp.render=window.__previewOriginal;delete window.__previewOriginal;window.__editor.setState({previewQuality:1})});await wait(500)
 await ev(id=>window.__editor.getState().setSelection([id]),id);await wait();await shot('v2-a4-rocket-ui')
 await page.getByRole('button',{name:'Частицы',exact:true}).click();await shot('v2-a4-collapsed')
 await page.getByRole('button',{name:'Частицы',exact:true}).click()
 const sizeField=page.locator(`[data-prop="${fxp(fx,'pSize')}"]`);await sizeField.scrollIntoViewIfNeeded();await shot('v2-a4-scrolled')
 await page.setViewportSize({width:1024,height:900});await wait();await shot('v2-a4-narrow')
 await page.setViewportSize({width:1512,height:1100})
 await ev(id=>{const s=window.__editor.getState();s.updateClip(id,{duration:1.2})},id)
 const movie=await exportTo(page,'v2-a4-rocket-motion')
 for(const n of[0,10,20,30])exportFrame(movie,n,path.join(OUT,`v2-a4-movie-${n}.png`))
 ok(fs.statSync(movie).size>1000,'короткий настоящий MP4 с частицами записан, извлечены четыре последовательных кадра')
 await reset([540,960]);await importFile(page,fixtures().video,1)
 id=await ev(()=>window.__editor.getState().clips[0].id);fx=await addFx(id);await setFx(id,fx,live)
 const vidExport=await captureExport([3,20,61]);ok(vidExport.every(v=>!v.missing&&v.cnt===0),'настоящее видео с частицами: три кадра экспорта равны превью')
 await hookPng(page,20,path.join(OUT,'v2-a4-video.png'))
 await ev(({id,fx})=>window.__layerMasks.addMask(id,'rect',{w:540,h:960},fx),{id,fx})
 await hookPng(page,20,path.join(OUT,'v2-a4-mask.png'));const masked=await captureExport([3,20,61])
const maskOutside=await ev(async id=>{const S=window.__editor;const a=await window.__frame.framePixels(20);S.getState().updateClip(id,{fxOn:false});const b=await window.__frame.framePixels(20);S.getState().updateClip(id,{fxOn:true});let core=0,edge=0;for(let y=0;y<a.H;y++)for(let x=0;x<a.W;x++)if(x<30||x>a.W-30||y<30||y>a.H-30)for(let k=0;k<4;k++){const d=Math.abs(a.data[(y*a.W+x)*4+k]-b.data[(y*a.W+x)*4+k]);if(x<2||x>=a.W-2||y<2||y>=a.H-2)edge=Math.max(edge,d);else core=Math.max(core,d)}return{core,edge}},id)
 // Внешний сглаженный край видео повторно растрируется SOURCE в RGBA16F: округление покрытия — до одного 8-битного уровня.
 ok(masked.every(v=>!v.missing&&v.cnt===0)&&maskOutside.core===0&&maskOutside.edge<=1,`маска: экспорт и внутренность снаружи до байта, сглаженный край ±1 уровень: ${JSON.stringify(maskOutside)}`)
 await setFx(id,fx,{mix:0});await snap('zeroFx',20);await ev(id=>window.__editor.getState().updateClip(id,{fxOn:false}),id);await snap('disabled',20)
 await ev(id=>window.__editor.getState().updateClip(id,{fxOn:true}),id);await setFx(id,fx,{mix:.0001});await snap('tinyFx',20)
 // Вклад 0,0001 меньше 0,026 уровня; один уровень допускается только для конечного округления и сглаженного края SOURCE.
 ok((await diff('zeroFx','disabled')).cnt===0&&(await diff('tinyFx','disabled')).max<=1,'сила 0 до байта, 0,0001 исполняет шейдер и сохраняет вход ±1 уровень')
 ok(errors.length===0,`нет ошибок консоли: ${errors.length}`)
}finally{await app.close()}
finish()
