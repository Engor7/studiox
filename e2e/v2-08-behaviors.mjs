// Этап 08: поведения через настоящий Chrome/Metal, формулы, интерфейс, перемотка и экспорт.
import path from 'node:path'
import { finish, ok, open, section, fixtures, importFile } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
await ev(async () => {
  window.B = { ...await import('/src/lib/anim.ts'), ...await import('/src/lib/behaviors.ts'), ...await import('/src/lib/behaviorActions.ts'),
    ...await import('/src/lib/behaviorDefs.ts'), ...await import('/src/lib/fxClock.ts'), ...await import('/src/lib/volume.ts'), ...await import('/src/lib/cuts.ts') }
})
const reset = async () => ev(() => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
  window.__playback.seek(0)
})
const shape = async (values = {}) => ev((values) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4 }, { size: [160, 90, 0], position: [320,180,0], radius: 0, fill: [0.2,0.7,1,1], ...values })
  S.getState().addClip(c)
  return c.id
}, values)
const add = (id, path, type, random = false) => ev(({id,path,type,random}) => window.B.addBehavior(id,path,type,random),{id,path,type,random})
const set = (id, path, v, keys = []) => ev(({id,path,v,keys}) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id), p = c.props[path]
  S.getState().updateClip(id,{props:{...c.props,[path]:{...p,v,keys:keys.map(([f,v],i)=>({id:`test-${path}-${i}`,f,v,ease:{kind:'linear'}}))}}})
},{id,path,v,keys})
const param = (id,type,b,key,v,keys=[]) => set(id,`bh:${type}:${b}.${key}`,v,keys)
const val = (id,path,frame) => ev(({id,path,frame}) => window.B.valueAt(window.__editor.getState().clips.find(c=>c.id===id),path,frame/30,30),{id,path,frame})
const close = (a,b,e=1e-8) => typeof a === 'number' ? Math.abs(a-b)<=e : a.every((v,i)=>Math.abs(v-b[i])<=e)
const snap = (name,frame) => ev(async ({name,frame}) => { window.snaps??={}; window.snaps[name]=(await window.__frame.framePixels(frame)).data },{name,frame})
const same = (a,b) => ev(({a,b}) => window.snaps[a].every((v,i)=>v===window.snaps[b][i]),{a,b})

const exportFrames=frames=>ev(async(frames)=>{
 const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,got=new Map(),s=window.__editor.getState(),fps=s.project.fps
 proto.render=function(sc){const r=orig.call(this,sc),f=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(f)){const gl=this.gl,d=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();got.set(f,d)}return r}
 try{await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise}finally{proto.render=orig}
 let diff=0;for(const f of frames){const a=got.get(f),b=(await window.__frame.framePixels(f)).data;if(!a)return {got:got.size,diff:-1};for(let i=0;i<a.length;i++)if(a[i]!==b[i])diff++}return {got:got.size,diff}
},frames)

