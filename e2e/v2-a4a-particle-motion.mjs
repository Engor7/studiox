// A4: настоящий Chrome/Metal, RGBA16F, численные свойства роя и настоящие слои/экспорт.
import { setupParticles } from './ascii-particle-rig.mjs'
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
const setup=()=>setupParticles(page)
const gpu=(name,values={},config={})=>ev(({name,values,config})=>window.__a4.run(name,values,config),{name,values,config})
const delta=(a,b)=>ev(([a,b])=>window.__a4.delta(a,b),[a,b])
const stats=name=>ev(name=>window.__a4.stats(name),name)
const live={style:11,bgMode:1}
const captureExport=frames=>ev(async frames=>{
 const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,fps=window.__editor.getState().project.fps,got=new Map()
 proto.render=function(sc){const r=orig.call(this,sc),n=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(n)&&sc.supersample!==undefined){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const data=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();got.set(n,data)}return r}
 try{const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
 const out=[];for(const n of frames){const a=got.get(n),b=(await window.__frame.framePixels(n)).data;let cnt=0;if(a)for(let i=0;i<a.length;i++)cnt+=a[i]!==b[i];out.push({n,missing:!a,cnt})}return out
},frames)
const probe=(name,v={},frame=60,base=false)=>gpu(name,{pSplash:4,...v},{W:1024,H:512,pattern:'white',frame,probe:true,probeStart:base?0:1048352})
const readProbe=name=>ev(name=>Array.from(window.__a4.frames[name].data.slice(0,8192*4)),name)
const photo=path.join(FIX,'photo.jpg')
try{
 section('Количество вылетающих, неподвижная основа и траектории')
 await setup()
 const counts=[]
 for(const amount of[0,.2,1,4]){
  await gpu('amount'+amount,{pSplash:amount},{W:1448,H:1448,pattern:'white'})
  counts.push(await ev(()=>window.__a4.drawCount))
 }
 ok(counts.every((n,i)=>n===1048352+Math.round(524176*.15*[0,.2,1,4][i])),`основа постоянна; количество добавляет только поток: ${counts}`)
 await probe('origin',{pReach:0});await probe('short',{pReach:.5});await probe('long',{pReach:1});await probe('diagonal',{pAngle:45})
 const trajectories=await ev(()=>{
  const f=window.__a4.frames,base=f.origin.data,short=f.short.data,long=f.long.data,diagonal=f.diagonal.data
  let linear=0,angleError=0,count=0
  for(let i=0;i<8192*4;i+=4){if(!base[i+3]||!long[i+3])continue;const x=(long[i]-base[i])*512,y=(long[i+1]-base[i+1])*256;if(Math.hypot(x,y)<12)continue
   linear=Math.max(linear,Math.abs(x-2*(short[i]-base[i])*512),Math.abs(y-2*(short[i+1]-base[i+1])*256))
   // При 45° конус повернут вместе с направлением; его ось проверяется средним ниже.
   angleError+=Math.abs((diagonal[i]-base[i])*512-(diagonal[i+1]-base[i+1])*256);count++
  }return{linear,angleError:angleError/count,count}
 })
 // Комбинация четырёх half-координат 1024×512 допускает 3 px квантования.
 ok(trajectories.linear<=3&&trajectories.count>1000,`удвоение разлёта удваивает смещение ±3 px: ${JSON.stringify(trajectories)}`)
 const directions=[]
 for(const angle of[0,45,90,180]){await probe('angle',{pAngle:angle});directions.push(await ev(()=>{const a=window.__a4.frames.angle.data,b=window.__a4.frames.origin.data;let x=0,y=0;for(let i=0;i<8192*4;i+=4){x+=(a[i]-b[i])*512;y+=(a[i+1]-b[i+1])*256}return Math.atan2(y,x)*180/Math.PI}))}
 // 8192 хэша: среднее отклонение конуса ±1° (σ одиночной точки 8,7°).
 ok(directions.every((v,i)=>Math.abs(Math.atan2(Math.sin((v-[0,45,90,180][i])*Math.PI/180),Math.cos((v-[0,45,90,180][i])*Math.PI/180))*180/Math.PI)<1),`направления 0/45/90/180° в физических пикселях: ${directions}`)
 section('Ветер, волны и вихрь по формулам')
 for(const behavior of[1,2,3])await probe('behavior'+behavior,{pBehavior:behavior})
 const formula=await ev(()=>{
  const rig=window.__a4,{pcg,hash01}=rig,result=[]
  for(const behavior of[1,2,3]){
   const d=rig.frames['behavior'+behavior].data;let max=0,checked=0,wrongHalf=0
   for(let sample=0;sample<8192;sample+=17){const id=1048352+sample,cell=pcg(sample,73,1907)[0]%524176,h=pcg(id,1,9187),r=h.map(hash01)
    const q=[(cell%724+r[0])/724,(Math.floor(cell/724)+r[1])/724],physical=[q[0]*2,q[1]]
    const k=Math.min(63,Math.floor(r[0]*64)),phase=2*(.22+.28*k/63),life=(phase-Math.floor(phase)+r[1])%1,reach=.25+.75*r[2],fan=(r[0]-.5)*Math.PI/6,along=life*(.5+.5*life)*reach
    let bx=Math.cos(fan)*along,by=Math.sin(fan)*along
    if(behavior===1){const gust=Math.sin(physical[1]*13+2+life*4);bx=Math.cos(fan)*reach*(.2*life+.8*life*life);by=Math.sin(fan)*reach*(.2*life+.8*life*life)+gust*life*.26}
    if(behavior===2)by+=Math.sin(life*12+physical[1]*9-2)*life*.26
    if(behavior===3){const a=fan+life*5.2;bx=Math.cos(a)*along;by=Math.sin(a)*along}
    if(!d[sample*4+3])continue
    const expected=[2*q[0]-1+(r[0]-.5)*.018+bx*.5*1.8,2*q[1]-1+(r[1]-.5)*.018+by*1.8]
    for(let axis=0;axis<2;axis++){
     const error=Math.abs(d[sample*4+axis]-expected[axis])
     // Half-цель квантует результат с шагом 2^(floor(log2(|x|))-10), включая координаты за экраном.
     const step=2**(Math.floor(Math.log2(Math.abs(expected[axis])))-10)
     max=Math.max(max,error);wrongHalf+=error>step+1e-6
    }checked++
   }result.push({behavior,max,checked,wrongHalf})
  }return result
 })
 // Допуск выводится отдельно для каждой координаты из её half-экспоненты.
 ok(formula.every(v=>v.checked>400&&v.wrongHalf===0),`траектории совпали с формулами ±1 half-шаг: ${JSON.stringify(formula)}`)
 await probe('windZero',{pBehavior:1,pReach:0});await probe('windOrigin',{pBehavior:0,pReach:0})
 ok(await delta('windZero','windOrigin')===0,'разлёт 0 останавливает весь полёт, включая поперечный ветер')
 section('Куски сохраняют изображение, основа стоит, перемотка точна')
 await probe('pieces0',{pBehavior:4,pReach:0,pChunk:.12});await probe('pieces',{pBehavior:4,pChunk:.12})
 const rigid=await ev(()=>{
  const rig=window.__a4,a=rig.frames.pieces0.data,b=rig.frames.pieces.data,groups=new Map();let max=0,pairs=0
  for(let sample=0;sample<8192;sample++){
   if(!a[sample*4+3]||!b[sample*4+3])continue
   const h=rig.pcg(1048352+sample,1,9187).map(rig.hash01),q=[(sample%724+h[0])/724,(Math.floor(sample/724)+h[1])/724],key=`${Math.floor(q[0]/.06)}:${Math.floor(q[1]/.12)}`,pair=groups.get(key)
   if(pair===undefined){groups.set(key,sample);continue}
   if(Math.abs((a[sample*4]-a[pair*4])*512)<20)continue
   const da=Math.hypot((a[sample*4]-a[pair*4])*512,(a[sample*4+1]-a[pair*4+1])*256),db=Math.hypot((b[sample*4]-b[pair*4])*512,(b[sample*4+1]-b[pair*4+1])*256)
   max=Math.max(max,Math.abs(da-db));pairs++
  }return{max,pairs,groups:groups.size}
 })
 ok(rigid.pairs>1000&&rigid.groups>10&&rigid.max<=3,`точки куска сохраняют расстояния ±3 px half-кодирования: ${JSON.stringify(rigid)}`)
 await probe('smallPieces',{pBehavior:4,pChunk:.04});await probe('largePieces',{pBehavior:4,pChunk:.2})
 ok(await delta('smallPieces','largePieces')>0,'размер кусков меняет разбиение')
 const stationary=[],repeats=[]
 for(let behavior=0;behavior<5;behavior++){
  const v={pBehavior:behavior,pSplash:4,pDisperse:0}
  await probe('baseFrom',v,0,true);await probe('baseTo',v,60,true)
  await probe('flyFrom',v,0);await probe('flyTo',v,60)
  stationary.push(await ev(behavior=>{const f=window.__a4.frames,a=f.baseFrom.data,b=f.baseTo.data,c=f.flyFrom.data,d=f.flyTo.data;let base=0,baseMoved=0,flying=0,flyingMoved=0;for(let i=0;i<8192*4;i+=4){if(a[i+3]&&b[i+3]){base++;baseMoved+=a[i]!==b[i]||a[i+1]!==b[i+1]}if(c[i+3]&&d[i+3]){flying++;flyingMoved+=Math.max(Math.abs(c[i]-d[i]),Math.abs(c[i+1]-d[i+1]))>.002}}return{behavior,base,baseMoved,flying,flyingMoved}},behavior))
  await gpu('direct',v,{frame:60});await gpu('past',v,{frame:0});await gpu('future',v,{frame:120});await gpu('jump',v,{frame:60})
  repeats.push(await delta('direct','jump'))
 }
 ok(stationary.every(v=>v.base===8192&&v.baseMoved===0&&v.flyingMoved>v.flying*.75),`основа стоит до half-бита; двигается вылет: ${JSON.stringify(stationary)}`)
 ok(repeats.every(d=>d===0),'все пять движений после перемотки совпадают до half-бита')
 await gpu('paused0',{pBehavior:2,pSplash:1,pSpeed:0,pSpeedPhase:0},{frame:0});await gpu('paused60',{pBehavior:2,pSplash:1,pSpeed:0,pSpeedPhase:0},{frame:60})
 ok(await delta('paused0','paused60')===0,'нулевая скорость останавливает движение')
 const quality=[]
 for(const behavior of[2,4]){
  for(const [name,W,H]of[['hd',1920,1080],['fourK',3840,2160]])await gpu(name,{pBehavior:behavior,pSplash:4,pDisperse:.2},{W,H,pattern:'white',frame:60,probe:true,probeStart:1048352})
  quality.push(await ev(()=>{const a=window.__a4.frames.hd.data,b=window.__a4.frames.fourK.data;let max=0;for(let i=0;i<8192*4;i++)max=Math.max(max,Math.abs(a[i]-b[i]));return max}))
 }
 ok(quality.every(v=>v===0),'волны и куски: координаты Full HD/4K совпадают до half-бита')
 await ev(()=>{window.__a4.runner.dispose();window.__a4.renderer.dispose();delete window.__a4})
 section('Карточка и старый проект без Отделки')
 await reset([960,540]);await importFile(page,photo,1)
 let id=await ev(()=>window.__editor.getState().clips[0].id),fx=await addFx(id)
 await ev(id=>window.__editor.getState().setSelection([id]),id);await wait()
 const style=page.locator(`[data-prop="${fxp(fx,'style')}"] select`);await style.selectOption('11');await wait()
 const props=await ev(({id,fx})=>{const c=window.__editor.getState().clips.find(c=>c.id===id);return{flying:c.props[`fx:ascii:${fx}.pSplash`].v,groups:window.__fx.EFFECTS.find(e=>e.type==='ascii').params.map(p=>p.group).filter(Boolean)}},{id,fx})
 ok(props.flying===1&&!props.groups.includes('Отделка')&&await page.getByRole('button',{name:'Движение частиц',exact:true}).count()===1,'по умолчанию вылет 100%, отдельной Анимации и Отделки нет')
 const amountField=page.locator(`[data-prop="${fxp(fx,'pSplash')}"]`)
 await amountField.scrollIntoViewIfNeeded();await snap('beforeAmount');await wait()
 await amountField.locator('[data-numfield]').click();await amountField.locator('input').fill('400');await amountField.locator('input').press('Enter');await wait();await snap('afterAmount')
 ok(await ev(({id,fx})=>window.__editor.getState().clips.find(c=>c.id===id).props[`fx:ascii:${fx}.pSplash`].v===4,{id,fx}),'реальное поле позволяет выставить 400%')
 await page.keyboard.press('Meta+KeyZ');await snap('undoAmount');ok((await diff('beforeAmount','undoAmount')).cnt===0,'количество 400% отменяется одним шагом до байта')
 await setFx(id,fx,{bgMode:1,pSplash:.65,pReach:1.2})
 const behaviorField=page.locator(`[data-prop="${fxp(fx,'pBehavior')}"] select`)
 await behaviorField.selectOption('4');await wait()
 ok(await page.locator(`[data-prop="${fxp(fx,'pChunk')}"]`).count()===1,'размер кусков появляется только в нужном поведении')
 await behaviorField.selectOption('1');await wait();ok(await page.locator(`[data-prop="${fxp(fx,'pChunk')}"]`).count()===0,'при Ветре размер кусков скрыт')
 await shot('v2-a4a-motion-ui')
 await ev(({id,fx})=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),props={...c.props};for(const k of['bloom','scanlines','curvature','chroma','vignetteDark','grain','flicker'])props[`fx:ascii:${fx}.${k}`]={v:1,keys:[{id:`obsolete-${k}`,f:0,v:1,ease:{kind:'linear'}}]};S.getState().updateClip(id,{props})},{id,fx})
 await snap('legacy',20);const beforeReload=await ev(()=>Array.from(window.__snaps.legacy.data))
 await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor&&!!window.__frame);await wait(500)
 const migrated=await ev(async({id,fx,beforeReload})=>{const c=window.__editor.getState().clips.find(c=>c.id===id),removed=['bloom','scanlines','curvature','chroma','vignetteDark','grain','flicker'];const data=(await window.__frame.framePixels(20)).data;return{missing:removed.every(k=>!c.props[`fx:ascii:${fx}.${k}`]),same:data.every((v,i)=>v===beforeReload[i]),amount:c.props[`fx:ascii:${fx}.pSplash`].v}},{id,fx,beforeReload})
 ok(migrated.missing&&migrated.same&&migrated.amount===.65,'перезагрузка удаляет отменённые экранные параметры с ключами, остальные значения и кадр сохраняются')

 section('Пять вариантов на фото, ключи и настоящий экспорт')
 await ev(id=>window.__editor.getState().updateClip(id,{duration:.6}),id)
 const results=[]
 for(let behavior=0;behavior<5;behavior++){
  await setFx(id,fx,{pBehavior:behavior,pReach:1.2,pSplash:.65,pChunk:.1})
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
 await setFx(rocketId,rocketFx,{style:11,bgMode:1,pSplash:4,pReach:1.5,pChunk:.1,pSpeed:1.5})
 for(let behavior=0;behavior<5;behavior++){
  await setFx(rocketId,rocketFx,{pBehavior:behavior})
  for(const n of[0,15,30,60])await hookPng(page,n,path.join(OUT,`v2-a4a-rocket-${behavior}-${n}.png`))
 }
 await setFx(rocketId,rocketFx,{pBehavior:2});await ev(()=>window.__editor.setState({previewQuality:.25}));await wait(800)
 await shot('v2-a4a-waves-quarter');await ev(()=>window.__editor.setState({previewQuality:1}))
 await reset([540,960]);await importFile(page,fixtures().video,1)
 const videoId=await ev(()=>window.__editor.getState().clips[0].id),videoFx=await addFx(videoId)
 await ev(videoId=>window.__editor.getState().updateClip(videoId,{duration:.6}),videoId)
 await setFx(videoId,videoFx,{style:11,bgMode:1,pBehavior:2,pSplash:4})
 await ev(({videoId,videoFx})=>window.__layerMasks.addMask(videoId,'ellipse',{w:540,h:960},videoFx),{videoId,videoFx})
 const wavesVideo=await captureExport([0,6,12])
 await hookPng(page,12,path.join(OUT,'v2-a4a-video-waves-mask.png'))
 ok(wavesVideo.every(f=>!f.missing&&f.cnt===0),'настоящее видео, волны, 400% и маска эффекта: экспорт равен превью до байта')
 ok(errors.length===0,`нет ошибок консоли: ${errors.length}`)
}finally{await app.close()}
finish()
