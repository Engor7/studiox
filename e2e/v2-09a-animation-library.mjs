// 09a: библиотека, пространственные пути и независимый характер завершения в Chrome/Metal.
import path from 'node:path'
import { finish, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
const app=await open({viewport:{width:1512,height:1100}}),{page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg)
const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x)
const modules=()=>ev(async()=>{window.A={...await import('/src/lib/enterExit.ts'),...await import('/src/lib/behaviorActions.ts'),...await import('/src/lib/anim.ts')}})
await modules()
const reset=()=>ev(()=>{const S=window.__editor;window.__playback.pause();S.setState({clips:[],subjects:[],selection:[],keySelection:new Set(),rowView:{},graphOpen:false,animPreview:null,range:null,zoom:150});S.getState().setProject({width:640,height:360,fps:30,quality:1,background:'#000000',motionBlur:false,trailFrames:0});window.__playback.seek(0)})
const shape=(values={},partial={})=>ev(({values,partial})=>{const S=window.__editor,c=window.__project.newShapeClip(S.getState().project,0,{duration:3,...partial},{size:[180,110,0],radius:0,position:[320,180,0],fill:[0.2,0.7,1,1],...values});S.getState().addClip(c);return c.id},{values,partial})
const clip=id=>ev(id=>window.__editor.getState().clips.find(c=>c.id===id),id)
const patch=(id,p)=>ev(({id,p})=>window.__editor.getState().updateClip(id,p),{id,p})
const apply=(id,edge,preset,frames=30)=>ev(({id,edge,preset,frames})=>window.__animations.applyAnimation(id,edge,preset,frames),{id,edge,preset,frames})
const doc=()=>ev(()=>JSON.stringify(window.__editor.getState().clips))
const hash=f=>ev(async f=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(f)).data))].join(','),f)
const stageHash=()=>ev(()=>new Promise((resolve,reject)=>{const c=window.__comp,timer=setTimeout(()=>{delete c.render;reject(Error('нет перерисовки'))},4000);c.render=function(sc){const r=Object.getPrototypeOf(c).render.call(this,sc);delete c.render;clearTimeout(timer);const gl=this.gl,d=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();crypto.subtle.digest('SHA-256',d).then(h=>resolve([...new Uint8Array(h)].join(',')));return r};window.__editor.setState(s=>({showGuides:!s.showGuides}));window.__editor.setState(s=>({showGuides:!s.showGuides}))}))
const exportFrames=frames=>ev(async frames=>{const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,got=new Map(),s=window.__editor.getState(),fps=s.project.fps;proto.render=function(sc){const r=orig.call(this,sc),f=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(f)){const gl=this.gl,d=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();got.set(f,d)}return r};try{await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise}finally{proto.render=orig}let diff=0;for(const f of frames){const a=got.get(f),b=(await window.__frame.framePixels(f)).data;if(!a)return{got:got.size,diff:-1};for(let i=0;i<a.length;i++)if(a[i]!==b[i])diff++}return{got:got.size,diff}},frames)