section('Формулы и дробные кадры')
await reset()
let id = await shape()
let b = await add(id,'rotation','spin')
ok(close(await val(id,'rotation',45.5),[0,0,136.5]),'вращение 0,25 об/с: кадр 45,5 = 136,5°')
await param(id,'spin',b,'speed',0,[[0,0],[30,1]])
ok(close(await val(id,'rotation',30),[0,0,180]) && close(await val(id,'rotation',60),[0,0,540]),'скорость с ключами интегрируется: 180° и 540°')
await reset(); id = await shape()
b = await add(id,'opacity','pulse')
await param(id,'pulse',b,'amount',0.5)
await set(id,'opacity',0.6)
ok(close(await val(id,'opacity',7.5),0.9) && close(await val(id,'opacity',22.5),0.3),'пульс процентов умножает базу: 90% и 30%')
await ev(({id,b})=>window.B.changeBehavior(id,'opacity',b,{mode:'triangle'}),{id,b})
ok(close(await val(id,'opacity',0),0.3) && close(await val(id,'opacity',15),0.9),'треугольник на точных границах')
await ev(({id,b})=>window.B.changeBehavior(id,'opacity',b,{mode:'square'}),{id,b})
ok(close(await val(id,'opacity',14.99),0.9) && close(await val(id,'opacity',15),0.3),'меандр переключается ровно на половине периода')
await reset(); id = await shape()
b = await add(id,'opacity','flicker')
// Рисунок с seed1 воспроизводим: у нового объекта seed зависит от его id/времени создания.
// Проверяем полный диапазон этого рисунка, не требуем экстремумов от любой случайной выборки.
await ev(({id,b})=>window.B.changeBehavior(id,'opacity',b,{seed:1}),{id,b})
let values = await ev(({id})=>Array.from({length:1200},(_,f)=>window.B.numAt(window.__editor.getState().clips.find(c=>c.id===id),'opacity',f/300,30)),{id})
ok(values.every(v=>v>=0&&v<=1) && Math.min(...values)<0.4 && Math.max(...values)>0.95,'лампочка: провалы, вспышки и границы 0…100%')
await reset(); id = await shape()
await set(id,'radius',10,[[0,10],[30,40]])
b = await add(id,'radius','loop')
await set(id,'position',[100,180,0],[[0,[100,180,0]],[30,[400,180,0]]])
await add(id,'position','loop')
const loopExposure=await ev(id=>{const s=window.__editor.getState();return window.__mb.exposure(s.clips,s.clips.find(c=>c.id===id),{...s.project,shutterAngle:360,trailFrames:0},1)},id)
let loop = await Promise.all([0,15,30,30.001,60,75].map(f=>val(id,'radius',f)))
ok(close(loop,[10,25,10,10.001,10,25])&&close(loopExposure.from,1),`повтор на границах: ${loop}`)
await ev(({id,b})=>window.B.changeBehavior(id,'radius',b,{mode:'pingpong'}),{id,b})
ok(close(await val(id,'radius',45),25)&&close(await val(id,'radius',60),10)&&close(await val(id,'radius',90),40),'туда-обратно: 25, 10, 40')
await ev(({id,b})=>window.B.changeBehavior(id,'radius',b,{mode:'offset'}),{id,b})
ok(close(await val(id,'radius',45),55)&&close(await val(id,'radius',60),70),'накопление без скачка: 55 и 70')
await ev(({id,b})=>window.B.changeBehavior(id,'radius',b,{mode:'repeat'}),{id,b})
await param(id,'loop',b,'pause',0.5)
ok(close(await val(id,'radius',40),40)&&close(await val(id,'radius',45),10),'пауза держит последний ключ, следующий цикл начинается точно')
await param(id,'loop',b,'random',1)
await ev(({id,b})=>window.B.changeBehavior(id,'radius',b,{seed:1}),{id,b})
const r1 = await val(id,'radius',99.5)
await val(id,'radius',12)
ok(close(r1,await val(id,'radius',99.5))&&close(await val(id,'radius',35.75),40)&&close(await val(id,'radius',35.77),10.01082579789683),'зерно 1: пауза до 35,759174202 кадра, точный новый цикл и одинаковая перемотка')
await param(id,'loop',b,'random',0)
await param(id,'loop',b,'pause',0)
await add(id,'radius','spin')
ok(close(await val(id,'radius',75),27.5),'несколько поведений применяются по порядку: повтор + рост')

