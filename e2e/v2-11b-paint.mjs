// Этап 11b: цвет по формуле, прежние кадры, геометрия отдельно от окраски, UI и настоящий экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, errors, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], assets: {}, subjects: [], selection: [], rowView: {}, sectionOpen: {}, keySelection: new Set(), range: null, fxEdit: null, maskSel: null, graphOpen: false, animPreview: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const shape = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, c = window.__project.newShapeClip(S.getState().project, 0, { duration: 1, ...extra }, { size: [400, 200, 0], radius: 0, fill: [1, 0, 0, 1], ...values })
  S.getState().addClip(c); return c.id
}, { values, extra })
const text = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, c = window.__project.newTextClip(S.getState().project, 0, { duration: 1, fontFamily: 'Arial', text: 'ШИРИНА', ...extra }, { fontSize: 80, ...values })
  S.getState().addClip(c); return c.id
}, { values, extra })
const get = id => ev(id => window.__editor.getState().clips.find(c => c.id === id), id)
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const prop = (id, path, v, keys = []) => ev(({ id, path, v, keys }) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, v], i) => ({ id: path + i, f, v, ease: { kind: 'linear' } })) } } })
}, { id, path, v, keys })
const mode = (id, side, mode) => ev(async ({ id, side, mode }) => (await import('/src/lib/paintActions.ts')).setPaintMode(id, side, mode), { id, side, mode })
const on = (id, side, on) => ev(async ({ id, side, on }) => (await import('/src/lib/paintActions.ts')).setPaintOn(id, side, on), { id, side, on })
const gradient = async (id, side = 'fill', kind = 'linear', colors = [[1,0,0,1],[0,0,1,1]]) => {
  await mode(id, side, kind)
  const stops = (await get(id))[side + 'Paint'].stops
  for (const [i,s] of stops.entries()) await prop(id, `paint:${side}:${s.id}.color`, colors[i] ?? colors.at(-1))
  return stops
}
const snap = (n = 0) => ev(async n => { window.__paintPixels = await window.__frame.framePixels(n) }, n)
const pixels = points => ev(points => {
  const { data, W, H } = window.__paintPixels
  return points.map(([x,y]) => { const i = ((H - 1 - y) * W + x) * 4; return Array.from(data.slice(i,i+4)) })
}, points)
const rgb = (p, want) => want.every((v,i) => Math.abs(p[i]-v) <= 1)
const hash = (n = 0) => ev(async n => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const png = async (name, n = 0) => fs.writeFileSync(path.join(OUT, name+'.png'), Buffer.from(await ev(n => window.__frame.framePng(n), n), 'base64'))
const select = id => ev(id => window.__editor.getState().setSelection([id]), id)

try {
section('Chrome: пунктир на внутренних и наружных контурах текста')
const probe = await ev(() => {
  const c = new OffscreenCanvas(330,220), x = c.getContext('2d', {willReadFrequently:true})
  x.font = '160px Arial'; x.textBaseline = 'top'; x.strokeStyle = '#fff'; x.lineWidth = 1
  x.setLineDash([8,100000]); x.strokeText('OO', 20,20)
  const a = x.getImageData(0,0,330,220).data, seen = new Set(), islands=[]
  for(let y=0;y<220;y++)for(let xx=0;xx<330;xx++) {
    const j=y*330+xx
    if(!a[j*4+3] || seen.has(j))continue
    const stack=[j]; seen.add(j);let count=0
    while(stack.length){const v=stack.pop();count++;const vx=v%330,vy=Math.floor(v/330)
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const nx=vx+dx,ny=vy+dy,k=ny*330+nx;if(nx>=0&&nx<330&&ny>=0&&ny<220&&a[k*4+3]&&!seen.has(k)){seen.add(k);stack.push(k)}}
    }islands.push(count)
  }return islands
})
ok(probe.length===4 && probe.every(n=>n>5), `пунктир перезапускается на четырёх контурах двух O: ${probe}`)

section('Старый документ и прежние пиксели')
await reset()
const model = await ev(async () => {
  const {reviveClip}=await import('/src/lib/persist/doc.ts'), P=window.__editor.getState().project
  const c=window.__project.newShapeClip(P,0,{}, {strokeWidth:12});delete c.fillPaint;delete c.strokePaint;delete c.strokeDir
  const keyed=reviveClip({...c,props:{...c.props,strokeWidth:{v:0,keys:[{id:'old-key',f:10,v:5}]}}},P)
  const old=reviveClip(c,P), zero=reviveClip({...c,props:{...c.props,strokeWidth:{v:0,keys:[]}}},P)
  const broken=reviveClip({...c,fillPaint:{mode:'linear',on:true,stops:[{id:'x'},{id:'x'}]}},P)
  const capped=reviveClip({...c,fillPaint:{mode:'linear',on:true,stops:Array.from({length:12},(_,i)=>({id:'stop'+i}))}},P)
  return {old,zero,broken,capped,keyed}
})
ok(model.old.fillPaint.mode==='solid' && model.old.strokePaint.on && model.keyed.strokePaint.on && !model.zero.strokePaint.on && model.broken.fillPaint.mode==='solid' && model.old.props.strokeEnd.v===1 && model.capped.fillPaint.stops.length===8, 'старые слои получают сплошной цвет и прежние ключи; повреждённый градиент безопасен')
if (process.env.STUDIOX_PAINT_BASELINE) {
const old = await open({url: process.env.STUDIOX_PAINT_BASELINE})
try {
  const scene = async p => p.evaluate(async () => {
    const S=window.__editor;S.setState({clips:[],subjects:[],assets:{},selection:[]});S.getState().setProject({width:640,height:360,quality:1,fps:30,motionBlur:false,background:'#19334d'})
    for(let i=0;i<3;i++)S.getState().addClip(window.__project.newShapeClip(S.getState().project,0,{id:'rect'+i},{size:[170,110,0],position:[120+i*180,100,0],rotation:[i*7,i*13,i*19],radius:i*14,strokeWidth:i*4,fill:[.2,.7,.4,.3+i*.3],stroke:[1,.3,.6,.7]}))
    const c=window.__project.newTextClip(S.getState().project,0,{id:'oldtext',text:'Буквы Ω',fontFamily:'Arial',duration:1},{fontSize:60,position:[320,250,0],textColor:[.3,.7,.9,.8],strokeWidth:4,strokeColor:[1,.2,.4,.5]})
    c.enter=(await import('/src/lib/enterExit.ts')).makeAnim('text-rise')
    S.getState().addClip(c)
    const {ensureFonts}=await import('/src/lib/text.ts');await ensureFonts(S.getState().clips)
    const hashes=[]
    for(const n of [0,7,15,29]){const {data}=await window.__frame.framePixels(n);hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join(','))}return hashes
  })
  ok(JSON.stringify(await scene(old.page))===JSON.stringify(await scene(page)), 'сплошной текст и SDF-прямоугольники с 3D/альфой/скруглениями совпали с исходной версией до байта')
} finally {await old.close()}
}

