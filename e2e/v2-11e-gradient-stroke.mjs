// Этап 11e: вложенность штриха, порядок букв, палитра точек и ручки в перспективе.
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, importFile, ok, open, OUT, section } from './lib.mjs'
const app=await open({viewport:{width:1512,height:1100}}), {page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg)
const reset=()=>ev(()=>{const S=window.__editor;window.__playback.pause();S.setState({clips:[],assets:{},subjects:[],selection:[],rowView:{},sectionOpen:{},keySelection:new Set(),range:null,fxEdit:null,paintEdit:null,maskSel:null,graphOpen:false,animPreview:null,stageView:{scale:null,ox:0,oy:0}});S.getState().setProject({width:1200,height:900,fps:30,quality:1,background:'#000000',motionBlur:false});window.__playback.seek(0)})
const add=(kind='shape',values={},extra={})=>ev(({kind,values,extra})=>{const S=window.__editor,P=S.getState().project,c=kind==='text'?window.__project.newTextClip(P,0,{duration:1,fontFamily:'Arial',fontWeight:400,text:'STUDIO 8',...extra},{position:[600,450,0],fontSize:220,strokeWidth:8,strokeColor:[1,1,1,1],...values}):window.__project.newShapeClip(P,0,{duration:1,...extra},{position:[600,450,0],size:[500,300,0],fill:[.2,.4,.8,1],stroke:[1,1,1,1],strokeWidth:10,...values});S.getState().addClip(c);return c.id},{kind,values,extra})
const get=id=>ev(id=>window.__editor.getState().clips.find(c=>c.id===id),id)
const patch=(id,p)=>ev(({id,p})=>window.__editor.getState().updateClip(id,p),{id,p})
const prop=(id,path,v,keys=[])=>ev(({id,path,v,keys})=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{props:{...c.props,[path]:{v,keys:keys.map(([f,v],i)=>({id:path+i,f,v,ease:{kind:'linear'}}))}}})},{id,path,v,keys})
const mode=(id,side,mode)=>ev(async a=>(await import('/src/lib/paintActions.ts')).setPaintMode(a.id,a.side,a.mode),{id,side,mode})
const on=(id,side,on)=>ev(async a=>(await import('/src/lib/paintActions.ts')).setPaintOn(a.id,a.side,a.on),{id,side,on})
const select=id=>ev(id=>window.__editor.getState().setSelection([id]),id)
const hash=(n=0)=>ev(async n=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(n)).data))).join(','),n)
const png=async(name,n=0)=>fs.writeFileSync(path.join(OUT,`v2-11e-${name}.png`),Buffer.from(await ev(n=>window.__frame.framePng(n),n),'base64'))
const close=async()=>{await page.mouse.click(20,60);await page.waitForTimeout(80)}
const frame=async()=>ev(async()=>{window.__paintTestPixels=await window.__frame.framePixels(0)})
const pixel=(x,y)=>ev(([x,y])=>{const {data,W,H}=window.__paintTestPixels;return Array.from(data.slice(((H-1-y)*W+x)*4,((H-1-y)*W+x)*4+4))},[x,y])
const rgb=(a,b)=>b.every((v,i)=>Math.abs(v-a[i])<=1)
const pal=()=>page.locator('[data-color-popover]')
try{
section('Покрытие: каждый частичный пиксель вложен в полный контур')
await reset()
let id
for(const [name,kind,extra] of [['text','text',{}],['text-bold','text',{fontWeight:900}],['roundrect','shape',{}],['ellipse','shape',{geom:{kind:'ellipse'}}],['svg','shape',{geom:{kind:'path',id:'two',vb:[0,0,300,100],d:'M0 0H100V100H0Z M200 0H300V100H200Z'}}]]){
 await reset();id=await add(kind,kind==='shape'?{radius:35}:{},extra);await on(id,'fill',false)
 const result=await ev(async id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),full=(await window.__frame.framePixels(0)).data,steps=[];let fullArea=0;for(let i=0;i<full.length;i+=4)fullArea+=full[i]/255
 for(const end of [.25,.5,.75,.9]){S.getState().updateClip(id,{props:{...c.props,strokeEnd:{v:end,keys:[]}}});const a=(await window.__frame.framePixels(0)).data;let extra=0,max=0,area=0;for(let i=0;i<a.length;i+=4){extra+=a[i]>full[i]+1;max=Math.max(max,a[i]-full[i]);area+=a[i]/255}steps.push({end,extra,max,area})}return {fullArea,steps}},id)
 ok(result.steps.every(s=>s.extra===0)&&result.steps.every((s,i)=>!i||s.area>result.steps[i-1].area),`${name}: вложенные пиксели и растущая площадь ${JSON.stringify(result)}`)
}
// «I» в Arial — прямоугольник. Конец пера круглый, r — половина ширины линии. Половина контура: две стороны, один скруглённый угол и два полукруга концов,
// сверх половины полного πr² + r²(1−π/4). Допуск — сглаживание Canvas на дугах двух концов: 2πr пикселей дуги по 1/4 px² (на прямых сторонах оно 0,1 px² на пиксель края).
await reset();id=await add('text',{}, {text:'I'});await on(id,'fill',false)
const area=await ev(async id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),sum=async()=>{const {data}=await window.__frame.framePixels(0);let n=0;for(let i=0;i<data.length;i+=4)n+=data[i]/255;return n},at=async e=>{S.getState().updateClip(id,{props:{...c.props,strokeEnd:{v:e,keys:[]}}});return sum()};const full=await sum();return{full,a499:await at(.499),half:await at(.5),a501:await at(.501)}},id)
const pen=8,capCorner=Math.PI*pen*pen+pen*pen*(1-Math.PI/4)
ok(Math.abs(area.half-area.full/2-capCorner)<=2*Math.PI*pen/4,`I: половина контура — ${capCorner.toFixed(1)} px² сверх половины полного (два круглых конца и угол) ±${(2*Math.PI*pen/4).toFixed(1)}: ${JSON.stringify(area)}`)
// Половина «I» кончается ровно в углу. С торцом стык в углу то рисовался, то нет от шума в шестом знаке длины: скачок 45 px². Круглый конец накрывает стык.
ok(Math.abs(area.a501-2*area.half+area.a499)<=16*356.64*.001,`I: у угла площадь растёт без скачка, вторая разность не больше прироста прямого участка за шаг (5,7 px²): ${(area.a501-2*area.half+area.a499).toFixed(2)}`)

