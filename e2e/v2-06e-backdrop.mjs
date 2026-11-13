// Этап 06e: фон внутри силуэта, единицы кадра, альфа цвета, монтаж и настоящий экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const reset = (size = [640, 360]) => ev((size) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, size)
const shape = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 1, ...extra }, { radius: 0, size: [320, 200, 0], fill: [1, 1, 1, 0], strokeWidth: 0, ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([c.id])
  return c.id
}, { values, extra })
const text = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newTextClip(P, 0, { duration: 1, text: 'ПОДЛОЖКА', ...extra }, { fontSize: 40, ...values })
  S.getState().setSelection([]); S.getState().addClip(c)
  return c.id
}, { values, extra })
const halves = async () => {
  await shape({ size: [320, 360, 0], position: [160, 180, 0], fill: [1, 0, 0, 1] })
  await shape({ size: [320, 360, 0], position: [480, 180, 0], fill: [0, 0, 1, 1] })
}
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const prop = (id, path, v, keys = []) => ev(({ id, path, v, keys }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `${path}${i}`, f, v: val, ease: { kind: 'linear' } })) } } })
}, { id, path, v, keys })
const add = (id, type = 'gaussBlur') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const fxprop = (id, fx, key, v, type = 'gaussBlur') => prop(id, `fx:${type}:${fx}.${key}`, v)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  await (await import('/src/lib/text.ts')).ensureFonts(window.__editor.getState().clips)
  const r = await window.__frame.framePixels(n)
  window.__snaps ??= {}; window.__snaps[name] = r
}, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const pngFrame = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
const cropFrame = async (name, [x,y,w,h]) => {
  const bytes=await ev(async({x,y,w,h})=>{
    const {data,W,H}=await window.__frame.framePixels(0),rgba=new Uint8ClampedArray(w*h*4)
    for(let row=0;row<h;row++)rgba.set(data.subarray(((H-1-y-row)*W+x)*4,((H-1-y-row)*W+x+w)*4),row*w*4)
    const cv=new OffscreenCanvas(w,h);cv.getContext('2d').putImageData(new ImageData(rgba,w,h),0,0)
    return Array.from(new Uint8Array(await(await cv.convertToBlob({type:'image/png'})).arrayBuffer()))
  },{x,y,w,h})
  fs.writeFileSync(path.join(OUT,`${name}.png`),Buffer.from(bytes))
}
const image = async (file) => {
  const count = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, count + 1)
  return ev(() => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'scale', [1, 1, 1])
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration: 1 }); S.getState().setSelection([])
    return c.id
  })
}
const near = (got, want) => want.every((v, i) => Math.abs(got[i] - v) <= 1)
const profile = (x, sigma) => {
  let sum = 0, total = 0
  for (let i = -Math.ceil(sigma * 6); i <= Math.ceil(sigma * 6); i++) {
    const w = Math.exp(-0.5 * (i / sigma) ** 2)
    total += w; if (x - i < 320) sum += w
  }
  return 255 * sum / total
}