section('Три градиента: значения sRGB по координатам рамки')
await reset();let id=await shape();let stops=await gradient(id)
await snap();let p=await pixels([[220,180],[320,180],[420,180]])
ok(p.every((v,i)=>rgb(v,[255*(.75-i*.25-.00125),0,255*(.25+i*.25+.00125)])), `линейный: ${JSON.stringify(p)}`)
await prop(id,'rotation',[0,0,90]);await prop(id,'scale',[.5,.5,1]);await snap();p=await pixels([[320,130],[320,180],[320,230]])
ok(p.every((v,i)=>rgb(v,[255*(.75-i*.25-.0025),0,255*(.25+i*.25+.0025)])), 'поворот 90° и масштаб 50% сохраняют локальные координаты градиента')
await prop(id,'rotation',[0,0,0]);await prop(id,'scale',[1,1,1]);await mode(id,'fill','radial');await snap();p=await pixels([[320,180],[420,180],[320,230]])
ok(p.every((v,i)=>{const d=i===0?Math.hypot(.5/200,.5/100):i===1?Math.hypot(100.5/200,.5/100):Math.hypot(.5/200,50.5/100);return rgb(v,[255*(1-d),0,255*d])}), `радиальный: ${JSON.stringify(p)}`)
await mode(id,'fill','conic');await snap();p=await pixels([[420,180],[320,230],[220,180],[320,130]])
ok(p.every((v,i)=>{const [x,y]=[[100.5/400,.5/200],[.5/400,50.5/200],[-99.5/400,.5/200],[.5/400,-49.5/200]][i];const t=(Math.atan2(y,x)/(2*Math.PI)+1)%1;return rgb(v,[255*(1-t),0,255*t])}), 'угловой: четыре направления и безопасный центр')
await mode(id,'fill','linear');await prop(id,`paint:fill:${stops[0].id}.color`,[1,0,0,0]);await snap();p=await pixels([[320,180]])
ok(rgb(p[0],[0,0,255*.50125]), 'прозрачная красная точка не даёт красного ореола: premultiplied sRGB')
await png('v2-11b-alpha-gradient')
await prop(id,`paint:fill:${stops[0].id}.color`,[1,0,0,1]);await mode(id,'fill','solid');await prop(id,'fill',[1,0,0,1]);const neutral=await hash();await mode(id,'fill','linear');await prop(id,`paint:fill:${stops[1].id}.color`,[1,0,0,1])
const same=await hash()===neutral
await ev(async()=>window.__paintNeutral=await window.__frame.framePixels(0));await prop(id,`paint:fill:${stops[1].id}.color`,[1,0,.00001,1])
const tiny=await ev(async()=>{const a=window.__paintNeutral.data,b=(await window.__frame.framePixels(0)).data;let max=0;for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]));return max})
ok(same && tiny<=1, 'одинаковые точки нейтральны до байта; почти нейтральный шейдер укладывается в один уровень округления')

