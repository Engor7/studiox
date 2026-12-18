// S2: точные времена слов, реальный WebGL/Metal, свойства и интерфейс. Модель нужна только в последней сцене.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { finish, FIX, hookPng, importFile, ok, open, OUT, section, exportTo, exportFrame } from './lib.mjs'
import { asciiVideo } from './ascii-fixtures.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
// Только служебный reload Vite при разрыве его WebSocket; настоящие перезагрузки ниже остаются.
await page.route('**/@vite/client', async route => {
  const response = await route.fetch()
  await route.fulfill({ response, body: (await response.text()).replaceAll('location.reload();', "console.debug('[S2] dev reload skipped');") })
})
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
const ev = (fn, arg) => page.evaluate(fn, arg)
const init = () => ev(async () => {
  window.S2 = { ...await import('/src/lib/subtitles.ts'), ...await import('/src/lib/subtitleHighlight.ts'), ...await import('/src/lib/textAnimation.ts'), ...await import('/src/render/text.ts'), ...await import('/src/lib/enterExit.ts'), ...await import('/src/lib/text.ts') }
  window.s2make = async (mode = 'highlight', vals = {}, text = 'РАЗ ДВА ТРИ ЧЕТЫРЕ ПЯТЬ') => {
    const S = window.__editor
    window.__playback.pause()
    const project = { ...S.getState().project, width: 960, height: 540, quality: 1, fps: 60, fpsAuto: false, background: 'transparent', motionBlur: false, trailFrames: 0 }
    const c = window.__project.newTextClip(project, 0, { id: 's2-text', text, fontWeight: 800, uppercase: false, track: 's2-track', duration: 3.2, subtitleMode: mode, words: text.replaceAll('\n', ' ').split(' ').map((text, i) => ({ text, t0: i * 0.6, t1: i * 0.6 + 0.3 })) }, { position: [480, 270, 0], anchor: [0, 0, 0], fontSize: 58, strokeWidth: 0, wordRadius: 0, wordPadX: 0.12, wordPadY: 0.08, ...vals })
    await window.S2.ensureFonts([c])
    S.setState({ project, clips: [c], assets: {}, subjects: [], selection: [], range: null, animPreview: null, keySelection: new Set(), rowView: {} })
    return c
  }
  window.s2bounds = (data, W, H, predicate, rect = { x0: 0, y0: 0, x1: W, y1: H }) => {
    let x0 = W, y0 = H, x1 = -1, y1 = -1, count = 0
    for (let y = Math.max(0, Math.floor(rect.y0)); y < Math.min(H, Math.ceil(rect.y1)); y++) for (let x = Math.max(0, Math.floor(rect.x0)); x < Math.min(W, Math.ceil(rect.x1)); x++) {
      const i = ((H - 1 - y) * W + x) * 4
      if (!predicate(data.subarray(i, i + 4))) continue
      count++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    return { x0, y0, x1, y1, count, w: x1 - x0 + 1, h: y1 - y0 + 1 }
  }
  window.s2units = c => {
    const p = window.S2.textParams(c, 0, 60), ctx = new OffscreenCanvas(2, 2).getContext('2d')
    return window.S2.layoutText(ctx, c, p, 1, 'word').units
  }
})
await init()

section('Разбивка и обратная запись')
const layout = await ev(() => {
  const T = window.S2, S = window.__editor, project = { ...S.getState().project, width: 960, height: 540, fps: 50 }
  const words = [['в',0,.1],['доме',.1,.5],['да',.7,.8],['снова',1.6,2],['мы',2.1,2.4],['вместе',2.5,2.9]].map(([text,t0,t1],i)=>({id:`w${i}`,text,t0,t1,conf:1}))
  const doc = { lang:'ru', model:'test', words, breaks:[0,3], source:{clipIds:[],tracks:[]} }
  const wordDoc = T.withDisplay(doc,{mode:'word'}), slots = T.slots(wordDoc,0,50)
  const group = window.__project.newGroupClip(project,0,{id:'s2-g',duration:4,track:'s2-g-track'})
  const clips = T.layoutFolder([group],group.id,wordDoc,project), kids=clips.filter(c=>c.words)
  const changed=clips.map(c=>c.id===kids[0].id?{...c,text:'в домике'}:c)
  const synced=T.syncSubtitles(clips,changed,project), next=synced?.find(c=>c.id===group.id).subtitles
  const long={...doc,words:Array.from({length:16},(_,i)=>({id:`n${i}`,text:'слово',t0:i*.4,t1:i*.4+.3,conf:1})),breaks:[0]}
  const edge={...wordDoc,words:[{id:'e1',text:'в',t0:.001,t1:.08,conf:1},{id:'e2',text:'дом',t0:.181,t1:.3,conf:1},{id:'e3',text:'да',t0:.7,t1:.8,conf:1}],breaks:[0]}
  const minimum=[24,25,30,50,60].every(fps=>T.slots(edge,0,fps).every(s=>s.end-s.start>=.18-1e-9))
  return { slots,minimum,kids:kids.map(c=>({text:c.text,size:c.props.fontSize.v})),defaultSize:T.phraseStyle(project).values.fontSize,doc, next,high:T.slots(T.withDisplay(long,{mode:'highlight',maxWords:8}),0,50).map(s=>s.to-s.from) }
})
ok(layout.slots.length===5 && layout.slots[0].from===0 && layout.slots[0].to===2,'короткое «в» без паузы объединено с «доме»: пять смен')
ok(Math.abs(layout.slots[1].end-layout.slots[1].start-.18)<1e-9&&layout.minimum,'«да» 0,1 с держится 0,18 с; на сетках 24/25/30/50/60 к/с коротких смен нет')
ok(layout.kids[0].size===layout.defaultSize*1.6,'режим «По слову»: автоматический шрифт крупнее в 1,6 раза')
ok(JSON.stringify(layout.high)==='[8,8]','настройка до восьми слов перестраивает фразы')
ok(layout.next?.words[1].text==='домике' && layout.next.words.length===6 && JSON.stringify(layout.next.breaks)==='[0,3]' && layout.next.words[1].t0===.1 && layout.next.words[1].t1===.5,'правка смены «По слову» меняет свои слова со старым временем и сохраняет границы документа')

section('Подложка точно под текущим словом')
await ev(()=>window.s2make('highlight',{textColor:[1,1,1,0],wordBackgroundColor:[0,1,0,1]}))
const backgrounds=await ev(async()=>{
 const c=window.__editor.getState().clips[0],u=window.s2units(c),out=[]
 for(const f of [80,100,108,111]){
  const {data,W,H}=await window.__frame.framePixels(f)
  out.push(window.s2bounds(data,W,H,p=>p[1]>250&&p[0]<3&&p[2]<3&&p[3]>250))
 }
 const full=await window.__frame.framePixels(80); const b=out[0],i=((full.H-1-Math.round((b.y0+b.y1)/2))*full.W+Math.round((b.x0+b.x1)/2))*4
 return{out,units:u.map(x=>({x:x.x,width:x.width,y:x.y})),color:Array.from(full.data.slice(i,i+4))}
})
const center=(b)=>(b.x0+b.x1+1)/2
ok(Math.abs(center(backgrounds.out[0])-(480+backgrounds.units[2].x+backgrounds.units[2].width/2))<=1,`центр подложки слова 3 ±1 px: ${center(backgrounds.out[0])}`)
ok(backgrounds.color.every((v,i)=>Math.abs(v-[0,255,0,255][i])<=1),`цвет подложки ±1 RGBA8: ${backgrounds.color}`)
ok(JSON.stringify(backgrounds.out[0])===JSON.stringify(backgrounds.out[1]),'на паузе подложка остаётся под словом 3 до байта')
ok(Math.abs(center(backgrounds.out[2])-(480+backgrounds.units[3].x+backgrounds.units[3].width/2))<=1,'первый кадр слова 4 сразу выделяет слово 4')
await ev(()=>window.__keys.writeProp('s2-text','wordTransition',2))
const slide=await ev(async()=>{
 const {data,W,H}=await window.__frame.framePixels(111)
 return window.s2bounds(data,W,H,p=>p[1]>250&&p[0]<3&&p[2]<3&&p[3]>250)
})
const expectedLeft=480+(backgrounds.units[2].x+backgrounds.units[3].x)/2-.12*58
ok(Math.abs(slide.x0-expectedLeft)<=1,`«Едет», середина 0,1 с: левый край по smoothstep ±1 px, ${slide.x0} / ${expectedLeft.toFixed(3)}`)

section('Плавный цвет, увеличение и прозрачности')
const smooth=await ev(async()=>{
 await window.s2make('highlight',{wordBackground:0,wordColorOn:1,wordColor:[1,0,0,1],wordScale:1.2,wordTransition:1})
 const c=window.__editor.getState().clips[0],t=1.84,state=window.S2.wordVisualAt(c,t,60)
 // Для середины 0,08 с берём прямой вход того же FrameRenderer, без округления к сетке 60 к/с.
 const comp=window.__comp,scene={project:window.__editor.getState().project,clips:[c],assets:{},subjects:[],time:t,W:960,H:540,video:()=>null}
 comp.render(scene);const gl=comp.gl,data=new Uint8Array(960*540*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,960,540,gl.RGBA,gl.UNSIGNED_BYTE,data);comp.three.resetState()
 let found=0;for(let i=0;i<data.length;i+=4)if(data[i]===255&&Math.abs(data[i+1]-128)<=1&&Math.abs(data[i+2]-128)<=1&&data[i+3]===255)found++
 return{weights:state.weights,scales:state.scale,found}
})
// Вычитание секунд 1,84 − 1,8 даёт шум double; 1e-9 здесь только для чистой формулы, пиксели по-прежнему ±1.
ok(Math.abs(smooth.weights[2]-.5)<1e-9&&Math.abs(smooth.weights[3]-.5)<1e-9&&Math.abs(smooth.scales[2]-1.1)<1e-9&&smooth.found>100,`«Плавно»: за 0,04 с половина цвета (RGBA8 ±1) и масштаба, пикселей ${smooth.found}`)
const scaling=await ev(async()=>{
 const c=await window.s2make('highlight',{wordBackground:0},'ТРИ ТРИ ТРИ ТРИ ТРИ'),u=window.s2units(c)[2]
 const a=await window.__frame.framePixels(80),before=a.data.slice()
 window.__keys.writeProp(c.id,'wordScale',1.2)
 const z=await window.__frame.framePixels(80),after=z.data
 const rect={x0:480+u.x-20,x1:480+u.x+u.width+20,y0:200,y1:340}
 const b=window.s2bounds(before,a.W,a.H,p=>p[3]>=128,rect),s=window.s2bounds(after,z.W,z.H,p=>p[3]>=128,rect)
 let diff=0
 for(let y=0;y<a.H;y++)for(let x=0;x<a.W;x++)if(x<rect.x0||x>rect.x1){const i=((a.H-1-y)*a.W+x)*4;for(let k=0;k<4;k++)diff+=before[i+k]!==after[i+k]}
 return{b,s,diff}
})
ok(Math.abs(scaling.s.h-scaling.b.h*1.2)<=1,`увеличение 120%: высота глифов ${scaling.b.h} → ${scaling.s.h} ±1 px`)
ok(scaling.diff===0,'при увеличении соседние слова и всё вне рамки текущего остаются до байта')
const opacity=await ev(async()=>{
 const c=await window.s2make('accumulate'),u=window.s2units(c)[3],rect={x0:480+u.left,x1:480+u.right,y0:270+u.top,y1:270+u.bottom}
 const a=await window.__frame.framePixels(107),b=await window.__frame.framePixels(109)
 const future=window.s2bounds(a.data,a.W,a.H,p=>p[3]>0,rect).count,spoken=window.s2bounds(b.data,b.W,b.H,p=>p[3]>0,rect).count
 await window.s2make('highlight',{wordBackground:0,wordFuture:.5,wordPast:.25})
 const z=await window.__frame.framePixels(80),max=[]
 for(const u of window.s2units(window.__editor.getState().clips[0])){let m=0;for(let y=Math.floor(270+u.top);y<270+u.bottom;y++)for(let x=Math.floor(480+u.left);x<480+u.right;x++)m=Math.max(m,z.data[((z.H-1-y)*z.W+x)*4+3]);max.push(m)}
 return{future,spoken,max}
})
ok(opacity.future===0&&opacity.spoken>100,'накопление: альфа слова 4 до t0 строго нулевая, после — слово видно')
ok(opacity.max.every((v,i)=>Math.abs(v-([64,64,255,128,128][i]))<=1),`остальные слова: сказанные 25%, текущий 100%, будущие 50%, ±1 уровень: ${opacity.max}`)

section('Анимации «По речи» за пределами окна появления фразы')
const speech=await ev(async()=>{
 const out=[]
 for(const preset of ['text-rise','text-spring','text-focus']){
  const c=await window.s2make('phrase'),a=window.S2.makeAnim(preset,12)
  a.text={...a.text,unit:'word',timing:'speech',wordDuration:.15};window.__editor.getState().updateClip(c.id,{enter:a})
  const clip=window.__editor.getState().clips[0],u=window.s2units(c)[3]
  const state=window.S2.textAnimationAt(clip,1.8+1/60,60)
  const before=await window.__frame.framePixels(107),at=await window.__frame.framePixels(109)
  // Рамка самого слова: расширение на 30 px включало готовую букву соседнего слова, а не преждевременный старт.
  const rect={x0:480+u.left,x1:480+u.right,y0:160,y1:410}
  out.push({preset,p:state?.wordProgress?.[3],before:window.s2bounds(before.data,before.W,before.H,p=>p[3]>0,rect).count,after:window.s2bounds(at.data,at.W,at.H,p=>p[3]>0,rect).count})
 }
 return out
})
ok(speech.every(x=>Math.abs(x.p-(1/60)/.15)<1e-6&&x.before===0&&x.after>0),`три пресета стартуют по t0 ±1 кадр: ${JSON.stringify(speech)}`)
const edges=await ev(async()=>{
 const c=await window.s2make('phrase',{},'ТРИ ТРИ ТРИ ТРИ ТРИ'),enter=window.S2.makeAnim('text-type',12),exit=window.S2.makeAnim('text-type',12)
 enter.ease={kind:'linear'};enter.text={...enter.text,unit:'word',timing:'speech',wordDuration:.15}
 exit.ease={kind:'linear'};exit.text={...exit.text,unit:'word',overlap:1}
 window.__editor.getState().updateClip(c.id,{duration:2.6,enter,exit})
 const u=window.s2units(c)[4],f=148,{data,W,H}=await window.__frame.framePixels(f)
 let max=0;for(let y=Math.floor(270+u.top);y<270+u.bottom;y++)for(let x=Math.floor(480+u.left);x<480+u.right;x++)max=Math.max(max,data[((H-1-y)*W+x)*4+3])
 return{max,expected:255*((f/60-2.4)/.15)*((155-f)/12)}
})
ok(Math.abs(edges.max-edges.expected)<=1,`появление последнего слова и исчезновение фразы работают вместе: alpha ${edges.max} / ${edges.expected.toFixed(2)} ±1`)
const fillOff=await ev(async()=>{
 const c=await window.s2make('highlight',{wordBackground:0,wordColorOn:1,wordColor:[1,0,0,1]})
 window.__editor.getState().updateClip(c.id,{fillPaint:{...c.fillPaint,on:false}})
 const {data}=await window.__frame.framePixels(80);let max=0;for(let i=3;i<data.length;i+=4)max=Math.max(max,data[i]);return max
})
ok(fillOff===0,'выключенная заливка выключает и цвет текущего слова, альфа строго нулевая')

section('Общая правка, отмена, личные значения и окно')
const folder=await ev(async()=>{
 const T=window.S2,S=window.__editor,project={...S.getState().project,width:640,height:360,fps:30,background:'#20242c'},src=window.__project.newTextClip(project,0,{duration:4,track:'src'})
 const words=Array.from({length:10},(_,i)=>({id:`w${i}`,text:['СЕГОДНЯ','МЫ','ДЕЛАЕМ','КРАСИВЫЕ','СУБТИТРЫ'][i%5],t0:i*.35,t1:i*.35+.25,conf:1}))
 const doc=T.withDisplay({lang:'ru',model:'test',words,breaks:[0,5],source:{clipIds:[],tracks:[]}},{mode:'highlight'})
 const out=T.addSubtitleFolder([src],doc,[src],project),clips=out.clips.filter(c=>c.id!==src.id)
 S.setState({project,clips,selection:[out.id],time:0,range:null});window.__history.resetHistory();window.s2folder=out.id
 return{id:out.id,before:JSON.stringify(clips)}
})
await page.locator('[data-sub-mode]').selectOption('word')
let groupChange=await ev(()=>({mode:window.__editor.getState().clips.find(c=>c.id===window.s2folder).subtitles.display.mode,count:window.__editor.getState().clips.filter(c=>c.words).length}))
await ev(()=>window.__history.undo())
ok(groupChange.mode==='word'&&groupChange.count===10&&await ev(()=>JSON.stringify(window.__editor.getState().clips))===folder.before,'смена режима перестраивает все фразы и отменяется целиком одним шагом')
const overrides=await ev(async()=>{
 const S=window.__editor,clips=S.getState().clips,k=clips.find(c=>c.words)
 window.__keys.writeProp(k.id,'wordBackgroundColor',[1,.2,.1,.6])
 S.getState().updateClip(k.id,{enter:window.S2.makeAnim('text-rise',3)})
 const doc=JSON.stringify(S.getState().clips.find(c=>c.id===window.s2folder).subtitles.words)
 window.__subEditor.changeSubtitleDisplay(window.s2folder,{mode:'word'})
 window.__subEditor.changeSubtitleDisplay(window.s2folder,{mode:'highlight'})
 const c=S.getState().clips.find(c=>c.words&&c.wordIndex===0)
 return{same:JSON.stringify(c.props.wordBackgroundColor.v)==='[1,0.2,0.1,0.6]',anim:c.enter?.preset,doc:JSON.stringify(S.getState().clips.find(c=>c.id===window.s2folder).subtitles.words)===doc}
})
ok(overrides.same&&overrides.anim==='text-rise'&&overrides.doc,'личные цвет/альфа и анимация первой фразы переживают смену режимов; слова и время прежние')
await page.locator('[data-sub-settings]').getByRole('button',{name:'Подсветка слова',exact:true}).click()
const scaleRow=page.locator('[data-sub-settings] [data-prop="wordScale"]')
await scaleRow.locator('[data-prop-value]').click()
await scaleRow.locator('input').fill('120')
await scaleRow.locator('input').press('Enter')
ok(await ev(()=>window.__editor.getState().clips.filter(c=>c.words).every(c=>c.props.wordScale.v===1.2)),'общее увеличение мышью и вводом меняет все фразы')
await scaleRow.getByTitle('Включить анимацию: ключ в позиции плейхеда').click()
ok(await ev(()=>{const c=window.__editor.getState().clips.filter(c=>c.words),ids=c.flatMap(c=>c.props.wordScale.keys.map(k=>k.id));return c.every(c=>c.props.wordScale.keys.length===1)&&new Set(ids).size===c.length}),'общий секундомер создаёт ключи с независимыми id у всех фраз')
await page.locator('[data-sub-settings]').getByRole('button',{name:'Анимация',exact:true}).click()
await page.locator('[data-sub-animation="enter"] select').selectOption('text-focus')
ok(await ev(()=>window.__editor.getState().clips.filter(c=>c.words).every(c=>c.enter?.text?.unit==='word'&&c.enter.text.timing==='speech'&&c.enter.frames<=c.duration*30/3)),'общий пресет мышью: по словам речи у всех фраз, край не длиннее трети фразы')
await page.locator('[data-edit-subtitles]').click()
await page.waitForSelector('[data-subtitles]')
await page.locator('[data-subtitles] [role=tablist]').getByRole('button',{name:'Вид',exact:true}).click()
const draftBefore=await ev(()=>JSON.stringify(window.__editor.getState().clips))
for(const mode of ['phrase','word','accumulate','highlight','both']){
 await page.locator('[data-subtitles] [data-sub-mode]').selectOption(mode)
 await ev(()=>window.__subEditor.seekSub(.8))
 await shot(`v2-s2-modal-${mode}`)
}
ok(await ev(()=>JSON.stringify(window.__editor.getState().clips))===draftBefore,'пять режимов в окне — только черновик, проект до «Готово» прежний')
await page.locator('[data-sub-done]').click()
ok(await ev(()=>window.__editor.getState().clips.filter(c=>c.words).every(c=>c.subtitleMode==='both')),'«Готово» применяет накопление + подсветку ко всем фразам')

section('Детерминизм, проект, качество и экспорт')
const snapshots=await ev(async()=>{
 const S=window.__editor
 window.__keys.writeProp(window.s2folder,'wordTransition',2)
 const a=(await window.__frame.framePixels(23)).data.slice()
 for(let f=0;f<=23;f++)await window.__frame.framePixels(f)
 const b=(await window.__frame.framePixels(23)).data
 let diff=0;for(let i=0;i<a.length;i++)diff+=a[i]!==b[i]
 return{diff,png:await window.__frame.framePng(23),doc:JSON.stringify(S.getState().clips.find(c=>c.subtitles).subtitles)}
})
ok(snapshots.diff===0,'прыжок на кадр и последовательное проигрывание равны до байта')
await ev(()=>window.__persist.flush())
await page.reload();await page.waitForFunction(()=>!!window.__subEditor&&!!window.__subs);await init()
ok(await ev(()=>window.__frame.framePng(23))===snapshots.png,'перезагрузка сохраняет кадр с подсветкой до байта')
const folderRound=await ev(async()=>{
 const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('e2e-s2',{create:true})
 await window.__folder.saveTo(dir);await window.__folder.openFrom(dir)
 return{doc:JSON.stringify(window.__editor.getState().clips.find(c=>c.subtitles).subtitles),png:await window.__frame.framePng(23)}
})
ok(folderRound.doc===snapshots.doc&&folderRound.png===snapshots.png,'сохранение в папку и открытие: документ и кадр до байта')
const retimed=await ev(async()=>{
 const S=window.__editor,g=S.getState().clips.find(c=>c.subtitles),times=g.subtitles.words.map(w=>[w.t0,w.t1])
 S.getState().setFps(25)
 const now=S.getState().clips.find(c=>c.subtitles)
 return{same:JSON.stringify(now.subtitles.words.map(w=>[w.t0,w.t1]))===JSON.stringify(times),grid:S.getState().clips.filter(c=>c.words).every(c=>Math.abs(c.start*25-Math.round(c.start*25))<1e-6)}
})
ok(retimed.same&&retimed.grid,'смена 30 → 25 к/с сохраняет время слов и ставит фразы на сетку')
const commonRetime=await ev(async()=>{
 const T=window.S2,{retimeProject}=await import('/src/lib/retime.ts'),S=window.__editor,project={...S.getState().project,fps:30}
 const words=Array.from({length:5},(_,i)=>({id:`rt${i}`,text:'СЛОВО',t0:i*.6,t1:i*.6+.5,conf:1}))
 const display={mode:'highlight',maxWords:5,props:{wordScale:{v:1,keys:[{id:'rt1',f:0,v:1,ease:{kind:'linear'}},{id:'rt2',f:30,v:1.2,ease:{kind:'linear'}}]}},enter:T.makeAnim('text-rise',12),exit:null}
 const g=window.__project.newGroupClip(project,0,{duration:4,track:'rt'}),doc={lang:'ru',model:'test',words,breaks:[0],source:{clipIds:[],tracks:[]},display}
 const clips=T.layoutFolder([g],g.id,doc,project),out=retimeProject(clips,project,25),d=out.clips.find(c=>c.subtitles).subtitles.display,c=out.clips.find(c=>c.words)
 return{frames:d.enter.frames,key:d.props.wordScale.keys[1].f,own:c.props.wordScale.keys[1].f}
})
ok(commonRetime.frames===10&&commonRetime.key===25&&commonRetime.own===25,'общая анимация и ключи шаблона тоже переводятся в 25 к/с: 12 → 10, 30 → 25')
const exportMatch=await ev(async()=>{
 const s=window.__editor.getState(),fps=s.project.fps,frames=[8,18,26],proto=Object.getPrototypeOf(window.__comp),orig=proto.render,got=new Map()
 proto.render=function(sc){const r=orig.call(this,sc),f=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(f)){const gl=this.gl,d=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,d);this.three.resetState();got.set(f,d)}return r}
 try{await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise}finally{proto.render=orig}
 let diff=0
 for(const f of frames){const a=got.get(f),b=(await window.__frame.framePixels(f)).data;if(!a)return{got:got.size,diff:-1};for(let i=0;i<a.length;i++)diff+=a[i]!==b[i]}
 return{got:got.size,diff}
})
ok(exportMatch.got===3&&exportMatch.diff===0,`три кадра превью равны экспорту до кодирования до байта: ${JSON.stringify(exportMatch)}`)
const splitCopy=await ev(async()=>{
 const S=window.__editor,initial=S.getState().clips,g=initial.find(c=>c.subtitles),before=await window.__frame.framePng(60),doc=JSON.stringify(g.subtitles)
 const copy=window.__edit.duplicateClip(g.id),c=S.getState().clips.find(c=>c.id===copy)
 const same=JSON.stringify(c.subtitles)===doc&&S.getState().clips.filter(k=>k.parent===copy).every(k=>k.subtitleMode==='both')
 window.__subEditor.changeSubtitleDisplay(copy,{mode:'word'})
 const independent=same&&JSON.stringify(S.getState().clips.find(c=>c.id===g.id).subtitles)===doc
 S.setState({clips:initial,selection:[g.id]});window.__history.resetHistory()
 const id=S.getState().clips.find(c=>c.subtitles).id
 const {splitClip}=await import('/src/lib/cuts.ts');splitClip(id,.7)
 const sameFrame=await window.__frame.framePng(60)===before
 const count=S.getState().clips.filter(c=>c.subtitles).reduce((n,c)=>n+c.subtitles.words.length,0)
 return{independent,same:sameFrame,count}
})
ok(splitCopy.independent&&splitCopy.same&&splitCopy.count===10,'копия независима; разрез папки сохраняет все слова и кадр целой фразы справа до байта')
const quality=await ev(async()=>{
 await window.s2make('highlight',{textColor:[1,1,1,0],wordBackgroundColor:[0,1,0,1],wordRadius:.2})
 const a=await window.__frame.framePixels(80),lo=window.s2bounds(a.data,a.W,a.H,p=>p[1]>250&&p[3]>250)
 window.__editor.getState().setProject({quality:4})
 const b=await window.__frame.framePixels(80),hi=window.s2bounds(b.data,b.W,b.H,p=>p[1]>250&&p[3]>250)
 return{lo,hi,W:b.W,H:b.H}
})
ok(quality.W===3840&&quality.H===2160&&Math.abs(center(quality.hi)/4-center(quality.lo))<=1&&Math.abs(quality.hi.h/4-quality.lo.h)<=1,'4K: подложка в том же месте и размере ±1 логический px')