try {
section('Модель и старые проекты')
const model = await ev(async () => {
  const { reviveClip } = await import('/src/lib/persist/doc.ts')
  const P = window.__editor.getState().project
  const raw = { id: 'old', kind: 'shape', track: 'old', name: 'Старый', start: 0, duration: 1, props: { fill: { v: [0.2, 0.4, 0.6, 0.7], keys: [] } } }
  return [window.__project.newShapeClip(P, 0).fxTarget, reviveClip(raw, P).fxTarget, reviveClip({ ...raw, fxTarget: 'alien' }, P).fxTarget, reviveClip(raw, P).props.fill.v]
})
ok(model.slice(0, 3).every((x) => x === 'self') && model[3].join() === '0.2,0.4,0.6,0.7', 'новый и старый слой: self, неизвестное значение безопасно, цвет прежний')

section('Гаусс по формуле и неизменность за силуэтом')
await reset(); await halves(); await snap('base')
let id = await shape({ radius: 40 }, { fxTarget: 'back' }), fx = await add(id)
await fxprop(id, fx, 'amount', 12)
ok((await clip(id)).props[`fx:gaussBlur:${fx}.repeat`].v === 1, 'фон: повторять края по умолчанию')
await snap('blur')
const outside = await ev(() => {
  const A = window.__snaps.base, B = window.__snaps.blur
  let changed = 0, checked = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const qx = Math.abs(x + 0.5 - 320) - 120, qy = Math.abs(y + 0.5 - 180) - 60
    const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 40
    if (d < 2) continue
    checked++
    const i = ((A.H - 1 - y) * A.W + x) * 4
    for (let k = 0; k < 4; k++) if (A.data[i+k] !== B.data[i+k]) changed++
  }
  return { checked, changed }
})
ok(outside.changed === 0 && outside.checked > 150000, `снаружи и за скруглениями до байта: ${JSON.stringify(outside)}`)
let worst = 0
for (const x of [296, 308, 316, 319, 320, 323, 331, 343]) {
  const p = await pixel('blur', x, 180), r = profile(x, 12)
  worst = Math.max(worst, Math.abs(p[0] - r), Math.abs(p[2] - (255-r)))
}
ok(worst <= 1, `профиль границы σ=12 по дискретному Гауссу, ошибка ${worst.toFixed(3)} уровня`)
await prop(id, 'scale', [0.5, 0.5, 1]); await snap('scale')
ok(near(await pixel('scale', 319, 180), await pixel('blur', 319, 180)), 'σ в единицах кадра не зависит от масштаба фигуры')
await prop(id, 'scale', [1, 1, 1]); await prop(id, 'fill', [1, 1, 1, 0.5]); await snap('white')
const blurred = await pixel('blur', 319, 180)
ok(near(await pixel('white', 319, 180), blurred.slice(0, 3).map((x) => x * (127/255) + 128)), '50% белой заливки поверх размытого фона: смесь по альфе 128/255 растра RGBA8')
await prop(id, 'strokeWidth', 8); await prop(id, 'stroke', [0, 1, 0, 1]); await snap('stroke')
ok(near(await pixel('stroke', 320, 80), [0, 255, 0]), 'обводка поверх подложки')
await prop(id, 'fill', [1, 1, 1, 0]); await prop(id, 'strokeWidth', 0)
await prop(id, 'opacity', 0.5); await snap('half')
const base = await pixel('base', 319, 180)
ok(near(await pixel('half', 319, 180), blurred.slice(0,3).map((x,i) => (x + base[i])/2)), 'непрозрачность слоя 50% применяется к эффекту ровно один раз')
await prop(id, 'opacity', 1, [[0,0],[29,1]]); await snap('key0',0); await snap('key29',29)
ok((await diff('base','key0')).count === 0 && (await diff('blur','key29')).count === 0, 'ключи непрозрачности от 0 до 100% дают исходник и полный эффект до байта')
await prop(id, 'opacity', 1)
await fxprop(id, fx, 'amount', 0); await snap('zero')
await fxprop(id, fx, 'amount', 0.0001); await snap('epsilon')
ok((await diff('base','zero')).count === 0 && (await diff('base','epsilon')).count === 0, 'нейтральный фон и почти нулевое размытие до байта прежние')
await fxprop(id, fx, 'amount', 12)