// Прежняя ошибка: один пунктир длиной самого длинного контура строки, а Canvas начинает его заново на каждом контуре. Короткие буквы к 50% были законченными,
// и у законченного под пунктиром контура в начале ступенька вместо скругления. Теперь у каждой буквы своя длина.
await reset();id=await add('text');await on(id,'fill',false)
const letters=await ev(async id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),{textParams,layoutText}=await import('/src/render/text.ts'),p=textParams(c,0,30),units=layoutText(new OffscreenCanvas(2,2).getContext('2d'),c,p,1,'char').units.filter(u=>u.text.trim())
 const cols=units.map((u,i)=>[i?600+(units[i-1].right+u.left)/2:0,i<units.length-1?600+(u.right+units[i+1].left)/2:1200])
 const measure=async e=>{S.getState().updateClip(id,{props:{...c.props,strokeEnd:{v:e,keys:[]}}});const {data,W,H}=await window.__frame.framePixels(0);const n=cols.map(()=>0);let all=0;for(let y=0;y<H;y++)for(let x=0;x<W;x++){const v=data[((H-1-y)*W+x)*4]/255;all+=v;const k=cols.findIndex(([a,b])=>x>=a&&x<b);if(k>=0)n[k]+=v}return{n,all}}
 return{text:units.map(u=>u.text),full:await measure(1),half:await measure(.5),near:await measure(.999)}},id)