section('82 набора, позы и пространственные пути')
await reset();let id=await shape()
const presets=await ev(()=>window.A.ANIM_PRESETS)
ok(presets.length===82&&new Set(presets.map(p=>p.id)).size===82&&presets.filter(p=>p.group==='3d').length===31&&presets.filter(p=>p.group==='jelly').length===27,'82 уникальных пресета: 31 в разделе 3D, 27 пластичных')
const endpoints=await ev(()=>{const A=window.A,bad=[],signatures=new Set();for(const p of A.ANIM_PRESETS){const a=A.makeAnim(p.id),first=A.animPose(a,0),last=A.animPose(a,1);for(const k of Object.keys(A.ANIM_NEUTRAL))if(Math.abs(first[k]-(a.from[k]??A.ANIM_NEUTRAL[k]))>1e-9||Math.abs(last[k]-A.ANIM_NEUTRAL[k])>1e-9)bad.push(`${p.id}:${k}`);const series=[];for(let i=0;i<=100;i++){const v=A.animPose(a,A.animProgress(a,i/100));if(Object.values(v).some(n=>!Number.isFinite(n)))bad.push(p.id);if(i%10===0)series.push(Object.values(v).map(n=>Math.round(n*1e6)))}signatures.add(JSON.stringify(series))}return{bad,unique:signatures.size}})
ok(endpoints.bad.length===0&&endpoints.unique===82,`все траектории конечны, различаются, начинают заданной позой и заканчивают нейтральной: ${JSON.stringify(endpoints)}`)
const pathCheck=await ev(()=>{const A=window.A,a=A.makeAnim('wave'),p=A.animPose(a,0.45),h=1e-5,l=A.animPose(a,0.45-h),r=A.animPose(a,0.45+h);return{p,dx:(r.x-l.x)/(2*h),dy:(r.y-l.y)/(2*h)}})
// Центральная разность у стыка двух кубик: погрешность O(h), <1e-4 при данных позах и h=1e-5.
ok(Math.abs(pathCheck.p.x+0.12)<1e-9&&Math.abs(pathCheck.p.y+0.06)<1e-9&&Math.abs(pathCheck.dx-0.28)<1e-4&&Math.abs(pathCheck.dy+0.205/0.75)<1e-4,'путь проходит заданную позу и сохраняет касательную без остановки')
const mirror=await ev(id=>{const A=window.A,S=window.__editor,s=S.getState(),c=s.clips.find(c=>c.id===id);let bad=0;for(const p of A.ANIM_PRESETS){const a=A.makeAnim(p.id,30);for(const f of [0,0.25,3.5,9,17,29.75,30]){const x=A.animAt({...c,enter:a,exit:null},f/30,30),y=A.animAt({...c,enter:null,exit:a},(89-f)/30,30);for(const k of Object.keys(x))if(Math.abs(x[k]-y[k])>1e-8)bad++}}return bad},id)
ok(mirror===0,'все 82 исчезновения в точности обращают появление, включая доли кадра')
const boundary=await ev(async id=>{const A=window.A,S=window.__editor,c=S.getState().clips.find(c=>c.id===id),base=(await window.__frame.framePixels(30)).data.slice(),bad=[];for(const p of A.ANIM_PRESETS){S.setState({clips:[{...c,enter:A.makeAnim(p.id,30),exit:null}]});for(const f of [30,31]){const b=(await window.__frame.framePixels(f)).data;if(b.some((v,i)=>v!==base[i]))bad.push(`${p.id}:${f}`)}const start=(await window.__frame.framePixels(0)).data;if(start.some((v,i)=>i%4!==3&&v!==0))bad.push(`${p.id}:start`)}return bad},id)
ok(boundary.length===0,`82 пресета: первый кадр невидим, граница и следующий кадр равны исходнику до байта: ${JSON.stringify(boundary)}`)
// Отдельный кадр на позу: 42×2 синхронные записи в одном evaluate превышают предел React даже на исходной версии.
const baked=await ev(async id=>{const A=window.A,S=window.__editor,c=S.getState().clips.find(c=>c.id===id),bad=[];for(const p of A.ANIM_PRESETS){await new Promise(requestAnimationFrame);const animated={...c,enter:A.makeAnim(p.id,30),exit:null};S.setState({clips:[animated]});const actual=(await window.__frame.framePixels(9)).data.slice(),v=A.animAt(animated,9/30+1e-6,30),props={...c.props,position:{v:[320+v.x*640,180+v.y*360,v.z*360],keys:[]},rotation:{v:[v.rotateX,v.rotateY,v.rotate],keys:[]},scale:{v:[v.scale*v.scaleX,v.scale*v.scaleY,1],keys:[]},opacity:{v:v.opacity,keys:[]}};S.setState({clips:[{...c,enter:null,exit:null,props}]});if(v.squash||v.sway||v.twist||v.liquid>0){const fx=window.__effects.addEffect(id,'jelly');for(const [k,x] of Object.entries({anchor:1,inertia:0,squash:v.squash,sway:v.sway,twist:v.twist,liquid:v.liquid,flow:0.6}))window.__keys.writeProp(id,`fx:jelly:${fx}.${k}`,x)}if(v.blur>0){const fx=window.__effects.addEffect(id,'gaussBlur');window.__keys.writeProp(id,`fx:gaussBlur:${fx}.amount`,v.blur)}const expected=(await window.__frame.framePixels(9)).data;if(expected.some((v,i)=>v!==actual[i]))bad.push(p.id)}return bad},id)
ok(baked.length===0,`все 82 средних кадра равны независимому статическому трансформу, явному «Желе» и Гауссу до байта: ${JSON.stringify(baked)}`)


