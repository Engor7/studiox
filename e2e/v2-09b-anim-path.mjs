// 09b: одна точка кадра, подобие пути, текст, мышь, сохранение и настоящий MP4.
import path from 'node:path'
import { finish, importFile, near, ok, open, section } from './lib.mjs'
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const settle = () => page.waitForTimeout(340)
const modules = () => ev(async () => { window.AP = { ...await import('/src/lib/enterExit.ts'), ...await import('/src/lib/animationActions.ts'), ...await import('/src/lib/animationPath.ts'), ...await import('/src/lib/textAnimation.ts'), ...await import('/src/render/text.ts'), ...await import('/src/lib/propAxes.ts') } })
const reset = async () => {
  await ev(() => { const S = window.__editor; window.__playback.pause(); S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), sectionOpen: {}, rowView: {}, graphOpen: false, range: null, animPreview: null, maskSel: null, fxEdit: null, lineEdit: null, lineTool: null, snapping: false, overlay: { ...S.getState().overlay, enabled: true, guidesOn: true, gridOn: false, safeOn: false }, space: { ...S.getState().space, mode: 'frame' }, stageView: { scale: null, ox: 0, oy: 0 }, zoom: 180 }); S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0, guides: { x: [], y: [] } }); window.__playback.seek(0) })
}
const shape = (id, position = [480, 120, 0], partial = {}, kind = 'Shape') => ev(({ id, position, partial, kind }) => {
  const S = window.__editor, p = S.getState().project, c = window.__project[`new${kind}Clip`](p, 0, { id, track: id, duration: 2, ...partial }, { position, size: [48, 48, 0], strokeWidth: 0, radius: 0, fill: [1, 1, 1, 1], fontSize: 44 })
  S.setState({ clips: [...S.getState().clips, c], selection: [id] }); return id
}, { id, position, partial, kind })
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const clip = id => ev(id => window.__editor.getState().clips.find(c => c.id === id), id)
const anim = (id, edge = 'enter', preset = 'slide', extra = {}) => ev(({ id, edge, preset, extra }) => { const a = window.AP.makeAnim(preset, 20); window.AP.setAnimation(id, edge, { ...a, origin: { x: 200, y: 300 }, ...extra }) }, { id, edge, preset, extra })
const select = async ids => { await ev(ids => window.__editor.setState({ selection: ids }), ids); await settle() }
const at = (id, frame) => ev(({ id, frame }) => { const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), m = window.__transform.worldMat4(s.clips, c, frame / 30, 30, s.project), a = window.__anim.vecAt(c, 'anchor', frame / 30, 30); return window.__space.toScreen(window.__space.framePose(s.project), window.__transform.applyMat4(m, ...a), s.project) }, { id, frame })
const hash = (frame = 8) => ev(async frame => { const { data } = await window.__frame.framePixels(frame); return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',') }, frame)
const drag = async (loc, dx, dy, modifiers = []) => { const b = await loc.boundingBox(), r = await page.locator('[data-stage-input]').boundingBox(), k = r.width / 640; for (const m of modifiers) await page.keyboard.down(m); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + dx * k, b.y + b.height / 2 + dy * k, { steps: 12 }); await page.mouse.up(); for (const m of modifiers) await page.keyboard.up(m); await settle() }
const samePoint = (p, x, y, tolerance = 0.5) => near(p.x, x, tolerance) && near(p.y, y, tolerance)
try {
await modules()
section('Нейтральные кадры десяти пресетов: обе стороны и текст')
// Дополнительный приёмочный запуск с сервером предыдущего коммита; обычный SUITE от него не зависит.
if (process.env.STUDIOX_09B_BASELINE) {
  const before = await open({ url: process.env.STUDIOX_09B_BASELINE })
  try {
    const compare = async (p) => p.evaluate(async () => {
      const { makeAnim } = await import('/src/lib/enterExit.ts'), S = window.__editor
      S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, motionBlur: false, trailFrames: 0 })
      const results = []
      for (const preset of ['fade','slide','drift','wave','swoosh','zigzag','card-left','orbit','text-focus','text-fan']) {
        const p = S.getState().project, text = preset.startsWith('text-'), c = window.__project[text ? 'newTextClip' : 'newShapeClip'](p, 0, { id: 'neutral', track: 'neutral', duration: 2, ...(text ? { text: 'Точка пути' } : {}) }, { position: [350, 190, -60], size: [170, 90, 0], fontSize: 38, fill: [0.8, 0.3, 0.5, 1] })
        c.enter = makeAnim(preset, 20); c.exit = makeAnim(preset, 20); S.setState({ clips: [c], selection: [] })
        for (const f of [0,4,10,19,20,39,40,49,55,59]) { const { data } = await window.__frame.framePixels(f); results.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',')) }
      }
      return results
    })
    const old = await compare(before.page), current = await compare(page)
    ok(old.length === 100 && old.every((v, i) => v === current[i]), '100 кадров без точки равны предыдущему коммиту до байта (две анимации каждой группы)')
  } finally { await before.close() }
}
section('Независимые формулы пути и пиксели')
await reset()
for (const [i, p] of [[0,[120,90,0]],[1,[480,120,0]],[2,[520,270,0]]]) await shape(`s${i}`, p)
for (const id of ['s0','s1','s2']) await anim(id)
const positions = await Promise.all(['s0','s1','s2'].map(async id => { const c = await clip(id); return [await at(id,0), await at(id,10), await at(id,20), c.props.position.v] }))
ok(positions.every(([a,b,c,p]) => samePoint(a,200,300) && samePoint(b,p[0]+(200-p[0])*0.125,p[1]+(300-p[1])*0.125) && samePoint(c,p[0],p[1])), 'три места, одна точка (200,300), середина по outCubic, конец ±0,5 px')
await ev(() => { const S=window.__editor; S.setState({clips:S.getState().clips.map(c=>({...c,enter:{...c.enter,from:{...c.enter.from,opacity:1}}}))}) })
const center = await ev(async () => { const {data,W,H}=await window.__frame.framePixels(0); let x=0,y=0,n=0;for(let j=0;j<H;j++)for(let i=0;i<W;i++){const a=data[(j*W+i)*4];if(a>250){x+=i+0.5;y+=H-j-0.5;n++}}return{x:x/n,y:y/n,n} })
ok(center.n > 2000 && samePoint(center,200,300), 'видимый белый центр всех трёх фигур в точке ±0,5 px')
const formula = await ev(() => { const A=window.AP,P={width:640,height:360},a=A.makeAnim('wave'),d={x:-280,y:180},start={x:a.from.x*P.width,y:a.from.y*P.height},len=Math.hypot(start.x,start.y),ratio=Math.hypot(d.x,d.y)/len;let err=0; for(const p of [0,.2,.45,.5,.75,1]){const v=A.animPose(a,p),q=A.animPath(a,p,d,P);err=Math.max(err,Math.abs(Math.hypot(q.x,q.y)-Math.hypot(v.x*P.width,v.y*P.height)*ratio))}const b=A.makeAnim('fade');b.bend=.5; const mid=A.animPath(b,.5,d,P);return{err,mid,dist:Math.hypot(d.x,d.y),d} })
ok(formula.err < 1e-8, 'Волна: подобие сохраняет весь изгиб и отношение прогиба к длине (точнее 1%)')
ok(near(Math.hypot(formula.mid.x-formula.d.x/2,formula.mid.y-formula.d.y/2),formula.dist*.5,formula.dist*.01), 'Плавно, изгиб 0,5: высота дуги ровно половина длины ±1%')
await anim('s1','enter','fade',{ease:{kind:'linear'},bend:-.5,from:{opacity:1,x:0,y:0,scale:1,rotate:0,blur:0}})
ok(samePoint(await at('s1',10),430,350), 'отрицательный изгиб меняет сторону дуги по независимой формуле')
await anim('s1','exit','slide',{origin:{x:600,y:300}})
ok(samePoint(await at('s1',59),600,300), 'последний видимый кадр исчезновения точно в точке Куда')
const channels = await ev(() => {const A=window.AP,c=window.__editor.getState().clips.find(c=>c.id==='s1'),a={...A.makeAnim('swoosh',20),origin:{x:200,y:300},bend:.4};const p={...c,enter:a,exit:null};const plain=A.animAt({...p,enter:{...a,origin:undefined}},.3,30),resolved=window.__transform.transformAnimation(p,.3,30,window.__editor.getState().project);return ['opacity','blur','scale','scaleX','scaleY','rotate','rotateX','rotateY','drawStart','drawEnd'].every(k=>plain[k]===resolved[k])})
ok(channels,'точка/изгиб сохраняют прозрачность, размытие, масштаб, повороты и прорисовку')
section('Родители, ключи, разделённые оси, глубина')
await reset();await shape('parent',[280,130,0],{},'Group');await ev(()=>window.__keys.writeProp('parent','rotation',[0,0,33]));await shape('child',[130,45,0],{parent:'parent'});await anim('child')
ok(samePoint(await at('child',0),200,300),'повёрнутая и сдвинутая папка: точка в кадре ±0,5 px')
await shape('null',[100,20,0],{},'Null');await shape('linked',[250,80,-120],{link:'null'});await anim('linked','enter','card-left')
await ev(()=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id==='null');S.getState().updateClip('null',{props:{...c.props,position:{v:[100,20,0],keys:[{id:'n0',f:0,v:[100,20,0],ease:{kind:'linear'}},{id:'n1',f:20,v:[210,100,0],ease:{kind:'linear'}}]}}})})
ok(samePoint(await at('linked',0),200,300), 'движущийся Null, глубина −120, 3D-разворот: точка в кадре ±0,5 px')
await ev(()=>{window.__keys.writeProp('parent','rotation',[25,-20,33]);window.__keys.writeProp('child','position',[130,45,-80])})
ok(samePoint(await at('child',0),200,300),'наклонённая 3D-папка и глубина ребёнка: перевод через полную обратную матрицу')
await ev(()=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id==='child');S.getState().updateClip(c.id,{props:{...c.props,position:{v:[130,45,0],split:true,keys:[]},'position@x':{v:130,keys:[{id:'x0',f:0,v:80,ease:{kind:'linear'}},{id:'x1',f:20,v:190,ease:{kind:'linear'}}]},'position@y':{v:45,keys:[]},'position@z':{v:0,keys:[]}}})})
ok(samePoint(await at('child',0),200,300),'анимированная разделённая X: начальная точка не зависит от позиции')
section('Текст по буквам, порядок, рисунки и кэш')
await reset();await shape('text',[440,160,0],{text:'НО'},'Text');await anim('text','enter','text-fan',{ease:{kind:'linear'},from:{opacity:1,x:0,y:.08,scale:1,rotate:0,blur:0},text:{unit:'char',order:'start',overlap:.5,clip:false,pattern:'fan'}})
const textResult = await ev(async()=>{const S=window.__editor,c=S.getState().clips[0],A=window.AP,p=A.textParams(c,0,30),ctx=new OffscreenCanvas(2,2).getContext('2d');await window.__frame.framePixels(0);const layout=A.layoutText(ctx,c,p,1,'char'),results=[];for(const pattern of ['fan','scatter','alternate'])for(const index of [0,1]){const u=layout.units[index],cx=u.x+u.width/2,cy=u.y,rank=index,progress=rank*.5/1.5,v=A.textUnitPose({...c.enter,text:{...c.enter.text,pattern}},A.textUnitProgress(progress,rank,2,.5),index,2,c.id,{delta:{x:200-440-cx,y:300-160-cy},width:640,height:360});results.push({x:440+cx+v.x*640,y:160+cy+v.y*360})}return{results,count:layout.units.length}})
ok(textResult.count===2&&textResult.results.every(p=>samePoint(p,200,300,1)),'первая и последняя буквы в свой момент старта в точке ±1 px: веер, россыпь, чередование')
const textHash = await hash(8);await ev(()=>window.__keys.writeProp('text','position',[460,180,0]));const movedHash=await hash(8)
ok(textHash!==movedHash,'перемещение текста пересчитывает локальную точку и кэш растра')
await ev(()=>window.__keys.writeProp('text','position',[440,160,0]));ok(await hash(8)===textHash,'возврат позиции возвращает тот же кадр текста до байта')
const glyphPixels=await ev(async()=>{const S=window.__editor,c=S.getState().clips[0],read=async f=>{const {data,W,H}=await window.__frame.framePixels(f);let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;for(let y=270;y<330;y++)for(let x=170;x<230;x++)if(data[((H-1-y)*W+x)*4]>200){x0=Math.min(x0,x);x1=Math.max(x1,x+1);y0=Math.min(y0,y);y1=Math.max(y1,y+1)}return{x:(x0+x1)/2,y:(y0+y1)/2,n:(x1-x0)*(y1-y0)}};const props={...c.props,position:{v:[200,300,0],keys:[]}};S.setState({clips:[{...c,text:'О',enter:null,props}]});const reference=await read(0);S.setState({clips:[{...c,text:'ОО',enter:{...c.enter,frames:30}}]});const first=await read(0),last=await read(10);S.setState({clips:[c]});return{reference,first,last}})
ok(glyphPixels.first.n>100&&glyphPixels.last.n>100&&samePoint(glyphPixels.first,glyphPixels.reference.x,glyphPixels.reference.y,1)&&samePoint(glyphPixels.last,glyphPixels.reference.x,glyphPixels.reference.y,1),'настоящий растр: первая и последняя О в свой кадр старта совпадают с буквой в точке ±1 px')
section('Карточка и настоящая мышь')
await reset();await shape('s0',[450,100,0]);await shape('s1',[500,270,0]);await anim('s0');await anim('s1');await select(['s0','s1']);await ev(()=>window.__editor.setState({sectionOpen:{animation:true}}));await settle()
await page.locator('[data-side-tab="anim"]').click()
const mode=page.locator('[data-animation=enter] [data-anim-origin-mode]')
await mode.selectOption('preset');ok(!(await clip('s0')).enter.origin&&!(await clip('s1')).enter.origin,'Как в пресете убирает точку у всех выделенных')
await mode.selectOption('point');ok([await clip('s0'),await clip('s1')].every(c=>c.enter.origin.x===320&&c.enter.origin.y===180),'Из точки в карточке ставит центр кадра всем выделенным')
await drag(page.locator('[data-animation-origin=enter]'),-120,80)
const dragged=[await clip('s0'),await clip('s1')];ok(dragged.every(c=>near(c.enter.origin.x,200,1)&&near(c.enter.origin.y,260,1))&&near(Number(await page.locator('[data-anim-origin-axis=x] [data-numfield]').innerText()),dragged[1].enter.origin.x,.05)&&near(Number(await page.locator('[data-anim-origin-axis=y] [data-numfield]').innerText()),dragged[1].enter.origin.y,.05),'точка тянется мышью, у всех одна точка и поля в карточке')
await ev(()=>window.__history.undo());ok([await clip('s0'),await clip('s1')].every(c=>c.enter.origin.x===320&&c.enter.origin.y===180),'одна отмена возвращает весь жест у двух слоёв')
await ev(()=>window.__history.redo());await settle();await ev(()=>window.__editor.setState({snapping:true}));await drag(page.locator('[data-animation-origin=enter]'),118,-78)
ok([await clip('s0'),await clip('s1')].every(c=>c.enter.origin.x===320&&c.enter.origin.y===180),'прилипание к центру даёт ровно (320,180)')
await ev(()=>window.__editor.getState().setProject({guides:{x:[230],y:[220]}}));await drag(page.locator('[data-animation-origin=enter]'),-88,38)
ok([await clip('s0'),await clip('s1')].every(c=>c.enter.origin.x===230&&c.enter.origin.y===220),'точка прилипает к направляющим G1')
await drag(page.locator('[data-animation-origin=enter]'),2,2,['Meta']);ok(!near((await clip('s0')).enter.origin.x,230,.5),'⌘ отключает прилипание')
let origin=(await clip('s0')).enter.origin;await drag(page.locator('[data-animation-origin=enter]'),638-origin.x,358-origin.y)
const edgeSnap=(await clip('s0')).enter.origin
await ev(()=>window.__editor.setState(s=>({overlay:{...s.overlay,guidesOn:false,gridOn:true,kind:'thirds'}})));origin=(await clip('s0')).enter.origin;await drag(page.locator('[data-animation-origin=enter]'),640/3+2-origin.x,122-origin.y)
ok(edgeSnap.x===640&&edgeSnap.y===360&&near((await clip('s0')).enter.origin.x,640/3,1e-10)&&(await clip('s0')).enter.origin.y===120,'прилипание к краям кадра и линиям сетки третей даёт точные координаты')
await ev(()=>window.__editor.setState({snapping:false}));const bend=page.locator('[data-animation-bend="s0:enter"]');await drag(bend,0,65)
ok(Math.abs((await clip('s0')).enter.bend)>.1&&(await clip('s0')).enter.bend===(await clip('s1')).enter.bend,'ручка изгиба меняет путь у всех выбранных')
await bend.dblclick();await settle();ok((await clip('s0')).enter.bend===0&&(await clip('s1')).enter.bend===0,'двойной клик по ручке выпрямляет путь')
await ev(()=>window.AP.applySelectedAnimation('s1','enter','wave'));ok([await clip('s0'),await clip('s1')].every(c=>c.enter.origin)&& (await clip('s1')).enter.preset==='wave','смена пресета сохраняет выбранную точку')
await ev(()=>window.__keys.writeProp('s0','opacity',.9));const after=await hash();await ev(()=>window.__editor.setState({selection:[]}));ok(after===await hash(),'значки и пути выделения не попадают в framePixels')
await select(['s0','s1']);await ev(()=>window.__history.resetHistory());const beforeHidden=(await clip('s0')).enter.origin,iconBox=await page.locator('[data-animation-origin=enter]').boundingBox()
await page.mouse.move(iconBox.x+iconBox.width/2,iconBox.y+iconBox.height/2);await page.mouse.down();await page.mouse.move(iconBox.x+iconBox.width/2+30,iconBox.y+iconBox.height/2+20,{steps:5})
await ev(()=>window.__playback.play());await page.waitForFunction(()=>window.__editor.getState().playing);await page.waitForTimeout(80);ok(await page.locator('[data-animation-paths]').count()===0,'при воспроизведении пути скрыты');await page.mouse.up();await ev(()=>window.__playback.pause());const afterHidden=(await clip('s0')).enter.origin
await ev(()=>window.__keys.writeProp('s0','opacity',.5));await settle();await ev(()=>window.__history.undo());const undoValue=await clip('s0');await ev(()=>window.__history.undo());const undoDrag=await clip('s0')
ok(undoValue.props.opacity.v===.9&&JSON.stringify(undoValue.enter.origin)===JSON.stringify(afterHidden)&&JSON.stringify(undoDrag.enter.origin)===JSON.stringify(beforeHidden),'скрытие инструмента посреди жеста закрывает историю: следующая правка и жест отменяются отдельно')
await ev(()=>{window.__editor.setState({animPreview:{clipId:'s0',edge:'enter',animation:window.AP.makeAnim('slide',20),progress:.4}})});await settle();ok(await page.locator('[data-animation-paths]').count()===0,'просмотр пресета скрывает пути');await ev(()=>window.__editor.setState({animPreview:null}))
section('Свойство, смаз, фото и экспорт')
const beforeResize=await clip('s0')
await ev(()=>{window.__editor.getState().setProject({width:1280,height:720});window.__editor.getState().setFps(60)})
ok((await clip('s0')).enter.origin.x===beforeResize.enter.origin.x*2&&(await clip('s0')).enter.origin.y===beforeResize.enter.origin.y*2,'смена размера удваивает обе координаты точки точно')
// Проверяем точное масштабирование отдельно от предыдущих жестов и историю fps.
const resized=await clip('s0');await ev(()=>window.__editor.getState().setProject({width:640,height:360}));const restored=await clip('s0');ok(resized.enter.origin.x===restored.enter.origin.x*2&&resized.enter.origin.y===restored.enter.origin.y*2&&resized.enter.frames===40,'смена формата пересчитывает точку пропорционально; fps меняет только кадры')
await ev(()=>window.__editor.getState().setFps(30));const copy=await ev(()=>{window.__edit.duplicateClip('s0');return window.__editor.getState().selection.at(-1)});ok(JSON.stringify((await clip(copy)).enter)===JSON.stringify((await clip('s0')).enter),'копия сохраняет точку и изгиб')
const right=await ev(()=>window.__cuts.splitClip('s0',1));ok((await clip('s0')).enter.origin&&!(await clip(right)).enter,'разрез оставляет появление только у левой части по правилам 09')
await reset();await shape('arc',[470,100,0]);await anim('arc','enter','fade',{ease:{kind:'linear'},bend:.5,from:{opacity:1,x:0,y:0,scale:1,rotate:0,blur:0}});await patch('arc',{motionBlur:true});await ev(()=>window.__editor.getState().setProject({motionBlur:true,shutterAngle:360,trailFrames:4}));
const motion=await ev(()=>{const s=window.__editor.getState(),c=s.clips[0],a=window.__mb.blurPlan({clips:s.clips,clip:c,project:s.project,W:640,H:360,t:10/30,rect:{x0:-24,y0:-24,x1:24,y1:24}});if(!a)return null;const span=window.__mb.exposure(s.clips,c,s.project,10/30),times=[...Array.from({length:33},(_,i)=>span.from+(span.seam-span.from)*i/32),...Array.from({length:17},(_,i)=>span.seam+(span.to-span.seam)*i/16)];let error=0;for(let i=0;i<times.length;i++){const q=times[i]*30/20,x=470-270*(1-q)-200*2*q*(1-q),y=100+200*(1-q)-270*2*q*(1-q),corners=a.world.slice(i*4,i*4+4),cx=corners.reduce((n,v)=>n+v[0],0)/4,cy=corners.reduce((n,v)=>n+v[1],0)/4;error=Math.max(error,Math.hypot(cx-x,cy-y))}return{keys:a.keys,error}})
ok(motion&&motion.keys>16&&motion.error<1e-6,'смаз и след: 50 точек по независимой формуле дуги, ошибка <0,000001 px')
const arcHash=await hash(10);await hash(0);await hash(19);ok(await hash(10)===arcHash,'дуга и смаз детерминированы после прыжка')
// Настоящая фотография, пути нескольких слоёв и карточка.
await importFile(page,path.resolve('e2e/fixtures/photo.jpg'),2);await ev(()=>{const S=window.__editor,s=S.getState(),c=s.clips.find(c=>c.kind==='image');S.setState({clips:[{...c,id:'photo',track:'photo',start:0,animIn:0,duration:2},...s.clips.filter(x=>x!==c)]})})
await shape('second',[140,100,0]);await anim('second','enter','wave',{bend:.1});await anim('second','exit','swoosh',{origin:{x:550,y:300},bend:-.2});await select(['arc','second']);await ev(()=>{window.__editor.setState({sectionOpen:{animation:true}});window.__playback.seek(.25)});await settle();await page.locator('[data-section=Анимация]').scrollIntoViewIfNeeded();await shot('v2-09b-photo-paths')
await select(['second']);await page.locator('[data-section=Анимация]').scrollIntoViewIfNeeded();await shot('v2-09b-wave-exit-card');await page.setViewportSize({width:1024,height:700});await ev(()=>window.__editor.setState({stageView:{scale:1.5,ox:-70,oy:-60}}));await settle();await page.locator('[data-animation=exit] [data-anim-origin-fields]').scrollIntoViewIfNeeded();await shot('v2-09b-narrow-zoom');await page.setViewportSize({width:1512,height:1100});await ev(()=>window.__editor.setState({stageView:{scale:null,ox:0,oy:0}}))
const persisted=await ev(()=>window.__editor.getState().clips),persistedHash=await hash(8);await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('09b-path',{create:true});await window.__folder.saveTo(dir);await window.__folder.openFrom(dir);await window.__persist.flush()});await page.reload();await page.waitForFunction(()=>window.__editor?.getState().clips.length===3);await modules();await settle()
ok(await hash(8)===persistedHash,'OPFS-папка и перезагрузка сохраняют кадр с фото, точкой и изгибом до байта')
ok(await ev(expected=>window.__editor.getState().clips.every((c,i)=>JSON.stringify(c.enter?.origin)===JSON.stringify(expected[i].enter?.origin)&&c.enter?.bend===expected[i].enter?.bend&&JSON.stringify(c.exit?.origin)===JSON.stringify(expected[i].exit?.origin)),persisted),'точки/изгибы обоих краёв прочитаны из документа без потерь')
const exported=await ev(async()=>{const S=window.__editor;S.setState({clips:S.getState().clips.map(c=>({...c,duration:.3}))});const frames=[0,3,8],expected=new Map(),got=new Map();for(const f of frames)expected.set(f,(await window.__frame.framePixels(f)).data);const proto=Object.getPrototypeOf(window.__comp),original=proto.render;proto.render=function(sc){const r=original.call(this,sc),f=Math.round(sc.time*30);if(this!==window.__comp&&frames.includes(f)){const gl=this.gl,a=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,a);this.three.resetState();got.set(f,a)}return r};try{const s=S.getState(),r=await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise;return !!r.blob?.size&&frames.every(f=>got.has(f)&&expected.get(f).every((v,i)=>got.get(f)[i]===v))}finally{proto.render=original}})
ok(exported,'три кадра настоящего MP4 до кодирования равны превью до байта')
ok(errors.length===0,'нет ошибок в консоли')
} finally { await app.close(); finish() }