section('Детерминизм, ключи, разрез и частота кадров')
await reset(); id = await shape()
b = await add(id,'position','wiggle')
await param(id,'wiggle',b,'amount',40,[[0,0],[60,40]])
const positions = await Promise.all([0,15,60,61,60].map(f=>val(id,'position',f)))
ok(close(positions[0],[320,180,0]) && close(positions[2],positions[4]) && positions[2].every((v,i)=>Math.abs(v-[320,180,0][i])<=40) && Math.abs(positions[2][0]-320)!==Math.abs(positions[2][1]-180),'хаос: размах с ключами, предел 40 px, оси независимы, перемотка точна')
const continuity = await Promise.all([30.01,30.02].map(f=>val(id,'position',f)))
ok(Math.hypot(...continuity[0].map((v,i)=>v-continuity[1][i]))<0.1,'плавный хаос на дробных кадрах: за 0,01 кадра меньше 0,1 px')
const kept = await ev(({id})=>{
  const B=window.B,S=window.__editor,c=S.getState().clips.find(c=>c.id===id)
  const a=B.toggleStopwatch(c,'position',0,30),z=B.toggleStopwatch(a,'position',0,30)
  const k=B.toggleKeyAt(a,'position',0,30),r=B.removeKeys(a,new Set(a.props.position.keys.map(k=>k.id)),0,30)
  return [a,z,k,r].every(c=>c.props.position.behaviors[0].id===window.__editor.getState().clips.find(c=>c.id===id).props.position.behaviors[0].id && c.props.position.behaviors.length===1)
},{id})
ok(kept,'секундомер, ◆ и удаление ключей сохраняют поведение')
await snap('precut',75)
const right = await ev(id=>window.B.splitClip(id,2),id)
await snap('postcut',75)
const cut = await ev(({id,right})=>{
  const s=window.__editor.getState(),a=s.clips.find(c=>c.id===id),b=s.clips.find(c=>c.id===right)
  const ab=a.props.position.behaviors[0],bb=b.props.position.behaviors[0]
  const copy=window.__project.cloneClip(b)
  const joined=window.B.joinProps(a,b,30)
  return {fresh:ab.id!==bb.id&&copy.props.position.behaviors[0].id!==bb.id,params:!!b.props[window.B.bhPath(bb,'amount')],joined:JSON.stringify(joined[window.B.bhPath(ab,'amount')].keys.map(k=>[k.f,k.v]))===JSON.stringify(a.props[window.B.bhPath(ab,'amount')].keys.map(k=>[k.f,k.v]))}
},{id,right})
ok(await same('precut','postcut')&&cut.fresh&&cut.params&&cut.joined,'разрез до байта, копия с новыми id, ключи параметров перенесены и склеиваются')
const fpsBefore = await val(right,'position',75)
await ev(()=>window.__editor.getState().setFps(60))
const fpsAfter = await ev(right=>window.B.valueAt(window.__editor.getState().clips.find(c=>c.id===right),'position',2.5,60),right)
ok(close(fpsBefore,fpsAfter,1e-8),'смена 30→60 к/с сохраняет время поведения и ключи его размаха')

section('Параметры эффектов и кэш')
const effectResults=[]
for (const [type,key,behavior,base] of [['gaussBlur','amount','wiggle',20],['dropShadow','distance','wiggle',40],['dim','vX','wiggle',0.5],['dim','amount','flicker',0.8],['radialBlur','zoom','wiggle',0.3],['ascii','amount','flicker',0.8]]) {
  await reset(); id=await shape()
  const fx=await ev(({id,type})=>window.__effects.addEffect(id,type),{id,type}),path=`fx:${type}:${fx}.${key}`
  if(type==='ascii') await ev(async()=>{await (await import('/src/render/effects/ascii/atlas.ts')).ensureAsciiFont()})
  if(key==='vX') await set(id,`fx:${type}:${fx}.vignette`,1)
  await set(id,path,base)
  b=await add(id,path,behavior)
  await snap('behavior',37)
  const evaluated=await val(id,path,37)
  await ev(({id,path,evaluated})=>{
    const S=window.__editor,c=S.getState().clips.find(c=>c.id===id)
    S.getState().updateClip(id,{props:{...c.props,[path]:{v:evaluated,keys:[]}}})
  },{id,path,evaluated})
  await snap('baked',37)
  effectResults.push({type,key,same:await same('behavior','baked')})
}
ok(effectResults.every(r=>r.same),`размытие, тень, центр виньетки, затемнение, лучи и ASCII равны записанным значениям до байта: ${JSON.stringify(effectResults)}`)
await reset();id=await shape({size:[500,280,0]})
let noise=await ev(id=>window.__effects.addEffect(id,'noise'),id)
const drift=`fx:noise:${noise}.mDriftX`,speed=`fx:noise:${noise}.speed`
await set(id,drift,12);await set(id,speed,2)
b=await add(id,drift,'wiggle');await param(id,'wiggle',b,'amount',8)
let rate=await add(id,speed,'wiggle');await param(id,'wiggle',rate,'amount',1)
const clock=await ev(({id,drift,speed})=>{
  const c=window.__editor.getState().clips.find(c=>c.id===id),B=window.B
  const check=path=>{
    let want=0
    for(let f=0;f<90;f++) want+=(B.numAt(c,path,f/30,30)+B.numAt(c,path,(f+1)/30,30))/60
    const got=B.phaseAt(c,path,3,30,0)
    return {err:Math.abs(want-got),jump:Math.abs(B.phaseAt(c,path,3.0001,30,0)-got),expected:B.numAt(c,path,3,30)*0.0001}
  }
  return [check(drift),check(speed)]
},{id,drift,speed})
ok(clock.every(x=>x.err<1e-10&&Math.abs(x.jump-x.expected)<1e-6),`хаос на скорости шума и «Плывёт»: интеграл по всему клипу и непрерывная фаза ${JSON.stringify(clock)}`)
await snap('noise37',37);await snap('noise3',3);await snap('noise37again',37)
ok(await same('noise37','noise37again'),'рисунок шума с поведением скорости одинаков после перемотки')
const noiseRight=await ev(id=>window.B.splitClip(id,1),id)
await snap('noisecut',37)
ok(await same('noise37','noisecut')&&!!noiseRight,'разрез сохраняет накопленную фазу поведения скорости до байта')