section('Перелёт, пружина и отскок — разные формулы')
const finishMath=await ev(()=>{const A=window.A,a=A.makeAnim('slide',30);a.ease={kind:'linear'};const p=(kind,amount,count,t)=>A.animProgress({...a,finish:{kind,amount,count}},t),over=[p('overshoot',0.2,1,0),p('overshoot',0.2,1,0.68),p('overshoot',0.2,1,1),p('overshoot',0.3,1,0.68)];const ratio=0.55,total=1+ratio+ratio**2,mins=[];let start=0;for(let i=0;i<3;i++){const span=ratio**i/total;mins.push(p('bounce',0.22,3,0.48+0.52*(start+span/2)));start+=span}const range=Array.from({length:2001},(_,i)=>p('bounce',0.7,5,i/2000)),spring=Array.from({length:2001},(_,i)=>p('spring',0.2,3,0.42+0.58*i/2000)-1);let crosses=0,lastSign=0;for(const v of spring){const sign=Math.sign(v);if(!sign)continue;if(lastSign&&sign!==lastSign)crosses++;lastSign=sign}const strange={...a,ease:{kind:'bezier',x1:0.2,y1:2,x2:0.6,y2:1.5},finish:{kind:'bounce',amount:0.3,count:3}};return{over,mins,range:[Math.min(...range),Math.max(...range)],crosses,springEnd:p('spring',0.2,3,1),custom:Array.from({length:501},(_,i)=>A.animProgress(strange,i/500)).every(v=>v>=0&&v<=1)}})
ok(finishMath.over.every((v,i)=>Math.abs(v-[0,1.2,1,1.3][i])<1e-12),'Overshoot: точный перелёт 20%/30%, начало 0, цель 1')
ok(finishMath.mins.every((v,i)=>Math.abs(v-(1-0.22*0.45**i))<1e-10)&&finishMath.range[0]>=0&&finishMath.range[1]<=1&&finishMath.custom,`Bounce: три заданных высоты, без пересечения цели даже со своей кривой: ${finishMath.mins}`)
ok(finishMath.crosses===6&&finishMath.springEnd===1,'Spring: три полных колебания, шесть пересечений и точное успокоение')
const visual=await ev(id=>{const A=window.A,S=window.__editor,c=S.getState().clips.find(c=>c.id===id),a=A.makeAnim('whip',30);let bad=0;for(const f of [1,5,10,20,28]){const b=A.animAt({...c,enter:{...a,finish:undefined},exit:null},f/30,30);for(const kind of ['overshoot','spring','bounce']){const v=A.animAt({...c,enter:{...a,finish:{kind,amount:0.4,count:4}},exit:null},f/30,30);if(v.opacity!==b.opacity||v.blur!==b.blur)bad++}}return bad},id)
ok(visual===0,'характер завершения не заставляет прозрачность и размытие пульсировать')
const zero=await ev(async id=>{const A=window.A,S=window.__editor,c=S.getState().clips.find(c=>c.id===id),a=A.makeAnim('wave',30);S.setState({clips:[{...c,enter:a,exit:null}]});const base=(await window.__frame.framePixels(19)).data.slice();for(const kind of ['overshoot','spring','bounce']){S.setState({clips:[{...c,enter:{...a,finish:{kind,amount:0,count:5}},exit:null}]});const b=(await window.__frame.framePixels(19)).data;if(b.some((v,i)=>v!==base[i]))return false}return true},id)
ok(zero,'сила завершения 0 у всех трёх видов нейтральна до байта')