section('Покрытие отдельно от цвета и прорисовка')
await reset();id=await shape({strokeWidth:10,stroke:[0,1,0,1]},{geom:{kind:'ellipse'}});stops=await gradient(id)
const cache=await ev(async ({id,stops})=>{
 const {FrameRenderer}=await import('/src/render/FrameRenderer.ts'),S=window.__editor,r=new FrameRenderer(new OffscreenCanvas(640,360))
 const render=t=>{const s=S.getState();r.render({project:s.project,clips:s.clips,subjects:[],assets:{},time:t,W:640,H:360,video:()=>null})}
 try{const c=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{props:{...c.props,[`paint:fill:${stops[0].id}.color`]:{v:[1,0,0,1],keys:[{id:'a',f:0,v:[1,0,0,1],ease:{kind:'linear'}},{id:'b',f:30,v:[0,1,0,1],ease:{kind:'linear'}}]}}});render(0);const first=r.stats.shapeRasters;for(let i=1;i<=30;i++)render(i/30);return {first,last:r.stats.shapeRasters,type:r.shapes.get(id).rt.texture.type}}finally{r.dispose()}
},{id,stops})
ok(cache.first===1 && cache.last===1 && cache.type===1016, `31 кадр цвета точки, один растр и HalfFloat: ${JSON.stringify(cache)}`)
await on(id,'fill',false);await snap();p=await pixels([[320,180],[520,180]])
ok(rgb(p[0],[0,0,0]) && rgb(p[1],[0,255,0]), 'только обводка: пустой центр и зелёный край')
await on(id,'stroke',false);await on(id,'fill',true);await snap();p=await pixels([[320,180],[523,180]])
ok(p[0][0]+p[0][1]+p[0][2]>=254 && rgb(p[1],[0,0,0]), 'только заливка: обводка выключена, градиент остаётся')
await reset();id=await shape({size:[200,100,0],strokeWidth:10,stroke:[0,1,0,1]});await on(id,'fill',false);await prop(id,'strokeEnd',.5);await snap();p=await pixels([[370,130],[420,180],[270,130],[220,180]])
const area=await ev(()=>{let sum=0;const {data}=window.__paintPixels;for(let i=1;i<data.length;i+=4)sum+=data[i]/255;return sum})
// Площадь 300×10; два сглаженных торца могут занимать не более двух толщин обводки.
ok(rgb(p[0],[0,255,0]) && rgb(p[1],[0,255,0]) && rgb(p[2],[0,0,0]) && rgb(p[3],[0,0,0]) && Math.abs(area-3000)<=20, `Конец 50% от середины верха: правая половина контура, половина периметра × толщина = ${area}`)
await png('v2-11b-half-contour')
await patch(id,{strokeDir:'x'});await snap();p=await pixels([[270,130],[370,130],[220,180],[420,180]])
ok(rgb(p[0],[0,255,0]) && rgb(p[1],[0,0,0]) && rgb(p[2],[0,255,0]) && rgb(p[3],[0,0,0]), 'слева направо: обводка режется по середине рамки, заливка независима')
await patch(id,{strokeDir:'path',geom:{kind:'ellipse'}});await snap();p=await pixels([[320,230],[320,130]])
const halfEllipse=rgb(p[0],[0,255,0]) && rgb(p[1],[0,0,0])
await patch(id,{geom:{kind:'path',id:'trim-path',d:'M0 0 H100 V100 H0 Z',vb:[0,0,100,100]}});await snap();p=await pixels([[320,130],[420,180],[320,230],[220,180]])
const halfPath=rgb(p[0],[0,255,0]) && rgb(p[1],[0,255,0]) && rgb(p[2],[0,0,0]) && rgb(p[3],[0,0,0])
await prop(id,'size',[400,200,0]);await prop(id,'strokeEnd',.25)
await patch(id,{geom:{kind:'path',id:'two-contours',d:'M0 0 H100 V100 H0 Z M200 0 H300 V100 H200 Z',vb:[0,0,300,100]}});await snap();p=await pixels([[180,80],[253,180],[220,280],[120,180]])
ok(halfEllipse && halfPath && rgb(p[0],[0,255,0]) && rgb(p[1],[0,0,0]) && rgb(p[2],[0,0,0]) && rgb(p[3],[0,0,0]), 'длина эллипса и растянутых SVG; пробел между подконтурами не считается штрихом')
await prop(id,'size',[200,100,0]);await prop(id,'strokeEnd',.5);await patch(id,{geom:{kind:'ellipse'}})
await prop(id,'strokeOffset',.5);await snap();p=await pixels([[320,230],[320,130]])
ok(rgb(p[0],[0,0,0]) && rgb(p[1],[0,255,0]), 'сдвиг 50% переносит штрих на другую половину контура')
await prop(id,'strokeStart',.7);await prop(id,'strokeEnd',.3);await snap();p=await pixels([[320,230],[320,130]])
ok(p.every(v=>rgb(v,[0,0,0])), 'конец раньше начала: пустая обводка без NaN')

