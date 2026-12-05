// Этап 11d: настоящий ввод цвета, точные преобразования, компоненты выделения и история жеста.
import path from 'node:path'
import { exportTo, finish, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, errors, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const panel = page.locator('[data-color-popover]')
const input = () => panel.locator('[data-color-input]')
const trigger = (path='fill') => page.locator(`:is(aside, [data-effects-panel]) [data-prop="${path}"] [data-color-trigger]`).first()
const same = (a,b,eps=1e-8) => a.length===b.length && a.every((v,i)=>Math.abs(v-b[i])<eps)
const get = id => ev(id => window.__editor.getState().clips.find(c=>c.id===id), id)
const color = async id => (await get(id)).props.fill.v
const cleanHistory = () => ev(()=>window.__history.resetHistory())
const undo = () => ev(()=>window.__history.undo())
const close = async () => { if(await panel.count()) { await panel.focus(); await page.keyboard.press('Escape') } }
const reset = async () => {
  await close()
  await ev(()=>{
    window.__playback.pause()
    window.__editor.setState({clips:[],assets:{},subjects:[],selection:[],rowView:{},sectionOpen:{},keySelection:new Set(),range:null,fxEdit:null,maskSel:null,graphOpen:false,animPreview:null,stageView:{scale:null,ox:0,oy:0}})
    window.__editor.getState().setProject({width:640,height:360,quality:1,fps:30,background:'#000000',motionBlur:false})
    window.__playback.seek(0)
    localStorage.setItem('studiox-color-format','HEX')
  })
}
const shape = (fill=[1,0,0,1]) => ev(fill=>{
  const S=window.__editor, c=window.__project.newShapeClip(S.getState().project,0,{duration:1},{size:[400,200,0],radius:0,fill,strokeWidth:0})
  S.getState().addClip(c);S.getState().setSelection([c.id]);return c.id
},fill)
const prop = (id,path,v) => ev(({id,path,v})=>window.__keys.writeProp(id,path,v),{id,path,v})
const enter = async text => { await input().fill(text);await input().press('Enter') }
const point = async (kind,x,y=.5,drag=false) => {
  const track=panel.locator(`[data-color-track="${kind}"]`), b=await track.boundingBox()
  // Последняя точка — математическая граница. Захват позволяет дойти до неё, не попав в соседний элемент.
  await page.mouse.move(b.x+b.width*.5,b.y+b.height*.5);await page.mouse.down()
  if(drag)await page.mouse.move(b.x+b.width*.7,b.y+b.height*.3,{steps:8})
  await page.mouse.move(b.x+b.width*x,b.y+b.height*y,{steps:4});await page.mouse.up()
}
const crop = name => panel.screenshot({path:path.join(OUT,`v2-11d-${name}.png`)})
const paste = async text => {
  await ev(text=>navigator.clipboard.writeText(text),text)
  await page.keyboard.press('Meta+V')
}

try {
section('Преобразования и строгий разбор')
const conversions=await ev(async()=>{
 const C=await import('/src/lib/color.ts');let seed=12345,hsv=0,hsl=0
 for(let i=0;i<1000;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  const hex='#'+(seed&0xffffff).toString(16).padStart(6,'0'),c=C.parseColor(hex).color
  if(C.formatColor(C.hsvToRgb(C.rgbToHsv(c)))===hex.toUpperCase())hsv++
  if(C.formatColor(C.hslToRgb(C.rgbToHsl(c)))===hex.toUpperCase())hsl++
 }
 return {hsv,hsl,red:C.rgbToHsl([1,0,0,1]),gray:C.rgbToHsv(C.parseColor('#808080').color),invalid:['#12','#GG0000','rgb(300,0,0)','hsl(0,101%,50%)','rgb(1,2,3)junk'].every(s=>C.parseColor(s)===null)}
})
ok(conversions.hsv===1000&&conversions.hsl===1000&&same(conversions.red,[0,1,.5])&&same(conversions.gray,[0,0,128/255])&&conversions.invalid,'1000 HEX → HSV/HSL → HEX до байта; известные пары и строгий разбор')
await reset();let id=await shape();await cleanHistory();await trigger().click()
ok(await panel.count()===1 && await ev(()=>!window.__editor.getState().canUndo),'открытие не меняет историю')
await crop('down')
await point('sv',1,0)
ok(same(await color(id),[1,0,0,1],1/255),'правый верх при H=0: #FF0000 ±1 уровень')
await point('sv',0,1)
ok(same(await color(id),[0,0,0,1],1/255),'левый низ: #000000')
await point('sv',1,0);await point('hue',.5)
ok(same(await color(id),[0,1,1,1],1/255),'середина оттенка при S=V=1: #00FFFF ±1 уровень')
await point('alpha',.25)
let c=await color(id)
const pixel=await ev(async()=>{const {data,W,H}=await window.__frame.framePixels(0);return Array.from(data.slice(((H-1-180)*W+320)*4,((H-1-180)*W+320)*4+4))})
ok(Math.abs(c[3]-.25)<=.005 && pixel.every((v,i)=>Math.abs(v-[0,64,64,255][i])<=1),`альфа 25% и кадр C·α на чёрном: ${c}, ${pixel}`)
await crop('alpha')
await panel.locator('[data-color-track="alpha"]').focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('Shift+ArrowRight')
ok(Math.abs((await color(id))[3]-.36)<=.005,'стрелка +1%, Shift +10%')

section('Ввод, отмена ввода и вставка')
for(const [text,want] of [['#3c8',[.2,.8,136/255,.36]],['33CC88',[.2,.8,136/255,.36]],['#33cc8880',[.2,.8,136/255,128/255]],['rgb(51, 204, 136)',[.2,.8,136/255,128/255]],['hsl(153, 60%, 50%)',[.2,.8,.53,128/255]]]){
 await enter(text);ok(same(await color(id),want,.005),`${text}: ожидаемые RGBA`)
}
c=await color(id);await input().fill('мусор');await input().press('Enter')
ok(await input().getAttribute('aria-invalid')==='true'&&same(await color(id),c),'неверный ввод подсвечен и не применяется')
await input().press('Escape')
ok(await input().getAttribute('aria-invalid')==='false'&&same(await color(id),c),'Esc возвращает прежнее значение')
await input().fill('#ffffff');await input().press('Escape')
ok(same(await color(id),c),'Esc не применяет и корректный незавершённый ввод')
await input().fill('#123456');await page.mouse.click(500,80)
const outsideCommitted=same((await color(id)).slice(0,3),[18/255,52/255,86/255])&&await panel.count()===0
await ev(id=>window.__editor.getState().setSelection([id]),id);await trigger().click()
ok(outsideCommitted,'клик снаружи применяет ввод до закрытия окна')
await panel.locator('[data-color-format]').selectOption('RGB')
await panel.locator('[data-color-channel="0"] [data-numfield]').click();await paste('hsl(153, 60%, 50%)')
ok(same((await color(id)).slice(0,3),[.2,.8,.53]),'вставка HSL в числовое поле RGB разбирается')
await panel.locator('[data-color-channel="1"] [data-numfield]').click();await page.locator('[data-color-channel="1"] input').fill('128');await page.locator('[data-color-channel="1"] input').press('Enter')
ok(Math.abs((await color(id))[1]-128/255)<1e-8,'числовой ввод RGB пишет компоненту')
await crop('rgb')
await panel.locator('[data-color-format]').selectOption('HSL')
await panel.locator('[data-color-channel="0"] [data-numfield]').click();await paste('#33cc88')
const pastedHsl=same((await color(id)).slice(0,3),[.2,.8,136/255])
const setChannel=async(i,v)=>{const f=panel.locator(`[data-color-channel="${i}"]`);await f.locator('[data-numfield]').click();await f.locator('input').fill(String(v));await f.locator('input').press('Enter')}
await panel.locator('[data-color-channel="0"] [data-numfield]').click();await paste('#fff')
await setChannel(0,120);await setChannel(1,100);await setChannel(2,50)
const whiteToGreen=same((await color(id)).slice(0,3),[0,1,0])
await setChannel(2,0);await setChannel(0,240);await setChannel(1,100);await setChannel(2,50)
const blackToBlue=same((await color(id)).slice(0,3),[0,0,1])
await panel.locator('[data-color-channel="0"] [data-numfield]').click();const hInput=panel.locator('[data-color-channel="0"] input')
await hInput.fill('мусор');await hInput.press('Enter')
const invalidNumber=await hInput.getAttribute('aria-invalid')==='true'&&same((await color(id)).slice(0,3),[0,0,1])
await hInput.press('Escape')
ok(pastedHsl&&whiteToGreen&&blackToBlue&&invalidNumber,'HSL: вставка HEX, белый → зелёный и чёрный → синий через H/S/L, неверное число не применяется')

await crop('hsl')
await close();await trigger().locator('[data-color-swatch]').click()
ok(await panel.locator('[data-color-format]').inputValue()==='HSL','формат сохраняется после закрытия и открытия')
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>window.__editor?.getState().clips.length===1);await trigger().locator('[data-color-swatch]').click()
ok(await panel.locator('[data-color-format]').inputValue()==='HSL','формат сохраняется после перезагрузки')
await close();await trigger().locator('[data-color-hex]').click()
ok(await input().evaluate(el=>document.activeElement===el&&el.selectionEnd-el.selectionStart===el.value.length),'клик #HEX открывает выделенное поле для быстрого ввода')
await input().press('Space')
ok(!await ev(()=>window.__editor.getState().playing),'пробел в поле не запускает воспроизведение')
await input().press('Escape');await close()

section('История, выделение и ключи')
await reset();id=await shape([.2,.3,.4,.25]);let b=await shape([.7,.6,.5,.8]);const locked=await shape([.1,.1,.1,.6])
await ev(({id,b,locked})=>{const S=window.__editor;S.getState().updateClip(locked,{locked:true});S.getState().setSelection([b,locked,id])},{id,b,locked})
await cleanHistory();await trigger().click();await enter('#33cc88')
ok(same(await color(id),[.2,.8,136/255,.25])&&same(await color(b),[.2,.8,136/255,.8])&&same(await color(locked),[.1,.1,.1,.6]),'общий RGB сохраняет свою альфу, заблокированный пропускается')
await undo()
ok(same(await color(id),[.2,.3,.4,.25])&&same(await color(b),[.7,.6,.5,.8])&&!await ev(()=>window.__editor.getState().canUndo),'ввод у нескольких слоёв — одна отмена')
await cleanHistory();await point('alpha',.5)
ok(Math.abs((await color(id))[3]-.5)<.005&&same((await color(b)).slice(0,3),[.7,.6,.5]),'общая прозрачность сохраняет свой RGB')
await undo();await cleanHistory();await point('sv',.75,.25,true);await undo()
ok(same(await color(id),[.2,.3,.4,.25])&&!await ev(()=>window.__editor.getState().canUndo),'перетаскивание квадрата с начальным нажатием — одна отмена')
await close();await cleanHistory();await trigger().click();await close()
ok(!await ev(()=>window.__editor.getState().canUndo),'открытие и закрытие без правки — ноль отмен')
await ev(id=>window.__editor.getState().setSelection([id]),locked)
ok(await trigger().isDisabled(),'заблокированный слой не открывает окно')
await ev(id=>window.__editor.getState().setSelection([id]),id)
await ev(id=>window.__keys.toggleAnim(id,'fill'),id);await ev(()=>window.__playback.seek(.5));await trigger().click();await enter('#00ff00')
const keys=(await get(id)).props.fill.keys
ok(keys.some(k=>k.f===15&&same(k.v.slice(0,3),[0,1,0])),'включённый секундомер: ключ цвета на кадре 15')
await ev(()=>window.__playback.seek(0))
ok(await input().inputValue()==='#334D66','перемотка обновляет открытое окно значением кадра 0')
await close()

section('Все места, пипетка и размещение')
await reset();id=await shape()
await ev(()=>{window.EyeDropper=class {async open(){return {sRGBHex:'#2468ac'}}}})
await trigger().click();await panel.locator('[data-color-eyedropper]').click()
ok(same((await color(id)).slice(0,3),[36/255,104/255,172/255]),'EyeDropper: результат подменённого системного API применяется')
await close()
const textId=await ev(()=>{const S=window.__editor,c=window.__project.newTextClip(S.getState().project,0,{duration:1,text:'ЦВЕТ',fontFamily:'Arial'},{fontSize:80,textColor:[1,.35,.24,.6]});S.getState().addClip(c);S.getState().setSelection([c.id]);return c.id})
await trigger('textColor').click();await crop('text');await shot('v2-11d-text-context')
ok(await panel.locator('[data-color-track="alpha"]').count()===1,'окно цвета текста содержит прозрачность')
const fx=await ev(id=>window.__effects.addEffect(id,'noise'),textId)
await prop(textId,`fx:noise:${fx}.color`,2)
// Цвет tint есть у Шума; реестр определяет доступность альфы.
const colorPath=await ev(id=>{const c=window.__editor.getState().clips.find(c=>c.id===id);return Object.keys(c.props).find(p=>p.startsWith('fx:noise:')&&Array.isArray(c.props[p].v)&&c.props[p].v.length===4)},textId)
await trigger(colorPath).click();await crop('effect');await shot('v2-11d-effect-context')
ok(await panel.count()===1 && await panel.locator('[data-color-track="alpha"]').count()===0 && await ev(()=>!document.querySelector('input[type=color]')),'при переходе к цвету эффекта остаётся одно окно без альфы; нативного ввода нет')
// Фон холста — в правой панели без выделения (просьба 2026-12-06)
await close();await ev(()=>window.__editor.getState().select(null));await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()));await page.locator('[data-canvas-bg] [data-color-trigger]').click();await enter('#123456')
const parentAlive=await page.locator('[data-canvas-settings]').count()===1
// Клик мимо — по пустому окну холста: выделять там нечего, настройки холста остаются
const win=await page.locator('[data-stage-window]').boundingBox()
await input().fill('#654321');await page.mouse.click(win.x+12,win.y+12)
const nestedCommit=await ev(()=>window.__editor.getState().project.background)==='#654321'&&await page.locator('[data-color-popover]').count()===0&&await page.locator('[data-canvas-settings]').count()===1
await page.locator('[data-canvas-bg] [data-color-trigger]').click();await enter('#123456');await crop('canvas')
ok(parentAlive&&nestedCommit&&await panel.locator('[data-color-track="alpha"]').count()===0&&await ev(()=>window.__editor.getState().project.background)==='#123456','фон без альфы; настройки холста на месте, внешний клик применяет ввод и закрывает окно цвета')
await close()
await page.setViewportSize({width:1024,height:700});await ev(id=>window.__editor.getState().setSelection([id]),id)
await trigger().scrollIntoViewIfNeeded();await trigger().click()
let box=await panel.boundingBox(), anchor=await trigger().boundingBox()
ok(box.x>=8&&box.x+box.width<=1016&&box.y>=8&&box.y+box.height<=692,'1024×700: окно целиком в браузере у правого края')
// Опускаем настоящий инспектор прокруткой: образец у нижнего края остаётся настоящим контролом.
await close()
await page.locator('[data-inspector-scroll]').evaluate(el=>{el.scrollTop=0})
// Настоящая прокрутка ставит цвет эффекта у нижнего края инспектора.
await ev(id=>window.__editor.getState().setSelection([id]),textId)
// С 2026-12-05 эффекты — в колонке слева над таймлайном: опускаем таймлайн до минимума, чтобы колонка доходила почти до низа окна,
// и берём цвет второй карточки («Тень» под «Шумом»): с одной карточкой колонка не прокручивается и образец до низа не доходит
{const h=await page.locator('[data-timeline-resize]').boundingBox();await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();await page.mouse.move(h.x+h.width/2,690,{steps:6});await page.mouse.up()}
const shadowColor=await ev(id=>{const fx=window.__effects.addEffect(id,'dropShadow');return `fx:dropShadow:${fx}.color`},textId)
await trigger(shadowColor).evaluate(el=>el.scrollIntoView({block:'end'}));await trigger(shadowColor).click();box=await panel.boundingBox();anchor=await trigger(shadowColor).boundingBox()
ok(await panel.getAttribute('data-side')==='above'&&box.y+box.height<=anchor.y,`окно у нижнего образца открывается вверх: сторона ${await panel.getAttribute('data-side')}, образец ${Math.round(anchor.y)}…${Math.round(anchor.y+anchor.height)}, окно ${Math.round(box.y)}…${Math.round(box.y+box.height)}`)
await crop('up-narrow');await shot('v2-11d-narrow-context')
await close();await page.setViewportSize({width:1512,height:1100})