section('Глубина, оси и обратная запись 3D-инструмента')
await reset();id=await shape({position:[300,170,40],rotation:[10,20,30],scale:[0.8,1.2,1]})
await apply(id,'enter','card-left',30)
const card=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id);return window.__transform.evalTransform(c,0.5,30,s.project)},id)
ok(Math.abs(card.position[0]-288)<1e-9&&Math.abs(card.position[2]-44.5)<1e-9&&Math.abs(card.rotY-7.5)<1e-9&&card.rotX===10&&card.rotZ===30&&card.opacity===0.875,'карточка: X −12 px, Z +4,5 px, Y −12,5° поверх базового трансформа')
await apply(id,'enter','squash',30)
const squash=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id);c.enter={...c.enter,finish:undefined};return window.__transform.evalTransform(c,0.5,30,s.project)},id)
ok(Math.abs(squash.scale[0]-0.86)<1e-9&&Math.abs(squash.scale[1]-1.0875)<1e-9,'независимые ширина и высота умножают пользовательский масштаб')
await apply(id,'enter','spiral-3d',30)
const props=JSON.stringify((await clip(id)).props)
await ev(id=>window.A.addBehavior(id,'rotation','spin'),id)
const rotation=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id),base=window.A.vecAt(c,'rotation',0.5,30),v=window.A.animAt(c,0.5,30),tf=window.__transform.evalTransform(c,0.5,30,s.project);return[tf.rotX-base[0]-v.rotateX,tf.rotY-base[1]-v.rotateY,tf.rotZ-base[2]-v.rotate]},id)
ok(rotation.every(v=>Math.abs(v)<1e-9)&&JSON.stringify((await clip(id)).props)!==props,'добавки X/Y/Z складываются с поведением без перезаписи базовых свойств')
await reset();id=await shape({position:[320,180,25],rotation:[12,20,17]},{tool3d:true});await apply(id,'enter','angle',30)
await ev(id=>{window.__editor.getState().select(id);window.__playback.seek(12/30)},id)
await page.locator('[data-gizmo-root]').waitFor();await shot('v2-09a-gizmo')
const beforeGizmo=(await clip(id)).props
const grab=name=>ev(name=>{const g=document.querySelector(`[data-gizmo="${name}"]`),b=g.ownerSVGElement.getBoundingClientRect(),hit=(x,y)=>document.elementFromPoint(x,y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo')===name,p=g.querySelector(name.startsWith('rotate')?'[data-ring]':'path').getAttribute('d').match(/-?[\d.]+/g).map(Number),pts=name.startsWith('rotate')?Array.from({length:72},(_,i)=>[p[i*2],p[i*2+1]]):[0.6,0.9,0.4].map(f=>[p[0]+(p[2]-p[0])*f,p[1]+(p[3]-p[1])*f]);for(const[x0,y0]of pts){const x=b.left+x0,y=b.top+y0;if([[0,0],[0.5,0],[-0.5,0],[0,0.5],[0,-0.5]].every(([dx,dy])=>hit(x+dx,y+dy)))return{x,y}}throw Error(`нет захвата ${name}`)},name)
for(const name of ['move:0','move:1','rotate:0','rotate:1','rotate:2']){const g=await grab(name);await page.mouse.move(g.x,g.y);await page.mouse.down();await page.mouse.move(g.x,g.y);await page.mouse.up()}
const afterGizmo=(await clip(id)).props
// 1e-7 единицы — погрешность обратной матрицы и угла для нулевого жеста.
ok(['position','rotation'].every(k=>afterGizmo[k].v.every((v,i)=>Math.abs(v-beforeGizmo[k].v[i])<1e-7)),'нулевой жест всех осей 3D не записывает в базу глубину и повороты появления')

section('Библиотека и явные настройки настоящей мышью')
await reset();id=await shape()
await page.locator('[data-side-tab="anim"]').click()
await page.locator('[data-animation=enter]').scrollIntoViewIfNeeded();await shot('v2-09a-six')
ok(await page.locator('[data-animation=enter] [data-anim-preset]').count()===6,'в карточке остаются ровно шесть быстрых пресетов')
await ev(()=>window.__history.resetHistory());const beforeDoc=await doc(),beforeStage=await stageHash(),time=await ev(()=>window.__editor.getState().time)
await page.locator('[data-animation=enter] [data-anim-library-open]').click()
ok(await page.locator('[data-anim-library] [data-anim-preset]').count()===82,'кнопка раскрывает всю библиотеку из 82 вариантов')
await page.locator('[data-anim-category="3d"]').click()
ok(await page.locator('[data-anim-library] [data-anim-preset]').count()===31,'фильтр 3D показывает все 31 объёмный вариант')
await page.locator('[data-anim-library] [data-anim-preset=orbit]').hover();await page.waitForTimeout(300)
const hover=await ev(()=>({p:window.__editor.getState().animPreview,time:window.__editor.getState().time,undo:window.__editor.getState().canUndo}))
ok(hover.p?.animation.preset==='orbit'&&hover.time===time&&!hover.undo&&await doc()===beforeDoc&&(await stageHash())!==beforeStage&&!(await page.locator('[data-stage-editing-overlays]').isVisible()),'просмотр настоящего 3D на холсте, без времени/истории/документа; ручки скрыты')
await page.keyboard.press('Escape');await page.waitForTimeout(120)
ok(await page.locator('[data-anim-library]').count()===0&&await ev(id=>window.__editor.getState().selection.at(-1)===id&&window.__editor.getState().animPreview===null,id)&&(await stageHash())===beforeStage&&await page.locator('[data-stage-editing-overlays]').isVisible(),'Escape закрывает окно, возвращает холст и ручки, выделение остаётся')
await page.locator('[data-animation=enter] [data-anim-library-open]').click();await page.locator('[data-anim-search]').fill('спираль')
ok(await page.locator('[data-anim-library] [data-anim-preset]').count()===1&&await page.locator('[data-anim-library] [data-anim-preset=spiral-3d]').count()===1,'поиск по русскому имени находит Спираль 3D')
await page.locator('[data-anim-library] [data-anim-preset=spiral-3d]').click();await page.mouse.move(600,80)
const chosen=await clip(id)
await ev(()=>window.__history.undo())
ok(chosen.enter.preset==='spiral-3d'&&chosen.enter.via.length===2&&await doc()===beforeDoc,'выбор сохраняет весь путь; один ⌘Z возвращает документ')
await page.locator('[data-animation=enter] [data-anim-library-open]').click();await page.locator('[data-anim-search]').fill('нет такого движения')
ok(await page.locator('[data-anim-library] [data-anim-preset]').count()===0&&await page.getByText('По этому запросу ничего не найдено').isVisible(),'пустой поиск понятен и не меняет проект')
await page.mouse.click(100,20)
ok(await page.locator('[data-anim-library]').count()===0&&await doc()===beforeDoc,'клик снаружи закрывает библиотеку')
await apply(id,'enter','slide',30);await page.locator('[data-animation=enter] [data-anim-finish]').getByRole('button',{name:'Перелёт',exact:true}).click()
const amount=page.locator('[data-animation=enter] [data-anim-finish-amount]');await amount.locator('[data-numfield]').click();await amount.locator('input').fill('25');await amount.locator('input').press('Enter')
ok((await clip(id)).enter.finish.kind==='overshoot'&&(await clip(id)).enter.finish.amount===0.25,'Overshoot выбирается явно и принимает силу 25% настоящим полем')
await page.locator('[data-animation=enter] [data-anim-finish]').getByRole('button',{name:'Отскок',exact:true}).click()
const count=page.locator('[data-animation=enter] [data-anim-finish-count]');await count.locator('[data-numfield]').click();await count.locator('input').fill('4');await count.locator('input').press('Enter')
await page.locator('[data-animation=enter] [data-subgroup="Кривая плавности"] > button').click()
const options=await page.locator('[data-animation=enter] [data-anim-ease] option').allTextContents()
ok((await clip(id)).enter.finish.kind==='bounce'&&(await clip(id)).enter.finish.count===4&&!options.some(s=>/Back|Elastic|Bounce/.test(s)),'Bounce имеет своё число отскоков; в плавности нет смешанного списка Back/Elastic/Bounce')
await shot('v2-09a-bounce-controls');await page.locator('[data-animation=enter] [data-anim-finish]').getByRole('button',{name:'Пружина',exact:true}).click();await shot('v2-09a-spring-controls')
await page.setViewportSize({width:1024,height:900});await page.locator('[data-animation=enter] [data-anim-library-open]').click();await page.locator('[data-anim-category="3d"]').click();await shot('v2-09a-library-narrow')
await page.locator('[data-anim-library-grid]').hover();await page.mouse.wheel(0,900);await page.waitForTimeout(100);await shot('v2-09a-library-narrow-scrolled')
ok(await page.locator('[data-anim-library-grid]').evaluate(el=>el.scrollTop>0&&el.scrollWidth<=el.clientWidth)&&await page.locator('[data-anim-library]').evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight}),'в 1024 px библиотека помещается, вертикально прокручивается без горизонтального обрезания')
await page.keyboard.press('Escape');await page.setViewportSize({width:1512,height:1100})

section('Разрез, копия, частота, настоящая папка и перезагрузка')
await reset();id=await shape();await apply(id,'enter','spiral-3d',30);await apply(id,'exit','stretch',24)
const original=await clip(id),r=await ev(id=>window.__cuts.splitClip(id,1.5),id)
await ev(({id,r})=>window.__cuts.joinPair(id,r),{id,r});await ev(id=>window.__edit.duplicateClip(id),id)
const copied=await ev(()=>window.__editor.getState().clips.at(-1))
ok(JSON.stringify((await clip(id)).enter)===JSON.stringify(original.enter)&&JSON.stringify((await clip(id)).exit)===JSON.stringify(original.exit)&&JSON.stringify(copied.enter)===JSON.stringify(original.enter),'разрез/склейка и копия сохраняют весь путь и характер')
await ev(()=>window.__editor.getState().setFps(60));const retimed=await clip(id)
ok(retimed.enter.frames===60&&retimed.exit.frames===48&&JSON.stringify(retimed.enter.via)===JSON.stringify(original.enter.via)&&JSON.stringify(retimed.exit.finish)===JSON.stringify(original.exit.finish),'fps меняет только длительность в кадрах: нормированный путь и характер сохраняются')
await ev(()=>window.__editor.getState().setFps(30));await ev(id=>{const S=window.__editor;S.setState({clips:S.getState().clips.filter(c=>c.id===id),selection:[id]})},id)
const folder=await ev(async id=>{const d=await(await navigator.storage.getDirectory()).getDirectoryHandle('animation-library-project',{create:true});await window.__folder.saveTo(d);const {doc}=await window.__folder.readProject(d);const c=doc.clips.find(c=>c.id===id);return {saved:c.enter,source:window.__editor.getState().clips.find(c=>c.id===id).enter,finish:c.exit.finish}},id)
ok(canonical(folder.saved)===canonical(folder.source)&&folder.finish.kind==='spring','настоящая папка OPFS сохраняет глубину, оси, позы и характер завершения')
const stored=canonical((await clip(id)).enter),storedHash=await hash(12)
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>window.__editor&&window.__animations&&window.__frame);await page.waitForTimeout(600);await modules()
const reopenedHash=await hash(12)
ok(canonical((await clip(id)).enter)===stored&&reopenedHash===storedHash,'после перезагрузки вся анимация и кадр совпадают до байта')
const damaged=await ev(id=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id),a=structuredClone(c.enter);a.via=[{at:0.4,pose:{x:1}},{at:0.4,pose:{x:2}},{at:Infinity,pose:{rotateX:NaN}},{at:-1,pose:{}},{at:0.8,pose:{z:0.2}}];a.finish={kind:'bounce',amount:Infinity,count:200};const v=window.__persist.reviveClip({...c,enter:a},s.project).enter;return{times:v.via.map(v=>v.at),count:v.finish.count,amount:v.finish.amount}},id)
ok(damaged.times.join()==='0.4,0.8'&&damaged.count===5&&Number.isFinite(damaged.amount),'повреждённые позы и числа не создают деления на ноль или NaN')