section('Стопка, 3D, обрезка, свет и смаз')
const above = await shape({ size:[40,100,0], fill:[0,1,0,1] })
await snap('above')
ok(near(await pixel('above',319,180), [0,255,0]), 'слой выше подложки остаётся чётким')
await patch(above,{hidden:true})
await text(); await snap('textAbove'); await pngFrame('v2-06e-text-halves')
// Сравнение с белым геометрическим силуэтом проверяет всю 3D-проекцию, а не только рамку.
await reset(); await shape({ size:[640,360,0], fill:[1,1,1,1] }); id = await shape({ rotation:[20,35,16], radius:32 },{fxTarget:'back'})
fx=await add(id,'dim'); await fxprop(id,fx,'amount',1,'dim'); await snap('dim3d')
await patch(id,{fxTarget:'self',fxOn:false,blend:'multiply'}); await prop(id,'fill',[0,0,0,1]); await snap('ref3d')
ok((await diff('dim3d','ref3d')).max <= 1, `3D: область затемнения совпадает с силуэтом, ${JSON.stringify(await diff('dim3d','ref3d'))}`)
await patch(id,{fxTarget:'back',fxOn:true,blend:'normal'}); await prop(id,'fill',[0,0,0,0]); await prop(id,'cropLeft',0.5); await snap('crop')
ok(near(await pixel('crop',250,180),[255,255,255]) && near(await pixel('crop',350,180),[0,0,0]), 'обрезка режет покрытие эффекта')
await prop(id,'cropLeft',0); await prop(id,'rotation',[0,0,0]); await patch(id,{motionBlur:true})
await ev(() => window.__editor.getState().setProject({motionBlur:true,shutterAngle:360,trailFrames:0}))
await prop(id,'position',[240,180,0],[[0,[240,180,0]],[29,[400,180,0]]]); await snap('motion',15)
await patch(id,{fxTarget:'self',fxOn:false}); await prop(id,'fill',[0,0,0,1]); await snap('motionRef',15)
ok((await diff('motion','motionRef')).max <= 1, `смаз покрытия совпадает с обычным движущимся силуэтом: ${JSON.stringify(await diff('motion','motionRef'))}`)
await patch(id,{fxTarget:'back',fxOn:true}); await prop(id,'fill',[0,0,0,0]); await patch(id,{motionBlur:false})
await ev(() => {const S=window.__editor,c=window.__project.newLightClip(S.getState().project,0,'ambient'); S.getState().setSelection([]); S.getState().addClip(c)})
// Свет на фоне выключен, чтобы сравнить именно независимость покрытия от света.
await ev((id)=>window.__editor.setState((s)=>({clips:s.clips.map(c=>({...c,material:{receivesLight:false,castsShadow:false,receivesShadow:false}}))})),id)
await snap('lit',15)
await ev(()=>window.__editor.setState((s)=>({clips:s.clips.filter(c=>c.kind!=='light')})))
await snap('unlit',15)
ok((await diff('lit','unlit')).count===0,'свет в сцене не меняет альфу покрытия')

section('Изолированная группа, цепочка эффектов, край кадра')
await reset(); await shape({size:[640,360,0],fill:[1,0,0,1]})
const inner=await shape({size:[320,360,0],position:[480,180,0],fill:[0,0,1,1]})
id=await shape({size:[640,200,0]},{fxTarget:'back'}); fx=await add(id,'dim'); await fxprop(id,fx,'amount',0.5,'dim')
await ev(({id,inner})=>{window.__editor.getState().setSelection([inner,id]);window.__groups.groupSelection()}, {id,inner})
const group=await ev(()=>window.__editor.getState().clips.find(c=>c.kind==='group').id)
await prop(group,'opacity',0.8); await snap('group')
ok(near(await pixel('group',200,180),[255,0,0]) && near(await pixel('group',440,180),[51,0,102]),'изолированная группа: только её нижние слои, внешний красный не затемняется')
await reset(); await shape({size:[640,360,0],fill:[1,1,1,1]}); id=await shape({}, {fxTarget:'back'}); fx=await add(id,'dim'); await fxprop(id,fx,'amount',0.5,'dim')
const color=await add(id,'colorCorrect'); await fxprop(id,color,'exposure',-1,'colorCorrect'); await snap('chain')
const lin=x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4
const srgb=x=>(x<=0.0031308?12.92*x:1.055*x**(1/2.4)-0.055)*255
ok(near(await pixel('chain',320,180),[0,1,2].map(()=>srgb(lin(0.5)/2))) && near(await pixel('chain',50,180),[255,255,255]), 'затемнение + экспозиция: два эффекта по формулам только внутри')
await reset(); await shape({size:[640,360,0],fill:[1,1,1,1]}); id=await shape({size:[640,360,0]},{fxTarget:'back'}); fx=await add(id);await fxprop(id,fx,'amount',24); await snap('edge')
ok(near(await pixel('edge',0,0),[255,255,255]) && near(await pixel('edge',639,359),[255,255,255]), 'размытие у края кадра не темнеет')

