// C2: реальные жесты мыши, настоящие SAM/WebGPU и опубликованная независимая разметка.
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {open,importFile,FIX,OUT,ok,section,finish} from './lib.mjs'
const entries=JSON.parse(fs.readFileSync(path.join(FIX,'cut/manifest.json'))).filter(e=>e.id.endsWith('00000')&&!['photo-house-00000','photo-tree-00000'].includes(e.id))
const app=await open({viewport:{width:1512,height:1100}}),{page,shot,errors}=app
// Vite при разрыве служебного WebSocket перезапускает страницу даже с hmr:false.
// Проверяем неизменный код приложения; блокируем только reload самого dev-клиента в тестовом профиле.
await page.route('**/@vite/client',async route=>{
 const response=await route.fetch(),body=await response.text()
 await route.fulfill({response,body:body.replaceAll('location.reload();',"console.debug('[C2] dev reload skipped');")})
})
await page.reload()
await page.waitForFunction(()=>!!window.__editor&&!!window.__frame)
const ev=(fn,arg)=>page.evaluate(fn,arg)
let count=0, navigationCount=0
page.on('framenavigated',f=>{if(f===page.mainFrame())navigationCount++})
const rows=[]
const current=()=>ev(()=>{const s=window.__editor.getState();return s.subjects.find(x=>x.id===s.cut.subjectId)})
const snapshot=()=>ev(()=>{const s=window.__editor.getState(),sub=s.subjects.find(x=>x.id===s.cut.subjectId);return [...(window.__masks.subjectMask({...sub,detail:false},0)??[])]})
const openEntry=async e=>{
 await importFile(page,path.join(FIX,'cut',e.image),++count)
 await ev(()=>{const s=window.__editor.getState();window.__edit.openCutout(s.clips.at(-1).id)})
 await page.waitForFunction(()=>window.__editor.getState().cut.subjectId)
 await ev(async()=>{const s=window.__editor.getState();await window.__engine.selectAt(s.subjects.at(-1).assetId,0,null)})
}
const metric=e=>ev(async e=>(await import('/e2e/cut-region-browser.ts')).metric(e),e)
const outline=(e,cut=false)=>ev(async({e,cut})=>(await import('/e2e/cut-region-browser.ts')).outline(e,cut),{e,cut})
const at=async(p,r)=>page.mouse.move(r.x+r.width*p.x,r.y+r.height*p.y)
const settle=async before=>page.waitForFunction(before=>{const s=window.__editor.getState(),sub=s.subjects.find(x=>x.id===s.cut.subjectId);return (sub?.keyframes[0]?.edits?.length??0)>before&&!window.__cutSelect.useCutSelect.getState().pendingRegion},before,{timeout:120000})
const lasso=async(points,{capture=false,modifier,expectChange=true}={})=>{
 const r=await page.locator('[data-cut-preview]').boundingBox(),before=(await current()).keyframes[0]?.edits?.length??0
 if(modifier)await page.keyboard.down(modifier)
 await at(points[0],r);await page.mouse.down()
 for(const [i,p] of points.entries()){await at(p,r);if(capture&&i===Math.floor(points.length/2))await shot('v2-c2-lasso-live')}
 await at(points[0],r)
 await ev(()=>document.querySelector('[data-cut-preview]').addEventListener('pointerup',()=>{window.__c2Up=performance.now()},{once:true}))
 await page.mouse.up()
 if(modifier)await page.keyboard.up(modifier)
 if(expectChange)await settle(before)
 else await page.waitForFunction(()=>!window.__cutSelect.useCutSelect.getState().pendingRegion)
 return ev(()=>performance.now()-window.__c2Up)
}
try{
 section('Круглая кисть учитывает исходные размеры кадра и всю ширину')
 const geometry=await ev(async()=>{
  const {regionGeometry}=await import('/src/lib/cutRegion.ts'),g=regionGeometry({kind:'stroke',points:[{x:.5,y:.5}],size:200},2000,1000)
  const cells=[...g.inside.keys()].filter(i=>g.inside[i]),xs=cells.map(i=>i%256),ys=cells.map(i=>Math.floor(i/256))
  return{box:g.box,extent:[Math.min(...xs),Math.max(...xs)+1,Math.min(...ys),Math.max(...ys)+1],across:g.seeds.some(p=>Math.abs(p.y-.5)>.05)}
 })
 // 200 px на 2000×1000: радиусы 0,05 и 0,1; граница растра округляется до одной ячейки.
 ok(geometry.across&&geometry.extent.every((v,i)=>Math.abs(v-[.45,.55,.4,.6][i]*256)<=1),'диаметр 200 px: круг исходника, граница ±1 ячейка и подсказки поперёк оси')
 section('Небрежная обводка по контуру с дрожью ±8 px')
 for(const [i,e]of entries.filter(e=>!process.env.C2_CASES||process.env.C2_CASES.split(',').some(id=>e.id.includes(id))).entries()){
  await openEntry(e)
  const {points}=await outline(e)
  if(i===0){
   await lasso(points,{modifier:'Alt',expectChange:false})
   ok((await current()).keyframes.length===0,'⌥-обводка по пустому выделению ничего не добавляет')
  }
  await lasso(points,{capture:i===0})
  const m=await metric(e),threshold=e.id==='photo-ade-tree-00000'?.78:.88
  rows.push({id:e.id,...m})
  ok(m.iou>=threshold,`${e.id}: IoU ${m.iou.toFixed(4)} ≥ ${threshold}`)
  if(e.id==='photo-bottle-00000')ok(m.fp<=.03,`бутылка: фон ${m.fp.toFixed(4)} ≤ 0.03`)
  await shot(`v2-c2-${e.id}`)
  if(i===0){
   const before=await snapshot();await page.keyboard.press('Meta+z')
   ok((await current()).keyframes.length===0,'одна обводка отменяется одним шагом')
   await page.keyboard.press('Meta+Shift+z');const after=await snapshot()
   ok(before.length===after.length&&before.every((v,j)=>v===after[j]),'повтор возвращает native alpha до байта')
   await page.mouse.wheel(0,-800);await settle(1)
   ok((await current()).keyframes[0].edits.at(-1).kind==='variant','маска обводки уточняется колёсиком')
   await page.keyboard.press('Meta+z')
   const restored=await snapshot();ok(restored.length===before.length&&restored.every((v,j)=>v===before[j]),'отмена варианта обводки возвращает native alpha до байта')
   const r=await page.locator('[data-cut-preview]').boundingBox()
   await page.keyboard.down('Shift');await page.mouse.click(r.x+r.width*.55,r.y+r.height*.4);await page.keyboard.up('Shift');await settle(1)
   const corrected=await snapshot();ok(corrected.every((v,j)=>v>=before[j]),'⇧-клик уточняет результат обводки без потери выбранного')
   await page.keyboard.press('Meta+z')

  }
  await ev(()=>window.__edit.closeCutout())
 }
 section('Обводка, срезающая 10% предмета')
 const car=entries.find(e=>e.id==='photo-car-00000')
 await openEntry(car)
 await lasso((await outline(car,true)).points)
 const clipped=await metric(car)
 ok(clipped.iou>=.85,`срезано 10% GT: целая машина IoU ${clipped.iou.toFixed(4)} ≥ 0.85`)
 section('Перо: 8 точек, отмена незамкнутого и замыкание')
 const house=entries.find(e=>e.id==='photo-ade-house-00000')
 await ev(()=>window.__edit.closeCutout());await openEntry(house)
 await page.keyboard.press('KeyP')
 let r=await page.locator('[data-cut-preview]').boundingBox()
 await page.mouse.click(r.x+r.width*.3,r.y+r.height*.2)
 await page.mouse.click(r.x+r.width*.8,r.y+r.height*.2)
 await shot('v2-c2-pen-open');await page.keyboard.press('Meta+z')
 ok(await page.locator('[data-cut-pen] circle').count()===1&&(await current()).keyframes.length===0,'⌘Z убирает последнюю точку незамкнутого пера')
 await page.keyboard.press('Escape')
 ok(await page.locator('[data-cut-preview]').count()===1&&(await current()).keyframes.length===0&&await page.locator('[data-cut-pen]').count()===0,'Esc убирает незамкнутый контур без правки и закрытия окна')
 const poly=[{x:.25,y:.77},{x:.24,y:.4},{x:.3,y:.35},{x:.38,y:.2},{x:.67,y:.06},{x:.76,y:.42},{x:.99,y:.32},{x:.99,y:.88}]
 for(const p of poly)await page.mouse.click(r.x+r.width*p.x,r.y+r.height*p.y)
 await shot('v2-c2-pen-eight');await page.keyboard.press('Enter');await settle(0)
 const pen=await metric(house);ok(pen.iou>=.88,`перо вокруг дома: IoU ${pen.iou.toFixed(4)} ≥ 0.88`)
 await shot('v2-c2-pen-result')
 for(const p of poly)await page.mouse.click(r.x+r.width*p.x,r.y+r.height*p.y)
 await page.mouse.click(r.x+r.width*poly[0].x,r.y+r.height*poly[0].y);await settle(1)
 ok((await current()).keyframes[0].edits.at(-1).tool==='pen','клик по первой точке замыкает перо')
 await page.keyboard.press('Meta+z')
 for(const p of poly.slice(0,-1))await page.mouse.click(r.x+r.width*p.x,r.y+r.height*p.y)
 const last=poly.at(-1);await page.mouse.dblclick(r.x+r.width*last.x,r.y+r.height*last.y);await settle(1)
 ok((await current()).keyframes[0].edits.length===2,'двойной клик замыкает перо одной правкой')
 await page.keyboard.press('Meta+z')

 section('Кисть «Объект»: часть человека → целый человек')
 const person=entries.find(e=>e.id==='photo-woman-00000')
 await ev(()=>window.__edit.closeCutout());await openEntry(person);await page.keyboard.press('KeyB')
 ok(await ev(()=>window.__cutSelect.useCutSelect.getState().brushMode==='object'),'кисть по умолчанию выделяет объект')
 r=await page.locator('[data-cut-preview]').boundingBox()
 await at({x:.48,y:.18},r);await page.mouse.down();await page.mouse.move(r.x+r.width*.51,r.y+r.height*.45,{steps:15})
 await shot('v2-c2-object-brush-live');await page.mouse.up();await settle(0)
 const brushed=await metric(person);ok(brushed.iou>=.88,`мазок по половине человека: IoU ${brushed.iou.toFixed(4)} ≥ 0.88`)
 await shot('v2-c2-object-brush-result')
 await page.locator('[data-cut-brush-mode]').getByRole('button',{name:'Точно',exact:true}).click()
 const original=await snapshot()
 await at({x:.1,y:.1},r);await page.mouse.down();await at({x:.2,y:.1},r);await page.mouse.up()
 const exact=await ev(async before=>{
  const s=window.__editor.getState(),sub=s.subjects.find(x=>x.id===s.cut.subjectId),{w,h}=window.__masks.dims(sub.id),after=window.__masks.subjectMask({...sub,detail:false},0),asset=s.assets[sub.assetId],radius=window.__cutSelect.useCutSelect.getState().brushSize/2
  let wrong=0
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const px=(x+.5)*asset.width/w,py=(y+.5)*asset.height/h,d=Math.hypot(px-Math.max(.1*asset.width,Math.min(.2*asset.width,px)),py-.1*asset.height),i=y*w+x
   if(Math.abs(d-radius)>1&&after[i]!== (d<=radius?255:before[i]))wrong++
  }return wrong
 },original)
 ok(exact===0,`«Точно» рисует только капсулу ±1 px: ошибок ${exact}`)

 section('Широкая кисть задевает предмет краем, ось проходит по фону')
 const bottle=entries.find(e=>e.id==='photo-bottle-00000')
 await ev(()=>window.__edit.closeCutout());await openEntry(bottle);await page.keyboard.press('KeyB')
 await page.locator('[data-cut-brush-mode]').getByRole('button',{name:'Объект',exact:true}).click()
 const offset=await ev(async e=>{
  const t=await(await import('/e2e/cut-region-browser.ts')).truth(e),y=Math.floor((t.y0+t.y1)/2)
  let left=0;while(left<t.w&&!t.gt[y*t.w+left])left++
  window.__cutSelect.useCutSelect.setState({brushSize:300})
  return{x:(left-90)/t.w,y:(y+.5)/t.h}
 },bottle)
 r=await page.locator('[data-cut-preview]').boundingBox()
 await at({x:offset.x,y:offset.y-.03},r);await page.mouse.down();await at({x:offset.x,y:offset.y+.03},r)
 await shot('v2-c2-brush-width-live');await page.mouse.up();await settle(0)
 const wide=await metric(bottle);ok(wide.iou>=.88,`ось на 90 px левее предмета, радиус 150 px: целая бутылка IoU ${wide.iou.toFixed(4)} ≥ 0.88`)
 await shot('v2-c2-brush-width-result')
 const wideAlpha=await snapshot();await page.keyboard.press('Meta+z');const empty=(await current()).keyframes.length===0
 await page.keyboard.press('Meta+Shift+z');const wideAgain=await snapshot()
 ok(empty&&wideAgain.length===wideAlpha.length&&wideAgain.every((v,i)=>v===wideAlpha[i]),'объектный мазок отменяется одним шагом и повторяется до байта')
 await ev(()=>window.__cutSelect.useCutSelect.setState({brushSize:40}))

 section('Два настоящих предмета внутри одной области')
 const paired=async(source,id)=>{
  const data=await ev(async e=>{
   const {truth}=await import('/e2e/cut-region-browser.ts'),t=await truth(e),img=await createImageBitmap(await(await fetch(`/e2e/fixtures/cut/${e.image}`)).blob())
   const canvas=new OffscreenCanvas(t.w*2,t.h),ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,t.w,t.h);ctx.drawImage(img,t.w,0,t.w,t.h);img.close()
   const png=async c=>[...new Uint8Array(await(await c.convertToBlob()).arrayBuffer())]
   const image=await png(canvas),mask=new OffscreenCanvas(t.w*2,t.h),mc=mask.getContext('2d'),im=mc.createImageData(t.w*2,t.h)
   for(let y=0;y<t.h;y++)for(let x=0;x<t.w*2;x++){const v=t.gt[y*t.w+x%t.w]*255;im.data.set([v,v,v,255],(y*t.w*2+x)*4)}
   mc.putImageData(im,0,0);const union=await png(mask)
   mc.fillStyle='black';mc.fillRect(0,0,t.w,t.h);const right=await png(mask)
   return{image,union,right,bounds:{x0:t.x0/t.w/2,y0:t.y0/t.h,x1:(t.x1+1)/t.w/2,y1:(t.y1+1)/t.h}}
  },source)
  for(const [name,bytes]of Object.entries({image:data.image,union:data.union,right:data.right})){
   const target=path.join(FIX,'cut',`c2-${id}-${name}.png`),buffer=Buffer.from(bytes)
   if(!fs.existsSync(target)||!fs.readFileSync(target).equals(buffer)){fs.writeFileSync(`${target}.part`,buffer);fs.renameSync(`${target}.part`,target)}
  }
  return{entry:{id:`c2-${id}`,image:`c2-${id}-image.png`,mask:`c2-${id}-union.png`,object:1,binary:true},bounds:data.bounds}
 }
 await ev(()=>window.__edit.closeCutout())
 const pair=await paired(car,'cars');await openEntry(pair.entry)
 const rect=(b,dx=.035)=>[{x:Math.max(.001,b.x0-dx),y:Math.max(.001,b.y0-dx)},{x:Math.min(.999,b.x1+dx),y:Math.max(.001,b.y0-dx)},{x:Math.min(.999,b.x1+dx),y:Math.min(.999,b.y1+dx)},{x:Math.max(.001,b.x0-dx),y:Math.min(.999,b.y1+dx)}]
 const both=rect({...pair.bounds,x1:pair.bounds.x1+.5})
 await lasso(both);const pairMetric=await metric(pair.entry)
 ok(pairMetric.iou>=.85&&pairMetric.fp<=.03,`две машины: IoU ${pairMetric.iou.toFixed(4)} ≥ 0.85, фон ${pairMetric.fp.toFixed(4)} ≤ 0.03`)
 await shot('v2-c2-two-cars')
 await lasso(rect(pair.bounds),{modifier:'Alt'})
 const one=await metric({...pair.entry,mask:'c2-cars-right.png'})
 ok(one.iou>=.85,`⌥-обводка убрала первую машину, оставила вторую: IoU ${one.iou.toFixed(4)} ≥ 0.85`)
 await lasso(rect(pair.bounds),{modifier:'Shift'})
 const again=await metric(pair.entry);ok(again.iou>=.85,'⇧-обводка добавила первую машину обратно')
 await page.locator('[data-cut-object]').last().hover()
 const beforeRemoval=await snapshot(),editNumber=(await current()).keyframes[0].edits.length
 await page.locator(`[data-cut-edit="${editNumber-1}"]`).click();await page.waitForFunction(n=>window.__editor.getState().subjects.at(-1).keyframes[0].edits.length===n,editNumber-1)
 const replay=await metric({...pair.entry,mask:'c2-cars-right.png'});ok(replay.iou>=.85,'удаление метки повторяет остальные пространственные правки')
 await page.keyboard.press('Meta+z');const restored=await snapshot();ok(restored.length===beforeRemoval.length&&restored.every((v,i)=>v===beforeRemoval[i]),'отмена удаления пространственной правки возвращает native alpha до байта')
 section('Скорость обводки на закодированном кадре')
 await page.mouse.move(2,2);await page.waitForFunction(()=>!window.__cutSelect.useCutSelect.getState().marks)
 const times=[]
 for(let i=0;i<10;i++)times.push(await lasso(both))
 times.sort((a,b)=>a-b);ok(times[5]<=1000,`медиана 10 обводок → маска ${times[5].toFixed(1)} мс ≤ 1000`)
 rows.push({id:'latency',times})
 await ev(()=>window.__edit.closeCutout())
 const bottles=await paired(entries.find(e=>e.id==='photo-bottle-00000'),'bottles');await openEntry(bottles.entry);await page.keyboard.press('KeyB')
 await page.locator('[data-cut-brush-mode]').getByRole('button',{name:'Объект',exact:true}).click()
 r=await page.locator('[data-cut-preview]').boundingBox();const midY=(bottles.bounds.y0+bottles.bounds.y1)/2,midX=(bottles.bounds.x0+bottles.bounds.x1)/2
 await at({x:midX,y:midY},r);await page.mouse.down();await page.mouse.move(r.x+r.width*(midX+.5),r.y+r.height*midY,{steps:25});await shot('v2-c2-two-bottles-live');await page.mouse.up();await settle(0)
 const bottlePair=await metric(bottles.entry);ok(bottlePair.iou>=.85,`один мазок через две бутылки: IoU ${bottlePair.iou.toFixed(4)} ≥ 0.85`)
 await shot('v2-c2-two-bottles-result')
 section('Обводка становится опорной маской на видео')
 await ev(()=>window.__edit.closeCutout())
 const video=path.join(FIX,'c2-car.mp4')
 execFileSync('ffmpeg',['-y','-loglevel','error','-stream_loop','-1','-framerate','10','-i',path.join(FIX,'cut/car-shadow-%05d.jpg'),'-frames:v','20','-c:v','libx264','-pix_fmt','yuv420p',video])
 await importFile(page,video,++count);await ev(()=>{const s=window.__editor.getState();window.__edit.openCutout(s.clips.at(-1).id)})
 await page.waitForFunction(()=>!!window.__editor.getState().cut.subjectId)
 const videoOutline=await outline(entries[0]);await lasso(videoOutline.points)
 const sid=(await current()).id
 await ev(id=>{window.__engine.updateSubject(id,{detail:false});window.__engine.trackSubject(id)},sid)
 await page.waitForFunction(id=>window.__editor.getState().runtime[id]?.phase==='idle'&&window.__masks.count(id,'coarse')===20,sid,{timeout:180000})
 const frames=await ev(id=>{const s=window.__editor.getState(),sub=s.subjects.find(x=>x.id===id);return Array.from({length:20},(_,i)=>({i,area:window.__masks.subjectMask({...sub,detail:false},i)?.filter(v=>v>=128).length??0}))},sid)
 ok(frames.every(f=>f.area>0),'на всех 20 кадрах настоящего видео есть маска обведённой машины')
 await shot('v2-c2-video')
 const beforeReload=await ev(()=>window.__editor.getState().subjects);await ev(()=>window.__persist.flush());await page.reload()
 await page.waitForFunction(()=>window.__editor?.getState().subjects.length>0)
 ok(await ev(before=>before.every(old=>window.__editor.getState().subjects.some(s=>s.id===old.id&&JSON.stringify(s.keyframes)===JSON.stringify(old.keyframes))),beforeReload),'обводка, мазок и native result каждого объекта сохраняются после перезагрузки')
 ok(errors.length===0,`нет ошибок консоли: ${errors.join(' | ')}`)
}catch(error){
 console.log('Состояние при прерывании',await ev(()=>({cut:window.__editor?.getState().cut,error:window.__cutSelect?.useCutSelect.getState().error,pending:window.__cutSelect?.useCutSelect.getState().pendingRegion?.kind,clips:window.__editor?.getState().clips.length})),`навигаций ${navigationCount}`)
 await shot('v2-c2-failure');throw error
}finally{
 fs.writeFileSync(path.join(OUT,'c2-quality.json'),JSON.stringify(rows,null,2))
 await app.close();finish()
}