section('Фото, видео, текст, 3D, группа, смаз и настоящий экспорт')
await reset();await importFile(page,fixtures().video,0);const vid=await ev(()=>window.__editor.getState().selection.at(-1));await patch(vid,{start:0,duration:2,srcIn:0});await apply(vid,'enter','orbit',18);await apply(vid,'exit','card-right',18)
await importFile(page,path.join(path.dirname(fixtures().image),'photo.jpg'),0);const image=await ev(()=>window.__editor.getState().selection.at(-1));await patch(image,{start:0,duration:2});await apply(image,'enter','leaf',18);await apply(image,'exit','dive',18)
await ev(()=>{const S=window.__editor;S.getState().addText({text:'ПРИВЕТ 3D',start:0,duration:2},{fontSize:42,position:[320,280,0],scale:[0.8,0.8,1]})});const text=await ev(()=>window.__editor.getState().selection.at(-1));await apply(text,'enter','flip-back',18);await apply(text,'exit','tunnel',18)
const s=await shape({position:[440,180,0],size:[100,70,0]},{duration:2,motionBlur:true});await apply(s,'enter','zigzag',18);await apply(s,'exit','whip',18)
await ev(({image,s})=>{const S=window.__editor;S.setState({selection:[image,s]});window.__groups.groupSelection();const id=S.getState().selection.at(-1);window.__animations.applyAnimation(id,'enter','from-depth',12);S.getState().setProject({motionBlur:true,shutterAngle:360,trailFrames:2,trailGain:1})},{image,s})
const ex=await exportFrames([0,3,9,18,30,45,54,59]);ok(ex.got===8&&ex.diff===0,`смешанная сцена: восемь кадров настоящего экспорта равны превью до байта ${JSON.stringify(ex)}`)
await ev(()=>window.__editor.setState({selection:[]}));await shot('v2-09a-mixed')

