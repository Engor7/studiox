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
 s.updateClip(id,{props:{...c.props,[p]:{v,keys:keys.map(([f,v],i)=>({id:`a4${p}${i}`,f,v,ease:{kind:'linear'}}))}}})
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
try{
 section('Частицы и формулы в RGBA16F')
 await setup()
 await gpu('black',{}, {pattern:'black'})
 ok((await stats('black')).sum===0,'чёрный вход: ни одной светящейся точки')
 await gpu('square');const baseline=await stats('square')
 ok(baseline.sum>0&&baseline.out.every(n=>n===0),'без искр, дыхания и разлёта за квадратом строго пусто')
 await gpu('cutoff',{cutoff:.6},{pattern:'gray'});await gpu('uncut',{cutoff:0},{pattern:'gray'})
 ok((await stats('cutoff')).sum===0&&(await stats('uncut')).sum>0,'порог 0,08+0,5·cutoff убирает серое 0,35')
 // A4b отменил прореживание основы, Дыхание, Форму, Глубину и зерно в интерфейсе.
 await gpu('base0',{}, {frame:0});await gpu('base60',{}, {frame:60})
 ok(await delta('base0','base60')===0,'основной рисунок неподвижен до half-бита')
 await gpu('depth',{pSize:1.8},{pattern:'steps',W:2048,H:1024,pointMask:1313})
 const areas=await ev(()=>window.__a4.components('depth'))
 ok(areas.every(a=>a.count>20)&&areas.every((a,i)=>!i||a.median>areas[i-1].median),`размер связных областей растёт с яркостью: ${JSON.stringify(areas)}`)
 for(const [name,angle]of[['right',0],['down',90],['left',180]])await gpu(name,{pSplash:1,pAngle:angle},{frame:60})
 const sparks=await Promise.all(['right','down','left'].map(stats))
 // Длинный конус пересекает также верхнюю и нижнюю полосы. Противоположная направлению сторона строго пуста.
 ok(sparks.every((s,i)=>s.out[i]>20&&s.out[[2,3,0][i]]===0),`вылет вправо/вниз/влево, с обратной стороны пусто: ${JSON.stringify(sparks.map(s=>s.out))}`)
 await gpu('speed2',{pSplash:1,pSpeed:2,pSpeedPhase:4},{frame:60});await gpu('time4',{pSplash:1,pSpeedPhase:4},{frame:120})
 ok(await delta('speed2','time4')===0,'удвоенная скорость на 2 с равна обычной на 4 с до half-бита')
 const energies=[]
 for(let f=90;f<102;f++){await gpu('life',{pSplash:1},{frame:f});energies.push((await stats('life')).sum)}
 ok(energies.every((x,i)=>!i||Math.abs(x/energies[i-1]-1)<.01),'нет общего рывка в цикле: энергия соседних кадров ±1%')
 await gpu('zero',{pDisperse:0});await gpu('dust50',{pDisperse:.5});await gpu('dust100',{pDisperse:1})
 const mass=await ev(()=>{const sum=n=>window.__a4.frames[n].raw.reduce((s,v,i)=>s+(i%4===3?v:0),0);return sum('dust50')/sum('zero')})
 // Порог распада равномерно распределён на 0…0,7; плавное затухание занимает 0,3.
 // На середине интеграл массы равен 0,5. 5% учитывают конечную выборку и выход точек за цель.
 ok(await delta('zero','square')===0&&(await stats('dust100')).sum===0&&Math.abs(mass-.5)<.05,`распад 0 до бита, 100% пусто, 50% — половина массы ±5%: ${mass}`)
 const fading=[]
 for(let i=0;i<=10;i++){await gpu('fade',{pDisperse:i/10});fading.push((await stats('fade')).sum)}
 ok(fading.every((x,i)=>!i||x<=fading[i-1]),`распад 0…100% монотонно убирает суммарный свет: ${fading}`)
 await gpu('scale1',{}, {pattern:'white',W:1080,H:1920});await gpu('scale05',{}, {pattern:'white',W:540,H:960})
 const scales=await Promise.all(['scale1','scale05'].map(stats))
 ok(Math.abs((scales[1].sum/(540*960))/(scales[0].sum/(1080*1920))-1)<.05,`уменьшенная цель: средняя яркость ±5%: ${scales.map((s,i)=>s.sum/([1080*1920,540*960][i]))}`)
 await gpu('hour',{pSplash:1,pSpeedPhase:10800},{frame:324000});await gpu('hourAgain',{pSplash:1,pSpeedPhase:10800},{frame:324000})
 ok(await delta('hour','hourAgain')===0,'часовой таймлайн: повторяемые фазы вылета')
 await gpu('fullHd',{}, {pattern:'white',W:1920,H:1080});await gpu('fourK',{}, {pattern:'white',W:3840,H:2160})
 const quality=await Promise.all(['fullHd','fourK'].map(stats))
 ok(Math.abs((quality[1].sum/(3840*2160))/(quality[0].sum/(1920*1080))-1)<.05,`Full HD/4K: средняя яркость ±5%: ${quality.map((s,i)=>s.sum/([1920*1080,3840*2160][i]))}`)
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
 await setFx(id,fx,{pSplash:0,autoLevels:0})
 const layerMeans=[]
 for(const scale of[1,.5]){
  await setProp(id,'scale',[scale,scale,1])
  layerMeans.push(await ev(async scale=>{const{data,W,H}=await window.__frame.framePixels(20);let sum=0,count=0;for(let y=Math.ceil(H/2-80*scale);y<H/2+80*scale;y++)for(let x=Math.ceil(W/2-90*scale);x<W/2+90*scale;x++){sum+=data[(y*W+x)*4];count++}return sum/count},scale))
 }
 ok(Math.abs(layerMeans[1]/layerMeans[0]-1)<.05,`настоящий слой 100%/50%: яркость ±5%: ${layerMeans}`)
 await setProp(id,'scale',[1,1,1]);await setFx(id,fx,{pSplash:1,autoLevels:1})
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
 ok((await diff('uiBefore','uiAfter')).cnt>0&&(await diff('uiBefore','uiUndo')).cnt===0,'поле Количество вылетающих настоящей мышью, одна отмена возвращает кадр до байта')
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
 await ev(()=>{const c=window.__comp,orig=c.render;window.__previewOriginal=orig;c.render=function(sc){const r=orig.call(this,sc);if(sc.background)return r;const gl=this.gl,W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const d=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();let sum=0;for(let i=0;i<d.length;i+=4)sum+=d[i];window.__previewStats={W,H,mean:sum/(W*H)};return r};window.__playback.seek(20/30)})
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