section('Текст и изображение с альфой как область')
await reset(); const textBg=await shape({size:[640,360,0],fill:[1,1,1,1]}); id=await text({textColor:[1,1,1,0.5]},{fxTarget:'back'});fx=await add(id,'dim');await fxprop(id,fx,'amount',1,'dim'); await snap('textCover')
// Canvas сглаживает чёрные и белые буквы по-разному. Тот же белый растр на чёрном даёт его альфу.
await patch(id,{fxTarget:'self',fxOn:false});await prop(textBg,'fill',[0,0,0,1])
// Считываем альфу до 8-битного округления и дизеринга: иначе сравнивались бы две округлённые величины.
await ev(()=>{const proto=Object.getPrototypeOf(window.__comp),original=proto.render;proto.render=function(sc){const out=original.call(this,sc);if(this!==window.__comp){const rt=this.freeTargets.at(-1),data=new Uint16Array(sc.W*sc.H*4);this.three.readRenderTargetPixels(rt,0,0,sc.W,sc.H,data);window.__textAlpha=data}return out};window.__restoreTextAlpha=()=>proto.render=original})
// Силуэт — растр тех же букв с непрозрачным цветом: у него своё сглаживание края, поэтому покрытие меряется, а не считается как a / 0,5
try {await snap('textRef');await ev(()=>{window.__textOwn=window.__textAlpha});await prop(id,'textColor',[1,1,1,1]);await snap('textSolid')} finally {await ev(()=>window.__restoreTextAlpha())}
const textFormula=await ev(()=>{
  const {data:A,W,H}=window.__snaps.textCover,B=window.__textAlpha
  const half=x=>{const e=(x>>10)&31;return e?(1+(x&1023)/1024)*2**(e-15):(x&1023)*2**-24}
  // Формула переводится в 8-битный отсчёт; выходной дизеринг может сдвинуть его на один уровень.
  // С эффекта «Стекло» (2026-11-14) силуэт текста, как у фигуры, не зависит от прозрачности цвета: фон гаснет на покрытие буквы k,
  // полупрозрачный текст с альфой a ложится поверх: (1 − k)(1 − a) + a
  const own=window.__textOwn
  let max=0,painted=0
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const a=half(own[(y*W+x)*4]),k=half(B[(y*W+x)*4]),i=((H-1-y)*W+x)*4;max=Math.max(max,Math.abs(A[i]-Math.round(255*((1-k)*(1-a)+a))));if(a>0.4)painted++}
  return {max,painted}
})
ok(textFormula.max<=1 && textFormula.painted>100,'полупрозрачные буквы: фон гаснет по покрытию буквы, а не по её прозрачности; текст 50% поверх, включая сглаженные края: '+JSON.stringify(textFormula))
const alphaFile=path.join(OUT,'v2-06e-alpha.png')
fs.writeFileSync(alphaFile,Buffer.from(await ev(async()=>{const c=new OffscreenCanvas(640,360),g=c.getContext('2d');g.fillStyle='rgba(255,255,255,0.5)';g.fillRect(200,100,240,160);const b=await c.convertToBlob({type:'image/png'});return Array.from(new Uint8Array(await b.arrayBuffer()))})))
await reset();await shape({size:[640,360,0],fill:[1,0,0,1]});id=await image(alphaFile);await patch(id,{fxTarget:'back'});fx=await add(id,'dim');await fxprop(id,fx,'amount',1,'dim')
// Проверочный эффект читает ctx.cover, затем сама картинка накладывается поверх по своей альфе.
await ev((id)=>{
  window.__fx.EFFECTS.push({type:'coverProbe',name:'Покрытие',category:'Цвет',params:[],render(ctx,input){if(!ctx.cover)throw Error('Нет ctx.cover');return ctx.pass('uniform sampler2D uInput, uCover; void main(){o=vec4(0.0,texture(uCover,vUv).a,0.0,1.0);}',{uInput:input,uCover:ctx.cover})}})
  window.__effects.addEffect(id,'coverProbe')
},id)
await snap('imageCover')
ok(near(await pixel('imageCover',100,180),[255,0,0]) && near(await pixel('imageCover',320,180),[191,160,128]), 'картинка с альфой: ctx.cover в координатах кадра и белое поверх по формуле, снаружи исходный красный')