// Буквы из одного контура: половина площади ± (два полукруга концов и до восьми скруглённых углов).
const single=['S','T','U','I'].map(t=>letters.text.indexOf(t)),tol=Math.PI*pen*pen+8*pen*pen*(1-Math.PI/4)
ok(single.every(k=>Math.abs(letters.half.n[k]-letters.full.n[k]/2)<=tol),`STUDIO 8 при 50%: S, T, U, I нарисованы наполовину каждая (±${tol.toFixed(0)} px²): ${JSON.stringify(single.map(k=>[letters.text[k],+(letters.half.n[k]/letters.full.n[k]).toFixed(3)]))}`)
ok(letters.full.all-letters.near.all<Math.PI*pen*pen/4,`STUDIO 8 при 99,9% почти равен полному: не хватает меньше одной ступеньки (${(Math.PI*pen*pen/4).toFixed(1)} px²): ${(letters.full.all-letters.near.all).toFixed(2)}`)

await reset();id=await add('shape',{size:[200,100,0],radius:0});await on(id,'fill',false);await prop(id,'strokeEnd',.995);await frame()
ok(rgb(await pixel(598,400),[0,0,0])&&rgb(await pixel(602,400),[255,255,255])&&rgb(await pixel(602,394),[0,0,0]),'шов 99,5%: зазор 3 px на середине прямой стороны, без ступеньки за границами штриха')

section('По очереди: вес контуров и порядок чтения')
await reset();id=await add('text',{}, {text:'III'});await on(id,'fill',false);await patch(id,{strokeDir:'sequence'})
const sequence=await ev(async id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),{textParams,glyphStrokes,layoutText}=await import('/src/render/text.ts');const p=textParams(c,0,30),m=glyphStrokes(c,p),layout=layoutText(new OffscreenCanvas(2,2).getContext('2d'),c,p,1);const steps=[]
for(const end of [.1,.4,.7]){S.getState().updateClip(id,{props:{...c.props,strokeEnd:{v:end,keys:[]}}});const{data,W,H}=await window.__frame.framePixels(0);const counts=layout.units.map(u=>{let n=0;for(let y=Math.ceil(450+u.top);y<450+u.bottom;y++)for(let x=Math.ceil(600+u.left);x<600+u.right;x++)n+=data[((H-1-y)*W+x)*4]/255;return n});steps.push(counts)}return{steps,m}},id)
ok(sequence.steps.every((c,i)=>c.slice(i+1).every(n=>n===0)&&c[i]>100)&&sequence.m.every(m=>Math.abs(m.weight-sequence.m[0].weight)<1e-6),`буквы образуют префикс строки, равные контуры равного веса: ${JSON.stringify(sequence)}`)
await prop(id,'strokeEnd',1);const seqFull=await hash();await patch(id,{strokeDir:'path'});ok(await hash()===seqFull,'100% По очереди совпадает с По контуру до байта')
await reset();id=await add('shape',{}, {geom:{kind:'path',id:'relative-two',vb:[0,0,300,100],d:'M0 0h100v100h-100z m200 0h100v100h-100z'},strokeDir:'sequence'});await on(id,'fill',false);await prop(id,'strokeEnd',.5);await frame()
ok(rgb(await pixel(350,450),[255,255,255])&&rgb(await pixel(850,450),[0,0,0]),'SVG: первый замкнутый подконтур закончен, второй с относительным moveto пуст')

section('Умолчания пяти цветов: HSL и пиксели')
for(const [name,color] of [['blue',[0,0,1,1]],['red',[1,0,0,1]],['yellow',[1,1,0,1]],['white',[1,1,1,1]],['black',[0,0,0,1]]]){
 await reset();id=await add('shape',{fill:color,strokeWidth:0});await mode(id,'fill','linear');const c=await get(id),stops=c.fillPaint.stops
 const check=await ev(async({id,color})=>{const c=window.__editor.getState().clips.find(c=>c.id===id),{rgbToHsl,hslToRgb}=await import('/src/lib/color.ts'),{paintAt}=await import('/src/lib/paint.ts');const[h,s,l]=rgbToHsl(color);return{actual:paintAt(c,'fill',0,30).stops.map(s=>s.color),expected:hslToRgb([h+(s<.08?0:40),s,l+(l<.5?1:-1)*(s<.08?.4:.2)],color[3])}},{id,color})
 await frame();const a=await pixel(350,450),b=await pixel(849,450)
 ok(JSON.stringify(check.actual[0])===JSON.stringify(color)&&check.actual[1].every((v,i)=>Math.abs(v-check.expected[i])<1e-10)&&rgb(a,color.slice(0,3).map((v,i)=>255*(v*.999+check.expected[i]*.001)))&&rgb(b,color.slice(0,3).map((v,i)=>255*(v*.001+check.expected[i]*.999))),`${name}: первая исходная, вторая по формуле; крайние пиксели ${a}/${b}`)
 await png('default-'+name)
}