section('Null, смаз, группы, текст и звук')
await reset();id=await shape({position:[420,180,0],size:[200,12,0],fill:[1,1,1,1]})
let nullId=await ev(()=>{
 const S=window.__editor,c=window.__project.newNullClip(S.getState().project,0,{duration:4},{position:[320,180,0]});S.getState().addClip(c);return c.id
})
await ev(({id,nullId})=>window.__groups.setLink([id],nullId,0),{id,nullId})
b=await add(nullId,'rotation','spin');await param(nullId,'spin',b,'speed',1)
let wig=await add(nullId,'position','wiggle');await param(nullId,'wiggle',wig,'amount',25)
const nullCheck=await ev(({id,nullId})=>{
 const S=window.__editor.getState(),T=window.__transform,N=S.clips.find(c=>c.id===nullId),C=S.clips.find(c=>c.id===id),m=T.worldMat4(S.clips,C,0.25,30),p=window.B.vecAt(N,'position',0.25,30)
 return {err:Math.hypot(m[12]-p[0],m[13]-p[1]-100,m[14]-p[2])}
},{id,nullId})
ok(nullCheck.err<1e-8,'Null: ребёнок повёрнут на 90° и следует за хаосом с точной мировой матрицей')
await ev(id=>{const S=window.__editor;S.getState().setProject({motionBlur:true,shutterAngle:360});S.getState().updateClip(id,{motionBlur:true})},id)
const mb=await ev(async ({id,nullId})=>{
 const s=window.__editor.getState(),C=s.clips.find(c=>c.id===id),plan=window.__mb.blurPlan({clips:s.clips,clip:C,project:s.project,W:640,H:360,t:0.25,rect:{x0:-100,y0:-6,x1:100,y1:6}})
 return {keys:plan?.keys,box:plan?.box}
},{id,nullId})
ok(mb.keys>=2&&mb.box.every(Number.isFinite),'вращение и хаос Null дают настоящий план смаза ребёнка')
await snap('nullmb',30);await snap('nullother',10);await snap('nullmbagain',30)
ok(await same('nullmb','nullmbagain'),'смаз привязанного слоя детерминирован при перемотке')
const exportCheck=await exportFrames([0,7,30,75])
ok(exportCheck.got===4&&exportCheck.diff===0,`Null + хаос + вращение + смаз: 4 кадра экспорта равны превью до байта ${JSON.stringify(exportCheck)}`)
// Папка с лампочкой на непрозрачности должна собираться в отдельную картинку.
const group=await ev(id=>{const S=window.__editor,g=window.__project.newGroupClip(S.getState().project,0,{duration:4});S.getState().addClip(g);const c=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{parent:g.id,link:null});return g.id},id)
await add(group,'opacity','flicker')
ok(await ev(async group=>{const {isIsolated}=await import('/src/render/frame.ts');return isIsolated(window.__editor.getState().clips.find(c=>c.id===group))},group),'группа с поведением непрозрачности изолируется без ключей')
const text=await ev(()=>{const S=window.__editor,c=window.__project.newTextClip(S.getState().project,0,{duration:4,text:'ПОВЕДЕНИЯ'},{fontSize:48,position:[320,180,0]});S.getState().addClip(c);return c.id})
await add(text,'fontSize','pulse')
await snap('text30',30);await snap('text7',7);await snap('text30again',30)
ok(await same('text30','text30again'),'текст с поведением размера пересоздаёт растр и точно возвращается')
await reset()
await importFile(page, fixtures().video, 1)
const volumeId=await ev(()=>window.__editor.getState().clips[0].id)
await ev(id=>window.__editor.getState().updateClip(id,{duration:4}),volumeId)
await set(volumeId,'volume',0.8)
const vb=await add(volumeId,'volume','pulse')
await param(volumeId,'pulse',vb,'amount',0.5)
const vol=await ev(id=>{
 const c=window.__editor.getState().clips.find(c=>c.id===id)
 const points=window.B.volumePoints(c,30),v=window.B.volumeNow(c,0.25,30)
 return {n:points.length,v,point:points.find(p=>Math.abs(p.t-0.25)<1e-9)?.v}
},volumeId)
ok(vol.n===481&&close(vol.v,1.2)&&close(vol.point,1.2),`настоящий видеофайл со звуком: расписание 120 Гц, громкость 120% ${JSON.stringify(vol)}`)

