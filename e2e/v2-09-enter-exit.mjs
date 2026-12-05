// Этап 09: параметрические края, настоящий Chrome/Metal, жесты, сохранение и экспорт.
import path from 'node:path'
import { finish, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
const app = await open({viewport:{width:1512,height:1100}})
const {page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg)
const modules=()=>ev(async()=>{window.A={...await import('/src/lib/enterExit.ts'),...await import('/src/lib/behaviors.ts'),...await import('/src/lib/behaviorActions.ts'),...await import('/src/lib/ladder.ts')}})
await modules()
const reset=()=>ev(()=>{const S=window.__editor;window.__playback.pause();S.setState({clips:[],subjects:[],selection:[],rowView:{},keySelection:new Set(),graphOpen:false,animPreview:null,zoom:180,sectionOpen:{},range:null});S.getState().setProject({width:640,height:360,fps:30,quality:1,background:'#000000',motionBlur:false,trailFrames:0});window.__playback.seek(0)})
const shape=(values={},partial={})=>ev(({values,partial})=>{const S=window.__editor,c=window.__project.newShapeClip(S.getState().project,0,{duration:3,...partial},{size:[160,90,0],position:[320,180,0],radius:0,fill:[0.2,0.7,1,1],...values});S.getState().addClip(c);return c.id},{values,partial})
const apply=(id,edge,preset,frames=12)=>ev(({id,edge,preset,frames})=>window.__animations.applyAnimation(id,edge,preset,frames),{id,edge,preset,frames})
const clip=id=>ev(id=>window.__editor.getState().clips.find(c=>c.id===id),id)
const patch=(id,p)=>ev(({id,p})=>window.__editor.getState().updateClip(id,p),{id,p})
const snap=(name,frame)=>ev(async({name,frame})=>{window.snaps??={};window.snaps[name]=(await window.__frame.framePixels(frame)).data},{name,frame})
const same=(a,b)=>ev(({a,b})=>window.snaps[a].every((v,i)=>v===window.snaps[b][i]),{a,b})
const exportFrames=frames=>ev(async frames=>{
 const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,got=new Map(),s=window.__editor.getState(),fps=s.project.fps
 proto.render=function(sc){const r=orig.call(this,sc),f=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(f)){const gl=this.gl,d=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();got.set(f,d)}return r}
 try{await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise}finally{proto.render=orig}
 let diff=0;for(const f of frames){const a=got.get(f),b=(await window.__frame.framePixels(f)).data;if(!a)return {got:got.size,diff:-1};for(let i=0;i<a.length;i++)if(a[i]!==b[i])diff++}return {got:got.size,diff}
},frames)

section('Формулы всех пресетов на целых и дробных кадрах')
await reset();let id=await shape()
for(const preset of ['fade','rise','slide','spring','blur','rotate']){
 await apply(id,'enter',preset,15);await apply(id,'exit',preset,15)
 const result=await ev(({id,preset})=>{
  const S=window.__editor.getState(),c=S.clips.find(c=>c.id===id),P=S.project,from={opacity:0,x:0,y:0,scale:1,rotate:0,blur:0}
  if(preset==='rise')from.y=0.06
  if(preset==='slide')from.x=-0.25
  if(preset==='spring')from.scale=0.55
  if(preset==='blur')from.blur=30
  if(preset==='rotate'){from.rotate=-45;from.scale=0.8}
  let bad=0
  for(const edge of ['enter','exit'])for(const f of [0,0.25,1,3.5,7.5,10,14.5,15,16]){
   const x=Math.min(1,f/15),e=preset==='spring'?1+2.70158*(x-1)**3+1.70158*(x-1)**2:1-(1-x)**3,q=f>=15?0:1-e,t=(edge==='enter'?f:89-f)/30
   const v=window.__transform.evalTransform(c,t,30,P),a=window.A.animAt(c,t,30)
   if(Math.abs(v.opacity-Math.max(0,Math.min(1,e)))>1e-8||Math.abs(v.position[0]-(320+P.width*from.x*q))>1e-7||Math.abs(v.position[1]-(180+P.height*from.y*q))>1e-7||Math.abs(v.scale[0]-(1+(from.scale-1)*q))>1e-8||Math.abs(v.rotZ-from.rotate*q)>1e-8||Math.abs(a.blur-Math.max(0,from.blur*q))>1e-8)bad++
  }
  return bad
 },{id,preset})
 ok(result===0,`${preset}: обе стороны, 18 значений по независимой формуле`)
}
await patch(id,{enter:null,exit:null});await snap('base',15)
await apply(id,'enter','blur',15);await snap('end',15);await snap('after',16)
ok(await same('base','end')&&await same('base','after'),'на границе и после окна кадр нейтрален до байта')
await patch(id,{enter:{...(await clip(id)).enter,from:{opacity:1,x:0,y:0,scale:1,rotate:0,blur:0}}});await snap('neutral',3)
ok(await same('base','neutral'),'назначенная нейтральная анимация не меняет кадр')