section('Настоящая мышь: тип, точки и палитра')
await reset();id=await add('shape',{strokeWidth:0});await select(id)
await page.locator('[data-paint-row="fill"] [data-color-swatch]').click();await pal().locator('[data-paint-type="linear"]').click()
let c=await get(id),stops=c.fillPaint.stops
ok(c.fillPaint.mode==='linear'&&await page.locator('[data-paint-row="fill"] [data-stopwatch]').count()===0&&await page.locator('[data-paint-row="fill"] [data-color-alpha]').count()===0&&await page.locator('[data-gradient-overlay]').count()===1,'градиент из окна цвета; в строке тип и образец, ручки видны, общего процента нет')
await pal().locator(`[data-paint-stop="${stops[1].id}"]`).click();let r=await pal().locator('[data-color-track="sv"]').boundingBox();await page.mouse.click(r.x+r.width*.75,r.y+r.height*.25)
c=await get(id);let color=c.props[`paint:fill:${stops[1].id}.color`].v
ok(color[0]!==.2&&JSON.stringify(c.props[`paint:fill:${stops[0].id}.color`].v)===JSON.stringify([.2,.4,.8,1]),'вторая точка выбирается мышью, палитра правит только её цвет')
await frame();ok(rgb(await pixel(849,450),color.slice(0,3).map((v,i)=>255*(v*.999+[.2,.4,.8][i]*.001))),'кадр после правки точки совпадает с интерполяцией ±1')
let track=pal().locator('[data-gradient-track]'),tr=await track.boundingBox();await page.mouse.click(tr.x+tr.width*.4,tr.y+5)
c=await get(id);let added=c.fillPaint.stops.at(-1).id
let position=c.props[`paint:fill:${added}.pos`].v
const want=await ev(async({id,added,position})=>{const c=window.__editor.getState().clips.find(c=>c.id===id),{paintAt,paintColor}=await import('/src/lib/paint.ts');const at=paintAt(c,'fill',0,30),s=c.fillPaint.stops.filter(s=>s.id!==added).map(s=>({color:c.props[`paint:fill:${s.id}.color`].v,pos:c.props[`paint:fill:${s.id}.pos`].v}));return paintColor(s,position)},{id,added,position})
ok(c.fillPaint.stops.length===3&&c.props[`paint:fill:${added}.color`].v.every((v,i)=>Math.abs(v-want[i])<=1/255),'клик полосы добавляет интерполированный цвет ±1')
let b=await pal().locator(`[data-paint-stop="${added}"]`).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+60,{steps:4});await page.mouse.up()
ok((await get(id)).fillPaint.stops.length===2,'вытягивание вниз удаляет точку')
tr=await track.boundingBox();await page.mouse.click(tr.x+tr.width*.6,tr.y+5);c=await get(id);added=c.fillPaint.stops.at(-1).id;await pal().locator(`[data-paint-stop="${added}"]`).click();await page.keyboard.press('Delete');await pal().locator('[data-paint-stop]').first().click();await page.keyboard.press('Delete')
ok((await get(id)).fillPaint.stops.length===2,'Delete удаляет выбранную точку, минимум две сохраняется')
await pal().locator('[data-gradient-reverse]').click();c=await get(id)
ok(c.props[`paint:fill:${stops[0].id}.pos`].v===1&&c.props[`paint:fill:${stops[1].id}.pos`].v===0,'Развернуть меняет позиции крайних точек')
await shot('v2-11e-picker');await pal().screenshot({path:path.join(OUT,'v2-11e-picker-close.png')})
await page.setViewportSize({width:1024,height:700});await page.waitForTimeout(100)
const bounds=await pal().boundingBox();ok(bounds.x>=8&&bounds.y>=8&&bounds.x+bounds.width<=1016&&bounds.y+bounds.height<=692,'окно градиента целиком в 1024×700, включая полосу и типы')
await shot('v2-11e-picker-narrow');await page.setViewportSize({width:1512,height:1100})
await close();ok(await page.locator('[data-gradient-overlay]').count()===0,'закрытие окна убирает ручки')