section('Текст и его анимации')
await reset();id=await text();stops=await gradient(id)
const textCheck=await ev(async id=>{
 const {FrameRenderer}=await import('/src/render/FrameRenderer.ts'), S=window.__editor,r=new FrameRenderer(new OffscreenCanvas(640,360))
 const s=S.getState();try{r.render({project:s.project,clips:s.clips,subjects:[],assets:{},time:0,W:640,H:360,video:()=>null});const t=r.texts.get(id);const {data,W,H}=await window.__frame.framePixels(0);let count=0,max=0
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=((H-1-y)*W+x)*4;if(data[i]+data[i+2]!==255)continue;const a=.5+(x+.5-320)/t.boxW;max=Math.max(max,Math.abs(data[i]-Math.round(255*(1-a))),Math.abs(data[i+2]-Math.round(255*a)));count++}return {count,max}
 }finally{r.dispose()}
},id)
ok(textCheck.count>2000 && textCheck.max<=1, `текст окрашен по той же формуле рамки: ${JSON.stringify(textCheck)}`)
const textCache=await ev(async ({id,stops})=>{
 const {FrameRenderer}=await import('/src/render/FrameRenderer.ts'),S=window.__editor,r=new FrameRenderer(new OffscreenCanvas(640,360));const c=S.getState().clips.find(c=>c.id===id)
 S.getState().updateClip(id,{props:{...c.props,[`paint:fill:${stops[0].id}.color`]:{v:[1,0,0,1],keys:[{id:'ta',f:0,v:[1,0,0,1],ease:{kind:'linear'}},{id:'tb',f:30,v:[0,1,0,1],ease:{kind:'linear'}}]}}})
 try{for(let i=0;i<=30;i++){const s=S.getState();r.render({project:s.project,clips:s.clips,subjects:[],assets:{},time:i/30,W:640,H:360,video:()=>null})}return r.stats.textRasters}finally{r.dispose()}
},{id,stops})
ok(textCache===1,'31 кадр градиента текста не перерисовывает глифы')
await prop(id,'strokeWidth',3);await gradient(id,'stroke','radial',[[1,1,1,1],[0,1,1,1]]);await on(id,'fill',false);await prop(id,'strokeEnd',.5);await png('v2-11b-text-path')
await select(id)
const paletteHidden=await page.locator('[data-quick-colors]').count()===0
const textArea=await ev(async()=>{
 const {FrameRenderer}=await import('/src/render/FrameRenderer.ts'),S=window.__editor,P=S.getState().project
 let c=window.__project.newTextClip(P,0,{text:'I',fontFamily:'Arial',fontWeight:400,track:'single-contour'},{fontSize:80,strokeWidth:3,strokeColor:[1,1,1,1]})
 c={...c,fillPaint:{...c.fillPaint,on:false}}
 const r=new FrameRenderer(new OffscreenCanvas(640,360))
 const area=()=>{r.render({project:P,clips:[c],subjects:[],assets:{},time:0,W:640,H:360,video:()=>null});const g=r.gl,a=new Uint8Array(640*360*4);g.bindFramebuffer(g.FRAMEBUFFER,null);g.readPixels(0,0,640,360,g.RGBA,g.UNSIGNED_BYTE,a);r.three.resetState();let sum=0;for(let i=1;i<a.length;i+=4)sum+=a[i]/255;return sum}
 try{const full=area();c={...c,props:{...c.props,strokeEnd:{v:.5,keys:[]}}};return {full,half:area()}}finally{r.dispose()}
})
// У I один прямоугольный контур. С 11e конец пера у текста круглый (r — половина линии, 3): сверх половины полного два полукруга и угол,
// πr² + r²(1−π/4). Допуск — сглаживание на дугах двух концов, 2πr пикселей дуги по 1/4 px².
const pen=3,capCorner=Math.PI*pen*pen+pen*pen*(1-Math.PI/4)
await prop(id,'strokeEnd',1);ok(textArea.full>500 && Math.abs(textArea.half-textArea.full/2-capCorner)<=2*Math.PI*pen/4 && paletteHidden,`половина одного контура текста по площади, ${capCorner.toFixed(1)} px² круглых концов сверх половины: ${JSON.stringify(textArea)}; сплошная палитра скрыта у градиента`)
await on(id,'fill',true);await patch(id,{strokeDir:'x'});await prop(id,'strokeEnd',.5)
await ev(async id=>{const {makeAnim}=await import('/src/lib/enterExit.ts');const c=window.__editor.getState().clips.find(c=>c.id===id);const a=makeAnim('text-rise');window.__editor.getState().updateClip(id,{enter:{...a,frames:25}})},id)
await png('v2-11b-text-animated',12);const th=await hash(12);await hash(3);await hash(23)
ok(await hash(12)===th && await hash(0)!==th,'градиенты и прорисовка работают с анимацией букв; перемотка детерминирована')