section('Ключи, поведения, обрезка, разрез, копия и fps')
await reset();id=await shape()
await ev(id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{props:{...c.props,position:{v:[320,180,0],keys:[[0,[100,180,0]],[60,[400,180,0]]].map(([f,v],i)=>({id:`pos${i}`,f,v,ease:{kind:'linear'}}))}}});window.A.addBehavior(id,'rotation','spin')},id)
const props=JSON.stringify((await clip(id)).props)
await apply(id,'enter','slide',15);await apply(id,'exit','fade',15)
const keyed=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id);return window.__transform.evalTransform(c,7.5/30,30,s.project)},id)
ok(JSON.stringify((await clip(id)).props)===props&&Math.abs(keyed.position[0]-(137.5-640*0.25*0.125))<1e-8&&Math.abs(keyed.rotZ-22.5)<1e-8,'прибавка к ключам позиции и вращению поведения; props не перезаписаны')
await snap('beforeSplit',8)
const rid=await ev(id=>window.__cuts.splitClip(id,1.5),id)
const left=await clip(id),right=await clip(rid)
ok(left.enter&&left.exit===null&&right.enter===null&&right.exit,'разрез сохраняет только внешние края')
await snap('split',8);ok(await same('beforeSplit','split'),'разрез вне окна сохраняет кадр появления до байта')
await ev(({id,rid})=>window.__cuts.joinPair(id,rid),{id,rid})
const joined=await clip(id)
ok(joined.enter?.preset==='slide'&&joined.exit?.preset==='fade'&&JSON.stringify(joined.props,(k,v)=>k==='id'?undefined:v)===JSON.stringify(JSON.parse(props),(k,v)=>k==='id'?undefined:v),'склейка возвращает оба края и прежние ключи с поведениями')
const dup=await ev(id=>{window.__edit.duplicateClip(id);return window.__editor.getState().selection.at(-1)},id)
ok(JSON.stringify((await clip(dup)).enter)===JSON.stringify(joined.enter)&&JSON.stringify((await clip(dup)).exit)===JSON.stringify(joined.exit),'копия сохраняет параметры обоих краёв')
await ev(id=>window.__edit.removeClip(id),dup)
await patch(id,{start:0.5,duration:2.5,animIn:15})
const trimmed=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id);return {a:window.A.animAt(c,0.5,30),b:window.A.animAt(c,1,30),v:window.__anim.vecAt(c,'position',0.5,30)}},id)
ok(trimmed.a.opacity===0&&trimmed.a.x===-0.25&&trimmed.b.x===0&&trimmed.v[0]===175,'новый левый край запускает появление заново; ключи остаются на шкале слоя')
await ev(()=>window.__editor.getState().setFps(60))
let c=await clip(id)
ok(c.enter.frames===30&&c.exit.frames===30&&c.animIn===30,'30→60 fps сохраняет секунды краёв и шкалы ключей')
await ev(()=>window.__editor.getState().setFps(30));await patch(id,{duration:0.5})
const lens=await ev(id=>window.A.animFrames(window.__editor.getState().clips.find(c=>c.id===id),30),id)
await page.waitForFunction(id=>document.querySelector(`[data-clip="${id}"] [data-anim-handle=enter]`)?.getAttribute('aria-valuenow')==='7',id)
const nearEnter=await page.locator(`[data-clip="${id}"] [data-anim-handle=enter]`).boundingBox(),nearExit=await page.locator(`[data-clip="${id}"] [data-anim-handle=exit]`).boundingBox()
await shot('v2-09-handles-touching')
await apply(id,'enter','rise',5)
const editedLengths=await ev(id=>window.A.animFrames(window.__editor.getState().clips.find(c=>c.id===id),30),id)
ok(lens[0]+lens[1]===14&&lens.every(n=>n>=0)&&nearEnter.x+nearEnter.width<=nearExit.x+0.01&&editedLengths.join()==='5,7','сильная обрезка ограничивает сумму; правка даёт заданные 5 кадров без повторного сжатия')
await patch(id,{duration:2/30});await apply(id,'exit','fade',1)
const collapsed=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id);return [c.enter.frames,window.__persist.reviveClip(c,s.project).enter.frames]},id)
await patch(id,{duration:1/30})
ok(collapsed.join()==='0,0'&&(await ev(id=>window.A.animFrames(window.__editor.getState().clips.find(c=>c.id===id),30),id)).join()==='0,0','сжатое окно 0 сохраняется; один кадр нейтрален без деления на ноль')