section('Ручки: локальная геометрия, перспектива, ключи и одна отмена')
const point=async(id,uv)=>ev(async({id,uv})=>{const S=window.__editor,s=S.getState(),c=s.clips.find(c=>c.id===id),{worldMat4,applyMat4}=await import('/src/lib/transform.ts'),{framePose,toScreen}=await import('/src/lib/space.ts');const size=c.props.size.v,m=worldMat4(s.clips,c,s.time,s.project.fps,s.project),p=toScreen(framePose(s.project),applyMat4(m,(uv[0]-.5)*size[0],(uv[1]-.5)*size[1],0),s.project),r=document.querySelector('[data-gradient-overlay]').getBoundingClientRect();return{x:r.left+p.x*r.width/s.project.width,y:r.top+p.y*r.height/s.project.height}},{id,uv})
const dragHandle=async(kind,target)=>{const b=await page.locator(`[data-gradient-handle="${kind}"]`).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(target.x,target.y,{steps:8});await page.mouse.up();await page.waitForTimeout(70)}
const openPaint=async id=>{await select(id);await page.locator('[data-paint-row="fill"] [data-color-trigger]').click();await page.waitForTimeout(80)}
for(const [name,rotation,scale,grouped] of [['plain',[0,0,0],[1,1,1],false],['rotated',[0,0,30],[.8,1.2,1],false],['3d-folder',[20,35,30],[.8,1.2,1],true]]){
 await reset();id=await add('shape',{rotation,scale,strokeWidth:0});await mode(id,'fill','linear')
 if(grouped){await select(id);await ev(async()=>{(await import('/src/lib/groups.ts')).groupSelection();const S=window.__editor,g=S.getState().selection[0],c=S.getState().clips.find(c=>c.id===g);S.getState().updateClip(g,{props:{...c.props,rotation:{v:[5,12,-10],keys:[]},scale:{v:[.9,.9,1],keys:[]}}});S.getState().setProject({width:1200,height:675,quality:3.2})});await prop(id,'position',[0,0,0])}
 await openPaint(id);const before=(await get(id)).props;const target=await point(id,[1.1,.8]);await dragHandle('last',target);c=await get(id)
 const angle=c.props['paint:fill.angle'].v,scaleValue=c.props['paint:fill.scale'].v,center=c.props['paint:fill.center'].v
 const wantAngle=Math.atan2(.3,1.1)*180/Math.PI,wantScale=(1.1*1.1+.3*.3)/(1.1+.3)
 ok(Math.abs(angle-wantAngle)<=.5&&Math.abs(scaleValue-wantScale)<=.005&&Math.abs(center[0]-.55)<=.005&&Math.abs(center[1]-.65)<=.005&&await pal().count()===1,`${name}: угол/масштаб/центр по формуле, окно осталось открыто: ${angle}/${scaleValue}/${center}`)
 if(name==='rotated'){await shot('v2-11e-rotated-handles');await page.locator('[data-stage-window]').screenshot({path:path.join(OUT,'v2-11e-rotated-handles-close.png')})}
 await ev(()=>window.__history.undo());c=await get(id);ok(JSON.stringify(c.props)===JSON.stringify(before),`${name}: один жест — ровно одна отмена всех трёх свойств`)
 await close()
}
await reset();id=await add('shape',{strokeWidth:0});await mode(id,'fill','linear');await select(id)
await ev(id=>{for(const key of ['angle','scale','center'])window.__keys.toggleAnim(id,'paint:fill.'+key);window.__playback.seek(.5)},id)
await openPaint(id);await page.keyboard.down('Shift');await dragHandle('last',await point(id,[1.1,.9]));await page.keyboard.up('Shift');c=await get(id)
ok(['angle','scale','center'].every(k=>c.props['paint:fill.'+k].keys.some(v=>v.f===15))&&Math.abs(c.props['paint:fill.angle'].keys.at(-1).v-15)<1e-8,'ручки ставят ключи трёх свойств на кадре 15, Shift даёт угол 15°')
await close();await mode(id,'fill','radial');await openPaint(id);await dragHandle('first',await point(id,[.6,.4]));c=await get(id)
const atRadial=await ev(async id=>{const {paintAt}=await import('/src/lib/paint.ts');return paintAt(window.__editor.getState().clips.find(c=>c.id===id),'fill',.5,30)},id)
ok(Math.abs(atRadial.center[0]-.6)<.005&&Math.abs(atRadial.center[1]-.4)<.005,'радиальный: ручка центра записывает координаты точки')
await dragHandle('last',await point(id,[.9,.4]));const radialScale=await ev(async id=>(await import('/src/lib/paint.ts')).paintAt(window.__editor.getState().clips.find(c=>c.id===id),'fill',.5,30).scale,id)
ok(Math.abs(radialScale-.6)<.005,'радиальный: ручка радиуса задаёт масштаб 60%')
await close();await mode(id,'fill','conic');await openPaint(id);await dragHandle('last',await point(id,[.6,.75]));const conicAngle=await ev(async id=>(await import('/src/lib/paint.ts')).paintAt(window.__editor.getState().clips.find(c=>c.id===id),'fill',.5,30).angle,id)
ok(Math.abs(conicAngle-90)<.5,'угловой: ручка угла задаёт 90°')
await close()
await reset();id=await add('shape',{strokeWidth:0});await mode(id,'fill','linear');const other=await add('shape',{strokeWidth:0});await mode(other,'fill','linear');const locked=await add('shape',{strokeWidth:0},{locked:true});await openPaint(id);await ev(({id,other,locked})=>window.__editor.getState().setSelection([other,locked,id]),{id,other,locked});await dragHandle('last',await point(id,[1.1,.8]));c=await get(id);const targetClip=await get(other)
ok(['angle','scale','center'].every(k=>JSON.stringify(c.props['paint:fill.'+k].v)===JSON.stringify(targetClip.props['paint:fill.'+k].v))&&(await get(locked)).fillPaint.mode==='solid','ручка пишет обычные свойства всем подходящим выделенным слоям, замок пропускается')
await close()

