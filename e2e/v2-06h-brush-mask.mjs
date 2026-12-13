/// Кисть: независимые формулы капсул/CSG, настоящая мышь, данные проекта, общий рендер и экспорт.
import path from 'node:path'
import { finish, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
await page.evaluate(()=>performance.setResourceTimingBufferSize(5000))
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 100) => page.waitForTimeout(ms)
const mp = (m, k) => `mask:${m}.${k}`
const clip = id => ev(id => window.__editor.getState().clips.find(c => c.id === id), id)
const select = id => ev(id => window.__editor.getState().setSelection(id ? [id] : []), id)
const reset = async (size = [640, 360]) => {
  await ev(size => { const S = window.__editor; window.__playback.pause(); S.setState({ clips: [], subjects: [], selection: [], maskSel: null, fxEdit: null, lineTool: null, lineEdit: null, range: null, sectionOpen: {}, rowView: {}, graphOpen: false, keySelection: new Set(), space: { ...S.getState().space, mode: 'frame' }, stageView: { scale: null, ox: 0, oy: 0 } }); S.getState().setProject({ width: size[0], height: size[1], quality: 1, fps: 30, background: '#000000', motionBlur: false, trailFrames: 0 }); window.__playback.seek(0) }, size)
}
const shape = (extra = {}) => ev(extra => { const S = window.__editor, P = S.getState().project; const c = window.__project.newShapeClip(P, 0, { duration: 2 }, { fill: [1, 1, 1, 1], size: [P.width, P.height, 0], radius: 0, strokeWidth: 0, ...extra }); S.getState().addClip(c); return c.id }, extra)
const prop = (id, path, v, keys = []) => ev(({ id, path, v, keys }) => { const S = window.__editor, c = S.getState().clips.find(c => c.id === id); S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, v], i) => ({ id: `brush-${path}-${i}`, f, v, ease: { kind: 'linear' } })) } } }) }, { id, path, v, keys })
const patch = (id, m, p) => ev(({ id, m, p }) => window.__layerMasks.updateMask(id, m, p), { id, m, p })
const mask = async (id, strokes = [], values = {}, effect = null) => {
  const m = await ev(({ id, effect }) => window.__layerMasks.addMask(id, 'brush', { w: 640, h: 360 }, effect), { id, effect })
  await patch(id, m, { strokes })
  for (const k in values) await prop(id, mp(m, k), values[k])
  return m
}
const pixels = (pts, f = 0) => ev(async ({ pts, f }) => { const { data, W, H } = await window.__frame.framePixels(f); return pts.map(([x, y]) => [...data.slice(((H - 1 - y) * W + x) * 4, ((H - 1 - y) * W + x) * 4 + 4)]) }, { pts, f })
const hash = (f = 0) => ev(async f => { const a = (await window.__frame.framePixels(f)).data; return [...new Uint8Array(await crypto.subtle.digest('SHA-256', a))].join(',') }, f)
const stage = async pts => { const r = await page.locator('[data-stage-input]').boundingBox(); const P = await ev(() => window.__editor.getState().project); return pts.map(([x,y]) => [r.x + x * r.width / P.width, r.y + y * r.height / P.height]) }
const draw = async (pts, mods = []) => { for (const k of mods) await page.keyboard.down(k); const points = await stage(pts); await page.mouse.move(...points[0]); await page.mouse.down(); for (const p of points.slice(1)) await page.mouse.move(...p); await page.mouse.up(); for (const k of mods) await page.keyboard.up(k); await wait() }
const strokesOf = async (id, m) => (await clip(id)).masks.find(x => x.id === m).strokes
const smooth = v => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t) }
const cover = (d, f = 1) => Math.round(smooth(.5 - d / f) * 255)
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / (k || 1); return Math.min(a, b) - h * h * k / 4 }
const line = { pts: [-100.5, .5, 100.5, .5], size: 80 }
try {
if (process.env.STUDIOX_06H_BASELINE) {
  const old = await open({url:process.env.STUDIOX_06H_BASELINE})
  try {
    const compare = page => page.evaluate(async()=>{
      const S=window.__editor, frames=[]
      for(let i=0;i<12;i++){
        S.setState({clips:[],subjects:[],selection:[],maskSel:null});S.getState().setProject({width:640,height:360,quality:1,fps:30,motionBlur:false,background:'#102030'})
        const c=window.__project.newShapeClip(S.getState().project,0,{duration:2},{fill:[.8,.3,.6,1],size:[500,270,0],radius:16,rotation:i>=8?[15,35,20]:[0,0,0]});S.getState().addClip(c)
        const effect=i>=4&&i<8?window.__effects.addEffect(c.id,'dim'):null
        const kind=['rect','ellipse','linear','path'][i%4],m=window.__layerMasks.addMask(c.id,kind,{w:400,h:250},effect)
        window.__keys.writeProp(c.id,`mask:${m}.feather`,i%2?18:0)
        if(kind==='path'){window.__keys.writeProp(c.id,`mask:${m}.path`,[-140,-90,0,0,0,0,140,-60,0,0,0,0,90,90,0,0,0,0,-100,110,0,0,0,0]);window.__layerMasks.updateMask(c.id,m,{closed:true})}
        if(i>=8)window.__layerMasks.updateMask(c.id,m,{mode:'subtract',invert:i%2===0})
        for(const f of [0,15]){const {data}=await window.__frame.framePixels(f);frames.push([...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].join(','))}
      }
      return frames
    })
    const a=await compare(old.page),b=await compare(page)
    ok(a.length===24&&a.every((v,i)=>v===b[i]),'24 кадра старых масок слоя/эффекта/3D равны прошлому коммиту до байта')
  } finally {await old.close()}
}
section('GPU-растр против независимой формулы')
const oracle = await ev(async()=>{
  const S=window.__editor;S.setState({clips:[],subjects:[],selection:[],maskSel:null});S.getState().setProject({width:160,height:120,quality:1,fps:30,background:'#000000',motionBlur:false})
  const c=window.__project.newShapeClip(S.getState().project,0,{duration:1},{size:[160,120,0],radius:0,strokeWidth:0,fill:[1,1,1,1]});S.getState().addClip(c)
  const id=window.__layerMasks.addMask(c.id,'brush',{w:160,h:120})
  const strokes=[{pts:[-60,-32,30,-22,65,30],size:35},{pts:[-55,35,40,-20],size:29},{pts:[-12,-40,15,40],size:12,erase:true},{pts:[-20,-40,35,-25],size:16}]
  window.__layerMasks.updateMask(c.id,id,{strokes});window.__keys.writeProp(c.id,`mask:${id}.feather`,12);window.__keys.writeProp(c.id,`mask:${id}.expand`,5)
  const min=(a,b,k)=>{const h=Math.max(k-Math.abs(a-b),0)/(k||1);return Math.min(a,b)-h*h*k/4}
  const distance=(s,x,y)=>{let d=Infinity;for(let i=0;i<s.pts.length-2;i+=2){const p=s.pts,dx=p[i+2]-p[i],dy=p[i+3]-p[i+1],u=Math.max(0,Math.min(1,((x-p[i])*dx+(y-p[i+1])*dy)/(dx*dx+dy*dy)));d=Math.min(d,Math.hypot(x-p[i]-u*dx,y-p[i+1]-u*dy)-s.size/2)}return d}
  let worst=0
  for(const k of [0,24]){window.__keys.writeProp(c.id,`mask:${id}.fusion`,k);const {data,W,H}=await window.__frame.framePixels(0);for(let y=0;y<H;y++)for(let x=0;x<W;x++){let d=Infinity;for(const s of strokes){const v=distance(s,x-79.5,y-59.5);d=s.erase?-min(-d,v,k):min(d,v,k)}const t=Math.max(0,Math.min(1,.5+(-d+5)/12)),expected=Math.round(255*t*t*(3-2*t));worst=Math.max(worst,Math.abs(expected-data[((H-1-y)*W+x)*4]))}}
  return worst
})
ok(oracle<=1,`38 400 отсчётов GPU с обычным/плавным объединением и стиранием равны независимой формуле ±1 уровень (${oracle})`)
section('Капсулы, растушёвка и общие свойства')
await reset(); let id = await shape(), m = await mask(id, [line])
let p = await pixels([[320,180],[320,220],[320,222],[460,180],[462,180],[440,200]])
ok(p[0][0] === 255 && Math.abs(p[1][0] - 128) <= 1 && p[2][0] <= 1, `ось, край 40 и наружность 42: ${p.slice(0,3).map(p=>p[0])}`)
ok(Math.abs(p[3][0]-128)<=1 && p[4][0]<=1 && p[5][0]===255,'круглые концы капсулы по расстоянию до конца отрезка')
await prop(id, mp(m,'feather'),20)
const ys = [208,212,216,220,224,228,232], profile = (await pixels(ys.map(y=>[320,y]))).map(p=>p[0])
ok(profile.every((p,i)=>Math.abs(p-cover(ys[i]-220,20))<=1),`растушёвка 20 по smoothstep: ${profile}`)
await patch(id,m,{enabled:false})
const ellipse = await ev(id=>window.__layerMasks.addMask(id,'ellipse',{w:160,h:160}),id)
await prop(id,mp(ellipse,'center'),[.5,.5,0]);await prop(id,mp(ellipse,'size'),[80,80,0]);await prop(id,mp(ellipse,'feather'),20)
const ep = (await pixels(ys.map(y=>[320,y]))).map(p=>p[0])
ok(ep.every((p,i)=>Math.abs(p-profile[i])<=2),'поперечный профиль равен эллипсу того же диаметра ±2 уровня')
await ev(({id,ellipse})=>window.__layerMasks.removeMask(id,ellipse),{id,ellipse});await patch(id,m,{enabled:true})
await prop(id,mp(m,'feather'),0);await prop(id,mp(m,'expand'),10);await prop(id,mp(m,'opacity'),.4)
p=await pixels([[320,220],[320,230],[320,232]])
ok(Math.abs(p[0][0]-102)<=1&&Math.abs(p[1][0]-51)<=1&&p[2][0]<=1,'расширение 10 и непрозрачность 40% по формуле')
await patch(id,m,{invert:true});p=await pixels([[320,180],[320,300]])
ok(p[0][0]===0&&Math.abs(p[1][0]-102)<=1,'инверсия сохраняет непрозрачность')
await prop(id,mp(m,'opacity'),1);await prop(id,mp(m,'expand'),0);await patch(id,m,{invert:false,strokes:[]})
ok((await pixels([[320,180]]))[0][0]===0,'пустая кисть скрывает слой; старый проект без strokes открывается пустым')

section('Ровно, Как вода, стирание и ключи')
const parallel=[{pts:[-140,-49.5,140,-49.5],size:80},{pts:[-140,50.5,140,50.5],size:80}]
await patch(id,m,{strokes:parallel});p=await pixels([[320,180]])
ok(p[0][0]===0,'зазор 20 при обычном объединении прозрачен')
await prop(id,mp(m,'fusion'),40);p=await pixels([[320,180]])
ok(Math.abs(p[0][0]-cover(smin(10,10,40)))<=1,`слияние 40: середина по smin = 0, альфа 0,5 (${p[0][0]})`)
await prop(id,mp(m,'fusion'),60);p=await pixels([[320,180]])
ok(p[0][0]===255,'слияние 60 заполняет перемычку целиком')
const cross=[{pts:[-140,.5,140,.5],size:80},{pts:[.5,-140,.5,140],size:80}]
await patch(id,m,{strokes:cross});await prop(id,mp(m,'fusion'),40)
const xy=Array.from({length:20},(_,i)=>[360+i,220+i]);p=await pixels(xy)
ok(p.every((v,i)=>Math.abs(v[0]-cover(smin(i,i,40)))<=1),'скругление внутреннего угла пересечения по независимой формуле ±1 уровень')
await patch(id,m,{strokes:[...cross,{pts:[-130,.5,130,.5],size:20,erase:true}]})
ok((await pixels([[320,180],[320,205]]))[0][0]===0,'стирающий мазок вычитает по оси и при плавном слиянии')
await patch(id,m,{strokes:parallel});await prop(id,mp(m,'feather'),20);await prop(id,mp(m,'fusion'),0,[[0,0],[30,60]])
const keyAlphas=[];for(const f of [0,15,30])keyAlphas.push((await pixels([[320,180]],f))[0][0])
ok(keyAlphas.every((a,i)=>Math.abs(a-cover(smin(10,10,i*30),20))<=1),`ключи слияния: 0/15/30 по формуле (${keyAlphas})`)

section('Настоящая мышь и настройки инструмента')
await reset([1280,720]);id=await shape({size:[1000,600,0]});await select(id);await wait(200)
await page.locator('[data-mask-tools=layer] [data-mask-add=brush]').click();m=(await clip(id)).masks[0].id
await ev(()=>{window.__editor.setState({brushSize:80,brushSmooth:.5});window.__history.resetHistory()})
await draw([[350,330],[450,330],[550,330],[650,330]])
let strokes=await strokesOf(id,m)
ok(strokes.length===1&&strokes[0].size===80&&Math.abs(strokes[0].pts[0]+290)<=1&&Math.abs(strokes[0].pts.at(-2)-10)<=1,'мышь сохраняет один сглаженный мазок в координатах слоя')
await ev(()=>window.__history.undo());ok((await strokesOf(id,m)).length===0,'один мазок отменяется одним шагом');await ev(()=>window.__history.redo())
await page.keyboard.down('Shift');await page.mouse.click(...(await stage([[800,420]]))[0]);await page.keyboard.up('Shift');await wait()
strokes=await strokesOf(id,m);const straight=strokes[1].pts
ok(strokes.length===2&&Math.hypot(straight[0]-10,straight[1]+30)<1&&Math.hypot(straight.at(-2)-160,straight.at(-1)-60)<1&&Array.from({length:straight.length/2},(_,i)=>Math.abs((straight[i*2]-10)*90-(straight[i*2+1]+30)*150)).every(d=>d<.2),'⇧-клик соединяет конец прошлого мазка прямой')
await draw([[450,300],[450,360]],['Alt']);strokes=await strokesOf(id,m)
ok(strokes.length===3&&strokes[2].erase&&(await pixels([[450,330]]))[0][0]===0,'⌥ мышью записывает стирание и вырезает середину мазка')
const beforeSize=await ev(()=>window.__editor.getState().brushSize)
await ev(()=>window.__editor.setState({brushSize:1}))
await page.keyboard.press('BracketRight')
ok(await ev(()=>window.__editor.getState().brushSize)===2,'маска: ] увеличивает даже минимальный размер кисти')
await page.keyboard.press('BracketLeft')
ok(await ev(()=>window.__editor.getState().brushSize)===1,'маска: [ уменьшает кисть до одного пикселя')
await ev(brushSize=>window.__editor.setState({brushSize}),beforeSize)
await page.keyboard.down('BracketRight');await page.keyboard.up('BracketRight');await wait(30)
const bigger=await ev(()=>window.__editor.getState().brushSize)
await page.keyboard.down('BracketLeft');await page.keyboard.up('BracketLeft')
// key — русская буква, физический code остаётся BracketRight.
await ev(()=>{document.querySelector('[data-brush-surface]').dispatchEvent(new KeyboardEvent('keydown',{key:'ъ',code:'BracketRight',bubbles:true}))})
ok(bigger===Math.round(beforeSize*1.2)&&(await ev(()=>window.__editor.getState().brushSize))===bigger&&(await strokesOf(id,m))[0].size===80,'[ ] и русский key с физическим code меняют только размер следующего мазка')
await prop(id,mp(m,'feather'),30);await page.mouse.move(...(await stage([[700,300]]))[0]);await page.keyboard.down('Alt');await wait()
ok(await page.locator('[data-brush-cursor]').count()===1&&await page.locator('[data-brush-feather]').count()===1&&await page.locator('[data-brush-erase]').count()===1&&await ev(()=>[...document.querySelectorAll('[data-brush-fields] [data-prop-label]')].every(e=>e.scrollWidth<=e.clientWidth)),'курсор, второй круг растушёвки и минус видны; все подписи карточки помещаются целиком')
await shot('v2-06h-cursor-card');await page.locator(`[data-mask="${m}"]`).screenshot({path:path.join(OUT,'v2-06h-card-close.png')});await page.keyboard.up('Alt')
await page.locator('[data-brush-intersections]').selectOption('water')
ok((await clip(id)).props[mp(m,'fusion')].v===24,'Как вода включает слияние 24')
await ev(()=>window.__history.checkpoint());await page.locator('[data-brush-clear]').click();ok((await strokesOf(id,m)).length===0,'Очистить убирает все мазки');await ev(()=>window.__history.undo());ok((await strokesOf(id,m)).length===3,'Очистить отменяется одним шагом')
// Как у траектории 09b: скрытие инструмента посреди жеста обязано отпустить историю.
const cancelPoints=await stage([[720,330],[760,330]])
await page.mouse.move(...cancelPoints[0]);await page.mouse.down();await page.mouse.move(...cancelPoints[1]);await wait()
const liveStrokeCount=(await strokesOf(id,m)).length
await ev(()=>window.__playback.play());await wait(80);await page.mouse.up();await ev(()=>{window.__playback.pause();window.__playback.seek(0)})
await ev(id=>{window.__keys.writeProp(id,'opacity',.6);window.__history.checkpoint();window.__history.undo()},id)
const afterCancel=await clip(id)
await ev(()=>window.__history.undo())
ok(liveStrokeCount===4&&afterCancel.props.opacity.v===1&&afterCancel.masks[0].strokes.length===4&&(await strokesOf(id,m)).length===3,'живой след уже в данных; воспроизведение во время мазка освобождает историю: следующая правка и мазок отменяются отдельно')
const jitter=Array.from({length:81},(_,i)=>[330+i*6,420+30*Math.sin(i*.065)+6*Math.sin(i*2.41)])
await prop(id,mp(m,'feather'),0);await prop(id,mp(m,'fusion'),0)
await ev(()=>window.__editor.setState({brushSize:32,brushSmooth:0}));await draw(jitter)
const raw=(await strokesOf(id,m)).at(-1).pts
await ev(()=>window.__editor.setState({brushSmooth:1}));await draw(jitter)
const smoothed=(await strokesOf(id,m)).at(-1).pts
const turn=p=>{let a=0;for(let i=4;i<p.length;i+=2){const u=Math.atan2(p[i-1]-p[i-3],p[i-2]-p[i-4]),v=Math.atan2(p[i+1]-p[i-1],p[i]-p[i-2]);a+=Math.abs(Math.atan2(Math.sin(v-u),Math.cos(v-u)))}return a}
ok(turn(raw)>15&&turn(smoothed)<turn(raw)/4,`плавность 100% уменьшает суммарный поворот: ${turn(raw).toFixed(2)} → ${turn(smoothed).toFixed(2)}`)
await page.keyboard.press('Escape');ok((await ev(()=>window.__editor.getState().maskSel))===null&&await page.locator('[data-brush-cursor]').count()===0,'Esc закрывает правку и курсор')
await ev(({id,m})=>window.__layerMasks.selectMask(id,m),{id,m});await wait();await page.mouse.click(...(await stage([[30,30]]))[0]);ok((await ev(()=>window.__editor.getState().maskSel))===null,'клик вне плоскости слоя закрывает рисование')

section('3D, эффект, корректирующий, папка и слой Маска')
await reset();id=await shape({size:[500,300,0],rotation:[18,35,12]});m=await mask(id);await select(id);await wait(200)
// Проекция выбранных точек плоскости независима от обработки кисти.
const projected=await ev(async id=>{const url=performance.getEntriesByType('resource').map(e=>e.name).find(n=>n.includes('/src/lib/layerOverlay.ts'));const o=await import(url);const frame=o.frameOf(window.__editor.getState().clips.find(c=>c.id===id),o.stageBoxes(),window.__editor.getState().project);const s=window.__editor.getState(),view={pose:window.__space.framePose(s.project),project:s.project};return [[-90,0],[90,0]].map(p=>o.toStage(frame,view,...p))},id)
await draw(projected);strokes=await strokesOf(id,m)
ok(strokes.length===1&&Math.hypot(strokes[0].pts[0]+90,strokes[0].pts[1])<1&&Math.hypot(strokes[0].pts.at(-2)-90,strokes[0].pts.at(-1))<1,'мазок на наклонённом 3D-слое совпадает с курсором ±1 единица слоя')
await reset();id=await shape({size:[240,360,0]});const fx=await ev(id=>window.__effects.addEffect(id,'gaussBlur'),id);await prop(id,`fx:gaussBlur:${fx}.amount`,18);await prop(id,`fx:gaussBlur:${fx}.repeat`,0)
m=await mask(id,[{pts:[-100,.5,100,.5],size:100}],{},fx)
const maskedBlur=await pixels([[205,180],[205,40],[320,180]])
await patch(id,m,{enabled:false});const fullBlur=await pixels([[205,180],[205,40],[320,180]])
ok(Math.abs(maskedBlur[0][0]-fullBlur[0][0])<=1&&maskedBlur[0][0]>0&&maskedBlur[0][0]<255&&maskedBlur[1][0]===255&&fullBlur[1][0]<255&&maskedBlur[2][0]===255,'размытие под кистью равно полному размытию; снаружи кисти исходный резкий край')
await reset();await shape();const aid=await ev(()=>{const S=window.__editor,c=window.__project.newAdjustClip(S.getState().project,0,{duration:2});S.getState().addClip(c);return c.id});const afx=await ev(id=>window.__effects.addEffect(id,'dim'),aid);await prop(aid,`fx:dim:${afx}.amount`,1);m=await mask(aid,[line]);p=await pixels([[320,180],[320,300]])
ok(p[0][0]===0&&p[1][0]===255,'корректирующий с кистью меняет кадр только под мазком')
await reset();id=await shape();const mid=await ev(()=>window.__layerMasks.addMaskLayer());await ev(id=>{const c=window.__editor.getState().clips.find(c=>c.id===id);for(const m of c.masks)window.__layerMasks.removeMask(id,m.id)},mid);m=await mask(mid,[line]);const track=(await clip(mid)).track;await ev(({id,track})=>window.__layerMasks.setMatte([id],track),{id,track});p=await pixels([[320,180],[320,300]])
ok(p[0][0]===255&&p[1][0]===0,'кисть слоя Маска ограничивает другой слой')
await reset();id=await shape();const gid=await ev(id=>{const S=window.__editor;S.getState().setSelection([id]);window.__groups.groupSelection();return S.getState().selection.at(-1)},id);m=await mask(gid,[line]);p=await pixels([[320,180],[320,300]])
ok(p[0][0]===255&&p[1][0]===0,'кисть папки работает в координатах кадра')

section('Монтаж, сохранение, качество и настоящий экспорт')
await reset([1920,1080]);id=await shape();m=await mask(id,[{pts:[-500,.5,500,.5],size:80}]);await select(id)
const original=await hash();await ev(()=>window.__cuts.duplicateForDrag(window.__editor.getState().selection.at(-1)));const copies=await ev(()=>window.__editor.getState().clips)
ok(copies.length===2&&JSON.stringify(copies[0].masks)===JSON.stringify(copies[1].masks),'копия сохраняет все векторные мазки')
await ev(({id})=>{window.__editor.setState({clips:window.__editor.getState().clips.filter(c=>c.id===id)});window.__editor.getState().setSelection([id]);window.__playback.seek(1);window.__cuts.splitAtPlayhead()}, {id})
const split=await ev(()=>window.__editor.getState().clips)
ok(split.length===2&&JSON.stringify(split[0].masks)===JSON.stringify(split[1].masks),'разрез сохраняет мазки обеим частям')
await ev(()=>window.__editor.getState().setSelection(window.__editor.getState().clips.map(c=>c.id)));await ev(()=>window.__cuts.joinSelected());ok((await ev(()=>window.__editor.getState().clips)).length===1&&await hash()===original,'склейка возвращает прежний кадр до байта')
const h1=await hash();await ev(()=>window.__playback.seek(1.4));const h2=await hash();ok(h1===h2&&h1===await hash(),'повтор кадра и прыжок по времени детерминированы до байта')
await ev(()=>window.__editor.getState().setProject({quality:2}));p=await pixels([[1920,1080],[1920,1160],[1920,1161],[1920,1162]])
// При ×2 край y=580,5 лежит между центрами 580,25 и 580,75: покрытие этих двух отсчётов 1 и 0.
ok(p[0][0]===255&&p[1][0]===cover(-.25,.5)&&p[2][0]===cover(.25,.5)&&p[3][0]===0,`4K: та же геометрия, переход края вдвое уже в единицах слоя (${p.map(p=>p[0])})`)
await ev(()=>window.__editor.getState().setProject({quality:1}));const savedClips=await ev(()=>window.__editor.getState().clips)
await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('06h-brush',{create:true});await window.__folder.saveTo(dir);await window.__folder.openFrom(dir);await window.__persist.flush()});await page.reload();await page.waitForFunction(()=>window.__editor?.getState().clips.length===1&&!!window.__frame)
const revivedClips=await ev(()=>window.__editor.getState().clips), persistedHash=await hash()
const differences=(a,b,path='')=>{if(typeof a!==typeof b)return [path];if(a&&typeof a==='object')return [...new Set([...Object.keys(a),...Object.keys(b??{})])].flatMap(k=>differences(a[k],b?.[k],path+'.'+k));return a===b?[]:[`${path}: ${a} → ${b}`]}
const persistedDiff=differences(savedClips,revivedClips)
ok(persistedDiff.length===0&&persistedHash===h1,`настоящая OPFS-папка и перезагрузка сохраняют мазки и кадр до байта (${persistedDiff.join('; ')}, pixels=${persistedHash===h1})`)
ok(await ev(()=>window.__editor.getState().brushSmooth===1&&window.__editor.getState().brushSize===32),'размер и плавность кисти сохраняются между сессиями')
await reset();await importFile(page,fixtures().video,1);id=(await ev(()=>window.__editor.getState().clips))[0].id
// Исходное видео вписано в кадр; мазок в его собственных единицах.
const videoBefore=await pixels([[320,180],[320,50]],15);m=await mask(id,[{pts:[-180,.5,180,.5],size:120}]);p=await pixels([[320,180],[320,50]],15)
ok(p[0].every((v,i)=>v===videoBefore[0][i])&&p[1][0]===0&&p[1][1]===0&&p[1][2]===0,'настоящий кадр видео: под мазком исходный пиксель, снаружи фон')
await patch(id,m,{strokes:parallel});await prop(id,mp(m,'feather'),20);await prop(id,mp(m,'fusion'),0,[[0,0],[8,60]])
const exported=await ev(async()=>{const S=window.__editor;S.setState({clips:S.getState().clips.map(c=>({...c,duration:.3}))});const frames=[0,3,8],expected=new Map(),got=new Map();for(const f of frames)expected.set(f,(await window.__frame.framePixels(f)).data);const proto=Object.getPrototypeOf(window.__comp),original=proto.render;proto.render=function(sc){const r=original.call(this,sc),f=Math.round(sc.time*30);if(this!==window.__comp&&frames.includes(f)){const gl=this.gl,a=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,a);this.three.resetState();got.set(f,a)}return r};try{const s=S.getState(),r=await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise;return !!r.blob?.size&&frames.every(f=>got.has(f)&&expected.get(f).every((v,i)=>got.get(f)[i]===v))}finally{proto.render=original}})
ok(exported,'три кадра настоящего MP4 с ключами слияния до кодирования равны превью до байта; курсор в экспорт не попадает')