section('Подложка, маска, папка и 4K')
await reset();await shape({size:[640,360,0],fill:[.2,.4,.6,1]});id=await shape({size:[200,100,0]});stops=await gradient(id,'fill','linear',[[1,0,0,0],[0,0,1,0]]);await patch(id,{fxTarget:'back'});await ev(id=>window.__effects.addEffect(id,'dim'),id);await snap();p=await pixels([[320,180],[170,180]])
ok(rgb(p[0],[26,51,77]) && rgb(p[1],[51,102,153]), 'прозрачный градиент сохраняет силуэт подложки; эффект только внутри фигуры')
await patch(id,{fxTarget:'self',effects:[]});await gradient(id,'fill');await select(id)
const grouped=await ev(async id=>{const {groupSelection}=await import('/src/lib/groups.ts');groupSelection();const S=window.__editor,g=S.getState().selection[0];const {addMask}=await import('/src/lib/maskEdit.ts');const mask=addMask(id,'ellipse',{w:160,h:90});const c=S.getState().clips.find(c=>c.id===g);S.getState().updateClip(g,{props:{...c.props,rotation:{v:[10,25,12],keys:[]}}});return {g,mask}},id)
ok(grouped.mask && (await get(id)).parent===grouped.g && (await hash()).length>0,'градиент живёт в папке, с маской и поворотом XYZ')
await png('v2-11b-group-mask-3d')
await reset();id=await shape();await gradient(id,'fill','linear',[[0,0,0,1],[1,1,1,1]])
const precision=await ev(async id=>{
 const {FrameRenderer}=await import('/src/render/FrameRenderer.ts'),S=window.__editor,r=new FrameRenderer(new OffscreenCanvas(3840,2160));const s=S.getState()
 try{r.render({project:s.project,clips:s.clips,subjects:[],assets:{},time:0,W:3840,H:2160,video:()=>null});const rt=r.shapes.get(id).rt,buf=new Uint16Array(rt.width*rt.height*4);r.three.readRenderTargetPixels(rt,0,0,rt.width,rt.height,buf);const row=Math.floor(rt.height/2),levels=new Set();for(let x=20;x<rt.width-20;x++)levels.add(buf[(row*rt.width+x)*4]);return {type:rt.texture.type,levels:levels.size,w:rt.width}}
 finally{r.dispose()}
},id)
ok(precision.type===1016 && precision.levels>1000 && precision.w>2400, `4K-растр хранит больше тысячи уровней без 8-битных полос: ${JSON.stringify(precision)}`)
await ev(()=>window.__editor.getState().setProject({quality:6}));await snap();p=await pixels([[1320,1080],[2520,1080]])
ok(rgb(p[0],[64,64,64]) && rgb(p[1],[191,191,191]),'в настоящем 3840×2160 градиент сохраняет геометрию и цвет')
await png('v2-11b-4k-gradient')