section('Отмена, сохранение и график')
await reset();id=await shape()
await ev(id=>window.__editor.getState().setSelection([id]),id)
b=await add(id,'position','wiggle')
const undo=await ev(async ({id,b})=>{
 const H=window.__history,S=window.__editor
 H.undo();const removed=!!S.getState().clips.find(c=>c.id===id)&&!S.getState().clips.find(c=>c.id===id).props.position.behaviors?.length
 H.redo();return removed&&S.getState().clips.find(c=>c.id===id)?.props.position.behaviors?.[0]?.id===b
},{id,b})
ok(undo,'добавление поведения отменяется и возвращается одним шагом')
await ev(()=>window.__keys.revealAnimated())
ok(await page.locator('[data-behavior-strip="position"]').count()===1,'U показывает свойство с поведением и полосу на длину клипа')
await shot('v2-08-timeline-strip')
await ev(()=>window.__keys.toggleGraph())
await shot('v2-08-graph')
const graph=await ev(async id=>{
 const G=await import('/src/lib/graph.ts'),S=window.__editor.getState(),data=G.graphData(S),curve=data.curves.find(c=>c.prop.path==='position'&&c.comps[0]===0)
 return !!curve&&Math.abs(G.curveAt(curve,17,'value',30)-window.B.vecAt(S.clips.find(c=>c.id===id),'position',17/30,30)[0])<1e-9
},id)
ok(graph,'итоговая линия графика равна valueAt, база остаётся отдельно')
await ev(()=>window.__keys.toggleGraph())
const savedFrame=await ev(async()=>Array.from((await window.__frame.framePixels(17)).data))
const savedProps=await ev(id=>JSON.stringify(window.__editor.getState().clips.find(c=>c.id===id).props),id)
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>window.__editor&&window.__frame);await page.waitForTimeout(700)
const restoredFrame=await ev(async()=>Array.from((await window.__frame.framePixels(17)).data))
ok(savedProps===await ev(id=>JSON.stringify(window.__editor.getState().clips.find(c=>c.id===id).props),id)&&savedFrame.every((v,i)=>v===restoredFrame[i]),'перезагрузка сохраняет все параметры и кадр с хаосом до байта')
await ev(async()=>{window.B={...await import('/src/lib/anim.ts'),...await import('/src/lib/behaviors.ts'),...await import('/src/lib/behaviorActions.ts'),...await import('/src/lib/behaviorDefs.ts')}})

section('Интерфейс')
await reset(); id = await shape()
await ev(id=>window.__editor.getState().setSelection([id]),id)
await page.locator('[data-prop="opacity"] [data-behavior-button]').last().click()
await page.locator('[data-behavior-add="Лампочка"]').click()
ok(await page.locator('[data-behavior-panel] [data-prop^="bh:"]').count()===3,'∿ открывает варианты, лампочка добавляется мышью с тремя параметрами')
await shot('v2-08-popup-lamp')
await page.locator('[data-behavior-eye]').click()
ok(await ev(id=>!window.__editor.getState().clips.find(c=>c.id===id).props.opacity.behaviors[0].enabled,id),'глаз выключает поведение')
await page.locator('[data-behavior-eye]').click()
const oldSeed = await ev(id=>window.__editor.getState().clips.find(c=>c.id===id).props.opacity.behaviors[0].seed,id)
await page.locator('[data-behavior-seed]').click()
ok(await ev(({id,oldSeed})=>{const seed=window.__editor.getState().clips.find(c=>c.id===id).props.opacity.behaviors[0].seed;return seed!==oldSeed&&seed===(seed>>>0)},{id,oldSeed}),'новое 32-битное зерно записывается')
await page.locator('[data-behavior-remove]').click()
ok(await ev(id=>!window.__editor.getState().clips.find(c=>c.id===id).props.opacity.behaviors.length,id),'удаление убирает поведение')
await shot('v2-08-popup-empty')
await page.locator('[aria-label="Закрыть поведения"]').click()