section('Нейтральный путь')
const neutral=await ev(async()=>{
 const c=await window.s2make('phrase'),a=(await window.__frame.framePixels(80)).data.slice()
 window.__editor.getState().updateClip(c.id,{subtitleMode:'highlight',props:{...c.props,wordHighlight:{v:0,keys:[]}}})
 const b=(await window.__frame.framePixels(80)).data;let diff=0;for(let i=0;i<a.length;i++)diff+=a[i]!==b[i]
 window.__editor.getState().updateClip(c.id,{words:null})
 const z=(await window.__frame.framePixels(80)).data;let plain=0;for(let i=0;i<a.length;i++)plain+=a[i]!==z[i]
 return{diff,plain}
})
ok(neutral.diff===0&&neutral.plain===0,'выключенная подсветка и текст без words равны обычному тексту до байта')
const tiny=await ev(async()=>{
 await window.s2make('highlight',{wordBackground:0});const a=(await window.__frame.framePixels(80)).data.slice()
 window.__keys.writeProp('s2-text','wordScale',1.001)
 const b=(await window.__frame.framePixels(80)).data;let diff=0;for(let i=0;i<a.length;i++)diff+=a[i]!==b[i]
 return diff
})
ok(tiny>0,'увеличение чуть выше нуля (100,1%) действительно проходит через новый растр')