section('Эффект «Обводка»')
await reset();id=await shape({size:[120,80,0],fill:[1,0,0,1]});await select(id)
const outline=await ev(async id=>{const {groupSelection}=await import('/src/lib/groups.ts');groupSelection();const g=window.__editor.getState().selection[0];const fx=window.__effects.addEffect(g,'outline');return {g,fx,forbidden:window.__effects.addEffect(id,'outline')}},id)
await prop(outline.g,`fx:outline:${outline.fx}.width`,10);await prop(outline.g,`fx:outline:${outline.fx}.color`,[0,1,0,1]);await snap();p=await pixels([[320,180],[385,180],[395,180]])
ok(!outline.forbidden && rgb(p[0],[255,0,0]) && rgb(p[1],[0,255,0]) && rgb(p[2],[0,0,0]), 'эффект расширяет силуэт группы на 10; фигура использует собственную обводку')
await prop(outline.g,`fx:outline:${outline.fx}.width`,0);const oh=await hash();await ev(async()=>window.__paintNeutral=await window.__frame.framePixels(0))
await prop(outline.g,`fx:outline:${outline.fx}.width`,.0001)
const almostOutline=await ev(async()=>{const a=window.__paintNeutral.data,b=(await window.__frame.framePixels(0)).data;let max=0;for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]));return max})
await patch(outline.g,{effects:[]});ok(await hash()===oh && almostOutline<=1,'нулевая толщина эффекта нейтральна до байта, почти нулевая — в пределах одного уровня')