section('Прежняя версия: общие пути кадра до байта')
if(process.env.STUDIOX_GRADIENT_BASELINE){
const old=await open({url:process.env.STUDIOX_GRADIENT_BASELINE})
try{
 const scene=p=>p.evaluate(async()=>{const S=window.__editor;S.setState({clips:[],assets:{},subjects:[],selection:[],animPreview:null});S.getState().setProject({width:640,height:360,quality:1,fps:30,background:'#19334d',motionBlur:false});const {setPaintMode}=await import('/src/lib/paintActions.ts')
 for(let i=0;i<4;i++){const c=window.__project.newShapeClip(S.getState().project,0,{id:'baseline'+i,duration:1},{size:[130,90,0],position:[85+i*155,100,0],rotation:[i*4,i*9,i*13],radius:i*9,strokeWidth:4,fill:[.2,.6,.8,.8],stroke:[1,.2,.5,.7]});S.getState().addClip(c);if(i){setPaintMode(c.id,'fill',['','linear','radial','conic'][i]);const a=S.getState().clips.find(v=>v.id===c.id),props={...a.props};a.fillPaint.stops.forEach((v,j)=>props[`paint:fill:${v.id}.color`]={v:j?[.8,.3,.1,.6]:[.2,.6,.8,.8],keys:[]});S.getState().updateClip(c.id,{props})}}
 const c=window.__project.newTextClip(S.getState().project,0,{id:'baseline-text',text:'Студия Ω',fontFamily:'Arial',fontWeight:400,duration:1},{position:[320,245,0],fontSize:64,textColor:[.4,.8,.7,.8],strokeWidth:3,strokeColor:[.9,.3,.6,.7]});S.getState().addClip(c);const {ensureFonts}=await import('/src/lib/text.ts');await ensureFonts(S.getState().clips);const hashes=[];for(const n of[0,15,29]){const{data}=await window.__frame.framePixels(n);hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join(','))}return hashes})
 ok(JSON.stringify(await scene(page))===JSON.stringify(await scene(old.page)),'сплошной текст/SDF и три прежних градиента с центром 0,5 совпали с коммитом 6aaf82c до байта')
}finally{await old.close()}
}else console.log('  Сравнение с исходной версией: задать STUDIOX_GRADIENT_BASELINE')