section('Визуальные серии 42 пресетов на настоящем фото')
await reset();await importFile(page,path.join(path.dirname(fixtures().image),'photo.jpg'),0);id=await ev(()=>window.__editor.getState().selection.at(-1));await patch(id,{duration:2})
for(const p of presets){await apply(id,'enter',p.id,30);for(const f of [3,9,18,30])await hookPng(page,f,path.join(OUT,`v2-09a-photo-${p.id}-${f}.png`))}
await reset();const plate=await shape({size:[250,150,0],fill:[0.5,0.3,0.95,1]},{duration:2})
await ev(()=>window.__editor.getState().addText({text:'STUDIO X',start:0,duration:2},{fontSize:32,position:[320,180,0]}))
const title=await ev(()=>window.__editor.getState().selection.at(-1))
await ev(({plate,title})=>{window.__editor.setState({selection:[plate,title]});window.__groups.groupSelection()},{plate,title})
id=await ev(()=>window.__editor.getState().selection.at(-1))
const coplanar=await ev(async({id,plate})=>{
 const S=window.__editor,saved=S.getState().clips,g=saved.find(c=>c.id===id),pos=g.props.position.v,counts=[];let bad=0
 for(const x of [37.73,-37.73,63,-63]){
  const changed=saved.map(c=>c.id===id?{...c,enter:null,exit:null,props:{...c.props,position:{v:[pos[0],pos[1]-18.522,pos[2]+12.348],keys:[]},rotation:{v:[x,0,0],keys:[]},opacity:{v:0.657,keys:[]}}}:c)
  S.setState({clips:changed.map(c=>c.id===plate?{...c,hidden:true}:c)})
  const ref=(await window.__frame.framePixels(9)).data.slice();let peak=0
  for(let i=0;i<ref.length;i+=4)peak=Math.max(peak,ref[i])
  S.setState({clips:changed});const actual=(await window.__frame.framePixels(9)).data;let cores=0
  // Полностью белые внутренности букв должны закрывать подложку точно как текст на пустом фоне.
  for(let i=0;i<ref.length;i+=4)if(peak>40&&ref[i]===peak&&ref[i+1]===peak&&ref[i+2]===peak){cores++;for(let k=0;k<3;k++)if(actual[i+k]!==ref[i+k])bad++}
  counts.push(cores)
 }
 S.setState({clips:saved});return{counts,bad}
},{id,plate})
ok(coplanar.counts.every(n=>n>0)&&coplanar.bad===0,`совпавшие наклонённые плоскости: все внутренние пиксели букв равны независимому тексту до байта ${JSON.stringify(coplanar)}`)
for(const p of presets){await apply(id,'enter',p.id,30);await hookPng(page,9,path.join(OUT,`v2-09a-type-${p.id}.png`))}
await apply(id,'enter','spiral-3d',30);await ev(()=>window.__playback.seek(0));await ev(()=>window.__playback.play())
// Первый Play асинхронно готовит AudioWorklet (START_WAIT=700 мс в playback.ts).
// Скорость воспроизведения меряем после старта часов, отдельно от этой подготовки.
await page.waitForFunction(()=>window.__editor.getState().playing&&window.__editor.getState().time>0,null,{timeout:1500})
const playStart=await ev(()=>window.__editor.getState().time)
await page.waitForTimeout(400)
const played=await ev(t=>({playing:window.__editor.getState().playing,advance:window.__editor.getState().time-t}),playStart)
ok(played.playing&&played.advance>0.2,`Chrome воспроизводит новую пространственную анимацию: ${played.advance.toFixed(3)} с за 400 мс после старта`)
await ev(()=>window.__playback.pause())