await patch(id,{hidden:true});await snap('imageHidden');ok(near(await pixel('imageHidden',320,180),[255,0,0]),'скрытая подложка не обрабатывает фон')

section('Настоящее видео как силуэт и кадр 4K')
await reset();await shape({size:[640,360,0],fill:[1,0,0,1]});const video=await image(fixtures().video);await patch(video,{fxTarget:'back'});const videoFx=await add(video,'dim');await fxprop(video,videoFx,'amount',1,'dim');await prop(video,'opacity',0.5);await snap('videoBack',8)
await patch(video,{fxOn:false});await snap('videoPlain',8)
const vp=await pixel('videoPlain',320,180),vb=await pixel('videoBack',320,180)
ok(near(vb,[vp[0]-63.75,vp[1],vp[2]]),'настоящее видео: полупрозрачный слой задаёт силуэт фона и рисуется поверх')
await reset([1920,1080]);await shape({size:[960,1080,0],position:[480,540,0],fill:[1,0,0,1]});await shape({size:[960,1080,0],position:[1440,540,0],fill:[0,0,1,1]});id=await shape({size:[1200,600,0]},{fxTarget:'back'});fx=await add(id);await fxprop(id,fx,'amount',24)
await snap('hd');await ev(()=>window.__editor.getState().setProject({quality:2}));await snap('4k')
// Среднее пары симметричных отсчётов 4K сравнивается с центром пикселя Full HD.
const quality=await ev(()=>{const a=window.__snaps.hd,b=window.__snaps['4k'];let max=0;for(const x of [912,936,950,959,960,969,983,1007]){const i=((a.H-1-540)*a.W+x)*4,j=((b.H-1-1080)*b.W+x*2)*4;max=Math.max(max,Math.abs(a.data[i]-(b.data[j]+b.data[j+4])/2))}return {max,W:b.W,H:b.H}})
ok(quality.W===3840&&quality.H===2160&&quality.max<=1,'Full HD/4K: одинаковая σ в единицах кадра, '+JSON.stringify(quality))