section('Фото и интерфейс')
await reset([1280,720]);await importFile(page,path.join(process.cwd(),'e2e/fixtures/photo.jpg'),1);id=(await ev(()=>window.__editor.getState().clips))[0].id
await prop(id,'scale',[.8,.8,1]);m=await mask(id,[{pts:[-600,-100,-100,-100],size:220},{pts:[-600,160,-100,160],size:220},{pts:[100,-220,300,180,550,-200],size:160}]);await select(id);await wait(200)
await shot('v2-06h-photo-exact');await hookPng(page,0,path.join(OUT,'v2-06h-photo-exact-frame.png'));await prop(id,mp(m,'fusion'),120);await shot('v2-06h-photo-water');await hookPng(page,0,path.join(OUT,'v2-06h-photo-water-frame.png'));await prop(id,mp(m,'feather'),50);await patch(id,m,{strokes:[...(await strokesOf(id,m)),{pts:[-350,-300,-350,300],size:80,erase:true}]});await page.mouse.move(...(await stage([[420,280]]))[0]);await shot('v2-06h-photo-erase-feather');await hookPng(page,0,path.join(OUT,'v2-06h-photo-frame.png'))
await page.setViewportSize({width:1024,height:700});await wait();await page.locator('[data-brush-fields]').scrollIntoViewIfNeeded();await shot('v2-06h-narrow-scroll')
ok(errors.length===0,`нет ошибок консоли Chrome/Metal${errors.length?': '+errors.join(' | '):''}`)
} finally { await app.close() }
finish()