section('Цвета документа и экспорт')
await reset();id=await shape([.2,.4,.6,.5])
const stopPath=await ev(async id=>{
 const S=window.__editor
 await (await import('/src/lib/paintActions.ts')).setPaintMode(id,'fill','linear')
 const c=S.getState().clips.find(c=>c.id===id),path=`paint:fill:${c.fillPaint.stops[0].id}.color`
 window.__keys.writeProp(id,`paint:fill:${c.fillPaint.stops[1].id}.color`,[.8,.1,.4,.7])
 for(let i=0;i<18;i++)S.getState().addClip(window.__project.newShapeClip(S.getState().project,0,{duration:1},{fill:[i/20,.3,.2,1]}))
 S.getState().setSelection([id]);return path
},id)
await trigger(stopPath).click()
const projectColors=await panel.locator('[data-project-colors] button').count()===16&&await panel.locator('[data-project-colors] button[title="#33669980"]').count()===1&&await panel.locator('[data-project-colors] button[title="#CC1A66B3"]').count()===1
await crop('project-colors')
await enter('#abcdef')
ok(projectColors&&same((await get(id)).props[stopPath].v,[171/255,205/255,239/255,.5]),'16 цветов документа включают градиент; палитра правит выбранную точку с её альфой')
await close();await reset();id=await shape([.2,.4,.6,.5])
await ev(()=>window.__editor.getState().select(null));await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()));await page.locator('[data-canvas-bg] [data-color-trigger]').click();await enter('#123456');await close()
const exportProof=await ev(async()=>{
 const frames=[0,5,10], preview=[]
 for(const n of frames){const {data}=await window.__frame.framePixels(n);preview.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join(','))}
 const proto=Object.getPrototypeOf(window.__comp),original=proto.render,output=[]
 window.__colorRestore=()=>{proto.render=original}
 proto.render=function(sc){
  const result=original.call(this,sc), n=Math.round(sc.time*sc.project.fps)
  if(this.canvas instanceof OffscreenCanvas&&frames.includes(n)){
   const gl=this.gl,data=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState()
   output.push(crypto.subtle.digest('SHA-256',data).then(buf=>({n,hash:Array.from(new Uint8Array(buf)).join(',')})))
  }return result
 };window.__colorOutput=output;return {frames,preview}
})
try{await exportTo(page,'v2-11d-color')}finally{await ev(()=>window.__colorRestore())}
const output=await ev(()=>Promise.all(window.__colorOutput))
ok(exportProof.frames.every((n,i)=>output.some(x=>x.n===n&&x.hash===exportProof.preview[i])),'три кадра настоящего экспорта до кодирования совпадают с превью до байта')
await reset();await importFile(page,path.join(OUT,'../fixtures/photo.jpg'),1)
await ev(()=>{const S=window.__editor,c=window.__project.newTextClip(S.getState().project,0,{duration:1,text:'ЦВЕТ',fontFamily:'Arial'},{fontSize:70,textColor:[1,.35,.24,.6]});S.getState().addClip(c);S.getState().setSelection([c.id])})
await trigger('textColor').click();await shot('v2-11d-photo-context');await crop('photo')
ok(errors.length===0,`нет ошибок консоли: ${errors.join('; ')}`)
} finally { await app.close(); finish() }