section('Ручки и маска эффекта в координатах кадра')
await reset();await shape({size:[640,360,0],fill:[1,1,1,1]});id=await shape({position:[220,160,0],rotation:[20,30,15],size:[240,160,0]},{fxTarget:'back'});const radial=await add(id,'radialBlur')
await ev(({id,radial})=>{window.__effects.setFxEdit(id,radial);window.__keys.writeProp(id,`fx:radialBlur:${radial}.cx`,0.75);window.__keys.writeProp(id,`fx:radialBlur:${radial}.cy`,0.5)}, {id,radial})
await page.waitForTimeout(150)
const handlePos=await ev(()=>{const c=document.querySelector('[data-fx-handle=center]'),s=c.ownerSVGElement;const [x,y]=c.getAttribute('transform').match(/[-\d.]+/g).map(Number);return {x,y,W:s.clientWidth,H:s.clientHeight}})
ok(Math.abs(handlePos.x/handlePos.W-0.75)<0.002&&Math.abs(handlePos.y/handlePos.H-0.5)<0.002,'центр эффекта на фон: 75% ширины кадра, независимо от 3D-фигуры')
await ev(()=>window.__editor.setState({fxEdit:null}));await patch(id,{effects:[]});await prop(id,'position',[320,180,0]);await prop(id,'rotation',[0,0,0]);fx=await add(id,'dim');await fxprop(id,fx,'amount',1,'dim')
await ev(({id,fx})=>{const m=window.__layerMasks.addMask(id,'rect',{w:640,h:360},fx);window.__keys.writeProp(id,`mask:${m}.center`,[-60,0,0]);window.__keys.writeProp(id,`mask:${m}.size`,[120,360,0])},{id,fx})
await snap('fxMask')
ok(near(await pixel('fxMask',280,180),[0,0,0])&&near(await pixel('fxMask',360,180),[255,255,255]),'маска эффекта режет фон в единицах кадра')
await ev(id=>{const m=window.__layerMasks.addMask(id,'rect',{w:240,h:160});window.__keys.writeProp(id,`mask:${m}.center`,[-60,0,0]);window.__keys.writeProp(id,`mask:${m}.size`,[60,160,0])},id)
await snap('localMask')
ok(near(await pixel('localMask',250,180),[0,0,0])&&near(await pixel('localMask',300,180),[255,255,255]),'маска слоя ограничивает силуэт подложки в локальных координатах')

section('Интерфейс: подложка, прозрачность и одна отмена')
await reset();await halves();id=await shape({fill:[1,1,1,1]});await ev(()=>window.__history.checkpoint())
const before=JSON.stringify(await clip(id))
await page.locator('[data-make-backdrop]').click()
let c=await clip(id);fx=c.effects.find(e=>e.type==='gaussBlur').id
ok(c.fxTarget==='back' && c.props.fill.v[3]===0.15 && c.props.radius.v===32 && c.props[`fx:gaussBlur:${fx}.amount`].v===24,'кнопка «Подложка»: фон, 15%, 24, скругление 32')
await ev(()=>{window.__history.checkpoint();window.__history.undo()})
ok(JSON.stringify(await clip(id))===before,'«Подложка» отменяется одним шагом')
fx=await add(id);await ev(()=>window.__history.checkpoint());const beforeSwitch=JSON.stringify(await clip(id))
await page.locator('[data-fx-target="back"]').click()
ok((await clip(id)).props.fill.v[3]===0.15,'переключение на фон уменьшает непрозрачную заливку до 15%')
await ev(()=>{window.__history.checkpoint();window.__history.undo()})
ok(JSON.stringify(await clip(id))===beforeSwitch,'переключатель и заливка отменяются вместе')
await page.locator('[data-fx-target="back"]').click();await prop(id,'fill',[1,1,1,0.4]);await page.locator('[data-fx-target="self"]').click();await page.locator('[data-fx-target="back"]').click()
ok((await clip(id)).props.fill.v[3]===0.4,'полупрозрачная заливка при переключении сохраняется')
const alpha=page.locator('[data-prop="fill"] [data-color-alpha]').first()
await alpha.locator('[data-numfield]').click();await alpha.locator('input').fill('25');await alpha.locator('input').press('Enter')
ok((await clip(id)).props.fill.v[3]===0.25,'процент цвета вводится настоящей мышью и клавиатурой')
await ev((id)=>{window.__playback.seek(0);window.__keys.toggleAnim(id,'fill');window.__playback.seek(29/30)},id)
await page.waitForTimeout(100);await alpha.locator('[data-numfield]').click();await alpha.locator('input').fill('75');await alpha.locator('input').press('Enter')
c=await clip(id)
ok(c.props.fill.keys.map(k=>k.v[3]).join()==='0.25,0.75','процент ставит ключ альфы через общий writeProp')
await ev((id)=>window.__editor.setState({selection:[id],graphOpen:true,graphFocus:[`${id}:fill`]}),id)
const axes=await ev(()=>window.__graph.graphData(window.__editor.getState()).curves.map(c=>c.axis))
ok(axes.includes('A'),'график показывает канал A')
await shot('v2-06e-alpha-graph');await ev(()=>window.__editor.setState({graphOpen:false}))
await page.locator('[data-view-btn="free"]').click();await page.waitForTimeout(100)
const free=await ev(()=>{
  const r=window.__comp,gl=r.gl;const read=()=>{gl.bindFramebuffer(gl.FRAMEBUFFER,null);const a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);r.three.resetState();return a}
  window.__freeBefore=read();return r.view.free
})
await patch(id,{fxOn:false});await page.waitForTimeout(200)
const freeSame=await ev(()=>{const gl=window.__comp.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);window.__comp.three.resetState();return a.every((v,i)=>v===window.__freeBefore[i])})
ok(free && freeSame,'свободный вид: фон не обрабатывается, кадр одинаков с выключенным стеком')
await page.locator('[data-view-btn="frame"]').click();await patch(id,{fxOn:true})