if(process.env.ANIMATION_BEFORE_URL){
 section('Прежние кадры с fed443e')
 const setup=async pg=>{await pg.evaluate(()=>{const S=window.__editor;S.setState({clips:[],subjects:[],selection:[]});S.getState().setProject({width:640,height:360,fps:30,quality:1,background:'#111a22',motionBlur:true,shutterAngle:360,trailFrames:2,trailGain:1});const froms=[{opacity:0,x:0,y:0,scale:1,rotate:0,blur:0},{opacity:0,x:0,y:0.06,scale:1,rotate:0,blur:0},{opacity:0,x:-0.25,y:0,scale:1,rotate:0,blur:0},{opacity:0,x:0,y:0,scale:0.55,rotate:0,blur:0},{opacity:0,x:0,y:0,scale:1,rotate:0,blur:30},{opacity:0,x:0,y:0,scale:0.8,rotate:-45,blur:0}];const clips=froms.map((from,i)=>window.__project.newShapeClip(S.getState().project,0,{id:`old-${i}`,track:`old-track-${i}`,duration:2,motionBlur:true,enter:{preset:['fade','rise','slide','spring','blur','rotate'][i],frames:15,ease:{kind:'fn',fn:i===3?'outBack':'outCubic'},from},exit:{preset:'fade',frames:15,ease:{kind:'fn',fn:i===0?'inOutElastic':i===1?'outBounce':'inOutSine'},from:{opacity:0.1,x:0.1,y:0.02,scale:0.8,rotate:15,blur:4}}},{size:[75,110,0],position:[70+i*100,180,0],rotation:[i*3,i*5,i*7],fill:[0.1+i*0.13,0.6,0.9-i*0.1,0.8],opacity:0.8}));S.setState({clips})});return pg.evaluate(async()=>{const out=[];for(const f of [0,3,7,15,30,46,52,59])out.push([...new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(f)).data))].join(','));return out})}
 const before=await open({url:process.env.ANIMATION_BEFORE_URL}),old=await setup(before.page);await before.close();const current=await setup(page)
 ok(JSON.stringify(old)===JSON.stringify(current),'восемь прежних кадров с появлением, Back/Elastic/Bounce, 3D, смазом и размытием равны fed443e до байта')
}
ok(errors.length===0,`ошибок консоли: ${errors.length}`)
await app.close();finish()
