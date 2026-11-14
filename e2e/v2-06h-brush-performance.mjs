/// Нагрузка настоящего рисования: 100 мазков ×200 точек, Full HD, вода, сглаживание и подсветка.
import {finish,ok,open,section} from './lib.mjs'
const app=await open({viewport:{width:1512,height:1100}}),{page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg)
try{
section('Full HD: готовые мазки и один изменяемый')
await ev(()=>{const S=window.__editor;window.__playback.pause();S.setState({clips:[],subjects:[],selection:[],maskSel:null,sectionOpen:{},rowView:{},range:null,showMaskCoverage:true,previewQuality:1,brushSize:80,brushSmooth:1,space:{...S.getState().space,mode:'frame'}});S.getState().setProject({width:1920,height:1080,quality:1,fps:30,background:'#000000',motionBlur:false});const c=window.__project.newShapeClip(S.getState().project,0,{duration:2},{size:[1920,1080,0],radius:0,strokeWidth:0,fill:[1,1,1,1]});S.getState().addClip(c);S.getState().setSelection([c.id]);const id=window.__layerMasks.addMask(c.id,'brush',{w:1920,h:1080});const strokes=Array.from({length:100},(_,i)=>({size:80,pts:Array.from({length:200},(_,j)=>[80+j*4.8-960,50+i*9.7+12*Math.sin(j*.08+i)-540]).flat()}));window.__layerMasks.updateMask(c.id,id,{strokes});window.__keys.writeProp(c.id,`mask:${id}.fusion`,24);window.__playback.seek(0)})
await page.waitForFunction(()=>window.__comp.stats.brushStrokes>=100&&!!document.querySelector('[data-mask-coverage]'))
await ev(()=>window.__editor.setState({stageView:{scale:.5,ox:0,oy:0}}));await page.waitForTimeout(200)
const size=await ev(()=>[window.__comp.gl.drawingBufferWidth,window.__comp.gl.drawingBufferHeight])
ok(size[0]===1920&&size[1]===1080,`настоящий холст Full HD, без снижения качества (${size})`)
const box=await page.locator('[data-stage-input]').boundingBox(),point=(x,y)=>[box.x+x/1920*box.width,box.y+y/1080*box.height]
await page.mouse.move(...point(1200,330));await page.mouse.down();await page.waitForTimeout(150)
await ev(()=>{const c=window.__comp,S=window.__editor;window.__perf={samples:[],gaps:[],event:0,done:0,lastAt:0,lastCount:0,stop:false};const p=window.__perf;window.__perfMove=e=>{if(!e.buttons)return;p.lastAt=performance.now();p.event++;p.lastCount=c.stats.brushStrokes};window.addEventListener('pointermove',window.__perfMove,true);window.__perfDraw=c.drawMaskPreview;c.drawMaskPreview=function(f){const result=window.__perfDraw.call(this,f);if(p.lastAt&&p.done!==p.event){p.samples.push({ms:performance.now()-p.lastAt,strokes:c.stats.brushStrokes-p.lastCount});p.done=p.event}return result};let last=0;const tick=t=>{if(p.stop)return;if(last)p.gaps.push(t-last);last=t;requestAnimationFrame(tick)};requestAnimationFrame(tick)})
for(let i=1;i<=60;i++){await page.mouse.move(...point(1200+i*8,330+Math.sin(i*.09)*60));await page.waitForFunction(n=>window.__perf.samples.length>=n,i)}
await page.mouse.up()
const perf=await ev(()=>{const p=window.__perf;p.stop=true;window.removeEventListener('pointermove',window.__perfMove,true);window.__comp.drawMaskPreview=window.__perfDraw;const percentile=(a,t)=>a.sort((a,b)=>a-b)[Math.floor((a.length-1)*t)];return{n:p.samples.length,p95:percentile(p.samples.map(s=>s.ms),.95),max:Math.max(...p.samples.map(s=>s.ms)),gap95:percentile(p.gaps,.95),maxGap:Math.max(...p.gaps),counts:p.samples.map(s=>s.strokes),strokes:window.__editor.getState().clips[0].masks[0].strokes.length,points:window.__editor.getState().clips[0].masks[0].strokes.at(-1).pts.length/2}})
ok(perf.n===60&&perf.strokes===101,`60 движений настоящей мыши: один новый мазок, всего ${perf.strokes}`)
ok(perf.counts.every(n=>n<=1)&&perf.counts.some(n=>n===1),`при движении пересчитывается максимум один мазок (${Math.max(...perf.counts)}), готовая сотня остаётся в GPU-кэше`)
// 50 мс — три периода 60 Гц от события до отправки готового кадра. Длинная блокировка не прячется средним.
ok(perf.p95<50&&perf.max<100,`событие → кадр: p95 ${perf.p95.toFixed(1)} мс, максимум ${perf.max.toFixed(1)} мс`)
ok(perf.gap95<34&&perf.maxGap<100,`RAF во время рисования: p95 ${perf.gap95.toFixed(1)} мс, максимум ${perf.maxGap.toFixed(1)} мс`)
ok(perf.points>20&&perf.points<300,'плавность 100% сохраняет компактный векторный мазок')
const strokes=await ev(()=>JSON.stringify(window.__editor.getState().clips[0].masks[0].strokes))
await page.keyboard.press('Escape');await page.waitForTimeout(100);ok(await page.locator('[data-mask-coverage]').count()===0,'выход из правки убирает подсветку')
await ev(()=>window.__history.undo());ok(await ev(()=>window.__editor.getState().clips[0].masks[0].strokes.length)===100,'длинный мазок отменяется одним шагом')
await ev(()=>window.__history.redo());ok(await ev(()=>JSON.stringify(window.__editor.getState().clips[0].masks[0].strokes))===strokes,'повтор возвращает тот же сглаженный штрих до последней точки')
await shot('v2-06h-performance-100-strokes');ok(errors.length===0,`нет ошибок консоли Chrome/Metal${errors.length?': '+errors.join(' | '):''}`)
}finally{await app.close()}
finish()