section('Копия, разрез, папка, OPFS, перезагрузка и экспорт')
const h8=await hash(8),h20=await hash(20)
const copy=await ev(id=>window.__edit.duplicateClip(id,false),id);await patch(id,{hidden:true})
ok((await clip(copy)).fxTarget==='back' && await hash(8)===h8,'копия хранит цель и альфу с ключами: кадр до байта')
await patch(id,{hidden:false});await ev(copy=>window.__editor.setState(s=>({clips:s.clips.filter(c=>c.id!==copy)})),copy)
await ev(id=>{window.__editor.getState().setSelection([id]);window.__groups.groupSelection()},id)
ok(await hash(8)===h8,'неизолированная папка сохраняет общий фон до байта')
await ev(id=>{window.__editor.getState().setSelection([id]);window.__playback.seek(0.5);window.__cuts.splitAtPlayhead()},id)
ok(await hash(20)===h20,'разрез: альфа и фон до байта')
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__frame&&!!window.__editor&&window.__editor.getState().clips.length>0)
ok(await hash(8)===h8 && await hash(20)===h20,'перезагрузка сохраняет оба кадра до байта')
const saved=await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('backdrop-stage',{create:true});await window.__folder.saveTo(dir);const {doc}=await window.__folder.readProject(dir);await window.__folder.openFrom(dir);return JSON.stringify(doc).includes('"fxTarget":"back"')})
ok(saved && await hash(8)===h8,'настоящая OPFS: проект в папке, цель и ключи сохранены')
const checkExport = async (name) => {
  await ev(()=>{
    const proto=Object.getPrototypeOf(window.__comp),original=proto.render;window.__backExport=[]
    proto.render=function(sc){const out=original.call(this,sc);if(this!==window.__comp){const gl=this.gl,data=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();window.__backExport.push({n:Math.floor(sc.time*30),data})}return out}
    window.__restoreBack=()=>{proto.render=original}
  })
  try {await exportTo(page,name)} finally {await ev(()=>window.__restoreBack())}
  return ev(async()=>{const out=[];for(const n of [0,8,20]){const {data}=await window.__frame.framePixels(n),e=window.__backExport.find(f=>f.n===n)?.data;out.push(!!e&&data.every((v,i)=>v===e[i]))}return out})
}
ok((await checkExport('v2-06e-backdrop')).every(Boolean),'настоящий экспорт: фон и ключи альфы, 3 кадра до кодирования равны превью до байта')