await page.locator('[data-prop="position"] [data-behavior-button]').last().click()
await page.locator('[data-behavior-add="Хаос на месте"]').click()
const amountLine=page.locator('[data-behavior-panel] [data-prop$=".amount"]')
await amountLine.locator('button[title^="Включить анимацию"]').click()
await ev(()=>window.__playback.seek(1))
await amountLine.locator('[data-numfield]').click()
await amountLine.locator('input').fill('50')
await amountLine.locator('input').press('Enter')
const keyedAmount=await ev(id=>{const c=window.__editor.getState().clips.find(c=>c.id===id),b=c.props.position.behaviors[0];return c.props[`bh:wiggle:${b.id}.amount`].keys.map(k=>[k.f,k.v])},id)
await page.locator('[data-behavior-add="Рост значения"]').click()
await page.locator('[data-behavior-add="Пульс"]').click()
await shot('v2-08-popup-many')
await page.locator('[data-behavior-add="Лампочка"]').click()
await page.locator('[data-behavior-add="Лампочка"]').click()
await page.locator('[data-behavior-add="Пульс"]').click()
await page.locator('[data-behavior-panel]').evaluate(el=>el.scrollTop=el.scrollHeight)
await page.setViewportSize({width:1024,height:900})
await page.waitForFunction(()=>{const el=document.querySelector('[data-behavior-panel]');return el&&el.scrollHeight>el.clientHeight})
await page.locator('[data-behavior-panel]').hover()
await page.mouse.wheel(0,900)
await page.waitForFunction(()=>document.querySelector('[data-behavior-panel]').scrollTop>0)
const scrolled=await page.locator('[data-behavior-panel]').evaluate(el=>el.scrollTop>0)
await shot('v2-08-popup-scrolled')
await shot('v2-08-popup-narrow')
ok(scrolled&&JSON.stringify(keyedAmount)===JSON.stringify([[0,30],[30,50]]),'размах анимируется настоящим вводом числа; шесть поведений прокручиваются в узком окне')
await page.locator('[aria-label="Закрыть поведения"]').click()
await page.setViewportSize({width:1512,height:1100})