section('Настоящая мышь: компактные строки и точки')
await reset();id=await shape({fill:[.2,.4,.6,.7]});await select(id);await shot('v2-11b-collapsed')
const rows=await page.locator('aside [data-paint-row]').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().height))
await page.locator('[data-paint-on="stroke"]').click()
ok(rows.length===2 && rows.every(h=>h===28) && await page.locator('[data-paint-details]').count()===0 && (await get(id)).props.strokeWidth.v===2,'две строки по 28 px; глаз включает новую обводку одним кликом')
await page.locator('[data-paint-expand="fill"]').click();await page.locator('[data-paint-mode="fill"]').selectOption('linear');stops=(await get(id)).fillPaint.stops
const multi=await ev(async id=>{
 const S=window.__editor,before=S.getState().clips,source=before.find(c=>c.id===id),P=S.getState().project
 const target=window.__project.newTextClip(P,0,{fontFamily:'Arial',text:'Тест'}), locked=window.__project.newShapeClip(P,0,{locked:true})
 S.getState().addClip(target);S.getState().addClip(locked);S.getState().setSelection([target.id,locked.id,id])
 const {setPaintMode}=await import('/src/lib/paintActions.ts');setPaintMode(id,'fill','linear')
 const a=S.getState().clips.find(c=>c.id===id), b=S.getState().clips.find(c=>c.id===target.id), l=S.getState().clips.find(c=>c.id===locked.id)
 const {writeSelectedProp}=await import('/src/lib/selectionActions.ts');writeSelectedProp(id,`paint:fill:${a.fillPaint.stops[0].id}.color`,[.8,.2,.1,.9],[0,1,2])
 const q=S.getState().clips.find(c=>c.id===target.id).props[`paint:fill:${b.fillPaint.stops[0].id}.color`].v
 const result=b.fillPaint.mode==='linear'&&b.fillPaint.stops[0].id!==a.fillPaint.stops[0].id&&l.fillPaint.mode==='solid'&&JSON.stringify(q)===JSON.stringify([.8,.2,.1,1])
 S.setState({clips:before,selection:[id]});return result
},id)
ok(stops.length===2 && multi,'две точки из своего цвета; общая правка текста/фигуры сопоставляет собственные точки и сохраняет альфу, замок пропускается')
const colors=(await get(id)).props
ok(JSON.stringify(colors[`paint:fill:${stops[0].id}.color`].v)===JSON.stringify([.2,.4,.6,.7]) && JSON.stringify(colors[`paint:fill:${stops[1].id}.color`].v)!==JSON.stringify([.2,.4,.6,.7]) && colors[`paint:fill:${stops[1].id}.color`].v[3]===.7,'смена типа: первая точка исходная до байта, вторая другая с собственной альфой')
const track=page.locator('[data-gradient-track="fill"]'),box=await track.boundingBox()
await page.mouse.click(box.x+box.width*.5,box.y+5);let added=(await get(id)).fillPaint.stops.at(-1).id
await page.locator(`[data-paint-stop="${added}"]`).hover();const sb=await page.locator(`[data-paint-stop="${added}"]`).boundingBox()
await page.mouse.move(sb.x+sb.width/2,sb.y+sb.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width*.7,sb.y+sb.height/2,{steps:6});await page.mouse.up()
ok((await get(id)).fillPaint.stops.length===3 && Math.abs((await get(id)).props[`paint:fill:${added}.pos`].v-.7)<=1/box.width,'клик добавляет точку, перетаскивание задаёт 70% с точностью пикселя указателя')
await shot('v2-11b-gradient-stops')
const beforeRemove=await get(id),rb=await page.locator(`[data-paint-stop="${added}"]`).boundingBox()
await page.mouse.move(rb.x+rb.width/2,rb.y+rb.height/2);await page.mouse.down();await page.mouse.move(rb.x+rb.width/2,rb.y+50,{steps:6});await page.mouse.up()
await page.keyboard.press('Meta+z')
ok(JSON.stringify((await get(id)).fillPaint)===JSON.stringify(beforeRemove.fillPaint) && JSON.stringify((await get(id)).props)===JSON.stringify(beforeRemove.props),'вытягивание вниз удаляет точку, одна отмена возвращает её с прежними свойствами')
await page.keyboard.press('Meta+Shift+z');stops=(await get(id)).fillPaint.stops
await page.locator('[data-paint-expand="stroke"]').click();await page.locator('[data-paint-mode="stroke"]').selectOption('radial');await shot('v2-11b-expanded')
const trackId=(await get(id)).track
await ev(({id,trackId})=>window.__editor.setState(s=>({rowView:{[trackId]:{mode:'all'}},sectionOpen:{...s.sectionOpen,[`${trackId}:Фигура`]:true}})),{id,trackId})
const timeline=()=>ev(async()=>{const {layoutOf}=await import('/src/components/timeline/layout.ts');return layoutOf(window.__editor.getState()).L.display.filter(r=>r.kind==='prop').map(r=>r.path)})
let paths=await timeline()
const cp=`paint:fill:${stops[0].id}.color`
await page.locator(`aside [data-paint-details="fill"] [data-prop="${cp}"]`).getByTitle('Включить анимацию: ключ в позиции плейхеда').click()
paths=await timeline()
ok(!paths.includes('strokeStart') && !paths.includes('paint:fill.angle') && paths.includes(cp),'редкие строки скрыты без ключей, секундомер цвета показывает только нужную строку')
await page.locator('[data-paint-on="fill"]').click();await page.keyboard.press('Meta+z')
ok((await get(id)).fillPaint.on && (await get(id)).props[cp].keys.length===1,'глаз выключает окраску, одна отмена возвращает её и сохраняет ключи')
await page.setViewportSize({width:1024,height:750});await page.locator('[data-paint-details="stroke"]').scrollIntoViewIfNeeded();await shot('v2-11b-narrow-scroll')
const bounds=await page.locator('aside [data-paints]').evaluate(e=>{const r=e.getBoundingClientRect();return {right:r.right,width:r.width,scroll:e.scrollWidth,client:e.clientWidth}})
ok(bounds.right<=1024 && bounds.scroll===bounds.client,'развёрнутые настройки помещаются в узкую панель без горизонтального скролла')
await page.setViewportSize({width:1512,height:1100})