section('Фото, матовое стекло с шумом, пиксельная подложка и качество')
await reset([1280,720]);const photo=await image(path.resolve('e2e/fixtures/photo.jpg'));await ev(id=>{const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),a=S.getState().assets[c.assetId],k=window.__project.coverScale(a,S.getState().project);window.__keys.writeProp(id,'scale',[k,k,1])},photo)
id=await shape({size:[720,240,0],position:[640,480,0],radius:32,fill:[1,1,1,0.15]},{fxTarget:'back'});fx=await add(id);await fxprop(id,fx,'amount',24)
await text({fontSize:62,position:[640,480,0]},{text:'Свет на берегу'})
await ev(id=>window.__editor.getState().setSelection([id]),id);await hookPng(page,0,path.join(OUT,'v2-06e-photo.png'));await shot('v2-06e-card');await cropFrame('v2-06e-edge',[250,330,240,240]);await page.locator('[data-fx-target=back]').scrollIntoViewIfNeeded();await shot('v2-06e-effects-scroll')
const noise=await add(id,'noise');await fxprop(id,noise,'amount',0.08,'noise');await hookPng(page,0,path.join(OUT,'v2-06e-photo-noise.png'));await shot('v2-06e-noise-card')
// Свой кадр 1280×720 при ×3 даёт настоящий 4K, 3840×2160.
await ev(()=>window.__editor.getState().setProject({quality:3}));await pngFrame('v2-06e-4k');await ev(()=>window.__editor.getState().setProject({quality:1}))
await page.setViewportSize({width:1024,height:800});await shot('v2-06e-narrow');await page.setViewportSize({width:1512,height:1100})
await patch(id,{effects:[]});const px=await add(id,'pixels')
await ev(({id,px})=>window.__effects.applyFxPreset(id,px,1),{id,px});await fxprop(id,px,'mFlicker',0.4,'pixels');await fxprop(id,px,'mFlickerRate',3,'pixels')
await hookPng(page,8,path.join(OUT,'v2-06e-pixels.png'));await cropFrame('v2-06e-pixels-detail',[260,340,760,280]);await shot('v2-06e-pixels-card')
const p8=await hash(8),p20=await hash(20);ok(p8!==p20&&await hash(8)===p8,'пиксельная подложка мерцает и повторяется до байта после прыжка')
ok((await checkExport('v2-06e-pixels')).every(Boolean),'пиксели с мерцанием: три кадра настоящего экспорта до байта равны превью')

section('self: сравнение с прошлым коммитом')
if(process.env.BACKDROP_BEFORE){
  const old=await open({url:process.env.BACKDROP_BEFORE})
  try {
    for(const scene of [0,1,2,3]){
      const sceneHash=async(p)=>p.evaluate(async(scene)=>{
        const S=window.__editor,P={...S.getState().project,width:640,height:360,quality:1,background:'#2b4160',motionBlur:true}
        S.setState({clips:[],selection:[],subjects:[],project:P});window.__playback.seek(0)
        for(let i=0;i<3;i++){
          const c=window.__project.newShapeClip(P,0,{id:`self${i}`,track:`track${i}`,duration:1,blend:scene===1&&i===1?'screen':'normal',motionBlur:scene===2},{size:[220,150,0],position:[220+i*100,170+i*12,0],rotation:[scene===3?25:0,scene===3?30:0,10*i],radius:20,fill:[0.2+i*0.2,0.7,0.4,0.7],strokeWidth:4})
          S.getState().addClip(c)
          if(scene===2)window.__keys.writeProp(c.id,'cropLeft',0.2)
          if(scene===3)window.__effects.addEffect(c.id,'gaussBlur')
        }
        const {data}=await window.__frame.framePixels(8)
        return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join(',')
      },scene)
      ok(await sceneHash(page)===await sceneHash(old.page),`self: сцена ${scene}, кадр равен прошлому коммиту до байта`)
    }
  } finally {await old.close()}
}
ok(errors.length===0,`ошибок консоли: ${errors.length}`)
} finally {await app.close()}
finish()