section('Прорисовка на настоящем фото и реальный экспорт')
await reset();await ev(()=>window.__editor.getState().setProject({width:1200,height:675,quality:1}));await importFile(page,path.join(process.cwd(),'e2e/fixtures/photo.jpg'),1)
const photo=await ev(()=>window.__editor.getState().clips[0].id);await prop(photo,'position',[600,337.5,0]);await prop(photo,'scale',[1,1,1])
id=await add('text',{position:[600,337.5,0],fontSize:185,strokeWidth:5,strokeColor:[1,1,0,1]},{text:'STUDIO 8'});await on(id,'fill',false)
for(const dir of['path','sequence']){await patch(id,{strokeDir:dir});for(const end of[.25,.5,.75]){await prop(id,'strokeEnd',end);await png(`text-${dir}-${end*100}`)}}
await mode(id,'stroke','linear');await patch(id,{strokeDir:'sequence'});await prop(id,'strokeEnd',1,[[0,0],[29,1]])
await ev(async id=>{const {makeAnim}=await import('/src/lib/enterExit.ts');window.__editor.getState().updateClip(id,{enter:makeAnim('text-rise',25)})},id)
// В экспорт включён и градиент с ключами координат, которые пишут ручки.
const sh=await add('shape',{position:[600,550,0],size:[500,50,0],strokeWidth:0});await mode(sh,'fill','linear');await prop(sh,'paint:fill.center',[.5,.5,0],[[0,[.5,.5,0]],[29,[.6,.4,0]]]);await prop(sh,'paint:fill.angle',0,[[0,0],[29,35]]);await prop(sh,'paint:fill.scale',1,[[0,1],[29,.7]])
const frames=[0,14,29],preview=[];for(const n of frames)preview.push(await hash(n))
await ev(frames=>{const proto=Object.getPrototypeOf(window.__comp),original=proto.render;window.__paintExport=[];window.__paintRestore=()=>{proto.render=original};proto.render=function(sc){const out=original.call(this,sc),n=Math.round(sc.time*sc.project.fps);if(this.canvas instanceof OffscreenCanvas&&frames.includes(n)){const gl=this.gl,data=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();window.__paintExport.push(crypto.subtle.digest('SHA-256',data).then(h=>({n,hash:Array.from(new Uint8Array(h)).join(',')})))}return out}},frames)
try{await exportTo(page,'v2-11e-gradient-stroke')}finally{await ev(()=>window.__paintRestore())}
const exported=await ev(()=>Promise.all(window.__paintExport));ok(frames.every((n,i)=>exported.some(v=>v.n===n&&v.hash===preview[i])),'три кадра настоящего экспорта с градиентом, ключами ручек, По очереди и анимацией букв равны превью до байта')
const saved=await hash(14);await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__frame&&!window.__editor.getState().opening);ok((await get(id)).strokeDir==='sequence'&&await hash(14)===saved,'перезагрузка сохраняет новое направление, ключи и кадр до байта')

ok(errors.length===0,`нет ошибок в консоли (${errors.length})`)
}finally{await app.close()}
finish()