section('Монтаж, экспорт и сохранение')
await prop(id,cp,[1,0,0,1],[[0,[1,0,0,1]],[29,[0,0,1,1]]]);await prop(id,'strokeWidth',5);await prop(id,'strokeEnd',1,[[0,0],[29,1]])
const beforeSplit=await hash(20)
const cut=await ev(async id=>{const {duplicateClip,removeClip}=await import('/src/lib/edit.ts');duplicateClip(id);const S=window.__editor,copy=S.getState().selection[0];const cloned=S.getState().clips.find(c=>c.id===copy);removeClip(copy);const {splitAt}=await import('/src/lib/cuts.ts');splitAt(.5,id);return {copy:cloned,right:S.getState().clips.find(c=>c.start===.5)}},id)
const afterSplit=await hash(20)
await ev(()=>window.__editor.getState().setFps(60));const afterFps=await hash(40);await ev(()=>window.__editor.getState().setFps(30))
ok(cut.copy.fillPaint.mode==='linear' && cut.right.fillPaint.mode==='linear' && afterSplit===beforeSplit && afterFps===beforeSplit,'копирование, разрез и смена fps сохраняют градиент и время до байта')
const textId=await text({fontSize:45,position:[320,80,0],strokeWidth:2},{text:'ГРАДИЕНТ',fontFamily:'Arial'})
await gradient(textId,'fill','conic');await gradient(textId,'stroke','linear',[[1,1,1,1],[0,1,1,1]])
await ev(async id=>{const {makeAnim}=await import('/src/lib/enterExit.ts');window.__editor.getState().updateClip(id,{enter:makeAnim('text-spring',25)})},textId)
await png('v2-11b-export-scene',14)
const frames=[0,7,14,20,29],preview=[]
for(const n of frames)preview.push(await hash(n))
await ev(frames=>{const proto=Object.getPrototypeOf(window.__comp),original=proto.render;window.__paintExport=[];window.__paintRestore=()=>{proto.render=original};proto.render=function(sc){const out=original.call(this,sc),n=Math.round(sc.time*sc.project.fps);if(this.canvas instanceof OffscreenCanvas&&frames.includes(n)){const gl=this.gl,data=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();window.__paintExport.push(crypto.subtle.digest('SHA-256',data).then(h=>({n,hash:Array.from(new Uint8Array(h)).join(',')})))}return out}},frames)
try{await exportTo(page,'v2-11b-paint')}finally{await ev(()=>window.__paintRestore())}
const exported=await ev(()=>Promise.all(window.__paintExport))
ok(frames.every((n,i)=>exported.some(x=>x.n===n&&x.hash===preview[i])),'пять кадров настоящего экспорта до кодирования равны превью до байта')
const saveHash=await hash(20),beforeSave=await get(id)
const saved=await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('stage11b-paint',{create:true});await window.__folder.saveTo(dir);window.__paintDir=dir;const doc=JSON.parse(await(await(await dir.getFileHandle('project.studiox')).getFile()).text());return doc.clips})
await ev(()=>window.__folder.openFrom(window.__paintDir));await page.waitForFunction(()=>!window.__editor.getState().opening&&!!window.__frame)
ok(JSON.stringify(saved.find(c=>c.id===id).fillPaint)===JSON.stringify(beforeSave.fillPaint)&&await hash(20)===saveHash,'настоящая папка OPFS сохраняет точки, ключи и кадр после открытия')
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__frame&&!window.__editor.getState().opening)
ok(await hash(20)===saveHash && (await get(id)).props[cp].keys.length===2,'перезагрузка восстанавливает градиент, прорисовку и ключи до байта')
ok(errors.length===0,`нет ошибок консоли Chrome/Metal: ${errors.length}`)
} finally {await app.close()}
finish()