section('Настоящая речь, видео и визуальные состояния')
await ev(()=>{window.__editor.setState({clips:[],assets:{},selection:[],project:{...window.__editor.getState().project,quality:1,width:960,height:540,fps:30}})})
const realVideo=path.join(FIX,'s2-speech-video.mp4')
if(!fs.existsSync(realVideo))execFileSync('ffmpeg',['-y','-loglevel','error','-stream_loop','-1','-i',asciiVideo(),'-i',path.join(FIX,'speech','words-ru.wav'),'-map','0:v:0','-map','1:a:0','-t','8','-vf','scale=960:540','-c:v','libx264','-preset','veryfast','-crf','18','-c:a','aac',realVideo])
await importFile(page,realVideo,1)
const real=await ev(async()=>{
 const S=window.__editor,v=S.getState().clips.find(c=>c.kind==='video'),asset=S.getState().assets[v.assetId]
 const r=await window.__speech.recognize([{file:asset.file,from:0,to:8,offset:0,speed:1}],'ru',()=>{})
 const words=r.words.map((w,i)=>({...w,id:`r${i}`})),doc=window.S2.withDisplay({lang:r.lang,model:r.model,words,breaks:window.S2.autoBreaks(words),source:{clipIds:[v.id],tracks:[v.track]}},{mode:'highlight'})
 S.getState().updateClip(v.id,{duration:8})
 const out=window.S2.addSubtitleFolder(S.getState().clips,doc,[S.getState().clips.find(c=>c.id===v.id)],S.getState().project)
 S.setState({clips:out.clips,selection:[out.id],range:{a:0,b:8}});window.s2real=out.id
 return{n:words.length,model:r.model,times:words.slice(0,5).map(w=>({text:w.text,t0:w.t0,t1:w.t1}))}
})
ok(real.n>=5&&real.model.startsWith('gigaam'),'настоящая речь распознана GigaAM; подсветка использует реальные времена слов')
fs.writeFileSync(path.join(OUT,'v2-s2-speech-times.json'),JSON.stringify(real,null,2))
for(const mode of ['phrase','word','accumulate','highlight','both']){
 await ev(mode=>window.__subEditor.changeSubtitleDisplay(window.s2real,{mode}),mode)
 await ev(t=>window.__playback.seek(t),real.times[2].t0+.1)
 await shot(`v2-s2-video-${mode}`)
}
await ev(()=>window.__subEditor.changeSubtitleDisplay(window.s2real,{mode:'highlight'}))
for(const transition of [0,1,2]){
 await ev(n=>window.__keys.writeProp(window.s2real,'wordTransition',n),transition)
 for(const [state,delta] of [['before',-1/30],['during',1/30],['after',.15]]){
  await hookPng(page,Math.round((real.times[3].t0+delta)*30),path.join(OUT,`v2-s2-transition-${transition}-${state}.png`))
 }
}
await ev(()=>{window.__keys.writeProp(window.s2real,'wordFuture',.5);window.__keys.writeProp(window.s2real,'wordRadius',.5);window.__keys.writeProp(window.s2real,'wordPadX',.28)})
await shot('v2-s2-video-dim-rounded')
await ev(()=>window.__subEditor.openFolder(window.s2real))
await ev(t=>window.__subEditor.seekSub(t),real.times[2].t0+.1)
await page.locator('[data-subtitles] [role=tablist]').getByRole('button',{name:'Вид',exact:true}).click()
await page.locator('[data-subtitles] [data-sub-settings]').getByRole('button',{name:'Подсветка слова',exact:true}).click()
await page.locator('[data-sub-prop="wordBackgroundColor"] [data-color-trigger]').click()
await page.locator('[data-color-input]').fill('#31CFA0')
await page.locator('[data-color-input]').press('Enter')
ok(await ev(()=>window.__subEditor.useSubEditor.getState().doc.display.props.wordBackgroundColor.v.slice(0,3).every((v,i)=>Math.abs(v-[49,207,160][i]/255)<1e-9)),'цвет подложки меняется настоящим окном цвета в черновике')
await page.keyboard.press('Escape')
ok(await page.locator('[data-subtitles]').count()===1&&await page.locator('[data-color-popover]').count()===0,'Esc закрывает только окно цвета, субтитры остаются открыты')
await shot('v2-s2-window-controls')
await page.locator('[data-subtitles] [title="Закрыть (Esc)"]').click()
const mp4=await exportTo(page,'v2-s2-real-speech')
for(let i=0;i<5;i++)exportFrame(mp4,Math.ceil(real.times[i].t0*30),path.join(OUT,`v2-s2-real-word-${i+1}.png`))
ok(fs.statSync(mp4).size>10000,'короткий ролик речи с подсветкой экспортирован; пять кадров начала слов сохранены для просмотра')
ok(errors.length===0,`нет ошибок в консоли: ${errors.length}`)
await app.close()
finish()