section('Неявное размытие, смаз, группы, Null и 3D')
await reset();id=await shape();await apply(id,'enter','blur',12)
await snap('implicit',6)
await patch(id,{enter:null});await ev(id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{props:{...c.props,opacity:{v:0.875,keys:[]}}});const fx=window.__effects.addEffect(id,'gaussBlur');const z=S.getState().clips.find(c=>c.id===id);const effect=z.effects.at(-1);window.__keys.writeProp(id,`fx:gaussBlur:${effect.id}.amount`,3.75)},id)
await snap('explicit',6)
ok(await same('implicit','explicit'),'размытие 30·(1−0,5)³ = 3,75 и непрозрачность 87,5% равны явному эффекту до байта')
await reset();id=await shape();await apply(id,'enter','slide',12)
await patch(id,{motionBlur:true})
await ev(()=>window.__editor.getState().setProject({motionBlur:true,shutterAngle:360}))
const plan=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id);return window.__mb.blurPlan({clips:s.clips,clip:c,project:s.project,W:640,H:360,t:6/30,rect:{x0:-80,y0:-45,x1:80,y1:45}})},id)
// Выдержка от 5,5 до 6,498 кадра: среднее кубического проявления по 16 трапециям.
const expectedMean=Array.from({length:16},(_,i)=>{const a=5.5+0.998*i/16,b=5.5+0.998*(i+1)/16;return (2-(1-a/12)**3-(1-b/12)**3)/32}).reduce((a,b)=>a+b,0)
ok(plan&&plan.keys===17&&Math.abs(plan.opMean-expectedMean)<1e-7,'смаз использует сегменты появления и интеграл итоговой непрозрачности')
const ex=await exportFrames([0,1,6,12,30,89]);ok(ex.got===6&&ex.diff===0,`смаз и появление: шесть кадров превью/экспорта до байта ${JSON.stringify(ex)}`)
await reset();id=await shape({rotation:[15,30,10]})
const gid=await ev(()=>window.__groups.groupSelection());const groupId=await ev(()=>window.__editor.getState().selection.at(-1))
await apply(groupId,'enter','blur',12);await apply(groupId,'exit','fade',12)
await snap('group',6)
const gx=await exportFrames([0,6,12,83,89])
await apply(id,'enter','slide',12)
const moving=await clip(id)
await patch(id,{tool3d:true,enter:{...moving.enter,from:{...moving.enter.from,rotate:-45}}})
await ev(id=>{window.__editor.getState().select(id);window.__playback.seek(6/30)},id)
await page.locator('[data-gizmo-root]').waitFor()
await shot('v2-09-gizmo-appearance')
const beforeGizmo=(await clip(id)).props
const grabGizmo=name=>ev(name=>{
 const g=document.querySelector(`[data-gizmo="${name}"]`),b=g.ownerSVGElement.getBoundingClientRect(),hit=(x,y)=>document.elementFromPoint(x,y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo')===name
 const p=g.querySelector(name.startsWith('rotate')?'[data-ring]':'path').getAttribute('d').match(/-?[\d.]+/g).map(Number)
 const pts=name.startsWith('rotate')?Array.from({length:72},(_,i)=>[p[i*2],p[i*2+1]]):[0.6,0.9,0.4].map(f=>[p[0]+(p[2]-p[0])*f,p[1]+(p[3]-p[1])*f])
 for(const [x0,y0]of pts){const x=b.left+x0,y=b.top+y0;if([[0,0],[0.5,0],[-0.5,0],[0,0.5],[0,-0.5]].every(([dx,dy])=>hit(x+dx,y+dy)))return{x,y}}
 throw Error(`нет захвата ${name}`)
},name)
for(const name of ['move:0','rotate:2']){const g=await grabGizmo(name);await page.mouse.move(g.x,g.y);await page.mouse.down();await page.mouse.move(g.x,g.y);await page.mouse.up()}
const afterGizmo=(await clip(id)).props
// 1e-7 единицы покрывают только ошибки обратной матрицы и вычисления угла при нулевом жесте.
const stableGizmo=['position','rotation'].every(p=>afterGizmo[p].v.every((v,i)=>Math.abs(v-beforeGizmo[p].v[i])<1e-7))
ok(gx.got===5&&gx.diff===0&&stableGizmo,'группа с 3D: экспорт до байта; захват инструмента не записывает появление в базу')
await ev(()=>window.__editor.getState().select(null))
const nulls=await ev(id=>{const S=window.__editor,s=S.getState(),n=window.__project.newNullClip(s.project,0);S.getState().addClip(n);S.getState().updateClip(n.id,{enter:window.A.makeAnim('slide'),exit:window.A.makeAnim('rotate')});S.getState().updateClip(id,{link:n.id});const z=S.getState(),c=z.clips.find(c=>c.id===id);return {m:window.__transform.parentMat4(z.clips,c,0,30,z.project),id:n.id}},id)
ok(nulls.m.every((v,i)=>Math.abs(v-([1,0,0,0,0,1,0,0,0,0,1,0,320,180,0,1][i]))<1e-8),'Null игнорирует появление даже в повреждённом документе')
await ev(id=>window.__editor.getState().select(id),nulls.id)
await page.locator('[data-side-tab="anim"]').click()
ok(await page.locator('[data-animation]').count()===0,'у Null нет раздела появления')
await ev(()=>{const S=window.__editor;S.getState().addClip(window.__project.newAdjustClip(S.getState().project,0))})
ok(await page.locator('[data-animation]').count()===0,'у корректирующего слоя нет появления и вызова трансформа')

section('Настоящий интерфейс, наведение и указатели')
await reset();id=await shape()
await page.locator('[data-animation=enter]').scrollIntoViewIfNeeded();await shot('v2-09-empty-cards')
const docBefore=await ev(()=>JSON.stringify(window.__editor.getState().clips))
const stageHash=()=>ev(()=>new Promise((resolve,reject)=>{
 const c=window.__comp,timer=setTimeout(()=>{delete c.render;reject(Error('нет перерисовки'))},4000)
 c.render=function(sc){const r=Object.getPrototypeOf(c).render.call(this,sc);delete c.render;clearTimeout(timer);const gl=this.gl,d=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();crypto.subtle.digest('SHA-256',d).then(h=>resolve([...new Uint8Array(h)].join(',')));return r}
 window.__editor.setState(s=>({showGuides:!s.showGuides}));window.__editor.setState(s=>({showGuides:!s.showGuides}))
}))
const imageBefore=await stageHash()
await page.locator('[data-animation=enter] [data-anim-preset=slide]').hover();await page.waitForTimeout(320)
const preview=await ev(()=>({p:window.__editor.getState().animPreview,time:window.__editor.getState().time,clips:JSON.stringify(window.__editor.getState().clips)}))
const imageDuring=await stageHash()
// Окно над карточкой закрывается при неподвижной мыши: DOM-наведение само не запускает просмотр.
await page.locator('[data-animation=enter] [data-anim-preset=slide]').evaluate(el=>{const b=el.getBoundingClientRect(),cover=document.createElement('div');cover.id='preview-cover';Object.assign(cover.style,{position:'fixed',left:`${b.left-10}px`,top:`${b.top-10}px`,width:`${b.width+20}px`,height:`${b.height+20}px`,zIndex:'1000',background:'black'});document.body.append(cover)})
await page.waitForTimeout(100);await ev(()=>document.getElementById('preview-cover').remove());await page.waitForTimeout(100)
const noAutomaticHover=await ev(()=>window.__editor.getState().animPreview===null)
await page.mouse.move(700,200);await page.waitForTimeout(100)
ok(preview.p?.animation.preset==='slide'&&preview.time===0&&preview.clips===docBefore&&imageBefore!==imageDuring,'наведение показывает движение на холсте, документ и плейхед стоят на месте')
ok(noAutomaticHover&&await ev(()=>window.__editor.getState().animPreview===null)&&(await stageHash())===imageBefore,'уход возвращает кадр до байта; карточка под неподвижной мышью не включает просмотр')
await page.locator('[data-animation=enter] [data-anim-preset=rise]').click()
await ev(()=>window.__history.undo())
ok((await clip(id)).enter===null,'один клик — одна отмена')
await ev(()=>window.__history.redo());await apply(id,'exit','fade',12)
await page.locator('[data-animation=enter] [data-subgroup=Параметры] > button').click()
await shot('v2-09-parameters')
await page.locator('[data-animation=enter] [data-subgroup="Кривая плавности"] > button').click()
await page.locator('[data-animation=enter] [data-anim-ease]').selectOption('1')
ok((await clip(id)).enter.ease.fn==='inSine','кривая меняется настоящим select')
const yfield=page.locator('[data-animation=enter] [data-anim-param=y]')
await yfield.locator('[data-numfield]').click();await yfield.locator('input').fill('20');await yfield.locator('input').press('Enter')
ok((await clip(id)).enter.from.y===0.2,'сдвиг редактируется настоящим числовым полем и хранится в долях кадра')
await apply(id,'enter','rise',12)
await page.waitForTimeout(100)
const h=page.locator(`[data-clip="${id}"] [data-anim-handle=enter]`),box=await h.boundingBox(),pps=await ev(()=>window.__view.view.pps)
await page.mouse.move(box.x+box.width/2,box.y+3);await page.mouse.down();await page.mouse.move(box.x+box.width/2+pps*6/30,box.y+3,{steps:6});await page.mouse.up()
ok((await clip(id)).enter.frames===18&&JSON.stringify((await clip(id)).props)===JSON.stringify(JSON.parse(docBefore)[0].props),'указатель тянется ровно на шесть кадров')
await ev(()=>window.__history.undo());ok((await clip(id)).enter.frames===12,'весь жест указателя отменяется одним шагом')
await shot('v2-09-handles-fit')
await ev(()=>window.__editor.setState({zoom:600}));await page.waitForTimeout(150);await shot('v2-09-handles-large')
const block=await page.locator(`[data-clip="${id}"]`).boundingBox(),trimPps=await ev(()=>window.__view.view.pps)
await page.mouse.move(block.x+2,block.y+block.height/2);await page.mouse.down();await page.mouse.move(block.x+2+trimPps*0.2,block.y+block.height/2,{steps:6});await page.mouse.up()
const mouseTrim=await clip(id)
await ev(()=>window.__editor.setState({zoom:null}));await patch(id,{duration:0.1});await page.waitForTimeout(150)
const width=await page.locator(`[data-clip="${id}"]`).evaluate(el=>el.getBoundingClientRect().width)
await shot('v2-09-handles-short')
ok(Math.abs(mouseTrim.start-0.2)<1e-8&&mouseTrim.animIn===6&&(width>=44||await page.locator(`[data-clip="${id}"] [data-anim-handle]`).count()===0),'мышь обрезает боковой край по кадрам; короткий клип сохраняет свободные края')

section('Каскад шести слоёв: оба жеста лесенки от видимого края')
await reset();const ids=[]
for(let i=0;i<6;i++){const x=await shape({position:[85+i*94,180,0],size:[65,90,0],fill:[0.15+i*0.12,0.7,1-i*0.1,1]},{name:`Каскад ${i+1}`});ids.push(x);await apply(x,'enter','rise',12)}
const ladder=await ev(ids=>{const S=window.__editor,b=S.getState().clips,index=new Map(ids.map((id,i)=>[id,i]));const out=[];for(const edge of ['start','body']){const clips=window.A.applyLadder(b,index,edge,6,30);out.push(clips.every(c=>{const v=window.A.animAt(c,c.start,30),after=window.A.animAt(c,c.start+12/30,30);return v.opacity===0&&after.opacity===1}));if(edge==='body')S.setState({clips})}return out},ids)
ok(ladder.every(Boolean),'лесенка за начало и тело: каждое появление едет с клипом')
for(const f of [0,3,6,9,12,15,18,21,24,27,30,33,36,42])await hookPng(page,f,path.join(OUT,`v2-09-cascade-${String(f).padStart(2,'0')}.png`))
await ev(()=>window.__playback.seek(0.7));await shot('v2-09-cascade')

section('Настоящие материалы, папка, перезагрузка и стоп-кадр')
await reset();await importFile(page,path.join(path.dirname(fixtures().image),'photo.jpg'),0)
id=await ev(()=>window.__editor.getState().selection.at(-1));await patch(id,{duration:2})
for(const preset of ['fade','rise','slide','spring','blur','rotate']){
 await apply(id,'enter',preset,12);await apply(id,'exit',null)
 for(const f of [0,3,6,9,12])await hookPng(page,f,path.join(OUT,`v2-09-photo-${preset}-${f}.png`))
}
await apply(id,'enter','rotate',12);await apply(id,'exit','blur',12)
for(const f of [0,3,6,9,12,48,54,59])await hookPng(page,f,path.join(OUT,`v2-09-photo-${f}.png`))
const photoExport=await exportFrames([0,6,12,54,59]);ok(photoExport.diff===0&&photoExport.got===5,'настоящая фотография, поворот/размытие: экспорт до байта')
const folder=await ev(async id=>{const d=await(await navigator.storage.getDirectory()).getDirectoryHandle('enter-exit-project',{create:true});await window.__folder.saveTo(d);const r=await window.__folder.readProject(d);const c=r.doc?.clips?.find(c=>c.id===id);return {result:!!r,c}},id)
// readProject возвращает разобранный документ; сохранённые поля проверяем ещё и прямо в настоящем файле.
const stored=await ev(async id=>{const d=await(await navigator.storage.getDirectory()).getDirectoryHandle('enter-exit-project');for await(const [name]of d.entries())if(name.endsWith('.studiox')){const doc=JSON.parse(await(await(await d.getFileHandle(name)).getFile()).text());return doc.clips.find(c=>c.id===id)}},id)
ok(folder.result&&stored.enter.preset==='rotate'&&stored.exit.preset==='blur','настоящая папка проекта хранит обе анимации')
const persistHash=await ev(async()=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(6)).data))].join(','));await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>window.__editor&&window.__animations&&window.__frame);await page.waitForTimeout(700);await modules()
c=await clip(id)
ok(c.enter.preset==='rotate'&&c.exit.preset==='blur'&&c.enter.frames===12&&(await ev(async()=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(6)).data))].join(',')))===persistHash,'перезагрузка сохраняет края и длительность')
const revived=await ev(()=>{const s=window.__editor.getState(),c=s.clips[0],raw={...c};delete raw.enter;delete raw.exit;return window.__persist.reviveClip(raw,s.project)},id)
ok(revived.enter===null&&revived.exit===null,'старый документ получает пустые края')
await reset();await importFile(page,fixtures().video,0);id=await ev(()=>window.__editor.getState().selection.at(-1));await apply(id,'enter','rise',12);await apply(id,'exit','blur',12)
await ev(()=>window.__playback.seek(1))
await ev(async id=>window.__edit.freezeFrame(id,'copy'),id)
const still=await ev(()=>window.__editor.getState().clips.find(c=>c.kind==='image'))
ok(still&&still.enter===null&&still.exit===null,'настоящий стоп-кадр не наследует появления')
await ev(id=>window.__edit.removeClip(id),still.id)
const videoExport=await exportFrames([0,6,12,174,179]);ok(videoExport.diff===0&&videoExport.got===5,'настоящее видео со звуком: превью и экспорт краёв до байта')
await ev(id=>{window.__editor.getState().select(id);window.__playback.seek(0.2)},id);await page.locator('[data-animation=exit]').scrollIntoViewIfNeeded();await shot('v2-09-video-exit')
await page.setViewportSize({width:1024,height:900});await page.locator('[data-animation=enter]').scrollIntoViewIfNeeded();await shot('v2-09-narrow')
ok(errors.length===0,`ошибок консоли: ${errors.length}`)
await app.close();finish()