section('Сохранение в папку и нейтральность')
await reset();id=await shape()
b=await add(id,'position','wiggle')
const folder=await ev(async id=>{
 const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('behavior-project',{create:true})
 await window.__folder.saveTo(d)
 const files=[];for await(const [name]of d.entries())files.push(name)
 const name=files.find(name=>name.endsWith('.studiox'))
 if(!name)return {files,valid:false}
 const doc=JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text())
 const c=doc.clips.find(c=>c.id===id)
 return {files,valid:c.props.position.behaviors.length===1&&Object.keys(c.props).filter(p=>p.startsWith('bh:')).length===3}
},id)
ok(folder.valid,`настоящий каталог OPFS сохраняет поведения и параметры: ${JSON.stringify(folder)}`)
await ev(({id,b})=>window.B.changeBehavior(id,'position',b,{enabled:false}),{id,b})
await snap('disabled',22)
await ev(({id,b})=>window.B.changeBehavior(id,'position',b,{enabled:true}),{id,b})
await param(id,'wiggle',b,'amount',0)
await snap('zero',22)
await ev(async id=>{
 const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),p=c.props.position
 S.getState().updateClip(id,{props:{...c.props,position:{v:p.v,keys:[]}}})
},id)
await snap('base',22)
const zeroSame=await same('zero','base')&&await same('disabled','base')
const tiny=await add(id,'position','wiggle');await param(id,'wiggle',tiny,'amount',0.00001)
await snap('tiny',22)
const tinyValue=await val(id,'position',22)
await ev(({id,tinyValue})=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{props:{...c.props,position:{v:tinyValue,keys:[]}}})},{id,tinyValue})
await snap('tinyBaked',22)
const tinySame=await same('tiny','tinyBaked')
let baseline=true
if(process.env.BEHAVIORS_BEFORE_URL){
 const before=await open({url:process.env.BEHAVIORS_BEFORE_URL})
 const baselineScene=async pg=>{
  await pg.evaluate(()=>{window.__playback.seek(0);const S=window.__editor;S.setState({clips:[],subjects:[],selection:[],range:null});S.getState().setProject({width:640,height:360,fps:30,quality:1,background:'#18212a',motionBlur:true,shutterAngle:360,trailFrames:4,trailGain:1})})
  await importFile(pg,fixtures().video,1)
  await importFile(pg,path.join('e2e','fixtures','photo.jpg'),2)
  await pg.evaluate(async()=>{
   const S=window.__editor,P=S.getState().project,clips=S.getState().clips
   const group=window.__project.newGroupClip(P,0,{id:'base-group',track:'bg',duration:3},{opacity:0.85})
   const image={...clips[1],id:'base-image',track:'bi',start:0,animIn:0,duration:3,parent:group.id,props:{...clips[1].props,position:{v:[180,180,0],keys:[]},scale:{v:[0.5,0.5,1],keys:[]}}}
   const video={...clips[0],id:'base-video',track:'bv',start:0,animIn:0,srcIn:0,duration:3,props:{...clips[0].props,position:{v:[440,180,0],keys:[]},scale:{v:[0.35,0.35,1],keys:[]}}}
   const shape=window.__project.newShapeClip(P,0,{id:'base-shape',track:'bs',duration:3,motionBlur:true},{position:[100,180,0],rotation:[20,10,0],size:[90,45,0],fill:[0.8,0.3,0.1,0.7]})
   shape.props.position.keys=[{id:'ba',f:0,v:[100,180,0],ease:{kind:'linear'}},{id:'bb',f:60,v:[420,180,0],ease:{kind:'linear'}}]
   const text=window.__project.newTextClip(P,0,{id:'base-text',track:'bt',duration:3,text:'StudioX'},{fontSize:42,position:[320,60,0]})
   S.setState({clips:[image,group,video,shape,text],selection:[],subjects:[]})
   const fx=window.__effects.addEffect('base-image','noise')
   window.__keys.writeProp('base-image',`fx:noise:${fx}.speed`,0)
   await document.fonts.ready
  })
 }
 await baselineScene(before.page);await baselineScene(page)
 const hashes=async pg=>pg.evaluate(async()=>{
  const out=[]
  for(const f of [0,15,60])out.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(f)).data))).join(','))
  return out
 })
 baseline=JSON.stringify(await hashes(before.page))===JSON.stringify(await hashes(page))&&before.errors.length===0
 await before.close()
 await page.evaluate(()=>{
   const S=window.__editor,c=S.getState().clips.find(c=>c.id==='base-image')
   S.setState({clips:[{...c,parent:null,link:null,effects:[],props:{...c.props,position:{v:[320,180,0],keys:[]},scale:{v:[1,1,1],keys:[]}}}],selection:['base-image']})
 })
 const fx=await page.evaluate(()=>window.__effects.addEffect('base-image','gaussBlur'))
 await set('base-image',`fx:gaussBlur:${fx}.amount`,4)
 const pb=await add('base-image',`fx:gaussBlur:${fx}.amount`,'wiggle')
 await param('base-image','wiggle',pb,'amount',3)
 for(const f of [0,15,30,45,60]){await page.evaluate(f=>window.__playback.seek(f/30),f);await shot(`v2-08-photo-${f}`)}
 await add('base-image','rotation','spin')
 await add('base-image','opacity','flicker')
 await add('base-image','scale','pulse')
 await set('base-image','cropLeft',0,[[0,0],[15,0.05]])
 await add('base-image','cropLeft','loop')
 const allExport=await exportFrames([0,7,30,60,75])
 console.log('  все пять поведений на фото: экспорт',allExport)
 baseline=baseline&&allExport.got===5&&allExport.diff===0
}
ok(zeroSame&&tinySame&&baseline,`выключенное поведение и нулевой размах нейтральны; малое значение равно записи; ${process.env.BEHAVIORS_BEFORE_URL ? 'видео, фото, текст, 3D, группа, эффекты и смаз равны прошлому коммиту до байта' : 'сравнение прошлого коммита отдельно: BEHAVIORS_BEFORE_URL'}`)

ok(errors.length===0,'нет ошибок консоли')
await app.close()
finish()
