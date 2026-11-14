/// Выбранная маска видна на холсте: точное покрытие, перспектива, переключатель, жизнь вне кадра и отмены.
import path from 'node:path'
import { finish, importFile, ok, open, section } from './lib.mjs'
const app = await open({viewport:{width:1512,height:1000}})
const {page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg)
const wait=()=>page.waitForTimeout(120)
const reset=()=>ev(()=>{const S=window.__editor;window.__playback.pause();S.setState({clips:[],subjects:[],selection:[],maskSel:null,sectionOpen:{},rowView:{},keySelection:new Set(),showMaskCoverage:true,space:{...S.getState().space,mode:'frame'},stageView:{scale:1,ox:0,oy:0}});S.getState().setProject({width:640,height:360,quality:1,fps:30,background:'#000000',motionBlur:false});window.__playback.seek(0)})
const shape=()=>ev(()=>{const S=window.__editor,c=window.__project.newShapeClip(S.getState().project,0,{duration:1},{size:[640,360,0],radius:0,strokeWidth:0,fill:[1,1,1,1]});S.getState().addClip(c);S.getState().setSelection([c.id]);return c.id})
const add=(id,kind='brush',fx=null)=>ev(({id,kind,fx})=>window.__layerMasks.addMask(id,kind,{w:640,h:360},fx),{id,kind,fx})
const patch=(id,m,p)=>ev(({id,m,p})=>window.__layerMasks.updateMask(id,m,p),{id,m,p})
const prop=(id,path,v)=>ev(({id,path,v})=>window.__keys.writeProp(id,path,v),{id,path,v})
const mp=(m,k)=>`mask:${m}.${k}`
const hash=()=>ev(async()=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(0)).data))].join(','))
// Чтение GPU — только в приёмке. Приложение пиксели обратно на CPU не забирает.
const sample=pts=>ev(pts=>{const c=window.__comp,p=c.fx.preview,{rt,width:w,height:h}=p.image,[x0,y0,x1,y1]=p.box;const half=h=>{const e=h>>10&31,m=h&1023;return e?2**(e-15)*(1+m/1024):m*2**-24};return pts.map(([x,y])=>{const px=Math.min(w-1,Math.max(0,Math.floor((x-x0)/(x1-x0)*w))),py=Math.min(h-1,Math.max(0,Math.floor((y-y0)/(y1-y0)*h))),data=new Uint16Array(4);c.three.readRenderTargetPixels(rt,px,py,1,1,data);return {x:(px+.5)/w*(x1-x0)+x0,y:(py+.5)/h*(y1-y0)+y0,a:Math.round(Math.round(half(data[3])*255)*.32)}})},pts)
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t)}
const alpha=(d,f=1,o=1)=>Math.round(Math.round(smooth(.5-d/f)*o*255)*.32)
try{
section('Покрытие и кнопка просмотра')
await reset();let id=await shape(),m=await add(id)
await patch(id,m,{strokes:[{pts:[-160,-49.5,-40,-49.5],size:80}]});await prop(id,mp(m,'feather'),20);await wait()
ok(await page.locator('[data-mask-coverage]').count()===1&&await page.locator('[data-mask-coverage-toggle]').getAttribute('aria-pressed')==='true','выбор маски сразу показывает её цветную область; переключатель включён')
let p=await sample([[-100,-49.5],[-100,-9.5],[-100,0.5],[-100,49.5],[100,-49.5]])
ok(p.every(v=>Math.abs(v.a-alpha(Math.abs(v.y+49.5)-40,20))<=1||v.x>0&&v.a===0)&&p[0].a===82&&p[3].a===0&&p[4].a===0,`подсвечен именно верхний мазок; ось, мягкий край и наружность по формуле (${p.map(v=>v.a)})`)
await patch(id,m,{strokes:[{pts:[-160,-49.5,-40,-49.5],size:80},{pts:[-100,-90,-100,-10],size:20,erase:true}]});await wait();p=await sample([[-100,-49.5],[-140,-49.5]])
ok(p[0].a===0&&p[1].a===82,'стёртая часть прозрачна внутри цветной области')
await prop(id,mp(m,'opacity'),.4);await wait();p=await sample([[-140,-49.5]]);ok(Math.abs(p[0].a-Math.round(255*.4*.32))<=1,'подсветка учитывает непрозрачность маски')
await prop(id,mp(m,'opacity'),1);await prop(id,mp(m,'feather'),0);await patch(id,m,{invert:true});await wait();p=await sample([[-100,-49.5],[-140,-49.5],[100,90]])
ok(p[0].a===82&&p[1].a===0&&p[2].a===82,'инверсия показывает обратное покрытие, включая стёртую область')
await patch(id,m,{invert:false});await ev(()=>window.__history.resetHistory());const before=await hash(),doc=await ev(()=>JSON.stringify(window.__editor.getState().clips))
await page.locator('[data-mask-coverage-toggle]').click();await wait()
ok(await page.locator('[data-mask-coverage]').count()===0&&await hash()===before,'кнопка скрывает подсветку; кадр проекта до байта прежний')
ok(await ev(()=>!window.__editor.getState().canUndo)&&await ev(()=>JSON.stringify(window.__editor.getState().clips))===doc,'переключение не меняет документ и не создаёт шаг отмены')
await page.locator('[data-mask-coverage-toggle]').click();await wait();ok(await page.locator('[data-mask-coverage]').count()===1&&await hash()===before,'повторное включение возвращает ту же область без изменения кадра')
await page.keyboard.press('Escape');await wait();ok(await page.locator('[data-mask-coverage]').count()===0,'Esc убирает подсветку вместе с выбором маски')
await page.locator('[data-mask-name]').click();await ev(()=>window.__playback.play());await wait();ok(await page.locator('[data-mask-coverage]').count()===0,'при воспроизведении подсветка скрыта');await ev(()=>{window.__playback.pause();window.__playback.seek(0)});await wait()

section('Слияние и остальные виды масок')
await patch(id,m,{strokes:[{pts:[-120,-29.5,120,-29.5],size:40},{pts:[-120,30.5,120,30.5],size:40}]});await wait();const exact=(await sample([[0,.5]]))[0].a
await prop(id,mp(m,'fusion'),60);await wait();const water=(await sample([[0,.5]]))[0].a
ok(exact===0&&water===82,'перемычка Как вода появляется в подсветке вместе с маской')
for(const kind of ['rect','ellipse','linear','path']){
 await ev(({id,m})=>window.__layerMasks.removeMask(id,m),{id,m});m=await add(id,kind)
 if(kind==='path'){await prop(id,mp(m,'path'),[-150,-100,0,0,0,0,-20,-100,0,0,0,0,-20,0,0,0,0,0,-150,0,0,0,0,0]);await patch(id,m,{closed:true})}
 await wait();const a=(await sample(kind==='linear'?[[0,100],[0,-100]]:[[-90,-50],[250,150]])).map(p=>p.a)
 ok(a[0]>70&&a[1]===0,`${kind}: область на правильной стороне и пустота снаружи (${a})`)
}

section('Проекция и маска эффекта')
await ev(({id,m})=>window.__layerMasks.removeMask(id,m),{id,m});const fx=await ev(id=>window.__effects.addEffect(id,'dim'),id);m=await add(id,'brush',fx);await patch(id,m,{strokes:[{pts:[-160,-49.5,120,80],size:80}]});await prop(id,'rotation',[18,35,12]);await wait()
const error=await ev(async id=>{
 const base=await window.__frame.framePixels(0),S=window.__editor,s=S.getState(),c=s.clips.find(c=>c.id===id),comp=window.__comp,world=window.__transform.worldMat4(s.clips,c,0,30,s.project)
 const pts=[...[0,.25,.5,.75,1].map(t=>[-160+280*t,-49.5+129.5*t,true]),[-200,90,false],[200,-90,false],[200,90,false]].map(([x,y,inside])=>({...window.__space.toScreen(comp.view.pose,window.__transform.applyMat4(world,x,y,0),s.project),inside}))
 return await new Promise(resolve=>{const original=comp.drawMaskPreview;comp.drawMaskPreview=function(frame){const result=original.call(this,frame),gl=this.gl;let error=0;for(const p of pts){const x=Math.floor(p.x),y=Math.floor(p.y),data=new Uint8Array(4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(Math.floor(p.x*gl.drawingBufferWidth/640),gl.drawingBufferHeight-1-Math.floor(p.y*gl.drawingBufferHeight/360),1,1,gl.RGBA,gl.UNSIGNED_BYTE,data);const i=((base.H-1-y)*base.W+x)*4,a=p.inside ? .32 : 0;for(let k=0;k<3;k++)error=Math.max(error,Math.abs(data[k]-Math.round(base.data[i+k]*(1-a)+[255,210,63][k]*a)))}comp.drawMaskPreview=original;resolve(error);return result};S.setState({selection:[...s.selection]})})
},id)
ok(error<=1,`восемь точек подсветки на настоящем холсте совпадают с 3D-проекцией и формулой цвета ±1 уровень (${error})`)
await page.locator(`[data-effect="${fx}"] [data-effect-masks] button`).click();await page.locator('[data-mask-coverage-toggle]').click();await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor&&window.__editor.getState().clips.length===1);await wait()
ok(await ev(()=>window.__editor.getState().showMaskCoverage===false)&&await page.locator('[data-mask-coverage]').count()===0,'выбранный режим просмотра запоминается после перезагрузки')

section('Неактивный эффект остаётся доступен для правки маски')
await reset();await shape();id=await ev(()=>{const S=window.__editor,c=window.__project.newAdjustClip(S.getState().project,0,{duration:1});S.getState().addClip(c);S.getState().setSelection([c.id]);return c.id});m=await add(id);await patch(id,m,{enabled:false,strokes:[{pts:[-160,-49.5,-40,-49.5],size:80}]});await wait();p=await sample([[-100,-49.5],[100,90]])
ok(p[0].a===82&&p[1].a===0,'область кисти видна при правке выключенной маски корректирующего без эффектов')
section('Фото и интерфейс')
await reset();await importFile(page,path.join(process.cwd(),'e2e/fixtures/photo.jpg'),1);id=await ev(()=>window.__editor.getState().clips[0].id);await prop(id,'scale',[.9,.9,1]);m=await add(id);await patch(id,m,{strokes:[{pts:[-500,-160,150,-100,450,100],size:200},{pts:[-300,100,350,100],size:200},{pts:[-200,-300,-200,300],size:70,erase:true}]});await prop(id,mp(m,'fusion'),50);await prop(id,mp(m,'feather'),30);await ev(id=>window.__editor.getState().setSelection([id]),id);await wait();await page.locator('[data-mask-coverage-toggle]').scrollIntoViewIfNeeded();await shot('v2-06h-coverage-photo');await page.locator('[data-mask-coverage-toggle]').click();await shot('v2-06h-coverage-hidden');await page.locator('[data-mask-coverage-toggle]').click();await prop(id,'rotation',[12,30,8]);await wait();await shot('v2-06h-coverage-3d');await page.setViewportSize({width:1024,height:700});await page.locator('[data-mask-coverage-toggle]').scrollIntoViewIfNeeded();await shot('v2-06h-coverage-narrow')
ok(errors.length===0,`нет ошибок консоли Chrome/Metal${errors.length?': '+errors.join(' | '):''}`)
}finally{await app.close()}
finish()
